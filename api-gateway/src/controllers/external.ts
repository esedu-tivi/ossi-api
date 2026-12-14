// The public address for external tasks (issue #85): another system sends a student's result
// with the project's key, and it is passed to the student management API. The key goes as the
// X-OSSI-Key header there: the service reads Authorization as an OSSI login token.
import express from "express";

const router = express.Router();

router.post("/results", express.json({ limit: "64kb" }), async (req, res) => {
    const key = String(req.headers["x-ossi-key"] ?? req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
    try {
        const response = await fetch(`${process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL}/external/results`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-ossi-key": key },
            body: JSON.stringify(req.body ?? {}),
        });
        const body = (await response.json().catch(() => ({ success: false, message: "Virheellinen vastaus." }))) as { status?: number };
        // The service answers 200 with its own status; the other system gets it as the HTTP status.
        res.status(typeof body.status === "number" ? body.status : response.status).json(body);
    } catch {
        res.status(502).json({ success: false, message: "OSSI ei vastaa juuri nyt. Yritä myöhemmin uudelleen." });
    }
});

// OSSI's public keys for checking the launch tokens of external services (JWKS). Public, cached
// for an hour: a service may fetch them instead of keeping the key in its settings.
router.get("/jwks.json", async (_req, res) => {
    try {
        const response = await fetch(`${process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL}/external-services/jwks`);
        if (!response.ok) throw new Error(String(response.status));
        res.set("Cache-Control", "public, max-age=3600").json(await response.json());
    } catch {
        res.status(502).json({ keys: [], message: "OSSI ei vastaa juuri nyt. Yritä myöhemmin uudelleen." });
    }
});

export default router;
