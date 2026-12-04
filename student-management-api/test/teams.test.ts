// Group work (issue #84): forming and joining teams, the team starting at its minimum size,
// and the plan, report, return and review shared by the whole team.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);

let a: number, b: number, c: number, d: number, teacher: number, counselor: number, project: number, competence: number;
const students = () => [a, b, c, d];
const base = (studentId: number, path = '') => api.post(`/qualification/projects/${project}/teams${path}`).set(authAs(studentId, 'STUDENT'));
const form = (studentId: number) => base(studentId).send({}).expect(200);
const join = (studentId: number, teamId: number) => base(studentId, `/${teamId}/join`).send({}).expect(200);
const assigned = (studentId: number) => prisma.assignedProjectsForStudent.findUnique({ where: { studentId_projectId: { studentId, projectId: project } } });

before(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  [a, b, c, d, teacher, counselor] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('STUDENT'),
    createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'),
  ]);
  competence = (await prisma.qualificationCompetenceRequirement.findFirstOrThrow({ orderBy: { id: 'asc' } })).id;
  project = (await prisma.qualificationProject.create({
    data: { name: 'Ryhmätyö', duration: 5, isActive: true, type: 'GROUP', groupMin: 2, groupMax: 3, competenceRequirements: { create: [{ qualificationCompetenceRequirementId: competence }] } },
  })).id;
});

beforeEach(async () => {
  await prisma.projectTeam.deleteMany({ where: { projectId: project } });
  await prisma.worktimeEntries.deleteMany({ where: { projectId: project } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: { in: students() } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
});

after(async () => {
  await prisma.projectTeam.deleteMany({ where: { projectId: project } });
  await prisma.worktimeEntries.deleteMany({ where: { projectId: project } });
  await prisma.studentCompetence.deleteMany({ where: { studentId: { in: students() } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: project } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await deleteTestUsers([...students(), teacher, counselor]);
  await prisma.$disconnect();
});

test('a group work is started as a team, which starts at its minimum size and takes members up to its maximum', async () => {
  const direct = await api.post('/students/assignProjectToStudent').set(authAs(a, 'STUDENT')).send({ studentId: a, projectId: project }).expect(200);
  assert.strictEqual(direct.body.status, 400);

  const formed = (await form(a)).body.team;
  assert.strictEqual(formed.status, 'WAITING');
  assert.strictEqual(await assigned(a), null, 'no project before the team starts');
  assert.strictEqual((await form(a)).body.status, 400, 'one team per project');

  const listed = (await api.get(`/qualification/projects/${project}/teams`).set(authAs(b, 'STUDENT')).expect(200)).body;
  assert.deepStrictEqual([listed.groupMin, listed.groupMax, listed.teams.length, listed.myTeamId], [2, 3, 1, null]);

  const joined = (await join(b, formed.id)).body;
  assert.deepStrictEqual([joined.started, joined.team.status, joined.team.members.length], [true, 'STARTED', 2]);
  assert.strictEqual((await assigned(a))?.projectStatus, 'WORKING');
  assert.strictEqual((await assigned(b))?.projectStatus, 'WORKING');

  await prisma.assignedProjectsForStudent.updateMany({ where: { projectId: project }, data: { projectPlan: '<p>Suunnitelma</p>' } });
  await join(c, formed.id);
  assert.strictEqual((await assigned(c))?.projectPlan, '<p>Suunnitelma</p>', 'a late member gets the team\'s plan');
  assert.strictEqual((await join(d, formed.id)).body.status, 400, 'full');
});

test('a waiting team can be left; a started one is quit by cancelling the project, removing the student from the team', async () => {
  const team = (await form(a)).body.team;
  const left = await base(a, `/${team.id}/leave`).send({}).expect(200);
  assert.strictEqual(left.body.success, true);
  assert.strictEqual(await prisma.projectTeam.count({ where: { id: team.id } }), 0, 'an empty team is removed');

  const started = (await form(a)).body.team;
  await join(b, started.id);
  assert.strictEqual((await base(b, `/${started.id}/leave`).send({}).expect(200)).body.status, 400, 'leaving is for a waiting team');
  const quit = await api.delete('/students/unassignProjectFromStudent').set(authAs(b, 'STUDENT')).send({ studentId: b, projectId: project }).expect(200);
  assert.strictEqual(quit.body.success, true, quit.body.message);
  assert.strictEqual(await assigned(b), null);
  assert.deepStrictEqual((await prisma.projectTeamMember.findMany({ where: { teamId: started.id } })).map(m => m.studentId), [a], 'a goes on');

  // The last one quitting removes the team.
  await api.delete('/students/unassignProjectFromStudent').set(authAs(a, 'STUDENT')).send({ studentId: a, projectId: project }).expect(200);
  assert.strictEqual(await prisma.projectTeam.count({ where: { id: started.id } }), 0);
});

test('the plan, report, return and review are the whole team\'s', async () => {
  const team = (await form(a)).body.team;
  await join(b, team.id);
  const save = (studentId: number, update: object) => api.put('/students/updateStudentProject').set(authAs(studentId, 'STUDENT'))
    .send({ studentId, projectId: project, update }).expect(200);

  await save(a, { projectPlan: '<p>Yhteinen suunnitelma</p>', projectReport: '<p>Yhteinen raportti</p>' });
  assert.strictEqual((await assigned(b))?.projectReport, '<p>Yhteinen raportti</p>');

  // b returns; the worktime is a's.
  await prisma.worktimeEntries.create({ data: { studentId: a, projectId: project, startDate: '2026-12-01T08:00:00Z', endDate: '2026-12-01T10:00:00Z', description: 'Työ' } });
  const returned = await save(b, { projectStatus: 'RETURNED' });
  assert.strictEqual(returned.body.success, true, returned.body.message);
  assert.deepStrictEqual([(await assigned(a))?.projectStatus, (await assigned(b))?.projectStatus], ['RETURNED', 'RETURNED']);

  const accepted = await api.patch(`/qualification/projects/${project}/change_status`).set(authAs(teacher, 'TEACHER'))
    .send({ status: 'ACCEPTED', studentId: a }).expect(200);
  assert.strictEqual(accepted.body.success, true);
  assert.deepStrictEqual([(await assigned(a))?.projectStatus, (await assigned(b))?.projectStatus], ['ACCEPTED', 'ACCEPTED']);
  const acknowledged = await prisma.studentCompetence.findMany({ where: { competenceRequirementId: competence, studentId: { in: [a, b] } } });
  assert.strictEqual(acknowledged.length, 2, 'osaamiset for every member');
});

test('a teacher forms a team that starts at once and moves a student; a counselor cannot', async () => {
  const byCounselor = await api.post(`/qualification/projects/${project}/teams`).set(authAs(counselor, 'TEACHER')).send({ studentIds: [c, d] }).expect(200);
  assert.strictEqual(byCounselor.body.status, 403);

  const formed = (await api.post(`/qualification/projects/${project}/teams`).set(authAs(teacher, 'TEACHER')).send({ studentIds: [c, d] }).expect(200)).body.team;
  assert.strictEqual(formed.status, 'STARTED');
  assert.strictEqual((await assigned(c))?.projectStatus, 'WORKING');

  const waiting = (await form(a)).body.team;
  const moved = await api.post(`/qualification/projects/${project}/teams/${waiting.id}/members`).set(authAs(teacher, 'TEACHER')).send({ studentId: d }).expect(200);
  assert.deepStrictEqual([moved.body.team.status, moved.body.team.members.map((m: { studentId: number }) => m.studentId)], ['STARTED', [a, d]]);
  assert.strictEqual((await assigned(a))?.projectStatus, 'WORKING', 'the moved student completed the waiting team');
  const remaining = await prisma.projectTeamMember.findMany({ where: { teamId: formed.id } });
  assert.deepStrictEqual(remaining.map(m => m.studentId), [c]);
});

test('the teachers\' overview lists every group work\'s teams, the waiting ones first', async () => {
  const started = (await form(a)).body.team;
  await join(b, started.id);
  const waiting = (await form(c)).body.team;
  const overview = (await api.get('/project-teams').set(authAs(teacher, 'TEACHER')).expect(200)).body;
  const mine = overview.teams.filter((t: { project: { id: number } }) => t.project.id === project);
  assert.deepStrictEqual(mine.map((t: { id: number, status: string }) => [t.id, t.status]), [[waiting.id, 'WAITING'], [started.id, 'STARTED']]);
  assert.deepStrictEqual([mine[0].project.name, mine[0].project.groupMin, mine[0].members.length], ['Ryhmätyö', 2, 1]);
  assert.strictEqual((await api.get('/project-teams').set(authAs(a, 'STUDENT')).expect(200)).body.status, 403);
});
