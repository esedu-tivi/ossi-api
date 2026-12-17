// What a teacher may do by their role (issue #75). The role is read from the database on
// every request, so a change takes effect at once. Students, job supervisors and requests
// from inside the system (no token) are not affected: their own checks apply.
//
//   ADMIN      everything, also the curriculum (projects, themes, qualifications), roles and holidays
//   TEACHER    follows students, reviews projects, workplaces and internships
//   COUNSELOR  (opo) follows all students, edits HOKS and acknowledges osaamiset
//   PENDING    waits for an admin's approval: only their own profile

import type { NextFunction, Request, Response } from "express";
import prisma, { type TeacherRole } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "./requester.js";

const ADMIN: TeacherRole[] = ["ADMIN"];
const REVIEWERS: TeacherRole[] = ["ADMIN", "TEACHER"];
const ALL: TeacherRole[] = ["ADMIN", "TEACHER", "COUNSELOR"];

interface Rule {
    methods: string[];
    path: RegExp;
    roles: TeacherRole[];
}

const WRITE = ["POST", "PUT", "PATCH", "DELETE"];

/** The first matching rule decides. Without a rule, reading is for ALL and changing for REVIEWERS. */
export const TEACHER_ROLE_RULES: Rule[] = [
    // Curriculum: projects, tags, themes, qualifications and units, the old OSSI import.
    { methods: ["PATCH"], path: /^\/qualification\/projects\/\d+\/change_status$/, roles: REVIEWERS },
    // A teacher opens a test to a student or a group (#83).
    { methods: WRITE, path: /^\/qualification\/projects\/\d+\/unlocks(\/\d+)?$/, roles: REVIEWERS },
    // A teacher forms group work teams and moves students (#84).
    { methods: WRITE, path: /^\/qualification\/projects\/\d+\/teams(\/.*)?$/, roles: REVIEWERS },
    { methods: WRITE, path: /^\/qualification\//, roles: ADMIN },
    { methods: WRITE, path: /^\/legacy-ossi\//, roles: ADMIN },
    // Roles and approval of staff.
    { methods: ["GET", ...WRITE], path: /^\/staff(\/|$)/, roles: ADMIN },
    // Acknowledging osaamiset and whole units (#61), also by counselors.
    { methods: WRITE, path: /^\/competences\//, roles: ALL },
    // External services: every staff member opens them; admins manage them and see the setup.
    { methods: ["POST"], path: /^\/external-services\/[^/]+\/launch$/, roles: ALL },
    { methods: ["GET", ...WRITE], path: /^\/external-services\/(all|setup)$/, roles: ADMIN },
    { methods: WRITE, path: /^\/external-services(\/|$)/, roles: ADMIN },
    { methods: ["POST"], path: /^\/sample-students\/\d+\/open$/, roles: ALL },
    { methods: WRITE, path: /^\/sample-students(\/|$)/, roles: ADMIN },
    // Palaute: everyone sends and sees their own; admins handle it.
    { methods: ["POST"], path: /^\/feedback$/, roles: ALL },
    { methods: ["GET"], path: /^\/feedback\/mine$/, roles: ALL },
    { methods: ["GET", ...WRITE], path: /^\/feedback(\/|$)/, roles: ADMIN },
    // HOKS: the student's qualification title and units.
    { methods: WRITE, path: /^\/students\/\d+\/(qualification_title|qualification_completion|assigned_qualification_units)(\/|$)/, roles: ALL },
    // A student's vastuuohjaaja, absence limit and HOKS discussions, as the HOKS.
    { methods: WRITE, path: /^\/advising\//, roles: ALL },
    // A student's etenemissuunnitelma, as the HOKS.
    { methods: WRITE, path: /^\/study-schedules\//, roles: ALL },
    // The school's holidays, used in every plan.
    { methods: WRITE, path: /^\/school-holidays(\/|$)/, roles: ADMIN },
    // The student's worktime reminder, and the teacher's own follow settings.
    { methods: WRITE, path: /^\/worktime\/students\/\d+\/reminder-days$/, roles: ALL },
    { methods: WRITE, path: /^\/teachers\//, roles: ALL },
    // Every teacher writes their own profile; the route checks it is their own.
    { methods: WRITE, path: /^\/profiles\/\d+$/, roles: ALL },
    // Every teacher's opened views are logged (#93); who sees the log is checked by the route.
    { methods: ["POST"], path: /^\/activity\/views$/, roles: ALL },
];

export function rolesFor(method: string, path: string): TeacherRole[] {
    const rule = TEACHER_ROLE_RULES.find(r => r.methods.includes(method) && r.path.test(path));
    if (rule) return rule.roles;
    return WRITE.includes(method) ? REVIEWERS : ALL;
}

export const roleRequiredMessage = (roles: TeacherRole[]) => roles.length === 1 && roles[0] === "ADMIN"
    ? "Vain pääkäyttäjä voi tehdä tämän."
    : "Sinulla ei ole oikeutta tähän toimintoon.";

/** Checks the role of a teacher making the request. */
export async function teacherRoleMiddleware(req: Request, _res: Response, next: NextFunction) {
    try {
        const requester = getRequester(req);
        if (requester?.type !== "TEACHER") return next();

        const teacher = await prisma.teacher.findUnique({ where: { userId: requester.id }, select: { role: true } });
        const role = teacher?.role ?? "PENDING";
        const path = req.path.replace(/\/$/, "");

        if (role === "PENDING") {
            // Waiting for approval: only the teacher's own profile, for knowing they wait.
            if (req.method === "GET" && path === `/teachers/${requester.id}`) return next();
            throw new HttpError(403, "Tunnuksesi odottaa pääkäyttäjän hyväksyntää.");
        }
        const roles = rolesFor(req.method, path);
        if (!roles.includes(role)) throw new HttpError(403, roleRequiredMessage(roles));
        next();
    } catch (error) {
        next(error);
    }
}
