import { teamMateIds } from "../utils/project-teams.js";
import { acknowledgeProjectCompetences } from "../utils/project-competences.js";
import express, { type NextFunction, type Response } from "express";
import { parseId } from "../utils/middleware.js";
import { publishNotification } from "../redis.js";
import { getRequester } from "../utils/requester.js";
import { reviewNotification, statusChange, type ProjectStatus } from "../utils/project-status.js";
import prisma, { enumAssignedProjectsForStudentsProjectStatus } from "prisma-orm";
import { checkRequiredFields } from "../utils/checkRequiredFields.js";
import { type RequestWithId } from "../types.js";
import { HttpError } from "../classes/HttpError.js";
import { checkIds, NeededType } from "../utils/checkIds.js";
import { projectCompetenceRequirementsInclude, toCompetenceRequirements } from "../utils/competenceRequirements.js";
import { logActivity } from "prisma-orm/activity";
import { notifyCurriculumChange, projectEditMessage, type ProjectEdit } from "../utils/curriculum-notifications.js";

/** The place after the last project of a theme (part_order_index). */
async function nextPartOrderIndex(db: Pick<typeof prisma, "qualificationProjectsPartsRelation">, partId: number) {
    const last = await db.qualificationProjectsPartsRelation.aggregate({ where: { qualificationUnitPartId: partId }, _max: { partOrderIndex: true } });
    return (last._max.partOrderIndex ?? -1) + 1;
}

const router = express();

interface ProjectBody {
    name: string
    description: string,
    materials: string,
    duration: string,
    includedInParts: [string],
    competenceRequirements: [string],
    tags: [string],
    isActive: boolean
    /** NORMAL when not given (issue #82). */
    type?: string
    groupMin?: number
    groupMax?: number
}

const PROJECT_TYPES = ["NORMAL", "QUICK_TEST", "GROUP", "TEST", "EXTERNAL", "DEMO"] as const;

/** A project without its external task key (#85): the key's hash and hint are not given out. */
function withoutKey<T extends object>(project: T) {
    const { externalKeyHash: _hash, externalKeyHint: _hint, externalKeyCreatedAt: _created, ...rest } = project as T & Record<string, unknown>;
    return rest as Omit<T, "externalKeyHash" | "externalKeyHint" | "externalKeyCreatedAt">;
}

/** A group work's team size (#84) from a request: only the given fields, 1 ≤ min ≤ max ≤ 10. */
function groupSize(body: { groupMin?: unknown, groupMax?: unknown }) {
    const out: { groupMin?: number, groupMax?: number } = {};
    for (const field of ["groupMin", "groupMax"] as const) {
        if (body[field] === undefined || body[field] === null) continue;
        const value = Number(body[field]);
        if (!Number.isInteger(value) || value < 1 || value > 10) throw new HttpError(400, "Ryhmän koon pitää olla 1–10.");
        out[field] = value;
    }
    if (out.groupMin !== undefined && out.groupMax !== undefined && out.groupMin > out.groupMax) {
        throw new HttpError(400, "Ryhmän vähimmäiskoko ei voi olla suurempi kuin enimmäiskoko.");
    }
    return out;
}

/** The project's type from a request, or undefined when not given. */
function projectType(value: unknown) {
    if (value === undefined || value === null) return undefined;
    if (!PROJECT_TYPES.includes(value as typeof PROJECT_TYPES[number])) {
        throw new HttpError(400, "Tuntematon projektin tyyppi.");
    }
    return value as typeof PROJECT_TYPES[number];
}

router.get("/", async (req, res, next) => {
    try {
        const projects = await prisma.qualificationProject.findMany({
            orderBy: { id: 'desc' },
            include: {
                tags: {
                    include: {
                        qualificationProjectTags: true
                    }
                },
                competenceRequirements: projectCompetenceRequirementsInclude
            }
        })

        const parsedProjects = projects.map(project => ({
            ...withoutKey(project),
            tags: project.tags.map(tag => ({ ...tag.qualificationProjectTags })),
            competenceRequirements: toCompetenceRequirements(project.competenceRequirements),
        }))

        res.json({
            status: 200,
            success: true,
            projects: parsedProjects
        })

    } catch (error) {
        next(error)
    }
});

router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const project = await prisma.qualificationProject.findFirst({
            where: {
                id: req.id
            },
            include: {
                parts: {
                    where: {
                        qualificationProjectId: req.id
                    },
                    include: { qualificationUnitParts: true }
                },
                tags: {
                    include: {
                        qualificationProjectTags: true
                    }
                },
                competenceRequirements: projectCompetenceRequirementsInclude
            }
        })

        const parsedProject = {
            ...withoutKey(project),
            parts: project.parts.map(part => ({ ...part.qualificationUnitParts })),
            tags: project.tags.map(tag => ({ ...tag.qualificationProjectTags })),
            competenceRequirements: toCompetenceRequirements(project.competenceRequirements)
        }

        res.json({
            status: 200,
            success: true,
            project: parsedProject
        })

    } catch (error) {
        next(error)
    }
})

router.get("/:id/linked_qualification_unit_parts", parseId, async (req: RequestWithId, res, next) => {
    try {
        const unitParts = await prisma.qualificationUnitPart.findMany({
            where: {
                projects: {
                    some: {
                        qualificationProjectId: req.id
                    }
                }
            },
            include: {
                projects: {
                    where: {
                        qualificationProjectId: req.id
                    },
                    include: {
                        qualificationProjects: true
                    }
                }
            }
        })

        const parsedUnitParts = unitParts.map(part => ({
            ...part,
            projects: part.projects.map(project => ({ ...withoutKey(project.qualificationProjects) }))
        }))

        res.json(parsedUnitParts);

    } catch (error) {
        next(error);
    }
});

router.post("/", async (req, res, next) => {
    console.log("req.body", req.body);
    try {
        const createdProject = await prisma.$transaction(async (transaction) => {
            const project: ProjectBody = req.body
            const type = projectType(project.type) ?? "NORMAL"

            const partsCount = await transaction.qualificationUnitPart.count({
                where: {
                    id: { in: project.includedInParts.map(id => Number(id)) }
                }
            })

            const competenceRequirementsCount = await transaction.qualificationCompetenceRequirement.count({
                where: {
                    id: { in: project.competenceRequirements.map(id => Number(id)) }
                }
            })

            const tagsCount = await transaction.qualificationProjectTag.count({
                where: {
                    id: { in: project.tags.map(id => Number(id)) }
                }
            })

            if (partsCount !== project.includedInParts.length) {
                throw new HttpError(400, "Unknown part ID.")
            }

            if (competenceRequirementsCount !== new Set(project.competenceRequirements.map(Number)).size) {
                throw new HttpError(400, "Unknown requirement ID.")
            }

            if (tagsCount !== project.tags.length) {
                throw new HttpError(400, "Unknown tag ID.")
            }

            const createdProject = await transaction.qualificationProject.create({
                data: {
                    name: project.name,
                    description: project.description,
                    materials: project.materials,
                    duration: Number(project.duration),
                    isActive: project.isActive,
                    type,
                    ...groupSize(project),
                    competenceRequirements: {
                        create: [...new Set(project.competenceRequirements.map(Number))]
                            .map(id => ({ qualificationCompetenceRequirementId: id }))
                    },
                    tags: {
                        create: project.tags.map(tagId => ({
                            qualificationProjectTags: { connect: { id: Number(tagId) } }
                        }))
                    }
                },
                select: {
                    id: true
                }
            })

            // A new project goes last in each of its themes.
            const partsRelations = project.includedInParts.map(async (id) => ({
                qualificationUnitPartId: Number(id),
                qualificationProjectId: createdProject.id,
                partOrderIndex: await nextPartOrderIndex(transaction, Number(id)),
            }))

            await transaction.qualificationProjectsPartsRelation.createMany({
                data: await Promise.all(partsRelations)
            })

            const returnedProject = await transaction.qualificationProject.findUnique({
                where: { id: createdProject.id },
                include: {
                    parts: {
                        include: {
                            qualificationUnitParts: true
                        }
                    },
                    tags: {
                        include: {
                            qualificationProjectTags: true
                        }
                    },
                    competenceRequirements: projectCompetenceRequirementsInclude
                }
            })
            return returnedProject
        })

        const parsedProject = {
            ...withoutKey(createdProject),
            parts: createdProject.parts.map(part => ({ ...part.qualificationUnitParts })),
            tags: createdProject.tags.map(tag => ({ ...tag.qualificationProjectTags })),
            competenceRequirements: toCompetenceRequirements(createdProject.competenceRequirements)
        }


        const themes = createdProject.parts.map(part => part.qualificationUnitParts)
        if (themes.length > 0) {
            await notifyCurriculumChange(
                {
                    message: `Uusi projekti "${createdProject.name}" lisättiin ${themes.length === 1 ? "teemaan" : "teemoihin"} ${themes.map(theme => `"${theme.name}"`).join(", ")}.`,
                    partId: themes[0].id, unitId: themes[0].qualificationUnitId, projectId: createdProject.id,
                },
                { partIds: themes.map(theme => theme.id), unitIds: themes.map(theme => theme.qualificationUnitId) },
                getRequester(req)?.id,
            )
        }

        res.json({
            status: 200,
            success: true,
            project: parsedProject
        });

    } catch (error) {
        next(error);
    }
});

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const updatedProjectFields: ProjectBody & { notifyStudents?: boolean } = req.body;
        const requiredFields = [
            "name",
            "description",
            "materials",
            "duration",
            "includedInParts",
            "competenceRequirements",
            "tags",
            "isActive"
        ]

        const missingFields = checkRequiredFields(updatedProjectFields, requiredFields)
        if (missingFields.length) {
            throw new HttpError(400, `Missing fields: ${missingFields}`)
        }

        checkIds(updatedProjectFields.competenceRequirements, NeededType.NUMBER)
        checkIds(updatedProjectFields.includedInParts, NeededType.NUMBER)
        checkIds(updatedProjectFields.tags, NeededType.NUMBER)

        // The project before the change, for telling the followers of its themes what changed.
        let before: { name: string; description: string | null; materials: string | null; duration: number | null; isActive: boolean; type: string; themes: { id: number; name: string | null; qualificationUnitId: number | null }[] } | null = null

        const updatedProject = await prisma.$transaction(async (transaction) => {
            const projectToUpdate = await transaction.qualificationProject.findFirst({
                where: { id: req.id },
                include: {
                    parts: {
                        include: {
                            qualificationUnitParts: true
                        }
                    }
                }
            })

            if (!projectToUpdate) {
                throw new HttpError(404, "Project not found.")
            }
            before = { ...projectToUpdate, themes: projectToUpdate.parts.map(part => part.qualificationUnitParts) }

            const requirementIds = [...new Set(updatedProjectFields.competenceRequirements.map(Number))]
            const knownRequirementsCount = await transaction.qualificationCompetenceRequirement.count({
                where: { id: { in: requirementIds } }
            })
            if (knownRequirementsCount !== requirementIds.length) {
                throw new HttpError(400, "Unknown requirement ID.")
            }

            const projectRemovedFromParts = projectToUpdate.parts
                .filter(part => !updatedProjectFields.includedInParts
                    .map(Number).includes(Number(part.qualificationUnitParts.id)))
                .map(part => part.qualificationUnitParts.id)

            const projectAddedToParts = updatedProjectFields.includedInParts
                .filter(id => !projectToUpdate.parts
                    .map(part => part.qualificationUnitParts.id)
                    .includes(Number(id))
                )

            await transaction.qualificationProject.update({
                where: { id: req.id },
                data: {
                    name: updatedProjectFields.name,
                    description: updatedProjectFields.description,
                    materials: updatedProjectFields.materials,
                    duration: Number(updatedProjectFields.duration),
                    isActive: updatedProjectFields.isActive,
                    ...(projectType(updatedProjectFields.type) ? { type: projectType(updatedProjectFields.type) } : {}),
                    ...groupSize(updatedProjectFields),
                    parts: {
                        // Added to a theme, the project goes last in it.
                        create: await Promise.all(projectAddedToParts.map(async id => ({
                            qualificationUnitPartId: Number(id),
                            partOrderIndex: await nextPartOrderIndex(transaction, Number(id)),
                        }))),
                        deleteMany: {
                            qualificationUnitPartId: {
                                in: projectRemovedFromParts
                            }
                        }
                    },
                    tags: {
                        deleteMany: {},
                        create: updatedProjectFields.tags.map(tagId => ({
                            qualificationProjectTags: { connect: { id: Number(tagId) } }
                        }))
                    },
                    competenceRequirements: {
                        deleteMany: {},
                        create: requirementIds.map(id => ({ qualificationCompetenceRequirementId: id }))
                    }
                }
            })

            if (updatedProjectFields.notifyStudents) {
                const students = await transaction.student.findMany({
                    where: {
                        assignedProjectsForStudent: {
                            some: {
                                projectId: projectToUpdate.id
                            }
                        }
                    }
                });

                console.log('students to notify:', students)

                const notificationPayload = {
                    recipients: students.map(student => student.userId),
                    notification: {
                        type: "ProjectUpdate",
                        projectId: projectToUpdate.id,
                        updateMessage: "Projektia päivitetty"
                    }
                };

                publishNotification(notificationPayload);
            }

            const updatedProject = await transaction.qualificationProject.findFirst({
                where: {
                    id: projectToUpdate.id
                },
                include: {
                    parts: {
                        include: {
                            qualificationUnitParts: true
                        }
                    },
                    tags: {
                        include: {
                            qualificationProjectTags: true
                        }
                    },
                    competenceRequirements: projectCompetenceRequirementsInclude
                }
            })

            return {
                ...withoutKey(updatedProject),
                parts: updatedProject.parts.map(part => ({ ...part.qualificationUnitParts })),
                tags: updatedProject.tags.map(tag => ({ ...tag.qualificationProjectTags })),
                competenceRequirements: toCompetenceRequirements(updatedProject.competenceRequirements)
            }
        })

        if (before) {
            const old = before as NonNullable<typeof before>
            const themesAfter = updatedProject.parts as { id: number; name: string | null; qualificationUnitId: number | null }[]
            const beforeIds = old.themes.map(theme => theme.id)
            const afterIds = themesAfter.map(theme => theme.id)
            const edit: ProjectEdit = {
                name: updatedProject.name,
                detailsChanged: old.name !== updatedProject.name || old.description !== updatedProject.description
                    || old.materials !== updatedProject.materials || old.duration !== updatedProject.duration || old.type !== updatedProject.type,
                addedTo: themesAfter.filter(theme => !beforeIds.includes(theme.id)).map(theme => theme.name ?? ""),
                removedFrom: old.themes.filter(theme => !afterIds.includes(theme.id)).map(theme => theme.name ?? ""),
                active: old.isActive !== updatedProject.isActive ? updatedProject.isActive : undefined,
            }
            const message = projectEditMessage(edit)
            const themes = [...themesAfter, ...old.themes.filter(theme => !afterIds.includes(theme.id))]
            if (message && themes.length > 0) {
                await notifyCurriculumChange(
                    { message, partId: themes[0].id, unitId: themes[0].qualificationUnitId, projectId: updatedProject.id },
                    { partIds: themes.map(theme => theme.id), unitIds: themes.map(theme => theme.qualificationUnitId) },
                    getRequester(req)?.id,
                )
            }
        }

        res.json({
            status: 200,
            success: true,
            project: updatedProject
        })

    } catch (error) {
        next(error)
    }
})

// A teacher accepts a returned project or returns it for corrections (see utils/project-status.ts).
router.patch("/:id/change_status", parseId, async (req: RequestWithId, res: Response, next: NextFunction) => {
    try {
        // competenceIds (#62): the project's osaamiset to acknowledge with the acceptance; all of
        // them when not given, none with an empty list.
        const { status, studentId, teacherComment, competenceIds }: { status: ProjectStatus, studentId: string, teacherComment?: string | null, competenceIds?: unknown[] } = req.body

        checkIds({ studentId }, NeededType.NUMBER)
        if (status !== "ACCEPTED" && status !== "REJECTED") {
            throw new HttpError(400, "Tilan pitää olla ACCEPTED tai REJECTED.")
        }

        const requester = getRequester(req)
        const where = { studentId_projectId: { studentId: Number(studentId), projectId: req.id } }
        const current = await prisma.assignedProjectsForStudent.findUnique({ where })
        if (!current) {
            throw new HttpError(404, "Opiskelija ei ole valinnut projektia.")
        }

        if (competenceIds !== undefined && !Array.isArray(competenceIds)) {
            throw new HttpError(400, "competenceIds pitää olla lista.")
        }
        const statusFields = statusChange(current, status, { requester, teacherComment: teacherComment ?? undefined, worktimeEntries: 0 })
        // The acceptance and its acknowledgements are saved together; a group work's review is
        // the whole team's (#84).
        const { project, acknowledged, members } = await prisma.$transaction(async tx => {
            const members = await teamMateIds(tx, Number(studentId), req.id)
            const data = { ...statusFields, ...(teacherComment !== undefined ? { teacherComment } : {}) }
            const project = await tx.assignedProjectsForStudent.update({ where, data })
            await tx.assignedProjectsForStudent.updateMany({ where: { projectId: req.id, studentId: { in: members.filter(id => id !== Number(studentId)) } }, data })
            let acknowledged = 0
            if (status === "ACCEPTED") {
                for (const memberId of members) {
                    const result = await acknowledgeProjectCompetences(tx, {
                        studentId: memberId, projectId: req.id, competenceIds,
                        acknowledgedById: requester?.type === "TEACHER" ? requester.id : null,
                    })
                    if (memberId === Number(studentId)) acknowledged = result.acknowledged
                }
            }
            return { project, acknowledged, members }
        })

        for (const memberId of members) {
            publishNotification(reviewNotification(memberId, project.projectId, status, project.teacherComment, acknowledged))
        }
        await logActivity(members.map(subjectUserId => ({
            action: status === "ACCEPTED" ? "PROJECT_ACCEPT" as const : "PROJECT_REJECT" as const,
            userId: requester?.id, subjectUserId, projectId: req.id,
            details: {
                ...(members.length > 1 ? { team: true } : {}),
                ...(status === "ACCEPTED" && subjectUserId === Number(studentId) ? { acknowledged } : {}),
            },
        })))

        return res.json({
            status: 200,
            success: true,
            message: `Status changed to '${project.projectStatus}'`,
            acknowledged,
        })
    }
    catch (error) {
        next(error)
    }
})

export const ProjectsRouter = router;
