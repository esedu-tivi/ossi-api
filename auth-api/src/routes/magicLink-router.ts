// Job supervisor login (harjoittelujakso): a one-time link from a teacher or a one-time
// code by email starts a session of at most 7 days. See prisma-orm/job-supervisor-session.
import crypto from "crypto";
import express, { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import prisma, { type User } from "prisma-orm";
import {
    LINK_VALID_MS,
    createJobSupervisorLoginCode,
    findJobSupervisorByEmail,
    jobSupervisorAccessUntil,
    revokeJobSupervisorAccess,
    startJobSupervisorSession,
    useJobSupervisorLoginCode,
    type SessionMethod,
} from "prisma-orm/job-supervisor-session";
import { generateMagicLinkToken } from "../utils/magicLink.js";
import { sendLoginCode, sendMagicLink } from "../utils/sendEmail.js";
import { logActivity } from "prisma-orm/activity";
import { asyncRoute } from "../utils/asyncRoute.js";

const router = express.Router();

const NO_ACCESS = "Työpaikkaohjaajalla ei ole käynnissä olevaa harjoittelujaksoa.";
const SEND_FAILED = "Sähköpostin lähettäminen epäonnistui. Yritä hetken päästä uudelleen.";

const readEmail = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
const readTeacherId = (value: unknown) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;

/** Starts a session and returns its token, or null when the supervisor has no access now. */
async function login(user: User, method: SessionMethod) {
    const started = await startJobSupervisorSession(user.id, method);
    if (!started) return null;
    const { session } = started;

    const jwtToken = jwt.sign({
        id: user.id,
        email: user.email,
        isSetUp: user.isSetUp,
        type: "JOB_SUPERVISOR",
        scope: user.scope,
        sessionId: session.id,
    }, process.env.JWT_SECRET_KEY ?? "", {
        expiresIn: Math.max(1, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000)),
    });

    await logActivity({ action: "LOGIN", userId: user.id, subjectUserId: user.id, details: { method: method === "link" ? "magic-link" : "code" } });
    return { jwt: jwtToken, expiresAt: session.expiresAt.toISOString() };
}

// A teacher sends the link (the gateway allows only teachers).
router.post("/request", asyncRoute(async (req: Request, res: Response) => {
    const email = readEmail(req.body.email);
    if (!email) {
        return res.status(400).json({ error: "Email required" });
    }
    if (!process.env.APP_URL) {
        return res.status(500).json({ error: "APP_URL not configured" });
    }

    const jobSupervisor = await findJobSupervisorByEmail(email);
    if (!jobSupervisor) {
        return res.json({ ok: false, message: "Työpaikkaohjaajaa ei löytynyt tai hänet on arkistoitu." });
    }
    if (!await jobSupervisorAccessUntil(jobSupervisor.id)) {
        return res.json({ ok: false, message: NO_ACCESS });
    }

    const { token, tokenHash } = generateMagicLinkToken();
    const expiresAt = new Date(Date.now() + LINK_VALID_MS);

    const record = await prisma.magicLinkToken.upsert({
        where: { email },
        update: { tokenHash, expiresAt, used: false, createdAt: new Date() },
        create: { email, tokenHash, expiresAt },
    });

    const loginUrl = `${process.env.APP_URL}/auth/magic-link/verify?id=${record.id}&token=${token}`;
    try {
        await sendMagicLink(email, loginUrl);
    } catch (error) {
        console.error("[magic-link] Sending the login link failed:", error);
        // The link was not sent: it must not work either.
        await prisma.magicLinkToken.deleteMany({ where: { email } });
        return res.json({ ok: false, message: SEND_FAILED });
    }

    await logActivity({ action: "JOB_SUPERVISOR_LINK_SENT", userId: readTeacherId(req.body.teacherId), subjectUserId: jobSupervisor.id });
    return res.json({ ok: true });
}))

router.post("/verify", asyncRoute(async (req: Request, res: Response) => {
    const { id, token } = req.body
    if (typeof id !== "string" || typeof token !== "string" || !id || !token) {
        return res.status(400).json({ error: "Invalid link" });
    }

    const tokenRecord = await prisma.magicLinkToken.findUnique({ where: { id } });

    if (!tokenRecord) return res.status(404).json({ error: "Invalid or expired link" });
    if (tokenRecord.used) return res.status(400).json({ error: "Link already used" });
    if (new Date(tokenRecord.expiresAt) < new Date()) return res.status(400).json({ error: "Link expired" });

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const given = Buffer.from(tokenHash);
    const stored = Buffer.from(tokenRecord.tokenHash);
    if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
        return res.status(400).json({ error: "Invalid token" });
    }

    await prisma.magicLinkToken.update({
        where: { id },
        data: { used: true },
    });

    const user = await findJobSupervisorByEmail(tokenRecord.email);
    if (!user) {
        return res.status(400).json({ error: "Invalid or expired link" });
    }

    const session = await login(user, "link");
    if (!session) {
        return res.status(403).json({ error: NO_ACCESS });
    }
    return res.json({ ok: true, ...session });
}))

// A supervisor asks for a code. The answer is the same whether or not the email is a job
// supervisor's with access, so that the endpoint does not tell which emails exist.
router.post("/code/request", asyncRoute(async (req: Request, res: Response) => {
    const email = readEmail(req.body.email);
    if (!email) {
        return res.status(400).json({ error: "Email required" });
    }

    const jobSupervisor = await findJobSupervisorByEmail(email);
    if (jobSupervisor && await jobSupervisorAccessUntil(jobSupervisor.id)) {
        const code = await createJobSupervisorLoginCode(email);
        if (code) {
            try {
                await sendLoginCode(email, code);
            } catch (error) {
                console.error("[magic-link] Sending the login code failed:", error);
                // The code was not sent: remove it, so that a new one can be asked at once.
                // The answer stays the same, so as not to tell that the email is known.
                await prisma.jobSupervisorLoginCode.deleteMany({ where: { email } });
            }
        }
    }
    return res.json({ ok: true });
}))

router.post("/code/verify", asyncRoute(async (req: Request, res: Response) => {
    const email = readEmail(req.body.email);
    const code = typeof req.body.code === "string" ? req.body.code.replace(/\s/g, "") : "";
    if (!email || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Virheellinen koodi." });
    }

    if (!await useJobSupervisorLoginCode(email, code)) {
        return res.status(400).json({ error: "Virheellinen tai vanhentunut koodi." });
    }

    const user = await findJobSupervisorByEmail(email);
    const session = user ? await login(user, "code") : null;
    if (!session) {
        return res.status(403).json({ error: NO_ACCESS });
    }
    return res.json({ ok: true, ...session });
}))

// A teacher ends the supervisor's sessions (the gateway allows only teachers).
router.post("/revoke", asyncRoute(async (req: Request, res: Response) => {
    const jobSupervisorId = Number(req.body.jobSupervisorId);
    if (!Number.isInteger(jobSupervisorId) || jobSupervisorId <= 0) {
        return res.status(400).json({ error: "Invalid job supervisor" });
    }

    const revoked = await revokeJobSupervisorAccess(jobSupervisorId);
    await logActivity({ action: "JOB_SUPERVISOR_ACCESS_REVOKE", userId: readTeacherId(req.body.teacherId), subjectUserId: jobSupervisorId, details: { sessions: revoked } });
    return res.json({ ok: true, revokedSessions: revoked });
}))

export const MagicLinkRouter = router;
