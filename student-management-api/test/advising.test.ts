// A student's vastuuohjaaja: who may set them, the absence limit and HOKS discussions, the
// advisor's own students, and when the advisor is told (an OSSI notification and the day's email).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import { logActivity } from 'prisma-orm/activity';
import app from '../src/app.js';
import { createAdvisorAlerts, notifyAdvisorAlerts, sendAdvisorDigests } from '../src/utils/advisor.js';
import type { Mail } from '../src/utils/mailer.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);
const DAY = 24 * 60 * 60 * 1000;

let advisor: number, other: number, counselor: number, pending: number, student: number, student2: number;
let groupId: number;

before(async () => {
  [advisor, other, counselor, pending, student, student2] = await Promise.all([
    createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'),
    createTestUser('TEACHER', 'PENDING'), createTestUser('STUDENT'), createTestUser('STUDENT'),
  ]);
  const group = await prisma.studentGroup.create({ data: { groupName: `Ohjausryhmä ${randomUUID()}` } });
  groupId = group.id;
  await prisma.student.updateMany({ where: { userId: { in: [student, student2] } }, data: { studentGroupId: groupId } });
});

beforeEach(async () => {
  await prisma.advisorAlert.deleteMany({ where: { studentId: { in: [student, student2] } } });
  await prisma.hoksDiscussion.deleteMany({ where: { studentId: { in: [student, student2] } } });
  await prisma.student.updateMany({ where: { userId: { in: [student, student2] } }, data: { advisorId: null, advisorAssignedAt: null, inactivityAlertDays: 14 } });
  await prisma.user.updateMany({ where: { id: { in: [student, student2] } }, data: { lastLoginAt: null } });
});

after(async () => {
  await prisma.advisorAlert.deleteMany({ where: { studentId: { in: [student, student2] } } });
  await prisma.hoksDiscussion.deleteMany({ where: { studentId: { in: [student, student2] } } });
  await prisma.student.updateMany({ where: { userId: { in: [student, student2] } }, data: { advisorId: null, studentGroupId: null } });
  await prisma.studentGroup.delete({ where: { id: groupId } });
  await prisma.activityLog.deleteMany({ where: { subjectUserId: { in: [student, student2] } } });
  await deleteTestUsers([advisor, other, counselor, pending, student, student2]);
  await prisma.$disconnect();
});

const as = (id: number, type = 'TEACHER') => authAs(id, type);
const setAdvisor = (by: number, advisorId: number | null, type = 'TEACHER') =>
  api.put(`/advising/students/${student}/advisor`).set(as(by, type)).send({ advisorId });

/** Sets the student's advisor directly, as if set `daysAgo` days before `now`. */
const assign = (id: number, now: Date, daysAgo: number) =>
  prisma.student.update({ where: { userId: id }, data: { advisorId: advisor, advisorAssignedAt: new Date(now.getTime() - daysAgo * DAY) } });

test('a teacher or a counselor sets a student\'s advisor; students and staff waiting for approval cannot', async () => {
  const set = await setAdvisor(counselor, advisor).expect(200);
  assert.strictEqual(set.body.success, true);
  assert.strictEqual(set.body.advising.advisor.id, advisor);
  assert.ok(set.body.advising.advisorAssignedAt);
  assert.strictEqual(set.body.advising.inactivityAlertDays, 14);
  // 180 days from setting the advisor, as no discussion is recorded.
  assert.ok(Math.abs(new Date(set.body.advising.hoksDueAt).getTime() - (new Date(set.body.advising.advisorAssignedAt).getTime() + 180 * DAY)) < 1000);

  assert.strictEqual((await setAdvisor(student, other, 'STUDENT')).body.status, 403);
  assert.strictEqual((await setAdvisor(pending, other)).body.status, 403);
  assert.strictEqual((await api.get(`/advising/students/${student}`).set(as(student, 'STUDENT'))).body.status, 403);
  // Only approved staff can be advisors.
  assert.strictEqual((await setAdvisor(advisor, pending)).body.status, 400);
  assert.strictEqual((await setAdvisor(advisor, student)).body.status, 400);

  const removed = await setAdvisor(advisor, null).expect(200);
  assert.strictEqual(removed.body.advising.advisor, null);
  assert.strictEqual(removed.body.advising.hoksDueAt, null);
  const log = await prisma.activityLog.findMany({ where: { subjectUserId: student, action: 'ADVISOR_SET' } });
  assert.ok(log.length >= 2);
});

test('the absence limit is 0–365 days', async () => {
  const set = await api.put(`/advising/students/${student}/inactivity-days`).set(as(advisor)).send({ days: 21 }).expect(200);
  assert.strictEqual(set.body.advising.inactivityAlertDays, 21);
  assert.strictEqual((await api.put(`/advising/students/${student}/inactivity-days`).set(as(advisor)).send({ days: 0 })).body.advising.inactivityAlertDays, 0);
  for (const days of [-1, 366, 1.5, 'x']) {
    assert.strictEqual((await api.put(`/advising/students/${student}/inactivity-days`).set(as(advisor)).send({ days })).body.status, 400, String(days));
  }
});

test('HOKS discussions are recorded and removed; the next is due 180 days after the latest', async () => {
  await setAdvisor(advisor, advisor).expect(200);
  await api.post(`/advising/students/${student}/hoks-discussions`).set(as(advisor)).send({ date: '2026-01-15' }).expect(200);
  const added = await api.post(`/advising/students/${student}/hoks-discussions`).set(as(other)).send({ date: '2026-06-01' }).expect(200);
  const discussions = added.body.advising.hoksDiscussions;
  assert.deepStrictEqual(discussions.map((d: { date: string }) => d.date), ['2026-06-01', '2026-01-15']);
  assert.strictEqual(discussions[0].recordedBy.id, other);
  assert.strictEqual(added.body.advising.hoksDueAt.slice(0, 10), '2026-11-28');

  const tomorrow = new Date(Date.now() + 2 * DAY).toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' });
  assert.strictEqual((await api.post(`/advising/students/${student}/hoks-discussions`).set(as(advisor)).send({ date: tomorrow })).body.status, 400);
  assert.strictEqual((await api.post(`/advising/students/${student}/hoks-discussions`).set(as(advisor)).send({ date: '2026-02-30' })).body.status, 400);
  assert.strictEqual((await api.post(`/advising/students/${student}/hoks-discussions`).set(as(advisor)).send({ date: '15.1.2026' })).body.status, 400);

  const removed = await api.delete(`/advising/students/${student}/hoks-discussions/${discussions[0].id}`).set(as(advisor)).expect(200);
  assert.deepStrictEqual(removed.body.advising.hoksDiscussions.map((d: { date: string }) => d.date), ['2026-01-15']);
  assert.strictEqual((await api.delete(`/advising/students/${student2}/hoks-discussions/${discussions[1].id}`).set(as(advisor))).body.status, 404);
});

test('a group\'s students get the same advisor at once, and the advisor sees them as their own', async () => {
  const set = await api.put(`/advising/groups/${groupId}/advisor`).set(as(counselor)).send({ advisorId: advisor }).expect(200);
  assert.strictEqual(set.body.changed, 2);
  await prisma.user.update({ where: { id: student }, data: { lastLoginAt: new Date(Date.now() - 20 * DAY) } });
  await prisma.user.update({ where: { id: student2 }, data: { lastLoginAt: new Date() } });

  const own = await api.get('/advising/advisees').set(as(advisor)).expect(200);
  const byId = new Map(own.body.advisees.map((a: { studentId: number }) => [a.studentId, a]));
  assert.strictEqual((byId.get(student) as { inactive: boolean }).inactive, true);
  assert.strictEqual((byId.get(student2) as { inactive: boolean }).inactive, false);
  assert.strictEqual((byId.get(student) as { hoksOverdue: boolean }).hoksOverdue, false);
  assert.strictEqual((await api.get('/advising/advisees').set(as(other))).body.advisees.length, 0);

  // Again: nothing changes.
  assert.strictEqual((await api.put(`/advising/groups/${groupId}/advisor`).set(as(counselor)).send({ advisorId: advisor })).body.changed, 0);
});

test('the list of students tells each student\'s advisor, or that there is none', async () => {
  await assign(student, new Date(), 0);
  const list = await api.get('/students').set(as(other)).expect(200);
  const byId = new Map(list.body.students.map((s: { id: number }) => [s.id, s]));
  const first = byId.get(student) as { advisor: { id: number; firstName: string } | null };
  assert.strictEqual(first.advisor?.id, advisor);
  assert.strictEqual(typeof first.advisor?.firstName, 'string');
  assert.strictEqual((byId.get(student2) as { advisor: unknown }).advisor, null);
});

test('a login is the user\'s latest login', async () => {
  await logActivity({ action: 'LOGIN', userId: student, subjectUserId: student });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: student } });
  assert.ok(user.lastLoginAt && Date.now() - user.lastLoginAt.getTime() < 60_000);
});

const alertsOf = (id: number) => prisma.advisorAlert.findMany({ where: { studentId: id }, orderBy: { createdAt: 'asc' } });

test('the advisor is told once per absence, again after a new login', async () => {
  const now = new Date('2026-12-10T08:00:00Z');
  await assign(student, now, 30);
  await prisma.user.update({ where: { id: student }, data: { lastLoginAt: new Date(now.getTime() - 13 * DAY) } });
  await createAdvisorAlerts(now);
  assert.strictEqual((await alertsOf(student)).filter(a => a.kind === 'INACTIVE').length, 0);

  const later = new Date(now.getTime() + 2 * DAY);
  await createAdvisorAlerts(later);
  await createAdvisorAlerts(new Date(later.getTime() + 3 * DAY));
  let inactive = (await alertsOf(student)).filter(a => a.kind === 'INACTIVE');
  assert.strictEqual(inactive.length, 1);
  assert.strictEqual(inactive[0].days, 15);
  assert.strictEqual(inactive[0].advisorId, advisor);

  // A login starts a new absence.
  const login = new Date(later.getTime() + 4 * DAY);
  await prisma.user.update({ where: { id: student }, data: { lastLoginAt: login } });
  await createAdvisorAlerts(new Date(login.getTime() + 13 * DAY));
  await createAdvisorAlerts(new Date(login.getTime() + 14 * DAY));
  inactive = (await alertsOf(student)).filter(a => a.kind === 'INACTIVE');
  assert.strictEqual(inactive.length, 2);

  // 0 days: not told.
  await prisma.student.update({ where: { userId: student2 }, data: { advisorId: advisor, advisorAssignedAt: now, inactivityAlertDays: 0 } });
  await createAdvisorAlerts(new Date(now.getTime() + 100 * DAY));
  assert.strictEqual((await alertsOf(student2)).filter(a => a.kind === 'INACTIVE').length, 0);
});

test('the HOKS discussion is reminded 180 days after the latest, and every 30 days until one is recorded', async () => {
  const now = new Date('2026-12-10T08:00:00Z');
  await prisma.student.update({ where: { userId: student }, data: { inactivityAlertDays: 0 } });
  await assign(student, now, 400);
  await prisma.hoksDiscussion.create({ data: { studentId: student, date: new Date(now.getTime() - 179 * DAY) } });
  await createAdvisorAlerts(now);
  assert.strictEqual((await alertsOf(student)).length, 0);

  const due = new Date(now.getTime() + 1 * DAY);
  await createAdvisorAlerts(due);
  await createAdvisorAlerts(new Date(due.getTime() + 29 * DAY));
  assert.strictEqual((await alertsOf(student)).length, 1);
  await createAdvisorAlerts(new Date(due.getTime() + 30 * DAY));
  const reminders = await alertsOf(student);
  assert.deepStrictEqual(reminders.map(a => [a.kind, a.days]), [['HOKS_DUE', 180], ['HOKS_DUE', 210]]);

  // Recorded: no reminder until 180 days after it.
  await prisma.hoksDiscussion.create({ data: { studentId: student, date: new Date(due.getTime() + 31 * DAY) } });
  await createAdvisorAlerts(new Date(due.getTime() + 60 * DAY));
  assert.strictEqual((await alertsOf(student)).length, 2);
});

test('without a discussion recorded, the reminder comes 180 days after the advisor was set', async () => {
  const now = new Date('2026-12-10T08:00:00Z');
  await prisma.student.update({ where: { userId: student }, data: { inactivityAlertDays: 0 } });
  await assign(student, now, 179);
  await createAdvisorAlerts(now);
  assert.strictEqual((await alertsOf(student)).length, 0);
  await createAdvisorAlerts(new Date(now.getTime() + DAY));
  assert.deepStrictEqual((await alertsOf(student)).map(a => a.kind), ['HOKS_DUE']);
});

test('the advisor gets an OSSI notification at once and the day\'s email in the morning', async () => {
  const now = new Date('2026-12-10T05:00:00Z'); // 7.00 in Finland
  await assign(student, now, 30);
  await prisma.user.update({ where: { id: student }, data: { lastLoginAt: new Date(now.getTime() - 20 * DAY) } });
  await createAdvisorAlerts(now);

  // Redis not connected: tried again.
  assert.strictEqual(await notifyAdvisorAlerts({ publish: () => false, sendMail: async () => true, now }), 0);
  const published: { recipients: number[]; notification: Record<string, unknown> }[] = [];
  await notifyAdvisorAlerts({ publish: payload => { published.push(payload as never); }, sendMail: async () => true, now });
  const mine = published.filter(p => p.notification.studentId === student);
  assert.deepStrictEqual(mine.map(p => [p.recipients, p.notification.type, p.notification.alertKind]), [[[advisor], 'AdvisorAlert', 'INACTIVE']]);
  assert.match(String(mine[0].notification.message), /ei ole kirjautunut OSSIin 20 päivään/);

  // Before 8.00 the alerts of the night wait; at 8.00 one email per advisor.
  const mails: Mail[] = [];
  const sendMail = async (mail: Mail) => { mails.push(mail); return true; };
  await sendAdvisorDigests({ publish: () => true, sendMail, now: new Date('2026-12-10T05:30:00Z') });
  assert.strictEqual(mails.length, 0);
  await sendAdvisorDigests({ publish: () => true, sendMail, now: new Date('2026-12-10T06:05:00Z') });
  const toAdvisor = mails.filter(m => m.text.includes('ei ole kirjautunut OSSIin 20 päivään'));
  assert.strictEqual(toAdvisor.length, 1);
  assert.match(toAdvisor[0].subject, /ohjattaviesi tilanne/);
  // Sent once.
  await sendAdvisorDigests({ publish: () => true, sendMail, now: new Date('2026-12-10T07:00:00Z') });
  assert.strictEqual(mails.filter(m => m.text.includes('ei ole kirjautunut OSSIin 20 päivään')).length, 1);
  assert.ok((await alertsOf(student)).every(a => a.emailedAt));
});
