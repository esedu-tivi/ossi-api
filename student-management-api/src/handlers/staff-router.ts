// Teachers' roles and the approval of new staff (issue #75). Changing is for admins
// (see utils/teacher-roles.ts).
//
//   GET  /staff?role=&archived=     teachers with their roles; archived=true for the rejected
//   PUT  /staff/:id/role  { role }  approve a waiting teacher or change a role
//   POST /staff/:id/archive         reject: the teacher can no longer log in
//   POST /staff/:id/restore         undo a rejection; the teacher waits for approval again

import express from "express";
import prisma, { type TeacherRole } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import type { RequestWithId } from "../types.js";
import { logActivity } from "prisma-orm/activity";
import { getRequester } from "../utils/requester.js";

const router = express.Router();

const ROLES: TeacherRole[] = ["ADMIN", "TEACHER", "COUNSELOR", "PENDING"];

const staffSelect = {
    userId: true,
    role: true,
    users: { select: { firstName: true, lastName: true, email: true, archived: true } },
} as const;

type StaffRow = { userId: number, role: TeacherRole, users: { firstName: string, lastName: string, email: string, archived: boolean | null } };

const toStaff = (teacher: StaffRow) => ({
    id: teacher.userId,
    firstName: teacher.users.firstName,
    lastName: teacher.users.lastName,
    email: teacher.users.email,
    role: teacher.role,
    archived: teacher.users.archived === true,
});

/** An admin cannot be removed if no other admin in use would be left. */
async function assertAnotherAdmin(teacherId: number) {
    const admins = await prisma.teacher.count({
        where: { role: "ADMIN", userId: { not: teacherId }, users: { archived: { not: true } } },
    });
    if (admins === 0) throw new HttpError(400, "Viimeinen pääkäyttäjä ei voi luopua pääkäyttäjän roolista.");
}

async function findTeacher(id: number) {
    const teacher = await prisma.teacher.findUnique({ where: { userId: id }, select: staffSelect });
    if (!teacher) throw new HttpError(404, "Opettajaa ei löytynyt.");
    return teacher;
}

router.get("/", async (req, res, next) => {
    try {
        const role = req.query.role ? String(req.query.role) as TeacherRole : undefined;
        if (role && !ROLES.includes(role)) throw new HttpError(400, "Tuntematon rooli.");
        const archived = req.query.archived === "true";
        const teachers = await prisma.teacher.findMany({
            where: { ...(role ? { role } : {}), users: archived ? { archived: true } : { archived: { not: true } } },
            select: staffSelect,
            orderBy: [{ users: { lastName: "asc" } }, { users: { firstName: "asc" } }],
        });
        res.json({ status: 200, success: true, staff: teachers.map(toStaff) });
    } catch (error) {
        next(error);
    }
});

router.put("/:id/role", parseId, async (req: RequestWithId, res, next) => {
    try {
        const role = req.body?.role as TeacherRole;
        if (!["ADMIN", "TEACHER", "COUNSELOR"].includes(role)) {
            throw new HttpError(400, "Roolin pitää olla pääkäyttäjä, opettaja tai opo.");
        }
        const teacher = await findTeacher(req.id);
        if (teacher.users.archived) throw new HttpError(400, "Hylätylle käyttäjälle ei voi antaa roolia. Palauta hänet ensin.");
        if (teacher.role === "ADMIN" && role !== "ADMIN") await assertAnotherAdmin(req.id);

        const updated = await prisma.teacher.update({ where: { userId: req.id }, data: { role }, select: staffSelect });
        if (teacher.role !== role) {
            await logActivity({
                action: teacher.role === "PENDING" ? "STAFF_APPROVE" : "STAFF_ROLE_CHANGE",
                userId: getRequester(req)?.id, subjectUserId: req.id, details: { from: teacher.role, to: role },
            });
        }
        res.json({ status: 200, success: true, staff: toStaff(updated) });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/archive", parseId, async (req: RequestWithId, res, next) => {
    try {
        const teacher = await findTeacher(req.id);
        if (teacher.role === "ADMIN") await assertAnotherAdmin(req.id);
        await prisma.user.update({ where: { id: req.id }, data: { archived: true } });
        await logActivity({ action: "STAFF_ARCHIVE", userId: getRequester(req)?.id, subjectUserId: req.id, details: { role: teacher.role } });
        res.json({ status: 200, success: true, staff: toStaff(await findTeacher(req.id)) });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/restore", parseId, async (req: RequestWithId, res, next) => {
    try {
        await findTeacher(req.id);
        await prisma.$transaction([
            prisma.user.update({ where: { id: req.id }, data: { archived: false } }),
            // A restored teacher is approved again before they can do anything.
            prisma.teacher.update({ where: { userId: req.id }, data: { role: "PENDING" } }),
        ]);
        await logActivity({ action: "STAFF_RESTORE", userId: getRequester(req)?.id, subjectUserId: req.id });
        res.json({ status: 200, success: true, staff: toStaff(await findTeacher(req.id)) });
    } catch (error) {
        next(error);
    }
});

export { router as StaffRouter };
