// The school's holidays: admins set them, everyone logged in reads them, and they are checked.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);
let admin: number, teacher: number, counselor: number, student: number;

before(async () => {
  [admin, teacher, counselor, student] = await Promise.all([
    createTestUser('TEACHER', 'ADMIN'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'), createTestUser('STUDENT'),
  ]);
});

beforeEach(async () => {
  await prisma.schoolHoliday.deleteMany({});
});

after(async () => {
  await prisma.schoolHoliday.deleteMany({});
  await deleteTestUsers([admin, teacher, counselor, student]);
  await prisma.$disconnect();
});

const as = (id: number, type = 'TEACHER') => authAs(id, type);
const christmas = { label: 'Joululoma', start: '2026-12-21', end: '2027-01-03' };
const autumn = { label: 'Syysloma', start: '2026-10-12', end: '2026-10-18' };

test('an admin adds, changes and removes holidays; everyone logged in reads them in order', async () => {
  const added = await api.post('/school-holidays').set(as(admin)).send({ holidays: [christmas, autumn] }).expect(200);
  assert.strictEqual(added.body.success, true);
  assert.deepStrictEqual(added.body.holidays.map((h: { label: string }) => h.label), ['Syysloma', 'Joululoma']);
  assert.strictEqual(added.body.holidays[1].start, '2026-12-21');
  assert.strictEqual(added.body.holidays[1].end, '2027-01-03');
  assert.strictEqual(added.body.holidays[1].updatedBy.id, admin);

  const one = await api.post('/school-holidays').set(as(admin)).send({ label: 'Koulutuspäivä', start: '2027-01-07', end: '2027-01-07' }).expect(200);
  assert.strictEqual(one.body.holidays.length, 3);

  const id = added.body.holidays[1].id;
  const changed = await api.put(`/school-holidays/${id}`).set(as(admin)).send({ ...christmas, start: '2026-12-19' }).expect(200);
  assert.strictEqual(changed.body.holidays.find((h: { id: number }) => h.id === id).start, '2026-12-19');

  for (const [reader, type] of [[teacher, 'TEACHER'], [counselor, 'TEACHER'], [student, 'STUDENT']] as const) {
    const read = await api.get('/school-holidays').set(as(reader, type)).expect(200);
    assert.strictEqual(read.body.holidays.length, 3);
  }

  const removed = await api.delete(`/school-holidays/${id}`).set(as(admin)).expect(200);
  assert.strictEqual(removed.body.holidays.length, 2);
  const again = await api.delete(`/school-holidays/${id}`).set(as(admin));
  assert.strictEqual(again.body.status, 404);
});

test('only admins change holidays', async () => {
  for (const [by, type] of [[teacher, 'TEACHER'], [counselor, 'TEACHER'], [student, 'STUDENT']] as const) {
    const response = await api.post('/school-holidays').set(as(by, type)).send({ holidays: [christmas] });
    assert.strictEqual(response.body.status, 403);
  }
  assert.strictEqual(await prisma.schoolHoliday.count(), 0);
});

test('a holiday is checked; nothing is added when one of several is wrong', async () => {
  const cases: [object, RegExp][] = [
    [{ ...christmas, label: ' ' }, /nimi/],
    [{ ...christmas, start: '2026-13-01' }, /Joululoma/],
    [{ ...christmas, end: '2026-12-01' }, /loppu/],
    [{ ...christmas, end: '2027-06-01' }, /enintään 120/],
  ];
  for (const [holiday, message] of cases) {
    const response = await api.post('/school-holidays').set(as(admin)).send({ holidays: [autumn, holiday] });
    assert.strictEqual(response.body.status, 400, JSON.stringify(holiday));
    assert.match(response.body.message, message);
  }
  assert.strictEqual(await prisma.schoolHoliday.count(), 0);
  const empty = await api.post('/school-holidays').set(as(admin)).send({ holidays: [] });
  assert.strictEqual(empty.body.status, 400);
});
