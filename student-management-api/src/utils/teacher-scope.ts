// Which students' projects belong to a teacher (issue #60): the students of the teacher's
// groups, the projects the teacher teaches, and the projects with a tag the teacher follows.
// Used for the teachers notified of a return and for the teacher's list of returns.

import prisma from "prisma-orm";

/** Teachers of a student's project. */
export async function teachersOfStudentProject(studentId: number, projectId: number) {
    const teachers = await prisma.teacher.findMany({
        where: {
            OR: [
                { studentGroups: { some: { students: { some: { userId: studentId } } } } },
                { teachingQualificationProject: { some: { id: projectId } } },
                { projectTagFilter: { some: { qualificationProjectsTagsRelations: { some: { qualificationProjectId: projectId } } } } },
            ],
        },
        select: { userId: true },
    });
    return teachers.map(teacher => teacher.userId);
}

/** The condition for the students' projects of a teacher, for assignedProjectsForStudent. */
export async function teacherProjectsWhere(teacherId: number) {
    const teacher = await prisma.teacher.findUnique({
        where: { userId: teacherId },
        select: {
            studentGroups: { select: { students: { select: { userId: true } } } },
            teachingQualificationProject: { select: { id: true } },
            projectTagFilter: { select: { qualificationProjectsTagsRelations: { select: { qualificationProjectId: true } } } },
        },
    });
    if (!teacher) return null;
    const studentIds = teacher.studentGroups.flatMap(group => group.students.map(student => student.userId));
    const projectIds = [
        ...teacher.teachingQualificationProject.map(project => project.id),
        ...teacher.projectTagFilter.flatMap(tag => tag.qualificationProjectsTagsRelations.map(relation => relation.qualificationProjectId)),
    ];
    return { OR: [{ studentId: { in: [...new Set(studentIds)] } }, { projectId: { in: [...new Set(projectIds)] } }] };
}
