// Images in the rich text of themes and projects. The gateway checks the login of an upload and
// passes the image to the student management API, which checks the teacher's role and the
// image itself (student-management-api/src/handlers/image-router.ts).
//
//   POST /images       the image's bytes, Content-Type image/*, a teacher's token as Authorization;
//                      answers { success, id, url } or { success: false, message }
//   GET  /images/:id   the image, without a login (an <img> cannot send one; the id is random)
import cors from "cors";
import express from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

const router = express.Router();
router.use(cors());

/** The upload limit of the student management API, with room for the request around it. */
const MAX_BYTES = 5 * 1024 * 1024;
const service = () => `${process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL}/images`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (res: express.Response, status: number, message: string) => res.status(status).json({ success: false, message });

/** The user of a token: verified, as in the GraphQL context (decoded only in development). */
function tokenUser(token: string): { type?: string } | null {
    try {
        const payload = config.NODE_ENV === "development" ? jwt.decode(token) : jwt.verify(token, config.JWT_SECRET_KEY);
        return payload && typeof payload === "object" ? payload as { type?: string } : null;
    } catch {
        return null;
    }
}

router.post("/", (req, res, next) => {
    const token = req.headers.authorization;
    const user = token ? tokenUser(token) : null;
    if (!token || !user) return fail(res, 401, "Kirjaudu sisään lisätäksesi kuvia.");
    if (user.type !== "TEACHER") return fail(res, 403, "Vain opettaja voi lisätä kuvia.");
    next();
}, express.raw({ type: "image/*", limit: MAX_BYTES }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return fail(res, 400, "Kuvan pitää olla PNG-, JPEG-, WebP- tai GIF-kuva.");
    try {
        const response = await fetch(service(), {
            method: "POST",
            headers: { "content-type": req.headers["content-type"] ?? "application/octet-stream", authorization: req.headers.authorization! },
            body: req.body,
        });
        const body = await response.json().catch(() => ({ success: false, message: "Virheellinen vastaus." })) as { status?: number; success?: boolean; id?: string; message?: string };
        // The service answers 200 with its own status.
        const status = typeof body.status === "number" ? body.status : response.status;
        if (!body.success || !body.id) return fail(res, status >= 400 ? status : 502, body.message ?? "Kuvan tallennus epäonnistui.");
        res.status(201).json({ success: true, id: body.id, url: `${req.baseUrl}/${body.id}` });
    } catch {
        fail(res, 502, "Kuvan tallennus epäonnistui. Yritä hetken päästä uudelleen.");
    }
});

router.get("/:id", async (req, res) => {
    if (!UUID.test(req.params.id)) return res.status(404).end();
    try {
        const response = await fetch(`${service()}/${req.params.id}`);
        const type = response.headers.get("content-type") ?? "";
        // An image, or the service's JSON answer for one not found.
        if (!response.ok || !type.startsWith("image/")) return res.status(404).end();
        res.set({
            "Content-Type": type,
            "Cache-Control": response.headers.get("cache-control") ?? "public, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'",
        });
        res.send(Buffer.from(await response.arrayBuffer()));
    } catch {
        res.status(502).end();
    }
});

export default router;
