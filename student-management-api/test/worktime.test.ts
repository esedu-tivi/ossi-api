// General study time, worktime checks, filtering and the reminder of open projects
// without worktime (issue #66).
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { weekdaysBetween } from '../src/utils/worktime.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let student: number, other: number, teacher: number, project: number, project2: number;

const asStudent = () => authAs(student, 'STUDENT');
const create = (body: object, headers = asStudent()) =>
  api.post('/students/createWorktimeEntry').set(headers).send({ studentId: student, ...body }).expect(200);
const entry = (start: string, end: string, description = 'Työtä') => ({ startDate: start, endDate: end, description });
const entries = (query = '', headers = asStudent(), id = student) =>
  api.get(`/worktime/students/${id}/entries${query}`).set(headers).expect(200);
const reminders = () => api.get(`/worktime/students/${student}/reminders`).set(asStudent()).expect(200);
const setStatus = (projectId: number, projectStatus: string) => prisma.assignedProjectsForStudent.update({
  where: { studentId_projectId: { studentId: student, projectId } }, data: { projectStatus: projectStatus as never },
});

describe('weekdaysBetween', () => {
  const days = (last: string, now: string) => weekdaysBetween(new Date(last), new Date(now));

  test('counts the weekdays between the days, not the days themselves', () => {
    assert.strictEqual(days('2026-11-30T10:00:00Z', '2026-11-30T15:00:00Z'), 0); // Mon → Mon
    assert.strictEqual(days('2026-11-30T10:00:00Z', '2026-12-02T10:00:00Z'), 1); // Mon → Wed: Tue
    assert.strictEqual(days('2026-11-30T10:00:00Z', '2026-12-03T10:00:00Z'), 2); // Mon → Thu: Tue, Wed
  });

  test('skips the weekend', () => {
    assert.strictEqual(days('2026-12-04T10:00:00Z', '2026-12-07T10:00:00Z'), 0); // Fri → Mon
    assert.strictEqual(days('2026-12-03T10:00:00Z', '2026-12-08T10:00:00Z'), 2); // Thu → Tue: Fri, Mon
  });

  test('uses the day in Finland', () => {
    // 23.30 UTC on Monday is already Tuesday in Finland.
    assert.strictEqual(days('2026-11-30T23:30:00Z', '2026-12-03T10:00:00Z'), 1); // Tue → Thu: Wed
  });
});

before(async () => {
  [student, other, teacher] = await Promise.all([createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER')]);
  project = (await prisma.qualificationProject.create({ data: { name: 'Työaikatesti', duration: 5, isActive: true } })).id;
  project2 = (await prisma.qualificationProject.create({ data: { name: 'Toinen työaikatesti', duration: 5, isActive: true } })).id;
});

beforeEach(async () => {
  await prisma.worktimeEntries.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: { in: [project, project2] } } });
  await prisma.assignedProjectsForStudent.createMany({
    data: [{ studentId: student, projectId: project }, { studentId: student, projectId: project2 }],
  });
  await prisma.student.update({ where: { userId: student }, data: { worktimeReminderDays: 2 } });
});

after(async () => {
  await prisma.worktimeEntries.deleteMany({ where: { studentId: { in: [student, other] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: { in: [project, project2] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [project, project2] } } });
  await deleteTestUsers([student, other, teacher]);
  await prisma.$disconnect();
});

test('general study time is saved without a project', async () => {
  const response = await create({ entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:30:00Z', 'Matematiikkaa') });
  assert.strictEqual(response.body.success, true);
  assert.strictEqual(response.body.entry.projectId, null);

  const list = await entries();
  assert.strictEqual(list.body.entries[0].project, null);
  assert.strictEqual(list.body.entries[0].durationMinutes, 90);
});

test('an entry needs a later end time and a description', async () => {
  for (const wrong of [
    entry('2026-12-01T10:00:00Z', '2026-12-01T09:00:00Z'),
    entry('2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z'),
    entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z', '  '),
    entry('ei päivä', '2026-12-01T09:00:00Z'),
  ]) {
    const response = await create({ projectId: project, entry: wrong });
    assert.strictEqual(response.body.status, 400, JSON.stringify(wrong));
  }
  assert.strictEqual(await prisma.worktimeEntries.count({ where: { studentId: student } }), 0);
});

test('entries of a student cannot overlap, general study time included', async () => {
  await create({ entry: entry('2026-12-01T08:00:00Z', '2026-12-01T10:00:00Z') });
  const overlapping = await create({ projectId: project, entry: entry('2026-12-01T09:30:00Z', '2026-12-01T11:00:00Z') });
  assert.strictEqual(overlapping.body.status, 400);
  assert.match(overlapping.body.message, /päällekkäin/);

  // Back to back is fine.
  const next = await create({ projectId: project, entry: entry('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z') });
  assert.strictEqual(next.body.success, true);
});

test('worktime is logged only to an open project of the student', async () => {
  const notChosen = await create({ projectId: project, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') }, authAs(other, 'STUDENT'));
  assert.strictEqual(notChosen.body.status, 403);

  const othersProject = await api.post('/students/createWorktimeEntry').set(authAs(other, 'STUDENT'))
    .send({ studentId: other, projectId: project, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') }).expect(200);
  assert.strictEqual(othersProject.body.status, 400);

  for (const status of ['RETURNED', 'ACCEPTED']) {
    await setStatus(project, status);
    const response = await create({ projectId: project, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') });
    assert.strictEqual(response.body.status, 400, status);
  }
  await setStatus(project, 'REJECTED');
  const corrections = await create({ projectId: project, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') });
  assert.strictEqual(corrections.body.success, true);
});

test('entries can be filtered by period, project and general study time', async () => {
  await create({ projectId: project, entry: entry('2026-11-30T08:00:00Z', '2026-11-30T09:00:00Z') });
  await create({ projectId: project2, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T10:00:00Z') });
  await create({ entry: entry('2026-12-02T08:00:00Z', '2026-12-02T08:30:00Z') });

  const all = await entries();
  assert.deepStrictEqual(all.body.entries.map((e: { durationMinutes: number }) => e.durationMinutes), [30, 120, 60]);
  assert.strictEqual(all.body.totalMinutes, 210);
  assert.deepStrictEqual(all.body.entries[1].project, { id: project2, name: 'Toinen työaikatesti' });

  const period = await entries('?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z');
  assert.strictEqual(period.body.totalMinutes, 120);

  const ofProject = await entries(`?projectId=${project}`);
  assert.strictEqual(ofProject.body.totalMinutes, 60);

  const general = await entries('?general=true');
  assert.strictEqual(general.body.totalMinutes, 30);
});

test('a student sees only their own entries, a teacher anyone\'s', async () => {
  await create({ entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') });
  const others = await entries('', authAs(other, 'STUDENT'));
  assert.strictEqual(others.body.status, 403);

  const teachers = await entries('', authAs(teacher, 'TEACHER'));
  assert.strictEqual(teachers.body.totalMinutes, 60);
});

test('general study time does not count for returning a project', async () => {
  await prisma.assignedProjectsForStudent.update({
    where: { studentId_projectId: { studentId: student, projectId: project } }, data: { projectReport: '<p>Raportti</p>' },
  });
  await create({ entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') });
  const response = await api.put('/students/updateStudentProject').set(asStudent())
    .send({ studentId: student, projectId: project, update: { projectStatus: 'RETURNED' } }).expect(200);
  assert.strictEqual(response.body.status, 400);
  assert.match(response.body.message, /työaikaa/);
});

test('open projects without worktime for the student\'s weekdays are reminded of', async () => {
  const longAgo = new Date(Date.now() - 14 * 86_400_000);
  await prisma.assignedProjectsForStudent.updateMany({ where: { studentId: student }, data: { startDate: longAgo } });
  // project2 has worktime today, project has none since it was started.
  const now = Date.now();
  await create({ projectId: project2, entry: entry(new Date(now - 3_600_000).toISOString(), new Date(now - 60_000).toISOString()) });

  const response = await reminders();
  assert.strictEqual(response.body.reminderDays, 2);
  assert.deepStrictEqual(response.body.projects.map((p: { projectId: number }) => p.projectId), [project]);
  assert.ok(response.body.projects[0].weekdaysWithoutWorktime >= 8);
  assert.strictEqual(response.body.projects[0].lastEntryAt, null);

  // A returned project is not open.
  await setStatus(project, 'RETURNED');
  assert.deepStrictEqual((await reminders()).body.projects, []);

  // 0 turns the reminder off.
  await setStatus(project, 'REJECTED');
  await prisma.student.update({ where: { userId: student }, data: { worktimeReminderDays: 0 } });
  assert.deepStrictEqual((await reminders()).body.projects, []);
});

test('only a teacher sets the reminder limit of a student', async () => {
  const put = (headers: object, days: unknown) =>
    api.put(`/worktime/students/${student}/reminder-days`).set(headers).send({ days }).expect(200);

  assert.strictEqual((await put(asStudent(), 0)).body.status, 403);
  assert.strictEqual((await put(authAs(teacher, 'TEACHER'), -1)).body.status, 400);
  assert.strictEqual((await put(authAs(teacher, 'TEACHER'), 1.5)).body.status, 400);

  const set = await put(authAs(teacher, 'TEACHER'), 5);
  assert.strictEqual(set.body.reminderDays, 5);
  const off = await put(authAs(teacher, 'TEACHER'), null);
  assert.strictEqual(off.body.reminderDays, null);
});

const update = (id: number, change: object, headers = asStudent()) =>
  api.put('/students/updateWorktimeEntry').set(headers).send({ id, entry: change }).expect(200);
const remove = (id: number, headers = asStudent()) =>
  api.delete('/students/deleteWorktimeEntry').set(headers).send({ id }).expect(200);

test('an entry can be changed with the same checks as a new one', async () => {
  const first = (await create({ projectId: project, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') })).body.entry;
  await create({ entry: entry('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z') });

  // Changing within its own time does not overlap itself.
  const changed = await update(first.id, entry('2026-12-01T08:15:00Z', '2026-12-01T09:30:00Z', 'Korjattu'));
  assert.strictEqual(changed.body.success, true);
  const saved = await prisma.worktimeEntries.findUniqueOrThrow({ where: { id: first.id } });
  assert.deepStrictEqual([saved.startDate.toISOString(), saved.description, saved.projectId], ['2026-12-01T08:15:00.000Z', 'Korjattu', project]);

  for (const wrong of [
    entry('2026-12-01T09:00:00Z', '2026-12-01T08:00:00Z'),
    entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z', ''),
    entry('2026-12-01T08:00:00Z', '2026-12-01T10:30:00Z'), // overlaps the general entry
  ]) {
    assert.strictEqual((await update(first.id, wrong)).body.status, 400, JSON.stringify(wrong));
  }
  assert.strictEqual((await update(first.id, entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z'), authAs(other, 'STUDENT'))).body.status, 403);
  assert.strictEqual((await update(999999, entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z'))).body.status, 404);
});

test('entries of a returned or accepted project cannot be changed or deleted', async () => {
  const projectEntry = (await create({ projectId: project, entry: entry('2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z') })).body.entry;
  const generalEntry = (await create({ entry: entry('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z') })).body.entry;

  for (const status of ['RETURNED', 'ACCEPTED']) {
    await setStatus(project, status);
    assert.strictEqual((await update(projectEntry.id, entry('2026-12-01T08:00:00Z', '2026-12-01T08:30:00Z'))).body.status, 400, status);
    assert.strictEqual((await remove(projectEntry.id)).body.status, 400, status);
  }
  assert.ok(await prisma.worktimeEntries.findUnique({ where: { id: projectEntry.id } }));

  // General study time is not part of a project and can be changed.
  assert.strictEqual((await update(generalEntry.id, entry('2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z'))).body.success, true);
  assert.strictEqual((await remove(generalEntry.id)).body.success, true);

  // Returned for corrections: the entries can be changed again.
  await setStatus(project, 'REJECTED');
  assert.strictEqual((await remove(projectEntry.id)).body.success, true);
});
