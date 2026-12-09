// Job supervisor access (harjoittelujakso). A job supervisor has no Microsoft account:
//
// - A teacher sends a one-time link to the supervisor's email (valid 7 days).
// - Opening the link starts a session of 7 days. The session ends earlier when the
//   supervisor's internships are over: 14 days after the last one ends.
// - After the session the supervisor asks for a one-time code by email (valid 15 min,
//   5 tries) and gets a new session with it.
// - A teacher can end the sessions; old links, codes and tokens then give no access.
//
// Only an unrevoked, unexpired session in the database gives access: the services check
// it on every request, not only the token.

import crypto from "node:crypto";
import prisma from "./index.js";
import { enumUsersScope } from "./generated/prisma/enums.js";

const DAY = 24 * 60 * 60 * 1000;

export const LINK_VALID_MS = 7 * DAY;
export const SESSION_MS = 7 * DAY;
/** How long after the end of the last internship the supervisor still sees it. */
export const ACCESS_AFTER_END_MS = 14 * DAY;
export const CODE_VALID_MS = 15 * 60 * 1000;
export const CODE_MAX_ATTEMPTS = 5;
/** A new code is not sent more often than this. */
export const CODE_RESEND_MS = 60 * 1000;

export type SessionMethod = "link" | "code";

const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** The active (not archived) job supervisor with the email, or null. */
export async function findJobSupervisorByEmail(email: string) {
    const user = await prisma.user.findFirst({
        where: { email: { equals: normalizeEmail(email), mode: "insensitive" }, scope: enumUsersScope.JOB_SUPERVISOR },
    });
    return user && !user.archived ? user : null;
}

/**
 * Until when the supervisor may see their internships, or null when not now: there is no
 * internship, or the last one ended over 14 days ago. An internship without an end date
 * is open, and so is one that has not started yet.
 */
export async function jobSupervisorAccessUntil(userId: number, now = new Date()): Promise<Date | null> {
    const internships = await prisma.internship.findMany({
        where: { jobSupervisorUserId: userId },
        select: { endDate: true },
    });
    if (internships.length === 0) return null;
    if (internships.some(internship => !internship.endDate)) return new Date(now.getTime() + SESSION_MS);

    const lastEnd = Math.max(...internships.map(internship => internship.endDate!.getTime()));
    const until = new Date(lastEnd + ACCESS_AFTER_END_MS);
    return until > now ? until : null;
}

/** Starts a session, or returns null when the supervisor has no access now. */
export async function startJobSupervisorSession(userId: number, method: SessionMethod, now = new Date()) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.archived || user.scope !== enumUsersScope.JOB_SUPERVISOR) return null;

    const accessUntil = await jobSupervisorAccessUntil(userId, now);
    if (!accessUntil) return null;

    const expiresAt = new Date(Math.min(now.getTime() + SESSION_MS, accessUntil.getTime()));
    const session = await prisma.jobSupervisorSession.create({
        data: { userId, method, createdAt: now, expiresAt },
    });
    return { user, session };
}

/** The session if it still gives access to the supervisor, otherwise null. */
export async function findActiveJobSupervisorSession(sessionId: string, userId: number, now = new Date()) {
    const session = await prisma.jobSupervisorSession.findUnique({
        where: { id: sessionId },
        include: { user: true },
    });
    if (!session || session.userId !== userId) return null;
    if (session.revokedAt || session.expiresAt <= now) return null;
    if (session.user.archived || session.user.scope !== enumUsersScope.JOB_SUPERVISOR) return null;
    return session;
}

/** Ends the supervisor's sessions and removes the unused link and code. */
export async function revokeJobSupervisorAccess(userId: number, now = new Date()) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return 0;
    const { count } = await prisma.jobSupervisorSession.updateMany({
        where: { userId, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
    });
    const email = normalizeEmail(user.email);
    await prisma.magicLinkToken.deleteMany({ where: { email } });
    await prisma.jobSupervisorLoginCode.deleteMany({ where: { email } });
    return count;
}

const hashCode = (email: string, code: string) =>
    crypto.createHash("sha256").update(`${normalizeEmail(email)}:${code}`).digest("hex");

/**
 * A new six-digit code for the supervisor, replacing an earlier one. Returns null when a
 * code was sent less than a minute ago.
 */
export async function createJobSupervisorLoginCode(email: string, now = new Date()) {
    const key = normalizeEmail(email);
    const previous = await prisma.jobSupervisorLoginCode.findUnique({ where: { email: key } });
    if (previous && now.getTime() - previous.createdAt.getTime() < CODE_RESEND_MS) return null;

    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    const data = { codeHash: hashCode(key, code), expiresAt: new Date(now.getTime() + CODE_VALID_MS), attempts: 0, createdAt: now };
    await prisma.jobSupervisorLoginCode.upsert({ where: { email: key }, update: data, create: { email: key, ...data } });
    return code;
}

/**
 * Checks a code. A right code is used up; so is the code after 5 wrong tries.
 */
export async function useJobSupervisorLoginCode(email: string, code: string, now = new Date()) {
    const key = normalizeEmail(email);
    const record = await prisma.jobSupervisorLoginCode.findUnique({ where: { email: key } });
    if (!record) return false;
    if (record.expiresAt <= now || record.attempts >= CODE_MAX_ATTEMPTS) {
        await prisma.jobSupervisorLoginCode.deleteMany({ where: { email: key } });
        return false;
    }

    const given = Buffer.from(hashCode(key, code.trim()));
    const stored = Buffer.from(record.codeHash);
    if (given.length === stored.length && crypto.timingSafeEqual(given, stored)) {
        await prisma.jobSupervisorLoginCode.deleteMany({ where: { email: key } });
        return true;
    }

    const attempts = record.attempts + 1;
    if (attempts >= CODE_MAX_ATTEMPTS) {
        await prisma.jobSupervisorLoginCode.deleteMany({ where: { email: key } });
    } else {
        await prisma.jobSupervisorLoginCode.update({ where: { email: key }, data: { attempts } });
    }
    return false;
}
