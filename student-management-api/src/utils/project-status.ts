// Status changes of a student's project (issue #58):
//
//   WORKING  → RETURNED   the student returns the project for review
//   REJECTED → RETURNED   the student returns the corrected project again
//   RETURNED → WORKING    the student cancels the return (before a teacher has reviewed it)
//   RETURNED → ACCEPTED   a teacher accepts it
//   RETURNED → REJECTED   a teacher returns it for corrections, with feedback
//
// Returning needs a report and at least one worktime entry. Returning sets returnedAt;
// a review sets reviewedAt and the reviewing teacher.

import type { AssignedProjectsForStudent } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import type { Requester } from "./requester.js";

export type ProjectStatus = "WORKING" | "RETURNED" | "ACCEPTED" | "REJECTED";

/** The student can no longer change a returned or accepted project. */
export const isLockedForStudent = (status: ProjectStatus | null) => status === "RETURNED" || status === "ACCEPTED";

/** The text has content: words, or an image or embed. */
export const hasContent = (html: string | null | undefined) =>
    !!html && (/<(img|iframe)\b/i.test(html) || html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() !== "");

/**
 * Checks a status change and returns the fields to save with it. Throws an HttpError
 * when the change is not allowed.
 */
export function statusChange(
    current: Pick<AssignedProjectsForStudent, "projectStatus" | "projectReport" | "teacherComment">,
    next: ProjectStatus,
    options: { requester: Requester | null, report?: string, teacherComment?: string, worktimeEntries: number, projectType?: string },
) {
    const from = current.projectStatus ?? "WORKING";
    const isStudent = options.requester?.type === "STUDENT";

    if (next === "RETURNED") {
        // A quick test is accepted by answering it (issue #82), not returned for review.
        if (options.projectType === "QUICK_TEST" || options.projectType === "TEST") {
            throw new HttpError(400, options.projectType === "TEST"
                ? "Testi palautetaan vastaamalla kysymyksiin."
                : "Pikatesti hyväksytään vastaamalla kysymyksiin, ei palauttamalla.");
        }
        // An external task is checked by another system (#85).
        if (options.projectType === "EXTERNAL") {
            throw new HttpError(400, "Ulkoinen tehtävä tarkistetaan toisessa järjestelmässä, eikä sitä palauteta OSSIssa.");
        }
        if (from !== "WORKING" && from !== "REJECTED") {
            throw new HttpError(400, from === "RETURNED" ? "Projekti on jo palautettu." : "Hyväksyttyä projektia ei voi palauttaa.");
        }
        if (!hasContent(options.report ?? current.projectReport)) {
            throw new HttpError(400, "Kirjoita raportti ennen projektin palautusta.");
        }
        if (options.worktimeEntries === 0) {
            throw new HttpError(400, "Kirjaa projektiin työaikaa ennen palautusta.");
        }
        return { projectStatus: next, returnedAt: new Date() };
    }

    if (next === "ACCEPTED" || next === "REJECTED") {
        if (isStudent) {
            throw new HttpError(403, "Opiskelija ei voi hyväksyä tai hylätä projektia.");
        }
        if (from !== "RETURNED") {
            throw new HttpError(400, "Vain palautetun projektin voi hyväksyä tai palauttaa korjattavaksi.");
        }
        if (next === "REJECTED" && !hasContent(options.teacherComment)) {
            throw new HttpError(400, "Kirjoita palaute, kun palautat projektin korjattavaksi.");
        }
        const reviewedById = options.requester?.type === "TEACHER" ? options.requester.id : null;
        return { projectStatus: next, reviewedAt: new Date(), reviewedById };
    }

    if (next === "WORKING") {
        if (from !== "RETURNED") {
            throw new HttpError(400, from === "ACCEPTED"
                ? "Hyväksyttyä projektia ei voi palauttaa työn alle."
                : "Vain palautetun projektin palautuksen voi perua.");
        }
        return { projectStatus: next, returnedAt: null };
    }

    throw new HttpError(400, "Tuntematon projektin tila.");
}

const reviewMessage = (status: ProjectStatus, acknowledged = 0) =>
    status !== "ACCEPTED" ? "Projekti on palautettu korjattavaksi"
        : acknowledged > 0 ? `Projektin palautus on hyväksytty. Kuitattu ${acknowledged} ${acknowledged === 1 ? "osaaminen" : "osaamista"}.`
            : "Projektin palautus on hyväksytty";

/** The notification the student gets of a review, with the osaamiset acknowledged with it (#62). */
export const reviewNotification = (studentId: number, projectId: number, status: ProjectStatus, teacherComment: string | null, acknowledged = 0) => ({
    recipients: [studentId],
    notification: {
        type: "ProjectStatusChange",
        projectId,
        status,
        message: reviewMessage(status, acknowledged),
        teacherComment,
    },
});
