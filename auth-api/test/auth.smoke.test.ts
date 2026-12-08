import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { createApp } from "../src/app.js";

const api = supertest(createApp());

test("auth health endpoint responds with service metadata", async () => {
    const response = await api.get("/health").expect(200);

    assert.equal(response.body.ok, true);
    assert.equal(response.body.service, "auth-api");
});

test("auth readiness endpoint responds", async () => {
    const response = await api.get("/ready").expect(200);

    assert.equal(response.body.ok, true);
    assert.equal(response.body.service, "auth-api");
});

test("auth readiness returns 503 when dependency check fails", async () => {
    const failingApi = supertest(
        createApp({
            readinessCheck: async () => false,
        })
    );

    const response = await failingApi.get("/ready").expect(503);

    assert.equal(response.body.ok, false);
    assert.equal(response.body.service, "auth-api");
});

test("magic-link verify validation rejects empty payload", async () => {
    const response = await api.post("/auth/magic-link/verify").send({}).expect(400);

    assert.equal(response.body.error, "Invalid link");
});

test("job supervisor code verify rejects a missing email or a malformed code", async () => {
    await api.post("/auth/magic-link/code/verify").send({}).expect(400);
    await api.post("/auth/magic-link/code/verify").send({ email: "a@b.fi", code: "12345" }).expect(400);
    await api.post("/auth/magic-link/code/verify").send({ email: "a@b.fi", code: "abcdef" }).expect(400);
});

test("job supervisor code request needs an email", async () => {
    await api.post("/auth/magic-link/code/request").send({}).expect(400);
});

test("revoke needs a job supervisor id", async () => {
    await api.post("/auth/magic-link/revoke").send({ jobSupervisorId: "x" }).expect(400);
});

test("an error in an async route answers 500 instead of stopping the service", async () => {
    const { default: express } = await import("express");
    const { asyncRoute } = await import("../src/utils/asyncRoute.js");
    const app = express();
    app.get("/fails", asyncRoute(async () => { throw new Error("SMTP down"); }));
    app.use(((_error, _req, res, _next) => res.status(500).json({ error: "handled" })) as express.ErrorRequestHandler);

    const response = await supertest(app).get("/fails").expect(500);
    assert.equal(response.body.error, "handled");
});
