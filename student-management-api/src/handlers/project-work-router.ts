// The projects the students are doing, for teachers: who does which project, since when and
// with what deadline, and a group work's team. The front tells which are late, as on the
// student's own board (a teacher's deadline, or the estimated duration from the start).
//
//   GET /project-work                  the projects at work, to fix or waiting for review
//       ?groupId=                      only the students of a group
//       ?projectId=                    only one project

import express, { type Request } from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "../utils/requester.js";

const router = express.Router();

const STATUSES = ["WORKING", "REJECTED", "RETURNED"] as const;

function staff(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta näkee opiskelijoiden projektit.");
}

function optionalId(value: unknown, name: string) {
    if (value === undefined || value === "") return undefined;
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `Virheellinen ${name}.`);
    return id;
}

router.get("/", async (req, res, next) => {
    try {
        staff(req);
        const groupId = optionalId(req.query.groupId, "ryhmä");
        const projectId = optionalId(req.query.projectId, "projekti");

        const students = await prisma.student.findMany({
            where: { users: { archived: { not: true } }, ...(groupId ? { studentGroupId: groupId } : {}) },
            select: { userId: true, studentGroupId: true, users: { select: { firstName: true, lastName: true } }, group: { select: { groupName: true } } },
        });
        const byId = new Map(students.map(s => [s.userId, s]));

        const rows = await prisma.assignedProjectsForStudent.findMany({
            where: { studentId: { in: [...byId.keys()] }, projectStatus: { in: [...STATUSES] }, ...(projectId ? { projectId } : {}) },
            select: {
                studentId: true, projectId: true, projectStatus: true, startDate: true, deadlineDate: true, returnedAt: true,
                qualificationProjects: { select: { name: true, type: true, duration: true } },
            },
            orderBy: [{ startDate: "asc" }],
        });

        // A group work's team, with all its members (also those of other groups).
        const memberships = await prisma.projectTeamMember.findMany({
            where: { studentId: { in: [...new Set(rows.map(r => r.studentId))] }, projectId: { in: [...new Set(rows.map(r => r.projectId))] } },
            select: {
                projectId: true, studentId: true, teamId: true,
                team: { select: { members: { select: { studentId: true, student: { select: { users: { select: { firstName: true, lastName: true } } } } }, orderBy: { joinedAt: "asc" } } } },
            },
        });
        const teamOf = new Map(memberships.map(m => [`${m.projectId}:${m.studentId}`, {
            id: m.teamId,
            members: m.team.members.map(member => ({ studentId: member.studentId, firstName: member.student.users.firstName, lastName: member.student.users.lastName })),
        }]));

        const work = rows.map(row => {
            const student = byId.get(row.studentId)!;
            return {
                studentId: row.studentId,
                firstName: student.users.firstName,
                lastName: student.users.lastName,
                groupId: student.studentGroupId,
                groupName: student.group?.groupName ?? null,
                projectId: row.projectId,
                projectName: row.qualificationProjects.name,
                projectType: row.qualificationProjects.type,
                duration: row.qualificationProjects.duration,
                status: row.projectStatus,
                startDate: row.startDate,
                deadlineDate: row.deadlineDate,
                returnedAt: row.returnedAt,
                team: teamOf.get(`${row.projectId}:${row.studentId}`) ?? null,
            };
        });
        res.json({ status: 200, success: true, work });
    } catch (error) {
        next(error);
    }
});

export const ProjectWorkRouter = router;
