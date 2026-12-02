// Students may only handle their own projects and worktime entries (issue #57).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';

const api = supertest(app);

let own: number, other: number, teacher: number, supervisor: number, project: number;

const token = (id: number, type: string) => jwt.sign({ id, type }, 'test-secret');
const as = (id: number, type: string) => ({ Authorization: token(id, type) });
const asStudent = () => as(own, 'STUDENT');

async function createUser(scope: 'STUDENT' | 'TEACHER' | 'JOB_SUPERVISOR') {
  const user = await prisma.user.create({
    data: {
      firstName: 'Testi', lastName: scope, email: `${randomUUID()}@access.test`, phoneNumber: '-',
      scope, oid: randomUUID(),
    },
  });
  if (scope === 'STUDENT') await prisma.student.create({ data: { userId: user.id } });
  if (scope === 'TEACHER') await prisma.teacher.create({ data: { userId: user.id } });
  return user.id;
}

const assigned = (studentId: number) => prisma.assignedProjectsForStudent.findUniqueOrThrow({
  where: { studentId_projectId: { studentId, projectId: project } },
});
const worktimeCount = (studentId: number) => prisma.worktimeEntries.count({ where: { studentId } });

const entry = { startDate: '2026-12-01T08:00:00Z', endDate: '2026-12-01T10:00:00Z', description: 'Työtä' };

before(async () => {
  [own, other, teacher, supervisor] = await Promise.all([
    createUser('STUDENT'), createUser('STUDENT'), createUser('TEACHER'), createUser('JOB_SUPERVISOR'),
  ]);
  project = (await prisma.qualificationProject.create({ data: { name: 'Oikeustesti', duration: 5, isActive: true } })).id;
});

beforeEach(async () => {
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.assignedProjectsForStudent.createMany({
    data: [{ studentId: own, projectId: project }, { studentId: other, projectId: project }],
  });
});

after(async () => {
  const users = [own, other, teacher, supervisor];
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await prisma.student.deleteMany({ where: { userId: { in: users } } });
  await prisma.teacher.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

const update = (headers: object, studentId: number, change: object) =>
  api.put('/students/updateStudentProject').set(headers).send({ studentId, projectId: project, update: change }).expect(200);

test('a student cannot update another student\'s project', async () => {
  const response = await update(asStudent(), other, { projectReport: 'Muutettu' });
  assert.strictEqual(response.body.status, 403);
  assert.strictEqual((await assigned(other)).projectReport, null);
});

test('a student cannot accept or reject their own project', async () => {
  for (const projectStatus of ['ACCEPTED', 'REJECTED']) {
    const response = await update(asStudent(), own, { projectStatus });
    assert.strictEqual(response.body.status, 403);
  }
  assert.strictEqual((await assigned(own)).projectStatus, 'WORKING');
});

test('a student cannot change the teacher\'s fields', async () => {
  for (const change of [{ teacherComment: 'Hyvä' }, { deadlineDate: '2030-01-01T00:00:00Z' }, { startDate: '2020-01-01T00:00:00Z' }]) {
    const response = await update(asStudent(), own, change);
    assert.strictEqual(response.body.status, 403);
  }
  const project = await assigned(own);
  assert.strictEqual(project.teacherComment, null);
  assert.strictEqual(project.deadlineDate, null);
});

test('a student can write and return their own project', async () => {
  const response = await update(asStudent(), own, { projectPlan: 'Suunnitelma', projectReport: 'Raportti', projectStatus: 'RETURNED' });
  assert.strictEqual(response.body.success, true);
  const project = await assigned(own);
  assert.deepStrictEqual([project.projectPlan, project.projectReport, project.projectStatus], ['Suunnitelma', 'Raportti', 'RETURNED']);
});

test('a teacher can accept a project with feedback', async () => {
  const response = await update(as(teacher, 'TEACHER'), own, { projectStatus: 'ACCEPTED', teacherComment: 'Hyvä' });
  assert.strictEqual(response.body.success, true);
  const project = await assigned(own);
  assert.deepStrictEqual([project.projectStatus, project.teacherComment], ['ACCEPTED', 'Hyvä']);
});

test('a job supervisor cannot update a student\'s project', async () => {
  const response = await update(as(supervisor, 'JOB_SUPERVISOR'), own, { projectReport: 'Muutettu' });
  assert.strictEqual(response.body.status, 403);
});

test('a student cannot add worktime for another student', async () => {
  const response = await api.post('/students/createWorktimeEntry').set(asStudent())
    .send({ studentId: other, projectId: project, entry }).expect(200);
  assert.strictEqual(response.body.status, 403);
  assert.strictEqual(await worktimeCount(other), 0);
});

test('a student can add and delete their own worktime', async () => {
  const created = await api.post('/students/createWorktimeEntry').set(asStudent())
    .send({ studentId: own, projectId: project, entry }).expect(200);
  assert.strictEqual(created.body.success, true);

  const deleted = await api.delete('/students/deleteWorktimeEntry').set(asStudent()).send({ id: created.body.entry.id }).expect(200);
  assert.strictEqual(deleted.body.success, true);
  assert.strictEqual(await worktimeCount(own), 0);
});

test('a student cannot delete another student\'s worktime', async () => {
  const created = await prisma.worktimeEntries.create({
    data: { studentId: other, projectId: project, startDate: entry.startDate, endDate: entry.endDate, description: entry.description },
  });
  const response = await api.delete('/students/deleteWorktimeEntry').set(asStudent()).send({ id: created.id }).expect(200);
  assert.strictEqual(response.body.status, 403);
  assert.strictEqual(await worktimeCount(other), 1);
});

test('a student cannot assign or unassign projects for another student', async () => {
  await prisma.assignedProjectsForStudent.delete({ where: { studentId_projectId: { studentId: other, projectId: project } } });
  const assign = await api.post('/students/assignProjectToStudent').set(asStudent())
    .send({ studentId: other, projectId: project }).expect(200);
  assert.strictEqual(assign.body.status, 403);

  await prisma.assignedProjectsForStudent.create({ data: { studentId: other, projectId: project } });
  const unassign = await api.delete('/students/unassignProjectFromStudent').set(asStudent())
    .send({ studentId: other, projectId: project }).expect(200);
  assert.strictEqual(unassign.body.status, 403);
  assert.ok(await assigned(other));
});

test('a student can assign and unassign their own project', async () => {
  await prisma.assignedProjectsForStudent.delete({ where: { studentId_projectId: { studentId: own, projectId: project } } });
  const assign = await api.post('/students/assignProjectToStudent').set(asStudent())
    .send({ studentId: own, projectId: project }).expect(200);
  assert.strictEqual(assign.body.success, true);

  const unassign = await api.delete('/students/unassignProjectFromStudent').set(asStudent())
    .send({ studentId: own, projectId: project }).expect(200);
  assert.strictEqual(unassign.body.success, true);
});
