// Teachers' roles and the approval of new staff (issue #75).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { rolesFor } from '../src/utils/teacher-roles.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let admin: number, teacher: number, counselor: number, pending: number, student: number;
const as = (id: number) => authAs(id, 'TEACHER');

before(async () => {
  [admin, teacher, counselor, pending, student] = await Promise.all([
    createTestUser('TEACHER', 'ADMIN'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'),
    createTestUser('TEACHER', 'PENDING'), createTestUser('STUDENT'),
  ]);
});

after(async () => {
  await deleteTestUsers([admin, teacher, counselor, pending, student]);
  await prisma.$disconnect();
});

describe('rolesFor', () => {
  test('the curriculum is for admins, reviewing for teachers, HOKS for all', () => {
    assert.deepStrictEqual(rolesFor('POST', '/qualification/projects'), ['ADMIN']);
    assert.deepStrictEqual(rolesFor('PUT', '/qualification/parts/3'), ['ADMIN']);
    assert.deepStrictEqual(rolesFor('POST', '/qualification/sync'), ['ADMIN']);
    assert.deepStrictEqual(rolesFor('POST', '/legacy-ossi/projects'), ['ADMIN']);
    assert.deepStrictEqual(rolesFor('PATCH', '/qualification/projects/3/change_status'), ['ADMIN', 'TEACHER']);
    assert.deepStrictEqual(rolesFor('PUT', '/students/updateStudentProject'), ['ADMIN', 'TEACHER']);
    assert.deepStrictEqual(rolesFor('POST', '/workplace'), ['ADMIN', 'TEACHER']);
    assert.deepStrictEqual(rolesFor('POST', '/students/5/qualification_title'), ['ADMIN', 'TEACHER', 'COUNSELOR']);
    assert.deepStrictEqual(rolesFor('POST', '/students/5/qualification_completion'), ['ADMIN', 'TEACHER', 'COUNSELOR']);
    assert.deepStrictEqual(rolesFor('DELETE', '/students/5/assigned_qualification_units/7'), ['ADMIN', 'TEACHER', 'COUNSELOR']);
    assert.deepStrictEqual(rolesFor('GET', '/students'), ['ADMIN', 'TEACHER', 'COUNSELOR']);
    assert.deepStrictEqual(rolesFor('GET', '/staff'), ['ADMIN']);
  });
});

const status = async (request: supertest.Test) => (await request.expect(200)).body.status ?? 200;

test('a teacher waiting for approval can only read their own profile', async () => {
  assert.strictEqual(await status(api.get('/students').set(as(pending))), 403);
  assert.strictEqual(await status(api.get(`/teachers/${admin}`).set(as(pending))), 403);
  const own = await api.get(`/teachers/${pending}`).set(as(pending)).expect(200);
  assert.strictEqual(own.body.teacher.role, 'PENDING');
});

test('only an admin changes the curriculum', async () => {
  for (const id of [teacher, counselor]) {
    const response = await api.post('/qualification/projects').set(as(id)).send({ project: {} }).expect(200);
    assert.strictEqual(response.body.status, 403);
    assert.match(response.body.message, /pääkäyttäjä/);
  }
  assert.strictEqual(await status(api.post('/qualification/sync').set(as(teacher))), 403);
  assert.strictEqual(await status(api.post('/legacy-ossi/projects').set(as(teacher)).send({})), 403);
  for (const id of [teacher, counselor]) {
    assert.strictEqual(await status(api.post('/qualification/projects/tags').set(as(id)).send({ tagName: 'Roolitesti' })), 403);
  }
  // An admin may.
  const created = await api.post('/qualification/projects/tags').set(as(admin)).send({ tagName: 'Roolitesti' }).expect(200);
  assert.strictEqual(created.body.success, true);
  await prisma.qualificationProjectTag.delete({ where: { id: created.body.tag.id } });
});

test('a counselor reads and edits HOKS but does not review projects', async () => {
  assert.strictEqual(await status(api.get('/students').set(as(counselor))), 200);
  assert.notStrictEqual(await status(api.post(`/students/${student}/assigned_qualification_units`).set(as(counselor)).send({})), 403);
  assert.strictEqual(await status(api.patch('/qualification/projects/1/change_status').set(as(counselor)).send({ status: 'ACCEPTED', studentId: student })), 403);
  assert.strictEqual(await status(api.put('/students/updateStudentProject').set(as(counselor)).send({ studentId: student, projectId: 1, update: {} })), 403);
  assert.strictEqual(await status(api.post('/workplace').set(as(counselor)).send({ name: 'x' })), 403);
  // A teacher reviews: past the role check to the route's own checks.
  assert.notStrictEqual(await status(api.patch('/qualification/projects/1/change_status').set(as(teacher)).send({ status: 'ACCEPTED', studentId: student })), 403);
});

test('a role change takes effect at once', async () => {
  await prisma.teacher.update({ where: { userId: teacher }, data: { role: 'PENDING' } });
  try {
    assert.strictEqual(await status(api.get('/students').set(as(teacher))), 403);
  } finally {
    await prisma.teacher.update({ where: { userId: teacher }, data: { role: 'TEACHER' } });
  }
  assert.strictEqual(await status(api.get('/students').set(as(teacher))), 200);
});

test('students and job supervisors are not affected', async () => {
  assert.strictEqual(await status(api.get(`/worktime/students/${student}/entries`).set(authAs(student, 'STUDENT'))), 200);
});

describe('staff', () => {
  test('an admin lists, approves and changes roles; others cannot', async () => {
    const list = await api.get('/staff?role=PENDING').set(as(admin)).expect(200);
    assert.ok(list.body.staff.some((s: { id: number }) => s.id === pending));
    assert.strictEqual(await status(api.get('/staff').set(as(teacher))), 403);
    assert.strictEqual(await status(api.put(`/staff/${pending}/role`).set(as(teacher)).send({ role: 'TEACHER' })), 403);

    const approved = await api.put(`/staff/${pending}/role`).set(as(admin)).send({ role: 'COUNSELOR' }).expect(200);
    assert.deepStrictEqual([approved.body.success, approved.body.staff.role], [true, 'COUNSELOR']);
    assert.strictEqual((await status(api.put(`/staff/${pending}/role`).set(as(admin)).send({ role: 'PENDING' }))), 400);
    await prisma.teacher.update({ where: { userId: pending }, data: { role: 'PENDING' } });
  });

  test('a rejected teacher is archived, and a restored one waits for approval again', async () => {
    const rejected = await api.post(`/staff/${pending}/archive`).set(as(admin)).expect(200);
    assert.strictEqual(rejected.body.staff.archived, true);
    const archivedList = await api.get('/staff?archived=true').set(as(admin)).expect(200);
    assert.ok(archivedList.body.staff.some((s: { id: number }) => s.id === pending));
    assert.strictEqual(await status(api.put(`/staff/${pending}/role`).set(as(admin)).send({ role: 'TEACHER' })), 400);

    await prisma.teacher.update({ where: { userId: pending }, data: { role: 'TEACHER' } });
    const restored = await api.post(`/staff/${pending}/restore`).set(as(admin)).expect(200);
    assert.deepStrictEqual([restored.body.staff.archived, restored.body.staff.role], [false, 'PENDING']);
  });

  test('the last admin keeps their role', async () => {
    // Make the test admin the only admin in use for the test.
    const others = await prisma.teacher.findMany({ where: { role: 'ADMIN', userId: { not: admin } }, select: { userId: true } });
    await prisma.teacher.updateMany({ where: { userId: { in: others.map(o => o.userId) } }, data: { role: 'TEACHER' } });
    try {
      const demote = await api.put(`/staff/${admin}/role`).set(as(admin)).send({ role: 'TEACHER' }).expect(200);
      assert.strictEqual(demote.body.status, 400);
      assert.match(demote.body.message, /Viimeinen pääkäyttäjä/);
      assert.strictEqual(await status(api.post(`/staff/${admin}/archive`).set(as(admin))), 400);

      // With another admin, the role can be given up.
      await prisma.teacher.update({ where: { userId: teacher }, data: { role: 'ADMIN' } });
      assert.strictEqual((await api.put(`/staff/${admin}/role`).set(as(admin)).send({ role: 'TEACHER' }).expect(200)).body.success, true);
    } finally {
      await prisma.teacher.update({ where: { userId: admin }, data: { role: 'ADMIN' } });
      await prisma.teacher.update({ where: { userId: teacher }, data: { role: 'TEACHER' } });
      await prisma.teacher.updateMany({ where: { userId: { in: others.map(o => o.userId) } }, data: { role: 'ADMIN' } });
    }
  });
});
