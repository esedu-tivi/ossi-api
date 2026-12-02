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
}

export function getRequester(req: Request): Requester | null {
    const token = req.headers.authorization;
    if (!token) return null;
    const payload = jwt.decode(token);
    if (!payload || typeof payload === "string") {
        throw new HttpError(401, "Virheellinen tunniste.");
    }
    return { id: Number(payload.id), type: String(payload.type) };
}

/** The requester is the student or a teacher. */
export function assertCanActForStudent(requester: Requester | null, studentId: number) {
    if (!requester || requester.type === "TEACHER") return;
    if (requester.type === "STUDENT" && requester.id === studentId) return;
    throw new HttpError(403, "Ei oikeutta toisen opiskelijan tietoihin.");
}

export const isStudent = (requester: Requester | null) => requester?.type === "STUDENT";
