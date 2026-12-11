// Näytöt (projects of type DEMO): open once the unit's other projects are accepted, the unit is
// acknowledged or a teacher opens it; get a deadline at the start; teachers list them and move the
// deadline; the vastuuohjaaja is told when the deadline is near.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { createAdvisorAlerts, notifyAdvisorAlerts } from '../src/utils/advisor.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { addSchoolDays, helsinkiDay, schoolHolidays } from '../src/utils/school-days.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let s1: number, s2: number, teacher: number, counselor: number, advisor: number, admin: number;
let unit: number, demo: number, first: number, second: number, finalTest: number;

const access = (studentId: number) => api.get(`/qualification/projects/${demo}/test-access?studentId=${studentId}`).set(authAs(teacher, 'TEACHER')).expect(200);
const start = (studentId: number) => api.post('/students/assignProjectToStudent').set(authAs(studentId, 'STUDENT')).send({ studentId, projectId: demo }).expect(200);
const accept = (studentId: number, projectId: number) => prisma.assignedProjectsForStudent.create({ data: { studentId, projectId, projectStatus: 'ACCEPTED' } });
const setDeadline = (by: number, deadline: string | null, studentId = s1) =>
  api.put(`/demos/students/${studentId}/projects/${demo}/deadline`).set(authAs(by, 'TEACHER')).send({ deadline }).expect(200);

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [s1, s2, teacher, counselor, advisor, admin] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'), createTestUser('TEACHER', 'TEACHER'),
    createTestUser('TEACHER', 'ADMIN'),
  ]);
  // Two parts (themes) of one unit: a project in each, a test in the first, the näyttö in the first.
  const parts = await prisma.qualificationUnitPart.findMany({ where: { qualificationUnitId: { not: null } }, orderBy: { id: 'asc' } });
  const byUnit = new Map<number, typeof parts>();
  for (const p of parts) byUnit.set(p.qualificationUnitId!, [...(byUnit.get(p.qualificationUnitId!) ?? []), p]);
  const [unitId, [partA, partB]] = [...byUnit].find(([, ps]) => ps.length >= 2)!;
  unit = unitId;
  const inPart = (part: number) => ({ parts: { create: [{ qualificationUnitPartId: part, partOrderIndex: 0 }] } });
  first = (await prisma.qualificationProject.create({ data: { name: 'Eka', duration: 3, isActive: true, ...inPart(partA.id) } })).id;
  second = (await prisma.qualificationProject.create({ data: { name: 'Toka', duration: 3, isActive: true, ...inPart(partB.id) } })).id;
  finalTest = (await prisma.qualificationProject.create({ data: { name: 'Testi', duration: 1, isActive: true, type: 'TEST', ...inPart(partA.id) } })).id;
  demo = (await prisma.qualificationProject.create({ data: { name: 'Näyttö', duration: 5, isActive: true, type: 'DEMO', ...inPart(partA.id) } })).id;
});

beforeEach(async () => {
  await prisma.advisorAlert.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.testUnlock.deleteMany({ where: { projectId: demo } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.student.updateMany({ where: { userId: { in: [s1, s2] } }, data: { advisorId: null } });
});

after(async () => {
  await prisma.advisorAlert.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.testUnlock.deleteMany({ where: { projectId: demo } });
  await prisma.studentQualificationUnitCompletion.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [s1, s2] } } });
  await prisma.activityLog.deleteMany({ where: { subjectUserId: { in: [s1, s2] } } });
  await prisma.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationProjectId: { in: [first, second, finalTest, demo] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [first, second, finalTest, demo] } } });
  await deleteTestUsers([s1, s2, teacher, counselor, advisor, admin]);
  await prisma.$disconnect();
});

test('an admin creates a näyttö and makes a project one', async () => {
  const part = (await prisma.qualificationProjectsPartsRelation.findFirstOrThrow({ where: { qualificationProjectId: demo } })).qualificationUnitPartId;
  const created = await api.post('/qualification/projects/').set(authAs(admin, 'TEACHER'))
    .send({ name: 'Uusi näyttö', description: '', materials: '', duration: 10, isActive: true, type: 'DEMO', includedInParts: [part], tags: [], competenceRequirements: [] }).expect(200);
  assert.deepStrictEqual([created.body.success, created.body.project?.type], [true, 'DEMO'], created.body.message);
  const id = created.body.project.id;
  const changed = await api.put(`/qualification/projects/${id}`).set(authAs(admin, 'TEACHER'))
    .send({ name: 'Uusi näyttö', description: '', materials: '', duration: 10, isActive: true, type: 'NORMAL', includedInParts: [part], tags: [], competenceRequirements: [] }).expect(200);
  assert.strictEqual(changed.body.project?.type, 'NORMAL', changed.body.message);
  await prisma.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationProjectId: id } });
  await prisma.qualificationProject.delete({ where: { id } });
});

test('a näyttö is locked until the unit\'s other projects in all its themes are accepted, tests included', async () => {
  const locked = (await access(s1)).body;
  assert.deepStrictEqual([locked.open, locked.missingProjects.map((p: { id: number }) => p.id)], [false, [first, second, finalTest]]);
  const refused = (await start(s1)).body;
  assert.deepStrictEqual([refused.status, refused.message], [403, 'Näyttö ei ole vielä auki: tee ensin tutkinnon osan muut projektit.']);
  // It can still be read.
  const read = await api.get(`/qualification/projects/${demo}`).set(authAs(s1, 'STUDENT')).expect(200);
  assert.strictEqual(read.body.project?.name ?? read.body.name, 'Näyttö');

  await accept(s1, first);
  await accept(s1, finalTest);
  assert.strictEqual((await access(s1)).body.open, false, 'the other theme too');
  await accept(s1, second);
  assert.deepStrictEqual([(await access(s1)).body.open, (await access(s1)).body.reason], [true, 'UNIT_DONE']);
  assert.strictEqual((await start(s1)).body.success, true);
});

test('an acknowledged unit or a teacher\'s unlock opens the näyttö', async () => {
  await prisma.studentQualificationUnitCompletion.create({ data: { studentId: s1, qualificationUnitId: unit, method: 'RECOGNITION' } });
  assert.deepStrictEqual([(await access(s1)).body.open, (await access(s1)).body.reason], [true, 'UNIT_ACKNOWLEDGED']);

  const opened = await api.post(`/qualification/projects/${demo}/unlocks`).set(authAs(teacher, 'TEACHER')).send({ studentId: s2 }).expect(200);
  assert.strictEqual(opened.body.success, true, opened.body.message);
  assert.deepStrictEqual([(await access(s2)).body.open, (await access(s2)).body.reason], [true, 'TEACHER']);
  const normal = await api.post(`/qualification/projects/${first}/unlocks`).set(authAs(teacher, 'TEACHER')).send({ studentId: s2 }).expect(200);
  assert.strictEqual(normal.body.status, 400);
});

test('starting a näyttö sets its deadline its duration in school days ahead', async () => {
  await prisma.testUnlock.create({ data: { projectId: demo, studentId: s1 } });
  await start(s1);
  const row = await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: { studentId_projectId: { studentId: s1, projectId: demo } } });
  assert.strictEqual(row.deadlineDate?.toISOString().slice(0, 10), addSchoolDays(helsinkiDay(), 5, await schoolHolidays()));
  // Other projects get none.
  await api.post('/students/assignProjectToStudent').set(authAs(s1, 'STUDENT')).send({ studentId: s1, projectId: first }).expect(200);
  assert.strictEqual((await prisma.assignedProjectsForStudent.findUniqueOrThrow({ where: { studentId_projectId: { studentId: s1, projectId: first } } })).deadlineDate, null);
});

test('school days skip weekends, public holidays and the school\'s holidays', () => {
  // Fri 18.12.2026, then the joululoma to 6.1. (a public holiday too): Thu 7.1. and Fri 8.1.
  assert.strictEqual(addSchoolDays('2026-12-18', 3, [{ start: '2026-12-21', end: '2027-01-05' }]), '2027-01-08');
  // Starting on a Saturday: Monday is the first.
  assert.strictEqual(addSchoolDays('2026-11-28', 1, []), '2026-11-30');
});

test('teachers list the näytöt; a teacher moves the deadline, a counselor and a student cannot', async () => {
  await prisma.student.update({ where: { userId: s1 }, data: { advisorId: advisor } });
  await prisma.assignedProjectsForStudent.create({ data: { studentId: s1, projectId: demo, projectStatus: 'WORKING', startDate: new Date('2026-12-01T08:00:00Z'), deadlineDate: new Date('2026-12-20T00:00:00Z') } });
  await prisma.assignedProjectsForStudent.create({ data: { studentId: s2, projectId: demo, projectStatus: 'ACCEPTED', reviewedAt: new Date() } });

  const list = (await api.get('/demos').set(authAs(counselor, 'TEACHER')).expect(200)).body;
  const mine = list.demos.filter((d: { studentId: number }) => [s1, s2].includes(d.studentId));
  assert.strictEqual(mine.length, 1, 'accepted ones only with done');
  assert.deepStrictEqual([mine[0].deadline, mine[0].advisor.id, mine[0].projectName, mine[0].units.map((u: { id: number }) => u.id)], ['2026-12-20', advisor, 'Näyttö', [unit]]);
  const done = (await api.get('/demos?done=1').set(authAs(teacher, 'TEACHER')).expect(200)).body;
  assert.strictEqual(done.demos.filter((d: { studentId: number }) => [s1, s2].includes(d.studentId)).length, 2);
  assert.strictEqual((await api.get('/demos').set(authAs(s1, 'STUDENT')).expect(200)).body.status, 403);

  assert.strictEqual((await setDeadline(counselor, '2027-01-15')).body.status, 403);
  assert.strictEqual((await api.put(`/demos/students/${s1}/projects/${demo}/deadline`).set(authAs(s1, 'STUDENT')).send({ deadline: '2027-01-15' })).body.status, 403);
  assert.strictEqual((await setDeadline(teacher, '15.1.2027')).body.status, 400);
  assert.strictEqual((await api.put(`/demos/students/${s1}/projects/${first}/deadline`).set(authAs(teacher, 'TEACHER')).send({ deadline: '2027-01-15' })).body.status, 404);

  const moved = (await setDeadline(teacher, '2027-01-15')).body;
  assert.strictEqual(moved.demo.deadline, '2027-01-15');
  const log = await prisma.activityLog.findFirstOrThrow({ where: { subjectUserId: s1, action: 'DEMO_DEADLINE_CHANGE' } });
  assert.deepStrictEqual([log.userId, log.projectId, log.details], [teacher, demo, { deadline: '2027-01-15', previous: '2026-12-20' }]);
  assert.strictEqual((await setDeadline(teacher, null)).body.demo.deadline, null);
});

test('the vastuuohjaaja is told once a week before the deadline, and again after it is moved', async () => {
  await prisma.student.update({ where: { userId: s1 }, data: { advisorId: advisor } });
  await prisma.assignedProjectsForStudent.create({ data: { studentId: s1, projectId: demo, projectStatus: 'WORKING', deadlineDate: new Date('2026-12-20T00:00:00Z') } });
  const alerts = () => prisma.advisorAlert.findMany({ where: { studentId: s1, kind: 'DEMO_DEADLINE' }, orderBy: { id: 'asc' } });

  await createAdvisorAlerts(new Date('2026-12-12T08:00:00Z'));
  assert.strictEqual((await alerts()).length, 0, '8 days before');
  await createAdvisorAlerts(new Date('2026-12-13T08:00:00Z'));
  await createAdvisorAlerts(new Date('2026-12-14T08:00:00Z'));
  let told = await alerts();
  assert.deepStrictEqual(told.map(a => [a.advisorId, a.projectId, a.days]), [[advisor, demo, 7]]);

  const published: { recipients: number[]; notification: Record<string, unknown> }[] = [];
  await notifyAdvisorAlerts({ publish: payload => { published.push(payload as never); }, sendMail: async () => true, now: new Date('2026-12-14T08:00:00Z') });
  const mine = published.filter(p => p.notification.studentId === s1);
  assert.deepStrictEqual(mine.map(p => [p.recipients, p.notification.alertKind, p.notification.projectId]), [[[advisor], 'DEMO_DEADLINE', demo]]);
  assert.match(String(mine[0].notification.message), /Näyttö/);

  // Moved: told again when the new one is near; not when accepted.
  await setDeadline(teacher, '2026-12-28');
  await createAdvisorAlerts(new Date('2026-12-22T08:00:00Z'));
  told = await alerts();
  assert.deepStrictEqual(told.map(a => a.days), [7, 6]);
  await prisma.assignedProjectsForStudent.update({ where: { studentId_projectId: { studentId: s1, projectId: demo } }, data: { projectStatus: 'ACCEPTED', deadlineDate: new Date('2027-01-02T00:00:00Z') } });
  await createAdvisorAlerts(new Date('2026-12-30T08:00:00Z'));
  assert.strictEqual((await alerts()).length, 2);
});
