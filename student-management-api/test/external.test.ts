// External tasks (issue #85): a key per project, results from another system, and the log.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let student: number, email: string, admin: number, teacher: number, project: number, normal: number, competence: number, key: string;

const send = (body: object, k = key) => api.post('/external/results').set('x-ossi-key', k).send(body).expect(200);
const assigned = () => prisma.assignedProjectsForStudent.findUnique({ where: { studentId_projectId: { studentId: student, projectId: project } } });

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [student, admin, teacher] = await Promise.all([createTestUser('STUDENT'), createTestUser('TEACHER', 'ADMIN'), createTestUser('TEACHER', 'TEACHER')]);
  email = (await prisma.user.findUniqueOrThrow({ where: { id: student } })).email;
  competence = (await prisma.qualificationCompetenceRequirement.findFirstOrThrow({ orderBy: { id: 'asc' } })).id;
  project = (await prisma.qualificationProject.create({
    data: { name: 'GitHub-tehtävä', duration: 1, isActive: true, type: 'EXTERNAL', competenceRequirements: { create: [{ qualificationCompetenceRequirementId: competence }] } },
  })).id;
  normal = (await prisma.qualificationProject.create({ data: { name: 'Tavallinen', duration: 1, isActive: true } })).id;
});

beforeEach(async () => {
  await prisma.externalResult.deleteMany({ where: { projectId: project } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  key = (await api.post(`/qualification/projects/${project}/external-key`).set(authAs(admin, 'TEACHER')).expect(200)).body.key;
});

after(async () => {
  await prisma.externalResult.deleteMany({ where: { projectId: project } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [project, normal] } } });
  await deleteTestUsers([student, admin, teacher]);
  await prisma.$disconnect();
});

test('an admin creates the key, which is kept only as a hash; a teacher cannot', async () => {
  assert.match(key, /^ossi_/);
  const row = await prisma.qualificationProject.findUniqueOrThrow({ where: { id: project } });
  assert.notStrictEqual(row.externalKeyHash, key);
  assert.strictEqual(row.externalKeyHint, key.slice(-4));
  const byTeacher = await api.post(`/qualification/projects/${project}/external-key`).set(authAs(teacher, 'TEACHER')).expect(200);
  assert.strictEqual(byTeacher.body.status, 403);
  const forNormal = await api.post(`/qualification/projects/${normal}/external-key`).set(authAs(admin, 'TEACHER')).expect(200);
  assert.strictEqual(forNormal.body.status, 400);
});

test('a failed result adds the project at work; a passed one accepts it and acknowledges its osaamiset', async () => {
  const failed = (await send({ studentEmail: email.toUpperCase(), passed: false, score: 40, details: '2/5 testiä' })).body;
  assert.deepStrictEqual([failed.success, failed.accepted], [true, false]);
  assert.strictEqual((await assigned())?.projectStatus, 'WORKING');

  const passed = (await send({ studentEmail: email, passed: true, score: 100, url: 'https://github.com/x/y/actions/runs/1' })).body;
  assert.deepStrictEqual([passed.accepted, passed.acknowledged], [true, 1]);
  assert.strictEqual((await assigned())?.projectStatus, 'ACCEPTED');
  assert.strictEqual(await prisma.studentCompetence.count({ where: { studentId: student, competenceRequirementId: competence, method: 'PROJECT' } }), 1);

  const again = (await send({ studentEmail: email, passed: true })).body;
  assert.deepStrictEqual([again.accepted, again.acknowledged], [true, 0]);
});

test('refused results are logged with the reason; a replaced key no longer works', async () => {
  assert.strictEqual((await send({ studentEmail: email, passed: true }, 'ossi_vaara')).body.status, 401);
  assert.strictEqual((await send({ passed: true })).body.status, 400);
  assert.strictEqual((await send({ studentEmail: 'ei.ole@esedulainen.fi', passed: true })).body.status, 404);

  const log = (await api.get(`/qualification/projects/${project}/external-results`).set(authAs(teacher, 'TEACHER')).expect(200)).body;
  assert.strictEqual(log.keyHint, key.slice(-4));
  assert.deepStrictEqual(log.results.map((r: { error: string | null }) => Boolean(r.error)), [true, true]);
  assert.match(log.results[0].error, /Opiskelijaa ei löytynyt/);

  const old = key;
  key = (await api.post(`/qualification/projects/${project}/external-key`).set(authAs(admin, 'TEACHER')).expect(200)).body.key;
  assert.strictEqual((await send({ studentEmail: email, passed: true }, old)).body.status, 401);
  const ok = (await send({ studentEmail: email, passed: true })).body;
  assert.strictEqual(ok.success, true);
  const named = (await api.get(`/qualification/projects/${project}/external-results`).set(authAs(teacher, 'TEACHER')).expect(200)).body.results[0];
  assert.ok(named.studentName && named.studentId === student);
});

test('an external task is not returned in OSSI', async () => {
  await prisma.assignedProjectsForStudent.create({ data: { studentId: student, projectId: project } });
  await prisma.worktimeEntries.create({ data: { studentId: student, projectId: project, startDate: '2026-12-01T08:00:00Z', endDate: '2026-12-01T09:00:00Z', description: 'x' } });
  const returned = await api.put('/students/updateStudentProject').set(authAs(student, 'STUDENT'))
    .send({ studentId: student, projectId: project, update: { projectReport: '<p>R</p>', projectStatus: 'RETURNED' } }).expect(200);
  assert.strictEqual(returned.body.status, 400);
  assert.match(returned.body.message, /Ulkoinen tehtävä/);
  await prisma.worktimeEntries.deleteMany({ where: { projectId: project } });
});
