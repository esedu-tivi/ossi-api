import express from "express";
import prisma from "prisma-orm";
import { parseId } from "../utils/middleware.js";
import { type RequestWithId } from "../types.js";

const router = express();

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
