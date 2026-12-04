// Group work teams (issue #84). Each member has their own assigned project, so statuses,
// worktime, osaamiset and notifications stay personal; the plan, the report, the return and
// the review are kept the same for the whole team by applying them to every member's project.

import prisma, { type Prisma } from "prisma-orm";

type Tx = Prisma.TransactionClient | typeof prisma;

/** The members of the student's started team of the project, the student included; just the student without one. */
export async function teamMateIds(tx: Tx, studentId: number, projectId: number) {
    const membership = await tx.projectTeamMember.findUnique({
        where: { projectId_studentId: { projectId, studentId } },
        select: { team: { select: { status: true, members: { select: { studentId: true } } } } },
    });
    if (!membership || membership.team.status !== "STARTED") return [studentId];
    return membership.team.members.map(m => m.studentId);
}

/**
 * Starts a team: every member gets the project at work. A member who joins a team that
 * started before gets the team's plan, report and status (see joinStartedTeam).
 */
export async function startTeam(tx: Tx, teamId: number) {
    const team = await tx.projectTeam.update({
        where: { id: teamId },
        data: { status: "STARTED", startedAt: new Date() },
        select: { projectId: true, members: { select: { studentId: true } } },
    });
    for (const { studentId } of team.members) {
        await tx.assignedProjectsForStudent.upsert({
            where: { studentId_projectId: { studentId, projectId: team.projectId } },
            create: { studentId, projectId: team.projectId },
            update: {},
        });
    }
    return team.members.map(m => m.studentId);
}

/** A member who joins a started team gets the project with the team's plan, report and status. */
export async function joinStartedTeam(tx: Tx, teamId: number, studentId: number) {
    const team = await tx.projectTeam.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true, members: { select: { studentId: true } } } });
    const mate = await tx.assignedProjectsForStudent.findFirst({
        where: { projectId: team.projectId, studentId: { in: team.members.map(m => m.studentId).filter(id => id !== studentId) } },
        select: { projectPlan: true, projectReport: true, projectStatus: true, returnedAt: true, startDate: true, deadlineDate: true },
    });
    const shared = mate ? { projectPlan: mate.projectPlan, projectReport: mate.projectReport, projectStatus: mate.projectStatus, returnedAt: mate.returnedAt, deadlineDate: mate.deadlineDate } : {};
    await tx.assignedProjectsForStudent.upsert({
        where: { studentId_projectId: { studentId, projectId: team.projectId } },
        create: { studentId, projectId: team.projectId, ...shared },
        update: shared,
    });
}

const memberSelect = {
    studentId: true,
    student: { select: { users: { select: { firstName: true, lastName: true } }, group: { select: { groupName: true } } } },
} as const;

export const teamInclude = { members: { orderBy: { joinedAt: "asc" as const }, select: memberSelect } };

type TeamRow = Prisma.ProjectTeamGetPayload<{ include: typeof teamInclude }>;

export const teamOut = (team: TeamRow) => ({
    id: team.id,
    status: team.status,
    createdAt: team.createdAt,
    startedAt: team.startedAt,
    members: team.members.map(m => ({
        studentId: m.studentId,
        firstName: m.student.users.firstName,
        lastName: m.student.users.lastName,
        groupName: m.student.group?.groupName ?? null,
    })),
});
