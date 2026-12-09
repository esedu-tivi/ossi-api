import test from "node:test";
import assert from "node:assert/strict";
import { QualificationProject } from "../src/graphql/resolvers/project.js";
import { forStudent } from "../src/graphql/resolvers/for-student.js";

const access = { success: true, open: false, reason: null, missingProjects: [], missingCompetences: 0 };

const contextFor = (type: string, calls: unknown[][]) => ({
    user: { type },
    dataSources: {
        studentManagementAPI: {
            getTestAccess: async (...args: unknown[]) => { calls.push(args); return access; },
        },
    },
});

const resolve = (parent: Record<string, unknown>, context: unknown) =>
    (QualificationProject.testAccess as (parent: unknown, args: unknown, context: unknown) => Promise<unknown>)(parent, null, context);

test("a student gets their own test access", async () => {
    const calls: unknown[][] = [];
    assert.deepEqual(await resolve({ id: 5, type: "TEST" }, contextFor("STUDENT", calls)), access);
    assert.deepEqual(calls, [[5, undefined]]);
});

test("a teacher gets the test access of the student whose board it is", async () => {
    const calls: unknown[][] = [];
    const [project] = forStudent([{ id: 5, type: "TEST" }], 42);
    assert.deepEqual(await resolve(project, contextFor("TEACHER", calls)), access);
    assert.deepEqual(calls, [[5, "42"]]);
});

test("no test access without a student, or for other projects", async () => {
    const calls: unknown[][] = [];
    assert.equal(await resolve({ id: 5, type: "TEST" }, contextFor("TEACHER", calls)), null);
    assert.equal(await resolve({ id: 6, type: "NORMAL", forStudentId: 42 }, contextFor("TEACHER", calls)), null);
    assert.equal(await resolve({ id: 5, type: "TEST", forStudentId: 42 }, contextFor("JOB_SUPERVISOR", calls)), null);
    assert.deepEqual(calls, []);
});

test("forStudent marks list items and leaves the rest", () => {
    assert.deepEqual(forStudent([{ id: 1 }], 3), [{ id: 1, forStudentId: 3 }]);
    assert.deepEqual(forStudent([{ id: 1 }], undefined), [{ id: 1 }]);
    assert.equal(forStudent(null, 3), null);
});
