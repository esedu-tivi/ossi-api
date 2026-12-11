// When a test (a project of type TEST, #83) or a näyttö (DEMO) is open to a student. A test is the
// final test of its theme(s), a näyttö that of its tutkinnon osa(t), so it opens when
//   - the theme's (a näyttö: the unit's) other projects are accepted (THEME_DONE, UNIT_DONE), or
//   - their osaamiset are acknowledged, e.g. recognised (COMPETENCES), or
//   - a näyttö: the whole unit is acknowledged (UNIT_ACKNOWLEDGED), or
//   - a teacher opened it to the student or their group (TEACHER).
// One the student has started stays open (STARTED). Other project types are always open.
// A student can read a locked one's description; only starting it waits.

import prisma from "prisma-orm";

export type TestAccessReason = "NOT_A_TEST" | "STARTED" | "TEACHER" | "THEME_DONE" | "UNIT_DONE" | "UNIT_ACKNOWLEDGED" | "COMPETENCES";

/** The project types that open only when the work before them is done. */
export const LOCKED_TYPES = ["TEST", "DEMO"] as const;

export interface TestAccess {
    open: boolean
    reason: TestAccessReason | null
    /** What is still to do: the theme's (unit's) projects not accepted, and osaamiset not acknowledged. */
    missingProjects: { id: number, name: string | null }[]
    missingCompetences: number
}

export async function testAccess(studentId: number, projectId: number): Promise<TestAccess> {
    const none = { missingProjects: [], missingCompetences: 0 };
    const project = await prisma.qualificationProject.findUnique({ where: { id: projectId }, select: { type: true } });
    if (!project || (project.type !== "TEST" && project.type !== "DEMO")) return { open: true, reason: "NOT_A_TEST", ...none };
    const demo = project.type === "DEMO";

    const started = await prisma.assignedProjectsForStudent.findUnique({
        where: { studentId_projectId: { studentId, projectId } }, select: { projectId: true },
    });
    if (started) return { open: true, reason: "STARTED", ...none };

    const student = await prisma.student.findUnique({ where: { userId: studentId }, select: { studentGroupId: true } });
    const unlock = await prisma.testUnlock.findFirst({
        where: { projectId, OR: [{ studentId }, ...(student?.studentGroupId ? [{ groupId: student.studentGroupId }] : [])] },
        select: { id: true },
    });
    if (unlock) return { open: true, reason: "TEACHER", ...none };

    // A test: the theme's other projects, not tests nor näytöt. A näyttö: the unit's projects in all
    // its themes, tests included, not näytöt.
    const parts = await prisma.qualificationProjectsPartsRelation.findMany({
        where: { qualificationProjectId: projectId },
        select: { qualificationUnitPartId: true, qualificationUnitParts: { select: { qualificationUnitId: true } } },
    });
    const unitIds = [...new Set(parts.map(p => p.qualificationUnitParts.qualificationUnitId).filter((id): id is number => id != null))];
    if (demo && unitIds.length > 0) {
        const acknowledged = await prisma.studentQualificationUnitCompletion.count({ where: { studentId, qualificationUnitId: { in: unitIds } } });
        if (acknowledged > 0) return { open: true, reason: "UNIT_ACKNOWLEDGED", ...none };
    }
    const others = await prisma.qualificationProject.findMany({
        where: {
            id: { not: projectId },
            type: { notIn: demo ? ["DEMO"] : ["TEST", "DEMO"] },
            parts: demo
                ? { some: { qualificationUnitParts: { qualificationUnitId: { in: unitIds } } } }
                : { some: { qualificationUnitPartId: { in: parts.map(p => p.qualificationUnitPartId) } } },
        },
        select: { id: true, name: true, competenceRequirements: { select: { qualificationCompetenceRequirementId: true } } },
        orderBy: { id: "asc" },
    });
    const accepted = new Set((await prisma.assignedProjectsForStudent.findMany({
        where: { studentId, projectId: { in: others.map(o => o.id) }, projectStatus: "ACCEPTED" }, select: { projectId: true },
    })).map(a => a.projectId));
    const missingProjects = others.filter(o => !accepted.has(o.id)).map(o => ({ id: o.id, name: o.name }));
    if (missingProjects.length === 0) return { open: true, reason: demo ? "UNIT_DONE" : "THEME_DONE", ...none };

    const competenceIds = [...new Set(others.flatMap(o => o.competenceRequirements.map(c => c.qualificationCompetenceRequirementId)))];
    const acknowledged = competenceIds.length === 0 ? 0 : await prisma.studentCompetence.count({
        where: { studentId, competenceRequirementId: { in: competenceIds } },
    });
    const missingCompetences = competenceIds.length - acknowledged;
    if (competenceIds.length > 0 && missingCompetences === 0) return { open: true, reason: "COMPETENCES", ...none };

    return { open: false, reason: null, missingProjects, missingCompetences };
}
