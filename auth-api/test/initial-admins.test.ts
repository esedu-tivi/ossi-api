import test from "node:test";
import assert from "node:assert/strict";
import { initialAdminEmails } from "../src/utils/loginUser.js";

test("the first admins are read from INITIAL_ADMIN_EMAILS, case and spaces ignored", () => {
    const previous = process.env.INITIAL_ADMIN_EMAILS;
    try {
        process.env.INITIAL_ADMIN_EMAILS = " Etu.Suku@esedu.fi, toinen@esedu.fi ,,";
        assert.deepEqual(initialAdminEmails(), ["etu.suku@esedu.fi", "toinen@esedu.fi"]);
        delete process.env.INITIAL_ADMIN_EMAILS;
        assert.deepEqual(initialAdminEmails(), []);
    } finally {
        if (previous === undefined) delete process.env.INITIAL_ADMIN_EMAILS;
        else process.env.INITIAL_ADMIN_EMAILS = previous;
    }
});
