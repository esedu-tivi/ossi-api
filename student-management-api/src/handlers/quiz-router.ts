// Quick tests (issue #82): a project of type QUICK_TEST has multiple choice questions. The
// student answers, the answers are checked at once, and a pass accepts the project.
// Tests (#83): a project of type TEST may also have open questions. A test opens to a student
// when its theme is done or a teacher opens it (utils/test-access.ts). A pass of a test with
// open questions returns it to the teachers, who accept it or return it for corrections.
//
//   GET  /qualification/projects/:id/quiz              the questions (a teacher sees the right answers)
//   PUT  /qualification/projects/:id/quiz              { passPercent, questions } (admin, see teacher-roles.ts)
//   POST /qualification/projects/:id/quiz/attempts     { answers: [{ questionId, optionIds }] } a student answers
//   GET  /qualification/projects/:id/quiz/attempts?studentId=   the student's attempts
//   GET  /qualification/projects/:id/test-access?studentId=     is a test open, and what is missing
//   GET  /qualification/projects/:id/unlocks                    the test opened to students and groups
//   POST /qualification/projects/:id/unlocks                    { studentId } or { groupId } a teacher opens it
//   DELETE /qualification/projects/:id/unlocks/:unlockId        and closes it again

import express, { type Response } from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { assertCanActForStudent, getRequester, isStudent } from "../utils/requester.js";
import { checkQuiz, validateQuestions, type QuizAnswer } from "../utils/quiz.js";
import { acknowledgeProjectCompetences } from "../utils/project-competences.js";
import { testAccess } from "../utils/test-access.js";
import { teachersOfStudentProject } from "../utils/teacher-scope.js";
import { publishNotification } from "../redis.js";
import type { RequestWithId } from "../types.js";
import { logActivity } from "prisma-orm/activity";

const router = express.Router();

const questionsOf = (projectId: number) => prisma.quizQuestion.findMany({
    where: { projectId },
    orderBy: { orderIndex: "asc" },
    include: { options: { orderBy: { orderIndex: "asc" } } },
});

async function findProject(id: number) {
    const project = await prisma.qualificationProject.findUnique({ where: { id }, select: { id: true, type: true, passPercent: true } });
    if (!project) throw new HttpError(404, "Projektia ei löytynyt.");
    return project;
}

const attemptOut = (a: { id: number, score: number, correctCount: number, questionCount: number, passed: boolean, answers: unknown, createdAt: Date }) => ({
    id: a.id, score: a.score, correctCount: a.correctCount, questionCount: a.questionCount, passed: a.passed, answers: a.answers, createdAt: a.createdAt,
});

const isTestType = (type: string) => type === "QUICK_TEST" || type === "TEST";
const label = (type: string) => (type === "TEST" ? "Testi" : "Pikatesti");

router.get("/:id/quiz", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const project = await findProject(req.id);
        const requester = getRequester(req);
        const student = isStudent(requester);
        // A test's questions are shown to a student only when it is open.
        if (student && project.type === "TEST" && !(await testAccess(requester!.id, req.id)).open) {
            throw new HttpError(403, "Testi ei ole vielä auki.");
        }
        const questions = await questionsOf(req.id);
        res.json({
            status: 200,
            success: true,
            passPercent: project.passPercent,
            questions: questions.map(q => ({
                id: q.id,
                type: q.type,
                text: q.text,
                // Whether to choose all that apply; the right answers are only for teachers.
                multiple: q.options.filter(o => o.isCorrect).length > 1,
                options: q.options.map(o => ({ id: o.id, text: o.text, ...(student ? {} : { isCorrect: o.isCorrect }) })),
            })),
        });
    } catch (error) {
        next(error);
    }
});

router.put("/:id/quiz", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const project = await findProject(req.id);
        const passPercent = req.body?.passPercent === undefined ? 80 : Number(req.body.passPercent);
        if (!Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) {
            throw new HttpError(400, "Hyväksymisrajan pitää olla 1–100 %.");
        }
        const validated = validateQuestions(req.body?.questions, project.type === "TEST");
        if ("error" in validated) throw new HttpError(400, validated.error);

        // The questions are replaced; earlier attempts keep their own copy of the texts.
        await prisma.$transaction(async tx => {
            await tx.quizQuestion.deleteMany({ where: { projectId: req.id } });
            for (const [orderIndex, question] of validated.questions.entries()) {
                await tx.quizQuestion.create({
                    data: {
                        projectId: req.id, orderIndex, type: question.type, text: question.text,
                        options: { create: question.options.map((o, i) => ({ orderIndex: i, text: o.text, isCorrect: o.isCorrect })) },
                    },
                });
            }
            await tx.qualificationProject.update({ where: { id: req.id }, data: { passPercent } });
        });
        res.json({ status: 200, success: true, questionCount: validated.questions.length, passPercent });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/quiz/attempts", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const requester = getRequester(req);
        if (!requester || requester.type !== "STUDENT") throw new HttpError(403, "Vain opiskelija voi vastata testiin.");
        const project = await findProject(req.id);
        if (!isTestType(project.type)) throw new HttpError(400, "Projekti ei ole pikatesti eikä testi.");

        const where = { studentId_projectId: { studentId: requester.id, projectId: req.id } };
        const assigned = await prisma.assignedProjectsForStudent.findUnique({ where, select: { projectStatus: true } });
        if (!assigned) throw new HttpError(400, `Aloita ${label(project.type).toLowerCase()} ennen vastaamista.`);
        if (assigned.projectStatus === "ACCEPTED") throw new HttpError(400, `${label(project.type)} on jo hyväksytty.`);
        if (assigned.projectStatus === "RETURNED") throw new HttpError(400, "Testi odottaa opettajan arviota.");

        const questions = await questionsOf(req.id);
        if (questions.length === 0) throw new HttpError(400, `${label(project.type)}ssä ei ole vielä kysymyksiä.`);
        const answers: QuizAnswer[] = Array.isArray(req.body?.answers) ? req.body.answers : [];
        const result = checkQuiz(questions, answers, project.passPercent);

        const attempt = await prisma.$transaction(async tx => {
            const created = await tx.quizAttempt.create({
                data: {
                    studentId: requester.id, projectId: req.id,
                    score: result.score, correctCount: result.correctCount, questionCount: result.questionCount,
                    passed: result.passed, answers: result.answers as never,
                },
            });
            // A pass of a test with open questions goes to the teachers to review (#83).
            if (result.passed && result.openCount > 0) {
                await tx.assignedProjectsForStudent.update({ where, data: { projectStatus: "RETURNED", returnedAt: new Date() } });
                return { created, acknowledged: 0, awaitingReview: true };
            }
            // A pass accepts the project without a teacher's review, and acknowledges its osaamiset (#62).
            let acknowledged = 0;
            if (result.passed) {
                await tx.assignedProjectsForStudent.update({
                    where,
                    data: { projectStatus: "ACCEPTED", returnedAt: new Date(), reviewedAt: new Date(), reviewedById: null },
                });
                acknowledged = (await acknowledgeProjectCompetences(tx, { studentId: requester.id, projectId: req.id, acknowledgedById: null })).acknowledged;
            }
            return { created, acknowledged, awaitingReview: false };
        });

        const about = { subjectUserId: requester.id, projectId: req.id };
        const accepted = result.passed && !attempt.awaitingReview;
        await logActivity([
            { action: "QUIZ_ATTEMPT", userId: requester.id, ...about, details: { score: result.score, passed: result.passed } },
            ...(attempt.awaitingReview ? [{ action: "PROJECT_RETURN" as const, userId: requester.id, ...about, details: { automatic: true } }] : []),
            ...(accepted ? [{ action: "PROJECT_ACCEPT" as const, ...about, details: { automatic: true, acknowledged: attempt.acknowledged } }] : []),
        ]);

        if (attempt.awaitingReview) {
            publishNotification({
                recipients: await teachersOfStudentProject(requester.id, req.id, requester.sampleOpenedBy),
                notification: { type: "ProjectReturn", projectId: req.id, returnerStudentId: requester.id },
            });
        }

        res.json({
            status: 200, success: true, passPercent: project.passPercent, attempt: attemptOut(attempt.created),
            acknowledged: attempt.acknowledged, awaitingReview: attempt.awaitingReview,
        });
    } catch (error) {
        next(error);
    }
});

router.get("/:id/quiz/attempts", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const requester = getRequester(req);
        const studentId = Number(req.query.studentId ?? (requester?.type === "STUDENT" ? requester.id : NaN));
        if (!Number.isInteger(studentId)) throw new HttpError(400, "Opiskelija puuttuu.");
        assertCanActForStudent(requester, studentId);
        await findProject(req.id);
        const attempts = await prisma.quizAttempt.findMany({ where: { projectId: req.id, studentId }, orderBy: { createdAt: "desc" } });
        res.json({ status: 200, success: true, attempts: attempts.map(attemptOut) });
    } catch (error) {
        next(error);
    }
});

router.get("/:id/test-access", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const requester = getRequester(req);
        const studentId = Number(req.query.studentId ?? (requester?.type === "STUDENT" ? requester.id : NaN));
        if (!Number.isInteger(studentId)) throw new HttpError(400, "Opiskelija puuttuu.");
        assertCanActForStudent(requester, studentId);
        await findProject(req.id);
        res.json({ status: 200, success: true, ...(await testAccess(studentId, req.id)) });
    } catch (error) {
        next(error);
    }
});

/** Opening a test is for teachers (and admins); the role rule is in teacher-roles.ts. */
function teacherOnly(req: RequestWithId) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja voi avata testin tai näytön.");
    return requester?.id ?? null;
}

router.get("/:id/unlocks", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        teacherOnly(req);
        const unlocks = await prisma.testUnlock.findMany({
            where: { projectId: req.id },
            orderBy: { createdAt: "asc" },
            include: { student: { select: { users: { select: { firstName: true, lastName: true } } } }, group: { select: { groupName: true } } },
        });
        res.json({
            status: 200, success: true,
            unlocks: unlocks.map(u => ({
                id: u.id, studentId: u.studentId, groupId: u.groupId, createdAt: u.createdAt,
                studentName: u.student ? `${u.student.users.firstName} ${u.student.users.lastName}` : null,
                groupName: u.group?.groupName ?? null,
            })),
        });
    } catch (error) {
        next(error);
    }
});

router.post("/:id/unlocks", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const unlockedById = teacherOnly(req);
        const project = await findProject(req.id);
        if (project.type !== "TEST" && project.type !== "DEMO") throw new HttpError(400, "Vain testin tai näytön voi avata.");
        const studentId = req.body?.studentId != null ? Number(req.body.studentId) : null;
        const groupId = req.body?.groupId != null ? Number(req.body.groupId) : null;
        if ((studentId === null) === (groupId === null)) throw new HttpError(400, "Valitse opiskelija tai ryhmä.");
        if (studentId !== null && !(await prisma.student.findUnique({ where: { userId: studentId }, select: { userId: true } }))) {
            throw new HttpError(404, "Opiskelijaa ei löytynyt.");
        }
        if (groupId !== null && !(await prisma.studentGroup.findUnique({ where: { id: groupId }, select: { id: true } }))) {
            throw new HttpError(404, "Ryhmää ei löytynyt.");
        }
        const existing = await prisma.testUnlock.findFirst({ where: { projectId: req.id, studentId, groupId }, select: { id: true } });
        const unlock = existing ?? await prisma.testUnlock.create({ data: { projectId: req.id, studentId, groupId, unlockedById } });
        res.json({ status: 200, success: true, id: unlock.id });
    } catch (error) {
        next(error);
    }
});

router.delete("/:id/unlocks/:unlockId", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        teacherOnly(req);
        const unlockId = Number((req.params as Record<string, string>).unlockId);
        const removed = await prisma.testUnlock.deleteMany({ where: { id: unlockId, projectId: req.id } });
        if (removed.count === 0) throw new HttpError(404, "Avausta ei löytynyt.");
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export { router as QuizRouter };
