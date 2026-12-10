import { type Resolver } from "../resolver.js"
import { forStudent } from "./for-student.js"

const studyingQualification: Resolver<{ id: number }, null> = async (parent, _, context) => {
    const qualification = await context.dataSources.studentManagementAPI.getStudentStudyingQualification(parent.id);
    // A new student has not chosen a qualification yet: the API answers with an empty body,
    // which must be null here (else the whole list of students fails).
    return qualification?.id != null ? qualification : null;
}

const studyingQualificationTitle: Resolver<{ id: number }, null> = async (parent, _, context) => {
    const title = await context.dataSources.studentManagementAPI.getStudentStudyingQualificationTitle(parent.id);
    // No title chosen yet: the API answers with an empty body, which must be null here.
    return title?.id != null ? title : null;
}

const assignedQualificationUnits: Resolver<{ id: number }, null> = async (parent, _, context) => {
    // The units carry the student down to their projects, for the test locks a teacher sees.
    return forStudent(await context.dataSources.studentManagementAPI.getStudentAssignedQualificationUnits(parent.id), parent.id);
}

const assignedProjects: Resolver<{ id: number }, null> = async (parent, args, context) => {
    return await context.dataSources.studentManagementAPI.getStudentAssignedProjects(parent.id)
};

const assignedStudentProjects: Resolver<null, { studentId: number }> = async (parent, args, context) => {
    return await context.dataSources.studentManagementAPI.getStudentAssignedProjectsForTeacher(args.studentId)
};

const assignedProjectSingle: Resolver<{ id: number }, { projectId: number }> = async (parent, args, context) => {
    console.log("log ", parent, args)
    if (!args || args.projectId === undefined || args.projectId === null) {
        throw new Error("projectId is required");
    }
    return await context.dataSources.studentManagementAPI.getStudentSingleAssignedProject(parent.id, args.projectId);
};

const completedQualificationUnitIds: Resolver<{ id: number }, null> = async (parent, _, context) =>
    context.dataSources.studentManagementAPI.getCompetenceCompletedUnitIds(parent.id);

export const Student = {
    completedQualificationUnitIds,
    studyingQualification,
    studyingQualificationTitle,
    assignedQualificationUnits,
    assignedProjects,
    assignedProjectSingle,

}

export const StudentResolver = {
    Query: {
        assignedStudentProjects
    }
}
