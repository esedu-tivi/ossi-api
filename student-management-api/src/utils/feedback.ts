// Palaute: feedback and bug reports sent by any user. OSSI's repositories are public, so a
// feedback stays in OSSI until an admin has read it; the admin then makes a GitHub issue of it
// (without the sender's name, the text editable first) or closes it.
//
//   GITHUB_FEEDBACK_TOKEN   a token that may create issues in the repository (fine-grained:
//                           Issues read and write). Without it the admin opens GitHub's own
//                           new issue page, filled in, and records the issue's address.
//   GITHUB_FEEDBACK_REPO    owner/name, default esedu-tivi/ossi2.0-front

import prisma, { type FeedbackKind } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { publishNotification } from "../redis.js";

export const FEEDBACK_KINDS: FeedbackKind[] = ["BUG", "IDEA", "OTHER"];
export const KIND_LABELS: Record<FeedbackKind, string> = { BUG: "Bugi", IDEA: "Kehitysidea", OTHER: "Muu palaute" };
/** The repository's labels for a kind. */
export const GITHUB_LABELS: Record<FeedbackKind, string[]> = { BUG: ["bug"], IDEA: ["enhancement"], OTHER: [] };

/** One user sends at most this many in an hour. */
export const HOURLY_LIMIT = 10;

export const feedbackRepo = () => process.env.GITHUB_FEEDBACK_REPO?.trim() || "esedu-tivi/ossi2.0-front";
export const isGitHubConfigured = () => Boolean(process.env.GITHUB_FEEDBACK_TOKEN?.trim());

/** Replaced in tests. */
export const github = { fetch: (url: string, init: RequestInit) => fetch(url, init) };

export interface NewFeedback {
    kind: FeedbackKind
    title: string
    description: string
    pagePath?: string | null
    userAgent?: string | null
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Checks the form; throws a message for the user. */
export function parseFeedback(body: Record<string, unknown>): NewFeedback {
    const kind = body.kind as FeedbackKind;
    if (!FEEDBACK_KINDS.includes(kind)) throw new HttpError(400, "Valitse palautteen tyyppi.");
    const title = text(body.title, 200);
    if (title.length < 3) throw new HttpError(400, "Kirjoita palautteelle otsikko.");
    const description = text(body.description, 5000);
    if (!description) throw new HttpError(400, "Kirjoita palautteen kuvaus.");
    return { kind, title, description, pagePath: text(body.pagePath, 500) || null, userAgent: text(body.userAgent, 500) || null };
}

const select = {
    id: true, kind: true, title: true, description: true, pagePath: true, userAgent: true, status: true,
    issueNumber: true, issueUrl: true, handledAt: true, createdAt: true,
} as const;

const adminSelect = {
    ...select,
    sender: { select: { id: true, firstName: true, lastName: true, scope: true } },
    handledBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

/** The active admins, without the one given. */
async function adminIds(except?: number) {
    const rows = await prisma.teacher.findMany({ where: { role: "ADMIN", users: { archived: { not: true } } }, select: { userId: true } });
    return rows.map(r => r.userId).filter(id => id !== except);
}

function notify(recipients: number[], notification: Record<string, unknown>) {
    if (recipients.length === 0) return;
    try {
        publishNotification({ recipients, notification: { type: "Feedback", ...notification } });
    } catch (error) {
        console.error("Feedback not notified:", error);
    }
}

export async function sendFeedback(senderId: number, input: NewFeedback) {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    if (await prisma.feedback.count({ where: { senderId, createdAt: { gte: since } } }) >= HOURLY_LIMIT) {
        throw new HttpError(429, "Olet lähettänyt paljon palautetta lyhyessä ajassa. Yritä myöhemmin uudelleen.");
    }
    const feedback = await prisma.feedback.create({ data: { ...input, senderId }, select });
    notify(await adminIds(senderId), {
        event: "NEW",
        feedbackId: feedback.id,
        feedbackKind: feedback.kind,
        message: `${KIND_LABELS[feedback.kind]}: ${feedback.title}`,
    });
    return feedback;
}

export const myFeedback = (senderId: number): Promise<object[]> =>
    prisma.feedback.findMany({ where: { senderId }, orderBy: { createdAt: "desc" }, take: 50, select });

export const allFeedback = (): Promise<object[]> =>
    prisma.feedback.findMany({ orderBy: [{ createdAt: "desc" }], take: 500, select: adminSelect });

async function findFeedback(id: number) {
    const feedback = await prisma.feedback.findUnique({ where: { id } });
    if (!feedback) throw new HttpError(404, "Palautetta ei löytynyt.");
    return feedback;
}

/** owner/name#number from a GitHub issue's address, or null. */
export function parseIssueUrl(url: string) {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?$/.exec(url.trim());
    return match ? { url: url.trim().replace(/\/$/, ""), number: Number(match[2]) } : null;
}

function tellSender(feedback: { id: number, senderId: number | null, title: string, kind: FeedbackKind }, handledBy: number, message: string, issueUrl?: string | null) {
    if (!feedback.senderId || feedback.senderId === handledBy) return;
    notify([feedback.senderId], { event: "HANDLED", feedbackId: feedback.id, feedbackKind: feedback.kind, message, issueUrl: issueUrl ?? null });
}

/** Makes a GitHub issue of the feedback with the admin's title and text. */
export async function createIssue(id: number, handledBy: number, issue: { title: string, body: string }) {
    const feedback = await findFeedback(id);
    if (feedback.status === "ISSUE_CREATED") throw new HttpError(409, "Palautteesta on jo tehty issue.");
    if (!isGitHubConfigured()) throw new HttpError(503, "GitHub-yhteyttä ei ole määritetty (GITHUB_FEEDBACK_TOKEN).");
    const title = text(issue.title, 256);
    const body = text(issue.body, 60000);
    if (!title) throw new HttpError(400, "Kirjoita issuelle otsikko.");

    const response = await github.fetch(`https://api.github.com/repos/${feedbackRepo()}/issues`, {
        method: "POST",
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${process.env.GITHUB_FEEDBACK_TOKEN!.trim()}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "User-Agent": "OSSI",
        },
        body: JSON.stringify({ title, body, labels: GITHUB_LABELS[feedback.kind] }),
    });
    if (!response.ok) {
        console.error("GitHub issue not created:", response.status, await response.text().catch(() => ""));
        throw new HttpError(502, `GitHub ei hyväksynyt issueta (${response.status}). Tarkista GITHUB_FEEDBACK_TOKEN ja sen oikeudet.`);
    }
    const created = await response.json() as { number: number, html_url: string };
    const updated = await prisma.feedback.update({
        where: { id },
        data: { status: "ISSUE_CREATED", issueNumber: created.number, issueUrl: created.html_url, handledById: handledBy, handledAt: new Date() },
        select: adminSelect,
    });
    tellSender(feedback, handledBy, `Palautteestasi "${feedback.title}" tehtiin kehitystehtävä #${created.number}.`, created.html_url);
    return updated;
}

/** Handled without the API: closed, or with the address of an issue the admin made in GitHub. */
export async function closeFeedback(id: number, handledBy: number, issueUrl?: unknown) {
    const feedback = await findFeedback(id);
    let issue = null;
    if (typeof issueUrl === "string" && issueUrl.trim()) {
        issue = parseIssueUrl(issueUrl);
        if (!issue) throw new HttpError(400, "Anna GitHub-issuen osoite, esim. https://github.com/esedu-tivi/ossi2.0-front/issues/12.");
    }
    const updated = await prisma.feedback.update({
        where: { id },
        data: { status: issue ? "ISSUE_CREATED" : "CLOSED", issueNumber: issue?.number ?? null, issueUrl: issue?.url ?? null, handledById: handledBy, handledAt: new Date() },
        select: adminSelect,
    });
    tellSender(feedback, handledBy, issue
        ? `Palautteestasi "${feedback.title}" tehtiin kehitystehtävä #${issue.number}.`
        : `Palautteesi "${feedback.title}" on käsitelty. Kiitos!`, issue?.url);
    return updated;
}

export async function reopenFeedback(id: number) {
    await findFeedback(id);
    return prisma.feedback.update({
        where: { id },
        data: { status: "NEW", issueNumber: null, issueUrl: null, handledById: null, handledAt: null },
        select: adminSelect,
    });
}
