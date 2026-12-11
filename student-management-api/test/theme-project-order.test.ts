// The order of the projects in a theme: the student's board and the theme's pages show them
// as the teacher has ordered them, and a project added to a theme goes last in it.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers, writePartsAndProjectsTestBaseData } from './test-helper.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';

const api = supertest(app);

let partId: number;
let projectIds: number[];

beforeEach(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
  partId = (await prisma.qualificationUnitPart.findFirstOrThrow({ orderBy: { id: 'asc' } })).id;
  projectIds = (await prisma.qualificationProject.findMany({ orderBy: { id: 'asc' }, select: { id: true } })).map(p => p.id);
  await prisma.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationUnitPartId: partId } });
});

after(async () => {
  await prisma.$disconnect();
});

const themeProjects = async () => (await api.get(`/qualification/parts/${partId}/projects`).expect(200)).body.map((p: { id: number }) => p.id);

const placeIn = (projectId: number, partOrderIndex: number | null) =>
  prisma.qualificationProjectsPartsRelation.create({ data: { qualificationUnitPartId: partId, qualificationProjectId: projectId, partOrderIndex } });

test('a theme\'s projects come in the theme\'s order, a project without a place last', async () => {
  const [a, b, c, d] = projectIds;
  // Created in another order than their places.
  await placeIn(a, 2);
  await placeIn(b, null);
  await placeIn(c, 0);
  await placeIn(d, 1);
  assert.deepStrictEqual(await themeProjects(), [c, d, a, b]);
});

test('the order the teacher saves for a theme is the order shown', async () => {
  const [a, b, c] = projectIds;
  const part = await prisma.qualificationUnitPart.findUniqueOrThrow({ where: { id: partId } });
  await api.put(`/qualification/parts/${partId}`).send({
    name: part.name, qualificationUnitId: part.qualificationUnitId, description: '-', materials: '-', projectsInOrder: [c, a, b],
  }).expect(200);
  assert.deepStrictEqual(await themeProjects(), [c, a, b]);
});

test('a new project goes last in its theme', async () => {
  const [a, b] = projectIds;
  await placeIn(a, 0);
  await placeIn(b, 5);
  const response = await api.post('/qualification/projects').send({
    name: 'Uusi projekti', description: '-', materials: '-', duration: 1, isActive: true, includedInParts: [partId], tags: [], competenceRequirements: [],
  }).expect(200);
  const created = (await prisma.qualificationProject.findFirstOrThrow({ where: { name: 'Uusi projekti' } })).id;
  assert.ok(response.body.success !== false);
  assert.deepStrictEqual(await themeProjects(), [a, b, created]);
});

test('a project added to a theme in its own form goes last in the theme', async () => {
  const [a, b, c, moved] = projectIds;
  await placeIn(a, 0);
  await placeIn(b, 1);
  await placeIn(c, 2);
  await api.put(`/qualification/projects/${moved}`).send({
    name: 'Siirretty', description: '-', materials: '-', duration: 1, isActive: true, includedInParts: [partId], tags: [], competenceRequirements: [],
  }).expect(200);
  assert.deepStrictEqual(await themeProjects(), [a, b, c, moved]);
  const place = await prisma.qualificationProjectsPartsRelation.findUniqueOrThrow({
    where: { qualificationProjectId_qualificationUnitPartId: { qualificationProjectId: moved, qualificationUnitPartId: partId } },
  });
  assert.strictEqual(place.partOrderIndex, 3);
});

const setOrder = (projectOrder: unknown, headers: Record<string, string> = {}) =>
  api.put(`/qualification/parts/${partId}/project_order`).set(headers).send({ projectOrder }).expect(200);

test('the theme\'s projects are put in a new order, only their places changing', async () => {
  const [a, b, c] = projectIds;
  await placeIn(a, 0);
  await placeIn(b, 1);
  await placeIn(c, 2);
  const response = await setOrder([c, a, b].map(String));
  assert.strictEqual(response.body.success, true);
  assert.deepStrictEqual(await themeProjects(), [c, a, b]);
  assert.strictEqual(await prisma.qualificationProjectsPartsRelation.count({ where: { qualificationUnitPartId: partId } }), 3);
});

test('a new order must have exactly the theme\'s projects', async () => {
  const [a, b, c] = projectIds;
  await placeIn(a, 0);
  await placeIn(b, 1);
  for (const order of [[a], [a, b, c], [a, a], [b, 'x'], 'a,b']) {
    const response = await setOrder(order);
    assert.strictEqual(response.body.status, 400, JSON.stringify(order));
  }
  assert.deepStrictEqual(await themeProjects(), [a, b]);
  const missing = await api.put('/qualification/parts/999999999/project_order').send({ projectOrder: [] }).expect(200);
  assert.strictEqual(missing.body.status, 404);
});

test('only an admin orders a theme\'s projects', async () => {
  const [a, b] = projectIds;
  await placeIn(a, 0);
  await placeIn(b, 1);
  const [admin, teacher] = await Promise.all([createTestUser('TEACHER', 'ADMIN'), createTestUser('TEACHER', 'TEACHER')]);
  try {
    const refused = await setOrder([b, a], authAs(teacher, 'TEACHER'));
    assert.strictEqual(refused.body.status, 403);
    assert.deepStrictEqual(await themeProjects(), [a, b]);
    const done = await setOrder([b, a], authAs(admin, 'TEACHER'));
    assert.strictEqual(done.body.success, true);
    assert.deepStrictEqual(await themeProjects(), [b, a]);
  } finally {
    await deleteTestUsers([admin, teacher]);
  }
});
