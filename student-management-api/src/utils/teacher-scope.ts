// Which students' projects belong to a teacher (issue #60): the students of the teacher's
// groups, the projects the teacher teaches, the projects with a tag the teacher follows, and
// the projects of the units and themes the teacher follows.
// Used for the teachers notified of a return and for the teacher's list of returns.

import prisma from "prisma-orm";

/** A project in a theme that is followed, or whose unit is followed. */
const inFollowedTheme = (projectId: number) => [
    { followedParts: { some: { projects: { some: { qualificationProjectId: projectId } } } } },
    { teachingQualificationUnit: { some: { qualificationUnitParts: { some: { projects: { some: { qualificationProjectId: projectId } } } } } } },
];

/**
 * Teachers of a student's project. A mallioppilas's return reaches only the staff member who
 * opened its view (`sampleOpenedBy`), not the real teachers.
 */
export async function teachersOfStudentProject(studentId: number, projectId: number, sampleOpenedBy?: number) {
    const sample = await prisma.user.findUnique({ where: { id: studentId }, select: { isSample: true } });
    if (sample?.isSample) return sampleOpenedBy ? [sampleOpenedBy] : [];
    const teachers = await prisma.teacher.findMany({
        where: {
            OR: [
                { studentGroups: { some: { students: { some: { userId: studentId } } } } },
                { teachingQualificationProject: { some: { id: projectId } } },
                { projectTagFilter: { some: { qualificationProjectsTagsRelations: { some: { qualificationProjectId: projectId } } } } },
                ...inFollowedTheme(projectId),
            ],
        },
        select: { userId: true },
    });
    return teachers.map(teacher => teacher.userId);
}

const partProjectsSelect = { projects: { select: { qualificationProjectId: true } } } as const;

/** The condition for the students' projects of a teacher, for assignedProjectsForStudent. */
export async function teacherProjectsWhere(teacherId: number) {
    const teacher = await prisma.teacher.findUnique({
        where: { userId: teacherId },
        select: {
            studentGroups: { select: { students: { select: { userId: true } } } },
            teachingQualificationProject: { select: { id: true } },
            projectTagFilter: { select: { qualificationProjectsTagsRelations: { select: { qualificationProjectId: true } } } },
            followedParts: { select: partProjectsSelect },
            teachingQualificationUnit: { select: { qualificationUnitParts: { select: partProjectsSelect } } },
        },
    });
    if (!teacher) return null;
    const studentIds = teacher.studentGroups.flatMap(group => group.students.map(student => student.userId));
    const parts = [...teacher.followedParts, ...teacher.teachingQualificationUnit.flatMap(unit => unit.qualificationUnitParts)];
    const projectIds = [
        ...teacher.teachingQualificationProject.map(project => project.id),
        ...teacher.projectTagFilter.flatMap(tag => tag.qualificationProjectsTagsRelations.map(relation => relation.qualificationProjectId)),
        ...parts.flatMap(part => part.projects.map(relation => relation.qualificationProjectId)),
    ];
    return { OR: [{ studentId: { in: [...new Set(studentIds)] } }, { projectId: { in: [...new Set(projectIds)] } }] };
}

/** The teachers following a theme or its unit, for the changes of the theme. */
export async function followersOfParts(partIds: number[], unitIds: number[] = []) {
    const teachers = await prisma.teacher.findMany({
        where: {
            OR: [
                { followedParts: { some: { id: { in: partIds } } } },
                { teachingQualificationUnit: { some: { OR: [{ id: { in: unitIds } }, { qualificationUnitParts: { some: { id: { in: partIds } } } }] } } },
            ],
        },
        select: { userId: true },
    });
    return teachers.map(teacher => teacher.userId);
}
