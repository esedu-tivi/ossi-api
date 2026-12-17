// Group work teams (issue #84). A student starts a group work by forming a team and waiting for
// team mates, or by joining a waiting team (or a started one with room). The team starts when
// it has the project's groupMin members: every member gets the project at work and a
// notification. A teacher can form a team, which starts at once, and move students.
//
//   GET    /qualification/projects/:id/teams                         the teams (a student sees the joinable ones and their own)
//   POST   /qualification/projects/:id/teams                         a student forms a team; a teacher { studentIds }
//   POST   /qualification/projects/:id/teams/:teamId/join            a student joins
//   POST   /qualification/projects/:id/teams/:teamId/leave           a student leaves a waiting team
//   POST   /qualification/projects/:id/teams/:teamId/members         a teacher moves { studentId } to the team
//   DELETE /qualification/projects/:id/teams/:teamId/members/:studentId   a teacher removes a member
//   GET    /project-teams                                         all group works' teams for teachers, the waiting first

import express, { type Response } from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import { publishNotification } from "../redis.js";
import { joinStartedTeam, startTeam, teamInclude, teamOut } from "../utils/project-teams.js";
import type { RequestWithId } from "../types.js";
import { logActivity } from "prisma-orm/activity";
import { sameKindOfTeam, sampleStudentIds } from "../utils/sample-students.js";

const router = express.Router();

async function groupProject(id: number) {
    const project = await prisma.qualificationProject.findUnique({ where: { id }, select: { id: true, name: true, type: true, groupMin: true, groupMax: true } });
    if (!project) throw new HttpError(404, "Projektia ei löytynyt.");
    if (project.type !== "GROUP") throw new HttpError(400, "Projekti ei ole ryhmätyö.");
    return project;
}

const teamId = (req: RequestWithId) => Number((req.params as Record<string, string>).teamId);

async function findTeam(projectId: number, id: number) {
    const team = await prisma.projectTeam.findFirst({ where: { id, projectId }, include: teamInclude });
    if (!team) throw new HttpError(404, "Ryhmää ei löytynyt.");
    return team;
}

/** A student's team of the project, or null. */
const membershipOf = (projectId: number, studentId: number) =>
    prisma.projectTeamMember.findUnique({ where: { projectId_studentId: { projectId, studentId } }, select: { teamId: true } });

function notifyStarted(project: { id: number, name: string | null }, memberIds: number[], names: string) {
    publishNotification({
        recipients: memberIds,
        notification: { type: "ProjectUpdate", projectId: project.id, updateMessage: `Ryhmätyö ${project.name ?? ""} alkoi. Ryhmässäsi: ${names}.` },
    });
}

const names = (team: ReturnType<typeof teamOut>) => team.members.map(m => `${m.firstName} ${m.lastName}`).join(", ");

function asStudent(req: RequestWithId) {
    const requester = getRequester(req);
    if (!requester || requester.type !== "STUDENT") throw new HttpError(403, "Vain opiskelija voi tehdä tämän.");
    return requester.id;
}

function asTeacher(req: RequestWithId) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja voi tehdä tämän.");
}

router.get("/:id/teams", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const project = await groupProject(req.id);
        const requester = getRequester(req);
        const student = requester?.type === "STUDENT" ? requester.id : null;
        const teams = await prisma.projectTeam.findMany({ where: { projectId: req.id }, include: teamInclude, orderBy: { createdAt: "asc" } });
        const own = student ? teams.find(t => t.members.some(m => m.studentId === student)) : undefined;
        // A student sees the teams they could join, and their own.
        const sameKind = student ? sameKindOfTeam(await sampleStudentIds(), student) : () => true;
        const shown = student ? teams.filter(t => t.id === own?.id || (t.members.length < project.groupMax && sameKind(t))) : teams;
        res.json({
            status: 200, success: true, groupMin: project.groupMin, groupMax: project.groupMax,
            myTeamId: own?.id ?? null, teams: shown.map(teamOut),
        });
    } catch (error) {
        next(error);
    }
});

/** Logs joining a team, and the start of the project of the members whose team started now. */
const logTeam = (projectId: number, userId: number | null | undefined, joined: number[], teamId: number, started: number[] | null, details: Record<string, unknown> = {}) =>
    logActivity([
        ...joined.map(subjectUserId => ({ action: "TEAM_JOIN" as const, userId, subjectUserId, projectId, details: { teamId, ...details } })),
        ...(started ?? []).map(subjectUserId => ({ action: "PROJECT_START" as const, userId, subjectUserId, projectId, details: { teamId } })),
    ]);

router.post("/:id/teams", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const project = await groupProject(req.id);
        const requester = getRequester(req);

        if (requester?.type === "STUDENT") {
            if (await membershipOf(req.id, requester.id)) throw new HttpError(400, "Olet jo ryhmässä.");
            const { team, started } = await prisma.$transaction(async tx => {
                const created = await tx.projectTeam.create({ data: { projectId: req.id, members: { create: { projectId: req.id, studentId: requester.id } } } });
                // A group work of one starts at once.
                const started = project.groupMin <= 1 ? await startTeam(tx, created.id) : null;
                return { team: created, started };
            });
            const out = teamOut(await findTeam(req.id, team.id));
            if (started) notifyStarted(project, started, names(out));
            await logTeam(req.id, requester.id, [requester.id], team.id, started, { created: true });
            return res.json({ status: 200, success: true, team: out });
        }

        // A teacher forms a team, which starts at once.
        asTeacher(req);
        const studentIds = [...new Set((Array.isArray(req.body?.studentIds) ? req.body.studentIds : []).map(Number))] as number[];
        if (studentIds.length === 0 || studentIds.some(id => !Number.isInteger(id))) throw new HttpError(400, "Valitse ryhmän jäsenet.");
        if (studentIds.length > project.groupMax) throw new HttpError(400, `Ryhmässä voi olla enintään ${project.groupMax} jäsentä.`);
        const known = await prisma.student.count({ where: { userId: { in: studentIds } } });
        if (known !== studentIds.length) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
        const taken = await prisma.projectTeamMember.findMany({ where: { projectId: req.id, studentId: { in: studentIds } }, select: { studentId: true } });
        if (taken.length) throw new HttpError(400, "Osa opiskelijoista on jo tämän projektin ryhmässä. Siirrä heidät.");
        const created = await prisma.$transaction(async tx => {
            const team = await tx.projectTeam.create({
                data: { projectId: req.id, members: { create: studentIds.map(studentId => ({ projectId: req.id, studentId })) } },
            });
            await startTeam(tx, team.id);
            return team;
        });
        const out = teamOut(await findTeam(req.id, created.id));
        notifyStarted(project, studentIds, names(out));
        await logTeam(req.id, requester?.id, studentIds, created.id, studentIds, { created: true });
        res.json({ status: 200, success: true, team: out });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/teams/:teamId/join", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const studentId = asStudent(req);
        const project = await groupProject(req.id);
        const team = await findTeam(req.id, teamId(req));
        if (await membershipOf(req.id, studentId)) throw new HttpError(400, "Olet jo ryhmässä.");
        if (team.members.length >= project.groupMax) throw new HttpError(400, "Ryhmä on täynnä.");
        if (!sameKindOfTeam(await sampleStudentIds(), studentId)(team)) throw new HttpError(404, "Ryhmää ei löytynyt.");
        if (await prisma.assignedProjectsForStudent.findUnique({ where: { studentId_projectId: { studentId, projectId: req.id } }, select: { projectId: true } })) {
            throw new HttpError(400, "Olet jo aloittanut tämän projektin.");
        }
        const started = await prisma.$transaction(async tx => {
            await tx.projectTeamMember.create({ data: { teamId: team.id, projectId: req.id, studentId } });
            if (team.status === "STARTED") {
                await joinStartedTeam(tx, team.id, studentId);
                return null;
            }
            // The team starts when it has the members it needs.
            return team.members.length + 1 >= project.groupMin ? await startTeam(tx, team.id) : null;
        });
        const out = teamOut(await findTeam(req.id, team.id));
        await logTeam(req.id, studentId, [studentId], team.id, started ?? (team.status === "STARTED" ? [studentId] : null));
        if (started) notifyStarted(project, started, names(out));
        else if (team.status === "STARTED") {
            publishNotification({
                recipients: team.members.map(m => m.studentId),
                notification: { type: "ProjectUpdate", projectId: req.id, updateMessage: `Ryhmätyöhön ${project.name ?? ""} liittyi uusi jäsen. Ryhmässäsi: ${names(out)}.` },
            });
        }
        res.json({ status: 200, success: true, started: Boolean(started) || team.status === "STARTED", team: out });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/teams/:teamId/leave", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const studentId = asStudent(req);
        await groupProject(req.id);
        const team = await findTeam(req.id, teamId(req));
        if (!team.members.some(m => m.studentId === studentId)) throw new HttpError(400, "Et ole tässä ryhmässä.");
        if (team.status !== "WAITING") throw new HttpError(400, "Aloitetusta ryhmätyöstä ei voi poistua. Pyydä opettajaa siirtämään sinut.");
        await prisma.$transaction(async tx => {
            await tx.projectTeamMember.delete({ where: { teamId_studentId: { teamId: team.id, studentId } } });
            if (team.members.length === 1) await tx.projectTeam.delete({ where: { id: team.id } });
        });
        await logActivity({ action: "TEAM_LEAVE", userId: studentId, subjectUserId: studentId, projectId: req.id, details: { teamId: team.id } });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/teams/:teamId/members", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        asTeacher(req);
        const project = await groupProject(req.id);
        const team = await findTeam(req.id, teamId(req));
        const studentId = Number(req.body?.studentId);
        if (!Number.isInteger(studentId) || !(await prisma.student.findUnique({ where: { userId: studentId }, select: { userId: true } }))) {
            throw new HttpError(404, "Opiskelijaa ei löytynyt.");
        }
        if (team.members.some(m => m.studentId === studentId)) throw new HttpError(400, "Opiskelija on jo tässä ryhmässä.");
        if (team.members.length >= project.groupMax) throw new HttpError(400, "Ryhmä on täynnä.");

        let movedFrom: number | null = null;
        const started = await prisma.$transaction(async tx => {
            // Moved from another team: an emptied waiting team is removed.
            const previous = await tx.projectTeamMember.findUnique({ where: { projectId_studentId: { projectId: req.id, studentId } }, include: { team: { include: { members: true } } } });
            if (previous) {
                movedFrom = previous.teamId;
                await tx.projectTeamMember.delete({ where: { teamId_studentId: { teamId: previous.teamId, studentId } } });
                if (previous.team.members.length === 1) await tx.projectTeam.delete({ where: { id: previous.teamId } });
            }
            await tx.projectTeamMember.create({ data: { teamId: team.id, projectId: req.id, studentId } });
            if (team.status === "STARTED") {
                await joinStartedTeam(tx, team.id, studentId);
                return null;
            }
            return team.members.length + 1 >= project.groupMin ? await startTeam(tx, team.id) : null;
        });
        const out = teamOut(await findTeam(req.id, team.id));
        if (started) notifyStarted(project, started, names(out));
        await logTeam(req.id, getRequester(req)?.id, [studentId], team.id, started ?? (team.status === "STARTED" ? [studentId] : null), movedFrom ? { movedFrom } : {});
        res.json({ status: 200, success: true, team: out });
    } catch (error) {
        next(error);
    }
});

router.delete("/:id/teams/:teamId/members/:studentId", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        asTeacher(req);
        await groupProject(req.id);
        const team = await findTeam(req.id, teamId(req));
        const studentId = Number((req.params as Record<string, string>).studentId);
        if (!team.members.some(m => m.studentId === studentId)) throw new HttpError(404, "Opiskelija ei ole tässä ryhmässä.");
        // The student keeps their project (and worktime); it is no longer shared with the team.
        await prisma.$transaction(async tx => {
            await tx.projectTeamMember.delete({ where: { teamId_studentId: { teamId: team.id, studentId } } });
            if (team.members.length === 1) await tx.projectTeam.delete({ where: { id: team.id } });
        });
        await logActivity({ action: "TEAM_LEAVE", userId: getRequester(req)?.id, subjectUserId: studentId, projectId: req.id, details: { teamId: team.id } });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

/** All group works' teams, for the teachers' overview: the teams waiting for team mates first. */
const overview = express.Router();

overview.get("/", async (req: RequestWithId, res: Response, next) => {
    try {
        const requester = getRequester(req);
        if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja näkee ryhmätyöt.");
        const teams = await prisma.projectTeam.findMany({
            include: { ...teamInclude, project: { select: { id: true, name: true, groupMin: true, groupMax: true } } },
            orderBy: { createdAt: "asc" },
        });
        const out = teams.map(team => ({ ...teamOut(team), project: team.project }));
        // The waiting teams first, the longest waiting at the top; then the started ones, the newest first.
        out.sort((a, b) => (a.status === b.status
            ? (a.status === "WAITING" ? 1 : -1) * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
            : a.status === "WAITING" ? -1 : 1));
        res.json({ status: 200, success: true, teams: out });
    } catch (error) {
        next(error);
    }
});

export { router as TeamsRouter, overview as TeamsOverviewRouter };
