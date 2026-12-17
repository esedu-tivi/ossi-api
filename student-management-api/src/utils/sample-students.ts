// Mallioppilaat: one sample student per tutkintonimike, for staff to show what a student sees.
// Nobody can log in as one: the email is on the reserved .invalid domain and the Entra object id
// is random, so no Microsoft login matches it. Staff open its view through the gateway, which
// signs a student token for it (handlers/sample-students-router.ts). The sample students are
// made when the list is first asked for, on the peruste in force, like a new student who
// completes the whole qualification and has chosen the tutkintonimike.
//
// They show as the group "Mallioppilaat" in the teachers' lists, so the teacher's side can be
// shown too. They are left out of the advisor alerts, and a return reaches only the staff
// member who opened the view (utils/teacher-scope.ts).

import { randomUUID } from "node:crypto";
import prisma, { type Prisma } from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { findCurrentQualification } from "../eperusteet/sync.js";
import { DEFAULT_STUDENT_EDUCATION_CODE } from "../eperusteet/config.js";

export const SAMPLE_GROUP = "Mallioppilaat";
export const SAMPLE_EMAIL_DOMAIN = "@mallioppilas.invalid";

export const SAMPLE_STUDENTS = [
    { key: "ohjelmistokehittaja", firstName: "Malli", lastName: "Ohjelmistokehittäjä", title: "Ohjelmistokehittäjä" },
    { key: "tietoverkkoasentaja", firstName: "Malli", lastName: "Tietoverkkoasentaja", title: "Tietoverkkoasentaja" },
    { key: "it-tukihenkilo", firstName: "Malli", lastName: "IT-tukihenkilö", title: "IT-tukihenkilö" },
] as const;

type SampleStudent = (typeof SAMPLE_STUDENTS)[number];
type Tx = Prisma.TransactionClient;

const sampleEmail = (sample: SampleStudent) => `malli.${sample.key}${SAMPLE_EMAIL_DOMAIN}`;

/** The peruste in force and the tutkintonimike's id in it. */
async function qualificationFor(sample: SampleStudent) {
    const qualification = await findCurrentQualification(DEFAULT_STUDENT_EDUCATION_CODE);
    if (!qualification) throw new HttpError(503, "Voimassa olevaa tutkintoa ei löytynyt. Onko ePerusteet-haku ajettu?");
    const title = await prisma.qualificationTitle.findFirst({ where: { qualificationId: qualification.id, name: sample.title } });
    if (!title) throw new HttpError(503, `Tutkintonimikettä ${sample.title} ei löytynyt tutkinnosta.`);
    return { qualificationId: qualification.id, titleId: title.id };
}

/** The initial state: the whole qualification, the tutkintonimike and their mandatory units. */
async function setUp(tx: Tx, userId: number, groupId: number, qualificationId: number, titleId: number) {
    await tx.student.update({
        where: { userId },
        data: {
            studentGroupId: groupId, qualificationId, qualificationTitleId: titleId, qualificationCompletion: "FULL_COMPLETION",
            advisorId: null, advisorAssignedAt: null, inactivityAlertDays: 14, worktimeReminderDays: 2,
        },
    });
    const [ofQualification, ofTitle] = await Promise.all([
        tx.qualificationUnitInQualification.findMany({ where: { qualificationId, isMandatory: true }, select: { qualificationUnitId: true } }),
        tx.mandatoryQualificationUnitsForTitle.findMany({ where: { titleId }, select: { unitId: true } }),
    ]);
    const unitIds = [...new Set([...ofQualification.map(u => u.qualificationUnitId), ...ofTitle.map(u => u.unitId)])];
    await tx.assignedQualificationUnitsForStudent.createMany({
        data: unitIds.map(qualificationUnitId => ({ studentId: userId, qualificationUnitId })),
        skipDuplicates: true,
    });
}

async function sampleGroup(tx: Tx) {
    return tx.studentGroup.upsert({ where: { groupName: SAMPLE_GROUP }, create: { groupName: SAMPLE_GROUP }, update: {} });
}

/** Makes the sample students that do not exist yet. */
export async function ensureSampleStudents() {
    const existing = new Set((await prisma.user.findMany({
        where: { email: { in: SAMPLE_STUDENTS.map(sampleEmail) } }, select: { email: true },
    })).map(user => user.email));
    for (const sample of SAMPLE_STUDENTS) {
        if (existing.has(sampleEmail(sample))) continue;
        const { qualificationId, titleId } = await qualificationFor(sample);
        await prisma.$transaction(async tx => {
            // Another request may have made it meanwhile.
            if (await tx.user.findUnique({ where: { email: sampleEmail(sample) } })) return;
            const user = await tx.user.create({
                data: {
                    oid: randomUUID(), email: sampleEmail(sample), firstName: sample.firstName, lastName: sample.lastName,
                    phoneNumber: "", scope: "STUDENT", isSetUp: true, isSample: true, archived: false,
                },
            });
            await tx.student.create({ data: { userId: user.id } });
            await setUp(tx, user.id, (await sampleGroup(tx)).id, qualificationId, titleId);
        });
    }
}

/** The sample students with what they have done, for the staff's page. */
export async function listSampleStudents() {
    await ensureSampleStudents();
    const users = await prisma.user.findMany({
        where: { isSample: true },
        select: {
            id: true, firstName: true, lastName: true,
            students: {
                select: {
                    group: { select: { groupName: true } },
                    assignedProjectsForStudent: { select: { projectStatus: true } },
                    assignedQualificationUnitsForStudents: { select: { qualificationUnitId: true } },
                },
            },
        },
        orderBy: { id: "asc" },
    });
    const titles = new Map((await prisma.student.findMany({
        where: { userId: { in: users.map(u => u.id) } },
        select: { userId: true, qualificationTitleId: true },
    })).map(s => [s.userId, s.qualificationTitleId]));
    const titleNames = new Map((await prisma.qualificationTitle.findMany({
        where: { id: { in: [...titles.values()].filter((id): id is number => id !== null) } }, select: { id: true, name: true },
    })).map(t => [t.id, t.name]));
    return users.map(user => {
        const projects = user.students?.assignedProjectsForStudent ?? [];
        const titleId = titles.get(user.id) ?? null;
        return {
            id: user.id,
            firstName: user.firstName,
            lastName: user.lastName,
            titleName: titleId === null ? null : titleNames.get(titleId) ?? null,
            groupName: user.students?.group?.groupName ?? null,
            unitCount: user.students?.assignedQualificationUnitsForStudents.length ?? 0,
            projectCount: projects.length,
            returnedCount: projects.filter(p => p.projectStatus === "RETURNED").length,
            acceptedCount: projects.filter(p => p.projectStatus === "ACCEPTED").length,
        };
    });
}

/** The sample student, or 404. */
export async function findSampleStudent(id: number) {
    const user = await prisma.user.findFirst({
        where: { id, isSample: true, students: { isNot: null } },
        select: { id: true, oid: true, email: true, firstName: true, lastName: true },
    });
    if (!user) throw new HttpError(404, "Mallioppilasta ei löytynyt.");
    return user;
}

/** Everything the sample student has done is removed and it starts again from the initial state. */
export async function resetSampleStudent(id: number) {
    const user = await findSampleStudent(id);
    const sample = SAMPLE_STUDENTS.find(s => sampleEmail(s) === user.email);
    if (!sample) throw new HttpError(404, "Mallioppilasta ei löytynyt.");
    const { qualificationId, titleId } = await qualificationFor(sample);
    await prisma.$transaction(async tx => {
        const studentId = id;
        const teams = (await tx.projectTeamMember.findMany({ where: { studentId }, select: { teamId: true } })).map(m => m.teamId);
        await tx.projectTeamMember.deleteMany({ where: { studentId } });
        // A team left without members goes too.
        await tx.projectTeam.deleteMany({ where: { id: { in: teams }, members: { none: {} } } });
        await tx.worktimeEntries.deleteMany({ where: { studentId } });
        await tx.studentCompetence.deleteMany({ where: { studentId } });
        await tx.internship.deleteMany({ where: { studentUserId: studentId } });
        await tx.assignedProjectsForStudent.deleteMany({ where: { OR: [{ studentId }, { studentUserId: studentId }] } });
        await tx.assignedQualificationUnitsForStudent.deleteMany({ where: { studentId } });
        await tx.studentQualificationUnitCompletion.deleteMany({ where: { studentId } });
        await tx.quizAttempt.deleteMany({ where: { studentId } });
        await tx.testUnlock.deleteMany({ where: { studentId } });
        await tx.hoksDiscussion.deleteMany({ where: { studentId } });
        await tx.studySchedule.deleteMany({ where: { studentId } });
        await tx.advisorAlert.deleteMany({ where: { studentId } });
        await tx.supervisedStudentsByJobSupervisor.deleteMany({ where: { studentId } });
        await tx.userProfile.deleteMany({ where: { userId: studentId } });
        await tx.user.update({ where: { id }, data: { firstName: sample.firstName, lastName: sample.lastName, isSetUp: true, lastLoginAt: null } });
        await setUp(tx, studentId, (await sampleGroup(tx)).id, qualificationId, titleId);
    });
}

/** The ids of the sample students. */
export async function sampleStudentIds() {
    return new Set((await prisma.user.findMany({ where: { isSample: true }, select: { id: true } })).map(user => user.id));
}

/**
 * Teams a student may see and join: a mallioppilas only the mallioppilaat's teams, a real
 * student only real students' teams, so a demonstration never reaches a real student.
 */
export function sameKindOfTeam(samples: Set<number>, studentId: number) {
    const sample = samples.has(studentId);
    return (team: { members: { studentId: number }[] }) => team.members.every(m => samples.has(m.studentId) === sample);
}
