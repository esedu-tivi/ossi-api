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

/**
 * Checks an entry and returns it ready to save. Throws an HttpError when the times are
 * wrong, the entry overlaps another entry of the student, or the project is not open.
 * excludeId: the entry being changed, which does not overlap itself.
 */
export async function checkWorktimeEntry(studentId: number, projectId: number | null, entry: { startDate?: unknown, endDate?: unknown, description?: unknown }, excludeId?: number) {
    const startDate = parseDate(entry.startDate, "aloitusaika");
    const endDate = parseDate(entry.endDate, "lopetusaika");
    if (endDate <= startDate) {
        throw new HttpError(400, "Lopetusajan pitää olla aloitusajan jälkeen.");
    }
    const description = typeof entry.description === "string" ? entry.description.trim() : "";
    if (!description) {
        throw new HttpError(400, "Kirjoita kuvaus siitä, mitä teit.");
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

    return { studentId, projectId, startDate, endDate, description };
}

/**
 * An entry of a returned or accepted project stays as it is: it is part of what the teacher
 * reviews. General study time can always be changed.
 */
export async function assertWorktimeEntryEditable(entry: { studentId: number, projectId: number | null }) {
    if (entry.projectId == null) return;
    const project = await prisma.assignedProjectsForStudent.findUnique({
        where: { studentId_projectId: { studentId: entry.studentId, projectId: entry.projectId } },
        select: { projectStatus: true },
    });
    if (project?.projectStatus === "RETURNED" || project?.projectStatus === "ACCEPTED") {
        throw new HttpError(400, "Palautetun tai hyväksytyn projektin työaikaa ei voi muuttaa.");
    }
}
