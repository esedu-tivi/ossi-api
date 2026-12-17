// The activity log (#93): who did what and when. The services write an entry after the
// action itself has succeeded. Writing never fails the action: an error is only written
// to the service's own log.
//
// Do not put content in the details (plans, reports, answers, feedback): only what tells
// what happened, e.g. a status, a score or the ids of osaamiset.

import prisma from "./index.js";

export const ACTIVITY_ACTIONS = [
    // auth-api
    "LOGIN",
    "FIRST_LOGIN",
    "LOGIN_FAILED",
    // Job supervisors (harjoittelujakso)
    "JOB_SUPERVISOR_LINK_SENT",
    "JOB_SUPERVISOR_ACCESS_REVOKE",
    // Projects
    "PROJECT_START",
    "PROJECT_CANCEL",
    "PROJECT_RETURN",
    "PROJECT_RETURN_CANCEL",
    "PROJECT_ACCEPT",
    "PROJECT_REJECT",
    /** A teacher marked projects done before OSSI 2 (e.g. in the old OSSI) without a return. */
    "PROJECT_MARK_DONE",
    // Tests, group works and external tasks
    "QUIZ_ATTEMPT",
    "TEAM_JOIN",
    "TEAM_LEAVE",
    "EXTERNAL_RESULT",
    // Osaamiset and HOKS
    "COMPETENCE_ACKNOWLEDGE",
    "COMPETENCE_ACKNOWLEDGE_CANCEL",
    "HOKS_UNIT_ADD",
    "HOKS_UNIT_REMOVE",
    "HOKS_COMPLETION_CHANGE",
    // External services (Ylläpito > Ulkoiset palvelut)
    "EXTERNAL_SERVICE_ADD",
    "EXTERNAL_SERVICE_UPDATE",
    "EXTERNAL_SERVICE_REMOVE",
    // Mallioppilaat (sample students)
    "SAMPLE_STUDENT_OPEN",
    "SAMPLE_STUDENT_RESET",
    // Palaute (feedback)
    "FEEDBACK_ISSUE",
    "FEEDBACK_CLOSE",
    "ADVISOR_SET",
    "ADVISOR_INACTIVITY_DAYS",
    "HOKS_DISCUSSION_ADD",
    "HOKS_DISCUSSION_REMOVE",
    "STUDY_SCHEDULE_CREATE",
    "STUDY_SCHEDULE_UPDATE",
    "STUDY_SCHEDULE_REMOVE",
    "STUDY_CERTIFICATE_PRINT",
    "DEMO_DEADLINE_CHANGE",
    // Staff
    "STAFF_APPROVE",
    "STAFF_ROLE_CHANGE",
    "STAFF_ARCHIVE",
    "STAFF_RESTORE",
    // Views opened, logged by the user interface
    "PROJECT_VIEW",
    "THEME_VIEW",
    // A job supervisor opened a student's internship (logged by SMA)
    "INTERNSHIP_VIEW",
    // A job supervisor approved, rejected or undid the review of workdays (logged by SMA)
    "INTERNSHIP_WORKDAY_REVIEW",
    // A job supervisor marked or commented on an osaaminen of the internship (logged by SMA)
    "INTERNSHIP_COMPETENCE_OBSERVATION",
] as const;

export type ActivityAction = typeof ACTIVITY_ACTIONS[number];

/** The views the user interface may log. */
export const VIEW_ACTIONS: ActivityAction[] = ["PROJECT_VIEW", "THEME_VIEW"];

export interface ActivityEntry {
    action: ActivityAction
    /** Who did it; null for the system. */
    userId?: number | null
    /** The user it concerns, e.g. the student of the project. */
    subjectUserId?: number | null
    projectId?: number | null
    partId?: number | null
    details?: Record<string, unknown> | null
}

/** Writes entries to the activity log. Never throws. */
export async function logActivity(entries: ActivityEntry | ActivityEntry[]): Promise<void> {
    const list = (Array.isArray(entries) ? entries : [entries]);
    if (list.length === 0) return;
    try {
        await prisma.activityLog.createMany({
            data: list.map(e => ({
                action: e.action,
                userId: e.userId ?? null,
                subjectUserId: e.subjectUserId ?? null,
                projectId: e.projectId ?? null,
                partId: e.partId ?? null,
                details: (e.details ?? undefined) as never,
            })),
        });
        // A login is also the user's latest login, for telling a student's advisor of an absence.
        const loggedIn = list.filter(e => (e.action === "LOGIN" || e.action === "FIRST_LOGIN") && e.userId).map(e => e.userId as number);
        if (loggedIn.length) await prisma.user.updateMany({ where: { id: { in: loggedIn } }, data: { lastLoginAt: new Date() } });
    } catch (error) {
        console.error("[activity-log] An entry could not be written:", list.map(e => e.action).join(", "), error);
    }
}

/** How long entries are kept (ACTIVITY_LOG_RETENTION_DAYS, default 365 days). */
export const retentionDays = () => {
    const days = Number(process.env.ACTIVITY_LOG_RETENTION_DAYS);
    return Number.isFinite(days) && days > 0 ? Math.floor(days) : 365;
};

/** Removes the entries older than the retention time. Returns how many were removed. */
export async function removeOldActivity(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - retentionDays() * 24 * 60 * 60 * 1000);
    const { count } = await prisma.activityLog.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
}
