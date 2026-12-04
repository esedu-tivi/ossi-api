import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { createApp } from "../src/app.js";
import { devOidForEmail, isDevLoginEnabled } from "../src/routes/devLogin-router.js";

const withEnv = async (env: Record<string, string | undefined>, fn: () => void | Promise<void>) => {
    const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key];
    try {
        await fn();
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
};

test("dev login is enabled only in development with the explicit flag", async () => {
    await withEnv({ NODE_ENV: "development", DEV_LOGIN_ENABLED: "true" }, () => assert.equal(isDevLoginEnabled(), true));
    await withEnv({ NODE_ENV: "production", DEV_LOGIN_ENABLED: "true" }, () => assert.equal(isDevLoginEnabled(), false));
    await withEnv({ NODE_ENV: "test", DEV_LOGIN_ENABLED: "true" }, () => assert.equal(isDevLoginEnabled(), false));
    await withEnv({ NODE_ENV: "development", DEV_LOGIN_ENABLED: undefined }, () => assert.equal(isDevLoginEnabled(), false));
});

test("dev login route does not exist in production", async () => {
    await withEnv({ NODE_ENV: "production", DEV_LOGIN_ENABLED: "true" }, async () => {
        const api = supertest(createApp());
        const response = await api.post("/login/dev").send({ email: "demo@esedulainen.fi" });

        // Falls through to the normal Microsoft login, which rejects the request.
        assert.notEqual(response.body.success, true);
        assert.equal(response.body.token, undefined);
    });
});

test("the same email always maps to the same user id", () => {
    const oid = devOidForEmail("demo@esedulainen.fi");

    assert.equal(oid, devOidForEmail("demo@esedulainen.fi"));
    assert.notEqual(oid, devOidForEmail("toinen@esedulainen.fi"));
    assert.match(oid, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("the token does not carry whether the login was the first one (#93)", async () => {
    const { signUserToken } = await import("../src/utils/loginUser.js");
    const jwt = (await import("jsonwebtoken")).default;
    await withEnv({ JWT_SECRET_KEY: "test" }, () => {
        const token = signUserToken({ id: 1, oid: "x", email: "a@esedu.fi", isSetUp: true, type: "TEACHER", scope: "TEACHER", archived: false, teacherRole: "ADMIN", profile: null, firstLogin: true } as never);
        const payload = jwt.decode(token) as Record<string, unknown>;
        assert.equal(payload.id, 1);
        assert.equal("firstLogin" in payload, false);
    });
});
