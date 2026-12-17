// A student's vastuuohjaaja (advisor): when they are told of a student. Checked every hour
// (startAdvisorAlerts):
//   - INACTIVE: the student has not logged in for their inactivityAlertDays (default 14; set
//     per student, 0 = off). Told once per absence: a login starts a new one.
//   - HOKS_DUE: no HOKS discussion in HOKS_INTERVAL_DAYS (180). Repeated every
//     HOKS_REPEAT_DAYS (30) until one is recorded.
//   - DEMO_DEADLINE: the deadline of a näyttö the student is doing (at work or to fix) is in
//     DEMO_DEADLINE_NOTICE_DAYS (7) days or has passed. Once per deadline: a moved one is told again.
// An absence counts from the latest login, also one before the advisor was set: the advisor
// learns at once of a student long away. Without a login known (or a HOKS discussion
// recorded), the time counts from when the advisor was set.
//
// Each alert is an AdvisorAlert: an OSSI notification at once and, once a day at
// ADVISOR_DIGEST_HOUR (Finnish time, default 8), one email per advisor of the alerts since the
// previous one. PUBLIC_URL gives the links in the email.

import prisma from "prisma-orm";
import { escapeHtml, type SendMail } from "./mailer.js";
import { digestCutoff } from "./new-users.js";
import { helsinkiDay } from "./school-days.js";

export const HOKS_INTERVAL_DAYS = 180;
export const HOKS_REPEAT_DAYS = 30;
export const DEFAULT_INACTIVITY_DAYS = 14;
export const MAX_INACTIVITY_DAYS = 365;
export const DEMO_DEADLINE_NOTICE_DAYS = 7;

const DAY = 24 * 60 * 60 * 1000;
const TIME_ZONE = "Europe/Helsinki";

export const wholeDays = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY);

/** When the next HOKS discussion is due: 180 days after the latest, or after the advisor was set. */
export function hoksDueAt(lastDiscussion: Date | null, advisorAssignedAt: Date | null) {
    const from = lastDiscussion ?? advisorAssignedAt;
    return from ? new Date(from.getTime() + HOKS_INTERVAL_DAYS * DAY) : null;
}

export const finnishDate = (date: Date) => date.toLocaleDateString("fi-FI", { timeZone: TIME_ZONE });

const studentName = (user: { firstName: string; lastName: string }) => `${user.firstName} ${user.lastName}`.trim();

export interface AdvisorDeps {
    /** False when the notification could not be sent now (e.g. Redis not yet connected). */
    publish: (payload: unknown) => boolean | void
    sendMail: SendMail
    now?: Date
}

/** Creates the alerts due now. Returns how many. */
export async function createAdvisorAlerts(now = new Date()) {
    const students = await prisma.student.findMany({
        // Mallioppilaat (utils/sample-students.ts) are never alerted of.
        where: { advisorId: { not: null }, users: { archived: { not: true }, isSample: false } },
        select: {
            userId: true, advisorId: true, advisorAssignedAt: true, inactivityAlertDays: true,
            users: { select: { lastLoginAt: true } },
            hoksDiscussions: { orderBy: { date: "desc" }, take: 1, select: { date: true } },
            advisorAlerts: { orderBy: { createdAt: "desc" }, take: 20, select: { advisorId: true, kind: true, createdAt: true } },
        },
    });
    const alerts: { advisorId: number; studentId: number; kind: "INACTIVE" | "HOKS_DUE" | "DEMO_DEADLINE"; days: number; projectId?: number; deadline?: Date }[] = [];

    for (const student of students) {
        const advisorId = student.advisorId!;
        const latest = (kind: string) => student.advisorAlerts.find(a => a.kind === kind && a.advisorId === advisorId)?.createdAt ?? null;
        const assignedAt = student.advisorAssignedAt ?? now;

        const limit = student.inactivityAlertDays ?? 0;
        const since = student.users.lastLoginAt ?? assignedAt;
        const absent = wholeDays(since, now);
        const told = latest("INACTIVE");
        // Once per absence: not again before a new login.
        if (limit > 0 && absent >= limit && !(told && told >= since)) {
            alerts.push({ advisorId, studentId: student.userId, kind: "INACTIVE", days: absent });
        }

        const lastDiscussion = student.hoksDiscussions[0]?.date ?? null;
        const due = hoksDueAt(lastDiscussion, assignedAt)!;
        const reminded = latest("HOKS_DUE");
        if (due <= now && !(reminded && reminded >= due && wholeDays(reminded, now) < HOKS_REPEAT_DAYS)) {
            alerts.push({ advisorId, studentId: student.userId, kind: "HOKS_DUE", days: wholeDays(lastDiscussion ?? assignedAt, now) });
        }
    }
    alerts.push(...await demoDeadlineAlerts(now));
    if (alerts.length) await prisma.advisorAlert.createMany({ data: alerts.map(a => ({ ...a, createdAt: now })) });
    return alerts.length;
}

/** Näytöt at work or to fix whose deadline is near or past, not yet told with that deadline. */
async function demoDeadlineAlerts(now: Date) {
    const today = helsinkiDay(now);
    const limit = new Date(`${today}T00:00:00Z`);
    limit.setUTCDate(limit.getUTCDate() + DEMO_DEADLINE_NOTICE_DAYS);
    const demos = await prisma.assignedProjectsForStudent.findMany({
        where: {
            qualificationProjects: { type: "DEMO" },
            projectStatus: { in: ["WORKING", "REJECTED"] },
            deadlineDate: { not: null, lte: limit },
        },
        select: { studentId: true, projectId: true, deadlineDate: true },
    });
    // The student by studentId (the row's own Student relation is not always set).
    const advisors = new Map((await prisma.student.findMany({
        where: { userId: { in: [...new Set(demos.map(d => d.studentId))] }, advisorId: { not: null }, users: { archived: { not: true } } },
        select: { userId: true, advisorId: true },
    })).map(s => [s.userId, s.advisorId!]));
    const alerts = [];
    for (const demo of demos) {
        const advisorId = advisors.get(demo.studentId);
        if (!advisorId) continue;
        // The deadline as a day: a teacher's is midnight in Finland or in UTC, both the same day here.
        const day = helsinkiDay(demo.deadlineDate!);
        const deadline = new Date(`${day}T00:00:00Z`);
        const told = await prisma.advisorAlert.findFirst({
            where: { studentId: demo.studentId, projectId: demo.projectId, kind: "DEMO_DEADLINE", deadline },
            select: { id: true },
        });
        if (told) continue;
        alerts.push({
            advisorId, studentId: demo.studentId, kind: "DEMO_DEADLINE" as const,
            days: wholeDays(new Date(`${today}T00:00:00Z`), deadline), projectId: demo.projectId, deadline,
        });
    }
    return alerts;
}

type AlertWithStudent = {
    kind: "INACTIVE" | "HOKS_DUE" | "DEMO_DEADLINE"; days: number; studentId: number;
    deadline?: Date | null; project?: { name: string | null } | null;
    student: { users: { firstName: string; lastName: string; lastLoginAt: Date | null }; group: { groupName: string } | null; hoksDiscussions: { date: Date }[] };
};

const alertInclude = {
    student: {
        select: {
            users: { select: { firstName: true, lastName: true, lastLoginAt: true } },
            group: { select: { groupName: true } },
            hoksDiscussions: { orderBy: { date: "desc" as const }, take: 1, select: { date: true } },
        },
    },
    project: { select: { name: true } },
};

/** What an alert tells, e.g. "Tessi Testaaja (TVT25) ei ole kirjautunut OSSIin 15 päivään." */
export function alertMessage(alert: AlertWithStudent) {
    const group = alert.student.group?.groupName;
    const who = `${studentName(alert.student.users)}${group ? ` (${group})` : ""}`;
    if (alert.kind === "DEMO_DEADLINE") {
        const demo = `näytön ${alert.project?.name ?? ""}`.trim();
        const date = alert.deadline ? ` ${finnishDate(alert.deadline)}` : "";
        if (alert.days < 0) return `${who}: ${demo} deadline${date} meni ${-alert.days} päivää sitten.`;
        if (alert.days === 0) return `${who}: ${demo} deadline on tänään${date}.`;
        return `${who}: ${demo} deadline on${date}, ${alert.days === 1 ? "huomenna" : `${alert.days} päivän päästä`}.`;
    }
    if (alert.kind === "INACTIVE") {
        return alert.student.users.lastLoginAt
            ? `${who} ei ole kirjautunut OSSIin ${alert.days} päivään. Viimeksi ${finnishDate(alert.student.users.lastLoginAt)}.`
            : `${who} ei ole kirjautunut OSSIin ${alert.days} päivään.`;
    }
    const last = alert.student.hoksDiscussions[0]?.date;
    return last
        ? `${who}: HOKS-keskustelusta on ${alert.days} päivää (${finnishDate(last)}). Käy ja kirjaa uusi keskustelu.`
        : `${who}: HOKS-keskustelua ei ole kirjattu OSSIin. Käy ja kirjaa keskustelu.`;
}

/** Sends the OSSI notifications of new alerts. */
export async function notifyAdvisorAlerts(deps: AdvisorDeps) {
    const now = deps.now ?? new Date();
    const pending = await prisma.advisorAlert.findMany({ where: { notifiedAt: null }, orderBy: { createdAt: "asc" }, include: alertInclude });
    let sent = 0;
    for (const alert of pending) {
        const ok = deps.publish({
            recipients: [alert.advisorId],
            notification: {
                type: "AdvisorAlert", studentId: alert.studentId, studentName: studentName(alert.student.users),
                groupName: alert.student.group?.groupName ?? null, alertKind: alert.kind, days: alert.days, message: alertMessage(alert),
                projectId: alert.projectId ?? null,
            },
        });
        // Not sent now: tried again at the next round.
        if (ok === false) continue;
        await prisma.advisorAlert.update({ where: { id: alert.id }, data: { notifiedAt: now } });
        sent++;
    }
    return sent;
}

const link = (path: string) => (process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/$/, "")}${path}` : null);

/** Sends each advisor one email of the alerts before the day's cutoff. */
export async function sendAdvisorDigests(deps: AdvisorDeps) {
    const now = deps.now ?? new Date();
    const cutoff = digestCutoff(now, Number(process.env.ADVISOR_DIGEST_HOUR ?? 8));
    const pending = await prisma.advisorAlert.findMany({
        where: { emailedAt: null, notifiedAt: { not: null }, createdAt: { lt: cutoff } },
        orderBy: { createdAt: "asc" },
        include: { ...alertInclude, advisor: { select: { users: { select: { email: true, archived: true } } } } },
    });
    const byAdvisor = new Map<number, typeof pending>();
    for (const alert of pending) byAdvisor.set(alert.advisorId, [...(byAdvisor.get(alert.advisorId) ?? []), alert]);

    let sent = 0;
    for (const alerts of byAdvisor.values()) {
        const email = alerts[0].advisor.users.email;
        if (email && !alerts[0].advisor.users.archived) {
            const rows = alerts.map(alert => ({
                text: alertMessage(alert),
                url: link(alert.kind === "DEMO_DEADLINE" ? "/demos" : `/teacherdashboard/students/${alert.studentId}`),
            }));
            const ownPage = link("/teacherdashboard/advisees");
            try {
                await deps.sendMail({
                    to: [email],
                    subject: `OSSI: ohjattaviesi tilanne (${alerts.length})`,
                    text: ["Vastuuohjaajana sinulle on uutta tietoa ohjattavistasi:", ...rows.map(r => `- ${r.text}${r.url ? ` ${r.url}` : ""}`), ownPage ?? ""].filter(Boolean).join("\n"),
                    html: "<p>Vastuuohjaajana sinulle on uutta tietoa ohjattavistasi:</p><ul>"
                        + rows.map(r => `<li>${r.url ? `<a href="${escapeHtml(r.url)}">${escapeHtml(r.text)}</a>` : escapeHtml(r.text)}</li>`).join("")
                        + "</ul>" + (ownPage ? `<p><a href="${escapeHtml(ownPage)}">Avaa omat ohjattavat</a></p>` : ""),
                });
            } catch (error) {
                // Tried again at the next round.
                console.error("Advisor summary not sent:", error);
                continue;
            }
        }
        await prisma.advisorAlert.updateMany({ where: { id: { in: alerts.map(a => a.id) } }, data: { emailedAt: now } });
        if (email) sent++;
    }
    return sent;
}

/** Checks the advisors' alerts every hour, the first time a minute after the start. */
export function startAdvisorAlerts(deps: Omit<AdvisorDeps, "now">, intervalMs = 60 * 60_000) {
    let running = false;
    const round = async () => {
        if (running) return;
        running = true;
        try {
            await createAdvisorAlerts();
            await notifyAdvisorAlerts(deps);
            await sendAdvisorDigests(deps);
        } catch (error) {
            console.error("Advisor alerts failed:", error);
        } finally {
            running = false;
        }
    };
    setTimeout(round, 60_000);
    return setInterval(round, intervalMs);
}
