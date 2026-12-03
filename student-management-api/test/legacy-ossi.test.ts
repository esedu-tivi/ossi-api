import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { getExternalQualificationData } from '../src/utils/eperuste.js';
import { writePartsAndProjectsTestBaseData } from './test-helper.js';

const api = supertest(app);
const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';
/** "Ohjelmointi" in the TVP peruste used by the tests; it has the themes "Ohjelmointi Teema 1–3". */
const UNIT_ID = 6816480;

let server: Server;
let competence: { id: number; description: string };

/** The old OSSI's content API, with an old unit named like UNIT_ID. */
const legacyTables = () => ({
  ops_perusteet: [{ ops_id: '1', perusteen_nimi: 'Tieto- ja viestintätekniikka', diaarinumero: 'OPH-1', tutkinnon_koodi: '341102' }],
  tutkinnonosa: [
    { to_id: '10', ops_id: '1', to_koodi: 'OHJ', to_nimi: 'Ohjelmointi', to_osp: '45', to_epkoodi: null },
    { to_id: '11', ops_id: '1', to_koodi: 'MUU', to_nimi: 'Jokin muu tutkinnon osa', to_osp: '15', to_epkoodi: null },
  ],
  teemapaivat: [
    { id: '100', tutkinnonosa_id: '10', aihe: 'OHJ5: Uusi teema', kuvaus: '<p>Kuvaus</p>', materiaali: 'linkki' },
    { id: '101', tutkinnonosa_id: '10', aihe: 'Ohjelmointi Teema 1', kuvaus: '', materiaali: '' },
    { id: '102', tutkinnonosa_id: '10', aihe: 'OHJ4: Toinen uusi', kuvaus: '', materiaali: '' },
    { id: '103', tutkinnonosa_id: '11', aihe: 'MUU1: Muu teema', kuvaus: '', materiaali: '' },
  ],
  teemapaiva_liitteet: [],
  teema: [{ teid: '5', toid: '10', ops_koodi: null, nimi: 'Opiskelija ohjelmoi' }],
  teos: [{ teid: '5', oid: '1' }, { teid: '5', oid: '2' }],
  // The first skill is an ePerusteet osaaminen of UNIT_ID with different case; the second is made up.
  osaaminen: [{ oid: '1', kuvaus: competence.description.toUpperCase() }, { oid: '2', kuvaus: 'Itse keksitty osaaminen' }],
  prjos: [{ pid: '200', oid: '1' }, { pid: '200', oid: '2' }, { pid: '201', oid: '1' }],
  projektit: [
    { prj_id: '200', prj_nimi: 'Vanha projekti', prj_taso: '1', prj_aktiivinen: '1', prj_max_aika: '10', prj_kuvaus: '<p>Tee</p>', prj_materiaali: '' },
    { prj_id: '201', prj_nimi: 'TVP-Projekti 1', prj_taso: '1', prj_aktiivinen: '1', prj_max_aika: '5', prj_kuvaus: '', prj_materiaali: '' },
    { prj_id: '202', prj_nimi: 'Muu projekti', prj_taso: '1', prj_aktiivinen: '0', prj_max_aika: null, prj_kuvaus: '', prj_materiaali: '' },
    // Links to an old project that is in OSSI 2 (201), one that is not (202), and an old theme day (101).
    { prj_id: '203', prj_nimi: 'Linkkiprojekti', prj_taso: '1', prj_aktiivinen: '1', prj_max_aika: '1',
      prj_kuvaus: '<p><a href="/projects/details/201">TVP 1</a> <a href="/projects/details/202">Muu</a> <a href="/themes/details/101">Teema</a></p>', prj_materiaali: '' },
  ],
  projekti_liitteet: [{ projekti_id: '200' }],
});

before(async () => {
  const qualificationData = await getExternalQualificationData(7861752);
  await writePartsAndProjectsTestBaseData(qualificationData);
  const group = await prisma.qualificationCompetenceRequirements.findFirst({
    where: { qualificationUnitId: UNIT_ID },
    include: { requirements: { include: { requirement: true } } },
  });
  const requirement = group?.requirements[0]?.requirement;
  assert.ok(requirement, 'the test peruste has osaamiset for the unit');
  competence = { id: requirement.id, description: requirement.description ?? '' };

  server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ tables: legacyTables() }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.LEGACY_OSSI_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sisalto`;
  process.env.LEGACY_OSSI_API_TOKEN = TOKEN;
});

beforeEach(async () => {
  await writePartsAndProjectsTestBaseData(await getExternalQualificationData(7861752));
});

after(async () => {
  delete process.env.LEGACY_OSSI_API_URL;
  delete process.env.LEGACY_OSSI_API_TOKEN;
  await new Promise(resolve => server.close(resolve));
  await prisma.$disconnect();
});

const partId = async (name: string) => (await prisma.qualificationUnitPart.findFirstOrThrow({ where: { name } })).id;

test('the import is off without the settings', async () => {
  const url = process.env.LEGACY_OSSI_API_URL;
  delete process.env.LEGACY_OSSI_API_URL;
  try {
    assert.strictEqual((await api.get('/legacy-ossi/status')).body.enabled, false);
    const response = await api.get(`/legacy-ossi/theme-days?unitId=${UNIT_ID}`);
    assert.strictEqual(response.body.success, false);
    assert.strictEqual(response.body.status, 404);
  } finally {
    process.env.LEGACY_OSSI_API_URL = url;
  }
  assert.strictEqual((await api.get('/legacy-ossi/status')).body.enabled, true);
});

test('theme days of the old unit with the same name are suggested first', async () => {
  const response = await api.get(`/legacy-ossi/theme-days?unitId=${UNIT_ID}&fresh=1`).expect(200);
  assert.strictEqual(response.body.success, true);
  const days = response.body.themeDays;
  // Within the unit by the code number (OHJ4, OHJ5), names without a code last.
  assert.deepStrictEqual(days.map((d: { id: number }) => d.id), [102, 100, 101, 103]);
  assert.deepStrictEqual(days.map((d: { suggested: boolean }) => d.suggested), [true, true, true, false]);
  assert.strictEqual(days[0].existingPartId, null);
  assert.strictEqual(days[2].existingPartId, await partId('Ohjelmointi Teema 1'));
});

test('importing theme days creates the new ones in theme order after the existing themes', async () => {
  const response = await api.post('/legacy-ossi/theme-days').send({ unitId: UNIT_ID, themeDayIds: [100, 101, 102] }).expect(200);
  assert.deepStrictEqual([response.body.createdThemes, response.body.skippedThemes], [2, 1]);

  const parts = await prisma.qualificationUnitPart.findMany({ where: { qualificationUnitId: UNIT_ID }, orderBy: { unitOrderIndex: 'asc' } });
  assert.deepStrictEqual(parts.map(p => p.name), ['Ohjelmointi Teema 1', 'Ohjelmointi Teema 2', 'Ohjelmointi Teema 3', 'OHJ4: Toinen uusi', 'OHJ5: Uusi teema']);
  assert.strictEqual(parts[4]?.description, '<p>Kuvaus</p>');
  assert.strictEqual(parts[4]?.materials, 'linkki');

  const again = await api.post('/legacy-ossi/theme-days').send({ unitId: UNIT_ID, themeDayIds: [100] }).expect(200);
  assert.strictEqual(again.body.createdThemes, 0);
});

test('importing unknown theme days fails', async () => {
  const response = await api.post('/legacy-ossi/theme-days').send({ unitId: UNIT_ID, themeDayIds: [999] }).expect(200);
  assert.strictEqual(response.body.status, 400);
  assert.strictEqual(await prisma.qualificationUnitPart.count({ where: { qualificationUnitId: UNIT_ID } }), 3);
});

test('projects of the theme unit are suggested and existing ones are marked', async () => {
  const id = await partId('Ohjelmointi Teema 2');
  const response = await api.get(`/legacy-ossi/projects?partId=${id}`).expect(200);
  const projects = new Map(response.body.projects.map((p: { id: number }) => [p.id, p]));
  assert.strictEqual(response.body.projects[0].suggested, true);
  assert.deepStrictEqual(projects.get(200), {
    id: 200, name: 'Vanha projekti', active: true, maxDays: 10, excerpt: 'Tee', hasMaterials: false, attachments: 1,
    skills: [competence.description.toUpperCase(), 'Itse keksitty osaaminen'], legacyUnitNames: ['Ohjelmointi'],
    suggested: true, existingProjectId: null, alreadyLinked: false,
  });
  const existing = await prisma.qualificationProject.findFirstOrThrow({ where: { name: 'TVP-Projekti 1' } });
  assert.strictEqual((projects.get(201) as { existingProjectId: number }).existingProjectId, existing.id);
  assert.strictEqual((projects.get(202) as { suggested: boolean }).suggested, false);
});

test('importing projects creates new ones with matching osaamiset and links existing ones', async () => {
  const id = await partId('Ohjelmointi Teema 2');
  const before = await prisma.qualificationProject.count();
  const response = await api.post('/legacy-ossi/projects').send({ partId: id, projectIds: [200, 201] }).expect(200);
  assert.deepStrictEqual(
    [response.body.createdProjects, response.body.linkedProjects, response.body.competenceLinks],
    [1, 2, 1],
  );
  assert.strictEqual(await prisma.qualificationProject.count(), before + 1);

  const created = await prisma.qualificationProject.findFirstOrThrow({
    where: { name: 'Vanha projekti' },
    include: { competenceRequirements: true, parts: true },
  });
  assert.strictEqual(created.duration, 10);
  assert.match(created.description ?? '', /Osaamiset \(vanha OSSI\)[\s\S]*Itse keksitty osaaminen/);
  assert.deepStrictEqual(created.competenceRequirements.map(c => c.qualificationCompetenceRequirementId), [competence.id]);
  assert.deepStrictEqual(created.parts.map(p => p.qualificationUnitPartId), [id]);

  // The existing project is only linked: its osaamiset are left as they are.
  const existing = await prisma.qualificationProject.findFirstOrThrow({ where: { name: 'TVP-Projekti 1' }, include: { competenceRequirements: true, parts: true } });
  assert.deepStrictEqual(existing.parts.map(p => p.qualificationUnitPartId), [id]);
  assert.strictEqual(existing.competenceRequirements.length, 0);

  const again = await api.post('/legacy-ossi/projects').send({ partId: id, projectIds: [200] }).expect(200);
  assert.deepStrictEqual([again.body.createdProjects, again.body.linkedProjects], [0, 0]);
});

test('a wrong key is reported', async () => {
  process.env.LEGACY_OSSI_API_TOKEN = 'wrong';
  try {
    const response = await api.get(`/legacy-ossi/theme-days?unitId=${UNIT_ID}&fresh=1`).expect(200);
    assert.strictEqual(response.body.success, false);
    assert.strictEqual(response.body.status, 502);
    assert.match(response.body.message, /avain/);
  } finally {
    process.env.LEGACY_OSSI_API_TOKEN = TOKEN;
  }
});

test('links of imported projects to the old OSSI become OSSI 2 links', async () => {
  const id = await partId('Ohjelmointi Teema 2');
  await api.post('/legacy-ossi/projects').send({ partId: id, projectIds: [203] }).expect(200);
  const created = await prisma.qualificationProject.findFirstOrThrow({ where: { name: 'Linkkiprojekti' } });
  const tvp1 = await prisma.qualificationProject.findFirstOrThrow({ where: { name: 'TVP-Projekti 1' } });
  const theme = await partId('Ohjelmointi Teema 1');
  assert.strictEqual(created.description,
    `<p><a href="/projects/${tvp1.id}">TVP 1</a> <a href="/projects/details/202">Muu</a> <a href="/themes/${theme}">Teema</a></p>`);
});

test('an admin converts the old links of existing texts, first as a dry run', async () => {
  const theme = await prisma.qualificationUnitPart.create({
    data: { name: 'Linkkiteema', description: 'Katso [TVP 1](/projects/details/201) ja [muu](/projects/details/202).' },
  });
  try {
    const dry = await api.post('/legacy-ossi/convert-links').send({ dryRun: true }).expect(200);
    assert.deepStrictEqual([dry.body.success, dry.body.dryRun, dry.body.convertedLinks], [true, true, 1]);
    const unresolved = dry.body.unresolvedLinks.find((l: { id: number }) => l.id === theme.id);
    assert.deepStrictEqual(
      { ...unresolved, reason: undefined },
      { kind: 'theme', id: theme.id, name: 'Linkkiteema', field: 'description', href: '/projects/details/202', text: 'muu', reason: undefined },
    );
    assert.match(unresolved.reason, /Muu projekti/);
    assert.strictEqual((await prisma.qualificationUnitPart.findUniqueOrThrow({ where: { id: theme.id } })).description, theme.description);

    const saved = await api.post('/legacy-ossi/convert-links').send({ dryRun: false }).expect(200);
    assert.strictEqual(saved.body.convertedLinks, 1);
    const tvp1 = await prisma.qualificationProject.findFirstOrThrow({ where: { name: 'TVP-Projekti 1' } });
    assert.strictEqual((await prisma.qualificationUnitPart.findUniqueOrThrow({ where: { id: theme.id } })).description,
      `Katso [TVP 1](/projects/${tvp1.id}) ja [muu](/projects/details/202).`);

    const again = await api.post('/legacy-ossi/convert-links').send({ dryRun: false }).expect(200);
    assert.strictEqual(again.body.convertedLinks, 0);
  } finally {
    await prisma.qualificationUnitPart.delete({ where: { id: theme.id } });
  }
});
