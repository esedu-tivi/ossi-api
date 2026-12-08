// A student's worktime entries, general study time included, and the reminder of open
// projects without worktime (issue #66).
//
//   GET /worktime/students/:id/entries?from=&to=&projectId=&general=&internshipId=
//                                                                      entries, newest first; a workday
//                                                                      of an internship has its diary
//                                                                      comments and review
//   GET /worktime/students/:id/reminders                               open projects without worktime, and
//                                                                      internships going on without workdays
//   PUT /worktime/students/:id/reminder-days   { days }                the student's reminder limit (teacher)

import express from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { assertCanActForStudent, getRequester } from "../utils/requester.js";
import { durationMinutes, internshipReminders, weekdaysBetween } from "../utils/worktime.js";
import { diaryCommentInclude, reviewedBySelect, toDiaryComment, toWorkdayReview } from "../utils/internship-diary.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

const optionalDate = (value: unknown, name: string) => {
    if (value === undefined || value === "") return undefined;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new HttpError(400, `Virheellinen ${name}.`);
    return date;
};

async function findStudent(req: RequestWithId) {
    assertCanActForStudent(getRequester(req), req.id);
    const student = await prisma.student.findUnique({ where: { userId: req.id }, select: { userId: true, worktimeReminderDays: true } });
    if (!student) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
    return student;
}

router.get("/students/:id/entries", parseId, async (req: RequestWithId, res, next) => {
    try {
        const student = await findStudent(req);
        const from = optionalDate(req.query.from, "alkupäivä");
        const to = optionalDate(req.query.to, "loppupäivä");
        const general = req.query.general === "true" || req.query.general === "1";
        const projectId = req.query.projectId ? Number(req.query.projectId) : undefined;
        if (projectId !== undefined && !Number.isInteger(projectId)) throw new HttpError(400, "Virheellinen projekti.");
        const internshipId = req.query.internshipId ? Number(req.query.internshipId) : undefined;
        if (internshipId !== undefined && !Number.isInteger(internshipId)) throw new HttpError(400, "Virheellinen harjoittelujakso.");

        const entries = await prisma.worktimeEntries.findMany({
            where: {
                studentId: student.userId,
                // Entries that started in the period.
                ...(from || to ? { startDate: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
                // General study time: neither a project nor an internship.
                ...(general ? { projectId: null, internshipId: null } : projectId !== undefined ? { projectId } : {}),
                ...(internshipId !== undefined ? { internshipId } : {}),
            },
            include: {
                AssignedProjectsForStudent: { select: { qualificationProjects: { select: { id: true, name: true } } } },
                internship: { select: { id: true, workplace: { select: { name: true } } } },
                diaryComments: diaryCommentInclude,
                reviewedBy: reviewedBySelect,
            },
            orderBy: { startDate: "desc" },
        });

        const rows = entries.map(({ AssignedProjectsForStudent, internship, diaryComments, reviewedBy, ...entry }) => ({
            ...entry,
            ...toWorkdayReview({ ...entry, reviewedBy }),
            durationMinutes: durationMinutes(entry),
            project: AssignedProjectsForStudent?.qualificationProjects ?? null,
            internship: internship ? { id: internship.id, workplaceName: internship.workplace?.name ?? null } : null,
            comments: diaryComments.map(toDiaryComment),
        }));
        res.json({
            status: 200,
            success: true,
            entries: rows,
            totalMinutes: rows.reduce((sum, entry) => sum + entry.durationMinutes, 0),
        });
    } catch (error) {
        next(error);
    }
});

router.get("/students/:id/reminders", parseId, async (req: RequestWithId, res, next) => {
    try {
        const student = await findStudent(req);
        const reminderDays = student.worktimeReminderDays ?? 0;
        if (reminderDays <= 0) {
            return res.json({ status: 200, success: true, reminderDays, projects: [], internships: [] });
        }

        const openProjects = await prisma.assignedProjectsForStudent.findMany({
            where: { studentId: student.userId, projectStatus: { in: ["WORKING", "REJECTED"] } },
            select: {
                projectId: true,
                startDate: true,
                qualificationProjects: { select: { name: true } },
                worktimeEntries: { select: { endDate: true }, orderBy: { endDate: "desc" }, take: 1 },
            },
        });
        const now = new Date();
        const projects = openProjects
            .map(project => {
                const lastEntryAt = project.worktimeEntries[0]?.endDate ?? null;
                return {
                    projectId: project.projectId,
                    name: project.qualificationProjects.name,
                    lastEntryAt,
                    weekdaysWithoutWorktime: weekdaysBetween(lastEntryAt ?? project.startDate, now),
                };
            })
            .filter(project => project.weekdaysWithoutWorktime >= reminderDays)
            .sort((a, b) => b.weekdaysWithoutWorktime - a.weekdaysWithoutWorktime);

        const internships = await internshipReminders(student.userId, reminderDays, now);

        res.json({ status: 200, success: true, reminderDays, projects, internships });
    } catch (error) {
        next(error);
    }
});

router.put("/students/:id/reminder-days", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = getRequester(req);
        if (requester && requester.type !== "TEACHER") {
            throw new HttpError(403, "Vain opettaja voi muuttaa muistutuksen asetusta.");
        }
        const days = req.body?.days;
        if (days !== null && (!Number.isInteger(days) || days < 0 || days > 30)) {
            throw new HttpError(400, "Arkipäivien määrän pitää olla 0–30, tai tyhjä.");
        }
        const student = await prisma.student.update({
            where: { userId: req.id },
            data: { worktimeReminderDays: days },
            select: { worktimeReminderDays: true },
        });
        res.json({ status: 200, success: true, reminderDays: student.worktimeReminderDays });
    } catch (error) {
        next(error);
    }
});

export { router as WorktimeRouter };
