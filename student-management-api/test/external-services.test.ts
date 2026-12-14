// External services: admins add them, users open them from the menu with a launch token signed by
// OSSI's key, and the services check it with the public key (JWKS).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import { createPublicKey } from 'node:crypto';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let admin: number;
let teacher: number;
let student: number;
let supervisor: number;
let group: number;
const ids: number[] = [];

const as = (id: number, type = 'TEACHER') => authAs(id, type);
const service = (overrides: Record<string, unknown> = {}) => ({
  slug: 'testi-simulaattori', name: 'Testisimulaattori', launchUrl: 'http://10.0.0.1:8787/#/ossi?launch={token}',
  forStudents: true, forStaff: true, icon: 'network', ...overrides,
});

before(async () => {
  await prisma.externalService.deleteMany({ where: { slug: { startsWith: 'testi-' } } });
  admin = await createTestUser('TEACHER', 'ADMIN');
  teacher = await createTestUser('TEACHER', 'TEACHER');
  student = await createTestUser('STUDENT');
  supervisor = await createTestUser('JOB_SUPERVISOR');
  await prisma.user.update({ where: { id: student }, data: { firstName: 'Maija', lastName: 'Meikäläinen' } });
  group = (await prisma.studentGroup.create({ data: { groupName: 'Palvelu-testiryhmä' } })).id;
  await prisma.student.update({ where: { userId: student }, data: { studentGroupId: group } });
});

after(async () => {
  await prisma.externalService.deleteMany({ where: { slug: { startsWith: 'testi-' } } });
  await prisma.activityLog.deleteMany({ where: { userId: admin } });
  await prisma.student.update({ where: { userId: student }, data: { studentGroupId: null } });
  await deleteTestUsers([admin, teacher, student, supervisor]);
  await prisma.studentGroup.delete({ where: { id: group } });
});

describe('external services', () => {
  test('an admin adds, changes and removes a service; others may not', async () => {
    const added = await api.post('/external-services').set(as(admin)).send(service()).expect(200);
    assert.strictEqual(added.body.success, true, added.body.message);
    ids.push(added.body.service.id);
    assert.strictEqual(added.body.service.updatedBy.id, admin);

    assert.strictEqual((await api.post('/external-services').set(as(admin)).send(service()).expect(200)).body.status, 400);
    assert.strictEqual((await api.post('/external-services').set(as(admin)).send(service({ slug: 'testi-x', launchUrl: 'http://x/' })).expect(200)).body.status, 400);
    assert.strictEqual((await api.post('/external-services').set(as(admin)).send(service({ slug: 'testi-y', launchUrl: 'javascript:{token}' })).expect(200)).body.status, 400);
    assert.strictEqual((await api.post('/external-services').set(as(admin)).send(service({ slug: 'Iso Kirjain' })).expect(200)).body.status, 400);

    assert.strictEqual((await api.post('/external-services').set(as(teacher)).send(service({ slug: 'testi-z' })).expect(200)).body.status, 403);
    assert.strictEqual((await api.get('/external-services/all').set(as(teacher)).expect(200)).body.status, 403);
    assert.strictEqual((await api.post('/external-services').set(as(student, 'STUDENT')).send(service({ slug: 'testi-z' })).expect(200)).body.status, 403);

    const changed = await api.put(`/external-services/${ids[0]}`).set(as(admin)).send(service({ name: 'Uusi nimi' })).expect(200);
    assert.strictEqual(changed.body.service.name, 'Uusi nimi');
    const all = await api.get('/external-services/all').set(as(admin)).expect(200);
    assert.ok(all.body.services.some((s: { slug: string }) => s.slug === 'testi-simulaattori'));

    const actions = (await prisma.activityLog.findMany({ where: { userId: admin }, orderBy: { id: 'asc' } })).map(a => a.action);
    assert.deepStrictEqual(actions, ['EXTERNAL_SERVICE_ADD', 'EXTERNAL_SERVICE_UPDATE']);
  });

  test('the menu has the enabled services for the role; the launch token checks with the public key', async () => {
    const staffOnly = (await api.post('/external-services').set(as(admin)).send(service({ slug: 'testi-henkilokunta', forStudents: false })).expect(200)).body.service;
    const off = (await api.post('/external-services').set(as(admin)).send(service({ slug: 'testi-pois', enabled: false })).expect(200)).body.service;
    ids.push(staffOnly.id, off.id);

    const menu = async (id: number, type: string) => (await api.get('/external-services').set(as(id, type)).expect(200)).body.services.map((s: { slug: string }) => s.slug).filter((s: string) => s.startsWith('testi-'));
    assert.deepStrictEqual(await menu(student, 'STUDENT'), ['testi-simulaattori']);
    assert.deepStrictEqual((await menu(teacher, 'TEACHER')).sort(), ['testi-henkilokunta', 'testi-simulaattori']);
    // A job supervisor gets no services (refused before the route, or an empty menu).
    const forSupervisor = (await api.get('/external-services').set(as(supervisor, 'JOB_SUPERVISOR')).expect(200)).body;
    assert.ok(forSupervisor.status === 403 || forSupervisor.services?.length === 0, JSON.stringify(forSupervisor));

    const launched = await api.post('/external-services/testi-simulaattori/launch').set(as(student, 'STUDENT')).expect(200);
    const match = /^http:\/\/10\.0\.0\.1:8787\/#\/ossi\?launch=(.+)$/.exec(launched.body.url);
    assert.ok(match, launched.body.url);
    const token = decodeURIComponent(match[1]);

    const { keys } = (await api.get('/external-services/jwks').expect(200)).body;
    const header = jwt.decode(token, { complete: true })!.header;
    const jwk = keys.find((k: { kid: string }) => k.kid === header.kid);
    assert.strictEqual(header.alg, 'ES256');
    const claims = jwt.verify(token, createPublicKey({ key: jwk, format: 'jwk' }), { algorithms: ['ES256'], audience: 'testi-simulaattori', issuer: 'ossi' }) as jwt.JwtPayload;
    assert.deepStrictEqual([claims.sub, claims.name, claims.role, claims.group], [String(student), 'Maija Meikäläinen', 'student', 'Palvelu-testiryhmä']);
    assert.strictEqual(claims.exp! - claims.iat!, 60);
    assert.throws(() => jwt.verify(token, createPublicKey({ key: jwk, format: 'jwk' }), { algorithms: ['ES256'], audience: 'testi-henkilokunta' }));

    const staff = await api.post('/external-services/testi-henkilokunta/launch').set(as(teacher)).expect(200);
    const staffClaims = jwt.decode(decodeURIComponent(staff.body.url.split('launch=')[1])) as jwt.JwtPayload;
    assert.deepStrictEqual([staffClaims.role, staffClaims.group, staffClaims.aud], ['teacher', undefined, 'testi-henkilokunta']);

    assert.strictEqual((await api.post('/external-services/testi-henkilokunta/launch').set(as(student, 'STUDENT')).expect(200)).body.status, 404);
    assert.strictEqual((await api.post('/external-services/testi-pois/launch').set(as(teacher)).expect(200)).body.status, 404);
    assert.ok([403, 404].includes((await api.post('/external-services/testi-simulaattori/launch').set(as(supervisor, 'JOB_SUPERVISOR')).expect(200)).body.status));
  });

  test('the setup instructions give the public key, and removing logs it', async () => {
    const setup = (await api.get('/external-services/setup').set(as(admin)).expect(200)).body.setup;
    assert.strictEqual(setup.issuer, 'ossi');
    assert.match(setup.publicKeyPem, /^-----BEGIN PUBLIC KEY-----/);
    assert.match(setup.jwksUrl, /\/api\/external\/jwks\.json$/);
    assert.strictEqual(JSON.parse(setup.publicJwk).alg, 'ES256');

    await api.delete(`/external-services/${ids[0]}`).set(as(admin)).expect(200);
    assert.strictEqual(await prisma.externalService.count({ where: { id: ids[0] } }), 0);
    assert.ok(await prisma.activityLog.findFirst({ where: { userId: admin, action: 'EXTERNAL_SERVICE_REMOVE' } }));
  });
});
