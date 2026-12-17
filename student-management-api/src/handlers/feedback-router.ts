// Palaute (utils/feedback.ts): feedback and bug reports from any user; admins make GitHub issues of them.
//
//   POST /feedback               anyone logged in: send feedback
//   GET  /feedback/mine          the user's own feedback and what came of it
//   GET  /feedback               admin: all feedback, and whether GitHub is configured
//   POST /feedback/:id/issue     admin: make a GitHub issue ({ title, body })
//   POST /feedback/:id/close     admin: handled ({ issueUrl? } of an issue made in GitHub)
//   POST /feedback/:id/reopen    admin: back to new

import express from "express";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import { allFeedback, closeFeedback, createIssue, feedbackRepo, isGitHubConfigured, myFeedback, parseFeedback, reopenFeedback, sendFeedback } from "../utils/feedback.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

/** The user the feedback is from; in a mallioppilas's view, the staff member who opened it. */
function senderId(req: express.Request) {
    const requester = getRequester(req);
    if (!requester || requester.sessionId) throw new HttpError(403, "Kirjaudu sisään lähettääksesi palautetta.");
    return requester.sampleOpenedBy ?? requester.id;
}

/** The admin rule is checked by teacherRoleMiddleware; students never get here. */
function adminId(req: express.Request) {
    const requester = getRequester(req);
    if (requester?.type !== "TEACHER" || requester.sessionId) throw new HttpError(403, "Vain pääkäyttäjä voi tehdä tämän.");
    return requester.id;
}

router.post("/", async (req, res, next) => {
    try {
        const feedback = await sendFeedback(senderId(req), parseFeedback(req.body ?? {}));
        res.json({ status: 200, success: true, feedback });
    } catch (error) {
        next(error);
    }
});

router.get("/mine", async (req, res, next) => {
    try {
        res.json({ status: 200, success: true, feedback: await myFeedback(senderId(req)) });
    } catch (error) {
        next(error);
    }
});

router.get("/", async (req, res, next) => {
    try {
        adminId(req);
        res.json({ status: 200, success: true, feedback: await allFeedback(), repo: feedbackRepo(), githubConfigured: isGitHubConfigured() });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/issue", parseId, async (req: RequestWithId, res, next) => {
    try {
        const userId = adminId(req);
        const feedback = await createIssue(req.id, userId, { title: req.body?.title, body: req.body?.body });
        await logActivity({ action: "FEEDBACK_ISSUE", userId, details: { feedbackId: req.id, issueUrl: feedback.issueUrl } });
        res.json({ status: 200, success: true, feedback });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/close", parseId, async (req: RequestWithId, res, next) => {
    try {
        const userId = adminId(req);
        const feedback = await closeFeedback(req.id, userId, req.body?.issueUrl);
        await logActivity({ action: feedback.issueUrl ? "FEEDBACK_ISSUE" : "FEEDBACK_CLOSE", userId, details: { feedbackId: req.id, issueUrl: feedback.issueUrl } });
        res.json({ status: 200, success: true, feedback });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/reopen", parseId, async (req: RequestWithId, res, next) => {
    try {
        adminId(req);
        res.json({ status: 200, success: true, feedback: await reopenFeedback(req.id) });
    } catch (error) {
        next(error);
    }
});

export const FeedbackRouter = router;
