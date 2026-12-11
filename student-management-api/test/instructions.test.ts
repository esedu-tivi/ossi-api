// Ohjeet: staff write instructions, students read those meant for all.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let admin: number, teacher: number, counselor: number, pending: number, student: number;

before(async () => {
  [admin, teacher, counselor, pending, student] = await Promise.all([
    createTestUser('TEACHER', 'ADMIN'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'),
    createTestUser('TEACHER', 'PENDING'), createTestUser('STUDENT'),
  ]);
});

beforeEach(async () => {
  await prisma.instruction.deleteMany({});
});

after(async () => {
  await prisma.instruction.deleteMany({});
  await deleteTestUsers([admin, teacher, counselor, pending, student]);
  await prisma.$disconnect();
});

const as = (id: number, type = 'TEACHER') => authAs(id, type);
const vpn = { title: '  VPN-yhteys  ', category: ' Yhteydet ', content: '<p>Avaa <strong>VPN</strong>.</p>' };

test('a teacher writes an instruction; it is listed with who wrote it', async () => {
  const created = await api.post('/instructions').set(as(teacher)).send(vpn).expect(200);
  assert.strictEqual(created.body.success, true);
  const instruction = created.body.instruction;
  assert.strictEqual(instruction.title, 'VPN-yhteys');
  assert.strictEqual(instruction.category, 'Yhteydet');
  assert.strictEqual(instruction.audience, 'ALL');
  assert.strictEqual(instruction.content, vpn.content);
  assert.strictEqual(instruction.updatedBy.id, teacher);

  const edited = await api.put(`/instructions/${instruction.id}`).set(as(admin))
    .send({ ...vpn, title: 'VPN', category: '', audience: 'STAFF' }).expect(200);
  assert.strictEqual(edited.body.instruction.title, 'VPN');
  assert.strictEqual(edited.body.instruction.category, null);
  assert.strictEqual(edited.body.instruction.audience, 'STAFF');
  assert.strictEqual(edited.body.instruction.updatedBy.id, admin);

  const one = await api.get(`/instructions/${instruction.id}`).set(as(counselor)).expect(200);
  assert.strictEqual(one.body.instruction.title, 'VPN');
});

test('instructions are listed by category and title, those without a category last', async () => {
  for (const [title, category] of [['Wlan', 'Yhteydet'], ['Tulostus', null], ['VPN', 'Yhteydet'], ['Teams', 'Ohjelmat']]) {
    await prisma.instruction.create({ data: { title: title!, category } });
  }
  const list = await api.get('/instructions').set(as(teacher)).expect(200);
  assert.deepStrictEqual(list.body.instructions.map((i: { title: string }) => i.title), ['Teams', 'VPN', 'Wlan', 'Tulostus']);
});

test('a student sees only the instructions for all, and cannot write them', async () => {
  const forAll = await prisma.instruction.create({ data: { title: 'Kaikille' } });
  const forStaff = await prisma.instruction.create({ data: { title: 'Henkilökunnalle', audience: 'STAFF' } });

  const list = await api.get('/instructions').set(as(student, 'STUDENT')).expect(200);
  assert.deepStrictEqual(list.body.instructions.map((i: { id: number }) => i.id), [forAll.id]);
  const hidden = await api.get(`/instructions/${forStaff.id}`).set(as(student, 'STUDENT')).expect(200);
  assert.strictEqual(hidden.body.status, 404);

  const staffList = await api.get('/instructions').set(as(counselor)).expect(200);
  assert.strictEqual(staffList.body.instructions.length, 2);

  const created = await api.post('/instructions').set(as(student, 'STUDENT')).send(vpn).expect(200);
  assert.strictEqual(created.body.status, 403);
  const edited = await api.put(`/instructions/${forAll.id}`).set(as(student, 'STUDENT')).send(vpn).expect(200);
  assert.strictEqual(edited.body.status, 403);
  const deleted = await api.delete(`/instructions/${forAll.id}`).set(as(student, 'STUDENT')).expect(200);
  assert.strictEqual(deleted.body.status, 403);
  assert.strictEqual(await prisma.instruction.count(), 2);
});

test('a counselor and staff waiting for approval cannot write instructions; a teacher deletes one', async () => {
  const instruction = await prisma.instruction.create({ data: { title: 'Wlan' } });
  for (const id of [counselor, pending]) {
    const created = await api.post('/instructions').set(as(id)).send(vpn).expect(200);
    assert.strictEqual(created.body.status, 403);
    const deleted = await api.delete(`/instructions/${instruction.id}`).set(as(id)).expect(200);
    assert.strictEqual(deleted.body.status, 403);
  }
  const deleted = await api.delete(`/instructions/${instruction.id}`).set(as(teacher)).expect(200);
  assert.strictEqual(deleted.body.success, true);
  assert.strictEqual(await prisma.instruction.count(), 0);

  const missing = await api.delete(`/instructions/${instruction.id}`).set(as(teacher)).expect(200);
  assert.strictEqual(missing.body.status, 404);
});

test('an instruction needs a title, and its fields are checked', async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ...vpn, title: '   ' }, 'Anna ohjeelle otsikko.'],
    [{ ...vpn, title: 'x'.repeat(201) }, 'Otsikko voi olla enintään 200 merkkiä.'],
    [{ ...vpn, category: 'x'.repeat(101) }, 'Aihe voi olla enintään 100 merkkiä.'],
    [{ ...vpn, content: 'ä'.repeat(45_001) }, 'Ohjeen teksti on liian pitkä.'],
    [{ ...vpn, audience: 'STUDENTS' }, 'Virheellinen kohderyhmä.'],
  ];
  for (const [body, message] of cases) {
    const response = await api.post('/instructions').set(as(teacher)).send(body).expect(200);
    assert.strictEqual(response.body.status, 400);
    assert.strictEqual(response.body.message, message);
  }
  assert.strictEqual(await prisma.instruction.count(), 0);
});
