// The activity log (issue #93): the services log actions, the user interface logs views,
// who may see what, and old entries are removed.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import { logActivity, removeOldActivity } from 'prisma-orm/activity';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let student: number, other: number, admin: number, teacher: number, pending: number, project: number, part: number;
let users: number[];

const entries = (where: object = {}) => prisma.activityLog.findMany({ where: { ...where, OR: [{ userId: { in: users } }, { subjectUserId: { in: users } }] }, orderBy: { id: 'asc' } });
const log = (as: [number, string], query: Record<string, string | number> = {}) =>
  api.get('/activity').query(query).set(authAs(...as)).expect(200).then(r => r.body);

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [student, other, admin, teacher, pending] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER', 'ADMIN'),
    createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'PENDING'),
  ]);
  users = [student, other, admin, teacher, pending];
  project = (await prisma.qualificationProject.create({ data: { name: 'Lokiprojekti', duration: 1, isActive: true } })).id;
  part = (await prisma.qualificationUnitPart.findFirstOrThrow({ orderBy: { id: 'asc' } })).id;
});

beforeEach(async () => {
  await prisma.activityLog.deleteMany({ where: { OR: [{ userId: { in: users } }, { subjectUserId: { in: users } }] } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [student, other] } } });
});

after(async () => {
  await prisma.activityLog.deleteMany({ where: { OR: [{ userId: { in: users } }, { subjectUserId: { in: users } }] } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: project } });
  await deleteTestUsers(users);
  await prisma.$disconnect();
});

test('starting, cancelling and reviewing a project are logged with who did it and whose project it is', async () => {
  await api.post('/students/assignProjectToStudent').set(authAs(student, 'STUDENT')).send({ studentId: student, projectId: project }).expect(200);
  await api.delete('/students/unassignProjectFromStudent').set(authAs(student, 'STUDENT')).send({ studentId: student, projectId: project }).expect(200);
  await api.post('/students/assignProjectToStudent').set(authAs(teacher, 'TEACHER')).send({ studentId: student, projectId: project }).expect(200);
  await prisma.assignedProjectsForStudent.update({ where: { studentId_projectId: { studentId: student, projectId: project } }, data: { projectStatus: 'RETURNED' } });
  const accepted = await api.patch(`/qualification/projects/${project}/change_status`).set(authAs(teacher, 'TEACHER')).send({ studentId: student, status: 'ACCEPTED' }).expect(200);
  assert.strictEqual(accepted.body.success, true);

  const rows = await entries({ projectId: project });
  assert.deepStrictEqual(rows.map(r => [r.action, r.userId, r.subjectUserId]), [
    ['PROJECT_START', student, student],
    ['PROJECT_CANCEL', student, student],
    ['PROJECT_START', teacher, student],
    ['PROJECT_ACCEPT', teacher, student],
  ]);
  assert.deepStrictEqual(rows[3]!.details, { acknowledged: 0 });
});

test('approving a staff member and changing a role are logged', async () => {
  await api.put(`/staff/${pending}/role`).set(authAs(admin, 'TEACHER')).send({ role: 'TEACHER' }).expect(200);
  await api.put(`/staff/${pending}/role`).set(authAs(admin, 'TEACHER')).send({ role: 'COUNSELOR' }).expect(200);
  await api.put(`/staff/${pending}/role`).set(authAs(admin, 'TEACHER')).send({ role: 'COUNSELOR' }).expect(200);
  const rows = await entries({ subjectUserId: pending });
  assert.deepStrictEqual(rows.map(r => [r.action, r.userId, r.details]), [
    ['STAFF_APPROVE', admin, { from: 'PENDING', to: 'TEACHER' }],
    ['STAFF_ROLE_CHANGE', admin, { from: 'TEACHER', to: 'COUNSELOR' }],
  ]);
  await prisma.teacher.update({ where: { userId: pending }, data: { role: 'PENDING' } });
});

test('the user interface logs views, the same view at most once a minute, and only views', async () => {
  const view = (body: object, as: [number, string] = [student, 'STUDENT']) => api.post('/activity/views').set(authAs(...as)).send(body).expect(200).then(r => r.body);
  assert.strictEqual((await view({ action: 'PROJECT_VIEW', projectId: project })).logged, true);
  assert.strictEqual((await view({ action: 'PROJECT_VIEW', projectId: project })).logged, false);
  assert.strictEqual((await view({ action: 'THEME_VIEW', partId: part })).logged, true);
  // A teacher opening a student's project: the view is in the student's log.
  assert.strictEqual((await view({ action: 'PROJECT_VIEW', projectId: project, studentId: student }, [teacher, 'TEACHER'])).logged, true);

  assert.strictEqual((await view({ action: 'LOGIN' })).status, 400);
  assert.strictEqual((await view({ action: 'THEME_VIEW' })).status, 400);
  assert.strictEqual((await view({ action: 'PROJECT_VIEW', projectId: 99999999 })).status, 404);

  const rows = await entries();
  assert.deepStrictEqual(rows.map(r => [r.action, r.userId, r.subjectUserId, r.projectId, r.partId]), [
    ['PROJECT_VIEW', student, student, project, null],
    ['THEME_VIEW', student, student, null, part],
    ['PROJECT_VIEW', teacher, student, project, null],
  ]);
});

test('an admin sees the whole log, a teacher a student\'s log, a student their own', async () => {
  await logActivity([
    { action: 'LOGIN', userId: student, subjectUserId: student },
    { action: 'PROJECT_START', userId: student, subjectUserId: student, projectId: project },
    { action: 'LOGIN', userId: other, subjectUserId: other },
    { action: 'LOGIN', userId: teacher, subjectUserId: teacher },
  ]);

  const own = await log([student, 'STUDENT']);
  assert.deepStrictEqual(own.entries.map((e: { action: string }) => e.action), ['PROJECT_START', 'LOGIN']);
  assert.strictEqual(own.entries[0].project.name, 'Lokiprojekti');
  assert.strictEqual(own.entries[0].user.id, student);
  assert.strictEqual((await log([student, 'STUDENT'], { studentId: other })).status, 403);

  assert.strictEqual((await log([teacher, 'TEACHER'])).status, 403);
  assert.strictEqual((await log([teacher, 'TEACHER'], { studentId: admin })).status, 403);
  assert.strictEqual((await log([teacher, 'TEACHER'], { studentId: other })).total, 1);

  const all = await log([admin, 'TEACHER'], { action: 'LOGIN', pageSize: 2 });
  assert.strictEqual(all.success, true);
  assert.ok(all.total >= 3);
  assert.strictEqual(all.entries.length, 2);
  assert.ok(all.entries.every((e: { action: string }) => e.action === 'LOGIN'));
  assert.strictEqual((await log([admin, 'TEACHER'], { action: 'NOT_AN_ACTION' })).status, 400);

  const filtered = await log([admin, 'TEACHER'], { studentId: student, projectId: project, from: new Date(Date.now() - 60000).toISOString() });
  assert.deepStrictEqual(filtered.entries.map((e: { action: string }) => e.action), ['PROJECT_START']);
  assert.strictEqual((await log([admin, 'TEACHER'], { studentId: student, to: '2000-01-01T00:00:00Z' })).total, 0);
});

test('old entries are removed after the retention time, and a failed write does not throw', async () => {
  const old = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
  await prisma.activityLog.create({ data: { action: 'LOGIN', userId: student, subjectUserId: student, createdAt: old } });
  await logActivity({ action: 'LOGIN', userId: student, subjectUserId: student });

  process.env.ACTIVITY_LOG_RETENTION_DAYS = '500';
  await removeOldActivity();
  assert.strictEqual((await entries()).length, 2);
  delete process.env.ACTIVITY_LOG_RETENTION_DAYS;
  assert.ok(await removeOldActivity() >= 1);
  assert.strictEqual((await entries()).length, 1);

  // An unknown user breaks the foreign key: nothing is written and nothing is thrown.
  await logActivity({ action: 'LOGIN', userId: 99999999 });
  assert.strictEqual(await prisma.activityLog.count({ where: { userId: 99999999 } }), 0);
});
