// A student's internships: the teacher sees them, and the student sees their own.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';
import { internshipStatus } from '../src/handlers/internship-router.js';

const api = supertest(app);
let student: number, other: number, teacher: number, supervisor: number, workplace: number, internship: number;

before(async () => {
  student = await createTestUser('STUDENT');
  other = await createTestUser('STUDENT');
  teacher = await createTestUser('TEACHER');
  supervisor = await createTestUser('JOB_SUPERVISOR');
  await prisma.user.update({ where: { id: supervisor }, data: { phoneNumber: '040 123 4567' } });
  workplace = (await prisma.workplace.create({ data: { name: 'Yritys Oy' } })).id;
  internship = (await prisma.internship.create({
    data: { studentUserId: student, teacherUserId: teacher, jobSupervisorUserId: supervisor, workplaceId: workplace, startDate: new Date('2026-11-01'), endDate: new Date('2027-01-31') },
  })).id;
});

after(async () => {
  await prisma.internship.deleteMany({ where: { id: internship } });
  await prisma.workplace.deleteMany({ where: { id: workplace } });
  await deleteTestUsers([student, other, teacher, supervisor]);
});

describe('internships of a student', () => {
  test('the student sees their own internships with the supervisor\'s and teacher\'s contacts', async () => {
    const response = await api.get(`/internship/${student}`).set(authAs(student, 'STUDENT')).expect(200);
    assert.strictEqual(response.body.success, true, response.body.message);
    assert.deepStrictEqual(response.body.internships.map((row: { id: number }) => row.id), [internship]);
    const [row] = response.body.internships;
    assert.strictEqual(row.workplace.name, 'Yritys Oy');
    assert.strictEqual(row.workplace.jobSupervisor.phoneNumber, '040 123 4567');
    assert.ok(row.teacher.email);
  });

  test('a student does not see another student\'s internships', async () => {
    const response = await api.get(`/internship/${student}`).set(authAs(other, 'STUDENT'));
    assert.strictEqual(response.body.status, 403);
  });

  test('a teacher sees the student\'s internships', async () => {
    const response = await api.get(`/internship/${student}`).set(authAs(teacher, 'TEACHER')).expect(200);
    assert.strictEqual(response.body.internships.length, 1);
  });
});

describe('all internships', () => {
  test('a teacher sees all internships with the student, workplace, supervisor and diary', async () => {
    await prisma.worktimeEntries.create({
      data: { studentId: student, internshipId: internship, startDate: new Date('2026-12-01T06:00:00Z'), endDate: new Date('2026-12-01T14:00:00Z'), description: '<p>Päivä</p>' },
    });
    try {
      const response = await api.get('/internship').set(authAs(teacher, 'TEACHER')).expect(200);
      assert.strictEqual(response.body.success, true, response.body.message);
      const row = response.body.internships.find((r: { id: number }) => r.id === internship);
      assert.ok(row, 'the internship is listed');
      assert.strictEqual(row.student.id, student);
      assert.strictEqual(row.workplace.name, 'Yritys Oy');
      assert.strictEqual(row.jobSupervisor.phoneNumber, '040 123 4567');
      assert.strictEqual(row.teacher.id, teacher);
      assert.deepStrictEqual([row.workdayCount, row.unreviewedCount], [1, 1]);
      assert.strictEqual(row.lastEntryAt, '2026-12-01T06:00:00.000Z');
      assert.ok(['CURRENT', 'UPCOMING', 'ENDED'].includes(row.status));
    } finally {
      await prisma.worktimeEntries.deleteMany({ where: { internshipId: internship } });
    }
  });

  test('students and job supervisors do not see the list', async () => {
    assert.strictEqual((await api.get('/internship').set(authAs(student, 'STUDENT'))).body.status, 403);
    assert.strictEqual((await api.get('/internship').set(authAs(supervisor, 'JOB_SUPERVISOR'))).body.status, 403);
  });

  test('the status is by the day in Finland', () => {
    const internship = { startDate: new Date('2026-12-07T00:00:00Z'), endDate: new Date('2026-12-18T00:00:00Z') };
    const at = (iso: string) => internshipStatus(internship, new Date(iso));
    assert.strictEqual(at('2026-12-06T22:30:00Z'), 'CURRENT'); // Sunday in UTC, 0.30 on Monday in Finland
    assert.strictEqual(at('2026-12-06T12:00:00Z'), 'UPCOMING');
    assert.strictEqual(at('2026-12-18T20:00:00Z'), 'CURRENT'); // the last day
    assert.strictEqual(at('2026-12-18T22:30:00Z'), 'ENDED'); // Saturday in Finland
    assert.strictEqual(internshipStatus({ startDate: null, endDate: null }, new Date()), 'UPCOMING');
    assert.strictEqual(internshipStatus({ startDate: new Date('2026-01-01'), endDate: null }, new Date('2026-12-09')), 'CURRENT');
  });
});
