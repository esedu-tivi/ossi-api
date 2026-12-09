import express, { type ErrorRequestHandler } from "express";
import { AuthRouter } from "./routes/auth-router.js";
import { MagicLinkRouter } from "./routes/magicLink-router.js";
import { DevLoginRouter, isDevLoginEnabled } from "./routes/devLogin-router.js";

interface AppOptions {
    readinessCheck?: () => Promise<boolean>;
}

export const createApp = (options: AppOptions = {}) => {
    const app = express();
    app.use(express.json());

    app.get("/health", (_req, res) => {
        res.json({ ok: true, service: "auth-api" });
    });

    app.get("/ready", async (_req, res) => {
        try {
            const isReady = options.readinessCheck ? await options.readinessCheck() : true;
            if (!isReady) {
                return res.status(503).json({ ok: false, service: "auth-api" });
            }

            return res.json({ ok: true, service: "auth-api" });
        } catch (_error) {
            return res.status(503).json({ ok: false, service: "auth-api" });
        }
    });

    if (isDevLoginEnabled()) {
        console.warn("[dev-login] DEV LOGIN ENABLED: anyone can log in with any @esedu.fi / @esedulainen.fi email. Development only.");
        app.use("/login/dev", DevLoginRouter);
    }
    app.use("/login", AuthRouter);
    app.use("/auth/magic-link", MagicLinkRouter);

    // An unexpected error answers 500 instead of stopping the service.
    const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
        console.error("[auth-api] Unexpected error:", error);
        if (res.headersSent) return;
        res.status(500).json({ error: "Palvelussa tapahtui virhe. Yritä hetken päästä uudelleen." });
    };
    app.use(errorHandler);

    return app;
};
