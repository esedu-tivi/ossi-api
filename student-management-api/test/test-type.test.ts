// Tests (issue #83): a final test opens when its theme is done, its osaamiset are acknowledged,
// or a teacher opens it; open questions are reviewed by a teacher.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { checkQuiz } from '../src/utils/quiz.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let s1: number, s2: number, teacher: number, counselor: number, admin: number;
let part: number, normal: number, finalTest: number, quick: number, group: number, competence: number;

const access = (studentId: number) => api.get(`/qualification/projects/${finalTest}/test-access?studentId=${studentId}`).set(authAs(teacher, 'TEACHER')).expect(200);
const start = (studentId: number) => api.post('/students/assignProjectToStudent').set(authAs(studentId, 'STUDENT')).send({ studentId, projectId: finalTest }).expect(200);
const key = (studentId: number, projectId = finalTest) => ({ studentId_projectId: { studentId, projectId } });

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [s1, s2, teacher, counselor, admin] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'), createTestUser('TEACHER', 'ADMIN'),
  ]);
  part = (await prisma.qualificationUnitPart.findFirstOrThrow({ orderBy: { id: 'asc' } })).id;
  competence = (await prisma.qualificationCompetenceRequirement.findFirstOrThrow({ orderBy: { id: 'asc' } })).id;
  const inPart = { parts: { create: [{ qualificationUnitPartId: part, partOrderIndex: 0 }] } };
  normal = (await prisma.qualificationProject.create({ data: { name: 'Teeman projekti', duration: 3, isActive: true, ...inPart, competenceRequirements: { create: [{ qualificationCompetenceRequirementId: competence }] } } })).id;
  finalTest = (await prisma.qualificationProject.create({ data: { name: 'Teeman lopputesti', duration: 1, isActive: true, type: 'TEST', ...inPart, competenceRequirements: { create: [{ qualificationCompetenceRequirementId: competence }] } } })).id;
  quick = (await prisma.qualificationProject.create({ data: { name: 'Pikatesti', duration: 1, isActive: true, type: 'QUICK_TEST' } })).id;
  group = (await prisma.studentGroup.create({ data: { groupName: `TESTI-${Date.now()}` } })).id;
  await prisma.student.update({ where: { userId: s2 }, data: { studentGroupId: group } });
  const saved = await api.put(`/qualification/projects/${finalTest}/quiz`).set(authAs(admin, 'TEACHER')).send({
    passPercent: 100,
    questions: [
      { text: 'Valitse oikea', options: [{ text: 'Oikea', isCorrect: true }, { text: 'Väärä' }] },
      { type: 'OPEN', text: 'Kerro omin sanoin, mitä opit.' },
    ],
  }).expect(200);
  assert.strictEqual(saved.body.success, true, saved.body.message);
});

beforeEach(async () => {
  await prisma.testUnlock.deleteMany({ where: { projectId: finalTest } });
  await prisma.quizAttempt.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [s1, s2] } } });
});

after(async () => {
  await prisma.testUnlock.deleteMany({ where: { projectId: finalTest } });
  await prisma.quizAttempt.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationProjectId: { in: [normal, finalTest] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [normal, finalTest, quick] } } });
  await prisma.student.update({ where: { userId: s2 }, data: { studentGroupId: null } });
  await prisma.studentGroup.delete({ where: { id: group } });
  await deleteTestUsers([s1, s2, teacher, counselor, admin]);
  await prisma.$disconnect();
});

test('a test is locked until the theme\'s other projects are done, and tells what is missing', async () => {
  const locked = (await access(s1)).body;
  assert.deepStrictEqual([locked.open, locked.missingProjects.map((p: { id: number }) => p.id), locked.missingCompetences], [false, [normal], 1]);
  assert.strictEqual((await start(s1)).body.status, 403);
  const questions = await api.get(`/qualification/projects/${finalTest}/quiz`).set(authAs(s1, 'STUDENT')).expect(200);
  assert.strictEqual(questions.body.status, 403);

  await prisma.assignedProjectsForStudent.create({ data: { studentId: s1, projectId: normal, projectStatus: 'ACCEPTED' } });
  assert.deepStrictEqual([(await access(s1)).body.open, (await access(s1)).body.reason], [true, 'THEME_DONE']);
  assert.strictEqual((await start(s1)).body.success, true);
});

test('acknowledged osaamiset of the theme open the test', async () => {
  await prisma.studentCompetence.create({ data: { studentId: s1, competenceRequirementId: competence, method: 'RECOGNITION', description: 'Aiemmin' } });
  assert.deepStrictEqual([(await access(s1)).body.open, (await access(s1)).body.reason], [true, 'COMPETENCES']);
});

test('a teacher opens the test to a group and closes it; a student cannot', async () => {
  const byStudent = await api.post(`/qualification/projects/${finalTest}/unlocks`).set(authAs(s2, 'STUDENT')).send({ groupId: group }).expect(200);
  assert.strictEqual(byStudent.body.status, 403);
  const byCounselor = await api.post(`/qualification/projects/${finalTest}/unlocks`).set(authAs(counselor, 'TEACHER')).send({ groupId: group }).expect(200);
  assert.strictEqual(byCounselor.body.status, 403);

  const opened = await api.post(`/qualification/projects/${finalTest}/unlocks`).set(authAs(teacher, 'TEACHER')).send({ groupId: group }).expect(200);
  assert.strictEqual(opened.body.success, true);
  assert.deepStrictEqual([(await access(s2)).body.open, (await access(s2)).body.reason], [true, 'TEACHER']);
  assert.strictEqual((await access(s1)).body.open, false, 'only the group');

  const list = (await api.get(`/qualification/projects/${finalTest}/unlocks`).set(authAs(teacher, 'TEACHER')).expect(200)).body;
  assert.strictEqual(list.unlocks[0].groupId, group);
  await api.delete(`/qualification/projects/${finalTest}/unlocks/${opened.body.id}`).set(authAs(teacher, 'TEACHER')).expect(200);
  assert.strictEqual((await access(s2)).body.open, false);
});

test('a passed test with open questions goes to a teacher; the acceptance acknowledges its osaamiset', async () => {
  await prisma.testUnlock.create({ data: { projectId: finalTest, studentId: s1 } });
  await start(s1);
  const quiz = (await api.get(`/qualification/projects/${finalTest}/quiz`).set(authAs(s1, 'STUDENT')).expect(200)).body;
  const choice = quiz.questions.find((q: { type: string }) => q.type === 'CHOICE');
  const open = quiz.questions.find((q: { type: string }) => q.type === 'OPEN');
  const right = (await prisma.quizOption.findFirstOrThrow({ where: { questionId: choice.id, isCorrect: true } })).id;
  const wrong = (await prisma.quizOption.findFirstOrThrow({ where: { questionId: choice.id, isCorrect: false } })).id;
  const send = (optionId: number) => api.post(`/qualification/projects/${finalTest}/quiz/attempts`).set(authAs(s1, 'STUDENT'))
    .send({ answers: [{ questionId: choice.id, optionIds: [optionId] }, { questionId: open.id, text: 'Opin paljon.' }] }).expect(200);

  const failed = (await send(wrong)).body;
  assert.deepStrictEqual([failed.attempt.passed, failed.awaitingReview], [false, false]);
  assert.strictEqual((await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key(s1) })).projectStatus, 'WORKING');

  const passed = (await send(right)).body;
  assert.deepStrictEqual([passed.attempt.passed, passed.awaitingReview, passed.acknowledged], [true, true, 0]);
  const openAnswer = passed.attempt.answers.find((a: { open?: boolean }) => a.open);
  assert.deepStrictEqual([openAnswer.text, openAnswer.correct], ['Opin paljon.', null]);
  assert.strictEqual((await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key(s1) })).projectStatus, 'RETURNED');
  assert.strictEqual((await send(right)).body.status, 400, 'waits for the teacher');

  const accepted = await api.patch(`/qualification/projects/${finalTest}/change_status`).set(authAs(teacher, 'TEACHER'))
    .send({ status: 'ACCEPTED', studentId: s1 }).expect(200);
  assert.strictEqual(accepted.body.acknowledged, 1);
});

test('a test is not returned by saving, and open questions are only for tests', async () => {
  await prisma.testUnlock.create({ data: { projectId: finalTest, studentId: s1 } });
  await start(s1);
  await prisma.worktimeEntries.create({ data: { studentId: s1, projectId: finalTest, startDate: '2026-12-01T08:00:00Z', endDate: '2026-12-01T09:00:00Z', description: 'x' } });
  const returned = await api.put('/students/updateStudentProject').set(authAs(s1, 'STUDENT'))
    .send({ studentId: s1, projectId: finalTest, update: { projectReport: '<p>R</p>', projectStatus: 'RETURNED' } }).expect(200);
  assert.strictEqual(returned.body.status, 400);
  await prisma.worktimeEntries.deleteMany({ where: { projectId: finalTest } });

  const openInQuick = await api.put(`/qualification/projects/${quick}/quiz`).set(authAs(admin, 'TEACHER'))
    .send({ questions: [{ type: 'OPEN', text: 'Kerro' }] }).expect(200);
  assert.strictEqual(openInQuick.body.status, 400);
  assert.match(openInQuick.body.message, /vain testissä/);
});

test('checking: open questions are not scored', () => {
  const result = checkQuiz([
    { id: 1, type: 'CHOICE', text: 'K', options: [{ id: 1, text: 'a', isCorrect: true }, { id: 2, text: 'b', isCorrect: false }] },
    { id: 2, type: 'OPEN', text: 'Avoin', options: [] },
  ], [{ questionId: 1, optionIds: [1] }, { questionId: 2, text: ' vastaus ' }], 80);
  assert.deepStrictEqual([result.score, result.questionCount, result.openCount, result.passed, result.answers[1].text], [100, 1, 1, true, 'vastaus']);
});
