// When a test (a project of type TEST, #83) is open to a student. A test is the final test of
// its theme(s), so it opens when
//   - the theme's other projects are accepted (THEME_DONE), or
//   - the osaamiset of the theme's other projects are acknowledged, e.g. recognised (COMPETENCES), or
//   - a teacher opened it to the student or their group (TEACHER).
// A test the student has started stays open (STARTED). Other project types are always open.

import prisma from "prisma-orm";

export type TestAccessReason = "NOT_A_TEST" | "STARTED" | "TEACHER" | "THEME_DONE" | "COMPETENCES";

export interface TestAccess {
    open: boolean
    reason: TestAccessReason | null
    /** What is still to do: the theme's projects not accepted, and osaamiset not acknowledged. */
    missingProjects: { id: number, name: string | null }[]
    missingCompetences: number
}

export async function testAccess(studentId: number, projectId: number): Promise<TestAccess> {
    const none = { missingProjects: [], missingCompetences: 0 };
    const project = await prisma.qualificationProject.findUnique({ where: { id: projectId }, select: { type: true } });
    if (!project || project.type !== "TEST") return { open: true, reason: "NOT_A_TEST", ...none };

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

    // The theme's other projects (not tests).
    const parts = await prisma.qualificationProjectsPartsRelation.findMany({ where: { qualificationProjectId: projectId }, select: { qualificationUnitPartId: true } });
    const others = await prisma.qualificationProject.findMany({
        where: {
            id: { not: projectId },
            type: { not: "TEST" },
            parts: { some: { qualificationUnitPartId: { in: parts.map(p => p.qualificationUnitPartId) } } },
        },
        select: { id: true, name: true, competenceRequirements: { select: { qualificationCompetenceRequirementId: true } } },
        orderBy: { id: "asc" },
    });
    const accepted = new Set((await prisma.assignedProjectsForStudent.findMany({
        where: { studentId, projectId: { in: others.map(o => o.id) }, projectStatus: "ACCEPTED" }, select: { projectId: true },
    })).map(a => a.projectId));
    const missingProjects = others.filter(o => !accepted.has(o.id)).map(o => ({ id: o.id, name: o.name }));
    if (missingProjects.length === 0) return { open: true, reason: "THEME_DONE", ...none };

    const competenceIds = [...new Set(others.flatMap(o => o.competenceRequirements.map(c => c.qualificationCompetenceRequirementId)))];
    const acknowledged = competenceIds.length === 0 ? 0 : await prisma.studentCompetence.count({
        where: { studentId, competenceRequirementId: { in: competenceIds } },
    });
    const missingCompetences = competenceIds.length - acknowledged;
    if (competenceIds.length > 0 && missingCompetences === 0) return { open: true, reason: "COMPETENCES", ...none };

    return { open: false, reason: null, missingProjects, missingCompetences };
}
