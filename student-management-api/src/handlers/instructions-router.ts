// Ohjeet: general instructions for students and staff, e.g. how to connect to the VPN. Staff
// write them (by the default rule of teacher-roles.ts: admins and teachers); an instruction
// for staff only is not shown to students.
//
//   GET    /instructions        every instruction the requester may see, by category and title
//   GET    /instructions/:id
//   POST   /instructions        { title, category?, content, audience? }
//   PUT    /instructions/:id    as POST
//   DELETE /instructions/:id

import express, { type Request } from "express";
import prisma, { type InstructionAudience } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester, isStudent } from "../utils/requester.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

export const TITLE_MAX = 200;
export const CATEGORY_MAX = 100;
/**
 * In bytes: the request body may be at most 100 kB (express.json). Images are stored apart
 * and only linked, so this is plenty of text.
 */
export const CONTENT_MAX_BYTES = 90_000;
const AUDIENCES: InstructionAudience[] = ["ALL", "STAFF"];

const select = {
    id: true, title: true, category: true, content: true, audience: true, createdAt: true, updatedAt: true,
    updatedBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

/** Students see the instructions for all; staff and requests from inside the system see every one. */
const visibleTo = (req: Request) => isStudent(getRequester(req)) ? { audience: "ALL" as const } : {};

function staffOnly(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta voi muokata ohjeita.");
    return requester;
}

const trimmed = (value: unknown) => typeof value === "string" ? value.trim() : "";

/** The fields of an instruction from the request, checked. */
function instructionData(body: Record<string, unknown>) {
    const title = trimmed(body.title);
    if (!title) throw new HttpError(400, "Anna ohjeelle otsikko.");
    if (title.length > TITLE_MAX) throw new HttpError(400, `Otsikko voi olla enintään ${TITLE_MAX} merkkiä.`);

    const category = trimmed(body.category);
    if (category.length > CATEGORY_MAX) throw new HttpError(400, `Aihe voi olla enintään ${CATEGORY_MAX} merkkiä.`);

    const content = typeof body.content === "string" ? body.content : "";
    if (Buffer.byteLength(content) > CONTENT_MAX_BYTES) throw new HttpError(400, "Ohjeen teksti on liian pitkä.");

    const audience = body.audience ?? "ALL";
    if (!AUDIENCES.includes(audience as InstructionAudience)) throw new HttpError(400, "Virheellinen kohderyhmä.");

    return { title, category: category || null, content, audience: audience as InstructionAudience };
}

router.get("/", async (req, res, next) => {
    try {
        const instructions = await prisma.instruction.findMany({
            where: visibleTo(req),
            orderBy: [{ category: { sort: "asc", nulls: "last" } }, { title: "asc" }, { id: "asc" }],
            select,
        });
        res.json({ status: 200, success: true, instructions });
    } catch (error) {
        next(error);
    }
});

router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const instruction = await prisma.instruction.findFirst({ where: { id: req.id, ...visibleTo(req) }, select });
        if (!instruction) throw new HttpError(404, "Ohjetta ei löytynyt.");
        res.json({ status: 200, success: true, instruction });
    } catch (error) {
        next(error);
    }
});

router.post("/", async (req, res, next) => {
    try {
        const requester = staffOnly(req);
        const instruction = await prisma.instruction.create({
            data: { ...instructionData(req.body ?? {}), updatedById: requester?.id ?? null },
            select,
        });
        res.json({ status: 200, success: true, instruction });
    } catch (error) {
        next(error);
    }
});

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staffOnly(req);
        const instruction = await prisma.instruction.update({
            where: { id: req.id },
            data: { ...instructionData(req.body ?? {}), updatedById: requester?.id ?? null },
            select,
        });
        res.json({ status: 200, success: true, instruction });
    } catch (error) {
        next(error);
    }
});

router.delete("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        staffOnly(req);
        const instruction = await prisma.instruction.delete({ where: { id: req.id }, select });
        res.json({ status: 200, success: true, instruction });
    } catch (error) {
        next(error);
    }
});

export const InstructionsRouter = router;
