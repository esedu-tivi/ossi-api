// Worktime entries of a student (issues #59 and #66): an entry is for a chosen project, or
// general study time without a project.

import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";

const TIME_ZONE = "Europe/Helsinki";

/** The calendar day of a moment in Finland, "YYYY-MM-DD". */
export const finnishDate = (date: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/**
 * Weekdays (Monday–Friday) after the day of `last` and before the day of `now`, in Finland.
 * Today is not counted: the student can still log today's work. Holidays are not known.
 */
export function weekdaysBetween(last: Date, now: Date) {
    const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
    const from = day(finnishDate(last));
    const to = day(finnishDate(now));
    let weekdays = 0;
    for (let d = from + 1; d < to; d++) {
        const weekday = new Date(d * 86_400_000).getUTCDay();
        if (weekday !== 0 && weekday !== 6) weekdays++;
    }
    return weekdays;
}

export const durationMinutes = (entry: { startDate: Date, endDate: Date }) =>
    Math.round((entry.endDate.getTime() - entry.startDate.getTime()) / 60_000);

const parseDate = (value: unknown, name: string) => {
    const date = new Date(value as string);
    if (value == null || value === "" || Number.isNaN(date.getTime())) {
        throw new HttpError(400, `Virheellinen ${name}.`);
    }
    return date;
};

/** The longest diary text of a workday, HTML included. */
export const MAX_DIARY_LENGTH = 20_000;

/** The text of HTML without tags, to tell whether something was written. */
export const htmlText = (html: string) =>
    html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ").trim();

/** A day of an internship (työpäiväkirja): the student's own internship, during it. */
async function checkInternshipDay(studentId: number, internshipId: number, startDate: Date) {
    const internship = await prisma.internship.findUnique({
        where: { id: internshipId },
        select: { studentUserId: true, startDate: true, endDate: true },
    });
    if (!internship || internship.studentUserId !== studentId) {
        throw new HttpError(400, "Työpäivän voi kirjata vain omaan harjoittelujaksoon.");
    }
    const day = finnishDate(startDate);
    const first = internship.startDate ? finnishDate(internship.startDate) : null;
    const last = internship.endDate ? finnishDate(internship.endDate) : null;
    if ((first && day < first) || (last && day > last)) {
        const format = (date: Date | null) => date ? date.toLocaleDateString("fi-FI", { timeZone: TIME_ZONE }) : "";
        throw new HttpError(400, `Työpäivän pitää olla harjoittelujakson aikana (${format(internship.startDate)}–${format(internship.endDate)}).`);
    }
}

/**
 * Checks an entry and returns it ready to save. Throws an HttpError when the times are
 * wrong, the entry overlaps another entry of the student, or the project is not open.
 * excludeId: the entry being changed, which does not overlap itself.
 * internshipId: a workday of the internship diary; its description is HTML.
 */
export async function checkWorktimeEntry(studentId: number, projectId: number | null, entry: { startDate?: unknown, endDate?: unknown, description?: unknown }, excludeId?: number, internshipId: number | null = null) {
    const startDate = parseDate(entry.startDate, "aloitusaika");
    const endDate = parseDate(entry.endDate, "lopetusaika");
    if (endDate <= startDate) {
        throw new HttpError(400, "Lopetusajan pitää olla aloitusajan jälkeen.");
    }
    const description = typeof entry.description === "string" ? entry.description.trim() : "";
    if (!(internshipId != null ? htmlText(description) : description)) {
        throw new HttpError(400, "Kirjoita kuvaus siitä, mitä teit.");
    }
    if (description.length > MAX_DIARY_LENGTH) {
        throw new HttpError(400, "Kuvaus on liian pitkä.");
    }

    if (internshipId != null) {
        if (projectId != null) {
            throw new HttpError(400, "Harjoittelujakson työpäivä ei voi kuulua projektiin.");
        }
        await checkInternshipDay(studentId, internshipId, startDate);
    }

    if (projectId != null) {
        const project = await prisma.assignedProjectsForStudent.findUnique({
            where: { studentId_projectId: { studentId, projectId } },
            select: { projectStatus: true },
        });
        if (!project) {
            throw new HttpError(400, "Työaikaa voi kirjata vain omaan, valittuun projektiin.");
        }
        if (project.projectStatus !== "WORKING" && project.projectStatus !== "REJECTED") {
            throw new HttpError(400, "Palautettuun tai hyväksyttyyn projektiin ei voi kirjata työaikaa.");
        }
    }

    const overlapping = await prisma.worktimeEntries.findFirst({
        where: { studentId, startDate: { lt: endDate }, endDate: { gt: startDate }, ...(excludeId !== undefined ? { id: { not: excludeId } } : {}) },
        select: { startDate: true, endDate: true },
    });
    if (overlapping) {
        const day = overlapping.startDate.toLocaleDateString("fi-FI", { timeZone: TIME_ZONE });
        const time = (date: Date) => date.toLocaleTimeString("fi-FI", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });
        throw new HttpError(400, `Kirjaus menee päällekkäin aiemman kirjauksen kanssa (${day} klo ${time(overlapping.startDate)}–${time(overlapping.endDate)}).`);
    }

    return { studentId, projectId, internshipId, startDate, endDate, description };
}

/**
 * An entry of a returned or accepted project stays as it is: it is part of what the teacher
 * reviews. General study time can always be changed.
 */
export async function assertWorktimeEntryEditable(entry: { studentId: number, projectId: number | null, reviewStatus?: string | null }) {
    if (entry.reviewStatus === "APPROVED") {
        throw new HttpError(400, "Työpaikkaohjaajan hyväksymää työpäivää ei voi muuttaa.");
    }
    if (entry.projectId == null) return;
    const project = await prisma.assignedProjectsForStudent.findUnique({
        where: { studentId_projectId: { studentId: entry.studentId, projectId: entry.projectId } },
        select: { projectStatus: true },
    });
    if (project?.projectStatus === "RETURNED" || project?.projectStatus === "ACCEPTED") {
        throw new HttpError(400, "Palautetun tai hyväksytyn projektin työaikaa ei voi muuttaa.");
    }
}

/**
 * The student's internships going on today (in Finland) without a workday for at least
 * `reminderDays` weekdays (työpäiväkirja). Without workdays the weekdays are counted from
 * the first day of the internship, which itself is a workday to write. Today is not counted.
 */
export async function internshipReminders(studentId: number, reminderDays: number, now = new Date()) {
    if (reminderDays <= 0) return [];
    const today = finnishDate(now);
    const internships = await prisma.internship.findMany({
        where: { studentUserId: studentId, startDate: { not: null } },
        select: {
            id: true,
            startDate: true,
            endDate: true,
            workplace: { select: { name: true } },
            worktimeEntries: { select: { endDate: true }, orderBy: { endDate: "desc" }, take: 1 },
        },
    });
    const DAY = 24 * 60 * 60 * 1000;
    return internships
        .filter(internship => finnishDate(internship.startDate!) <= today && (!internship.endDate || finnishDate(internship.endDate) >= today))
        .map(internship => {
            const lastEntryAt = internship.worktimeEntries[0]?.endDate ?? null;
            const countFrom = lastEntryAt ?? new Date(internship.startDate!.getTime() - DAY);
            return {
                internshipId: internship.id,
                workplaceName: internship.workplace?.name ?? null,
                lastEntryAt,
                weekdaysWithoutWorktime: weekdaysBetween(countFrom, now),
            };
        })
        .filter(internship => internship.weekdaysWithoutWorktime >= reminderDays)
        .sort((a, b) => b.weekdaysWithoutWorktime - a.weekdaysWithoutWorktime);
}
