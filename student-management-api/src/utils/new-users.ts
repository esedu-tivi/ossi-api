// Telling the admins of new users (first logins). The auth API writes a NewUserAnnouncement
// when it creates a user; this sends:
//   - an OSSI notification to every admin, at once
//   - of a staff member an email at once: they wait for an admin's approval (#75)
//   - of students one summary email a day (NEW_USER_DIGEST_HOUR, Finnish time, default 16):
//     the students who logged in before that hour and were not in a summary yet
// The announcement's times record what was sent, so a restart neither repeats nor loses one.
// PUBLIC_URL (e.g. https://ossi2.esedu.fi) gives the links in the emails.

import prisma from "prisma-orm";
import { escapeHtml, type SendMail } from "./mailer.js";

export interface NewUserDeps {
    /** False when the notification could not be sent now (e.g. Redis not yet connected). */
    publish: (payload: unknown) => boolean | void
    sendMail: SendMail
    now?: Date
}

const TIME_ZONE = "Europe/Helsinki";

const link = (path: string) => (process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/$/, "")}${path}` : null);

/** The active admins: their ids for notifications and emails for mail. */
async function admins() {
    const rows = await prisma.teacher.findMany({
        where: { role: "ADMIN", users: { archived: { not: true } } },
        select: { userId: true, users: { select: { email: true } } },
    });
    return rows.map(r => ({ id: r.userId, email: r.users.email }));
}

const name = (user: { firstName: string, lastName: string }) => `${user.firstName} ${user.lastName}`.trim();

/** Sends the notifications (and staff emails) of new users not yet told. Returns how many. */
export async function announceNewUsers(deps: NewUserDeps) {
    const now = deps.now ?? new Date();
    const pending = await prisma.newUserAnnouncement.findMany({
        where: { notifiedAt: null },
        orderBy: { createdAt: "asc" },
        include: { user: { include: { students: { include: { group: true } }, teachers: { select: { role: true } } } } },
    });
    if (pending.length === 0) return 0;
    const adminList = await admins();

    for (const { userId, user } of pending) {
        const isStudent = user.scope === "STUDENT";
        const recipients = adminList.filter(a => a.id !== userId);
        const group = user.students?.group?.groupName ?? null;
        const waitsApproval = !isStudent && user.teachers?.role === "PENDING";
        const message = isStudent
            ? `Uusi opiskelija kirjautui ensimmäisen kerran: ${name(user)}${group ? ` (${group})` : ""}`
            : `Uusi henkilökunnan jäsen kirjautui ensimmäisen kerran: ${name(user)}${waitsApproval ? ". Odottaa hyväksyntää." : ""}`;

        if (recipients.length) {
            const sent = deps.publish({
                recipients: recipients.map(a => a.id),
                notification: { type: "NewUser", userId, scope: user.scope, name: name(user), email: user.email, groupName: group, message },
            });
            // Not sent now: tried again at the next round.
            if (sent === false) continue;
        }

        if (!isStudent && recipients.length) {
            const usersPage = link("/users");
            const subject = waitsApproval ? `OSSI: ${name(user)} odottaa hyväksyntää` : `OSSI: uusi henkilökunnan jäsen ${name(user)}`;
            const lines = [
                `${name(user)} (${user.email}) kirjautui OSSIin ensimmäisen kerran.`,
                waitsApproval ? "Hyväksy tai hylkää tunnus OSSIn Käyttäjät-sivulla." : "",
            ].filter(Boolean);
            try {
                await deps.sendMail({
                    to: recipients.map(a => a.email),
                    subject,
                    text: [...lines, usersPage ?? ""].filter(Boolean).join("\n\n"),
                    html: lines.map(l => `<p>${escapeHtml(l)}</p>`).join("")
                        + (usersPage ? `<p><a href="${escapeHtml(usersPage)}">Avaa Käyttäjät-sivu</a></p>` : ""),
                });
            } catch (error) {
                // The notification was sent; the email is not tried again.
                console.error("New staff email not sent:", error);
            }
        }

        await prisma.newUserAnnouncement.update({
            where: { userId },
            // Only students go to the daily summary.
            data: { notifiedAt: now, ...(isStudent ? {} : { digestedAt: now }) },
        });
    }
    return pending.length;
}

/** The summary's cutoff: today's summary hour (Finnish time) once passed, else yesterday's. */
export function digestCutoff(now: Date, hour = Number(process.env.NEW_USER_DIGEST_HOUR ?? 16)) {
    // The Finnish date and the offset of Finnish time at `now`.
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
        timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, timeZoneName: "longOffset",
    }).formatToParts(now).map(p => [p.type, p.value]));
    const offset = (parts.timeZoneName as string).replace("GMT", "") || "+00:00";
    const today = new Date(`${parts.year}-${parts.month}-${parts.day}T${String(hour).padStart(2, "0")}:00:00${offset}`);
    return today <= now ? today : new Date(today.getTime() - 24 * 60 * 60 * 1000);
}

/** Sends the summary of new students to the admins, when there are some before the cutoff. */
export async function sendStudentDigest(deps: NewUserDeps) {
    const now = deps.now ?? new Date();
    const cutoff = digestCutoff(now);
    const pending = await prisma.newUserAnnouncement.findMany({
        where: { digestedAt: null, notifiedAt: { not: null }, createdAt: { lt: cutoff }, user: { scope: "STUDENT" } },
        orderBy: { createdAt: "asc" },
        include: { user: { include: { students: { include: { group: true } } } } },
    });
    if (pending.length === 0) return 0;

    const recipients = (await admins()).map(a => a.email);
    const rows = pending.map(({ userId, user }) => ({
        text: `${name(user)}${user.students?.group?.groupName ? ` (${user.students.group.groupName})` : ""}, ${user.email}`,
        url: link(`/teacherdashboard/students/${userId}`),
    }));
    const count = pending.length;
    const subject = `OSSI: ${count} ${count === 1 ? "uusi opiskelija" : "uutta opiskelijaa"}`;
    try {
        await deps.sendMail({
            to: recipients,
            subject,
            text: [`OSSIin kirjautui ensimmäisen kerran ${count} ${count === 1 ? "opiskelija" : "opiskelijaa"}:`, ...rows.map(r => `- ${r.text}`)].join("\n"),
            html: `<p>OSSIin kirjautui ensimmäisen kerran ${count} ${count === 1 ? "opiskelija" : "opiskelijaa"}:</p><ul>`
                + rows.map(r => `<li>${r.url ? `<a href="${escapeHtml(r.url)}">${escapeHtml(r.text)}</a>` : escapeHtml(r.text)}</li>`).join("")
                + "</ul>",
        });
    } catch (error) {
        // Tried again at the next round.
        console.error("New students summary not sent:", error);
        return 0;
    }
    await prisma.newUserAnnouncement.updateMany({ where: { userId: { in: pending.map(p => p.userId) } }, data: { digestedAt: now } });
    return count;
}

/** Checks for new users every minute. */
export function startNewUserAnnouncements(deps: Omit<NewUserDeps, "now">, intervalMs = 60_000) {
    let running = false;
    const round = async () => {
        if (running) return;
        running = true;
        try {
            await announceNewUsers(deps);
            await sendStudentDigest(deps);
        } catch (error) {
            console.error("New user announcements failed:", error);
        } finally {
            running = false;
        }
    };
    // The first round after the service has started (Redis connects meanwhile).
    return setInterval(round, intervalMs);
}
