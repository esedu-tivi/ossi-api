// Projects a student has done before OSSI 2, e.g. in the old OSSI: a teacher marks them done
// (accepted) without the student returning them, and may acknowledge their osaamiset with
// them. And the units whose osaamiset are all acknowledged, which are done on the board.

import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { acknowledgeProjectCompetences } from "./project-competences.js";

/** The note saved as the teacher's comment of a project marked done, when none is given. */
export const DEFAULT_DONE_NOTE = "Tehty vanhassa OSSIssa.";
export const MAX_PROJECTS = 500;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The note as the HTML of a teacher's comment. */
export const noteHtml = (note: string) => `<p>${escapeHtml(note)}</p>`;

export interface MarkDoneResult {
    /** The projects marked done now. */
    marked: number[];
    /** Those accepted before: left as they were. */
    alreadyDone: number[];
    /** The osaamiset acknowledged now. */
    acknowledged: number;
}

/**
 * Marks the student's projects done: a project not started is started and accepted, one at
 * work or returned is accepted. An accepted one is left as it is. The teacher is the reviewer,
 * and the note their comment (it does not replace a comment written before).
 */
export async function markProjectsDone(options: {
    studentId: number
    projectIds: unknown
    note?: unknown
    acknowledgeCompetences?: unknown
    teacherId: number | null
}): Promise<MarkDoneResult> {
    const { studentId, teacherId } = options;
    const projectIds = [...new Set((Array.isArray(options.projectIds) ? options.projectIds : []).map(Number))];
    if (projectIds.length === 0 || projectIds.some(id => !Number.isInteger(id) || id <= 0)) {
        throw new HttpError(400, "Valitse tehdyiksi kuitattavat projektit.");
    }
    if (projectIds.length > MAX_PROJECTS) throw new HttpError(400, `Kerralla voi kuitata enintään ${MAX_PROJECTS} projektia.`);
    const note = typeof options.note === "string" ? options.note.trim().slice(0, 500) : DEFAULT_DONE_NOTE;
    const acknowledge = options.acknowledgeCompetences !== false;

    const student = await prisma.student.findUnique({ where: { userId: studentId }, select: { userId: true } });
    if (!student) throw new HttpError(404, "Opiskelijaa ei löytynyt.");
    const found = await prisma.qualificationProject.count({ where: { id: { in: projectIds } } });
    if (found !== projectIds.length) throw new HttpError(400, "Kaikkia valittuja projekteja ei löytynyt.");

    return prisma.$transaction(async tx => {
        const existing = await tx.assignedProjectsForStudent.findMany({
            where: { studentId, projectId: { in: projectIds } },
            select: { projectId: true, projectStatus: true, teacherComment: true },
        });
        const byId = new Map(existing.map(e => [e.projectId, e]));
        const now = new Date();
        const result: MarkDoneResult = { marked: [], alreadyDone: [], acknowledged: 0 };

        for (const projectId of projectIds) {
            const current = byId.get(projectId);
            if (current?.projectStatus === "ACCEPTED") {
                result.alreadyDone.push(projectId);
                continue;
            }
            const review = { projectStatus: "ACCEPTED" as const, reviewedAt: now, reviewedById: teacherId };
            if (current) {
                const keepComment = current.teacherComment && current.teacherComment.replace(/<[^>]*>/g, "").trim();
                await tx.assignedProjectsForStudent.update({
                    where: { studentId_projectId: { studentId, projectId } },
                    data: { ...review, ...(note && !keepComment ? { teacherComment: noteHtml(note) } : {}) },
                });
            } else {
                await tx.assignedProjectsForStudent.create({
                    data: { studentId, projectId, ...review, teacherComment: note ? noteHtml(note) : null },
                });
            }
            result.marked.push(projectId);
            if (acknowledge) {
                result.acknowledged += (await acknowledgeProjectCompetences(tx, { studentId, projectId, acknowledgedById: teacherId })).acknowledged;
            }
        }
        return result;
    });
}

/**
 * The student's units that are done by their osaamiset: acknowledged as a whole unit, or
 * every osaaminen of the unit acknowledged (a unit without osaamiset is not done this way).
 */
export async function competenceCompletedUnitIds(studentId: number): Promise<number[]> {
    const [units, completions, acknowledged] = await Promise.all([
        prisma.assignedQualificationUnitsForStudent.findMany({
            where: { studentId },
            select: {
                qualificationUnitId: true,
                qualificationUnits: { select: { qualificationCompetenceRequirements: { select: { requirements: { select: { requirementId: true } } } } } },
            },
        }),
        prisma.studentQualificationUnitCompletion.findMany({ where: { studentId }, select: { qualificationUnitId: true } }),
        prisma.studentCompetence.findMany({ where: { studentId }, select: { competenceRequirementId: true } }),
    ]);
    const completed = new Set(completions.map(c => c.qualificationUnitId));
    const done = new Set(acknowledged.map(c => c.competenceRequirementId));
    return units
        .filter(unit => {
            if (completed.has(unit.qualificationUnitId)) return true;
            const ids = unit.qualificationUnits.qualificationCompetenceRequirements.flatMap(g => g.requirements.map(r => r.requirementId));
            return ids.length > 0 && ids.every(id => done.has(id));
        })
        .map(unit => unit.qualificationUnitId);
}
