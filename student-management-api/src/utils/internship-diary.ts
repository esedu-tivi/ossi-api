// The internship diary (työpäiväkirja): a workday is a worktime entry of the internship,
// and its description is the diary text. The job supervisor can comment on the workdays
// and approve or reject them. Texts are HTML; the user interface sanitizes them when shown.

import { ACCESS_AFTER_END_MS } from "prisma-orm/job-supervisor-session";
import { HttpError } from "../classes/HttpError.js";
import { htmlText } from "./worktime.js";

export const MAX_COMMENT_LENGTH = 5_000;
/** At most this many workdays are approved at once. */
export const MAX_APPROVE_ALL = 1_000;

export const REVIEW_STATUSES = ["APPROVED", "REJECTED"] as const;
export type ReviewStatus = typeof REVIEW_STATUSES[number];

/** The decision asked for: approved, rejected, or null to undo the decision. */
export function parseReviewStatus(value: unknown): ReviewStatus | null {
    if (value === null) return null;
    if (typeof value === "string" && (REVIEW_STATUSES as readonly string[]).includes(value)) return value as ReviewStatus;
    throw new HttpError(400, "Virheellinen hyväksyntä.");
}

/** Who reviewed a workday, for the select of an entry. */
export const reviewedBySelect = { select: { id: true, firstName: true, lastName: true } };

/** The review of a workday: null fields when not reviewed yet. */
export const toWorkdayReview = (entry: {
    reviewStatus: ReviewStatus | null, reviewedAt: Date | null,
    reviewedBy?: { id: number, firstName: string, lastName: string } | null,
}) => ({
    reviewStatus: entry.reviewStatus,
    reviewedAt: entry.reviewedAt,
    reviewedBy: entry.reviewedBy ?? null,
});

/** The comments of an entry, oldest first, with their writer. */
export const diaryCommentInclude = {
    orderBy: { createdAt: "asc" as const },
    include: { author: { select: { id: true, firstName: true, lastName: true } } },
};

export const toDiaryComment = (comment: {
    id: number, content: string, createdAt: Date, updatedAt: Date,
    author: { id: number, firstName: string, lastName: string } | null,
}) => ({
    id: comment.id,
    content: comment.content,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    author: comment.author,
});

/** The text of a comment, or a 400 when it is empty or too long. */
export function checkCommentContent(value: unknown) {
    const content = typeof value === "string" ? value.trim() : "";
    if (!htmlText(content)) throw new HttpError(400, "Kirjoita kommentti.");
    if (content.length > MAX_COMMENT_LENGTH) throw new HttpError(400, "Kommentti on liian pitkä.");
    return content;
}

/**
 * The internships the job supervisor sees now: theirs, going on or ended at most 14 days
 * ago (as the login allows). One that has not started yet is shown too.
 */
export const supervisorInternshipsWhere = (userId: number, now = new Date()) => ({
    jobSupervisorUserId: userId,
    OR: [{ endDate: null }, { endDate: { gt: new Date(now.getTime() - ACCESS_AFTER_END_MS) } }],
});

const TIME_ZONE = "Europe/Helsinki";

/**
 * The notification the student gets when the job supervisor comments on a workday, or
 * rejects it with a reason (a comment). Only who and which day: the comment itself is
 * read on the diary page.
 */
export const diaryCommentNotification = (comment: {
    studentId: number, internshipId: number, entryId: number, entryDate: Date,
    supervisor: { firstName: string, lastName: string }, workplaceName: string | null,
    rejected?: boolean,
}) => {
    const supervisorName = `${comment.supervisor.firstName} ${comment.supervisor.lastName}`;
    const day = comment.entryDate.toLocaleDateString("fi-FI", { timeZone: TIME_ZONE });
    return {
        recipients: [comment.studentId],
        notification: {
            type: "DiaryComment",
            internshipId: comment.internshipId,
            entryId: comment.entryId,
            entryDate: comment.entryDate,
            supervisorName,
            workplaceName: comment.workplaceName,
            message: comment.rejected
                ? `Työpaikkaohjaaja ${supervisorName} hylkäsi työpäiväsi ${day}. Katso syy työpäiväkirjasta.`
                : `Työpaikkaohjaaja ${supervisorName} kommentoi työpäivääsi ${day}.`,
        },
    };
};
