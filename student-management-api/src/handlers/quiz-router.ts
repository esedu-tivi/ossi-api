// Quick tests (issue #82): a project of type QUICK_TEST has multiple choice questions. The
// student answers, the answers are checked at once, and a pass accepts the project.
//
//   GET  /qualification/projects/:id/quiz              the questions (a teacher sees the right answers)
//   PUT  /qualification/projects/:id/quiz              { passPercent, questions } (admin, see teacher-roles.ts)
//   POST /qualification/projects/:id/quiz/attempts     { answers: [{ questionId, optionIds }] } a student answers
//   GET  /qualification/projects/:id/quiz/attempts?studentId=   the student's attempts

import express, { type Response } from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { assertCanActForStudent, getRequester, isStudent } from "../utils/requester.js";
import { checkQuiz, validateQuestions, type QuizAnswer } from "../utils/quiz.js";
import { acknowledgeProjectCompetences } from "../utils/project-competences.js";
import type { RequestWithId } from "../types.js";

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

router.get("/:id/quiz", parseId, async (req: RequestWithId, res: Response, next) => {
    try {
        const project = await findProject(req.id);
        const student = isStudent(getRequester(req));
        const questions = await questionsOf(req.id);
        res.json({
            status: 200,
            success: true,
            passPercent: project.passPercent,
            questions: questions.map(q => ({
                id: q.id,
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
        await findProject(req.id);
        const passPercent = req.body?.passPercent === undefined ? 80 : Number(req.body.passPercent);
        if (!Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) {
            throw new HttpError(400, "Hyväksymisrajan pitää olla 1–100 %.");
        }
        const validated = validateQuestions(req.body?.questions);
        if ("error" in validated) throw new HttpError(400, validated.error);

        // The questions are replaced; earlier attempts keep their own copy of the texts.
        await prisma.$transaction(async tx => {
            await tx.quizQuestion.deleteMany({ where: { projectId: req.id } });
            for (const [orderIndex, question] of validated.questions.entries()) {
                await tx.quizQuestion.create({
                    data: {
                        projectId: req.id, orderIndex, text: question.text,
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
        if (!requester || requester.type !== "STUDENT") throw new HttpError(403, "Vain opiskelija voi vastata pikatestiin.");
        const project = await findProject(req.id);
        if (project.type !== "QUICK_TEST") throw new HttpError(400, "Projekti ei ole pikatesti.");

        const where = { studentId_projectId: { studentId: requester.id, projectId: req.id } };
        const assigned = await prisma.assignedProjectsForStudent.findUnique({ where, select: { projectStatus: true } });
        if (!assigned) throw new HttpError(400, "Aloita pikatesti ennen vastaamista.");
        if (assigned.projectStatus === "ACCEPTED") throw new HttpError(400, "Pikatesti on jo hyväksytty.");

        const questions = await questionsOf(req.id);
        if (questions.length === 0) throw new HttpError(400, "Pikatestissä ei ole vielä kysymyksiä.");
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
            // A pass accepts the project without a teacher's review, and acknowledges its osaamiset (#62).
            let acknowledged = 0;
            if (result.passed) {
                await tx.assignedProjectsForStudent.update({
                    where,
                    data: { projectStatus: "ACCEPTED", returnedAt: new Date(), reviewedAt: new Date(), reviewedById: null },
                });
                acknowledged = (await acknowledgeProjectCompetences(tx, { studentId: requester.id, projectId: req.id, acknowledgedById: null })).acknowledged;
            }
            return { created, acknowledged };
        });

        res.json({ status: 200, success: true, passPercent: project.passPercent, attempt: attemptOut(attempt.created), acknowledged: attempt.acknowledged });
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

export { router as QuizRouter };
