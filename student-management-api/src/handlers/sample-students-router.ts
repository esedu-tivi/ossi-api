// Mallioppilaat (utils/sample-students.ts): staff open a sample student's view to show OSSI.
//
//   GET  /sample-students             staff: the sample students (made on first use)
//   POST /sample-students/:id/open    staff: the student's details for its token; the gateway signs it
//   POST /sample-students/:id/reset   admin: back to the initial state

import express from "express";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import { findSampleStudent, listSampleStudents, resetSampleStudent } from "../utils/sample-students.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

function staffId(req: express.Request) {
    const requester = getRequester(req);
    if (requester?.type !== "TEACHER" || requester.sessionId) throw new HttpError(403, "Vain henkilökunta voi käyttää mallioppilaita.");
    return requester.id;
}

router.get("/", async (req, res, next) => {
    try {
        staffId(req);
        res.json({ status: 200, success: true, students: await listSampleStudents() });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/open", parseId, async (req: RequestWithId, res, next) => {
    try {
        const openedBy = staffId(req);
        const student = await findSampleStudent(req.id);
        await logActivity({ action: "SAMPLE_STUDENT_OPEN", userId: openedBy, subjectUserId: student.id });
        res.json({ status: 200, success: true, student, openedBy });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/reset", parseId, async (req: RequestWithId, res, next) => {
    try {
        const userId = staffId(req);
        await resetSampleStudent(req.id);
        await logActivity({ action: "SAMPLE_STUDENT_RESET", userId, subjectUserId: req.id });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export const SampleStudentsRouter = router;
