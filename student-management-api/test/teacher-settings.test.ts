// The teacher's follow settings: the list of groups, and changing only one's own
// settings (issue #69).
import { after, before, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let teacher: number, other: number, student: number, project: number, tag: number;
let groupName: string;

before(async () => {
  [teacher, other, student] = await Promise.all([createTestUser('TEACHER'), createTestUser('TEACHER'), createTestUser('STUDENT')]);
  groupName = `Asetusryhmä ${randomUUID()}`;
  const group = await prisma.studentGroup.create({ data: { groupName } });
  await prisma.student.update({ where: { userId: student }, data: { studentGroupId: group.id } });
  project = (await prisma.qualificationProject.create({ data: { name: 'Asetusprojekti', duration: 5, isActive: true } })).id;
  tag = (await prisma.qualificationProjectTag.create({ data: { name: 'Asetustagi' } })).id;
});

after(async () => {
  for (const id of [teacher, other]) {
    await prisma.teacher.update({
      where: { userId: id },
      data: { studentGroups: { set: [] }, teachingQualificationProject: { set: [] }, projectTagFilter: { set: [] } },
    });
  }
  await prisma.student.update({ where: { userId: student }, data: { studentGroupId: null } });
  await prisma.studentGroup.delete({ where: { groupName } });
  await prisma.qualificationProject.delete({ where: { id: project } });
  await prisma.qualificationProjectTag.delete({ where: { id: tag } });
  await deleteTestUsers([teacher, other, student]);
  await prisma.$disconnect();
});

const groupsOf = async (id: number) =>
  (await prisma.teacher.findUniqueOrThrow({ where: { userId: id }, select: { studentGroups: { select: { groupName: true } } } }))
    .studentGroups.map(group => group.groupName);

test('all groups are listed with their number of students', async () => {
  const response = await api.get('/groups').set(authAs(teacher, 'TEACHER')).expect(200);
  const group = response.body.studentGroups.find((g: { groupId: string }) => g.groupId === groupName);
  assert.deepStrictEqual({ ...group, id: undefined }, { id: undefined, groupId: groupName, studentCount: 1 });
});

test('a teacher changes their own followed groups, projects and tags', async () => {
  const groups = await api.patch(`/teachers/${teacher}/updateStudentGroupAssigns`).set(authAs(teacher, 'TEACHER'))
    .send({ assignGroupIds: [groupName], unassignGroupIds: [] }).expect(200);
  assert.strictEqual(groups.body.success, true);
  assert.deepStrictEqual(await groupsOf(teacher), [groupName]);

  const projects = await api.patch(`/teachers/${teacher}/updateTeachingProjectAssigns`).set(authAs(teacher, 'TEACHER'))
    .send({ assignProjectIds: [String(project)], unassignProjectIds: [] }).expect(200);
  assert.strictEqual(projects.body.success, true);

  const tags = await api.patch(`/teachers/${teacher}/updateTagAssigns`).set(authAs(teacher, 'TEACHER'))
    .send({ assignedTagIds: [String(tag)], unassignedTagIds: [] }).expect(200);
  assert.strictEqual(tags.body.success, true);

  const saved = await prisma.teacher.findUniqueOrThrow({
    where: { userId: teacher },
    select: { teachingQualificationProject: { select: { id: true } }, projectTagFilter: { select: { id: true } } },
  });
  assert.deepStrictEqual(saved.teachingQualificationProject, [{ id: project }]);
  assert.deepStrictEqual(saved.projectTagFilter, [{ id: tag }]);
});

test('a teacher cannot change another teacher\'s settings', async () => {
  const changes: [string, object][] = [
    ['updateStudentGroupAssigns', { assignGroupIds: [groupName], unassignGroupIds: [] }],
    ['updateTeachingProjectAssigns', { assignProjectIds: [String(project)], unassignProjectIds: [] }],
    ['updateTagAssigns', { assignedTagIds: [String(tag)], unassignedTagIds: [] }],
    ['updateTeachingQualificationUnits', { assignQualificationUnitIds: [], unassignQualificationUnitIds: [] }],
  ];
  for (const [route, body] of changes) {
    const response = await api.patch(`/teachers/${other}/${route}`).set(authAs(teacher, 'TEACHER')).send(body).expect(200);
    assert.strictEqual(response.body.status, 403, route);
  }
  const byStudent = await api.post(`/teachers/${other}/assignStudentGroups`).set(authAs(student, 'STUDENT'))
    .send({ groupIds: [groupName] }).expect(200);
  assert.strictEqual(byStudent.body.status, 403);
  assert.deepStrictEqual(await groupsOf(other), []);

  // Reading another teacher's settings is allowed.
  const read = await api.get(`/teachers/${other}/assignedStudentGroups`).set(authAs(teacher, 'TEACHER')).expect(200);
  assert.strictEqual(read.body.success, true);
});
