// A student's vastuuohjaaja (advisor) and HOKS discussions (see utils/advisor.ts). For staff:
// every approved role may set them, as in the HOKS (teacher-roles.ts); not students.
//
//   GET    /advising/students/:id                            the student's advisor, latest login,
//                                                            absence limit and HOKS discussions
//   PUT    /advising/students/:id/advisor                    { advisorId } (null removes)
//   PUT    /advising/students/:id/inactivity-days            { days } 0–365, 0 = not told
//   POST   /advising/students/:id/hoks-discussions           { date: "YYYY-MM-DD" }
//   DELETE /advising/students/:id/hoks-discussions/:discussionId
//   PUT    /advising/groups/:id/advisor                      { advisorId } for every student of the group
//   GET    /advising/advisees                                the requester's own advisees (?teacherId
//                                                            from inside the system)

import express, { type Request } from "express";
import prisma from "prisma-orm";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import type { RequestWithId } from "../types.js";
import { DEFAULT_INACTIVITY_DAYS, MAX_INACTIVITY_DAYS, hoksDueAt } from "../utils/advisor.js";

const router = express.Router();

/** Staff only: students and job supervisors are refused; a request from inside the system is let through. */
function staff(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta voi hallita vastuuohjausta.");
    return requester;
}

const person = { select: { id: true, firstName: true, lastName: true } } as const;

async function studentOrThrow(id: number) {
    const student = await prisma.student.findUnique({ where: { userId: id }, select: { userId: true } });
    if (!student) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
    return student;
}

/** The advisor given: an approved, non-archived staff member; null removes. */
async function advisorOrNull(value: unknown) {
    if (value === null || value === undefined || value === "") return null;
    const id = Number(value);
    if (!Number.isInteger(id)) throw new HttpError(400, "Virheellinen vastuuohjaaja.");
    const teacher = await prisma.teacher.findUnique({ where: { userId: id }, select: { role: true, users: { select: { archived: true } } } });
    if (!teacher || teacher.role === "PENDING" || teacher.users.archived) throw new HttpError(400, "Vastuuohjaajaksi voi valita vain hyväksytyn henkilökunnan jäsenen.");
    return id;
}

/** A day "YYYY-MM-DD", not in the future (Finnish time) nor before 2000. */
function discussionDate(value: unknown) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, "Anna päivämäärä muodossa VVVV-KK-PP.");
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new HttpError(400, "Virheellinen päivämäärä.");
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" });
    if (value > today) throw new HttpError(400, "HOKS-keskustelun päivä ei voi olla tulevaisuudessa.");
    if (value < "2000-01-01") throw new HttpError(400, "Virheellinen päivämäärä.");
    return date;
}

async function advising(studentId: number) {
    const student = await prisma.student.findUniqueOrThrow({
        where: { userId: studentId },
        select: {
            advisorAssignedAt: true, inactivityAlertDays: true,
            advisor: { select: { users: person } },
            users: { select: { lastLoginAt: true } },
            hoksDiscussions: { orderBy: [{ date: "desc" }, { id: "desc" }], select: { id: true, date: true, createdAt: true, recordedBy: person } },
        },
    });
    const due = hoksDueAt(student.hoksDiscussions[0]?.date ?? null, student.advisorAssignedAt);
    return {
        studentId,
        advisor: student.advisor?.users ?? null,
        advisorAssignedAt: student.advisorAssignedAt,
        inactivityAlertDays: student.inactivityAlertDays ?? 0,
        lastLoginAt: student.users.lastLoginAt,
        hoksDiscussions: student.hoksDiscussions.map(d => ({ ...d, date: d.date.toISOString().slice(0, 10) })),
        hoksDueAt: student.advisor ? due : null,
    };
}

router.get("/students/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        staff(req);
        await studentOrThrow(req.id);
        res.json({ status: 200, success: true, advising: await advising(req.id) });
    } catch (error) {
        next(error);
    }
});

router.put("/students/:id/advisor", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        await studentOrThrow(req.id);
        const advisorId = await advisorOrNull(req.body?.advisorId);
        const current = await prisma.student.findUniqueOrThrow({ where: { userId: req.id }, select: { advisorId: true } });
        if (current.advisorId !== advisorId) {
            await prisma.student.update({ where: { userId: req.id }, data: { advisorId, advisorAssignedAt: advisorId ? new Date() : null } });
            await logActivity({ action: "ADVISOR_SET", userId: requester?.id, subjectUserId: req.id, details: { advisorId } });
        }
        res.json({ status: 200, success: true, advising: await advising(req.id) });
    } catch (error) {
        next(error);
    }
});

router.put("/students/:id/inactivity-days", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        await studentOrThrow(req.id);
        const days = Number(req.body?.days ?? DEFAULT_INACTIVITY_DAYS);
        if (!Number.isInteger(days) || days < 0 || days > MAX_INACTIVITY_DAYS) throw new HttpError(400, `Anna päivien määrä 0–${MAX_INACTIVITY_DAYS} (0 = ei ilmoitusta).`);
        await prisma.student.update({ where: { userId: req.id }, data: { inactivityAlertDays: days } });
        await logActivity({ action: "ADVISOR_INACTIVITY_DAYS", userId: requester?.id, subjectUserId: req.id, details: { days } });
        res.json({ status: 200, success: true, advising: await advising(req.id) });
    } catch (error) {
        next(error);
    }
});

router.post("/students/:id/hoks-discussions", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        await studentOrThrow(req.id);
        const date = discussionDate(req.body?.date);
        await prisma.hoksDiscussion.create({ data: { studentId: req.id, date, recordedById: requester?.id ?? null } });
        await logActivity({ action: "HOKS_DISCUSSION_ADD", userId: requester?.id, subjectUserId: req.id, details: { date: req.body.date } });
        res.json({ status: 200, success: true, advising: await advising(req.id) });
    } catch (error) {
        next(error);
    }
});

router.delete("/students/:id/hoks-discussions/:discussionId", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        const discussion = await prisma.hoksDiscussion.findFirst({ where: { id: Number((req.params as Record<string, string>).discussionId) || -1, studentId: req.id } });
        if (!discussion) throw new HttpError(404, "Keskustelua ei löytynyt.");
        await prisma.hoksDiscussion.delete({ where: { id: discussion.id } });
        await logActivity({ action: "HOKS_DISCUSSION_REMOVE", userId: requester?.id, subjectUserId: req.id, details: { date: discussion.date.toISOString().slice(0, 10) } });
        res.json({ status: 200, success: true, advising: await advising(req.id) });
    } catch (error) {
        next(error);
    }
});

router.put("/groups/:id/advisor", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        const group = await prisma.studentGroup.findUnique({ where: { id: req.id }, select: { students: { select: { userId: true, advisorId: true } } } });
        if (!group) throw new HttpError(404, "Ryhmää ei löytynyt.");
        const advisorId = await advisorOrNull(req.body?.advisorId);
        const changed = group.students.filter(s => s.advisorId !== advisorId).map(s => s.userId);
        if (changed.length) {
            await prisma.student.updateMany({ where: { userId: { in: changed } }, data: { advisorId, advisorAssignedAt: advisorId ? new Date() : null } });
            await logActivity(changed.map(id => ({ action: "ADVISOR_SET" as const, userId: requester?.id, subjectUserId: id, details: { advisorId, groupId: req.id } })));
        }
        res.json({ status: 200, success: true, changed: changed.length, students: group.students.length });
    } catch (error) {
        next(error);
    }
});

router.get("/advisees", async (req, res, next) => {
    try {
        const requester = staff(req);
        const teacherId = requester?.id ?? Number(req.query.teacherId);
        if (!Number.isInteger(teacherId)) throw new HttpError(400, "Opettaja puuttuu.");
        const students = await prisma.student.findMany({
            where: { advisorId: teacherId, users: { archived: { not: true } } },
            select: {
                userId: true, advisorAssignedAt: true, inactivityAlertDays: true,
                users: { select: { firstName: true, lastName: true, lastLoginAt: true } },
                group: { select: { groupName: true } },
                hoksDiscussions: { orderBy: { date: "desc" }, take: 1, select: { date: true } },
            },
            orderBy: [{ users: { lastName: "asc" } }, { users: { firstName: "asc" } }],
        });
        const now = new Date();
        res.json({
            status: 200, success: true,
            advisees: students.map(s => {
                const last = s.hoksDiscussions[0]?.date ?? null;
                const due = hoksDueAt(last, s.advisorAssignedAt);
                const since = s.users.lastLoginAt ?? s.advisorAssignedAt;
                const limit = s.inactivityAlertDays ?? 0;
                return {
                    studentId: s.userId,
                    firstName: s.users.firstName,
                    lastName: s.users.lastName,
                    groupName: s.group?.groupName ?? null,
                    lastLoginAt: s.users.lastLoginAt,
                    inactivityAlertDays: limit,
                    inactive: Boolean(limit > 0 && since && now.getTime() - since.getTime() >= limit * 24 * 60 * 60 * 1000),
                    lastHoksDiscussion: last ? last.toISOString().slice(0, 10) : null,
                    hoksDueAt: due,
                    hoksOverdue: Boolean(due && due <= now),
                };
            }),
        });
    } catch (error) {
        next(error);
    }
});

export const AdvisingRouter = router;
