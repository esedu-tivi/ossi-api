// Users' profiles (UserProfile, see utils/profile.ts).
//
//   GET /profiles/teachers   the teachers' profiles, for students and teachers; a student's
//                            group's teachers (who follow the group) first, as ownGroup
//   GET /profiles/:id        a user's profile, if the requester may see it
//   PUT /profiles/:id        { about, contactInfo, phone, bookingUrl, githubUrl, websiteUrl } own only

import express from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import { canSeeProfile, parseProfile } from "../utils/profile.js";
import type { RequestWithId } from "../types.js";

const router = express.Router();

const profileSelect = {
    id: true, firstName: true, lastName: true, email: true, scope: true, archived: true,
    profile: true,
    teachers: { select: { role: true } },
    students: { select: { group: { select: { groupName: true } } } },
} as const;

type ProfileUser = {
    id: number; firstName: string; lastName: string; email: string; scope: string; archived: boolean | null;
    profile: { about: string | null; contactInfo: string | null; phone: string | null; bookingUrl: string | null; githubUrl: string | null; websiteUrl: string | null; updatedAt: Date } | null;
    teachers: { role: string } | null;
    students: { group: { groupName: string } | null } | null;
};

const toProfile = (user: ProfileUser, ownGroup?: boolean) => ({
    userId: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    scope: user.scope,
    teacherRole: user.teachers?.role ?? null,
    groupName: user.students?.group?.groupName ?? null,
    ...(ownGroup !== undefined ? { ownGroup } : {}),
    about: user.profile?.about ?? null,
    contactInfo: user.profile?.contactInfo ?? null,
    phone: user.profile?.phone ?? null,
    bookingUrl: user.profile?.bookingUrl ?? null,
    githubUrl: user.profile?.githubUrl ?? null,
    websiteUrl: user.profile?.websiteUrl ?? null,
    updatedAt: user.profile?.updatedAt ?? null,
});

router.get("/teachers", async (req, res, next) => {
    try {
        const requester = getRequester(req);
        if (requester && requester.type !== "STUDENT" && requester.type !== "TEACHER") throw new HttpError(403, "Ei oikeutta.");
        const teachers = await prisma.user.findMany({
            where: { scope: "TEACHER", archived: { not: true }, teachers: { role: { in: ["ADMIN", "TEACHER", "COUNSELOR"] } } },
            select: { ...profileSelect, teachers: { select: { role: true, studentGroups: { select: { students: { select: { userId: true } } } } } } },
            orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        });
        const studentId = requester?.type === "STUDENT" ? requester.id : null;
        const profiles = teachers.map(teacher => toProfile(teacher, studentId !== null
            && (teacher.teachers?.studentGroups ?? []).some(group => group.students.some(student => student.userId === studentId))));
        profiles.sort((a, b) => Number(b.ownGroup) - Number(a.ownGroup));
        res.json({ status: 200, success: true, profiles });
    } catch (error) {
        next(error);
    }
});

router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const user = await prisma.user.findUnique({ where: { id: req.id }, select: profileSelect });
        if (!user || (user.scope !== "TEACHER" && user.scope !== "STUDENT")) throw new HttpError(404, "Käyttäjää ei löytynyt.");
        if (!canSeeProfile(getRequester(req), user)) throw new HttpError(403, "Et voi nähdä tämän käyttäjän profiilia.");
        res.json({ status: 200, success: true, profile: toProfile(user) });
    } catch (error) {
        next(error);
    }
});

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = getRequester(req);
        if (requester && requester.id !== req.id) throw new HttpError(403, "Voit muokata vain omaa profiiliasi.");
        const fields = parseProfile(req.body);
        const user = await prisma.user.findUnique({ where: { id: req.id }, select: { scope: true } });
        if (!user || (user.scope !== "TEACHER" && user.scope !== "STUDENT")) throw new HttpError(404, "Käyttäjää ei löytynyt.");
        await prisma.userProfile.upsert({ where: { userId: req.id }, create: { userId: req.id, ...fields }, update: fields });
        const saved = await prisma.user.findUniqueOrThrow({ where: { id: req.id }, select: profileSelect });
        res.json({ status: 200, success: true, profile: toProfile(saved) });
    } catch (error) {
        next(error);
    }
});

export const ProfileRouter = router;
