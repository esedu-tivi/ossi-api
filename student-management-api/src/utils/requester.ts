// Who is calling. The API gateway verifies the user's token and forwards it as the
// Authorization header; this service is only reachable through the gateway.
//
// A request without a token comes from inside the system (other services, tests) and
// is not restricted here: the gateway does not let unauthenticated users through.

import type { Request } from "express";
import jwt from "jsonwebtoken";
import { HttpError } from "../classes/HttpError.js";

export interface Requester {
    id: number
    type: string
    /** A job supervisor's session (harjoittelujakso). */
    sessionId?: string
    /** In a mallioppilas's view: the staff member who opened it (utils/sample-students.ts). */
    sampleOpenedBy?: number
}

export function getRequester(req: Request): Requester | null {
    const token = req.headers.authorization;
    if (!token) return null;
    const payload = jwt.decode(token);
    if (!payload || typeof payload === "string") {
        throw new HttpError(401, "Virheellinen tunniste.");
    }
    const requester: Requester = { id: Number(payload.id), type: String(payload.type) };
    if (typeof payload.sessionId === "string") requester.sessionId = payload.sessionId;
    if (typeof payload.sampleOpenedBy === "number") requester.sampleOpenedBy = payload.sampleOpenedBy;
    return requester;
}

/** The requester is the student or a teacher. */
export function assertCanActForStudent(requester: Requester | null, studentId: number) {
    if (!requester || requester.type === "TEACHER") return;
    if (requester.type === "STUDENT" && requester.id === studentId) return;
    throw new HttpError(403, "Ei oikeutta toisen opiskelijan tietoihin.");
}

export const isStudent = (requester: Requester | null) => requester?.type === "STUDENT";
