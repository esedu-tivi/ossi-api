// What a logged-in job supervisor (harjoittelujakso) sees. Every route checks the session.
import express from "express";
import { requireJobSupervisorSession } from "../utils/job-supervisor-access.js";

const router = express.Router();

router.get("/session", async (req, res, next) => {
    try {
        const session = await requireJobSupervisorSession(req);
        res.json({
            status: 200,
            success: true,
            session: {
                id: session.user.id,
                firstName: session.user.firstName,
                lastName: session.user.lastName,
                email: session.user.email,
                expiresAt: session.expiresAt,
            },
        });
    } catch (error) {
        next(error);
    }
});

export const SupervisorAccessRouter = router;
