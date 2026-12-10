// The gateway's image routes: an upload needs a teacher's valid token and is passed on to the
// student management API; an image is served by its id without a login.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import supertest from "supertest";

process.env.JWT_SECRET_KEY = "image-test-secret";
process.env.NODE_ENV = "test";
process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL = "http://sma.test";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const ID = "0b9f6c1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f";

const realFetch = globalThis.fetch;
let calls: { url: string; init?: RequestInit }[] = [];
let answer: () => Response;

let api: ReturnType<typeof supertest>;

before(async () => {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return answer();
    }) as typeof fetch;
    const { default: imagesRouter } = await import("../src/controllers/images.js");
    const app = express();
    app.use("/images", imagesRouter);
    api = supertest(app);
});

after(() => {
    globalThis.fetch = realFetch;
});

const token = (type: string, secret = "image-test-secret") => jwt.sign({ id: 7, type }, secret);

test("an upload without a valid teacher's token is refused before the service", async () => {
    calls = [];
    await api.post("/images").set("Content-Type", "image/png").send(PNG).expect(401);
    await api.post("/images").set("Authorization", token("TEACHER", "wrong")).set("Content-Type", "image/png").send(PNG).expect(401);
    const student = await api.post("/images").set("Authorization", token("STUDENT")).set("Content-Type", "image/png").send(PNG).expect(403);
    assert.equal(student.body.message, "Vain opettaja voi lisätä kuvia.");
    assert.equal(calls.length, 0);
});

test("a teacher's image is passed on with the token, and its address is given", async () => {
    calls = [];
    answer = () => Response.json({ status: 201, success: true, id: ID });
    const teacher = token("TEACHER");
    const response = await api.post("/images").set("Authorization", teacher).set("Content-Type", "image/png").send(PNG).expect(201);
    assert.deepEqual(response.body, { success: true, id: ID, url: `/images/${ID}` });
    assert.equal(calls[0].url, "http://sma.test/images");
    assert.equal((calls[0].init?.headers as Record<string, string>).authorization, teacher);
    assert.ok(Buffer.compare(Buffer.from(calls[0].init?.body as Buffer), PNG) === 0);
});

test("the service's refusal is told with its status", async () => {
    answer = () => Response.json({ status: 415, success: false, message: "Kuvan pitää olla PNG-, JPEG-, WebP- tai GIF-kuva." });
    const response = await api.post("/images").set("Authorization", token("TEACHER")).set("Content-Type", "image/png").send(Buffer.from("x")).expect(415);
    assert.equal(response.body.message, "Kuvan pitää olla PNG-, JPEG-, WebP- tai GIF-kuva.");
});

test("an image is served by its id; a JSON answer or a malformed id is not found", async () => {
    answer = () => new Response(PNG, { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
    const image = await api.get(`/images/${ID}`).expect(200);
    assert.equal(image.headers["content-type"], "image/png");
    assert.equal(image.headers["x-content-type-options"], "nosniff");
    assert.match(image.headers["cache-control"], /immutable/);

    answer = () => Response.json({ status: 404, success: false, message: "Kuvaa ei löytynyt." });
    await api.get(`/images/${ID}`).expect(404);
    calls = [];
    await api.get("/images/not-an-id").expect(404);
    assert.equal(calls.length, 0);
});
