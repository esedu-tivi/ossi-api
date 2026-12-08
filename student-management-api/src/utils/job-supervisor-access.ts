// Job supervisors (harjoittelujakso) log in with a link or a code; see
// prisma-orm/job-supervisor-session. A job supervisor reaches only /supervisor-access, and
// only with a session that is still active in the database: an old or revoked token does
// not give access even when it has not expired.

import type { NextFunction, Request, Response } from "express";
import { findActiveJobSupervisorSession } from "prisma-orm/job-supervisor-session";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "./requester.js";

export const SUPERVISOR_ACCESS_PATH = "/supervisor-access";

/** Keeps job supervisors out of everything but /supervisor-access. */
export function jobSupervisorMiddleware(req: Request, _res: Response, next: NextFunction) {
    try {
        const requester = getRequester(req);
        const isSupervisorPath = req.path === SUPERVISOR_ACCESS_PATH || req.path.startsWith(SUPERVISOR_ACCESS_PATH + "/");
        if (requester?.type === "JOB_SUPERVISOR" && !isSupervisorPath) {
            throw new HttpError(403, "Ei oikeutta.");
        }
        if (requester?.type !== "JOB_SUPERVISOR" && isSupervisorPath) {
            throw new HttpError(403, "Vain työpaikkaohjaajalle.");
        }
        next();
    } catch (error) {
        next(error);
    }
}

/** The requester's active job supervisor session; throws 401 when it has ended. */
export async function requireJobSupervisorSession(req: Request) {
    const requester = getRequester(req);
    if (requester?.type !== "JOB_SUPERVISOR" || !requester.sessionId) {
        throw new HttpError(401, "Kirjaudu uudelleen.");
    }
    const session = await findActiveJobSupervisorSession(requester.sessionId, requester.id);
    if (!session) {
        throw new HttpError(401, "Istunto on päättynyt. Pyydä uusi kirjautumiskoodi.");
    }
    return session;
}
