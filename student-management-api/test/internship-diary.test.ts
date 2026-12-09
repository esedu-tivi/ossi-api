// The internship diary (työpäiväkirja): a workday is a worktime entry of the internship,
// and the job supervisor sees their students' internships, comments on the workdays and
// approves or rejects them.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import prisma from 'prisma-orm';
import { startJobSupervisorSession } from 'prisma-orm/job-supervisor-session';
import app from '../src/app.js';
import { diaryCommentNotification } from '../src/utils/internship-diary.js';
import { internshipReminders } from '../src/utils/worktime.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);
const DAY = 24 * 60 * 60 * 1000;
const day = (offset: number, time = '08:00') => {
  const date = new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  return new Date(`${date}T${time}:00+02:00`).toISOString();
};

let student: number, otherStudent: number, teacher: number, supervisor: number, otherSupervisor: number;
let internship: number, otherInternship: number, endedInternship: number;
let supervisorHeaders: Record<string, string>, otherSupervisorHeaders: Record<string, string>;

const asStudent = () => authAs(student, 'STUDENT');
const supervisorToken = async (id: number) => {
  const started = await startJobSupervisorSession(id, 'link');
  return { Authorization: jwt.sign({ id, type: 'JOB_SUPERVISOR', sessionId: started!.session.id }, 'test-secret') };
};
const createWorkday = (body: object, headers = asStudent()) =>
  api.post('/students/createWorktimeEntry').set(headers).send({ studentId: student, ...body });
const workday = (offset: number, description = '<p>Asensin työasemia.</p>', start = '08:00', end = '16:00') =>
  ({ internshipId: internship, entry: { startDate: day(offset, start), endDate: day(offset, end), description } });

before(async () => {
  student = await createTestUser('STUDENT');
  otherStudent = await createTestUser('STUDENT');
  teacher = await createTestUser('TEACHER');
  supervisor = await createTestUser('JOB_SUPERVISOR');
  otherSupervisor = await createTestUser('JOB_SUPERVISOR');
  const create = (studentUserId: number, jobSupervisorUserId: number, start: number, end: number) =>
    prisma.internship.create({ data: { studentUserId, jobSupervisorUserId, teacherUserId: teacher, startDate: new Date(day(start, '00:00')), endDate: new Date(day(end, '00:00')) } });
  internship = (await create(student, supervisor, -10, 20)).id;
  otherInternship = (await create(otherStudent, otherSupervisor, -10, 20)).id;
  endedInternship = (await create(student, supervisor, -60, -30)).id;
  supervisorHeaders = await supervisorToken(supervisor);
  otherSupervisorHeaders = await supervisorToken(otherSupervisor);
});

beforeEach(async () => {
  await prisma.worktimeEntries.deleteMany({ where: { studentId: { in: [student, otherStudent] } } });
});

after(async () => {
  await prisma.worktimeEntries.deleteMany({ where: { studentId: { in: [student, otherStudent] } } });
  await prisma.internship.deleteMany({ where: { id: { in: [internship, otherInternship, endedInternship] } } });
  await prisma.jobSupervisorSession.deleteMany({ where: { userId: { in: [supervisor, otherSupervisor] } } });
  await prisma.activityLog.deleteMany({ where: { userId: { in: [supervisor, otherSupervisor] } } });
  await deleteTestUsers([student, otherStudent, teacher, supervisor, otherSupervisor]);
});

describe('student workdays', () => {
  test('a workday of the own internship is saved with its HTML', async () => {
    const response = await createWorkday(workday(-1));
    assert.strictEqual(response.body.success, true, response.body.message);
    assert.strictEqual(response.body.entry.internshipId, internship);
    assert.strictEqual(response.body.entry.description, '<p>Asensin työasemia.</p>');
  });

  test('a workday must be during the internship', async () => {
    const response = await createWorkday(workday(25));
    assert.strictEqual(response.body.status, 400);
    assert.match(response.body.message, /harjoittelujakson aikana/);
  });

  test('another student\'s internship is refused', async () => {
    const response = await createWorkday({ ...workday(-1), internshipId: otherInternship });
    assert.strictEqual(response.body.status, 400);
  });

  test('an empty diary text is refused', async () => {
    const response = await createWorkday(workday(-1, '<p> </p><p>&nbsp;</p>'));
    assert.strictEqual(response.body.status, 400);
    assert.match(response.body.message, /Kirjoita kuvaus/);
  });

  test('the entries can be filtered by internship, and general study time leaves them out', async () => {
    await createWorkday(workday(-2));
    await createWorkday({ entry: { startDate: day(-1, '08:00'), endDate: day(-1, '09:00'), description: 'Yleistä' } });

    const ofInternship = await api.get(`/worktime/students/${student}/entries?internshipId=${internship}`).set(asStudent()).expect(200);
    assert.strictEqual(ofInternship.body.entries.length, 1);
    assert.strictEqual(ofInternship.body.entries[0].internship.id, internship);
    assert.deepStrictEqual(ofInternship.body.entries[0].comments, []);

    const general = await api.get(`/worktime/students/${student}/entries?general=true`).set(asStudent()).expect(200);
    assert.deepStrictEqual(general.body.entries.map((entry: { description: string }) => entry.description), ['Yleistä']);
  });
});

describe('job supervisor', () => {
  test('sees only their own internships that are going on or ended lately, with worktime', async () => {
    await createWorkday(workday(-2));
    await createWorkday(workday(-1, '<p>Toinen päivä</p>', '09:00', '12:30'));

    const response = await api.get('/supervisor-access/internships').set(supervisorHeaders).expect(200);
    assert.strictEqual(response.body.success, true, response.body.message);
    assert.deepStrictEqual(response.body.internships.map((row: { id: number }) => row.id), [internship]);
    const [row] = response.body.internships;
    assert.strictEqual(row.student.id, student);
    assert.strictEqual(row.totalMinutes, 8 * 60 + 210);
    assert.strictEqual(row.workdayCount, 2);
  });

  test('opens an own internship with its workdays, and the view is logged once a minute', async () => {
    await createWorkday(workday(-1));
    await prisma.activityLog.deleteMany({ where: { userId: supervisor } });

    const response = await api.get(`/supervisor-access/internships/${internship}`).set(supervisorHeaders).expect(200);
    assert.strictEqual(response.body.internship.entries.length, 1);
    assert.strictEqual(response.body.internship.entries[0].description, '<p>Asensin työasemia.</p>');
    await api.get(`/supervisor-access/internships/${internship}`).set(supervisorHeaders).expect(200);

    const logged = await prisma.activityLog.findMany({ where: { userId: supervisor, action: 'INTERNSHIP_VIEW' } });
    assert.strictEqual(logged.length, 1);
    assert.strictEqual(logged[0]!.subjectUserId, student);
  });

  test('does not open someone else\'s or an old internship', async () => {
    assert.strictEqual((await api.get(`/supervisor-access/internships/${otherInternship}`).set(supervisorHeaders)).body.status, 404);
    assert.strictEqual((await api.get(`/supervisor-access/internships/${endedInternship}`).set(supervisorHeaders)).body.status, 404);
  });

  test('comments on a workday; the student and the teacher see the comment', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    const created = await api.post(`/supervisor-access/internships/${internship}/entries/${entry.id}/comments`)
      .set(supervisorHeaders).send({ content: '<p>Hyvää työtä!</p>' }).expect(200);
    assert.strictEqual(created.body.success, true, created.body.message);
    assert.strictEqual(created.body.comment.author.id, supervisor);

    for (const headers of [asStudent(), authAs(teacher, 'TEACHER')]) {
      const entries = await api.get(`/worktime/students/${student}/entries?internshipId=${internship}`).set(headers).expect(200);
      assert.strictEqual(entries.body.entries[0].comments[0].content, '<p>Hyvää työtä!</p>');
    }
  });

  test('changes and removes only their own comments', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    const comment = (await api.post(`/supervisor-access/internships/${internship}/entries/${entry.id}/comments`)
      .set(supervisorHeaders).send({ content: '<p>Eka</p>' })).body.comment;

    assert.strictEqual((await api.put(`/supervisor-access/comments/${comment.id}`).set(otherSupervisorHeaders).send({ content: '<p>Muutettu</p>' })).body.status, 404);
    assert.strictEqual((await api.delete(`/supervisor-access/comments/${comment.id}`).set(otherSupervisorHeaders)).body.status, 404);

    const updated = await api.put(`/supervisor-access/comments/${comment.id}`).set(supervisorHeaders).send({ content: '<p>Muutettu</p>' }).expect(200);
    assert.strictEqual(updated.body.comment.content, '<p>Muutettu</p>');
    await api.delete(`/supervisor-access/comments/${comment.id}`).set(supervisorHeaders).expect(200);
    assert.strictEqual(await prisma.internshipDiaryComment.count({ where: { id: comment.id } }), 0);
  });

  test('cannot comment on a workday of another internship or with an empty text', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    assert.strictEqual((await api.post(`/supervisor-access/internships/${internship}/entries/${entry.id}/comments`)
      .set(supervisorHeaders).send({ content: '<p></p>' })).body.status, 400);
    assert.strictEqual((await api.post(`/supervisor-access/internships/${otherInternship}/entries/${entry.id}/comments`)
      .set(otherSupervisorHeaders).send({ content: '<p>Hei</p>' })).body.status, 404);
  });

  test('removing a workday removes its comments', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    await api.post(`/supervisor-access/internships/${internship}/entries/${entry.id}/comments`).set(supervisorHeaders).send({ content: '<p>Hei</p>' });
    await api.delete('/students/deleteWorktimeEntry').set(asStudent()).send({ id: entry.id }).expect(200);
    assert.strictEqual(await prisma.internshipDiaryComment.count({ where: { entryId: entry.id } }), 0);
  });
});

describe('notification of a comment', () => {
  test('tells the student who commented on which workday, without the comment', () => {
    const payload = diaryCommentNotification({
      studentId: 42, internshipId: 5, entryId: 9, entryDate: new Date('2026-12-07T06:00:00Z'),
      commenter: { firstName: 'Maija', lastName: 'Ohjaaja' }, workplaceName: 'Yritys Oy',
    });
    assert.deepStrictEqual(payload.recipients, [42]);
    assert.strictEqual(payload.notification.type, 'DiaryComment');
    assert.strictEqual(payload.notification.internshipId, 5);
    assert.strictEqual(payload.notification.entryId, 9);
    assert.strictEqual(payload.notification.message, 'Työpaikkaohjaaja Maija Ohjaaja kommentoi työpäivääsi 7.12.2026.');
  });

  test('uses the day in Finland', () => {
    const payload = diaryCommentNotification({
      studentId: 42, internshipId: 5, entryId: 9, entryDate: new Date('2026-12-07T23:30:00Z'),
      commenter: { firstName: 'Maija', lastName: 'Ohjaaja' }, workplaceName: null,
    });
    assert.match(payload.notification.message, /8\.12\.2026/);
  });
});

describe('reminder of workdays not written', () => {
  const reminders = () => api.get(`/worktime/students/${student}/reminders`).set(asStudent()).expect(200);

  test('an internship going on without workdays is reminded of; an ended one is not', async () => {
    const response = await reminders();
    assert.deepStrictEqual(response.body.internships.map((row: { internshipId: number }) => row.internshipId), [internship]);
    assert.ok(response.body.internships[0].weekdaysWithoutWorktime >= 2);
    assert.strictEqual(response.body.internships[0].lastEntryAt, null);
  });

  test('a workday written yesterday ends the reminder', async () => {
    await createWorkday(workday(-1));
    assert.deepStrictEqual((await reminders()).body.internships, []);
  });

  test('no reminder when the teacher has turned reminders off', async () => {
    await prisma.student.update({ where: { userId: student }, data: { worktimeReminderDays: 0 } });
    try {
      assert.deepStrictEqual((await reminders()).body.internships, []);
    } finally {
      await prisma.student.update({ where: { userId: student }, data: { worktimeReminderDays: 2 } });
    }
  });

  test('the first day of the internship is a workday to write; one not started or ended is not reminded of', async () => {
    const third = await createTestUser('STUDENT');
    const own = await prisma.internship.create({
      data: { studentUserId: third, startDate: new Date('2026-12-07T00:00:00Z'), endDate: new Date('2026-12-18T00:00:00Z') },
    });
    try {
      const at = (iso: string) => internshipReminders(third, 2, new Date(iso));
      // Monday 7.12. is the first day: on Wednesday Monday and Tuesday are without a workday.
      assert.deepStrictEqual((await at('2026-12-09T10:00:00+02:00')).map(row => [row.internshipId, row.weekdaysWithoutWorktime]), [[own.id, 2]]);
      assert.deepStrictEqual(await at('2026-12-08T10:00:00+02:00'), []); // only Monday so far
      assert.deepStrictEqual(await at('2026-12-04T10:00:00+02:00'), []); // not started
      assert.deepStrictEqual(await at('2026-12-21T10:00:00+02:00'), []); // ended
    } finally {
      await prisma.internship.delete({ where: { id: own.id } });
      await deleteTestUsers([third]);
    }
  });
});

describe('review of workdays', () => {
  const review = (entryId: number, body: object, headers = supervisorHeaders, internshipId = internship) =>
    api.put(`/supervisor-access/internships/${internshipId}/entries/${entryId}/review`).set(headers).send(body);
  const approveAll = (entryIds: unknown, headers = supervisorHeaders, internshipId = internship) =>
    api.post(`/supervisor-access/internships/${internshipId}/approve-all`).set(headers).send({ entryIds });
  const update = (id: number, description: string) => api.put('/students/updateWorktimeEntry').set(asStudent())
    .send({ id, entry: { startDate: day(-1, '08:00'), endDate: day(-1, '15:00'), description } });
  const studentEntries = async () =>
    (await api.get(`/worktime/students/${student}/entries?internshipId=${internship}`).set(asStudent()).expect(200)).body.entries;

  test('an approved workday shows who approved it, and the student can no longer change it', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    const response = await review(entry.id, { status: 'APPROVED' }).expect(200);
    assert.strictEqual(response.body.success, true, response.body.message);
    assert.strictEqual(response.body.entry.reviewStatus, 'APPROVED');
    assert.strictEqual(response.body.entry.reviewedBy.id, supervisor);

    const [seen] = await studentEntries();
    assert.strictEqual(seen.reviewStatus, 'APPROVED');
    assert.strictEqual(seen.reviewedBy.id, supervisor);
    assert.ok(seen.reviewedAt);

    const changed = await update(entry.id, '<p>Muutettu</p>');
    assert.strictEqual(changed.body.status, 400);
    assert.match(changed.body.message, /hyväksymää työpäivää/);
    assert.strictEqual((await api.delete('/students/deleteWorktimeEntry').set(asStudent()).send({ id: entry.id })).body.status, 400);

    // Undone, the workday can be changed again.
    const undone = await review(entry.id, { status: null }).expect(200);
    assert.strictEqual(undone.body.entry.reviewStatus, null);
    assert.strictEqual(undone.body.entry.reviewedBy, null);
    assert.strictEqual((await update(entry.id, '<p>Muutettu</p>')).body.success, true);
  });

  test('a rejection needs a reason, which is a comment; a changed rejected workday waits again', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    assert.strictEqual((await review(entry.id, { status: 'REJECTED' })).body.status, 400);
    assert.strictEqual((await review(entry.id, { status: 'REJECTED', comment: '<p> </p>' })).body.status, 400);

    const rejected = await review(entry.id, { status: 'REJECTED', comment: '<p>Kellonajat eivät täsmää.</p>' }).expect(200);
    assert.strictEqual(rejected.body.entry.reviewStatus, 'REJECTED');
    assert.deepStrictEqual(rejected.body.entry.comments.map((c: { content: string }) => c.content), ['<p>Kellonajat eivät täsmää.</p>']);

    assert.strictEqual((await update(entry.id, '<p>Korjattu</p>')).body.success, true);
    const [seen] = await studentEntries();
    assert.strictEqual(seen.reviewStatus, null);
    assert.strictEqual(seen.reviewedBy, null);
    assert.strictEqual(seen.comments.length, 1);
  });

  test('an unknown decision, someone else\'s internship or a workday of another is refused', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    assert.strictEqual((await review(entry.id, { status: 'OK' })).body.status, 400);
    assert.strictEqual((await review(entry.id, { status: 'APPROVED' }, otherSupervisorHeaders)).body.status, 404);
    assert.strictEqual((await review(entry.id, { status: 'APPROVED' }, otherSupervisorHeaders, otherInternship)).body.status, 404);
    assert.strictEqual((await prisma.worktimeEntries.findUnique({ where: { id: entry.id } }))!.reviewStatus, null);
  });

  test('approving all approves the unreviewed workdays the supervisor saw, nothing else', async () => {
    const first = (await createWorkday(workday(-3))).body.entry;
    const second = (await createWorkday(workday(-2))).body.entry;
    const rejected = (await createWorkday(workday(-1))).body.entry;
    const notSeen = (await createWorkday(workday(0, undefined, '07:00', '08:00'))).body.entry;
    const othersEntry = (await api.post('/students/createWorktimeEntry').set(authAs(otherStudent, 'STUDENT')).send({
      studentId: otherStudent, internshipId: otherInternship,
      entry: { startDate: day(-1, '08:00'), endDate: day(-1, '16:00'), description: '<p>Toisen</p>' },
    })).body.entry;
    await review(rejected.id, { status: 'REJECTED', comment: '<p>Ei näin.</p>' }).expect(200);

    let [row] = (await api.get('/supervisor-access/internships').set(supervisorHeaders).expect(200)).body.internships;
    assert.strictEqual(row.unreviewedCount, 3);

    assert.strictEqual((await approveAll([])).body.status, 400);
    assert.strictEqual((await approveAll('kaikki')).body.status, 400);
    assert.strictEqual((await approveAll([first.id], otherSupervisorHeaders)).body.status, 404);

    const response = await approveAll([first.id, second.id, rejected.id, othersEntry.id]).expect(200);
    assert.strictEqual(response.body.approved, 2);

    const status = async (id: number) => (await prisma.worktimeEntries.findUnique({ where: { id } }))!.reviewStatus;
    assert.strictEqual(await status(first.id), 'APPROVED');
    assert.strictEqual(await status(second.id), 'APPROVED');
    assert.strictEqual(await status(rejected.id), 'REJECTED');
    assert.strictEqual(await status(notSeen.id), null);
    assert.strictEqual(await status(othersEntry.id), null);

    [row] = (await api.get('/supervisor-access/internships').set(supervisorHeaders).expect(200)).body.internships;
    assert.strictEqual(row.unreviewedCount, 1);

    const logged = await prisma.activityLog.findMany({ where: { userId: supervisor, action: 'INTERNSHIP_WORKDAY_REVIEW' }, orderBy: { id: 'desc' }, take: 1 });
    assert.strictEqual((logged[0].details as { approved: number }).approved, 2);
  });

  test('the notification of a rejection tells to read the reason in the diary', () => {
    const { notification } = diaryCommentNotification({
      studentId: 1, internshipId: 2, entryId: 3, entryDate: new Date('2026-12-07T06:00:00Z'),
      commenter: { firstName: 'Maija', lastName: 'Ohjaaja' }, workplaceName: 'Yritys Oy', rejected: true,
    });
    assert.strictEqual(notification.message, 'Työpaikkaohjaaja Maija Ohjaaja hylkäsi työpäiväsi 7.12.2026. Katso syy työpäiväkirjasta.');
  });
});

describe('teacher comments', () => {
  const asTeacher = () => authAs(teacher, 'TEACHER');
  const commentAsTeacher = (entryId: number, content: string, headers = asTeacher(), internshipId = internship) =>
    api.post(`/internship/${internshipId}/entries/${entryId}/comments`).set(headers).send({ content });

  test('a teacher comments on a workday; the student and the supervisor see who wrote it', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    const created = await commentAsTeacher(entry.id, '<p>Hyvä kuvaus.</p>').expect(200);
    assert.strictEqual(created.body.success, true, created.body.message);
    assert.deepStrictEqual(created.body.comment.author, { id: teacher, firstName: 'Testi', lastName: 'TEACHER', role: 'TEACHER' });

    await api.post(`/supervisor-access/internships/${internship}/entries/${entry.id}/comments`).set(supervisorHeaders).send({ content: '<p>Samaa mieltä.</p>' }).expect(200);
    const [seen] = (await api.get(`/worktime/students/${student}/entries?internshipId=${internship}`).set(asStudent()).expect(200)).body.entries;
    assert.deepStrictEqual(seen.comments.map((c: { author: { role: string } }) => c.author.role), ['TEACHER', 'JOB_SUPERVISOR']);

    const supervisorView = await api.get(`/supervisor-access/internships/${internship}`).set(supervisorHeaders).expect(200);
    assert.strictEqual(supervisorView.body.internship.entries[0].comments[0].content, '<p>Hyvä kuvaus.</p>');
  });

  test('a teacher changes and removes only their own comments', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    const own = (await commentAsTeacher(entry.id, '<p>Eka</p>')).body.comment;
    const supervisors = (await api.post(`/supervisor-access/internships/${internship}/entries/${entry.id}/comments`)
      .set(supervisorHeaders).send({ content: '<p>Ohjaajan</p>' })).body.comment;

    assert.strictEqual((await api.put(`/internship/comments/${supervisors.id}`).set(asTeacher()).send({ content: '<p>X</p>' })).body.status, 404);
    assert.strictEqual((await api.delete(`/internship/comments/${supervisors.id}`).set(asTeacher())).body.status, 404);
    // Nor does the supervisor change the teacher's.
    assert.strictEqual((await api.put(`/supervisor-access/comments/${own.id}`).set(supervisorHeaders).send({ content: '<p>X</p>' })).body.status, 404);

    const updated = await api.put(`/internship/comments/${own.id}`).set(asTeacher()).send({ content: '<p>Muutettu</p>' }).expect(200);
    assert.strictEqual(updated.body.comment.content, '<p>Muutettu</p>');
    await api.delete(`/internship/comments/${own.id}`).set(asTeacher()).expect(200);
    assert.strictEqual(await prisma.internshipDiaryComment.count({ where: { id: own.id } }), 0);
  });

  test('only a teacher comments here, on a workday of the internship and with text', async () => {
    const entry = (await createWorkday(workday(-1))).body.entry;
    assert.strictEqual((await commentAsTeacher(entry.id, '<p>Hei</p>', asStudent())).body.status, 403);
    assert.strictEqual((await commentAsTeacher(entry.id, '<p>Hei</p>', supervisorHeaders)).body.status, 403);
    assert.strictEqual((await commentAsTeacher(entry.id, '<p></p>')).body.status, 400);
    assert.strictEqual((await commentAsTeacher(entry.id, '<p>Hei</p>', asTeacher(), otherInternship)).body.status, 404);
    const counselor = await createTestUser('TEACHER', 'COUNSELOR');
    try {
      assert.strictEqual((await commentAsTeacher(entry.id, '<p>Hei</p>', authAs(counselor, 'TEACHER'))).body.status, 403);
    } finally {
      await deleteTestUsers([counselor]);
    }
    assert.strictEqual(await prisma.internshipDiaryComment.count({ where: { entryId: entry.id } }), 0);
  });

  test('the notification of a teacher\'s comment names a teacher', () => {
    const { notification } = diaryCommentNotification({
      studentId: 1, internshipId: 2, entryId: 3, entryDate: new Date('2026-12-07T06:00:00Z'),
      commenter: { firstName: 'Outi', lastName: 'Opettaja' }, workplaceName: 'Yritys Oy', byTeacher: true,
    });
    assert.strictEqual(notification.message, 'Opettaja Outi Opettaja kommentoi työpäivääsi 7.12.2026.');
    assert.strictEqual(notification.supervisorName, 'Outi Opettaja');
  });
});
