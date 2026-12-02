// The teacher's returned projects to review and the teachers notified of a return (issue #60).
import { after, before, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { teachersOfStudentProject } from '../src/utils/teacher-scope.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

// Teachers: of a group, of a project, following a tag, and of nothing.
let groupTeacher: number, projectTeacher: number, tagTeacher: number, otherTeacher: number;
let inGroup: number, notInGroup: number;
let groupProject: number, taughtProject: number, taggedProject: number;
let group: number, tag: number, theme: number;

const review = (teacher: number, headers = authAs(teacher, 'TEACHER')) =>
  api.get(`/review/teachers/${teacher}/projects`).set(headers).expect(200);
const listed = async (teacher: number) =>
  (await review(teacher)).body.projects.map((p: { student: { id: number }; project: { id: number } }) => [p.student.id, p.project.id]);

before(async () => {
  [groupTeacher, projectTeacher, tagTeacher, otherTeacher, inGroup, notInGroup] = await Promise.all([
    createTestUser('TEACHER'), createTestUser('TEACHER'), createTestUser('TEACHER'), createTestUser('TEACHER'),
    createTestUser('STUDENT'), createTestUser('STUDENT'),
  ]);
  const project = (name: string) => prisma.qualificationProject.create({ data: { name, duration: 5, isActive: true } }).then(p => p.id);
  [groupProject, taughtProject, taggedProject] = await Promise.all([project('Ryhmän projekti'), project('Opetettu projekti'), project('Tagattu projekti')]);

  group = (await prisma.studentGroup.create({ data: { groupName: `Testiryhmä ${randomUUID()}`, teachers: { connect: { userId: groupTeacher } } } })).id;
  await prisma.student.update({ where: { userId: inGroup }, data: { studentGroupId: group } });
  await prisma.teacher.update({ where: { userId: projectTeacher }, data: { teachingQualificationProject: { connect: { id: taughtProject } } } });
  tag = (await prisma.qualificationProjectTag.create({ data: { name: 'Testitagi', teachers: { connect: { userId: tagTeacher } } } })).id;
  await prisma.qualificationProjectsTagsRelation.create({ data: { qualificationProjectId: taggedProject, qualificationProjectTagId: tag } });
  theme = (await prisma.qualificationUnitPart.create({ data: { name: 'Testiteema' } })).id;
  await prisma.qualificationProjectsPartsRelation.create({ data: { qualificationProjectId: groupProject, qualificationUnitPartId: theme } });

  await prisma.assignedProjectsForStudent.createMany({
    data: [
      { studentId: inGroup, projectId: groupProject, projectStatus: 'RETURNED', returnedAt: new Date('2026-12-02T10:00:00Z') },
      { studentId: notInGroup, projectId: taughtProject, projectStatus: 'RETURNED', returnedAt: new Date('2026-12-01T10:00:00Z') },
      { studentId: notInGroup, projectId: taggedProject, projectStatus: 'RETURNED', returnedAt: new Date('2026-12-03T10:00:00Z') },
      { studentId: inGroup, projectId: taughtProject, projectStatus: 'WORKING' },
      { studentId: notInGroup, projectId: groupProject, projectStatus: 'ACCEPTED' },
    ],
  });
  await prisma.worktimeEntries.createMany({
    data: [
      { studentId: inGroup, projectId: groupProject, startDate: new Date('2026-12-01T08:00:00Z'), endDate: new Date('2026-12-01T10:00:00Z'), description: 'a' },
      { studentId: inGroup, projectId: groupProject, startDate: new Date('2026-12-02T08:00:00Z'), endDate: new Date('2026-12-02T08:45:00Z'), description: 'b' },
      { studentId: inGroup, projectId: null, startDate: new Date('2026-12-02T09:00:00Z'), endDate: new Date('2026-12-02T10:00:00Z'), description: 'yleinen' },
    ],
  });
});

after(async () => {
  const projects = [groupProject, taughtProject, taggedProject];
  await prisma.worktimeEntries.deleteMany({ where: { studentId: { in: [inGroup, notInGroup] } } });
  await prisma.assignedProjectsForStudent.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationUnitPartId: theme } });
  await prisma.qualificationUnitPart.delete({ where: { id: theme } });
  await prisma.qualificationProjectsTagsRelation.deleteMany({ where: { qualificationProjectTagId: tag } });
  await prisma.qualificationProjectTag.update({ where: { id: tag }, data: { teachers: { set: [] } } });
  await prisma.qualificationProjectTag.delete({ where: { id: tag } });
  await prisma.teacher.update({ where: { userId: projectTeacher }, data: { teachingQualificationProject: { set: [] } } });
  await prisma.student.update({ where: { userId: inGroup }, data: { studentGroupId: null } });
  await prisma.studentGroup.update({ where: { id: group }, data: { teachers: { set: [] } } });
  await prisma.studentGroup.delete({ where: { id: group } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: projects } } });
  await deleteTestUsers([groupTeacher, projectTeacher, tagTeacher, otherTeacher, inGroup, notInGroup]);
  await prisma.$disconnect();
});

test('a teacher sees the returns of the students of their groups', async () => {
  const response = await review(groupTeacher);
  assert.deepStrictEqual(await listed(groupTeacher), [[inGroup, groupProject]]);
  const [returned] = response.body.projects;
  assert.deepStrictEqual(returned.student, { id: inGroup, firstName: 'Testi', lastName: 'STUDENT', groupName: returned.student.groupName });
  assert.match(returned.student.groupName, /^Testiryhmä/);
  assert.deepStrictEqual(returned.project, { id: groupProject, name: 'Ryhmän projekti' });
  assert.deepStrictEqual(returned.themes, [{ id: theme, name: 'Testiteema' }]);
  assert.strictEqual(returned.returnedAt, '2026-12-02T10:00:00.000Z');
  // The project's worktime only, not general study time.
  assert.strictEqual(returned.worktimeMinutes, 165);
});

test('a teacher sees the returns of the projects they teach and of the tags they follow', async () => {
  assert.deepStrictEqual(await listed(projectTeacher), [[notInGroup, taughtProject]]);
  assert.deepStrictEqual(await listed(tagTeacher), [[notInGroup, taggedProject]]);
  assert.deepStrictEqual(await listed(otherTeacher), []);
});

test('the oldest return is first', async () => {
  await prisma.teacher.update({
    where: { userId: otherTeacher },
    data: { teachingQualificationProject: { connect: [{ id: groupProject }, { id: taughtProject }, { id: taggedProject }] } },
  });
  try {
    assert.deepStrictEqual((await listed(otherTeacher)).map(([, projectId]: number[]) => projectId), [taughtProject, groupProject, taggedProject]);
  } finally {
    await prisma.teacher.update({ where: { userId: otherTeacher }, data: { teachingQualificationProject: { set: [] } } });
  }
});

test('only the teacher themself sees their list', async () => {
  assert.strictEqual((await review(groupTeacher, authAs(inGroup, 'STUDENT'))).body.status, 403);
  assert.strictEqual((await review(groupTeacher, authAs(otherTeacher, 'TEACHER'))).body.status, 403);
});

test('a return is notified to the teachers of the group, the project and its tags', async () => {
  assert.deepStrictEqual(await teachersOfStudentProject(inGroup, groupProject), [groupTeacher]);
  assert.deepStrictEqual(await teachersOfStudentProject(notInGroup, taughtProject), [projectTeacher]);
  assert.deepStrictEqual(await teachersOfStudentProject(notInGroup, taggedProject), [tagTeacher]);
  assert.deepStrictEqual((await teachersOfStudentProject(inGroup, taughtProject)).sort(), [groupTeacher, projectTeacher].sort());
});
