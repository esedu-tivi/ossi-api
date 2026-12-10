// Images in the rich text of themes and projects: a teacher uploads, anyone sees by the id;
// only real PNG, JPEG, WebP and GIF images are accepted.
import { after, before, test } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import prisma from 'prisma-orm';
import app from '../src/app.js';
import { imageType } from '../src/utils/images.js';
import { authAs, createTestUser, deleteTestUsers } from './test-helper.js';

const api = supertest(app);

let teacher: number, counselor: number, pending: number, student: number;
const created: string[] = [];

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

before(async () => {
  [teacher, counselor, pending, student] = await Promise.all([
    createTestUser('TEACHER', 'TEACHER'), createTestUser('TEACHER', 'COUNSELOR'), createTestUser('TEACHER', 'PENDING'), createTestUser('STUDENT'),
  ]);
});

after(async () => {
  await prisma.image.deleteMany({ where: { id: { in: created } } });
  await deleteTestUsers([teacher, counselor, pending, student]);
  await prisma.$disconnect();
});

const upload = (as: number, type: string, data: Buffer, contentType = 'image/png') =>
  api.post('/images').set(authAs(as, type)).set('Content-Type', contentType).send(data);

test('the type is read from the bytes', () => {
  assert.strictEqual(imageType(PNG), 'image/png');
  assert.strictEqual(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'image/jpeg');
  assert.strictEqual(imageType(Buffer.from('GIF89a......')), 'image/gif');
  assert.strictEqual(imageType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'image/webp');
  assert.strictEqual(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.strictEqual(imageType(Buffer.alloc(0)), null);
});

test('a teacher uploads an image, and it is served by its id without a login', async () => {
  const response = await upload(teacher, 'TEACHER', PNG).expect(201);
  assert.strictEqual(response.body.success, true);
  created.push(response.body.id);
  const saved = await prisma.image.findUniqueOrThrow({ where: { id: response.body.id } });
  assert.strictEqual(saved.uploadedById, teacher);
  assert.strictEqual(saved.size, PNG.length);

  const image = await api.get(`/images/${response.body.id}`).buffer(true).parse((res, done) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  }).expect(200);
  assert.strictEqual(image.headers['content-type'], 'image/png');
  assert.match(image.headers['cache-control'], /immutable/);
  assert.strictEqual(image.headers['x-content-type-options'], 'nosniff');
  assert.ok(Buffer.compare(image.body as Buffer, PNG) === 0);
});

test('the type the sender gives does not count: an SVG or text called a PNG is refused', async () => {
  const svg = await upload(teacher, 'TEACHER', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml');
  assert.strictEqual(svg.body.status, 415);
  const text = await upload(teacher, 'TEACHER', Buffer.from('<html><script>alert(1)</script></html>'));
  assert.strictEqual(text.body.status, 415);
  const empty = await upload(teacher, 'TEACHER', Buffer.alloc(0));
  assert.strictEqual(empty.body.status, 400);
});

test('an image over 5 MB is refused', async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
  const response = await upload(teacher, 'TEACHER', big);
  assert.strictEqual(response.body.status, 413);
  assert.match(response.body.message, /5 Mt/);
});

test('students, counselors and teachers waiting for approval cannot upload', async () => {
  assert.strictEqual((await upload(student, 'STUDENT', PNG)).body.status, 403);
  assert.strictEqual((await upload(counselor, 'TEACHER', PNG)).body.status, 403);
  assert.strictEqual((await upload(pending, 'TEACHER', PNG)).body.status, 403);
});

test('an unknown or malformed id is not found', async () => {
  assert.strictEqual((await api.get(`/images/${randomUUID()}`)).body.status, 404);
  assert.strictEqual((await api.get('/images/1')).body.status, 404);
});
