// The osaamiset of an internship's unit as the job supervisor sees them, and the
// supervisor's observations (shown at work, comment), which teachers and the student see.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import prisma from 'prisma-orm';
import { startJobSupervisorSession } from 'prisma-orm/job-supervisor-session';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);
/** "Ohjelmointi" in the TVP peruste used by the tests; it has osaamiset. */
const UNIT_ID = 6816480;
const PERUSTE_ID = 7861752;
const DAY = 24 * 60 * 60 * 1000;

let student: number, teacher: number, supervisor: number, otherSupervisor: number;
let internship: number, noUnitInternship: number, otherInternship: number;
let unitCompetences: number[], otherUnitCompetence: number;
let supervisorHeaders: Record<string, string>, otherSupervisorHeaders: Record<string, string>;

const supervisorToken = async (id: number) => {
  const started = await startJobSupervisorSession(id, 'link');
  return { Authorization: jwt.sign({ id, type: 'JOB_SUPERVISOR', sessionId: started!.session.id }, 'test-secret') };
};
const read = (id = internship, headers = supervisorHeaders) =>
  api.get(`/supervisor-access/internships/${id}/competences`).set(headers);
const observe = (competenceId: number, body: object, id = internship, headers = supervisorHeaders) =>
  api.put(`/supervisor-access/internships/${id}/competences/${competenceId}`).set(headers).send(body);
const requirementsOf = (body: { competences: { groups: { requirements: { id: number }[] }[] } }) =>
  body.competences.groups.flatMap(group => group.requirements);

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(PERUSTE_ID));
  [student, teacher, supervisor, otherSupervisor] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('TEACHER', 'TEACHER'), createTestUser('JOB_SUPERVISOR'), createTestUser('JOB_SUPERVISOR'),
  ]);
  await prisma.student.update({ where: { userId: student }, data: { qualificationId: PERUSTE_ID } });
  const groups = await prisma.qualificationCompetenceRequirements.findMany({ where: { qualificationUnitId: UNIT_ID }, include: { requirements: true } });
  unitCompetences = [...new Set(groups.flatMap(g => g.requirements.map(r => r.requirementId)))];
  const other = await prisma.competenceRequirementInGroup.findFirst({ where: { requirementId: { notIn: unitCompetences }, group: { qualificationUnitId: { not: UNIT_ID } } } });
  otherUnitCompetence = other!.requirementId;

  const dates = { startDate: new Date(Date.now() - 10 * DAY), endDate: new Date(Date.now() + 20 * DAY) };
  internship = (await prisma.internship.create({ data: { studentUserId: student, jobSupervisorUserId: supervisor, qualificationUnitId: UNIT_ID, ...dates } })).id;
  noUnitInternship = (await prisma.internship.create({ data: { studentUserId: student, jobSupervisorUserId: supervisor, ...dates } })).id;
  otherInternship = (await prisma.internship.create({ data: { studentUserId: student, jobSupervisorUserId: otherSupervisor, qualificationUnitId: UNIT_ID, ...dates } })).id;
  supervisorHeaders = await supervisorToken(supervisor);
  otherSupervisorHeaders = await supervisorToken(otherSupervisor);
});

beforeEach(async () => {
  await prisma.internshipCompetenceObservation.deleteMany({ where: { internshipId: { in: [internship, otherInternship] } } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: student } });
});

after(async () => {
  await prisma.studentCompetence.deleteMany({ where: { studentId: student } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: student } });
  await prisma.internship.deleteMany({ where: { id: { in: [internship, noUnitInternship, otherInternship] } } });
  await prisma.jobSupervisorSession.deleteMany({ where: { userId: { in: [supervisor, otherSupervisor] } } });
  await prisma.activityLog.deleteMany({ where: { userId: { in: [supervisor, otherSupervisor] } } });
  await deleteTestUsers([student, teacher, supervisor, otherSupervisor]);
  await prisma.$disconnect();
});

test('the supervisor sees the unit\'s osaamiset in ePerusteet order with the peruste', async () => {
  const response = await read().expect(200);
  assert.strictEqual(response.body.success, true, response.body.message);
  const { unit, groups, unitCompletion } = response.body.competences;
  assert.strictEqual(unit.id, UNIT_ID);
  assert.strictEqual(unit.peruste.id, PERUSTE_ID);
  assert.ok(groups.length > 0);
  assert.deepStrictEqual([...new Set(requirementsOf(response.body).map(r => r.id))].sort(), [...unitCompetences].sort());
  assert.ok(requirementsOf(response.body).every(r => r.acknowledgement === null && r.observation === null));
  assert.strictEqual(unitCompletion, null);
});

test('the supervisor sees which osaamiset the student has gained, but not the grounds', async () => {
  await prisma.studentCompetence.createMany({
    data: [
      { studentId: student, competenceRequirementId: unitCompetences[0], method: 'RECOGNITION', description: 'Salainen peruste', acknowledgedById: teacher },
      { studentId: student, competenceRequirementId: unitCompetences[1], method: 'WORKPLACE', internshipId: internship, acknowledgedById: teacher },
    ],
  });
  const requirements = requirementsOf((await read().expect(200)).body);
  const first = requirements.find(r => r.id === unitCompetences[0]) as unknown as { acknowledgement: Record<string, unknown> };
  const second = requirements.find(r => r.id === unitCompetences[1]) as unknown as { acknowledgement: Record<string, unknown> };
  assert.deepStrictEqual(Object.keys(first.acknowledgement).sort(), ['acknowledgedAt', 'method', 'thisInternship']);
  assert.strictEqual(first.acknowledgement.method, 'RECOGNITION');
  assert.strictEqual(first.acknowledgement.thisInternship, false);
  assert.strictEqual(second.acknowledgement.thisInternship, true);
  assert.ok(!JSON.stringify(requirements).includes('Salainen peruste'));
});

test('the supervisor marks and comments on an osaaminen; teachers and the student see it', async () => {
  const marked = await observe(unitCompetences[0], { demonstrated: true, comment: '<p>Hallitsee hyvin.</p>' }).expect(200);
  assert.strictEqual(marked.body.success, true, marked.body.message);
  assert.strictEqual(marked.body.observation.demonstrated, true);
  assert.strictEqual(marked.body.observation.author.id, supervisor);

  const commentOnly = await observe(unitCompetences[1], { demonstrated: false, comment: '<p>Harjoitellaan vielä.</p>' }).expect(200);
  assert.strictEqual(commentOnly.body.observation.demonstrated, false);

  const requirements = requirementsOf((await read().expect(200)).body);
  assert.strictEqual(requirements.find(r => r.id === unitCompetences[0])!.observation.comment, '<p>Hallitsee hyvin.</p>');

  for (const headers of [authAs(teacher, 'TEACHER'), authAs(student, 'STUDENT')]) {
    const seen = await api.get(`/competences/students/${student}`).set(headers).expect(200);
    const observations = seen.body.observations as { competenceRequirementId: number, demonstrated: boolean, internshipId: number }[];
    assert.deepStrictEqual(
      observations.map(o => [o.competenceRequirementId, o.demonstrated, o.internshipId]).sort(),
      [[unitCompetences[0], true, internship], [unitCompetences[1], false, internship]].sort(),
    );
  }

  // An observation is not an acknowledgement.
  assert.strictEqual(await prisma.studentCompetence.count({ where: { studentId: student } }), 0);
  const logged = await prisma.activityLog.count({ where: { userId: supervisor, action: 'INTERNSHIP_COMPETENCE_OBSERVATION' } });
  assert.ok(logged >= 2);
});

test('an observation is changed, and removed when neither shown nor commented', async () => {
  await observe(unitCompetences[0], { demonstrated: true, comment: null }).expect(200);
  const changed = await observe(unitCompetences[0], { demonstrated: true, comment: '<p>Lisäys</p>' }).expect(200);
  assert.strictEqual(changed.body.observation.comment, '<p>Lisäys</p>');
  const removed = await observe(unitCompetences[0], { demonstrated: false, comment: '<p> </p>' }).expect(200);
  assert.strictEqual(removed.body.observation, null);
  assert.strictEqual(await prisma.internshipCompetenceObservation.count({ where: { internshipId: internship } }), 0);
});

test('only an osaaminen of the own internship\'s unit, with a valid mark', async () => {
  assert.strictEqual((await observe(otherUnitCompetence, { demonstrated: true })).body.status, 404);
  assert.strictEqual((await observe(unitCompetences[0], { demonstrated: true }, noUnitInternship)).body.status, 404);
  assert.strictEqual((await observe(unitCompetences[0], { demonstrated: true }, otherInternship)).body.status, 404);
  assert.strictEqual((await observe(unitCompetences[0], { demonstrated: 'kyllä' })).body.status, 400);
  assert.strictEqual((await observe(unitCompetences[0], { demonstrated: true, comment: 'x'.repeat(6000) })).body.status, 400);
  assert.strictEqual((await read(otherInternship)).body.status, 404);
  assert.strictEqual((await read(otherInternship, otherSupervisorHeaders)).body.success, true);
  assert.strictEqual(await prisma.internshipCompetenceObservation.count({ where: { internshipId: { in: [internship, otherInternship] } } }), 0);
});

test('an internship without a unit has no osaamiset to show', async () => {
  const response = await read(noUnitInternship).expect(200);
  assert.strictEqual(response.body.competences, null);
});

test('a whole unit acknowledged is shown to the supervisor', async () => {
  await prisma.studentQualificationUnitCompletion.create({ data: { studentId: student, qualificationUnitId: UNIT_ID, method: 'RECOGNITION', acknowledgedById: teacher } });
  const response = await read().expect(200);
  assert.strictEqual(response.body.competences.unitCompletion.method, 'RECOGNITION');
});

test('a teacher and the student see the osaamiset of the internship with the observations; another student does not', async () => {
  await observe(unitCompetences[0], { demonstrated: true, comment: '<p>Osaa.</p>' }).expect(200);
  for (const headers of [authAs(teacher, 'TEACHER'), authAs(student, 'STUDENT')]) {
    const response = await api.get(`/internship/${internship}/competences`).set(headers).expect(200);
    assert.strictEqual(response.body.success, true, response.body.message);
    const observed = requirementsOf(response.body).find(r => r.id === unitCompetences[0]) as unknown as { observation: { demonstrated: boolean, comment: string } };
    assert.deepStrictEqual([observed.observation.demonstrated, observed.observation.comment], [true, '<p>Osaa.</p>']);
  }
  const stranger = await createTestUser('STUDENT');
  try {
    assert.strictEqual((await api.get(`/internship/${internship}/competences`).set(authAs(stranger, 'STUDENT'))).body.status, 403);
  } finally {
    await deleteTestUsers([stranger]);
  }
  assert.strictEqual((await api.get(`/internship/${noUnitInternship}/competences`).set(authAs(teacher, 'TEACHER')).expect(200)).body.competences, null);
  assert.strictEqual((await api.get('/internship/999999999/competences').set(authAs(teacher, 'TEACHER'))).body.status, 404);
});
