// Projects done before OSSI 2 (e.g. in the old OSSI) marked done by a teacher, with their
// osaamiset; and the units done by their osaamiset, for the board's "Valmiit" column.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let student: number, teacher: number, counselor: number;
let notStarted: number, atWork: number, accepted: number, other: number;
let unitId: number, unitCompetences: number[];

const markDone = (body: object, by = teacher, type = 'TEACHER') =>
  api.post(`/students/${student}/completed-projects`).set(authAs(by, type)).send(body).expect(200);
const assignment = (projectId: number) =>
  prisma.assignedProjectsForStudent.findUnique({ where: { studentId_projectId: { studentId: student, projectId } } });
const completedUnits = async (as = authAs(teacher, 'TEACHER')) =>
  (await api.get(`/competences/students/${student}/completed-units`).set(as).expect(200)).body.unitIds as number[];

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [student, teacher, counselor] = await Promise.all([createTestUser('STUDENT'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR')]);
  // A unit with osaamiset, and two of them linked to a project.
  const unit = await prisma.qualificationUnit.findFirstOrThrow({
    where: { qualificationCompetenceRequirements: { some: { requirements: { some: {} } } } },
    select: { id: true, qualificationCompetenceRequirements: { select: { requirements: { select: { requirementId: true } } } } },
  });
  unitId = unit.id;
  unitCompetences = [...new Set(unit.qualificationCompetenceRequirements.flatMap(g => g.requirements.map(r => r.requirementId)))];
  const project = (name: string, competences: number[] = []) => prisma.qualificationProject.create({
    data: { name, duration: 1, isActive: true, competenceRequirements: { create: competences.map(id => ({ qualificationCompetenceRequirementId: id })) } },
  }).then(p => p.id);
  [notStarted, atWork, accepted, other] = await Promise.all([
    project('Vanha projekti', unitCompetences.slice(0, 2)), project('Kesken'), project('Hyväksytty'), project('Muu'),
  ]);
  await prisma.assignedQualificationUnitsForStudent.create({ data: { studentId: student, qualificationUnitId: unitId } });
});

beforeEach(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.createMany({ data: [
    { studentId: student, projectId: atWork, projectStatus: 'RETURNED', teacherComment: '<p>Hyvä alku</p>' },
    { studentId: student, projectId: accepted, projectStatus: 'ACCEPTED', reviewedAt: new Date('2026-01-01T00:00:00Z') },
  ] });
});

after(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.assignedQualificationUnitsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.activityLog.deleteMany({ where: { subjectUserId: student } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [notStarted, atWork, accepted, other] } } });
  await deleteTestUsers([student, teacher, counselor]);
  await prisma.$disconnect();
});

test('a teacher marks projects done: not started and at work are accepted, accepted ones stay as they were', async () => {
  const response = await markDone({ projectIds: [notStarted, atWork, accepted] });
  assert.deepStrictEqual([response.body.success, response.body.marked, response.body.alreadyDone, response.body.acknowledged], [true, 2, 1, 2]);

  const started = await assignment(notStarted);
  assert.strictEqual(started?.projectStatus, 'ACCEPTED');
  assert.strictEqual(started?.reviewedById, teacher);
  assert.strictEqual(started?.teacherComment, '<p>Tehty vanhassa OSSIssa.</p>');
  // A comment written before is kept.
  assert.strictEqual((await assignment(atWork))?.teacherComment, '<p>Hyvä alku</p>');
  assert.strictEqual((await assignment(atWork))?.projectStatus, 'ACCEPTED');
  assert.deepStrictEqual((await assignment(accepted))?.reviewedAt, new Date('2026-01-01T00:00:00Z'));

  const competences = await prisma.studentCompetence.findMany({ where: { studentId: student } });
  assert.ok(competences.every(c => c.method === 'PROJECT' && c.projectId === notStarted && c.acknowledgedById === teacher));
  const logged = await prisma.activityLog.findMany({ where: { subjectUserId: student, action: 'PROJECT_MARK_DONE' } });
  assert.deepStrictEqual(logged.map(l => l.projectId).sort(), [notStarted, atWork].sort());
});

test('the note is the teacher\'s own, as text; the osaamiset may be left unacknowledged', async () => {
  await markDone({ projectIds: [notStarted], note: 'Tehty <b>vanhassa</b> OSSIssa 2025', acknowledgeCompetences: false });
  assert.strictEqual((await assignment(notStarted))?.teacherComment, '<p>Tehty &lt;b&gt;vanhassa&lt;/b&gt; OSSIssa 2025</p>');
  assert.strictEqual(await prisma.studentCompetence.count({ where: { studentId: student } }), 0);
});

test('only reviewing teachers, and only existing projects', async () => {
  assert.strictEqual((await markDone({ projectIds: [other] }, counselor)).body.status, 403);
  assert.strictEqual((await markDone({ projectIds: [other] }, student, 'STUDENT')).body.status, 403);
  assert.strictEqual((await markDone({ projectIds: [] })).body.status, 400);
  assert.strictEqual((await markDone({ projectIds: [other, 999999999] })).body.status, 400);
  assert.strictEqual(await assignment(other), null);
});

test('a unit is done when all its osaamiset are acknowledged, or the whole unit', async () => {
  assert.deepStrictEqual(await completedUnits(), []);
  await prisma.studentCompetence.createMany({ data: unitCompetences.slice(1).map(id => ({ studentId: student, competenceRequirementId: id, method: 'RECOGNITION' as const })) });
  assert.deepStrictEqual(await completedUnits(), []);
  await prisma.studentCompetence.create({ data: { studentId: student, competenceRequirementId: unitCompetences[0], method: 'RECOGNITION' } });
  assert.deepStrictEqual(await completedUnits(), [unitId]);
  // The student sees their own.
  assert.deepStrictEqual(await completedUnits(authAs(student, 'STUDENT')), [unitId]);

  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.studentQualificationUnitCompletion.create({ data: { studentId: student, qualificationUnitId: unitId, method: 'RECOGNITION', description: 'Toinen oppilaitos' } });
  assert.deepStrictEqual(await completedUnits(), [unitId]);
});
