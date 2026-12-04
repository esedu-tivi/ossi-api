// Development-only login with a made-up email, for demos and local testing
// without real Entra accounts. It goes through the same user creation as the
// Microsoft login, so a new email behaves exactly like a first login.
//
// Mounted only when NODE_ENV=development AND DEV_LOGIN_ENABLED=true; production
// images set NODE_ENV=production, so the route does not exist there.

import express from "express";
import { createHash } from "crypto";
import { HttpError } from "../classes/HttpError.js";
import { resolveUserScope } from "../utils/idToken.js";
import { findOrCreateUser, logLogin, signUserToken } from "../utils/loginUser.js";
import { sendLoginError } from "./auth-router.js";

export const isDevLoginEnabled = () =>
    process.env.NODE_ENV === "development" && process.env.DEV_LOGIN_ENABLED === "true";

// Same email -> same user on every login, so a demo user can log in again.
export function devOidForEmail(email: string): string {
    const hex = createHash("sha256").update(`ossi-dev-login:${email}`).digest("hex");
    return [hex.slice(0, 8), hex.slice(8, 12), "5" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

const router = express.Router();

router.post("/", async (req, res) => {
    try {
        const email = String(req.body?.email ?? "").trim().toLowerCase();
        const scope = resolveUserScope(email);
        if (!scope) {
            throw new HttpError(400, "Use an @esedulainen.fi (student) or @esedu.fi (teacher) address.");
        }

        const localPart = email.split("@")[0];
        const userData = await findOrCreateUser({
            oid: devOidForEmail(email),
            email,
            firstName: String(req.body?.firstName || "Demo").trim(),
            lastName: String(req.body?.lastName || localPart).trim(),
            groupName: String(req.body?.groupName || "DEMO").trim(),
            scope,
        });

        console.warn(`[dev-login] Logged in ${email} without Microsoft authentication (development only).`);

        await logLogin(userData, "dev");
        if (userData.archived) {
            throw new HttpError(403, "Tunnuksesi ei ole käytössä. Ota yhteyttä OSSIn pääkäyttäjään.")
        }

        res.json({
            status: 200,
            success: true,
            token: signUserToken(userData),
        });
    } catch (error) {
        sendLoginError(res, error);
    }
});

export const DevLoginRouter = router;
