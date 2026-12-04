// Accepting a project acknowledges its osaamiset (issue #62): a teacher's review, with all or
// chosen ones, and passing a quick test.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let student: number, teacher: number, project: number, quickTest: number, other: number;
let linked: number[];

const key = (projectId = project) => ({ studentId_projectId: { studentId: student, projectId } });
const accept = (body: object = {}) => api.patch(`/qualification/projects/${project}/change_status`)
  .set(authAs(teacher, 'TEACHER')).send({ status: 'ACCEPTED', studentId: student, ...body }).expect(200);
const acknowledged = () => prisma.studentCompetence.findMany({ where: { studentId: student }, orderBy: { competenceRequirementId: 'asc' } });

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [student, teacher] = await Promise.all([createTestUser('STUDENT'), createTestUser('TEACHER', 'TEACHER')]);
  const requirements = await prisma.qualificationCompetenceRequirement.findMany({ orderBy: { id: 'asc' }, take: 4, select: { id: true } });
  linked = requirements.slice(0, 3).map(r => r.id);
  other = requirements[3].id;
  project = (await prisma.qualificationProject.create({
    data: { name: 'Osaamisprojekti', duration: 5, isActive: true, competenceRequirements: { create: linked.map(id => ({ qualificationCompetenceRequirementId: id })) } },
  })).id;
  quickTest = (await prisma.qualificationProject.create({
    data: {
      name: 'Pikatesti osaamisilla', duration: 1, isActive: true, type: 'QUICK_TEST',
      competenceRequirements: { create: [{ qualificationCompetenceRequirementId: linked[0] }] },
      quizQuestions: { create: [{ orderIndex: 0, text: 'K', options: { create: [{ orderIndex: 0, text: 'Oikein', isCorrect: true }, { orderIndex: 1, text: 'Väärin' }] } }] },
    },
  })).id;
});

beforeEach(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.quizAttempt.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.create({ data: { studentId: student, projectId: project, projectStatus: 'RETURNED' } });
});

after(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.quizAttempt.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [project, quickTest] } } });
  await deleteTestUsers([student, teacher]);
  await prisma.$disconnect();
});

test('accepting acknowledges all the project\'s osaamiset by default, by the reviewing teacher', async () => {
  const response = await accept();
  assert.deepStrictEqual([response.body.success, response.body.acknowledged], [true, 3]);
  const rows = await acknowledged();
  assert.deepStrictEqual(rows.map(r => r.competenceRequirementId), linked);
  assert.ok(rows.every(r => r.method === 'PROJECT' && r.projectId === project && r.acknowledgedById === teacher));
});

test('the teacher chooses which osaamiset to acknowledge, or none', async () => {
  assert.strictEqual((await accept({ competenceIds: [linked[1]] })).body.acknowledged, 1);
  assert.deepStrictEqual((await acknowledged()).map(r => r.competenceRequirementId), [linked[1]]);

  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.update({ where: key(), data: { projectStatus: 'RETURNED' } });
  assert.strictEqual((await accept({ competenceIds: [] })).body.acknowledged, 0);
  assert.strictEqual((await acknowledged()).length, 0);
  assert.strictEqual((await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key() })).projectStatus, 'ACCEPTED');
});

test('an osaaminen not linked to the project is refused, and the project stays unaccepted', async () => {
  const response = await accept({ competenceIds: [linked[0], other] });
  assert.strictEqual(response.body.status, 400);
  assert.match(response.body.message, /projektiin liitettyjä/);
  assert.strictEqual((await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key() })).projectStatus, 'RETURNED');
  assert.strictEqual((await acknowledged()).length, 0);
});

test('an osaaminen acknowledged before keeps its acknowledgement', async () => {
  await prisma.studentCompetence.create({ data: { studentId: student, competenceRequirementId: linked[0], method: 'RECOGNITION', description: 'Aiemmin' } });
  assert.strictEqual((await accept()).body.acknowledged, 2);
  const rows = await acknowledged();
  assert.deepStrictEqual(rows.map(r => r.method), ['RECOGNITION', 'PROJECT', 'PROJECT']);
});

test('returning for corrections acknowledges nothing', async () => {
  const response = await api.patch(`/qualification/projects/${project}/change_status`).set(authAs(teacher, 'TEACHER'))
    .send({ status: 'REJECTED', studentId: student, teacherComment: '<p>Korjaa</p>' }).expect(200);
  assert.strictEqual(response.body.acknowledged, 0);
  assert.strictEqual((await acknowledged()).length, 0);
});

test('passing a quick test acknowledges its osaamiset', async () => {
  await prisma.assignedProjectsForStudent.create({ data: { studentId: student, projectId: quickTest } });
  const question = await prisma.quizQuestion.findFirstOrThrow({ where: { projectId: quickTest }, include: { options: true } });
  const right = question.options.find(o => o.isCorrect)!;
  const response = await api.post(`/qualification/projects/${quickTest}/quiz/attempts`).set(authAs(student, 'STUDENT'))
    .send({ answers: [{ questionId: question.id, optionIds: [right.id] }] }).expect(200);
  assert.deepStrictEqual([response.body.attempt.passed, response.body.acknowledged], [true, 1]);
  const rows = await acknowledged();
  assert.deepStrictEqual(rows.map(r => [r.competenceRequirementId, r.method, r.projectId, r.acknowledgedById]), [[linked[0], 'PROJECT', quickTest, null]]);
});
