// The projects the students are doing, for teachers: who does what, by group or project, with
// a group work's team.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let s1: number, s2: number, s3: number, archived: number, counselor: number;
let groupA: number, groupB: number, normal: number, group: number, team: number;

type Work = { studentId: number; projectId: number; status: string; groupName: string | null; team: { id: number; members: { studentId: number }[] } | null };
const mine = (work: Work[]) => work.filter(w => [s1, s2, s3, archived].includes(w.studentId) && [normal, group].includes(w.projectId));
const list = async (query = '') => (await api.get(`/project-work${query}`).set(authAs(counselor, 'TEACHER')).expect(200)).body;

before(async () => {
  [s1, s2, s3, archived, counselor] = await Promise.all([
    createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('STUDENT'), createTestUser('TEACHER', 'COUNSELOR'),
  ]);
  groupA = (await prisma.studentGroup.create({ data: { groupName: `A-${randomUUID()}` } })).id;
  groupB = (await prisma.studentGroup.create({ data: { groupName: `B-${randomUUID()}` } })).id;
  await prisma.student.updateMany({ where: { userId: { in: [s1, s2, archived] } }, data: { studentGroupId: groupA } });
  await prisma.student.update({ where: { userId: s3 }, data: { studentGroupId: groupB } });
  await prisma.user.update({ where: { id: archived }, data: { archived: true } });
  normal = (await prisma.qualificationProject.create({ data: { name: 'Työn alla -testi', duration: 5, isActive: true } })).id;
  group = (await prisma.qualificationProject.create({ data: { name: 'Ryhmätyötesti', duration: 10, isActive: true, type: 'GROUP' } })).id;
});

beforeEach(async () => {
  await prisma.projectTeam.deleteMany({ where: { projectId: group } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [s1, s2, s3, archived] } } });
  const at = (studentId: number, projectId: number, projectStatus: 'WORKING' | 'REJECTED' | 'RETURNED' | 'ACCEPTED') =>
    ({ studentId, projectId, projectStatus, startDate: new Date('2026-12-01T08:00:00Z') });
  await prisma.assignedProjectsForStudent.createMany({
    data: [
      { ...at(s1, normal, 'WORKING'), deadlineDate: new Date('2026-12-05T00:00:00Z') },
      at(s2, normal, 'ACCEPTED'), at(archived, normal, 'WORKING'),
      at(s1, group, 'WORKING'), at(s3, group, 'RETURNED'),
    ],
  });
  team = (await prisma.projectTeam.create({ data: { projectId: group, status: 'STARTED', startedAt: new Date() } })).id;
  await prisma.projectTeamMember.createMany({ data: [{ teamId: team, projectId: group, studentId: s1 }, { teamId: team, projectId: group, studentId: s3 }] });
});

after(async () => {
  await prisma.projectTeam.deleteMany({ where: { projectId: group } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: { in: [s1, s2, s3, archived] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [normal, group] } } });
  await prisma.student.updateMany({ where: { userId: { in: [s1, s2, s3, archived] } }, data: { studentGroupId: null } });
  await prisma.studentGroup.deleteMany({ where: { id: { in: [groupA, groupB] } } });
  await deleteTestUsers([s1, s2, s3, archived, counselor]);
  await prisma.$disconnect();
});

test('staff see the projects at work, to fix or waiting for review, not accepted ones nor archived students', async () => {
  const body = await list();
  assert.strictEqual(body.success, true);
  const work = mine(body.work);
  assert.deepStrictEqual(work.map(w => [w.studentId, w.projectId, w.status]).sort(), [[s1, group, 'WORKING'], [s1, normal, 'WORKING'], [s3, group, 'RETURNED']].sort());
  const first = body.work.find((w: Work & { deadlineDate: string; duration: number; projectType: string }) => w.studentId === s1 && w.projectId === normal);
  assert.deepStrictEqual([first.deadlineDate, first.duration, first.projectType, first.team], ['2026-12-05T00:00:00.000Z', 5, 'NORMAL', null]);
});

test('a group work tells its team, also members of other groups', async () => {
  const work = mine((await list(`?groupId=${groupA}`)).work);
  assert.deepStrictEqual(work.map(w => [w.studentId, w.projectId]).sort(), [[s1, group], [s1, normal]].sort());
  const inTeam = work.find(w => w.projectId === group)!;
  assert.deepStrictEqual([inTeam.team!.id, inTeam.team!.members.map(m => m.studentId)], [team, [s1, s3]]);
  assert.strictEqual(inTeam.groupName?.startsWith('A-'), true);
});

test('one project only; students cannot see the list', async () => {
  const work = (await list(`?projectId=${group}`)).work as Work[];
  assert.ok(work.every(w => w.projectId === group));
  assert.deepStrictEqual(mine(work).map(w => w.studentId).sort(), [s1, s3].sort());
  assert.strictEqual((await list('?groupId=x')).status, 400);
  assert.strictEqual((await api.get('/project-work').set(authAs(s1, 'STUDENT')).expect(200)).body.status, 403);
});
