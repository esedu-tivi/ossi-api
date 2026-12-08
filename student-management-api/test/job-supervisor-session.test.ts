// Job supervisor login (harjoittelujakso): sessions of at most 7 days, one-time codes, and
// access only to /supervisor-access with a session that is still active.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import prisma from 'prisma-orm';
import {
  ACCESS_AFTER_END_MS, CODE_MAX_ATTEMPTS, CODE_RESEND_MS, SESSION_MS,
  createJobSupervisorLoginCode, findActiveJobSupervisorSession, jobSupervisorAccessUntil,
  revokeJobSupervisorAccess, startJobSupervisorSession, useJobSupervisorLoginCode,
} from 'prisma-orm/job-supervisor-session';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-08T10:00:00Z');
const daysFrom = (days: number) => new Date(NOW.getTime() + days * DAY);

let supervisor: number, student: number, teacher: number, email: string;

const addInternship = (endDate: Date | null, startDate: Date | null = daysFrom(-30)) =>
  prisma.internship.create({ data: { jobSupervisorUserId: supervisor, studentUserId: student, startDate, endDate } });
const asSupervisor = (sessionId?: string) =>
  ({ Authorization: jwt.sign({ id: supervisor, type: 'JOB_SUPERVISOR', ...(sessionId ? { sessionId } : {}) }, 'test-secret') });

before(async () => {
  supervisor = await createTestUser('JOB_SUPERVISOR');
  student = await createTestUser('STUDENT');
  teacher = await createTestUser('TEACHER');
  email = (await prisma.user.findUniqueOrThrow({ where: { id: supervisor } })).email;
});

beforeEach(async () => {
  await prisma.internship.deleteMany({ where: { jobSupervisorUserId: supervisor } });
  await prisma.jobSupervisorSession.deleteMany({ where: { userId: supervisor } });
  await prisma.jobSupervisorLoginCode.deleteMany({ where: { email } });
  await prisma.magicLinkToken.deleteMany({ where: { email } });
  await prisma.user.update({ where: { id: supervisor }, data: { archived: false } });
});

after(async () => {
  await prisma.internship.deleteMany({ where: { jobSupervisorUserId: supervisor } });
  await prisma.jobSupervisorSession.deleteMany({ where: { userId: supervisor } });
  await deleteTestUsers([supervisor, student, teacher]);
});

describe('access period', () => {
  test('no internship: no access', async () => {
    assert.strictEqual(await jobSupervisorAccessUntil(supervisor, NOW), null);
    assert.strictEqual(await startJobSupervisorSession(supervisor, 'link', NOW), null);
  });

  test('an internship without an end date is open', async () => {
    await addInternship(null);
    assert.deepStrictEqual(await jobSupervisorAccessUntil(supervisor, NOW), daysFrom(7));
  });

  test('access lasts 14 days after the last internship ends', async () => {
    await addInternship(daysFrom(-20));
    await addInternship(daysFrom(-5));
    assert.deepStrictEqual(await jobSupervisorAccessUntil(supervisor, NOW), new Date(daysFrom(-5).getTime() + ACCESS_AFTER_END_MS));
  });

  test('no access when the last internship ended over 14 days ago', async () => {
    await addInternship(daysFrom(-15));
    assert.strictEqual(await jobSupervisorAccessUntil(supervisor, NOW), null);
  });

  test('a session is 7 days, or shorter when the access ends sooner', async () => {
    await addInternship(daysFrom(30));
    const long = await startJobSupervisorSession(supervisor, 'link', NOW);
    assert.deepStrictEqual(long?.session.expiresAt, new Date(NOW.getTime() + SESSION_MS));

    await prisma.internship.deleteMany({ where: { jobSupervisorUserId: supervisor } });
    await addInternship(daysFrom(-12)); // access ends in 2 days
    const short = await startJobSupervisorSession(supervisor, 'code', NOW);
    assert.deepStrictEqual(short?.session.expiresAt, daysFrom(2));
  });

  test('an archived supervisor gets no session', async () => {
    await addInternship(null);
    await prisma.user.update({ where: { id: supervisor }, data: { archived: true } });
    assert.strictEqual(await startJobSupervisorSession(supervisor, 'link', NOW), null);
  });
});

describe('sessions', () => {
  test('an expired, revoked or other user\'s session gives no access', async () => {
    await addInternship(null);
    const started = await startJobSupervisorSession(supervisor, 'link', NOW);
    const id = started!.session.id;

    assert.ok(await findActiveJobSupervisorSession(id, supervisor, NOW));
    assert.strictEqual(await findActiveJobSupervisorSession(id, supervisor, daysFrom(8)), null);
    assert.strictEqual(await findActiveJobSupervisorSession(id, student, NOW), null);
    assert.strictEqual(await findActiveJobSupervisorSession('no-such-session', supervisor, NOW), null);

    await prisma.magicLinkToken.create({ data: { email, tokenHash: 'x', expiresAt: daysFrom(7) } });
    assert.strictEqual(await revokeJobSupervisorAccess(supervisor, NOW), 1);
    assert.strictEqual(await findActiveJobSupervisorSession(id, supervisor, NOW), null);
    assert.strictEqual(await prisma.magicLinkToken.count({ where: { email } }), 0);
  });
});

describe('login codes', () => {
  test('a right code works once', async () => {
    const code = await createJobSupervisorLoginCode(email, NOW);
    assert.match(code!, /^\d{6}$/);
    assert.strictEqual(await useJobSupervisorLoginCode(email.toUpperCase(), code!, NOW), true);
    assert.strictEqual(await useJobSupervisorLoginCode(email, code!, NOW), false);
  });

  test('an expired code does not work', async () => {
    const code = await createJobSupervisorLoginCode(email, NOW);
    assert.strictEqual(await useJobSupervisorLoginCode(email, code!, new Date(NOW.getTime() + 16 * 60 * 1000)), false);
  });

  test('a new code is sent at most once a minute and replaces the old one', async () => {
    const first = await createJobSupervisorLoginCode(email, NOW);
    assert.strictEqual(await createJobSupervisorLoginCode(email, new Date(NOW.getTime() + 1000)), null);
    const second = await createJobSupervisorLoginCode(email, new Date(NOW.getTime() + CODE_RESEND_MS));
    assert.ok(second);
    if (first !== second) assert.strictEqual(await useJobSupervisorLoginCode(email, first!, NOW), false);
    assert.strictEqual(await useJobSupervisorLoginCode(email, second!, NOW), true);
  });

  test('the code is used up after 5 wrong tries', async () => {
    const code = await createJobSupervisorLoginCode(email, NOW);
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) {
      assert.strictEqual(await useJobSupervisorLoginCode(email, wrong, NOW), false);
    }
    assert.strictEqual(await useJobSupervisorLoginCode(email, code!, NOW), false);
  });
});

describe('API access', () => {
  test('a supervisor with an active session sees the session', async () => {
    await addInternship(null);
    const started = await startJobSupervisorSession(supervisor, 'link');
    const response = await api.get('/supervisor-access/session').set(asSupervisor(started!.session.id)).expect(200);
    assert.strictEqual(response.body.success, true);
    assert.strictEqual(response.body.session.id, supervisor);
  });

  test('a revoked session or a token without a session gives 401', async () => {
    await addInternship(null);
    const started = await startJobSupervisorSession(supervisor, 'link');
    await revokeJobSupervisorAccess(supervisor);
    assert.strictEqual((await api.get('/supervisor-access/session').set(asSupervisor(started!.session.id))).body.status, 401);
    assert.strictEqual((await api.get('/supervisor-access/session').set(asSupervisor())).body.status, 401);
  });

  test('a supervisor reaches nothing else', async () => {
    await addInternship(null);
    const started = await startJobSupervisorSession(supervisor, 'link');
    const headers = asSupervisor(started!.session.id);
    for (const path of [`/students/${student}`, `/worktime/students/${student}/entries`, `/internship/${student}`, `/jobSupervisor/${supervisor}`]) {
      const response = await api.get(path).set(headers);
      assert.strictEqual(response.body.status, 403, path);
    }
  });

  test('students and teachers do not reach /supervisor-access', async () => {
    assert.strictEqual((await api.get('/supervisor-access/session').set(authAs(student, 'STUDENT'))).body.status, 403);
    assert.strictEqual((await api.get('/supervisor-access/session').set(authAs(teacher, 'TEACHER'))).body.status, 403);
  });
});
