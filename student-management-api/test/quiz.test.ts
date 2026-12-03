// Quick tests (issue #82): the questions, checking the answers, and a pass accepting the project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { checkQuiz } from '../src/utils/quiz.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let student: number, other: number, admin: number, teacher: number, project: number;

const asStudent = () => authAs(student, 'STUDENT');
const asAdmin = () => authAs(admin, 'TEACHER');
const key = () => ({ studentId_projectId: { studentId: student, projectId: project } });

const questions = [
  { text: 'Missä kanavassa ilmoittaudutaan?', options: [{ text: 'Nimenhuuto', isCorrect: true }, { text: 'Yleinen' }] },
  { text: 'Mitkä ovat tiimin työkaluja?', options: [{ text: 'Teams', isCorrect: true }, { text: 'GitHub', isCorrect: true }, { text: 'Faksi' }] },
];

const saveQuiz = (body: object, headers = asAdmin()) => api.put(`/qualification/projects/${project}/quiz`).set(headers).send(body).expect(200);
const readQuiz = (headers = asStudent()) => api.get(`/qualification/projects/${project}/quiz`).set(headers).expect(200);
const answer = (answers: object[], headers = asStudent()) =>
  api.post(`/qualification/projects/${project}/quiz/attempts`).set(headers).send({ answers }).expect(200);

/** The student's answers: the right ones, or the wrong ones for the second question. */
async function answers(right: boolean) {
  const quiz = (await readQuiz(asAdmin())).body;
  return quiz.questions.map((q: { id: number, options: { id: number, isCorrect: boolean }[] }, i: number) => ({
    questionId: q.id,
    optionIds: q.options.filter(o => (right || i === 0 ? o.isCorrect : !o.isCorrect)).map(o => o.id),
  }));
}

before(async () => {
  [student, other, admin, teacher] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER', 'ADMIN'), createTestUser('TEACHER', 'TEACHER'),
  ]);
  project = (await prisma.qualificationProject.create({ data: { name: 'Orientaation pikatesti', duration: 1, isActive: true, type: 'QUICK_TEST' } })).id;
});

beforeEach(async () => {
  await prisma.quizAttempt.deleteMany({ where: { projectId: project } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.assignedProjectsForStudent.create({ data: { studentId: student, projectId: project } });
  await saveQuiz({ passPercent: 80, questions });
});

after(async () => {
  await prisma.quizAttempt.deleteMany({ where: { projectId: project } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await deleteTestUsers([student, other, admin, teacher]);
  await prisma.$disconnect();
});

test('an admin saves the questions; they are checked', async () => {
  const noRight = await saveQuiz({ questions: [{ text: 'K', options: [{ text: 'a' }, { text: 'b' }] }] });
  assert.strictEqual(noRight.body.status, 400);
  assert.match(noRight.body.message, /oikea vastaus/);
  const oneOption = await saveQuiz({ questions: [{ text: 'K', options: [{ text: 'a', isCorrect: true }] }] });
  assert.strictEqual(oneOption.body.status, 400);
  const badLimit = await saveQuiz({ passPercent: 0, questions });
  assert.strictEqual(badLimit.body.status, 400);

  const byTeacher = await saveQuiz({ questions }, authAs(teacher, 'TEACHER'));
  assert.strictEqual(byTeacher.body.status, 403);
});

test('a student reads the questions without the right answers', async () => {
  const quiz = (await readQuiz()).body;
  assert.strictEqual(quiz.passPercent, 80);
  assert.deepStrictEqual(quiz.questions.map((q: { text: string, multiple: boolean }) => [q.text, q.multiple]),
    [['Missä kanavassa ilmoittaudutaan?', false], ['Mitkä ovat tiimin työkaluja?', true]]);
  assert.ok(quiz.questions.every((q: { options: object[] }) => q.options.every(o => !('isCorrect' in o))));

  const forTeacher = (await readQuiz(asAdmin())).body;
  assert.ok(forTeacher.questions[0].options.some((o: { isCorrect: boolean }) => o.isCorrect));
});

test('wrong answers keep the project at work; a pass accepts it', async () => {
  const failed = (await answer(await answers(false))).body;
  assert.deepStrictEqual([failed.attempt.passed, failed.attempt.score, failed.attempt.correctCount], [false, 50, 1]);
  assert.deepStrictEqual(failed.attempt.answers.map((a: { correct: boolean }) => a.correct), [true, false]);
  assert.strictEqual((await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key() })).projectStatus, 'WORKING');

  const passed = (await answer(await answers(true))).body;
  assert.deepStrictEqual([passed.attempt.passed, passed.attempt.score], [true, 100]);
  const assigned = await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: key() });
  assert.strictEqual(assigned.projectStatus, 'ACCEPTED');
  assert.ok(assigned.reviewedAt);

  const again = await answer(await answers(true));
  assert.strictEqual(again.body.status, 400);
});

test('only a student who started the quick test answers it', async () => {
  const byOther = await answer(await answers(true), authAs(other, 'STUDENT'));
  assert.strictEqual(byOther.body.status, 400);
  const byTeacher = await answer(await answers(true), asAdmin());
  assert.strictEqual(byTeacher.body.status, 403);
});

test('the attempts: the student\'s own and for teachers', async () => {
  await answer(await answers(false));
  await answer(await answers(true));
  const own = (await api.get(`/qualification/projects/${project}/quiz/attempts`).set(asStudent()).expect(200)).body;
  assert.deepStrictEqual(own.attempts.map((a: { passed: boolean }) => a.passed), [true, false]);

  const forTeacher = await api.get(`/qualification/projects/${project}/quiz/attempts?studentId=${student}`).set(authAs(teacher, 'TEACHER')).expect(200);
  assert.strictEqual(forTeacher.body.attempts.length, 2);
  const byOther = await api.get(`/qualification/projects/${project}/quiz/attempts?studentId=${student}`).set(authAs(other, 'STUDENT')).expect(200);
  assert.strictEqual(byOther.body.status, 403);
});

test('a quick test is not returned for review', async () => {
  await prisma.worktimeEntries.create({ data: { studentId: student, projectId: project, startDate: '2026-12-01T08:00:00Z', endDate: '2026-12-01T09:00:00Z', description: 'x' } });
  const returned = await api.put('/students/updateStudentProject').set(asStudent())
    .send({ studentId: student, projectId: project, update: { projectReport: '<p>Raportti</p>', projectStatus: 'RETURNED' } }).expect(200);
  assert.strictEqual(returned.body.status, 400);
  assert.match(returned.body.message, /Pikatesti/);
  await prisma.worktimeEntries.deleteMany({ where: { projectId: project } });
});

test('checking: a question is right only with exactly its right options', () => {
  const qs = [{ id: 1, text: 'K', options: [{ id: 1, text: 'a', isCorrect: true }, { id: 2, text: 'b', isCorrect: true }, { id: 3, text: 'c', isCorrect: false }] }];
  assert.strictEqual(checkQuiz(qs, [{ questionId: 1, optionIds: [1] }], 80).correctCount, 0);
  assert.strictEqual(checkQuiz(qs, [{ questionId: 1, optionIds: [1, 2, 3] }], 80).correctCount, 0);
  const right = checkQuiz(qs, [{ questionId: 1, optionIds: [2, 1] }], 80);
  assert.deepStrictEqual([right.correctCount, right.score, right.passed, right.answers[0].chosen], [1, 100, true, ['a', 'b']]);
  assert.strictEqual(checkQuiz([], [], 80).passed, false);
});
