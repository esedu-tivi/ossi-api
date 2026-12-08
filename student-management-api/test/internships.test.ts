// A student's internships: the teacher sees them, and the student sees their own.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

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
