// The osaamiset (ammattitaitovaatimukset) of an internship's qualification unit as the job
// supervisor sees them: which the student has already gained (acknowledged by a teacher)
// and the supervisor's own observations, shown at work and/or a comment (HTML). An
// observation is not an acknowledgement: a teacher acknowledges the osaaminen.

import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { MAX_COMMENT_LENGTH } from "./internship-diary.js";
import { htmlText } from "./worktime.js";

export const authorSelect = { select: { id: true, firstName: true, lastName: true } };

type ObservationRow = {
    competenceRequirementId: number, internshipId: number, demonstrated: boolean, comment: string | null,
    createdAt: Date, updatedAt: Date, author: { id: number, firstName: string, lastName: string } | null,
};

export const toObservation = (observation: ObservationRow) => ({
    competenceRequirementId: observation.competenceRequirementId,
    internshipId: observation.internshipId,
    demonstrated: observation.demonstrated,
    comment: observation.comment,
    author: observation.author,
    createdAt: observation.createdAt,
    updatedAt: observation.updatedAt,
});

/** The ePerusteet peruste to link to: the student's, if the unit is in it, else the unit's own. */
async function perusteOf(unit: { id: number, qualificationId: number | null, borrowedFromPerusteId: number | null, isLocal: boolean }, studentId: number | null) {
    if (unit.isLocal) return null;
    const student = studentId ? await prisma.student.findUnique({ where: { userId: studentId }, select: { qualificationId: true } }) : null;
    const candidates = [student?.qualificationId, unit.borrowedFromPerusteId, unit.qualificationId].filter((id): id is number => id != null);
    for (const id of candidates) {
        const peruste = await prisma.qualification.findFirst({
            where: { id, units: { some: { qualificationUnitId: unit.id } } },
            select: { id: true, name: true },
        });
        if (peruste) return peruste;
    }
    return null;
}

/**
 * The unit of the internship with its osaamisryhmät in ePerusteet order; for each osaaminen
 * whether the student has gained it (only how and when, not the grounds) and this
 * internship's observation. Null when the internship has no unit.
 */
export async function internshipCompetences(internship: { id: number, studentUserId: number | null, qualificationUnitId: number | null }) {
    if (internship.qualificationUnitId == null) return null;
    const unit = await prisma.qualificationUnit.findUnique({
        where: { id: internship.qualificationUnitId },
        select: {
            id: true, name: true, qualificationId: true, borrowedFromPerusteId: true, isLocal: true,
            qualificationCompetenceRequirements: {
                orderBy: { orderIndex: "asc" },
                select: {
                    id: true, title: true,
                    requirements: { orderBy: { orderIndex: "asc" }, select: { requirement: { select: { id: true, description: true } } } },
                },
            },
        },
    });
    if (!unit) return null;

    const ids = [...new Set(unit.qualificationCompetenceRequirements.flatMap(group => group.requirements.map(r => r.requirement.id)))];
    const studentId = internship.studentUserId;
    const [acknowledged, completion, observations, peruste] = await Promise.all([
        // An internship without a student has nothing gained (no student has id -1).
        prisma.studentCompetence.findMany({
            where: { studentId: studentId ?? -1, competenceRequirementId: { in: ids } },
            select: { competenceRequirementId: true, method: true, internshipId: true, acknowledgedAt: true },
        }),
        prisma.studentQualificationUnitCompletion.findUnique({
            where: { studentId_qualificationUnitId: { studentId: studentId ?? -1, qualificationUnitId: unit.id } },
            select: { method: true, acknowledgedAt: true },
        }),
        prisma.internshipCompetenceObservation.findMany({ where: { internshipId: internship.id }, include: { author: authorSelect } }),
        perusteOf(unit, studentId),
    ]);
    const acknowledgedById = new Map(acknowledged.map(a => [a.competenceRequirementId, a]));
    const observationById = new Map(observations.map(o => [o.competenceRequirementId, o]));

    return {
        unit: { id: unit.id, name: unit.name, peruste },
        unitCompletion: completion,
        groups: unit.qualificationCompetenceRequirements.map(group => ({
            id: group.id,
            title: group.title,
            requirements: group.requirements.map(({ requirement }) => {
                const acknowledgement = acknowledgedById.get(requirement.id);
                const observation = observationById.get(requirement.id);
                return {
                    id: requirement.id,
                    description: requirement.description,
                    acknowledgement: acknowledgement ? {
                        method: acknowledgement.method,
                        acknowledgedAt: acknowledgement.acknowledgedAt,
                        /** Gained in this internship. */
                        thisInternship: acknowledgement.internshipId === internship.id,
                    } : null,
                    observation: observation ? toObservation(observation) : null,
                };
            }),
        })),
    };
}

/** Whether the osaaminen is one of the unit's. */
export async function isUnitCompetence(unitId: number, competenceRequirementId: number) {
    const found = await prisma.competenceRequirementInGroup.findFirst({
        where: { requirementId: competenceRequirementId, group: { qualificationUnitId: unitId } },
        select: { requirementId: true },
    });
    return !!found;
}

/** The comment of an observation: null when empty, a 400 when too long. */
export function checkObservationComment(value: unknown) {
    if (value === null || value === undefined) return null;
    if (typeof value !== "string") throw new HttpError(400, "Virheellinen kommentti.");
    const comment = value.trim();
    if (!htmlText(comment)) return null;
    if (comment.length > MAX_COMMENT_LENGTH) throw new HttpError(400, "Kommentti on liian pitkä.");
    return comment;
}
