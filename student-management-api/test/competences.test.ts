// Osaamiset acknowledged for a student, and whole units (issue #61).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);
/** "Ohjelmointi" in the TVP peruste used by the tests; it has osaamiset. */
const UNIT_ID = 6816480;

let student: number, other: number, teacher: number, counselor: number, project: number, internship: number, othersInternship: number;
let unitCompetences: number[];

const asCounselor = () => authAs(counselor, 'TEACHER');
const acknowledge = (body: object, headers = asCounselor(), id = student) =>
  api.post(`/competences/students/${id}`).set(headers).send(body).expect(200);
const read = (query = '', headers = asCounselor(), id = student) =>
  api.get(`/competences/students/${id}${query}`).set(headers).expect(200);
const acknowledged = () => prisma.studentCompetence.findMany({ where: { studentId: student }, orderBy: { competenceRequirementId: 'asc' } });

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [student, other, teacher, counselor] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'),
  ]);
  const groups = await prisma.qualificationCompetenceRequirements.findMany({
    where: { qualificationUnitId: UNIT_ID }, include: { requirements: true },
  });
  unitCompetences = [...new Set(groups.flatMap(g => g.requirements.map(r => r.requirementId)))];
  assert.ok(unitCompetences.length >= 3, 'the unit has osaamiset');
  project = (await prisma.qualificationProject.create({ data: { name: 'Osaamistesti', duration: 5, isActive: true } })).id;
  await prisma.assignedProjectsForStudent.create({ data: { studentId: student, projectId: project } });
  internship = (await prisma.internship.create({ data: { studentUserId: student, info: 'Harjoittelu' } })).id;
  othersInternship = (await prisma.internship.create({ data: { studentUserId: other, info: 'Toisen harjoittelu' } })).id;
});

beforeEach(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: { in: [student, other] } } });
});

after(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.internship.deleteMany({ where: { id: { in: [internship, othersInternship] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await deleteTestUsers([student, other, teacher, counselor]);
  await prisma.$disconnect();
});

test('a counselor acknowledges osaamiset by recognition, with the grounds', async () => {
  const missing = await acknowledge({ competenceIds: [unitCompetences[0]], method: 'RECOGNITION' });
  assert.strictEqual(missing.body.status, 400);

  const done = await acknowledge({ competenceIds: unitCompetences.slice(0, 2), method: 'RECOGNITION', description: 'Suoritettu Oppilaitos X:ssä 2025' });
  assert.deepStrictEqual([done.body.success, done.body.acknowledged], [true, 2]);
  const rows = await acknowledged();
  assert.deepStrictEqual(rows.map(r => [r.method, r.description, r.acknowledgedById]),
    [['RECOGNITION', 'Suoritettu Oppilaitos X:ssä 2025', counselor], ['RECOGNITION', 'Suoritettu Oppilaitos X:ssä 2025', counselor]]);
});

test('a workplace acknowledgement needs the student\'s internship, a project one the student\'s project', async () => {
  const wrongInternship = await acknowledge({ competenceIds: [unitCompetences[0]], method: 'WORKPLACE', internshipId: othersInternship });
  assert.strictEqual(wrongInternship.body.status, 400);
  const workplace = await acknowledge({ competenceIds: [unitCompetences[0]], method: 'WORKPLACE', internshipId: internship }, authAs(teacher, 'TEACHER'));
  assert.strictEqual(workplace.body.success, true);

  const notOwnProject = await acknowledge({ competenceIds: [unitCompetences[1]], method: 'PROJECT', projectId: 999999 });
  assert.strictEqual(notOwnProject.body.status, 400);
  const byProject = await acknowledge({ competenceIds: [unitCompetences[1]], method: 'PROJECT', projectId: project });
  assert.strictEqual(byProject.body.success, true);

  const list = await read();
  const byId = new Map(list.body.competences.map((c: { competenceRequirementId: number }) => [c.competenceRequirementId, c]));
  assert.deepStrictEqual((byId.get(unitCompetences[0]) as { internship: object }).internship, { id: internship, workplaceName: null });
  assert.deepStrictEqual((byId.get(unitCompetences[1]) as { project: object }).project, { id: project, name: 'Osaamistesti' });
});

test('a new acknowledgement replaces the old one, and one can be removed', async () => {
  await acknowledge({ competenceIds: [unitCompetences[0]], method: 'RECOGNITION', description: 'Aiempi' });
  await acknowledge({ competenceIds: [unitCompetences[0]], method: 'WORKPLACE', internshipId: internship });
  assert.deepStrictEqual((await acknowledged()).map(r => [r.method, r.description]), [['WORKPLACE', null]]);

  const removed = await api.delete(`/competences/students/${student}/${unitCompetences[0]}`).set(asCounselor()).expect(200);
  assert.strictEqual(removed.body.success, true);
  assert.strictEqual((await acknowledged()).length, 0);
  const again = await api.delete(`/competences/students/${student}/${unitCompetences[0]}`).set(asCounselor()).expect(200);
  assert.strictEqual(again.body.status, 404);
});

test('a student reads their own acknowledgements but cannot acknowledge', async () => {
  await acknowledge({ competenceIds: [unitCompetences[0]], method: 'RECOGNITION', description: 'Peruste' });
  assert.strictEqual((await read('', authAs(student, 'STUDENT'))).body.competences.length, 1);
  assert.strictEqual((await read('', authAs(other, 'STUDENT'))).body.status, 403);
  const byStudent = await acknowledge({ competenceIds: [unitCompetences[1]], method: 'RECOGNITION', description: 'x' }, authAs(student, 'STUDENT'));
  assert.strictEqual(byStudent.body.status, 403);
});

test('a whole unit is acknowledged with its osaamiset, keeping those acknowledged before', async () => {
  await acknowledge({ competenceIds: [unitCompetences[0]], method: 'PROJECT', projectId: project });
  const byProject = await api.post(`/competences/students/${student}/units/${UNIT_ID}`).set(asCounselor())
    .send({ method: 'PROJECT', projectId: project }).expect(200);
  assert.strictEqual(byProject.body.status, 400);

  const done = await api.post(`/competences/students/${student}/units/${UNIT_ID}`).set(asCounselor())
    .send({ method: 'RECOGNITION', description: 'Suoritettu Oppilaitos X:ssä' }).expect(200);
  assert.deepStrictEqual([done.body.success, done.body.acknowledged, done.body.alreadyAcknowledged], [true, unitCompetences.length - 1, 1]);

  const list = await read(`?unitId=${UNIT_ID}`);
  assert.strictEqual(list.body.competences.length, unitCompetences.length);
  assert.deepStrictEqual(list.body.unitCompletions.map((u: { qualificationUnitId: number, method: string }) => [u.qualificationUnitId, u.method]), [[UNIT_ID, 'RECOGNITION']]);
  // The one from the project keeps its acknowledgement.
  const fromProject = list.body.competences.find((c: { competenceRequirementId: number }) => c.competenceRequirementId === unitCompetences[0]);
  assert.deepStrictEqual([fromProject.method, fromProject.unitCompletionId], ['PROJECT', null]);

  const twice = await api.post(`/competences/students/${student}/units/${UNIT_ID}`).set(asCounselor())
    .send({ method: 'RECOGNITION', description: 'x' }).expect(200);
  assert.strictEqual(twice.body.status, 400);

  const single = await api.delete(`/competences/students/${student}/${unitCompetences[1]}`).set(asCounselor()).expect(200);
  assert.strictEqual(single.body.status, 400);
  assert.match(single.body.message, /tutkinnon osan/);
});

test('undoing a whole unit removes only the osaamiset acknowledged with it', async () => {
  await acknowledge({ competenceIds: [unitCompetences[0]], method: 'PROJECT', projectId: project });
  await api.post(`/competences/students/${student}/units/${UNIT_ID}`).set(asCounselor())
    .send({ method: 'RECOGNITION', description: 'Peruste' }).expect(200);

  const undone = await api.delete(`/competences/students/${student}/units/${UNIT_ID}`).set(asCounselor()).expect(200);
  assert.strictEqual(undone.body.success, true);
  assert.deepStrictEqual((await acknowledged()).map(r => [r.competenceRequirementId, r.method]), [[unitCompetences[0], 'PROJECT']]);
  assert.strictEqual(await prisma.studentQualificationUnitCompletion.count({ where: { studentId: student } }), 0);
});
