// The activity log (#93).
//
//   GET  /activity          the entries, newest first, with filters:
//                           studentId, action (one or several separated by commas), projectId,
//                           partId, from, to (ISO times), page (from 1), pageSize (max 100)
//   POST /activity/views    { action: PROJECT_VIEW | THEME_VIEW, projectId?, partId?, studentId? }
//                           the user interface logs a view it opened; the same view of the same
//                           user is logged at most once a minute
//
// Who sees what: an admin the whole log, other teachers (and counselors) a student's log,
// a student their own log. Requests from inside the system (no token) are not restricted.

import express, { type Request, type Response } from "express";
import prisma, { type Prisma } from "prisma-orm";
import { ACTIVITY_ACTIONS, VIEW_ACTIONS, logActivity, type ActivityAction } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "../utils/requester.js";

const router = express.Router();

const MAX_PAGE_SIZE = 100;
const VIEW_INTERVAL_MS = 60 * 1000;

const userSelect = { id: true, firstName: true, lastName: true, scope: true } as const;

const optionalId = (value: unknown, name: string) => {
    if (value === undefined || value === null || value === "") return undefined;
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${name} ei ole kelvollinen.`);
    return id;
};

const optionalTime = (value: unknown, name: string) => {
    if (value === undefined || value === null || value === "") return undefined;
    const time = new Date(String(value));
    if (Number.isNaN(time.getTime())) throw new HttpError(400, `${name} ei ole kelvollinen aika.`);
    return time;
};

/** The student whose log the requester may see; undefined for the whole log. */
async function allowedStudent(req: Request, studentId: number | undefined) {
    const requester = getRequester(req);
    if (!requester) return studentId;
    if (requester.type === "STUDENT") {
        if (studentId !== undefined && studentId !== requester.id) throw new HttpError(403, "Voit katsoa vain omaa lokiasi.");
        return requester.id;
    }
    if (requester.type !== "TEACHER") throw new HttpError(403, "Ei oikeutta toimintalokiin.");

    const teacher = await prisma.teacher.findUnique({ where: { userId: requester.id }, select: { role: true } });
    if (teacher?.role === "ADMIN") return studentId;
    if (studentId === undefined) throw new HttpError(403, "Vain pääkäyttäjä näkee koko toimintalokin.");
    const student = await prisma.user.findUnique({ where: { id: studentId }, select: { scope: true } });
    if (student?.scope !== "STUDENT") throw new HttpError(403, "Voit katsoa vain opiskelijan toimintalokia.");
    return studentId;
}

router.get("/", async (req: Request, res: Response, next) => {
    try {
        const query = req.query as Record<string, string | undefined>;
        const studentId = await allowedStudent(req, optionalId(query.studentId, "studentId"));
        const actions = query.action ? query.action.split(",").map(a => a.trim()).filter(Boolean) : [];
        const unknown = actions.filter(a => !ACTIVITY_ACTIONS.includes(a as ActivityAction));
        if (unknown.length) throw new HttpError(400, `Tuntematon toiminto: ${unknown.join(", ")}`);
        const from = optionalTime(query.from, "from");
        const to = optionalTime(query.to, "to");
        const page = Math.max(1, Math.floor(Number(query.page) || 1));
        const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(query.pageSize) || 50)));

        const where: Prisma.ActivityLogWhereInput = {
            ...(studentId !== undefined ? { subjectUserId: studentId } : {}),
            ...(actions.length ? { action: { in: actions } } : {}),
            ...(optionalId(query.projectId, "projectId") !== undefined ? { projectId: Number(query.projectId) } : {}),
            ...(optionalId(query.partId, "partId") !== undefined ? { partId: Number(query.partId) } : {}),
            ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        };

        const [total, rows] = await prisma.$transaction([
            prisma.activityLog.count({ where }),
            prisma.activityLog.findMany({
                where,
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                skip: (page - 1) * pageSize,
                take: pageSize,
                include: { user: { select: userSelect }, subjectUser: { select: userSelect } },
            }),
        ]);

        // Projects and themes have no foreign key: a removed one is shown by its id.
        const projectIds = [...new Set(rows.map(r => r.projectId).filter((id): id is number => id !== null))];
        const partIds = [...new Set(rows.map(r => r.partId).filter((id): id is number => id !== null))];
        const [projects, parts] = await Promise.all([
            prisma.qualificationProject.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }),
            prisma.qualificationUnitPart.findMany({ where: { id: { in: partIds } }, select: { id: true, name: true } }),
        ]);
        const projectName = new Map(projects.map(p => [p.id, p.name]));
        const partName = new Map(parts.map(p => [p.id, p.name]));

        res.json({
            status: 200,
            success: true,
            total,
            page,
            pageSize,
            entries: rows.map(row => ({
                id: row.id,
                createdAt: row.createdAt,
                action: row.action,
                details: row.details,
                user: row.user,
                subject: row.subjectUser,
                project: row.projectId === null ? null : { id: row.projectId, name: projectName.get(row.projectId) ?? null },
                part: row.partId === null ? null : { id: row.partId, name: partName.get(row.partId) ?? null },
            })),
        });
    } catch (error) {
        next(error);
    }
});

router.post("/views", async (req: Request, res: Response, next) => {
    try {
        const requester = getRequester(req);
        if (!requester) throw new HttpError(400, "Näkymän avauksen kirjaa käyttäjä.");
        const action = req.body?.action as ActivityAction;
        if (!VIEW_ACTIONS.includes(action)) throw new HttpError(400, `Toiminnon pitää olla ${VIEW_ACTIONS.join(" tai ")}.`);
        const projectId = optionalId(req.body?.projectId, "projectId") ?? null;
        const partId = optionalId(req.body?.partId, "partId") ?? null;
        if (action === "PROJECT_VIEW" && projectId === null) throw new HttpError(400, "Projektin avaukseen tarvitaan projectId.");
        if (action === "THEME_VIEW" && partId === null) throw new HttpError(400, "Teeman avaukseen tarvitaan partId.");

        // A student's view is about themselves; a teacher may tell whose project they opened.
        let subjectUserId: number | null = requester.type === "STUDENT" ? requester.id : null;
        const studentId = optionalId(req.body?.studentId, "studentId");
        if (requester.type === "TEACHER" && studentId !== undefined) {
            const student = await prisma.student.findUnique({ where: { userId: studentId }, select: { userId: true } });
            if (!student) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
            subjectUserId = studentId;
        }

        const [project, part] = await Promise.all([
            projectId === null ? null : prisma.qualificationProject.findUnique({ where: { id: projectId }, select: { id: true } }),
            partId === null ? null : prisma.qualificationUnitPart.findUnique({ where: { id: partId }, select: { id: true } }),
        ]);
        if (projectId !== null && !project) throw new HttpError(404, "Projektia ei löytynyt.");
        if (partId !== null && !part) throw new HttpError(404, "Teemaa ei löytynyt.");

        const recent = await prisma.activityLog.findFirst({
            where: {
                userId: requester.id, action, projectId, partId, subjectUserId,
                createdAt: { gte: new Date(Date.now() - VIEW_INTERVAL_MS) },
            },
            select: { id: true },
        });
        if (!recent) await logActivity({ action, userId: requester.id, subjectUserId, projectId, partId });
        res.json({ status: 200, success: true, logged: !recent });
    } catch (error) {
        next(error);
    }
});

export { router as ActivityRouter };
