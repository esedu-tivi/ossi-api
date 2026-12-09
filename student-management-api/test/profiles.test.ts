// Users' profiles: a teacher's contact details and booking link, a student's GitHub and home
// page, and free text; who sees whose profile, and changing only one's own.
import { after, before, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { githubUrl, parseProfile, phoneNumber, profileUrl } from '../src/utils/profile.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let teacher: number, groupTeacher: number, counselor: number, pending: number, student: number, otherStudent: number, supervisor: number;
let groupName: string;

before(async () => {
  [teacher, groupTeacher, counselor, pending, student, otherStudent, supervisor] = await Promise.all([
    createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'), createTestUser('TEACHER', 'PENDING'),
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('JOB_SUPERVISOR'),
  ]);
  groupName = `Profiiliryhmä ${randomUUID()}`;
  const group = await prisma.studentGroup.create({ data: { groupName, teachers: { connect: { userId: groupTeacher } } } });
  await prisma.student.update({ where: { userId: student }, data: { studentGroupId: group.id } });
});

after(async () => {
  await prisma.student.update({ where: { userId: student }, data: { studentGroupId: null } });
  await prisma.studentGroup.update({ where: { groupName }, data: { teachers: { set: [] } } });
  await prisma.studentGroup.delete({ where: { groupName } });
  await deleteTestUsers([teacher, groupTeacher, counselor, pending, student, otherStudent, supervisor]);
  await prisma.$disconnect();
});

const put = (id: number, as: number, type: string, body: object) => api.put(`/profiles/${id}`).set(authAs(as, type)).send(body).expect(200);
const get = (id: number, as: number, type: string) => api.get(`/profiles/${id}`).set(authAs(as, type)).expect(200);

test('links are http(s) addresses, and a GitHub user name becomes an address', () => {
  assert.strictEqual(profileUrl('esedu.fi/ajanvaraus', 'x'), 'https://esedu.fi/ajanvaraus');
  assert.strictEqual(profileUrl(' http://example.com ', 'x'), 'http://example.com/');
  assert.strictEqual(profileUrl('', 'x'), null);
  assert.throws(() => profileUrl('javascript:alert(1)', 'x'), /https/);
  assert.throws(() => profileUrl('ftp://example.com', 'x'), /https/);
  assert.throws(() => profileUrl('localhost', 'x'), /virheellinen/);
  assert.strictEqual(githubUrl('tessi-t'), 'https://github.com/tessi-t');
  assert.strictEqual(githubUrl('@tessi'), 'https://github.com/tessi');
  assert.strictEqual(githubUrl('github.com/tessi/repo'), 'https://github.com/tessi/repo');
  assert.throws(() => githubUrl('gitlab.com/tessi'), /github\.com/);
  assert.deepStrictEqual(parseProfile({ about: '<p> </p>', contactInfo: '  ' }), { about: null, contactInfo: null });
  assert.deepStrictEqual(parseProfile({ websiteUrl: null }), { websiteUrl: null });
  assert.throws(() => parseProfile({ about: 'x'.repeat(20_001) }), /liian pitkä/);
});

test('a phone number is kept as written, its spaces tidied', () => {
  assert.strictEqual(phoneNumber(' 040  123 4567 '), '040 123 4567');
  assert.strictEqual(phoneNumber('+358 (0)40-123 4567'), '+358 (0)40-123 4567');
  assert.strictEqual(phoneNumber(''), null);
  assert.strictEqual(phoneNumber(null), null);
  for (const bad of ['040 123 abc', '1234', '12+345678', '1'.repeat(16), 'tel:0401234567']) {
    assert.throws(() => phoneNumber(bad), /Puhelinnumero/, bad);
  }
});

test('a teacher writes their profile, and students and teachers see it', async () => {
  const saved = await put(teacher, teacher, 'TEACHER', {
    contactInfo: 'p. 040 123 4567\nB-talo 201', phone: '040 123 4567', bookingUrl: 'outlook.office.com/book/opettaja', about: '<p>Ohjelmoinnin opettaja</p>',
  });
  assert.strictEqual(saved.body.profile.phone, '040 123 4567');
  assert.strictEqual(saved.body.success, true);
  assert.strictEqual(saved.body.profile.bookingUrl, 'https://outlook.office.com/book/opettaja');

  for (const [as, type] of [[student, 'STUDENT'], [groupTeacher, 'TEACHER']] as const) {
    const seen = await get(teacher, as, type);
    assert.strictEqual(seen.body.success, true);
    assert.strictEqual(seen.body.profile.contactInfo, 'p. 040 123 4567\nB-talo 201');
    assert.strictEqual(seen.body.profile.teacherRole, 'TEACHER');
    assert.strictEqual(seen.body.profile.phone, '040 123 4567');
  }

  // A field not given is kept; an empty one is cleared.
  await put(teacher, teacher, 'TEACHER', { about: '' });
  const after = (await get(teacher, teacher, 'TEACHER')).body.profile;
  assert.strictEqual(after.about, null);
  assert.strictEqual(after.bookingUrl, 'https://outlook.office.com/book/opettaja');
});

test('a student\'s profile is seen by the teachers and the student, not by other students', async () => {
  const saved = await put(student, student, 'STUDENT', { githubUrl: 'tessi-testaaja', websiteUrl: 'tessi.dev', about: '<p>Teen pelejä</p>' });
  assert.strictEqual(saved.body.profile.githubUrl, 'https://github.com/tessi-testaaja');

  assert.strictEqual((await get(student, counselor, 'TEACHER')).body.profile.websiteUrl, 'https://tessi.dev/');
  assert.strictEqual((await get(student, student, 'STUDENT')).body.profile.groupName, groupName);
  assert.strictEqual((await get(student, otherStudent, 'STUDENT')).body.status, 403);
  // A job supervisor uses only the supervisor's own routes.
  assert.strictEqual((await get(teacher, supervisor, 'JOB_SUPERVISOR')).body.status, 403);
});

test('a user changes only their own profile, and a wrong link is refused', async () => {
  assert.strictEqual((await put(student, otherStudent, 'STUDENT', { about: 'x' })).body.status, 403);
  assert.strictEqual((await put(student, teacher, 'TEACHER', { about: 'x' })).body.status, 403);
  assert.strictEqual((await put(counselor, counselor, 'TEACHER', { contactInfo: 'Opo, A-talo' })).body.success, true);
  assert.strictEqual((await put(pending, pending, 'TEACHER', { contactInfo: 'x' })).body.status, 403);

  const bad = await put(student, student, 'STUDENT', { websiteUrl: 'javascript:alert(1)' });
  assert.strictEqual(bad.body.status, 400);
  assert.strictEqual((await get(student, student, 'STUDENT')).body.profile.websiteUrl, 'https://tessi.dev/');
});

test('a student sees the teachers, their group\'s teachers first; waiting staff are not listed', async () => {
  const response = await api.get('/profiles/teachers').set(authAs(student, 'STUDENT')).expect(200);
  const ids = response.body.profiles.map((p: { userId: number }) => p.userId);
  assert.strictEqual(response.body.profiles[0].userId, groupTeacher);
  assert.strictEqual(response.body.profiles[0].ownGroup, true);
  assert.ok(ids.includes(teacher) && ids.includes(counselor));
  assert.ok(!ids.includes(pending));
  assert.strictEqual(response.body.profiles.find((p: { userId: number }) => p.userId === counselor).contactInfo, 'Opo, A-talo');

  const byTeacher = await api.get('/profiles/teachers').set(authAs(teacher, 'TEACHER')).expect(200);
  assert.ok(byTeacher.body.profiles.every((p: { ownGroup: boolean }) => p.ownGroup === false));
});
