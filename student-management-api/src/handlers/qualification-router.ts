import express from "express";
import prisma from "prisma-orm";
import { parseId } from "../utils/middleware.js";
import { type RequestWithId } from "../types.js";
import { syncQualifications } from "../eperusteet/sync.js";

const router = express();

const withCounts = { _count: { select: { units: true, qualificationTitles: true } } } as const;
const toApi = <T extends { _count: { units: number; qualificationTitles: number } }>({ _count, ...qualification }: T) =>
    ({ ...qualification, unitCount: _count.units, titleCount: _count.qualificationTitles });

// All perusteet imported from ePerusteet, newest version of each qualification first.
router.get("/", async (_req, res, next) => {
    try {
        const qualifications = await prisma.qualification.findMany({
            orderBy: [{ name: "asc" }, { validFrom: "desc" }],
            include: withCounts,
        })

        res.json(qualifications.map(toApi))
    } catch (error) {
        next(error)
    }
})

// Checks ePerusteet for new and changed perusteet now and imports them.
// Returns what changed in each peruste.
router.post("/sync", async (_req, res, next) => {
    try {
        const results = await syncQualifications()
        res.json({ status: 200, success: true, results })
    } catch (error) {
        next(error)
    }
})

// One peruste, or null when it does not exist.
router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const qualification = await prisma.qualification.findUnique({ where: { id: req.id }, include: withCounts })

        res.json(qualification ? toApi(qualification) : null)
    } catch (error) {
        next(error)
    }
})

// Vocational units of one peruste with the peruste-specific scope and mandatoriness.
// Mandatory units first, then by name.
router.get("/:id/units", parseId, async (req: RequestWithId, res, next) => {
    try {
        const rows = await prisma.qualificationUnitInQualification.findMany({
            where: { qualificationId: req.id },
            include: { qualificationUnit: true },
        })

        const units = rows
            .map(row => ({
                ...row.qualificationUnit,
                scope: row.scope ?? row.qualificationUnit.scope,
                isMandatory: row.isMandatory,
                isAdded: row.isAdded,
            }))
            .sort((a, b) => Number(b.isMandatory) - Number(a.isMandatory) || (a.name ?? "").localeCompare(b.name ?? "", "fi"))

        res.json(units)
    } catch (error) {
        next(error)
    }
})

// Tutkintonimikkeet of one peruste.
router.get("/:id/titles", parseId, async (req: RequestWithId, res, next) => {
    try {
        const titles = await prisma.qualificationTitle.findMany({
            where: { qualificationId: req.id },
            orderBy: { name: "asc" },
        })

        res.json(titles)
    } catch (error) {
        next(error)
    }
})

export const QualificationRouter = router;
