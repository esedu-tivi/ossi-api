// A student's etenemissuunnitelma (study schedule): the projects and other work (e.g. näytöt)
// in order with their durations in school days, and holidays when no work is planned. The front
// computes the dates and makes the PDF; this keeps what the teacher has saved.
//
// Staff of every approved role write it, as the HOKS (teacher-roles.ts); the student reads their own.
//
//   GET    /study-schedules/students/:id   the plan, or null when none has been saved
//   PUT    /study-schedules/students/:id   { title, startDate, studiesStartDate, rows, breaks, notes } replaces it
//   DELETE /study-schedules/students/:id
//   POST   /study-schedules/students/:id/certificate   staff made an opiskelutodistus (logged only)

import express, { type Request } from "express";
import prisma from "prisma-orm";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { assertCanActForStudent, getRequester } from "../utils/requester.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

export const MAX_ROWS = 300;
export const MAX_BREAKS = 60;
export const MAX_DAYS = 365;
const KINDS = ["PROJECT", "DEMO", "OTHER"] as const;

export interface ScheduleRow {
    key: string;
    kind: typeof KINDS[number];
    projectId: number | null;
    /** The tutkinnon osa the row belongs to, e.g. a näyttö's. */
    unitId: number | null;
    theme: string;
    label: string;
    days: number;
    note: string;
}

export interface ScheduleBreak {
    key: string;
    label: string;
    start: string;
    end: string;
}

/** Staff only: students and job supervisors are refused; a request from inside the system is let through. */
function staff(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta voi muokata etenemissuunnitelmaa.");
    return requester;
}

async function studentOrThrow(id: number) {
    const student = await prisma.student.findUnique({ where: { userId: id }, select: { userId: true } });
    if (!student) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
}

/** Text trimmed and at most `max` characters; not text gives "". */
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** A day "YYYY-MM-DD" that exists, between 2000 and 2100. */
export function day(value: unknown, what: string): string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, `${what}: anna päivämäärä muodossa VVVV-KK-PP.`);
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < "2000-01-01" || value > "2100-12-31") {
        throw new HttpError(400, `${what}: virheellinen päivämäärä.`);
    }
    return value;
}

const key = (value: unknown, index: number) => text(value, 64) || `r${index}`;

export function parseRows(value: unknown): ScheduleRow[] {
    if (!Array.isArray(value)) throw new HttpError(400, "Suunnitelman rivit puuttuvat.");
    if (value.length > MAX_ROWS) throw new HttpError(400, `Suunnitelmassa voi olla enintään ${MAX_ROWS} riviä.`);
    return value.map((raw, index) => {
        const row = (raw ?? {}) as Record<string, unknown>;
        const label = text(row.label, 200);
        if (!label) throw new HttpError(400, `Rivi ${index + 1}: nimi puuttuu.`);
        const days = Number(row.days ?? 0);
        if (!Number.isInteger(days) || days < 0 || days > MAX_DAYS) throw new HttpError(400, `Rivi ${index + 1} (${label}): kesto on 0–${MAX_DAYS} päivää.`);
        const kind = KINDS.includes(row.kind as ScheduleRow["kind"]) ? row.kind as ScheduleRow["kind"] : "OTHER";
        const projectId = kind === "PROJECT" && Number.isInteger(Number(row.projectId)) && Number(row.projectId) > 0 ? Number(row.projectId) : null;
        const unitId = Number.isInteger(Number(row.unitId)) && row.unitId != null && row.unitId !== "" ? Number(row.unitId) : null;
        return { key: key(row.key, index), kind, projectId, unitId, theme: text(row.theme, 40), label, days, note: text(row.note, 500) };
    });
}

export function parseBreaks(value: unknown): ScheduleBreak[] {
    if (value == null) return [];
    if (!Array.isArray(value)) throw new HttpError(400, "Virheelliset lomat.");
    if (value.length > MAX_BREAKS) throw new HttpError(400, `Lomia voi olla enintään ${MAX_BREAKS}.`);
    return value.map((raw, index) => {
        const item = (raw ?? {}) as Record<string, unknown>;
        const label = text(item.label, 100) || "Loma";
        const start = day(item.start, label);
        const end = day(item.end, label);
        if (end < start) throw new HttpError(400, `${label}: loppu ei voi olla ennen alkua.`);
        return { key: key(item.key, index), label, start, end };
    }).sort((a, b) => a.start.localeCompare(b.start));
}

async function schedule(studentId: number) {
    const plan = await prisma.studySchedule.findUnique({
        where: { studentId },
        include: { updatedBy: { select: { id: true, firstName: true, lastName: true } } },
    });
    if (!plan) return null;
    // A project removed since keeps its row, without the link.
    const rows = plan.rows as unknown as ScheduleRow[];
    const ids = rows.map(r => r.projectId).filter((id): id is number => id != null);
    const existing = new Set((await prisma.qualificationProject.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(p => p.id));
    return {
        studentId,
        title: plan.title,
        startDate: plan.startDate.toISOString().slice(0, 10),
        studiesStartDate: plan.studiesStartDate?.toISOString().slice(0, 10) ?? null,
        rows: rows.map(r => (r.projectId != null && !existing.has(r.projectId) ? { ...r, projectId: null } : r)),
        breaks: plan.breaks as unknown as ScheduleBreak[],
        notes: plan.notes ?? "",
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt,
        updatedBy: plan.updatedBy,
    };
}

router.get("/students/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        assertCanActForStudent(getRequester(req), req.id);
        await studentOrThrow(req.id);
        res.json({ status: 200, success: true, schedule: await schedule(req.id) });
    } catch (error) {
        next(error);
    }
});

router.put("/students/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        await studentOrThrow(req.id);
        const body = (req.body ?? {}) as Record<string, unknown>;
        const title = text(body.title, 200);
        if (!title) throw new HttpError(400, "Anna suunnitelmalle otsikko.");
        const startDate = day(body.startDate, "Aloituspäivä");
        const studiesStartDate = body.studiesStartDate ? day(body.studiesStartDate, "Opintojen alkamispäivä") : null;
        const rows = parseRows(body.rows);
        const breaks = parseBreaks(body.breaks);
        const notes = text(body.notes, 5000) || null;

        const data = {
            title, startDate: new Date(`${startDate}T00:00:00Z`), notes,
            studiesStartDate: studiesStartDate ? new Date(`${studiesStartDate}T00:00:00Z`) : null, updatedById: requester?.id ?? null,
            rows: rows as unknown as object[], breaks: breaks as unknown as object[],
        };
        const existed = await prisma.studySchedule.findUnique({ where: { studentId: req.id }, select: { studentId: true } });
        await prisma.studySchedule.upsert({ where: { studentId: req.id }, create: { studentId: req.id, ...data }, update: data });
        await logActivity({
            action: existed ? "STUDY_SCHEDULE_UPDATE" : "STUDY_SCHEDULE_CREATE",
            userId: requester?.id, subjectUserId: req.id, details: { title, rows: rows.length },
        });
        res.json({ status: 200, success: true, schedule: await schedule(req.id) });
    } catch (error) {
        next(error);
    }
});

router.delete("/students/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        const { count } = await prisma.studySchedule.deleteMany({ where: { studentId: req.id } });
        if (!count) throw new HttpError(404, "Etenemissuunnitelmaa ei löytynyt.");
        await logActivity({ action: "STUDY_SCHEDULE_REMOVE", userId: requester?.id, subjectUserId: req.id });
        res.json({ status: 200, success: true, schedule: null });
    } catch (error) {
        next(error);
    }
});

// The opiskelutodistus is made in the front; who made one for whom is logged.
router.post("/students/:id/certificate", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        await studentOrThrow(req.id);
        await logActivity({ action: "STUDY_CERTIFICATE_PRINT", userId: requester?.id, subjectUserId: req.id });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export const StudyScheduleRouter = router;
