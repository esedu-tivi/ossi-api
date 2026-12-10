// Osaamiset acknowledged for a student, and whole qualification units (issue #61).
// Acknowledging is for teachers, admins and counselors (see utils/teacher-roles.ts); a
// student reads their own.
//
//   GET    /competences/students/:id?unitId=            acknowledged osaamiset and units, and the job
//                                                       supervisors' observations of the internships
//   POST   /competences/students/:id                    { competenceIds, method, description?, internshipId?, projectId? }
//   DELETE /competences/students/:id/:competenceId      remove an acknowledgement
//   POST   /competences/students/:id/units/:unitId      { method, description?, internshipId? } the whole unit
//   DELETE /competences/students/:id/units/:unitId      undo the whole unit (and its osaamiset)
//   GET    /competences/students/:id/completed-units     { unitIds }: the student's units with all their
//                                                       osaamiset acknowledged, or acknowledged whole

import express, { type Request } from "express";
import prisma, { type CompetenceMethod } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { assertCanActForStudent, getRequester } from "../utils/requester.js";
import type { RequestWithId } from "../types.js";
import { logActivity } from "prisma-orm/activity";
import { authorSelect, toObservation } from "../utils/internship-competences.js";
import { competenceCompletedUnitIds } from "../utils/completed-projects.js";

const router = express.Router();

const METHODS: CompetenceMethod[] = ["PROJECT", "RECOGNITION", "WORKPLACE"];

const teacherSelect = { select: { users: { select: { id: true, firstName: true, lastName: true } } } } as const;
const toTeacher = (teacher: { users: { id: number, firstName: string, lastName: string } } | null) => teacher?.users ?? null;

/** Acknowledging is for teachers (the role check limits it to admins, teachers and counselors). */
function teacherId(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja voi kuitata osaamisia.");
    return requester?.id ?? null;
}

async function findStudent(studentId: number) {
    const student = await prisma.student.findUnique({ where: { userId: studentId }, select: { userId: true } });
    if (!student) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
}

/** The method and its details: a recognition needs a description, a workplace the student's internship. */
async function checkMethod(studentId: number, body: { method?: unknown, description?: unknown, internshipId?: unknown, projectId?: unknown }) {
    const method = body.method as CompetenceMethod;
    if (!METHODS.includes(method)) throw new HttpError(400, "Tavan pitää olla projekti, tunnistaminen tai työpaikka.");
    const description = typeof body.description === "string" && body.description.trim() ? body.description.trim() : null;
    if (method === "RECOGNITION" && !description) {
        throw new HttpError(400, "Kirjoita tunnistamisen peruste, esim. missä osaaminen on hankittu.");
    }
    let internshipId: number | null = null;
    if (method === "WORKPLACE") {
        internshipId = Number(body.internshipId);
        const internship = Number.isInteger(internshipId)
            ? await prisma.internship.findFirst({ where: { id: internshipId, studentUserId: studentId }, select: { id: true } })
            : null;
        if (!internship) throw new HttpError(400, "Valitse opiskelijan harjoittelujakso.");
    }
    let projectId: number | null = null;
    if (method === "PROJECT") {
        projectId = Number(body.projectId);
        const assigned = Number.isInteger(projectId)
            ? await prisma.assignedProjectsForStudent.findUnique({ where: { studentId_projectId: { studentId, projectId } }, select: { projectId: true } })
            : null;
        if (!assigned) throw new HttpError(400, "Valitse opiskelijan projekti.");
    }
    return { method, description, internshipId, projectId };
}

/** The osaamiset of a unit, in ePerusteet order. */
async function unitCompetenceIds(unitId: number) {
    const groups = await prisma.qualificationCompetenceRequirements.findMany({
        where: { qualificationUnitId: unitId },
        orderBy: { orderIndex: "asc" },
        select: { requirements: { orderBy: { orderIndex: "asc" }, select: { requirementId: true } } },
    });
    return [...new Set(groups.flatMap(group => group.requirements.map(r => r.requirementId)))];
}

router.get("/students/:id/completed-units", parseId, async (req: RequestWithId, res, next) => {
    try {
        assertCanActForStudent(getRequester(req), req.id);
        res.json({ status: 200, success: true, unitIds: await competenceCompletedUnitIds(req.id) });
    } catch (error) {
        next(error);
    }
});

router.get("/students/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        assertCanActForStudent(getRequester(req), req.id);
        await findStudent(req.id);
        const unitId = req.query.unitId ? Number(req.query.unitId) : undefined;
        const onlyIds = unitId !== undefined ? await unitCompetenceIds(unitId) : undefined;

        const [competences, completions, observations] = await Promise.all([
            prisma.studentCompetence.findMany({
                where: { studentId: req.id, ...(onlyIds ? { competenceRequirementId: { in: onlyIds } } : {}) },
                include: {
                    competenceRequirement: { select: { description: true } },
                    project: { select: { id: true, name: true } },
                    internship: { select: { id: true, workplace: { select: { name: true } } } },
                    acknowledgedBy: teacherSelect,
                },
                orderBy: { acknowledgedAt: "desc" },
            }),
            prisma.studentQualificationUnitCompletion.findMany({
                where: { studentId: req.id, ...(unitId !== undefined ? { qualificationUnitId: unitId } : {}) },
                include: { qualificationUnit: { select: { name: true } }, acknowledgedBy: teacherSelect },
            }),
            prisma.internshipCompetenceObservation.findMany({
                where: { internship: { studentUserId: req.id }, ...(onlyIds ? { competenceRequirementId: { in: onlyIds } } : {}) },
                include: { author: authorSelect, internship: { select: { workplace: { select: { name: true } } } } },
                orderBy: { updatedAt: "desc" },
            }),
        ]);

        res.json({
            status: 200,
            success: true,
            competences: competences.map(c => ({
                competenceRequirementId: c.competenceRequirementId,
                competence: c.competenceRequirement.description,
                method: c.method,
                description: c.description,
                project: c.project,
                internship: c.internship ? { id: c.internship.id, workplaceName: c.internship.workplace?.name ?? null } : null,
                unitCompletionId: c.unitCompletionId,
                acknowledgedBy: toTeacher(c.acknowledgedBy),
                acknowledgedAt: c.acknowledgedAt,
            })),
            unitCompletions: completions.map(u => ({
                id: u.id,
                qualificationUnitId: u.qualificationUnitId,
                unitName: u.qualificationUnit.name,
                method: u.method,
                description: u.description,
                acknowledgedBy: toTeacher(u.acknowledgedBy),
                acknowledgedAt: u.acknowledgedAt,
            })),
            observations: observations.map(({ internship, ...o }) => ({ ...toObservation(o), workplaceName: internship.workplace?.name ?? null })),
        });
    } catch (error) {
        next(error);
    }
});

router.post("/students/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const acknowledgedById = teacherId(req);
        await findStudent(req.id);
        const competenceIds = [...new Set((Array.isArray(req.body?.competenceIds) ? req.body.competenceIds : []).map(Number))] as number[];
        if (competenceIds.length === 0 || competenceIds.some(id => !Number.isInteger(id))) {
            throw new HttpError(400, "Valitse vähintään yksi osaaminen.");
        }
        const found = await prisma.qualificationCompetenceRequirement.count({ where: { id: { in: competenceIds } } });
        if (found !== competenceIds.length) throw new HttpError(400, "Osaa osaamisista ei löytynyt.");
        const details = await checkMethod(req.id, req.body ?? {});

        // A new acknowledgement replaces the old one, also one made with a whole unit.
        await prisma.$transaction(competenceIds.map(competenceRequirementId => prisma.studentCompetence.upsert({
            where: { studentId_competenceRequirementId: { studentId: req.id, competenceRequirementId } },
            create: { studentId: req.id, competenceRequirementId, ...details, acknowledgedById },
            update: { ...details, acknowledgedById, unitCompletionId: null, acknowledgedAt: new Date() },
        })));
        await logActivity({
            action: "COMPETENCE_ACKNOWLEDGE", userId: acknowledgedById, subjectUserId: req.id, projectId: details.projectId ?? null,
            details: { competenceIds, method: details.method },
        });
        res.json({ status: 200, success: true, acknowledged: competenceIds.length });
    } catch (error) {
        next(error);
    }
});

router.delete("/students/:id/:competenceId", parseId, async (req: RequestWithId, res, next) => {
    try {
        teacherId(req);
        const competenceRequirementId = Number((req.params as Record<string, string>).competenceId);
        const existing = await prisma.studentCompetence.findUnique({
            where: { studentId_competenceRequirementId: { studentId: req.id, competenceRequirementId } },
            select: { unitCompletionId: true },
        });
        if (!existing) throw new HttpError(404, "Osaamista ei ole kuitattu.");
        if (existing.unitCompletionId) {
            throw new HttpError(400, "Osaaminen on kuitattu koko tutkinnon osan mukana. Peru tutkinnon osan kuittaus.");
        }
        await prisma.studentCompetence.delete({ where: { studentId_competenceRequirementId: { studentId: req.id, competenceRequirementId } } });
        await logActivity({ action: "COMPETENCE_ACKNOWLEDGE_CANCEL", userId: getRequester(req)?.id, subjectUserId: req.id, details: { competenceIds: [competenceRequirementId] } });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

router.post("/students/:id/units/:unitId", parseId, async (req: RequestWithId, res, next) => {
    try {
        const acknowledgedById = teacherId(req);
        await findStudent(req.id);
        const qualificationUnitId = Number((req.params as Record<string, string>).unitId);
        const unit = await prisma.qualificationUnit.findUnique({ where: { id: qualificationUnitId }, select: { id: true } });
        if (!unit) throw new HttpError(404, "Tutkinnon osaa ei löytynyt.");
        const existing = await prisma.studentQualificationUnitCompletion.findUnique({
            where: { studentId_qualificationUnitId: { studentId: req.id, qualificationUnitId } }, select: { id: true },
        });
        if (existing) throw new HttpError(400, "Tutkinnon osa on jo kuitattu.");
        const { method, description, internshipId } = await checkMethod(req.id, { ...req.body, projectId: undefined });
        if (method === "PROJECT") throw new HttpError(400, "Koko tutkinnon osaa ei kuitata projektilla.");

        const competenceIds = await unitCompetenceIds(qualificationUnitId);
        const result = await prisma.$transaction(async tx => {
            const completion = await tx.studentQualificationUnitCompletion.create({
                data: { studentId: req.id, qualificationUnitId, method, description, internshipId, acknowledgedById },
            });
            // Osaamiset already acknowledged (e.g. from a project) keep their acknowledgement.
            const already = new Set((await tx.studentCompetence.findMany({
                where: { studentId: req.id, competenceRequirementId: { in: competenceIds } },
                select: { competenceRequirementId: true },
            })).map(c => c.competenceRequirementId));
            const added = competenceIds.filter(id => !already.has(id));
            await tx.studentCompetence.createMany({
                data: added.map(competenceRequirementId => ({
                    studentId: req.id, competenceRequirementId, method, description, internshipId, acknowledgedById, unitCompletionId: completion.id,
                })),
            });
            return { completionId: completion.id, acknowledged: added.length, alreadyAcknowledged: already.size };
        });
        await logActivity({
            action: "COMPETENCE_ACKNOWLEDGE", userId: acknowledgedById, subjectUserId: req.id,
            details: { qualificationUnitId, method, acknowledged: result.acknowledged },
        });
        res.json({ status: 200, success: true, ...result });
    } catch (error) {
        next(error);
    }
});

router.delete("/students/:id/units/:unitId", parseId, async (req: RequestWithId, res, next) => {
    try {
        teacherId(req);
        const qualificationUnitId = Number((req.params as Record<string, string>).unitId);
        const completion = await prisma.studentQualificationUnitCompletion.findUnique({
            where: { studentId_qualificationUnitId: { studentId: req.id, qualificationUnitId } }, select: { id: true },
        });
        if (!completion) throw new HttpError(404, "Tutkinnon osaa ei ole kuitattu.");
        // Its osaamiset go with it (onDelete: Cascade); others stay.
        await prisma.studentQualificationUnitCompletion.delete({ where: { id: completion.id } });
        await logActivity({ action: "COMPETENCE_ACKNOWLEDGE_CANCEL", userId: getRequester(req)?.id, subjectUserId: req.id, details: { qualificationUnitId } });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export { router as CompetencesRouter };
