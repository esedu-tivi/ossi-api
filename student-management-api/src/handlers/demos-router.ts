// Näytöt (projects of type DEMO) the students are doing, for teachers: when each was started and
// its deadline, which a teacher can move. The deadline is set at the start from the project's
// duration (student-router.ts); the vastuuohjaaja is told when it is near (utils/advisor.ts).
//
//   GET /demos                                              näytöt at work, to fix or waiting for review
//       ?done=1                                             also those accepted in the last 90 days
//   PUT /demos/students/:studentId/projects/:projectId/deadline   { deadline: "YYYY-MM-DD" | null }

import express, { type Request } from "express";
import prisma from "prisma-orm";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "../utils/requester.js";
import { helsinkiDay } from "../utils/school-days.js";
import { day } from "./study-schedule-router.js";

const router = express.Router();
const DAY = 86_400_000;
export const DONE_DAYS = 90;

function staff(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta näkee näytöt.");
    return requester;
}

const person = { select: { id: true, firstName: true, lastName: true } } as const;

async function demos(where: object) {
    const rows = await prisma.assignedProjectsForStudent.findMany({
        where: { qualificationProjects: { type: "DEMO" }, ...where },
        select: {
            studentId: true, projectId: true, projectStatus: true, startDate: true, deadlineDate: true, returnedAt: true, reviewedAt: true,
            qualificationProjects: {
                select: {
                    name: true, duration: true,
                    parts: { select: { qualificationUnitParts: { select: { qualificationUnits: { select: { id: true, name: true } } } } } },
                },
            },
        },
        orderBy: [{ deadlineDate: { sort: "asc", nulls: "last" } }, { startDate: "asc" }],
    });
    const students = new Map((await prisma.student.findMany({
        where: { userId: { in: [...new Set(rows.map(r => r.studentId))] } },
        select: {
            userId: true, advisorId: true,
            users: { select: { firstName: true, lastName: true, archived: true } },
            group: { select: { groupName: true } },
            advisor: { select: { users: person } },
        },
    })).map(s => [s.userId, s]));

    return rows.flatMap(row => {
        const student = students.get(row.studentId);
        if (!student || student.users.archived) return [];
        const units = new Map<number, string | null>();
        for (const part of row.qualificationProjects.parts) {
            const unit = part.qualificationUnitParts.qualificationUnits;
            if (unit) units.set(unit.id, unit.name);
        }
        return [{
            studentId: row.studentId,
            firstName: student.users.firstName,
            lastName: student.users.lastName,
            groupName: student.group?.groupName ?? null,
            advisor: student.advisor?.users ?? null,
            projectId: row.projectId,
            projectName: row.qualificationProjects.name,
            duration: row.qualificationProjects.duration,
            units: [...units].map(([id, name]) => ({ id, name })),
            status: row.projectStatus,
            startDate: row.startDate,
            deadline: row.deadlineDate ? helsinkiDay(row.deadlineDate) : null,
            returnedAt: row.returnedAt,
            reviewedAt: row.reviewedAt,
        }];
    });
}

router.get("/", async (req, res, next) => {
    try {
        staff(req);
        const done = req.query.done === "1" || req.query.done === "true";
        const statuses = { projectStatus: { in: ["WORKING", "REJECTED", "RETURNED"] as ("WORKING" | "REJECTED" | "RETURNED")[] } };
        const where = done
            ? { OR: [statuses, { projectStatus: "ACCEPTED" as const, reviewedAt: { gte: new Date(Date.now() - DONE_DAYS * DAY) } }] }
            : statuses;
        res.json({ status: 200, success: true, demos: await demos(where) });
    } catch (error) {
        next(error);
    }
});

router.put("/students/:studentId/projects/:projectId/deadline", async (req, res, next) => {
    try {
        const requester = staff(req);
        const studentId = Number(req.params.studentId);
        const projectId = Number(req.params.projectId);
        if (!Number.isInteger(studentId) || !Number.isInteger(projectId)) throw new HttpError(400, "Virheellinen tunniste.");
        const current = await prisma.assignedProjectsForStudent.findUnique({
            where: { studentId_projectId: { studentId, projectId } },
            select: { deadlineDate: true, qualificationProjects: { select: { type: true } } },
        });
        if (!current || current.qualificationProjects.type !== "DEMO") throw new HttpError(404, "Opiskelija ei tee tätä näyttöä.");

        const value = req.body?.deadline;
        const deadline = value == null || value === "" ? null : day(value, "Deadline");
        const previous = current.deadlineDate ? helsinkiDay(current.deadlineDate) : null;
        if (deadline !== previous) {
            await prisma.assignedProjectsForStudent.update({
                where: { studentId_projectId: { studentId, projectId } },
                data: { deadlineDate: deadline ? new Date(`${deadline}T00:00:00Z`) : null },
            });
            await logActivity({ action: "DEMO_DEADLINE_CHANGE", userId: requester?.id, subjectUserId: studentId, projectId, details: { deadline, previous } });
        }
        const [demo] = await demos({ studentId, projectId });
        res.json({ status: 200, success: true, demo: demo ?? null });
    } catch (error) {
        next(error);
    }
});

export const DemosRouter = router;
