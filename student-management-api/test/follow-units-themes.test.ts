// Following units and themes: the returns of their projects and their changes go to the
// teachers who follow them.
import { after, before, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { teachersOfStudentProject } from '../src/utils/teacher-scope.js';
import { curriculumRecipients, projectEditMessage, themeEdit, themeEditMessage, type ThemeSnapshot } from '../src/utils/curriculum-notifications.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let themeTeacher: number, unitTeacher: number, otherTeacher: number, student: number;
let unit: number, theme: number, otherTheme: number, project: number, otherProject: number;

const listed = async (teacher: number) =>
  (await api.get(`/review/teachers/${teacher}/projects`).set(authAs(teacher, 'TEACHER')).expect(200))
    .body.projects.map((p: { project: { id: number } }) => p.project.id);

before(async () => {
  [themeTeacher, unitTeacher, otherTeacher, student] = await Promise.all([
    createTestUser('TEACHER'), createTestUser('TEACHER'), createTestUser('TEACHER'), createTestUser('STUDENT'),
  ]);
  unit = -(9_000_000 + Math.floor(Math.random() * 900_000));
  await prisma.qualificationUnit.create({ data: { id: unit, name: 'Seurattava tutkinnonosa', isLocal: true } });
  theme = (await prisma.qualificationUnitPart.create({ data: { name: 'Seurattava teema', qualificationUnitId: unit } })).id;
  otherTheme = (await prisma.qualificationUnitPart.create({ data: { name: 'Muu teema' } })).id;
  project = (await prisma.qualificationProject.create({ data: { name: 'Teeman projekti', duration: 2, isActive: true } })).id;
  otherProject = (await prisma.qualificationProject.create({ data: { name: 'Muu projekti', duration: 2, isActive: true } })).id;
  await prisma.qualificationProjectsPartsRelation.createMany({
    data: [{ qualificationProjectId: project, qualificationUnitPartId: theme }, { qualificationProjectId: otherProject, qualificationUnitPartId: otherTheme }],
  });
  await prisma.teacher.update({ where: { userId: unitTeacher }, data: { teachingQualificationUnit: { connect: { id: unit } } } });
  await prisma.assignedProjectsForStudent.createMany({
    data: [
      { studentId: student, projectId: project, projectStatus: 'RETURNED', returnedAt: new Date('2026-12-02T10:00:00Z') },
      { studentId: student, projectId: otherProject, projectStatus: 'RETURNED', returnedAt: new Date('2026-12-02T11:00:00Z') },
    ],
  });
});

after(async () => {
  await prisma.assignedProjectsForStudent.deleteMany({ where: { studentId: student } });
  await prisma.teacher.update({ where: { userId: unitTeacher }, data: { teachingQualificationUnit: { set: [] } } });
  await prisma.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationUnitPartId: { in: [theme, otherTheme] } } });
  await deleteTestUsers([themeTeacher, unitTeacher, otherTeacher, student]);
  await prisma.qualificationUnitPart.deleteMany({ where: { id: { in: [theme, otherTheme] } } });
  await prisma.qualificationProject.deleteMany({ where: { id: { in: [project, otherProject] } } });
  await prisma.qualificationUnit.delete({ where: { id: unit } });
  await prisma.$disconnect();
});

test('a teacher follows a theme, and only their own', async () => {
  const saved = await api.patch(`/teachers/${themeTeacher}/updateFollowedParts`).set(authAs(themeTeacher, 'TEACHER'))
    .send({ assignPartIds: [String(theme)], unassignPartIds: [] }).expect(200);
  assert.strictEqual(saved.body.success, true);
  const read = await api.get(`/teachers/${themeTeacher}/followedParts`).set(authAs(otherTeacher, 'TEACHER')).expect(200);
  assert.deepStrictEqual(read.body.parts, [{ id: theme, name: 'Seurattava teema', qualificationUnitId: unit }]);

  const other = await api.patch(`/teachers/${themeTeacher}/updateFollowedParts`).set(authAs(otherTeacher, 'TEACHER'))
    .send({ assignPartIds: [], unassignPartIds: [String(theme)] }).expect(200);
  assert.strictEqual(other.body.status, 403);
  const bad = await api.patch(`/teachers/${themeTeacher}/updateFollowedParts`).set(authAs(themeTeacher, 'TEACHER'))
    .send({ assignPartIds: ['x'], unassignPartIds: [] }).expect(200);
  assert.strictEqual(bad.body.status, 400);
});

test('the returns of a followed theme or unit are the teacher\'s to review and to be notified of', async () => {
  assert.deepStrictEqual(await listed(themeTeacher), [project]);
  assert.deepStrictEqual(await listed(unitTeacher), [project]);
  assert.deepStrictEqual(await listed(otherTeacher), []);
  assert.deepStrictEqual((await teachersOfStudentProject(student, project)).sort(), [themeTeacher, unitTeacher].sort());
  assert.deepStrictEqual(await teachersOfStudentProject(student, otherProject), []);
});

test('the followers of a theme and its unit get its changes, not the teacher who made them', async () => {
  assert.deepStrictEqual((await curriculumRecipients({ partIds: [theme] })).sort(), [themeTeacher, unitTeacher].sort());
  assert.deepStrictEqual(await curriculumRecipients({ unitIds: [unit] }), [unitTeacher]);
  assert.deepStrictEqual(await curriculumRecipients({ partIds: [theme] }, themeTeacher), [unitTeacher]);
  assert.deepStrictEqual(await curriculumRecipients({ partIds: [otherTheme] }), []);
  assert.deepStrictEqual(await curriculumRecipients({}), []);
});

const snapshot = (fields: Partial<ThemeSnapshot>, projects: [number, string][]): ThemeSnapshot => ({
  id: 1, name: 'Teema', description: 'd', materials: 'm', qualificationUnitId: 5,
  projects: projects.map(([id, name]) => ({ qualificationProjects: { id, name } })),
  ...fields,
});

test('a theme\'s change is told in a sentence', () => {
  const before = snapshot({}, [[1, 'A'], [2, 'B'], [3, 'C']]);
  assert.strictEqual(themeEditMessage(themeEdit(before, snapshot({}, [[1, 'A'], [2, 'B'], [3, 'C']]))), null);
  assert.strictEqual(
    themeEditMessage(themeEdit(before, snapshot({ name: 'Uusi' }, [[2, 'B'], [1, 'A'], [4, 'D']]))),
    'Teemaa "Uusi" muokattiin: tiedot muuttuivat, lisättiin projekti "D", poistettiin projekti "C", projektien järjestys muuttui.',
  );
  assert.strictEqual(
    themeEditMessage(themeEdit(before, snapshot({ qualificationUnitId: 6 }, [[1, 'A']]), 'Ohjelmointi')),
    'Teemaa "Teema" muokattiin: poistettiin projektit "B", "C", siirrettiin tutkinnonosaan "Ohjelmointi".',
  );
});

test('a project\'s change is told in a sentence', () => {
  assert.strictEqual(projectEditMessage({ name: 'P', detailsChanged: false, addedTo: [], removedFrom: [] }), null);
  assert.strictEqual(
    projectEditMessage({ name: 'P', detailsChanged: true, addedTo: ['T1'], removedFrom: ['T2', 'T3'], active: false }),
    'Projektia "P" muokattiin: tiedot muuttuivat, otettiin pois käytöstä, lisättiin teemaan "T1", poistettiin teemoista "T2", "T3".',
  );
});
