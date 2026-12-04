// External tasks (issue #85): another system, e.g. a GitHub Actions check, sends a student's
// result, and a pass accepts the project and acknowledges its osaamiset. Each external
// project has its own secret key; only its SHA-256 hash is kept. Every result is logged, also
// a refused one, for the teachers to see.
//
//   POST /external/results                                   the other system: Authorization: Bearer <key>
//        { studentEmail, passed, score?, details?, url? }    (public through the gateway: /api/external/results)
//   POST /qualification/projects/:id/external-key            an admin creates or replaces the key (shown once)
//   GET  /qualification/projects/:id/external-results        the result log for teachers

import express, { type Request, type Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import { acknowledgeProjectCompetences } from "../utils/project-competences.js";
import { reviewNotification } from "../utils/project-status.js";
import { publishNotification } from "../redis.js";
import type { RequestWithId } from "../types.js";
import { logActivity } from "prisma-orm/activity";

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

/** The other system's results. */
const results = express.Router();

results.post("/results", async (req: Request, res: Response, next) => {
    try {
        const header = req.headers["x-ossi-key"] ?? req.headers.authorization ?? "";
        const key = String(header).replace(/^Bearer\s+/i, "").trim();
        const project = key ? await prisma.qualificationProject.findUnique({
            where: { externalKeyHash: hashKey(key) }, select: { id: true, name: true, type: true },
        }) : null;
        if (!project) throw new HttpError(401, "Tuntematon avain.");
        if (project.type !== "EXTERNAL") throw new HttpError(400, "Projekti ei ole ulkoinen tehtävä.");

        const body = req.body ?? {};
        const studentEmail = text(body.studentEmail, 128)?.toLowerCase() ?? null;
        const passed = typeof body.passed === "boolean" ? body.passed : null;
        const score = body.score === undefined || body.score === null || Number.isNaN(Number(body.score)) ? null : Number(body.score);
        const details = text(body.details, 2000);
        const url = text(body.url, 500);
        const log = (data: { studentId?: number | null, error?: string | null }) => prisma.externalResult.create({
            data: { projectId: project.id, studentEmail, passed, score, details, url, ...data },
        });

        if (!studentEmail || passed === null) {
            await log({ error: "studentEmail ja passed (true tai false) puuttuvat." });
            throw new HttpError(400, "Anna studentEmail ja passed (true tai false).");
        }
        const student = await prisma.user.findFirst({
            where: { email: { equals: studentEmail, mode: "insensitive" }, scope: "STUDENT", students: { isNot: null } },
            select: { id: true },
        });
        if (!student) {
            await log({ error: "Opiskelijaa ei löytynyt sähköpostilla." });
            throw new HttpError(404, "Opiskelijaa ei löytynyt sähköpostilla.");
        }

        const where = { studentId_projectId: { studentId: student.id, projectId: project.id } };
        const outcome = await prisma.$transaction(async tx => {
            const current = await tx.assignedProjectsForStudent.findUnique({ where, select: { projectStatus: true } });
            // The project is added to a student who has not started it.
            if (!current) await tx.assignedProjectsForStudent.create({ data: { studentId: student.id, projectId: project.id } });
            await tx.externalResult.create({ data: { projectId: project.id, studentEmail, studentId: student.id, passed, score, details, url } });
            if (!passed || current?.projectStatus === "ACCEPTED") {
                return { started: !current, accepted: current?.projectStatus === "ACCEPTED", newlyAccepted: false, acknowledged: 0 };
            }
            await tx.assignedProjectsForStudent.update({
                where, data: { projectStatus: "ACCEPTED", returnedAt: new Date(), reviewedAt: new Date(), reviewedById: null },
            });
            const { acknowledged } = await acknowledgeProjectCompetences(tx, { studentId: student.id, projectId: project.id, acknowledgedById: null });
            return { started: !current, accepted: true, newlyAccepted: true, acknowledged };
        });
        const about = { subjectUserId: student.id, projectId: project.id };
        await logActivity([
            ...(outcome.started ? [{ action: "PROJECT_START" as const, ...about, details: { automatic: true } }] : []),
            { action: "EXTERNAL_RESULT", ...about, details: { passed, score } },
            ...(outcome.newlyAccepted ? [{ action: "PROJECT_ACCEPT" as const, ...about, details: { automatic: true, acknowledged: outcome.acknowledged } }] : []),
        ]);
        if (outcome.newlyAccepted) {
            publishNotification(reviewNotification(student.id, project.id, "ACCEPTED", null, outcome.acknowledged));
        }
        res.json({ status: 200, success: true, accepted: outcome.accepted, acknowledged: outcome.acknowledged });
    } catch (error) {
        next(error);
    }
});

/** Teachers: the key and the log. */
const manage = express.Router();

manage.post("/:id/external-key", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const requester = getRequester(req);
        if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain pääkäyttäjä voi luoda avaimen.");
        const project = await prisma.qualificationProject.findUnique({ where: { id: req.id }, select: { type: true } });
        if (!project) throw new HttpError(404, "Projektia ei löytynyt.");
        if (project.type !== "EXTERNAL") throw new HttpError(400, "Avain luodaan vain ulkoiselle tehtävälle.");
        const key = `ossi_${randomBytes(24).toString("base64url")}`;
        await prisma.qualificationProject.update({
            where: { id: req.id },
            data: { externalKeyHash: hashKey(key), externalKeyHint: key.slice(-4), externalKeyCreatedAt: new Date() },
        });
        // The key is shown only now; a new one replaces it.
        res.json({ status: 200, success: true, key, hint: key.slice(-4) });
    } catch (error) {
        next(error);
    }
});

manage.get("/:id/external-results", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const requester = getRequester(req);
        if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja näkee tulokset.");
        const project = await prisma.qualificationProject.findUnique({
            where: { id: req.id }, select: { externalKeyHint: true, externalKeyCreatedAt: true },
        });
        if (!project) throw new HttpError(404, "Projektia ei löytynyt.");
        const rows = await prisma.externalResult.findMany({ where: { projectId: req.id }, orderBy: { createdAt: "desc" }, take: 200 });
        const names = new Map((await prisma.user.findMany({
            where: { id: { in: rows.map(r => r.studentId).filter((id): id is number => id !== null) } },
            select: { id: true, firstName: true, lastName: true },
        })).map(u => [u.id, `${u.firstName} ${u.lastName}`]));
        res.json({
            status: 200, success: true,
            keyHint: project.externalKeyHint, keyCreatedAt: project.externalKeyCreatedAt,
            results: rows.map(r => ({
                id: r.id, createdAt: r.createdAt, studentEmail: r.studentEmail, studentId: r.studentId,
                studentName: r.studentId ? names.get(r.studentId) ?? null : null,
                passed: r.passed, score: r.score, details: r.details, url: r.url, error: r.error,
            })),
        });
    } catch (error) {
        next(error);
    }
});

export { results as ExternalResultsRouter, manage as ExternalManageRouter };
