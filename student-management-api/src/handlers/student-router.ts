import { teamMateIds } from "../utils/project-teams.js";
import { testAccess } from "../utils/test-access.js";
import { addSchoolDays, dayToDate, helsinkiDay, schoolHolidays } from "../utils/school-days.js";
import { acknowledgeProjectCompetences } from "../utils/project-competences.js";
import express, { type Request } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { parseId } from "../utils/middleware.js";
import prisma from "prisma-orm";
import { type RequestWithId } from "../types.js";
import type { enumAssignedProjectsForStudentsProjectStatus, enumStudentsQualificationCompletion, enumUsersScope, Student, StudentGroup, User } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { checkRequiredFields } from "../utils/checkRequiredFields.js";
import { checkIds, NeededType } from "../utils/checkIds.js";
import { publishNotification } from "../redis.js";
import { findCurrentQualification } from "../eperusteet/sync.js";
import { DEFAULT_STUDENT_EDUCATION_CODE } from "../eperusteet/config.js";
import { assertCanActForStudent, getRequester, isStudent } from "../utils/requester.js";
import { isLockedForStudent, reviewNotification, statusChange, type ProjectStatus } from "../utils/project-status.js";
import { assertWorktimeEntryEditable, checkWorktimeEntry } from "../utils/worktime.js";
import { teachersOfStudentProject } from "../utils/teacher-scope.js";
import { logActivity } from "prisma-orm/activity";
import { markProjectsDone } from "../utils/completed-projects.js";

const router = express.Router();

interface RequestWithAssignProjectToStudentBody extends Request {
    body: {
        studentId: string,
        projectId: string,
    }
}

interface RequestWithUpdateStudentProjectBody extends Request {
    body: {
        studentId: string,
        projectId: string,
        update: {
            projectPlan?: string
            projectReport?: string
            projectStatus?: enumAssignedProjectsForStudentsProjectStatus
            teacherComment?: string
            startDate?: string
            deadlineDate?: string
        }
    }
}

interface DecodedJwtPayload extends JwtPayload {
    user: {
        id: number
        type: enumUsersScope,
        isSetup: boolean
    }
}

interface StudentSetupWithIdRequest extends RequestWithId {
    body: {
        qualificationCompletion: enumStudentsQualificationCompletion
        /** Koulutuskoodi, e.g. "341102". Defaults to DEFAULT_STUDENT_EDUCATION_CODE. */
        qualificationCode?: string
        /**
         * Deprecated: a peruste id. Only its koulutuskoodi is used, so a new student
         * always starts on the peruste in force, even if an older one is sent.
         */
        qualificationId?: string
    }
}

async function resolveEducationCode(qualificationCode?: string, qualificationId?: string): Promise<string> {
    if (qualificationCode) {
        return qualificationCode
    }

    if (qualificationId && !Number.isNaN(Number(qualificationId))) {
        const named = await prisma.qualification.findUnique({ where: { id: Number(qualificationId) } })
        if (named?.educationCode) {
            return named.educationCode
        }
    }

    return DEFAULT_STUDENT_EDUCATION_CODE
}

interface ParsedStudent {
    id: number,
    groupId: string;
    qualificationTitleId: number | null;
    qualificationId: number | null;
    qualificationCompletion: enumStudentsQualificationCompletion;
}

type StudentWithUserAndGroup = Student & { users: User, group: StudentGroup | null };

const parseStudent = (student: StudentWithUserAndGroup): ParsedStudent | null => {
    const returnStudent: ParsedStudent = {
        id: student.users.id,
        // A student without a group (e.g. no group from Entra) has no group id.
        groupId: student.group?.groupName || null,
        ...student.users,
        qualificationTitleId: student.qualificationTitleId,
        qualificationId: student.qualificationId,
        qualificationCompletion: student.qualificationCompletion,
    };

    return returnStudent || null;
};

router.get("/", async (req, res, next) => {
    try {
        const students = await prisma.student.findMany({
            include: {
                group: true,
                users: true,
                // The vastuuohjaaja, so that the list shows a student without one.
                advisor: { select: { users: { select: { id: true, firstName: true, lastName: true } } } }
            }
        })

        res.json({
            status: 200,
            success: true,
            students: students.map(({ advisor, ...student }) => ({ ...parseStudent(student), advisor: advisor?.users ?? null }))
        })
    } catch (error) {
        next(error)
    }
})

// A teacher marks projects the student has done before, e.g. in the old OSSI, done:
// { projectIds, note?, acknowledgeCompetences? (default true) }. Reviewers only (teacher-roles).
router.post("/:id/completed-projects", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = getRequester(req)
        if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja voi kuitata projekteja tehdyiksi.")
        const result = await markProjectsDone({
            studentId: req.id,
            projectIds: req.body?.projectIds,
            note: req.body?.note,
            acknowledgeCompetences: req.body?.acknowledgeCompetences,
            teacherId: requester?.id ?? null,
        })
        await logActivity(result.marked.map(projectId => ({
            action: "PROJECT_MARK_DONE" as const, userId: requester?.id, subjectUserId: req.id, projectId,
        })))
        res.json({ status: 200, success: true, marked: result.marked.length, alreadyDone: result.alreadyDone.length, acknowledged: result.acknowledged })
    } catch (error) {
        next(error)
    }
})

router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const student = await prisma.student.findUnique({
            where: { userId: req.id },
            include: {
                group: true,
                users: true
            }
        })

        if (!student) {
            throw new HttpError(404, "Student not found")
        }

        const parsedStudent = parseStudent(student)

        res.json({
            status: 200,
            success: true,
            student: parsedStudent
        })
    } catch (error) {
        next(error)
    }
})

router.get("/:id/studying_qualification", parseId, async (req: RequestWithId, res, next) => {
    try {
        const student = await prisma.student.findUnique({ where: { userId: req.id } })

        if (!student) {
            throw new HttpError(404, "Student not found")
        }

        if (!student.qualificationId) {
            throw new HttpError(404, "qualificationId missing or it's null")
        }

        const studyingQualification = await prisma.qualification.findFirst({ where: { id: student.qualificationId } })

        if (!studyingQualification) {
            throw new HttpError(404, "Studying qualification not found")
        }

        res.json(studyingQualification)
    } catch (error) {
        next(error)
    }
})

router.get("/:id/studying_qualification_title", parseId, async (req: RequestWithId, res, next) => {
    try {
        const student = await prisma.student.findUnique({ where: { userId: req.id } })

        if (!student) {
            throw new HttpError(404, "Student not found")
        }

        if (student.qualificationTitleId === null) {
            res.json(null)
        } else {
            const studyingQualificationTitle = await prisma.qualificationTitle.findUnique({ where: { id: student.qualificationTitleId } })
            res.json(studyingQualificationTitle)
        }

    } catch (error) {
        next(error)
    }
})

router.get("/:id/assigned_qualification_units", parseId, async (req: RequestWithId, res, next) => {
    try {
        const student = await prisma.student.findUnique({ where: { userId: req.id } })
        const unitIds = (await prisma.assignedQualificationUnitsForStudent.findMany({ where: { studentId: req.id } })).map(set => set.qualificationUnitId)
        const units = await prisma.qualificationUnit.findMany({
            where: { id: { in: unitIds } },
            include: {
                // Scope (osp) as defined in the student's own peruste.
                qualifications: student?.qualificationId
                    ? { where: { qualificationId: student.qualificationId } }
                    : false
            }
        })

        res.json(units.map(({ qualifications, ...unit }) => ({
            ...unit,
            scope: qualifications?.[0]?.scope ?? unit.scope
        })))
    } catch (error) {
        next(error)
    }
})

const reviewerInclude = { select: { users: { select: { id: true, firstName: true, lastName: true } } } } as const

const toReviewer = (reviewer: { users: { id: number, firstName: string, lastName: string } } | null) => reviewer?.users ?? null

router.get("/:id/assigned_projects", parseId, async (req: RequestWithId, res) => {
    const foundAssignedProjects = await prisma.assignedProjectsForStudent.findMany({
        where: { studentId: req.id },
        include: {
            qualificationProjects: true,
            worktimeEntries: true,
            reviewedBy: reviewerInclude
        }
    })

    const assignedProjects = foundAssignedProjects.map(({ qualificationProjects, reviewedBy, ...rest }) => ({
        ...rest,
        reviewedBy: toReviewer(reviewedBy),
        parentProject: qualificationProjects
    }))

    console.log("log from assigned_projects post ", { ...assignedProjects })

    res.json({
        status: 200,
        success: true,
        assignedProjects
    })
})

router.get("/:id/single_assigned_project/:projectId", parseId, async (req: RequestWithId & { params: { projectId: any } }, res, next) => {
    try {
        const projectId = req.params.projectId
        checkIds({ projectId }, NeededType.NUMBER)
        const foundAssignedProject = await prisma.assignedProjectsForStudent.findFirst({
            where: {
                studentId: req.id,
                projectId: Number(projectId)
            },
            include: {
                qualificationProjects: true,
                worktimeEntries: {
                    where: {
                        studentId: req.id,
                        projectId: Number(projectId)
                    }
                },
                reviewedBy: reviewerInclude
            }
        })

        if (!foundAssignedProject) {
            throw new HttpError(404, "Assignment not found")
        }

        const assignedProject = {
            ...foundAssignedProject,
            reviewedBy: toReviewer(foundAssignedProject.reviewedBy),
            parentProject: foundAssignedProject.qualificationProjects
        }
        res.json({
            status: 200,
            success: true,
            project: assignedProject
        })

    } catch (error) {
        console.log(error)
        next(error)
    }
})

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

async function getStudentWithQualification(transaction: Transaction, studentId: number) {
    const student = await transaction.student.findUnique({ where: { userId: studentId } })

    if (!student) {
        throw new HttpError(404, "Student not found")
    }
    if (!student.qualificationId) {
        throw new HttpError(400, "The student has no qualification yet.")
    }

    return student as typeof student & { qualificationId: number }
}

async function getQualificationMandatoryUnitIds(transaction: Transaction, qualificationId: number) {
    return (await transaction.qualificationUnitInQualification.findMany({
        where: { qualificationId, isMandatory: true },
        select: { qualificationUnitId: true }
    })).map(row => row.qualificationUnitId)
}

async function getTitleMandatoryUnitIds(transaction: Transaction, titleId: number | null) {
    if (titleId === null) return []

    return (await transaction.mandatoryQualificationUnitsForTitle.findMany({
        where: { titleId },
        select: { unitId: true }
    })).map(row => row.unitId)
}

// Sets the tutkintonimike of a full-qualification student and the units that come
// with it: adds the new title's mandatory units and removes the previous title's
// mandatory units, unless the qualification or the new title also requires them.
router.post("/:id/qualification_title", parseId, async (req: RequestWithId, res, next) => {
    try {
        const qualificationTitleId = Number(req.body?.qualificationTitleId)

        if (!Number.isInteger(qualificationTitleId)) {
            throw new HttpError(400, "qualificationTitleId missing or it is not number")
        }

        await prisma.$transaction(async (transaction) => {
            const student = await getStudentWithQualification(transaction, req.id)

            if (student.qualificationCompletion !== "FULL_COMPLETION") {
                throw new HttpError(400, "A tutkintonimike can only be chosen for a student completing the whole qualification.")
            }

            const title = await transaction.qualificationTitle.findUnique({ where: { id: qualificationTitleId } })

            if (!title) {
                throw new HttpError(404, "qualificationTitle not found")
            }
            if (title.qualificationId !== student.qualificationId) {
                throw new HttpError(400, "The tutkintonimike does not belong to the student's peruste.")
            }

            const qualificationUnits = await getQualificationMandatoryUnitIds(transaction, student.qualificationId)
            const newTitleUnits = await getTitleMandatoryUnitIds(transaction, title.id)
            const previousTitleUnits = await getTitleMandatoryUnitIds(transaction, student.qualificationTitleId)

            const keep = new Set([...qualificationUnits, ...newTitleUnits])
            const remove = previousTitleUnits.filter(unitId => !keep.has(unitId))

            if (remove.length > 0) {
                await transaction.assignedQualificationUnitsForStudent.deleteMany({
                    where: { studentId: req.id, qualificationUnitId: { in: remove } }
                })
            }

            await transaction.assignedQualificationUnitsForStudent.createMany({
                data: [...keep].map(unitId => ({ studentId: req.id, qualificationUnitId: unitId })),
                skipDuplicates: true
            })

            await transaction.student.update({
                where: { userId: req.id },
                data: { qualificationTitleId: title.id }
            })
        })

        res.json({
            status: 200,
            success: true,
        })

    } catch (error) {
        next(error)
    }
})

// Changes how the student completes the qualification: the whole qualification
// (FULL_COMPLETION) or only some units (PARTIAL_COMPLETION). The student's units stay; to the
// whole qualification its mandatory units are added, and a partial one has no tutkintonimike.
// Staff only.
router.post("/:id/qualification_completion", parseId, async (req: RequestWithId, res, next) => {
    try {
        if (getRequester(req)?.type !== "TEACHER") {
            throw new HttpError(403, "Only staff can change how a student completes the qualification.")
        }

        const qualificationCompletion = req.body?.qualificationCompletion

        if (qualificationCompletion !== "FULL_COMPLETION" && qualificationCompletion !== "PARTIAL_COMPLETION") {
            throw new HttpError(400, "qualificationCompletion must be FULL_COMPLETION or PARTIAL_COMPLETION")
        }

        const previous = await prisma.$transaction(async (transaction) => {
            const student = await getStudentWithQualification(transaction, req.id)

            if (student.qualificationCompletion === qualificationCompletion) {
                return null
            }

            if (qualificationCompletion === "FULL_COMPLETION") {
                const mandatory = await getQualificationMandatoryUnitIds(transaction, student.qualificationId)
                await transaction.assignedQualificationUnitsForStudent.createMany({
                    data: mandatory.map(unitId => ({ studentId: req.id, qualificationUnitId: unitId })),
                    skipDuplicates: true
                })
            }

            await transaction.student.update({
                where: { userId: req.id },
                data: {
                    qualificationCompletion,
                    ...(qualificationCompletion === "PARTIAL_COMPLETION" ? { qualificationTitleId: null } : {})
                }
            })

            return student.qualificationCompletion
        })

        if (previous !== null) {
            await logActivity({
                action: "HOKS_COMPLETION_CHANGE",
                userId: getRequester(req)?.id,
                subjectUserId: req.id,
                details: { from: previous, to: qualificationCompletion }
            })
        }

        res.json({
            status: 200,
            success: true,
        })
    } catch (error) {
        next(error)
    }
})

// Adds one unit of the student's own peruste to the student.
router.post("/:id/assigned_qualification_units", parseId, async (req: RequestWithId, res, next) => {
    try {
        const qualificationUnitId = Number(req.body?.qualificationUnitId)

        if (!Number.isInteger(qualificationUnitId)) {
            throw new HttpError(400, "qualificationUnitId missing or it is not number")
        }

        await prisma.$transaction(async (transaction) => {
            const student = await getStudentWithQualification(transaction, req.id)

            const inQualification = await transaction.qualificationUnitInQualification.findUnique({
                where: { qualificationId_qualificationUnitId: { qualificationId: student.qualificationId, qualificationUnitId } },
                include: { qualificationUnit: { select: { isActive: true } } }
            })

            if (!inQualification) {
                throw new HttpError(400, "The unit does not belong to the student's peruste.")
            }

            if (!inQualification.qualificationUnit.isActive) {
                throw new HttpError(400, "The unit has been taken out of use.")
            }

            await transaction.assignedQualificationUnitsForStudent.createMany({
                data: [{ studentId: req.id, qualificationUnitId }],
                skipDuplicates: true
            })
        })
        await logActivity({ action: "HOKS_UNIT_ADD", userId: getRequester(req)?.id, subjectUserId: req.id, details: { qualificationUnitId } })

        res.json({
            status: 200,
            success: true,
        })
    } catch (error) {
        next(error)
    }
})

// Removes one unit from the student. Units that are mandatory for a
// full-qualification student (qualification or tutkintonimike) cannot be removed.
router.delete("/:id/assigned_qualification_units/:unitId", parseId, async (req: RequestWithId & { params: { unitId: string } }, res, next) => {
    try {
        const qualificationUnitId = Number(req.params.unitId)

        if (!Number.isInteger(qualificationUnitId)) {
            throw new HttpError(400, "unitId is not a number")
        }

        await prisma.$transaction(async (transaction) => {
            const student = await getStudentWithQualification(transaction, req.id)

            if (student.qualificationCompletion === "FULL_COMPLETION") {
                const mandatory = new Set([
                    ...await getQualificationMandatoryUnitIds(transaction, student.qualificationId),
                    ...await getTitleMandatoryUnitIds(transaction, student.qualificationTitleId),
                ])

                if (mandatory.has(qualificationUnitId)) {
                    throw new HttpError(400, "A mandatory unit cannot be removed from a student completing the whole qualification.")
                }
            }

            await transaction.assignedQualificationUnitsForStudent.deleteMany({
                where: { studentId: req.id, qualificationUnitId }
            })
        })
        await logActivity({ action: "HOKS_UNIT_REMOVE", userId: getRequester(req)?.id, subjectUserId: req.id, details: { qualificationUnitId } })

        res.json({
            status: 200,
            success: true,
        })
    } catch (error) {
        next(error)
    }
})

router.post("/assignProjectToStudent", async (req: RequestWithAssignProjectToStudentBody, res, next) => {
    try {
        const { studentId, projectId } = req.body

        checkIds({ studentId, projectId }, NeededType.NUMBER)

        const parsedStudentId = parseInt(studentId)
        const parsedProjectId = parseInt(projectId)
        const requester = getRequester(req)
        assertCanActForStudent(requester, parsedStudentId)

        const student = await prisma.student.findUnique({ where: { userId: parsedStudentId } })

        if (!student) {
            throw new HttpError(404, "student not found")
        }

        const assignedProject = await prisma.$transaction(async (transaction) => {
            const project = await transaction.qualificationProject.findUnique({ where: { id: parsedProjectId } })

            if (!project) {
                throw new HttpError(404, "project not found")
            }

            // A group work is started as a team (#84).
            if (project.type === "GROUP") {
                throw new HttpError(400, "Ryhmätyö aloitetaan ryhmässä: perusta ryhmä tai liity odottavaan ryhmään.")
            }
            // A test opens when its theme is done or a teacher opens it (#83).
            if (project.type === "TEST" && !(await testAccess(parsedStudentId, parsedProjectId)).open) {
                throw new HttpError(403, "Testi ei ole vielä auki: tee ensin teeman muut projektit.")
            }
            // A näyttö opens when the unit's other projects are accepted or a teacher opens it.
            if (project.type === "DEMO" && !(await testAccess(parsedStudentId, parsedProjectId)).open) {
                throw new HttpError(403, "Näyttö ei ole vielä auki: tee ensin tutkinnon osan muut projektit.")
            }

            const alreadyAssignedProject = await transaction.assignedProjectsForStudent.findFirst({
                where: {
                    studentId: parsedStudentId,
                    projectId: parsedProjectId
                }
            })

            if (alreadyAssignedProject) {
                throw new HttpError(403, `Already assigned project ${parsedProjectId} to student ${studentId}`)
            }

            // A näyttö gets its deadline at the start: its duration in school days, which a teacher can move.
            const deadlineDate = project.type === "DEMO" && (project.duration ?? 0) > 0
                ? dayToDate(addSchoolDays(helsinkiDay(), project.duration!, await schoolHolidays()))
                : undefined

            const assignedProject = await transaction.assignedProjectsForStudent.create({
                data: {
                    studentId: parsedStudentId,
                    projectId: parsedProjectId,
                    deadlineDate,
                }
            })
            await transaction.student.update({
                where: {
                    userId: student.userId,
                },
                data: {
                    assignedProjectsForStudent: {
                        connect: {
                            studentId_projectId: {
                                studentId: parsedStudentId,
                                projectId: parsedProjectId
                            }
                        }
                    }
                }
            })
            return assignedProject
        })
        await logActivity({ action: "PROJECT_START", userId: requester?.id, subjectUserId: parsedStudentId, projectId: parsedProjectId })

        res.json({
            status: 200,
            success: true,
            message: "Successfully added project"
        })

    } catch (error) {
        next(error);
    }
})

router.delete("/unassignProjectFromStudent", async (req, res, next) => {
    try {
        console.log("removed ", req.body)
        const { studentId, projectId } = req.body

        checkIds({ studentId, projectId }, NeededType.NUMBER)

        const parsedStudentId = parseInt(studentId)
        const parsedProjectId = parseInt(projectId)
        const requester = getRequester(req)
        assertCanActForStudent(requester, parsedStudentId)

        // A student who quits a group work is removed from the team; the others go on (#84).
        const leftTeam = await prisma.$transaction(async transaction => {
            const assignedProject = await transaction.assignedProjectsForStudent.findFirst({
                where: {
                    studentId: parsedStudentId,
                    projectId: parsedProjectId
                }
            })
            if (!assignedProject) {
                throw new HttpError(404, `No assigned project found for student ${studentId} and project ${projectId}`)
            }
            // Cancelling deletes the plan, report and worktime entries, so a student can cancel
            // only a project at work (e.g. one chosen by mistake); a teacher can remove any.
            if (isStudent(requester) && (assignedProject.projectStatus ?? "WORKING") !== "WORKING") {
                throw new HttpError(400, "Vain työn alla olevan projektin valinnan voi perua.")
            }
            const others = (await teamMateIds(transaction, parsedStudentId, parsedProjectId)).filter(id => id !== parsedStudentId)
            const membership = await transaction.projectTeamMember.findUnique({
                where: { projectId_studentId: { projectId: parsedProjectId, studentId: parsedStudentId } }, select: { teamId: true },
            })
            if (membership) {
                await transaction.projectTeamMember.delete({ where: { teamId_studentId: { teamId: membership.teamId, studentId: parsedStudentId } } })
                if (others.length === 0) await transaction.projectTeam.deleteMany({ where: { id: membership.teamId, members: { none: {} } } })
            }
            await transaction.assignedProjectsForStudent.delete({
                where: {
                    studentId_projectId: {
                        studentId: parsedStudentId,
                        projectId: parsedProjectId
                    }
                }
            })
            return membership ? others : []
        })
        await logActivity({
            action: "PROJECT_CANCEL", userId: requester?.id, subjectUserId: parsedStudentId, projectId: parsedProjectId,
            details: leftTeam.length ? { leftTeam: true } : null,
        })

        if (leftTeam.length) {
            const [student, project] = await Promise.all([
                prisma.user.findUnique({ where: { id: parsedStudentId }, select: { firstName: true, lastName: true } }),
                prisma.qualificationProject.findUnique({ where: { id: parsedProjectId }, select: { name: true } }),
            ])
            publishNotification({
                recipients: leftTeam,
                notification: {
                    type: "ProjectUpdate", projectId: parsedProjectId,
                    updateMessage: `${student?.firstName ?? ""} ${student?.lastName ?? ""} lopetti ryhmätyön ${project?.name ?? ""}. Ryhmä jatkaa ilman häntä.`,
                },
            })
        }
        res.json({
            status: 200,
            success: true,
            message: `Successfully unassigned project ${req.body.projectId}`
        })
    } catch (error) {
        next(error)
    }
})

// A worktime entry for a project, a workday of an internship (internshipId; työpäiväkirja),
// or general study time when neither is given (#66).
router.post("/createWorktimeEntry", async (req, res, next) => {
    try {
        const { studentId, projectId, internshipId, entry } = req.body ?? {}
        checkIds({ studentId }, NeededType.NUMBER)
        const general = projectId === undefined || projectId === null || projectId === ""
        if (!general) checkIds({ projectId }, NeededType.NUMBER)
        const forInternship = !(internshipId === undefined || internshipId === null || internshipId === "")
        if (forInternship) checkIds({ internshipId }, NeededType.NUMBER)
        if (!entry) {
            throw new HttpError(400, "missing entry object")
        }

        const parsedStudentId = parseInt(studentId)
        assertCanActForStudent(getRequester(req), parsedStudentId)

        const student = await prisma.student.findUnique({ where: { userId: parsedStudentId } })
        if (!student) {
            throw new HttpError(404, "student not found")
        }

        const data = await checkWorktimeEntry(parsedStudentId, general ? null : parseInt(projectId), entry, undefined, forInternship ? parseInt(internshipId) : null)
        const newEntry = await prisma.worktimeEntries.create({ data })

        res.json({
            status: 200,
            success: true,
            message: "Työaika kirjattu.",
            entry: newEntry
        })
    } catch (error) {
        next(error)
    }
})

// Changes the times and description of an entry; its project or internship stays (#59).
router.put("/updateWorktimeEntry", async (req, res, next) => {
    try {
        const { id, entry } = req.body ?? {}
        checkIds({ id }, NeededType.NUMBER)
        if (!entry) {
            throw new HttpError(400, "missing entry object")
        }
        const current = await prisma.worktimeEntries.findUnique({ where: { id: parseInt(id) } })
        if (!current) {
            throw new HttpError(404, "Kirjausta ei löytynyt.")
        }
        assertCanActForStudent(getRequester(req), current.studentId)
        await assertWorktimeEntryEditable(current)

        const { startDate, endDate, description } = await checkWorktimeEntry(current.studentId, current.projectId, entry, current.id, current.internshipId)
        const updated = await prisma.worktimeEntries.update({
            where: { id: current.id },
            // A rejected workday that is changed waits for the job supervisor again.
            data: {
                startDate, endDate, description,
                ...(current.reviewStatus === "REJECTED" ? { reviewStatus: null, reviewedAt: null, reviewedById: null } : {}),
            },
        })

        res.json({
            status: 200,
            success: true,
            message: "Kirjaus päivitetty.",
            entry: updated
        })
    } catch (error) {
        next(error)
    }
})

router.delete("/deleteWorktimeEntry", async (req, res, next) => {
    try {
        const { id } = req.body
        checkIds({ id }, NeededType.NUMBER)
        const parsedId = parseInt(id)
        const requester = getRequester(req)
        const entry = await prisma.$transaction(async transaction => {
            const entry = await transaction.worktimeEntries.findUnique({ where: { id: parsedId } })
            if (!entry) {
                throw new HttpError(404, `No entry found ${parsedId}`)
            }
            assertCanActForStudent(requester, entry.studentId)
            await assertWorktimeEntryEditable(entry)
            await transaction.worktimeEntries.delete({ where: { id: parsedId } })
            return entry
        })
        res.json({
            status: 200,
            success: true,
            message: `Successfully deleted entry ${parsedId}`,
            entry

        })
    } catch (error) {
        next(error)
    }
})

router.put("/updateStudentProject", async (req: RequestWithUpdateStudentProjectBody, res, next) => {
    try {
        const { studentId, projectId, update } = req.body

        checkIds({ studentId, projectId }, NeededType.NUMBER)

        const requester = getRequester(req)
        assertCanActForStudent(requester, Number(studentId))

        // Fields a student may change in their own project; a teacher may also change the rest.
        const studentFields = ["projectPlan", "projectReport", "projectStatus"]
        const allowedFields = isStudent(requester)
            ? studentFields
            : [...studentFields, "teacherComment", "startDate", "deadlineDate"]
        const updateFields = Object.fromEntries(
            Object.entries(update ?? {}).filter(([_, entry]) => entry !== undefined))

        const notAllowed = Object.keys(updateFields).filter(field => !allowedFields.includes(field))
        if (notAllowed.length) {
            throw new HttpError(403, `Ei oikeutta muuttaa kenttiä: ${notAllowed.join(", ")}`)
        }
        const parsedStudentId = parseInt(studentId)
        const parsedProjectId = parseInt(projectId)
        const where = { studentId_projectId: { studentId: parsedStudentId, projectId: parsedProjectId } }
        const current = await prisma.assignedProjectsForStudent.findUnique({ where })
        if (!current) {
            throw new HttpError(404, "Projektia ei ole valittu.")
        }

        // Saving with the current status (e.g. a student saving their work) is not a status change.
        const nextStatus = updateFields.projectStatus as ProjectStatus | undefined
        delete updateFields.projectStatus
        const changesStatus = nextStatus !== undefined && nextStatus !== current.projectStatus

        // A returned project can be taken back to work; otherwise it stays as it is until reviewed.
        const cancelsReturn = current.projectStatus === "RETURNED" && nextStatus === "WORKING"
        if (isStudent(requester) && isLockedForStudent(current.projectStatus) && !cancelsReturn && (changesStatus || Object.keys(updateFields).length)) {
            throw new HttpError(400, "Palautettua tai hyväksyttyä projektia ei voi muokata.")
        }

        let statusFields = {}
        if (changesStatus) {
            statusFields = statusChange(current, nextStatus, {
                requester,
                report: updateFields.projectReport,
                teacherComment: updateFields.teacherComment ?? current.teacherComment,
                // A team's return needs worktime from any member (#84).
                worktimeEntries: await prisma.worktimeEntries.count({ where: { studentId: { in: await teamMateIds(prisma, parsedStudentId, parsedProjectId) }, projectId: parsedProjectId } }),
                projectType: (await prisma.qualificationProject.findUnique({ where: { id: parsedProjectId }, select: { type: true } }))?.type,
            })
        }

        // A teacher's acceptance acknowledges the project's osaamiset with it (#62). In a group work
        // (#84) the plan, the report and the status are the team's: they are saved for every member.
        const { updated, acknowledged, mates } = await prisma.$transaction(async tx => {
            const updated = await tx.assignedProjectsForStudent.update({
                where,
                data: { ...updateFields, ...statusFields },
            })
            const mates = (await teamMateIds(tx, parsedStudentId, parsedProjectId)).filter(id => id !== parsedStudentId)
            const shared = Object.fromEntries(Object.entries({ ...updateFields, ...statusFields })
                .filter(([field]) => !["startDate", "deadlineDate"].includes(field)))
            if (mates.length && Object.keys(shared).length) {
                await tx.assignedProjectsForStudent.updateMany({ where: { projectId: parsedProjectId, studentId: { in: mates } }, data: shared })
            }
            const acknowledgedById = requester?.type === "TEACHER" ? requester.id : null
            let acknowledged = 0
            if (changesStatus && nextStatus === "ACCEPTED") {
                for (const studentId of [parsedStudentId, ...mates]) {
                    const result = await acknowledgeProjectCompetences(tx, { studentId, projectId: parsedProjectId, acknowledgedById })
                    if (studentId === parsedStudentId) acknowledged = result.acknowledged
                }
            }
            return { updated, acknowledged, mates }
        })

        if (changesStatus) {
            const action = ({ RETURNED: "PROJECT_RETURN", WORKING: "PROJECT_RETURN_CANCEL", ACCEPTED: "PROJECT_ACCEPT", REJECTED: "PROJECT_REJECT" } as const)[nextStatus]
            await logActivity([parsedStudentId, ...mates].map(subjectUserId => ({
                action, userId: requester?.id, subjectUserId, projectId: parsedProjectId,
                details: {
                    ...(mates.length ? { team: true } : {}),
                    ...(nextStatus === "ACCEPTED" && subjectUserId === parsedStudentId ? { acknowledged } : {}),
                },
            })))
        }

        if (changesStatus && nextStatus === "RETURNED") {
            const teacherIds = await teachersOfStudentProject(parsedStudentId, parsedProjectId, requester?.sampleOpenedBy)
            publishNotification({
                recipients: teacherIds,
                notification: {
                    type: "ProjectReturn",
                    projectId: projectId,
                    returnerStudentId: studentId
                }
            });
        } else if (changesStatus && nextStatus === "WORKING") {
            // The return was cancelled: the teachers' notifications of it are marked read.
            publishNotification({
                recipients: [],
                notification: {
                    type: "ProjectReturnCancelled",
                    projectId: parsedProjectId,
                    returnerStudentId: parsedStudentId
                }
            });
        } else if (changesStatus && (nextStatus === "ACCEPTED" || nextStatus === "REJECTED")) {
            for (const studentId of [parsedStudentId, ...mates]) {
                publishNotification(reviewNotification(studentId, parsedProjectId, nextStatus, updated.teacherComment, acknowledged))
            }
        }

        res.json({
            status: 200,
            success: true,
            message: `Successfully updated project`,

        })
    } catch (error) {
        next(error)
    }
})

router.post("/:id/student_setup", parseId, async (req: StudentSetupWithIdRequest, res, next) => {
    try {
        const user = jwt.decode(req.headers.authorization) as DecodedJwtPayload;
        const { qualificationCompletion, qualificationId, qualificationCode } = req.body;

        const userId = parseInt(user.id)

        if (req.id !== userId) {
            throw new HttpError(401, "The user requesting student setup does not match with the student.")
        }

        if (user.type !== "STUDENT") {
            throw new HttpError(403, "The user requesting student setup is not a student.")
        }

        if (qualificationCompletion !== "FULL_COMPLETION" && qualificationCompletion !== "PARTIAL_COMPLETION") {
            throw new HttpError(400, "qualificationCompletion must be FULL_COMPLETION or PARTIAL_COMPLETION")
        }

        // The JWT keeps isSetUp from login time, so check the database.
        const dbUser = await prisma.user.findUnique({ where: { id: userId } })
        if (!dbUser) {
            throw new HttpError(404, "User not found")
        }

        // Repeating the setup (e.g. the student clicks again before logging in anew) is not an error.
        if (!dbUser.isSetUp) {
            const educationCode = await resolveEducationCode(qualificationCode, qualificationId)
            const qualification = await findCurrentQualification(educationCode)

            if (!qualification) {
                throw new HttpError(503, `No qualification in force for koulutuskoodi ${educationCode}. Has the ePerusteet sync run?`)
            }

            await prisma.$transaction(async (transaction) => {
                await transaction.student.update({
                    where: { userId: userId },
                    data: {
                        qualificationCompletion: qualificationCompletion,
                        qualificationId: qualification.id
                    }
                })

                if (qualificationCompletion === "FULL_COMPLETION") {
                    const mandatoryUnits = await transaction.qualificationUnitInQualification.findMany({
                        where: { qualificationId: qualification.id, isMandatory: true },
                        select: { qualificationUnitId: true }
                    })

                    await transaction.assignedQualificationUnitsForStudent.createMany({
                        data: mandatoryUnits.map(unit => ({ studentId: userId, qualificationUnitId: unit.qualificationUnitId })),
                        skipDuplicates: true
                    })
                }

                await transaction.user.update({
                    where: { id: userId },
                    data: { isSetUp: true }
                })
            })
        }

        res.json({
            status: 200,
            success: true
        })

    } catch (error) {
        next(error)
    }
})

export const StudentRouter = router;
