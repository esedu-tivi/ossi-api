// Telling the admins of first logins: notifications, an email of staff, and a daily summary of
// students (see utils/new-users.ts).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import prisma from 'prisma-orm';
import { announceNewUsers, digestCutoff, sendStudentDigest } from '../src/utils/new-users.js';
import type { Mail } from '../src/utils/mailer.js';
import { createTestUser, deleteTestUsers } from './test-helper.js';

let admin: number, adminEmail: string, student: number, staff: number;
let published: { recipients: number[], notification: { type: string, userId: number, message: string } }[];
let mails: Mail[];

const deps = (now = new Date(), publishResult: boolean | void = true, failMail = false) => ({
  now,
  publish: (payload: unknown) => { published.push(payload as typeof published[number]); return publishResult; },
  sendMail: async (mail: Mail) => { if (failMail) throw new Error('SMTP down'); mails.push(mail); return true; },
});
const announcement = (userId: number) => prisma.newUserAnnouncement.findUniqueOrThrow({ where: { userId } });
const mine = <T extends { notification?: { userId: number } }>(items: T[]) => items.filter(p => [student, staff].includes(p.notification?.userId ?? -1));

before(async () => {
  [admin, student, staff] = await Promise.all([createTestUser('TEACHER', 'ADMIN'), createTestUser('STUDENT'), createTestUser('TEACHER', 'PENDING')]);
  adminEmail = (await prisma.user.findUniqueOrThrow({ where: { id: admin } })).email;
  await prisma.user.update({ where: { id: student }, data: { firstName: 'Uusi', lastName: 'Opiskelija' } });
  await prisma.user.update({ where: { id: staff }, data: { firstName: 'Uusi', lastName: 'Opettaja' } });
});

beforeEach(async () => {
  published = [];
  mails = [];
  await prisma.newUserAnnouncement.deleteMany({ where: { userId: { in: [student, staff] } } });
  await prisma.newUserAnnouncement.createMany({ data: [{ userId: student }, { userId: staff }] });
});

after(async () => {
  await prisma.newUserAnnouncement.deleteMany({ where: { userId: { in: [student, staff] } } });
  await deleteTestUsers([admin, student, staff]);
  await prisma.$disconnect();
});

test('the admins get a notification of each new user, and an email of staff at once', async () => {
  await announceNewUsers(deps());
  const notes = mine(published);
  assert.deepStrictEqual(notes.map(n => n.notification.type), ['NewUser', 'NewUser']);
  assert.ok(notes.every(n => n.recipients.includes(admin)));
  assert.match(notes.find(n => n.notification.userId === student)!.notification.message, /Uusi opiskelija .*Uusi Opiskelija/);
  assert.match(notes.find(n => n.notification.userId === staff)!.notification.message, /Odottaa hyväksyntää/);

  const staffMails = mails.filter(m => m.subject.includes('Uusi Opettaja'));
  assert.strictEqual(staffMails.length, 1);
  assert.ok(staffMails[0].to.includes(adminEmail));
  assert.match(staffMails[0].subject, /odottaa hyväksyntää/);
  assert.ok(!mails.some(m => m.subject.includes('Uusi Opiskelija')), 'no email of a student at once');

  const [s, t] = [await announcement(student), await announcement(staff)];
  assert.ok(s.notifiedAt && !s.digestedAt, 'a student waits for the summary');
  assert.ok(t.notifiedAt && t.digestedAt);

  published = [];
  await announceNewUsers(deps());
  assert.strictEqual(mine(published).length, 0, 'not told twice');
});

test('a notification not sent now is tried again', async () => {
  await announceNewUsers(deps(new Date(), false));
  assert.strictEqual((await announcement(student)).notifiedAt, null);
  await announceNewUsers(deps());
  assert.ok((await announcement(student)).notifiedAt);
});

test('the summary cutoff is the day\'s summary hour in Finnish time', () => {
  // 15:00 in Finland (winter, +02:00): yesterday's 16:00 is the cutoff.
  assert.strictEqual(digestCutoff(new Date('2026-12-04T13:00:00Z'), 16).toISOString(), '2026-12-03T14:00:00.000Z');
  // 17:00 in Finland: today's 16:00.
  assert.strictEqual(digestCutoff(new Date('2026-12-04T15:00:00Z'), 16).toISOString(), '2026-12-04T14:00:00.000Z');
  // Summer time (+03:00).
  assert.strictEqual(digestCutoff(new Date('2026-06-10T14:00:00Z'), 16).toISOString(), '2026-06-10T13:00:00.000Z');
});

test('the students who logged in before the cutoff are in one summary email a day', async () => {
  await announceNewUsers(deps());
  // Logged in yesterday at noon; the summary is sent after today's 16:00 (Finnish time).
  await prisma.newUserAnnouncement.update({ where: { userId: student }, data: { createdAt: new Date('2026-12-03T10:00:00Z') } });
  mails = [];
  const before16 = new Date('2026-12-03T13:00:00Z');
  assert.strictEqual(await sendStudentDigest(deps(before16)), 0, 'not before the day\'s summary hour');

  const after16 = new Date('2026-12-03T15:00:00Z');
  assert.ok(await sendStudentDigest(deps(after16)) >= 1);
  const summary = mails.find(m => m.text.includes('Uusi Opiskelija'));
  assert.ok(summary && summary.to.includes(adminEmail));
  assert.match(summary.subject, /uusi opiskelija|uutta opiskelijaa/);
  assert.ok((await announcement(student)).digestedAt);

  mails = [];
  await sendStudentDigest(deps(new Date('2026-12-03T15:01:00Z')));
  assert.ok(!mails.some(m => m.text.includes('Uusi Opiskelija')), 'in one summary only');
});

test('a summary that could not be sent is tried again', async () => {
  await announceNewUsers(deps());
  await prisma.newUserAnnouncement.update({ where: { userId: student }, data: { createdAt: new Date('2026-12-03T10:00:00Z') } });
  await sendStudentDigest(deps(new Date('2026-12-03T15:00:00Z'), true, true));
  assert.strictEqual((await announcement(student)).digestedAt, null);
});
