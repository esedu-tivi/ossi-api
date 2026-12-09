// What a logged-in job supervisor (harjoittelujakso) sees: their students' internships,
// the workdays of the diary (työpäiväkirja) and the worktime, and their own comments. The
// supervisor approves or rejects the workdays one by one, or approves all of them as the
// student wrote them. Every route checks the session, and an internship only of the
// supervisor's own.
//
//   GET    /supervisor-access/session
//   GET    /supervisor-access/internships                                 own internships with worktime totals
//   GET    /supervisor-access/internships/:id                             one with its workdays and comments
//   POST   /supervisor-access/internships/:id/entries/:entryId/comments   { content }
//   PUT    /supervisor-access/internships/:id/entries/:entryId/review     { status, comment? }
//                                                                         APPROVED, REJECTED (a comment
//                                                                         required) or null to undo
//   POST   /supervisor-access/internships/:id/approve-all                 { entryIds } the unreviewed
//                                                                         workdays the supervisor saw
//   GET    /supervisor-access/internships/:id/competences                 the unit's osaamiset: gained
//                                                                         ones and the observations
//   PUT    /supervisor-access/internships/:id/competences/:competenceId   { demonstrated, comment }
//                                                                         the supervisor's observation
//   PUT    /supervisor-access/comments/:commentId                         { content } own comment
//   DELETE /supervisor-access/comments/:commentId                         own comment

import express from "express";
import prisma from "prisma-orm";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { requireJobSupervisorSession } from "../utils/job-supervisor-access.js";
import { durationMinutes } from "../utils/worktime.js";
import {
    MAX_APPROVE_ALL, checkCommentContent, diaryCommentInclude, diaryCommentNotification, parseReviewStatus,
    reviewedBySelect, supervisorInternshipsWhere, toDiaryComment, toWorkdayReview,
} from "../utils/internship-diary.js";
import { authorSelect, checkObservationComment, internshipCompetences, isUnitCompetence, toObservation } from "../utils/internship-competences.js";
import { publishNotification } from "../redis.js";

const router = express.Router();

const parseParam = (value: string | undefined, name: string) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `Virheellinen ${name}.`);
    return id;
};

const person = (user: { id: number, firstName: string, lastName: string, email?: string } | null | undefined) =>
    user ? { id: user.id, firstName: user.firstName, lastName: user.lastName, ...(user.email !== undefined ? { email: user.email } : {}) } : null;

const internshipInclude = {
    student: { select: { users: { select: { id: true, firstName: true, lastName: true } } } },
    teacher: { select: { users: { select: { id: true, firstName: true, lastName: true, email: true } } } },
    workplace: { select: { id: true, name: true } },
    qualificationUnit: { select: { id: true, name: true } },
};

type InternshipRow = {
    id: number, startDate: Date | null, endDate: Date | null, info: string | null,
    student: { users: { id: number, firstName: string, lastName: string } } | null,
    teacher: { users: { id: number, firstName: string, lastName: string, email: string } } | null,
    workplace: { id: number, name: string } | null,
    qualificationUnit: { id: number, name: string } | null,
};

const toInternship = (internship: InternshipRow, entries: { startDate: Date, endDate: Date, reviewStatus: string | null }[]) => ({
    id: internship.id,
    startDate: internship.startDate,
    endDate: internship.endDate,
    info: internship.info,
    student: person(internship.student?.users),
    teacher: person(internship.teacher?.users),
    workplace: internship.workplace,
    qualificationUnit: internship.qualificationUnit,
    totalMinutes: entries.reduce((sum, entry) => sum + durationMinutes(entry), 0),
    workdayCount: entries.length,
    unreviewedCount: entries.filter(entry => entry.reviewStatus == null).length,
    lastEntryAt: entries.reduce<Date | null>((last, entry) => !last || entry.startDate > last ? entry.startDate : last, null),
});

/** The supervisor's internship, or 404: also when it is someone else's or no longer shown. */
async function findOwnInternship(userId: number, internshipId: number) {
    const internship = await prisma.internship.findFirst({
        where: { id: internshipId, ...supervisorInternshipsWhere(userId) },
        include: internshipInclude,
    });
    if (!internship) throw new HttpError(404, "Harjoittelujaksoa ei löytynyt.");
    return internship;
}

type WorkdayRow = {
    id: number, startDate: Date, endDate: Date, description: string | null,
    reviewStatus: "APPROVED" | "REJECTED" | null, reviewedAt: Date | null,
    reviewedBy: { id: number, firstName: string, lastName: string } | null,
    diaryComments: Parameters<typeof toDiaryComment>[0][],
};

const toWorkday = ({ diaryComments, ...entry }: WorkdayRow) => ({
    id: entry.id,
    startDate: entry.startDate,
    endDate: entry.endDate,
    description: entry.description,
    durationMinutes: durationMinutes(entry),
    ...toWorkdayReview(entry),
    comments: diaryComments.map(toDiaryComment),
});

/** The supervisor's own comment on a workday of an internship they still see. */
async function findOwnComment(userId: number, commentId: number) {
    const comment = await prisma.internshipDiaryComment.findUnique({
        where: { id: commentId },
        include: { entry: { select: { internshipId: true } } },
    });
    if (!comment || comment.authorId !== userId || comment.entry.internshipId == null) {
        throw new HttpError(404, "Kommenttia ei löytynyt.");
    }
    await findOwnInternship(userId, comment.entry.internshipId);
    return comment;
}

router.get("/session", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        res.json({
            status: 200,
            success: true,
            session: {
                id: session.user.id,
                firstName: session.user.firstName,
                lastName: session.user.lastName,
                email: session.user.email,
                expiresAt: session.expiresAt,
            },
        });
    } catch (error) {
        next(error);
    }
});

router.get("/internships", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internships = await prisma.internship.findMany({
            where: supervisorInternshipsWhere(session.userId),
            include: { ...internshipInclude, worktimeEntries: { select: { startDate: true, endDate: true, reviewStatus: true } } },
            orderBy: [{ startDate: "desc" }, { id: "desc" }],
        });
        res.json({
            status: 200,
            success: true,
            internships: internships.map(({ worktimeEntries, ...internship }) => toInternship(internship, worktimeEntries)),
        });
    } catch (error) {
        next(error);
    }
});

router.get("/internships/:id", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internship = await findOwnInternship(session.userId, parseParam(req.params.id, "harjoittelujakso"));
        const entries = await prisma.worktimeEntries.findMany({
            where: { internshipId: internship.id },
            include: { diaryComments: diaryCommentInclude, reviewedBy: reviewedBySelect },
            orderBy: { startDate: "desc" },
        });

        // Who has seen the student's internship; the same view at most once a minute.
        const loggedLately = await prisma.activityLog.findFirst({
            where: {
                action: "INTERNSHIP_VIEW",
                userId: session.userId,
                createdAt: { gt: new Date(Date.now() - 60_000) },
                details: { path: ["internshipId"], equals: internship.id },
            },
            select: { id: true },
        });
        if (!loggedLately) {
            await logActivity({
                action: "INTERNSHIP_VIEW",
                userId: session.userId,
                subjectUserId: internship.studentUserId,
                details: { internshipId: internship.id },
            });
        }

        res.json({
            status: 200,
            success: true,
            internship: {
                ...toInternship(internship, entries),
                entries: entries.map(toWorkday),
            },
        });
    } catch (error) {
        next(error);
    }
});

router.post("/internships/:id/entries/:entryId/comments", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internship = await findOwnInternship(session.userId, parseParam(req.params.id, "harjoittelujakso"));
        const entryId = parseParam(req.params.entryId, "työpäivä");
        const entry = await prisma.worktimeEntries.findFirst({ where: { id: entryId, internshipId: internship.id }, select: { id: true, studentId: true, startDate: true } });
        if (!entry) throw new HttpError(404, "Työpäivää ei löytynyt.");

        const comment = await prisma.internshipDiaryComment.create({
            data: { entryId: entry.id, authorId: session.userId, content: checkCommentContent(req.body?.content) },
            include: diaryCommentInclude.include,
        });

        // The student is told of a new comment (not of a changed one).
        publishNotification(diaryCommentNotification({
            studentId: entry.studentId,
            internshipId: internship.id,
            entryId: entry.id,
            entryDate: entry.startDate,
            supervisor: session.user,
            workplaceName: internship.workplace?.name ?? null,
        }));
        res.json({ status: 200, success: true, comment: toDiaryComment(comment) });
    } catch (error) {
        next(error);
    }
});

router.put("/internships/:id/entries/:entryId/review", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internship = await findOwnInternship(session.userId, parseParam(req.params.id, "harjoittelujakso"));
        const entryId = parseParam(req.params.entryId, "työpäivä");
        const status = parseReviewStatus(req.body?.status);
        // A rejection needs a reason; with an approval a comment is optional.
        const hasComment = typeof req.body?.comment === "string" && req.body.comment.trim() !== "";
        if (status === "REJECTED" && !hasComment) throw new HttpError(400, "Kerro, miksi työpäivä hylätään.");
        const content = hasComment && status !== null ? checkCommentContent(req.body.comment) : null;

        const entry = await prisma.worktimeEntries.findFirst({ where: { id: entryId, internshipId: internship.id }, select: { id: true, studentId: true, startDate: true } });
        if (!entry) throw new HttpError(404, "Työpäivää ei löytynyt.");

        const updated = await prisma.$transaction(async transaction => {
            if (content) {
                await transaction.internshipDiaryComment.create({ data: { entryId: entry.id, authorId: session.userId, content } });
            }
            return transaction.worktimeEntries.update({
                where: { id: entry.id },
                data: status === null
                    ? { reviewStatus: null, reviewedAt: null, reviewedById: null }
                    : { reviewStatus: status, reviewedAt: new Date(), reviewedById: session.userId },
                include: { diaryComments: diaryCommentInclude, reviewedBy: reviewedBySelect },
            });
        });

        await logActivity({
            action: "INTERNSHIP_WORKDAY_REVIEW",
            userId: session.userId,
            subjectUserId: entry.studentId,
            details: { internshipId: internship.id, entryIds: [entry.id], status },
        });
        if (content) {
            publishNotification(diaryCommentNotification({
                studentId: entry.studentId,
                internshipId: internship.id,
                entryId: entry.id,
                entryDate: entry.startDate,
                supervisor: session.user,
                workplaceName: internship.workplace?.name ?? null,
                rejected: status === "REJECTED",
            }));
        }
        res.json({ status: 200, success: true, entry: toWorkday(updated) });
    } catch (error) {
        next(error);
    }
});

// Approves the student's workdays as written: those the supervisor saw (entryIds) that
// are still unreviewed. A workday written or changed after the page was loaded is not in
// entryIds, and a rejected one stays rejected.
router.post("/internships/:id/approve-all", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internship = await findOwnInternship(session.userId, parseParam(req.params.id, "harjoittelujakso"));
        const given: unknown = req.body?.entryIds;
        if (!Array.isArray(given) || given.length === 0 || given.length > MAX_APPROVE_ALL) {
            throw new HttpError(400, "Valitse hyväksyttävät työpäivät.");
        }
        const entryIds = [...new Set(given.map(id => parseParam(String(id), "työpäivä")))];

        const { count } = await prisma.worktimeEntries.updateMany({
            where: { id: { in: entryIds }, internshipId: internship.id, reviewStatus: null },
            data: { reviewStatus: "APPROVED", reviewedAt: new Date(), reviewedById: session.userId },
        });
        if (count > 0) {
            await logActivity({
                action: "INTERNSHIP_WORKDAY_REVIEW",
                userId: session.userId,
                subjectUserId: internship.studentUserId,
                details: { internshipId: internship.id, entryIds, status: "APPROVED", approved: count },
            });
        }
        res.json({ status: 200, success: true, approved: count });
    } catch (error) {
        next(error);
    }
});

router.get("/internships/:id/competences", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internship = await findOwnInternship(session.userId, parseParam(req.params.id, "harjoittelujakso"));
        res.json({ status: 200, success: true, competences: await internshipCompetences(internship) });
    } catch (error) {
        next(error);
    }
});

// The supervisor marks an osaaminen shown at work and/or comments on it. Neither removes
// the observation.
router.put("/internships/:id/competences/:competenceId", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const internship = await findOwnInternship(session.userId, parseParam(req.params.id, "harjoittelujakso"));
        const competenceRequirementId = parseParam(req.params.competenceId, "osaaminen");
        if (internship.qualificationUnitId == null || !await isUnitCompetence(internship.qualificationUnitId, competenceRequirementId)) {
            throw new HttpError(404, "Osaamista ei löytynyt harjoittelujakson tutkinnon osasta.");
        }
        if (typeof req.body?.demonstrated !== "boolean") throw new HttpError(400, "Kerro, onko osaaminen osoitettu.");
        const demonstrated: boolean = req.body.demonstrated;
        const comment = checkObservationComment(req.body?.comment);

        const where = { internshipId_competenceRequirementId: { internshipId: internship.id, competenceRequirementId } };
        let observation = null;
        if (!demonstrated && !comment) {
            await prisma.internshipCompetenceObservation.deleteMany({ where: { internshipId: internship.id, competenceRequirementId } });
        } else {
            observation = toObservation(await prisma.internshipCompetenceObservation.upsert({
                where,
                create: { internshipId: internship.id, competenceRequirementId, demonstrated, comment, authorId: session.userId },
                update: { demonstrated, comment, authorId: session.userId },
                include: { author: authorSelect },
            }));
        }

        await logActivity({
            action: "INTERNSHIP_COMPETENCE_OBSERVATION",
            userId: session.userId,
            subjectUserId: internship.studentUserId,
            details: { internshipId: internship.id, competenceRequirementId, demonstrated, commented: !!comment },
        });
        res.json({ status: 200, success: true, observation });
    } catch (error) {
        next(error);
    }
});

router.put("/comments/:commentId", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const current = await findOwnComment(session.userId, parseParam(req.params.commentId, "kommentti"));
        const comment = await prisma.internshipDiaryComment.update({
            where: { id: current.id },
            data: { content: checkCommentContent(req.body?.content) },
            include: diaryCommentInclude.include,
        });
        res.json({ status: 200, success: true, comment: toDiaryComment(comment) });
    } catch (error) {
        next(error);
    }
});

router.delete("/comments/:commentId", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        const comment = await findOwnComment(session.userId, parseParam(req.params.commentId, "kommentti"));
        await prisma.internshipDiaryComment.delete({ where: { id: comment.id } });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export const SupervisorAccessRouter = router;
