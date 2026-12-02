// A teacher's returned projects to review (issue #60).
//
//   GET /review/teachers/:id/projects   returned projects of the teacher's students, oldest return first

import express from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import { teacherProjectsWhere } from "../utils/teacher-scope.js";
import { durationMinutes } from "../utils/worktime.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

router.get("/teachers/:id/projects", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = getRequester(req);
        if (requester && (requester.type !== "TEACHER" || requester.id !== req.id)) {
            throw new HttpError(403, "Vain opettaja itse näkee tarkistettavat palautuksensa.");
        }
        const scope = await teacherProjectsWhere(req.id);
        if (!scope) throw new HttpError(404, "Opettajaa ei löytynyt.");

        const returned = await prisma.assignedProjectsForStudent.findMany({
            where: { projectStatus: "RETURNED", ...scope },
            select: {
                studentId: true,
                projectId: true,
                returnedAt: true,
                qualificationProjects: {
                    select: {
                        name: true,
                        parts: { select: { qualificationUnitParts: { select: { id: true, name: true } } } },
                    },
                },
                worktimeEntries: { select: { startDate: true, endDate: true } },
            },
        });
        const students = new Map((await prisma.student.findMany({
            where: { userId: { in: [...new Set(returned.map(project => project.studentId))] } },
            select: { userId: true, group: { select: { groupName: true } }, users: { select: { firstName: true, lastName: true } } },
        })).map(student => [student.userId, student]));

        const projects = returned
            .map(project => {
                const student = students.get(project.studentId);
                return {
                    student: {
                        id: project.studentId,
                        firstName: student?.users.firstName ?? "",
                        lastName: student?.users.lastName ?? "",
                        groupName: student?.group?.groupName ?? null,
                    },
                    project: { id: project.projectId, name: project.qualificationProjects.name },
                    themes: project.qualificationProjects.parts.map(part => part.qualificationUnitParts),
                    returnedAt: project.returnedAt,
                    worktimeMinutes: project.worktimeEntries.reduce((sum, entry) => sum + durationMinutes(entry), 0),
                };
            })
            // Oldest first; returns from before the return time was saved come first.
            .sort((a, b) => (a.returnedAt?.getTime() ?? 0) - (b.returnedAt?.getTime() ?? 0));

        res.json({ status: 200, success: true, projects });
    } catch (error) {
        next(error);
    }
});

export { router as ReviewRouter };
