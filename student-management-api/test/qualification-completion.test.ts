// A teacher changes how a student completes the qualification: the whole one or only some units.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

const QUALIFICATION = 990_101;
const TITLE = 990_102;
const MANDATORY = 990_103;
const OPTIONAL = 990_104;

let teacher: number;
let student: number;

const change = (to: string, as = authAs(teacher, 'TEACHER')) =>
  api.post(`/students/${student}/qualification_completion`).set(as).send({ qualificationCompletion: to }).expect(200);
const studentRow = () => prisma.student.findUniqueOrThrow({ where: { userId: student } });
const unitIds = async () => (await prisma.assignedQualificationUnitsForStudent.findMany({ where: { studentId: student } }))
  .map(u => u.qualificationUnitId).sort();

async function cleanUp() {
  if (student) {
    await prisma.assignedQualificationUnitsForStudent.deleteMany({ where: { studentId: student } });
    await prisma.activityLog.deleteMany({ where: { subjectUserId: student } });
    await prisma.student.updateMany({ where: { userId: student }, data: { qualificationTitleId: null, qualificationId: null } });
  }
  await prisma.qualificationTitle.deleteMany({ where: { id: TITLE } });
  await prisma.qualification.deleteMany({ where: { id: QUALIFICATION } });
  await prisma.qualificationUnit.deleteMany({ where: { id: { in: [MANDATORY, OPTIONAL] } } });
}

before(async () => {
  await cleanUp();
  teacher = await createTestUser('TEACHER', 'TEACHER');
  student = await createTestUser('STUDENT');
  await prisma.qualificationUnit.createMany({ data: [
    { id: MANDATORY, name: 'Pakollinen osa' },
    { id: OPTIONAL, name: 'Valinnainen osa' },
  ] });
  await prisma.qualification.create({ data: { id: QUALIFICATION, name: 'Testitutkinto' } });
  await prisma.qualificationUnitInQualification.createMany({ data: [
    { qualificationId: QUALIFICATION, qualificationUnitId: MANDATORY, isMandatory: true },
    { qualificationId: QUALIFICATION, qualificationUnitId: OPTIONAL },
  ] });
  await prisma.qualificationTitle.create({ data: { id: TITLE, qualificationId: QUALIFICATION, name: 'Testinimike' } });
  await prisma.student.update({ where: { userId: student }, data: {
    qualificationId: QUALIFICATION, qualificationCompletion: 'FULL_COMPLETION', qualificationTitleId: TITLE,
  } });
  await prisma.assignedQualificationUnitsForStudent.createMany({ data: [
    { studentId: student, qualificationUnitId: MANDATORY },
    { studentId: student, qualificationUnitId: OPTIONAL },
  ] });
});

after(async () => {
  await cleanUp();
  await deleteTestUsers([teacher, student].filter(Boolean));
});

describe('qualification completion', () => {
  test('to units only: keeps the units, drops the tutkintonimike, and a mandatory unit can then be removed', async () => {
    const res = await change('PARTIAL_COMPLETION');
    assert.strictEqual(res.body.success, true);
    const row = await studentRow();
    assert.strictEqual(row.qualificationCompletion, 'PARTIAL_COMPLETION');
    assert.strictEqual(row.qualificationTitleId, null);
    assert.deepStrictEqual(await unitIds(), [MANDATORY, OPTIONAL]);

    const log = await prisma.activityLog.findFirst({ where: { subjectUserId: student, action: 'HOKS_COMPLETION_CHANGE' } });
    assert.strictEqual(log?.userId, teacher);
    assert.deepStrictEqual(log?.details, { from: 'FULL_COMPLETION', to: 'PARTIAL_COMPLETION' });

    const removed = await api.delete(`/students/${student}/assigned_qualification_units/${MANDATORY}`).set(authAs(teacher, 'TEACHER')).expect(200);
    assert.strictEqual(removed.body.success, true);
    assert.deepStrictEqual(await unitIds(), [OPTIONAL]);
  });

  test('back to the whole qualification adds its mandatory units; the same again changes nothing', async () => {
    await change('FULL_COMPLETION');
    assert.strictEqual((await studentRow()).qualificationCompletion, 'FULL_COMPLETION');
    assert.deepStrictEqual(await unitIds(), [MANDATORY, OPTIONAL]);

    await change('FULL_COMPLETION');
    assert.strictEqual(await prisma.activityLog.count({ where: { subjectUserId: student, action: 'HOKS_COMPLETION_CHANGE' } }), 2);
  });

  test('refuses a student and a wrong value', async () => {
    assert.strictEqual((await change('PARTIAL_COMPLETION', authAs(student, 'STUDENT'))).body.status, 403);
    assert.strictEqual((await change('SOMETHING')).body.status, 400);
    assert.strictEqual((await studentRow()).qualificationCompletion, 'FULL_COMPLETION');
  });
});
