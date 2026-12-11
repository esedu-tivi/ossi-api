// A student's etenemissuunnitelma: staff save and remove it, the student reads only their own,
// and what is saved is checked.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let teacher: number, counselor: number, pending: number, student: number, other: number, projectId: number;

before(async () => {
  [teacher, counselor, pending, student, other] = await Promise.all([
    createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'), createTestUser('TEACHER', 'PENDING'),
    createTestUser('STUDENT'), createTestUser('STUDENT'),
  ]);
  projectId = (await prisma.qualificationProject.create({ data: { name: 'Aikataulun testiprojekti', duration: 5 } })).id;
});

beforeEach(async () => {
  await prisma.studySchedule.deleteMany({ where: { studentId: { in: [student, other] } } });
});

after(async () => {
  await prisma.studySchedule.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: projectId } });
  await prisma.activityLog.deleteMany({ where: { subjectUserId: { in: [student, other] } } });
  await deleteTestUsers([teacher, counselor, pending, student, other]);
  await prisma.$disconnect();
});

const as = (id: number, type = 'TEACHER') => authAs(id, type);
const plan = () => ({
  title: 'Suunnitelma lukuvuotta 2026–2027 varten',
  startDate: '2026-12-10',
  studiesStartDate: '2024-11-04',
  rows: [
    { key: 'a', kind: 'PROJECT', projectId, theme: 'OHJ2', label: 'Python tiimityö', days: 5, note: 'Tähän pitää löytää tiimi' },
    { key: 'b', kind: 'DEMO', unitId: 1001, theme: 'OHJ', label: 'Näyttö', days: 20 },
  ],
  breaks: [
    { key: 'k', label: 'Kesäloma', start: '2027-06-07', end: '2027-08-15' },
    { key: 'j', label: 'Joululoma', start: '2026-12-21', end: '2027-01-03' },
  ],
  notes: 'Sovittu yhdessä.',
});
const save = (by: number, body: object = plan(), type = 'TEACHER', id = student) =>
  api.put(`/study-schedules/students/${id}`).set(as(by, type)).send(body);

test('staff save a plan; it is read back with breaks in order and an activity entry', async () => {
  const empty = await api.get(`/study-schedules/students/${student}`).set(as(teacher)).expect(200);
  assert.strictEqual(empty.body.schedule, null);

  const saved = await save(counselor).expect(200);
  assert.strictEqual(saved.body.success, true);
  const schedule = saved.body.schedule;
  assert.strictEqual(schedule.startDate, '2026-12-10');
  assert.strictEqual(schedule.updatedBy.id, counselor);
  assert.deepStrictEqual(schedule.rows.map((r: { label: string }) => r.label), ['Python tiimityö', 'Näyttö']);
  assert.strictEqual(schedule.rows[0].projectId, projectId);
  assert.strictEqual(schedule.rows[1].projectId, null);
  assert.strictEqual(schedule.rows[1].note, '');
  assert.strictEqual(schedule.rows[1].unitId, 1001);
  assert.strictEqual(schedule.rows[0].unitId, null);
  assert.strictEqual(schedule.studiesStartDate, '2024-11-04');
  assert.deepStrictEqual(schedule.breaks.map((b: { label: string }) => b.label), ['Joululoma', 'Kesäloma']);

  // Saving again replaces the plan.
  const changed = await save(teacher, { ...plan(), rows: [plan().rows[1]], notes: '' }).expect(200);
  assert.strictEqual(changed.body.schedule.rows.length, 1);
  assert.strictEqual(changed.body.schedule.notes, '');
  assert.strictEqual(changed.body.schedule.studiesStartDate, '2024-11-04');
  const noStart = await save(teacher, { ...plan(), studiesStartDate: null }).expect(200);
  assert.strictEqual(noStart.body.schedule.studiesStartDate, null);

  const actions = await prisma.activityLog.findMany({ where: { subjectUserId: student }, orderBy: { id: 'asc' }, select: { action: true } });
  assert.deepStrictEqual(actions.map(a => a.action).slice(-3), ['STUDY_SCHEDULE_CREATE', 'STUDY_SCHEDULE_UPDATE', 'STUDY_SCHEDULE_UPDATE']);
});

test('a student reads only their own plan and cannot change it; staff waiting for approval cannot', async () => {
  await save(teacher).expect(200);
  const own = await api.get(`/study-schedules/students/${student}`).set(as(student, 'STUDENT')).expect(200);
  assert.strictEqual(own.body.schedule.title, plan().title);

  const others = await api.get(`/study-schedules/students/${student}`).set(as(other, 'STUDENT'));
  assert.strictEqual(others.body.status, 403);
  const byStudent = await save(student, plan(), 'STUDENT');
  assert.strictEqual(byStudent.body.status, 403);
  const removeByStudent = await api.delete(`/study-schedules/students/${student}`).set(as(student, 'STUDENT'));
  assert.strictEqual(removeByStudent.body.status, 403);
  const byPending = await save(pending);
  assert.strictEqual(byPending.body.status, 403);
});

test('a plan is checked: title, dates, durations and row names', async () => {
  const cases: [object, RegExp][] = [
    [{ ...plan(), title: ' ' }, /otsikko/],
    [{ ...plan(), startDate: '2026-02-30' }, /Aloituspäivä/],
    [{ ...plan(), rows: [{ key: 'x', kind: 'OTHER', label: 'Liian pitkä', days: 400 }] }, /kesto/],
    [{ ...plan(), rows: [{ key: 'x', kind: 'OTHER', label: 'Puolikas', days: 1.5 }] }, /kesto/],
    [{ ...plan(), rows: [{ key: 'x', kind: 'OTHER', label: '', days: 1 }] }, /nimi puuttuu/],
    [{ ...plan(), breaks: [{ key: 'b', label: 'Hiihtoloma', start: '2027-03-05', end: '2027-03-01' }] }, /Hiihtoloma: loppu/],
    [{ ...plan(), rows: 'ei lista' }, /rivit puuttuvat/],
  ];
  for (const [body, message] of cases) {
    const response = await save(teacher, body);
    assert.strictEqual(response.body.status, 400, JSON.stringify(body));
    assert.match(response.body.message, message);
  }
  assert.strictEqual(await prisma.studySchedule.count({ where: { studentId: student } }), 0);

  const missing = await save(teacher, plan(), 'TEACHER', 999_999_999);
  assert.strictEqual(missing.body.status, 404);
});

test('a removed project keeps its row without the link; a plan is removed', async () => {
  const removable = await prisma.qualificationProject.create({ data: { name: 'Poistuva projekti' } });
  await save(teacher, { ...plan(), rows: [{ key: 'p', kind: 'PROJECT', projectId: removable.id, theme: '', label: 'Poistuva projekti', days: 3 }] }).expect(200);
  await prisma.qualificationProject.delete({ where: { id: removable.id } });
  const read = await api.get(`/study-schedules/students/${student}`).set(as(teacher)).expect(200);
  assert.strictEqual(read.body.schedule.rows[0].projectId, null);
  assert.strictEqual(read.body.schedule.rows[0].label, 'Poistuva projekti');

  const removed = await api.delete(`/study-schedules/students/${student}`).set(as(counselor)).expect(200);
  assert.strictEqual(removed.body.schedule, null);
  const again = await api.delete(`/study-schedules/students/${student}`).set(as(counselor));
  assert.strictEqual(again.body.status, 404);
});

test('making an opiskelutodistus is logged; a student cannot', async () => {
  await api.post(`/study-schedules/students/${student}/certificate`).set(as(counselor)).expect(200);
  const entry = await prisma.activityLog.findFirst({ where: { subjectUserId: student, action: 'STUDY_CERTIFICATE_PRINT' } });
  assert.strictEqual(entry?.userId, counselor);
  const byStudent = await api.post(`/study-schedules/students/${student}/certificate`).set(as(student, 'STUDENT'));
  assert.strictEqual(byStudent.body.status, 403);
});
