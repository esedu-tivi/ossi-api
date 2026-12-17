// Palaute: any user sends feedback; an admin makes a GitHub issue of it without the sender.
import { after, afterEach, before, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { github, HOURLY_LIMIT, parseIssueUrl } from '../src/utils/feedback.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let admin: number;
let teacher: number;
let student: number;
let supervisor: number;

const realFetch = github.fetch;
const send = (id: number, type: string, body: Record<string, unknown> = {}) =>
  api.post('/feedback').set(authAs(id, type)).send({ kind: 'BUG', title: 'Tallennus ei toimi', description: 'Painoin Tallenna, mitään ei tapahtunut.', pagePath: '/teacherprojects/12', userAgent: 'Testiselain', ...body });

async function cleanUp() {
  const ids = [admin, teacher, student, supervisor].filter(Boolean);
  await prisma.feedback.deleteMany({ where: { OR: [{ senderId: { in: ids } }, { senderId: null }] } });
  await prisma.activityLog.deleteMany({ where: { userId: { in: ids } } });
}

before(async () => {
  admin = await createTestUser('TEACHER', 'ADMIN');
  teacher = await createTestUser('TEACHER', 'TEACHER');
  student = await createTestUser('STUDENT');
  supervisor = await createTestUser('JOB_SUPERVISOR');
  await cleanUp();
});

afterEach(async () => {
  github.fetch = realFetch;
  delete process.env.GITHUB_FEEDBACK_TOKEN;
  delete process.env.GITHUB_FEEDBACK_REPO;
  await cleanUp();
});

after(async () => {
  await cleanUp();
  await deleteTestUsers([admin, teacher, student, supervisor]);
});

describe('sending feedback', () => {
  test('a student and a teacher send feedback and see only their own', async () => {
    const sent = await send(student, 'STUDENT');
    assert.strictEqual(sent.body.status, 200, JSON.stringify(sent.body));
    assert.strictEqual(sent.body.feedback.status, 'NEW');
    assert.strictEqual(sent.body.feedback.pagePath, '/teacherprojects/12');
    assert.strictEqual((await send(teacher, 'TEACHER', { kind: 'IDEA', title: 'Tumma teema' })).body.status, 200);

    const mine = await api.get('/feedback/mine').set(authAs(student, 'STUDENT'));
    assert.deepStrictEqual(mine.body.feedback.map((f: { title: string }) => f.title), ['Tallennus ei toimi']);
    assert.strictEqual(mine.body.feedback[0].sender, undefined);
  });

  test('the form is checked', async () => {
    assert.strictEqual((await send(student, 'STUDENT', { kind: 'SPAM' })).body.status, 400);
    assert.strictEqual((await send(student, 'STUDENT', { title: ' ' })).body.status, 400);
    assert.strictEqual((await send(student, 'STUDENT', { description: '' })).body.status, 400);
    assert.strictEqual(await prisma.feedback.count({ where: { senderId: student } }), 0);
  });

  test('in a mallioppilas\'s view the feedback is from the staff member who opened it', async () => {
    const token = jwt.sign({ id: student, type: 'STUDENT', sampleOpenedBy: teacher }, 'test-secret');
    const sent = await api.post('/feedback').set({ Authorization: token }).send({ kind: 'OTHER', title: 'Mallioppilaan näkymä', description: 'Hyvä.' });
    assert.strictEqual(sent.body.status, 200);
    assert.strictEqual((await prisma.feedback.findUniqueOrThrow({ where: { id: sent.body.feedback.id } })).senderId, teacher);
  });

  test('a job supervisor and a request without a user cannot send', async () => {
    const session = jwt.sign({ id: supervisor, type: 'JOB_SUPERVISOR', sessionId: 'x' }, 'test-secret');
    assert.strictEqual((await api.post('/feedback').set({ Authorization: session }).send({ kind: 'BUG', title: 'Abc', description: 'x' })).body.status, 403);
    assert.strictEqual((await api.post('/feedback').send({ kind: 'BUG', title: 'Abc', description: 'x' })).body.status, 403);
  });

  test(`at most ${HOURLY_LIMIT} in an hour`, async () => {
    await prisma.feedback.createMany({ data: Array.from({ length: HOURLY_LIMIT }, (_, i) => ({ kind: 'OTHER' as const, title: `P${i}`, description: 'x', senderId: student })) });
    assert.strictEqual((await send(student, 'STUDENT')).body.status, 429);
  });
});

describe('handling feedback', () => {
  test('only an admin sees all feedback', async () => {
    await send(student, 'STUDENT');
    const all = await api.get('/feedback').set(authAs(admin, 'TEACHER'));
    assert.strictEqual(all.body.status, 200);
    assert.strictEqual(all.body.repo, 'esedu-tivi/ossi2.0-front');
    assert.strictEqual(all.body.githubConfigured, false);
    const mine = all.body.feedback.filter((f: { sender: { id: number } }) => f.sender?.id === student);
    assert.strictEqual(mine.length, 1);

    assert.strictEqual((await api.get('/feedback').set(authAs(teacher, 'TEACHER'))).body.status, 403);
    assert.strictEqual((await api.get('/feedback').set(authAs(student, 'STUDENT'))).body.status, 403);
    const id = mine[0].id;
    assert.strictEqual((await api.post(`/feedback/${id}/close`).set(authAs(teacher, 'TEACHER'))).body.status, 403);
    assert.strictEqual((await api.post(`/feedback/${id}/close`).set(authAs(student, 'STUDENT'))).body.status, 403);
  });

  test('an admin makes a GitHub issue with their own text and the kind\'s label', async () => {
    const id = (await send(student, 'STUDENT')).body.feedback.id;
    process.env.GITHUB_FEEDBACK_TOKEN = 'gh-test';
    process.env.GITHUB_FEEDBACK_REPO = 'esedu-tivi/testi';
    const calls: { url: string, init: RequestInit }[] = [];
    github.fetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ number: 77, html_url: 'https://github.com/esedu-tivi/testi/issues/77' }), { status: 201 });
    };

    const made = await api.post(`/feedback/${id}/issue`).set(authAs(admin, 'TEACHER')).send({ title: 'Tallennus ei toimi projektissa', body: 'Kuvaus ilman nimeä' });
    assert.strictEqual(made.body.status, 200, JSON.stringify(made.body));
    assert.strictEqual(made.body.feedback.status, 'ISSUE_CREATED');
    assert.strictEqual(made.body.feedback.issueNumber, 77);
    assert.strictEqual(made.body.feedback.handledBy.id, admin);

    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://api.github.com/repos/esedu-tivi/testi/issues');
    assert.strictEqual((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer gh-test');
    assert.deepStrictEqual(JSON.parse(String(calls[0].init.body)), { title: 'Tallennus ei toimi projektissa', body: 'Kuvaus ilman nimeä', labels: ['bug'] });

    assert.strictEqual((await api.post(`/feedback/${id}/issue`).set(authAs(admin, 'TEACHER')).send({ title: 'x', body: '' })).body.status, 409);
    assert.ok(await prisma.activityLog.findFirst({ where: { action: 'FEEDBACK_ISSUE', userId: admin } }));
    const mine = await api.get('/feedback/mine').set(authAs(student, 'STUDENT'));
    assert.strictEqual(mine.body.feedback[0].issueUrl, 'https://github.com/esedu-tivi/testi/issues/77');
  });

  test('without a token, or when GitHub refuses, nothing changes', async () => {
    const id = (await send(student, 'STUDENT')).body.feedback.id;
    assert.strictEqual((await api.post(`/feedback/${id}/issue`).set(authAs(admin, 'TEACHER')).send({ title: 'x', body: 'y' })).body.status, 503);
    process.env.GITHUB_FEEDBACK_TOKEN = 'gh-test';
    github.fetch = async () => new Response('Bad credentials', { status: 401 });
    assert.strictEqual((await api.post(`/feedback/${id}/issue`).set(authAs(admin, 'TEACHER')).send({ title: 'x', body: 'y' })).body.status, 502);
    assert.strictEqual((await prisma.feedback.findUniqueOrThrow({ where: { id } })).status, 'NEW');
  });

  test('an admin closes, records an issue made in GitHub, and reopens', async () => {
    const id = (await send(student, 'STUDENT')).body.feedback.id;
    const closed = await api.post(`/feedback/${id}/close`).set(authAs(admin, 'TEACHER')).send({});
    assert.strictEqual(closed.body.feedback.status, 'CLOSED');
    assert.strictEqual((await api.post(`/feedback/${id}/close`).set(authAs(admin, 'TEACHER')).send({ issueUrl: 'https://example.com/1' })).body.status, 400);

    const linked = await api.post(`/feedback/${id}/close`).set(authAs(admin, 'TEACHER')).send({ issueUrl: 'https://github.com/esedu-tivi/ossi2.0-front/issues/12/' });
    assert.strictEqual(linked.body.feedback.status, 'ISSUE_CREATED');
    assert.strictEqual(linked.body.feedback.issueNumber, 12);
    assert.strictEqual(linked.body.feedback.issueUrl, 'https://github.com/esedu-tivi/ossi2.0-front/issues/12');

    const reopened = await api.post(`/feedback/${id}/reopen`).set(authAs(admin, 'TEACHER'));
    assert.strictEqual(reopened.body.feedback.status, 'NEW');
    assert.strictEqual(reopened.body.feedback.issueUrl, null);
    assert.strictEqual((await api.post('/feedback/999999/close').set(authAs(admin, 'TEACHER')).send({})).body.status, 404);
  });

  test('a deleted sender\'s feedback stays without the sender', async () => {
    const other = await createTestUser('STUDENT');
    const id = (await send(other, 'STUDENT')).body.feedback.id;
    await deleteTestUsers([other]);
    assert.strictEqual((await prisma.feedback.findUniqueOrThrow({ where: { id } })).senderId, null);
  });
});

test('GitHub issue addresses', () => {
  assert.deepStrictEqual(parseIssueUrl('https://github.com/esedu-tivi/ossi-api/issues/5'), { url: 'https://github.com/esedu-tivi/ossi-api/issues/5', number: 5 });
  assert.strictEqual(parseIssueUrl('https://github.com/esedu-tivi/ossi-api/pull/5'), null);
  assert.strictEqual(parseIssueUrl('javascript:alert(1)'), null);
});
