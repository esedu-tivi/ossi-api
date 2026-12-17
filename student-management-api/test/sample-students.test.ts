// Mallioppilaat: staff open a sample student's view to show OSSI; an admin resets one.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { createAdvisorAlerts } from '../src/utils/advisor.js';
import { teachersOfStudentProject } from '../src/utils/teacher-scope.js';
import { SAMPLE_GROUP, sameKindOfTeam, sampleStudentIds } from '../src/utils/sample-students.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

const QUALIFICATION = 990_301;
const OLD_QUALIFICATION = 990_300;
const UNIT_ALL = 990_310;
const UNIT_SOFTWARE = 990_311;
const UNIT_NETWORK = 990_312;
const UNIT_OTHER = 990_313;
const TITLES = { 'Ohjelmistokehittäjä': 990_321, 'Tietoverkkoasentaja': 990_322, 'IT-tukihenkilö': 990_323 } as const;

let admin: number;
let teacher: number;
let student: number;
let project: number;

const samples = () => prisma.user.findMany({ where: { isSample: true }, include: { students: { include: { group: true } } }, orderBy: { id: 'asc' } });
const units = async (studentId: number) => (await prisma.assignedQualificationUnitsForStudent.findMany({ where: { studentId } }))
  .map(u => u.qualificationUnitId).sort();

async function removeSamples() {
  const ids = (await prisma.user.findMany({ where: { isSample: true }, select: { id: true } })).map(u => u.id);
  await prisma.advisorAlert.deleteMany({ where: { studentId: { in: ids } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: ids } } });
  await prisma.assignedQualificationUnitsForStudent.deleteMany({ where: { studentId: { in: ids } } });
  await prisma.activityLog.deleteMany({ where: { OR: [{ subjectUserId: { in: ids } }, { userId: { in: ids } }] } });
  await prisma.student.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.studentGroup.deleteMany({ where: { groupName: SAMPLE_GROUP } });
}

async function cleanUp() {
  await removeSamples();
  await prisma.mandatoryQualificationUnitsForTitle.deleteMany({ where: { titleId: { in: Object.values(TITLES) } } });
  await prisma.qualificationTitle.deleteMany({ where: { id: { in: Object.values(TITLES) } } });
  await prisma.qualificationUnitInQualification.deleteMany({ where: { qualificationId: { in: [QUALIFICATION, OLD_QUALIFICATION] } } });
  await prisma.qualification.deleteMany({ where: { id: { in: [QUALIFICATION, OLD_QUALIFICATION] } } });
  await prisma.qualificationUnit.deleteMany({ where: { id: { in: [UNIT_ALL, UNIT_SOFTWARE, UNIT_NETWORK, UNIT_OTHER] } } });
}

before(async () => {
  await cleanUp();
  admin = await createTestUser('TEACHER', 'ADMIN');
  teacher = await createTestUser('TEACHER', 'TEACHER');
  student = await createTestUser('STUDENT');
  project = (await prisma.qualificationProject.create({ data: { name: 'Malliprojekti', duration: 1, isActive: true } })).id;
  await prisma.qualificationUnit.createMany({ data: [
    { id: UNIT_ALL, name: 'Kaikille pakollinen' },
    { id: UNIT_SOFTWARE, name: 'Ohjelmistokehittäjän osa' },
    { id: UNIT_NETWORK, name: 'Verkkoasentajan osa' },
    { id: UNIT_OTHER, name: 'Valinnainen' },
  ] });
  // The peruste in force, and an older one that has ended.
  await prisma.qualification.create({ data: { id: OLD_QUALIFICATION, name: 'Vanha', educationCode: '341102', validFrom: new Date('2018-08-01'), validUntil: new Date('2022-07-31') } });
  await prisma.qualification.create({ data: { id: QUALIFICATION, name: 'Tieto- ja viestintätekniikan perustutkinto', educationCode: '341102', validFrom: new Date('2022-08-01') } });
  await prisma.qualificationUnitInQualification.createMany({ data: [
    { qualificationId: QUALIFICATION, qualificationUnitId: UNIT_ALL, isMandatory: true },
    { qualificationId: QUALIFICATION, qualificationUnitId: UNIT_SOFTWARE },
    { qualificationId: QUALIFICATION, qualificationUnitId: UNIT_NETWORK },
    { qualificationId: QUALIFICATION, qualificationUnitId: UNIT_OTHER },
  ] });
  for (const [name, id] of Object.entries(TITLES)) await prisma.qualificationTitle.create({ data: { id, name, qualificationId: QUALIFICATION } });
  await prisma.mandatoryQualificationUnitsForTitle.createMany({ data: [
    { titleId: TITLES['Ohjelmistokehittäjä'], unitId: UNIT_SOFTWARE },
    { titleId: TITLES['Tietoverkkoasentaja'], unitId: UNIT_NETWORK },
  ] });
});

after(async () => {
  await cleanUp();
  await prisma.activityLog.deleteMany({ where: { userId: { in: [admin, teacher] } } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await deleteTestUsers([admin, teacher, student]);
});

describe('sample students', () => {
  test('staff get the three, made once on the peruste in force with the tutkintonimike and its units', async () => {
    const res = await api.get('/sample-students').set(authAs(teacher, 'TEACHER')).expect(200);
    assert.strictEqual(res.body.success, true, res.body.message);
    assert.deepStrictEqual(res.body.students.map((s: { titleName: string }) => s.titleName), ['Ohjelmistokehittäjä', 'Tietoverkkoasentaja', 'IT-tukihenkilö']);
    assert.strictEqual(res.body.students[0].groupName, SAMPLE_GROUP);

    await api.get('/sample-students').set(authAs(admin, 'TEACHER')).expect(200);
    const made = await samples();
    assert.strictEqual(made.length, 3);
    for (const user of made) {
      assert.ok(user.email.endsWith('@mallioppilas.invalid'));
      assert.strictEqual(user.isSetUp, true);
      assert.strictEqual(user.students?.qualificationId, QUALIFICATION);
      assert.strictEqual(user.students?.qualificationCompletion, 'FULL_COMPLETION');
      assert.strictEqual(user.students?.group?.groupName, SAMPLE_GROUP);
    }
    assert.deepStrictEqual(await units(made[0].id), [UNIT_ALL, UNIT_SOFTWARE]);
    assert.deepStrictEqual(await units(made[1].id), [UNIT_NETWORK, UNIT_ALL].sort());
    assert.deepStrictEqual(await units(made[2].id), [UNIT_ALL]);

    assert.strictEqual((await api.get('/sample-students').set(authAs(student, 'STUDENT')).expect(200)).body.status, 403);
  });

  test('any staff member opens one, which is logged; a real student cannot be opened', async () => {
    const [sample] = await samples();
    const res = await api.post(`/sample-students/${sample.id}/open`).set(authAs(teacher, 'TEACHER')).expect(200);
    assert.strictEqual(res.body.success, true, res.body.message);
    assert.strictEqual(res.body.student.id, sample.id);
    assert.strictEqual(res.body.openedBy, teacher);
    const log = await prisma.activityLog.findFirst({ where: { action: 'SAMPLE_STUDENT_OPEN', userId: teacher } });
    assert.strictEqual(log?.subjectUserId, sample.id);

    assert.strictEqual((await api.post(`/sample-students/${student}/open`).set(authAs(teacher, 'TEACHER')).expect(200)).body.status, 404);
    assert.strictEqual((await api.post(`/sample-students/${sample.id}/open`).set(authAs(student, 'STUDENT')).expect(200)).body.status, 403);
  });

  test('an admin resets one to the initial state; a teacher may not', async () => {
    const [sample] = await samples();
    await prisma.assignedProjectsForStudent.create({ data: { studentId: sample.id, projectId: project, projectStatus: 'WORKING' } });
    await prisma.assignedQualificationUnitsForStudent.create({ data: { studentId: sample.id, qualificationUnitId: UNIT_OTHER } });
    await prisma.student.update({ where: { userId: sample.id }, data: { advisorId: teacher, inactivityAlertDays: 3 } });
    await prisma.user.update({ where: { id: sample.id }, data: { firstName: 'Muutettu' } });

    assert.strictEqual((await api.post(`/sample-students/${sample.id}/reset`).set(authAs(teacher, 'TEACHER')).expect(200)).body.status, 403);
    const res = await api.post(`/sample-students/${sample.id}/reset`).set(authAs(admin, 'TEACHER')).expect(200);
    assert.strictEqual(res.body.success, true, res.body.message);

    assert.strictEqual(await prisma.assignedProjectsForStudent.count({ where: { studentId: sample.id } }), 0);
    assert.deepStrictEqual(await units(sample.id), [UNIT_ALL, UNIT_SOFTWARE]);
    const row = await prisma.student.findUniqueOrThrow({ where: { userId: sample.id }, include: { users: true } });
    assert.strictEqual(row.advisorId, null);
    assert.strictEqual(row.inactivityAlertDays, 14);
    assert.strictEqual(row.users.firstName, 'Malli');
    assert.ok(await prisma.activityLog.findFirst({ where: { action: 'SAMPLE_STUDENT_RESET', userId: admin, subjectUserId: sample.id } }));
    assert.strictEqual((await api.post(`/sample-students/${student}/reset`).set(authAs(admin, 'TEACHER')).expect(200)).body.status, 404);
  });

  test('reaches no real person: no advisor alerts, a return goes to the opener, teams stay apart', async () => {
    const [sample, other] = await samples();
    await prisma.student.update({ where: { userId: sample.id }, data: { advisorId: teacher, advisorAssignedAt: new Date('2020-01-01'), inactivityAlertDays: 1 } });
    await createAdvisorAlerts(new Date());
    assert.strictEqual(await prisma.advisorAlert.count({ where: { studentId: sample.id } }), 0);

    assert.deepStrictEqual(await teachersOfStudentProject(sample.id, project, admin), [admin]);
    assert.deepStrictEqual(await teachersOfStudentProject(sample.id, project), []);

    const ids = await sampleStudentIds();
    const sampleTeam = { members: [{ studentId: other.id }] };
    const realTeam = { members: [{ studentId: student }] };
    assert.strictEqual(sameKindOfTeam(ids, sample.id)(sampleTeam), true);
    assert.strictEqual(sameKindOfTeam(ids, sample.id)(realTeam), false);
    assert.strictEqual(sameKindOfTeam(ids, student)(sampleTeam), false);
    assert.strictEqual(sameKindOfTeam(ids, student)(realTeam), true);
  });
});
