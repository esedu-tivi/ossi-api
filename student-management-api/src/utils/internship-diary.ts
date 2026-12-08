// The internship diary (työpäiväkirja): a workday is a worktime entry of the internship,
// and its description is the diary text. The job supervisor can comment on the workdays.
// Texts are HTML; the user interface sanitizes them when shown.

import { ACCESS_AFTER_END_MS } from "prisma-orm/job-supervisor-session";
import { HttpError } from "../classes/HttpError.js";
import { htmlText } from "./worktime.js";

export const MAX_COMMENT_LENGTH = 5_000;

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
