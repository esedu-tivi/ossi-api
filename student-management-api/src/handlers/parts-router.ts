import express from "express";
import { parseId } from "../utils/middleware.js";
import prisma, { type QualificationUnitPart } from "prisma-orm";
import { type RequestWithId } from "../types.js";
import { checkRequiredFields } from "../utils/checkRequiredFields.js";
import { HttpError } from "../classes/HttpError.js";
import { projectCompetenceRequirementsInclude, toCompetenceRequirements } from "../utils/competenceRequirements.js";
import { getRequester } from "../utils/requester.js";
import { curriculumRecipients, notifyCurriculumChange, sendCurriculumChange, themeEdit, themeEditMessage, themeSnapshot, unitName } from "../utils/curriculum-notifications.js";

interface BasePartBody {
    name: string,
    description: string,
    materials: string,
    projectsInOrder?: [string],
    parentQualificationUnit?: string
}

const router = express();

router.get("/", async (req, res, next) => {
    const parts = await prisma.qualificationUnitPart.findMany()

    res.json({
        status: 200,
        success: true,
        parts: parts
    });
});

router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    const part = await prisma.qualificationUnitPart.findUnique({ where: { id: req.id } })

    return res.json({
        status: 200,
        success: true,
        part: part
    });
});

router.get("/:id/projects", parseId, async (req: RequestWithId, res, next) => {
    const projects = await prisma.qualificationProject.findMany({
        where: {
            parts: {
                some: {
                    qualificationUnitPartId: req.id
                }
            }
        },
        include: {
            tags: true,
            // The osaamiset show what the project gives in the study plan (issue #80).
            competenceRequirements: projectCompetenceRequirementsInclude,
            parts: {
                where: {
                    qualificationUnitPartId: req.id
                },
                orderBy: { partOrderIndex: 'asc' },
                include: { qualificationUnitParts: true },
            }
        }
    })
    const mappedProjects = projects.map(project => ({
        id: project.id,
        name: project.name,
        description: project.description,
        materials: project.materials,
        duration: project.duration,
        isActive: project.isActive,
        type: project.type,
        passPercent: project.passPercent,
        groupMin: project.groupMin,
        groupMax: project.groupMax,
        competenceRequirements: toCompetenceRequirements(project.competenceRequirements),
        parts: project.parts.map(part => part.qualificationUnitParts)
    }));
    // In the theme's order (part_order_index), as the teacher has set it; a project without a
    // place last, by id. The query above orders only each project's relation to the theme.
    const place = new Map(projects.map(project => [project.id, project.parts[0]?.partOrderIndex ?? null]));
    mappedProjects.sort((a, b) => {
        const pa = place.get(a.id), pb = place.get(b.id);
        if (pa !== pb) return pa === null ? 1 : pb === null ? -1 : pa - pb;
        return a.id - b.id;
    });

    res.json(mappedProjects)
});

router.get("/:id/parent_qualification_unit", parseId, async (req: RequestWithId, res, next) => {
    const qualificationUnit = await prisma.qualificationUnitPart.findUnique({
        where: {
            id: req.id
        },
        include: { qualificationUnits: true }
    })
    res.json(qualificationUnit.qualificationUnits)
});

router.post("/", async (req, res, next) => {
    try {
        const partFields: BasePartBody = req.body
        const requiredFields = [
            "name",
            "description",
            "materials",
        ]

        const missingFields = checkRequiredFields(partFields, requiredFields)
        if (missingFields.length) {
            throw new HttpError(400, `missing required fields: ${missingFields}`)
        }

        const part = await prisma.$transaction(async (transaction) => {
            const unitOrderIndex = await transaction.qualificationUnitPart.count({
                where: { qualificationUnitId: Number(partFields.parentQualificationUnit) }
            })

            const part = await transaction.qualificationUnitPart.create({
                data: {
                    name: partFields.name,
                    qualificationUnitId: Number(partFields.parentQualificationUnit),
                    description: partFields.description,
                    materials: partFields.materials,
                    unitOrderIndex: unitOrderIndex
                }
            })

            if (partFields.projectsInOrder && partFields.projectsInOrder.length > 0) {
                await transaction.qualificationProjectsPartsRelation.createMany({
                    data: partFields.projectsInOrder.reduce((acc, projectId, index) => [...acc, ({
                        qualificationProjectId: Number(projectId),
                        qualificationUnitPartId: part.id,
                        partOrderIndex: index
                    })], [])
                })
            }
            return part
        })

        await notifyCurriculumChange(
            { message: `Tutkinnonosaan "${await unitName(part.qualificationUnitId) ?? ""}" lisättiin teema "${part.name}".`, partId: part.id, unitId: part.qualificationUnitId },
            { unitIds: [part.qualificationUnitId] },
            getRequester(req)?.id,
        )

        res.json({
            status: 200,
            success: true,
            part: part
        })
    } catch (error) {
        next(error)
    }
})

// Deletes themes (e.g. outdated or wrongly imported ones). The themes' links to
// projects are removed, but the projects themselves are kept: they may belong to
// other themes or be assigned to students. Remaining themes of the affected units
// are renumbered so their order has no gaps.
router.post("/delete", async (req, res, next) => {
    try {
        const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : []

        if (ids.length === 0 || ids.some(id => !Number.isInteger(id))) {
            throw new HttpError(400, "ids must be a non-empty list of theme ids")
        }

        // The followers of the themes are found before the themes and their follows are gone.
        const toDelete = await prisma.qualificationUnitPart.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, qualificationUnitId: true } })
        const byUnit = new Map<number | null, typeof toDelete>()
        for (const part of toDelete) byUnit.set(part.qualificationUnitId, [...(byUnit.get(part.qualificationUnitId) ?? []), part])
        const editorId = getRequester(req)?.id
        const notices = await Promise.all([...byUnit].map(async ([unitId, parts]) => ({
            unitId,
            parts,
            recipients: await curriculumRecipients({ partIds: parts.map(part => part.id), unitIds: [unitId] }, editorId),
        })))

        const deleted = await prisma.$transaction(async (transaction) => {
            const parts = await transaction.qualificationUnitPart.findMany({ where: { id: { in: ids } } })

            if (parts.length !== new Set(ids).size) {
                throw new HttpError(404, "Some of the themes were not found.")
            }

            await transaction.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationUnitPartId: { in: ids } } })
            await transaction.qualificationUnitPart.deleteMany({ where: { id: { in: ids } } })

            const unitIds = [...new Set(parts.map(part => part.qualificationUnitId).filter((id): id is number => id != null))]
            for (const unitId of unitIds) {
                const remaining = await transaction.qualificationUnitPart.findMany({
                    where: { qualificationUnitId: unitId },
                    orderBy: [{ unitOrderIndex: "asc" }, { id: "asc" }],
                    select: { id: true, unitOrderIndex: true },
                })
                for (const [index, part] of remaining.entries()) {
                    if (part.unitOrderIndex !== index) {
                        await transaction.qualificationUnitPart.update({ where: { id: part.id }, data: { unitOrderIndex: index } })
                    }
                }
            }

            return parts.length
        })

        for (const { unitId, parts, recipients } of notices) {
            const names = parts.map(part => `"${part.name}"`).join(", ")
            sendCurriculumChange({
                message: `Tutkinnonosasta "${await unitName(unitId) ?? ""}" poistettiin ${parts.length === 1 ? "teema" : "teemat"} ${names}.`,
                unitId,
            }, recipients)
        }

        res.json({
            status: 200,
            success: true,
            deletedCount: deleted
        })
    } catch (error) {
        next(error)
    }
})

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const updatedPartFieldsData: BasePartBody = req.body;

        const requiredFields = [
            "name",
            "description",
            "materials",
            "projectsInOrder",
        ]

        const missingFields = checkRequiredFields(updatedPartFieldsData, requiredFields)
        if (missingFields.length) {
            throw new HttpError(400, `missing required fields: ${missingFields}`)
        }

        const before = await themeSnapshot(req.id)

        const updatedPart = await prisma.$transaction(async (transaction) => {
            const updatedPartFields: Partial<QualificationUnitPart> = {
                name: updatedPartFieldsData.name,
                description: updatedPartFieldsData.description,
                materials: updatedPartFieldsData.materials
            }
            if (updatedPartFieldsData.parentQualificationUnit) {
                updatedPartFields.qualificationUnitId = Number(updatedPartFieldsData.parentQualificationUnit)
            }

            await transaction.qualificationUnitPart.update({
                where: { id: req.id },
                data: updatedPartFields,
            })

            await transaction.qualificationProjectsPartsRelation.deleteMany({ where: { qualificationUnitPartId: req.id } })

            if (updatedPartFieldsData.projectsInOrder) {
                await transaction.qualificationProjectsPartsRelation.createMany({
                    data: updatedPartFieldsData.projectsInOrder.reduce((acc, projectId, index) => [...acc, ({
                        qualificationProjectId: Number(projectId),
                        qualificationUnitPartId: req.id,
                        partOrderIndex: index
                    })], [])
                })
            }

            const updatedPart = await transaction.qualificationUnitPart.findUnique({
                where: { id: req.id },
                select: {
                    id: true,
                    qualificationUnitId: true,
                    name: true,
                    description: true,
                    materials: true
                }
            })

            return updatedPart
        })

        const after = await themeSnapshot(req.id)
        if (before && after) {
            const movedTo = before.qualificationUnitId !== after.qualificationUnitId ? await unitName(after.qualificationUnitId) : null
            const message = themeEditMessage(themeEdit(before, after, movedTo))
            if (message) {
                await notifyCurriculumChange(
                    { message, partId: req.id, unitId: after.qualificationUnitId },
                    { partIds: [req.id], unitIds: [before.qualificationUnitId, after.qualificationUnitId] },
                    getRequester(req)?.id,
                )
            }
        }

        res.json({
            status: 200,
            success: true,
            part: updatedPart
        })
    }
    catch (error) {
        if (error.code === 'P2025') {
            return next({ ...error, message: 'Part not found.' })
        }
        next(error)
    }
});

// The theme's projects in a new order, e.g. from the content editor: { projectOrder } has
// exactly the theme's projects. Only their places change; the followers are told.
router.put("/:id/project_order", parseId, async (req: RequestWithId, res, next) => {
    try {
        const order = req.body?.projectOrder;
        if (!Array.isArray(order)) throw new HttpError(400, "projectOrder missing or not an array.");
        const ids = order.map(Number);
        if (ids.some(id => !Number.isInteger(id)) || new Set(ids).size !== ids.length) {
            throw new HttpError(400, "Virheellinen projektien järjestys.");
        }

        const before = await themeSnapshot(req.id);
        if (!before) throw new HttpError(404, "Teemaa ei löytynyt.");
        const current = before.projects.map(p => p.qualificationProjects.id);
        if (current.length !== ids.length || !current.every(id => ids.includes(id))) {
            throw new HttpError(400, "Teeman projektit ovat muuttuneet. Lataa sivu uudelleen ja yritä uudestaan.");
        }

        await prisma.$transaction(ids.map((projectId, index) => prisma.qualificationProjectsPartsRelation.updateMany({
            where: { qualificationUnitPartId: req.id, qualificationProjectId: projectId },
            data: { partOrderIndex: index },
        })));

        const after = await themeSnapshot(req.id);
        const message = after ? themeEditMessage(themeEdit(before, after)) : null;
        if (after && message) {
            await notifyCurriculumChange(
                { message, partId: req.id, unitId: after.qualificationUnitId },
                { partIds: [req.id], unitIds: [after.qualificationUnitId] },
                getRequester(req)?.id,
            );
        }

        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export const PartsRouter = router;
