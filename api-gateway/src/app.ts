import express from "express";
import graphqlRouter from "./controllers/graphql.js";
import externalRouter from "./controllers/external.js";
import imagesRouter from "./controllers/images.js";

interface AppOptions {
    readinessCheck?: () => Promise<boolean>;
}

export const createApp = (options: AppOptions = {}) => {
    const app = express();

    app.get("/health", (_req, res) => {
        res.json({ ok: true, service: "api-gateway" });
    });

    app.get("/ready", async (_req, res) => {
        try {
            const isReady = options.readinessCheck ? await options.readinessCheck() : true;
            if (!isReady) {
                return res.status(503).json({ ok: false, service: "api-gateway" });
            }

            return res.json({ ok: true, service: "api-gateway" });
        } catch (_error) {
            return res.status(503).json({ ok: false, service: "api-gateway" });
        }
    });

    app.use("/graphql", graphqlRouter);
    // External tasks' results from other systems (#85), public: the project's key is checked.
    app.use("/external", externalRouter);
    // Images in the rich text of themes and projects: a teacher uploads, anyone sees by the id.
    app.use("/images", imagesRouter);

    return app;
};
