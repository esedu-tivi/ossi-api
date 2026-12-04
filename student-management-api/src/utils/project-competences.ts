// Acknowledging the osaamiset of a project when it is accepted (issue #62): by a teacher's
// review, or by passing a quick test. Only osaamiset linked to the project
// (competence_requirements_in_projects) are acknowledged, with the method PROJECT. An
// osaaminen acknowledged before (e.g. by recognition) keeps its acknowledgement.

import type { Prisma } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";

type Tx = Prisma.TransactionClient;

/**
 * Acknowledges the project's osaamiset for the student: those given, or all of the
 * project's when none are given. Returns how many were added and how many were there before.
 */
export async function acknowledgeProjectCompetences(tx: Tx, options: {
    studentId: number
    projectId: number
    /** undefined: all the project's osaamiset; []: none. */
    competenceIds?: unknown[]
    acknowledgedById: number | null
}) {
    const { studentId, projectId, acknowledgedById } = options;
    const linked = (await tx.competenceRequirementsInProject.findMany({
        where: { qualificationProjectId: projectId },
        select: { qualificationCompetenceRequirementId: true },
    })).map(link => link.qualificationCompetenceRequirementId);

    let chosen = linked;
    if (options.competenceIds !== undefined) {
        chosen = [...new Set(options.competenceIds.map(Number))];
        const linkedSet = new Set(linked);
        if (chosen.some(id => !Number.isInteger(id) || !linkedSet.has(id))) {
            throw new HttpError(400, "Kuitattavien osaamisten pitää olla projektiin liitettyjä.");
        }
    }
    if (chosen.length === 0) return { acknowledged: 0, alreadyAcknowledged: 0 };

    const already = new Set((await tx.studentCompetence.findMany({
        where: { studentId, competenceRequirementId: { in: chosen } },
        select: { competenceRequirementId: true },
    })).map(c => c.competenceRequirementId));
    const added = chosen.filter(id => !already.has(id));
    await tx.studentCompetence.createMany({
        data: added.map(competenceRequirementId => ({ studentId, competenceRequirementId, method: "PROJECT" as const, projectId, acknowledgedById })),
    });
    return { acknowledged: added.length, alreadyAcknowledged: already.size };
}
