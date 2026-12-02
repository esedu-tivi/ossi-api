// Status changes of a student's project, the conditions for returning it, and the
// return and review timestamps (issue #58).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let student: number, teacher: number, project: number;

const key = () => ({ studentId_projectId: { studentId: student, projectId: project } });
const assigned = () => prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key() });
const setProject = (data: object) => prisma.assignedProjectsForStudent.update({ where: key(), data });
const addWorktime = () => prisma.worktimeEntries.create({
  data: { studentId: student, projectId: project, startDate: '2026-12-01T08:00:00Z', endDate: '2026-12-01T10:00:00Z', description: 'Työtä' },
});

/** The student saves their project (updateStudentProject). */
const save = (update: object, headers = authAs(student, 'STUDENT')) =>
  api.put('/students/updateStudentProject').set(headers).send({ studentId: student, projectId: project, update }).expect(200);

/** A teacher reviews the project (changeProjectStatus). */
const review = (status: string, teacherComment?: string) =>
  api.patch(`/qualification/projects/${project}/change_status`).set(authAs(teacher, 'TEACHER'))
    .send({ status, studentId: student, teacherComment }).expect(200);

before(async () => {
  [student, teacher] = await Promise.all([createTestUser('STUDENT'), createTestUser('TEACHER')]);
  project = (await prisma.qualificationProject.create({ data: { name: 'Tilatesti', duration: 5, isActive: true } })).id;
});

beforeEach(async () => {
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.assignedProjectsForStudent.create({ data: { studentId: student, projectId: project } });
});

after(async () => {
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await deleteTestUsers([student, teacher]);
  await prisma.$disconnect();
});

test('returning needs a report', async () => {
  await addWorktime();
  for (const projectReport of [undefined, '<p></p>', '<p>&nbsp;</p>']) {
    const response = await save({ projectReport, projectStatus: 'RETURNED' });
    assert.strictEqual(response.body.status, 400);
    assert.match(response.body.message, /raportti/);
  }
  assert.strictEqual((await assigned()).projectStatus, 'WORKING');
});

test('returning needs a worktime entry', async () => {
  const response = await save({ projectReport: '<p>Raportti</p>', projectStatus: 'RETURNED' });
  assert.strictEqual(response.body.status, 400);
  assert.match(response.body.message, /työaikaa/);
  assert.strictEqual((await assigned()).projectStatus, 'WORKING');
});

test('returning saves the report and the return time', async () => {
  await addWorktime();
  const before = Date.now();
  const response = await save({ projectReport: '<p>Raportti</p>', projectStatus: 'RETURNED' });
  assert.strictEqual(response.body.success, true);
  const saved = await assigned();
  assert.strictEqual(saved.projectStatus, 'RETURNED');
  assert.strictEqual(saved.projectReport, '<p>Raportti</p>');
  assert.ok(saved.returnedAt && saved.returnedAt.getTime() >= before - 1000);
});

test('a returned or accepted project cannot be changed by the student', async () => {
  for (const projectStatus of ['RETURNED', 'ACCEPTED'] as const) {
    await setProject({ projectStatus, projectReport: '<p>Raportti</p>' });
    for (const update of [{ projectReport: '<p>Muutettu</p>' }, ...(projectStatus === 'ACCEPTED' ? [{ projectStatus: 'WORKING' }] : [])]) {
      const response = await save(update);
      assert.strictEqual(response.body.status, 400);
    }
    assert.strictEqual((await assigned()).projectReport, '<p>Raportti</p>');
  }
});

test('saving with the current status is allowed', async () => {
  const response = await save({ projectPlan: '<p>Suunnitelma</p>', projectStatus: 'WORKING' });
  assert.strictEqual(response.body.success, true);
  assert.strictEqual((await assigned()).projectPlan, '<p>Suunnitelma</p>');
});

test('a teacher accepts a returned project', async () => {
  await setProject({ projectStatus: 'RETURNED' });
  const response = await review('ACCEPTED', '<p>Hyvä</p>');
  assert.strictEqual(response.body.success, true);
  const saved = await assigned();
  assert.deepStrictEqual([saved.projectStatus, saved.teacherComment, saved.reviewedById], ['ACCEPTED', '<p>Hyvä</p>', teacher]);
  assert.ok(saved.reviewedAt);
});

test('only a returned project can be reviewed', async () => {
  for (const projectStatus of ['WORKING', 'ACCEPTED', 'REJECTED'] as const) {
    await setProject({ projectStatus });
    const response = await review('ACCEPTED');
    assert.strictEqual(response.body.status, 400);
    assert.strictEqual((await assigned()).projectStatus, projectStatus);
  }
});

test('returning for corrections needs feedback', async () => {
  await setProject({ projectStatus: 'RETURNED' });
  for (const comment of [undefined, '', '<p></p>']) {
    const response = await review('REJECTED', comment);
    assert.strictEqual(response.body.status, 400);
  }
  assert.strictEqual((await assigned()).projectStatus, 'RETURNED');

  const response = await review('REJECTED', '<p>Lisää testit</p>');
  assert.strictEqual(response.body.success, true);
  assert.strictEqual((await assigned()).projectStatus, 'REJECTED');
});

test('the student can correct and return a project returned for corrections', async () => {
  await addWorktime();
  await setProject({ projectStatus: 'REJECTED', projectReport: '<p>Raportti</p>', teacherComment: '<p>Korjaa</p>' });

  const corrected = await save({ projectReport: '<p>Korjattu raportti</p>' });
  assert.strictEqual(corrected.body.success, true);

  const returned = await save({ projectStatus: 'RETURNED' });
  assert.strictEqual(returned.body.success, true);
  const saved = await assigned();
  assert.deepStrictEqual([saved.projectStatus, saved.projectReport], ['RETURNED', '<p>Korjattu raportti</p>']);
});

test('the student can cancel a return before the review', async () => {
  await setProject({ projectStatus: 'RETURNED', returnedAt: new Date(), projectReport: '<p>Raportti</p>' });
  const response = await save({ projectStatus: 'WORKING' });
  assert.strictEqual(response.body.success, true);
  const saved = await assigned();
  assert.deepStrictEqual([saved.projectStatus, saved.returnedAt], ['WORKING', null]);

  // Back at work, the project can be changed and returned again.
  await addWorktime();
  const changed = await save({ projectReport: '<p>Täydennetty</p>', projectStatus: 'RETURNED' });
  assert.strictEqual(changed.body.success, true);
  assert.strictEqual((await assigned()).projectReport, '<p>Täydennetty</p>');
});

test('an accepted project or one returned for corrections cannot be put back to work', async () => {
  for (const projectStatus of ['ACCEPTED', 'REJECTED'] as const) {
    await setProject({ projectStatus });
    const response = await save({ projectStatus: 'WORKING' });
    assert.strictEqual(response.body.status, 400);
    assert.strictEqual((await assigned()).projectStatus, projectStatus);
  }
});

test('a teacher accepting through updateStudentProject follows the same rules', async () => {
  const notReturned = await save({ projectStatus: 'ACCEPTED' }, authAs(teacher, 'TEACHER'));
  assert.strictEqual(notReturned.body.status, 400);

  await setProject({ projectStatus: 'RETURNED' });
  const accepted = await save({ projectStatus: 'ACCEPTED', teacherComment: 'Hyvä' }, authAs(teacher, 'TEACHER'));
  assert.strictEqual(accepted.body.success, true);
  const saved = await assigned();
  assert.deepStrictEqual([saved.projectStatus, saved.reviewedById], ['ACCEPTED', teacher]);
});

test('the review fields are returned with the student\'s projects', async () => {
  await setProject({ projectStatus: 'RETURNED', returnedAt: new Date('2026-12-01T10:00:00Z') });
  await review('ACCEPTED');
  const response = await api.get(`/students/${student}/single_assigned_project/${project}`).expect(200);
  const { returnedAt, reviewedAt, reviewedBy } = response.body.project;
  assert.strictEqual(returnedAt, '2026-12-01T10:00:00.000Z');
  assert.ok(reviewedAt);
  assert.deepStrictEqual(reviewedBy, { id: teacher, firstName: 'Testi', lastName: 'TEACHER' });

  const list = await api.get(`/students/${student}/assigned_projects`).expect(200);
  assert.deepStrictEqual(list.body.assignedProjects[0].reviewedBy, reviewedBy);
});

test('a student can cancel only a project at work', async () => {
  const unassign = (headers: object) => api.delete('/students/unassignProjectFromStudent').set(headers)
    .send({ studentId: student, projectId: project }).expect(200);

  for (const projectStatus of ['RETURNED', 'ACCEPTED', 'REJECTED'] as const) {
    await setProject({ projectStatus });
    const response = await unassign(authAs(student, 'STUDENT'));
    assert.strictEqual(response.body.status, 400);
    assert.ok(await assigned());
  }

  await setProject({ projectStatus: 'WORKING' });
  await addWorktime();
  const cancelled = await unassign(authAs(student, 'STUDENT'));
  assert.strictEqual(cancelled.body.success, true);
  assert.strictEqual(await prisma.assignedProjectsForStudent.count({ where: { studentId: student, projectId: project } }), 0);
  assert.strictEqual(await prisma.worktimeEntries.count({ where: { studentId: student, projectId: project } }), 0);
});

test('a teacher can remove a project in any status', async () => {
  await setProject({ projectStatus: 'ACCEPTED' });
  const response = await api.delete('/students/unassignProjectFromStudent').set(authAs(teacher, 'TEACHER'))
    .send({ studentId: student, projectId: project }).expect(200);
  assert.strictEqual(response.body.success, true);
});
