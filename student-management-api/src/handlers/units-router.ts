import express from "express";
import { parseId } from "../utils/middleware.js";
import prisma from "prisma-orm";
import { type RequestWithId } from "../types.js";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "../utils/requester.js";
import { notifyCurriculumChange } from "../utils/curriculum-notifications.js";

const router = express();

interface RequestWithPartOrder extends RequestWithId {
    body: {
        partOrder: string[]
    }
}

router.get("/", async (req, res, next) => {
    try {
        const units = await prisma.qualificationUnit.findMany()

        res.json({
            status: 200,
            success: true,
            units: units
        })

    } catch (error) {
        next(error)
    }
})

// One unit with the ids of the perusteet it belongs to.
router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const unit = await prisma.qualificationUnit.findUnique({
            where: { id: req.id },
            include: { qualifications: { select: { qualificationId: true } } },
        })
        if (!unit) {
            res.json(null)
            return
        }
        const { qualifications, ...rest } = unit
        res.json({ ...rest, qualificationIds: qualifications.map(q => q.qualificationId) })
    } catch (error) {
        next(error)
    }
})

// Takes a unit out of use (not offered here) or back into use. Units mandatory for
// every student of a qualification cannot be taken out of use.
router.put("/:id/active", parseId, async (req: RequestWithId, res, next) => {
    try {
        const isActive = req.body?.isActive
        if (typeof isActive !== "boolean") {
            throw new HttpError(400, "isActive must be true or false")
        }

        const unit = await prisma.qualificationUnit.findUnique({ where: { id: req.id } })
        if (!unit) {
            throw new HttpError(404, "Unit not found.")
        }

        if (!isActive) {
            const mandatory = await prisma.qualificationUnitInQualification.count({
                where: { qualificationUnitId: req.id, isMandatory: true }
            })
            if (mandatory > 0) {
                throw new HttpError(400, "A unit mandatory for every student cannot be taken out of use.")
            }
        }

        const updated = await prisma.qualificationUnit.update({ where: { id: req.id }, data: { isActive } })
        if (unit.isActive !== isActive) {
            await notifyCurriculumChange(
                { message: `Tutkinnonosa "${unit.name ?? ""}" otettiin ${isActive ? "takaisin käyttöön" : "pois käytöstä"}.`, unitId: req.id },
                { unitIds: [req.id] },
                getRequester(req)?.id,
            )
        }
        res.json({ status: 200, success: true, unit: updated })
    } catch (error) {
        next(error)
    }
})

router.get("/:id/competence_requirements", parseId, async (req: RequestWithId, res, next) => {
    try {
        const groups = await prisma.qualificationCompetenceRequirements.findMany({
            where: { qualificationUnitId: req.id },
            orderBy: [{ orderIndex: "asc" }, { id: "asc" }],
            include: {
                requirements: {
                    orderBy: { orderIndex: "asc" },
                    include: { requirement: true }
                }
            },
        })

        res.json(groups.map(group => ({
            id: group.id,
            title: group.title,
            qualificationUnitId: group.qualificationUnitId,
            requirements: group.requirements.map(({ requirement }) => ({
                id: requirement.id,
                groupId: group.id,
                description: requirement.description
            }))
        })))

    } catch (error) {
        next(error)
    }
})

router.get("/:id/parts", parseId, async (req: RequestWithId, res, next) => {
    try {
        const parts = await prisma.qualificationUnitPart.findMany({
            where: {
                qualificationUnitId: req.id
            },
            orderBy: {
                unitOrderIndex: "asc"
            }
        })

        res.json(parts)

    } catch (error) {
        next(error)
    }
})

router.post("/:id/part_order", parseId, async (req: RequestWithPartOrder, res, next) => {
    try {
        const { partOrder } = req.body;

        if (!partOrder) {
            throw new HttpError(400, "partOrder missing from body")
        }

        const partIds = partOrder.map(Number)

        if (partIds.includes(NaN) || partOrder.includes("")) {
            throw new HttpError(400, "partOrder contains non-numeric values")
        }

        const orderBefore = (await prisma.qualificationUnitPart.findMany({
            where: { qualificationUnitId: req.id },
            orderBy: [{ unitOrderIndex: "asc" }, { id: "asc" }],
            select: { id: true },
        })).map(part => part.id)

        await prisma.$transaction(async (transaction) => {
            const parts = await transaction.qualificationUnitPart.findMany({
                where: {
                    id: { in: partIds },
                    qualificationUnitId: req.id,
                },
            });

            if (parts.length !== partIds.length) {
                throw new HttpError(400, "Updating a part order that doesn't belong to the specified unit or part not found.")
            }

            const updates = partIds.map((partId, index) =>
                transaction.qualificationUnitPart.update({
                    where: { id: partId },
                    data: { unitOrderIndex: index },
                })
            )

            await Promise.all(updates);

            res.json({
                status: 200,
                success: true,
            })
        })

        if (orderBefore.filter(id => partIds.includes(id)).join() !== partIds.join()) {
            const unit = await prisma.qualificationUnit.findUnique({ where: { id: req.id }, select: { name: true } })
            await notifyCurriculumChange(
                { message: `Tutkinnonosan "${unit?.name ?? ""}" teemojen järjestys muuttui.`, unitId: req.id },
                { unitIds: [req.id] },
                getRequester(req)?.id,
            )
        }
    } catch (error) {
        next(error)
    }
})

export const UnitsRouter = router
