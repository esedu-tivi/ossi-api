import { type Resolver } from "../resolver.js";

// The notification server stores the student who returned the project as returnerStudentId.
type Parent = { projectId: number, returnerStudentId: string };

const project: Resolver<Parent, null> = async (parent, _, context) => {
    const projectResponse = await context.dataSources.studentManagementAPI.getProject(parent.projectId);

    return projectResponse.project;
}

const projectSubmitterStudentId: Resolver<Parent, null> = async (parent) => parent.returnerStudentId;

const student: Resolver<Parent, null> = async (parent, _, context) => {
    if (!parent.returnerStudentId) return null;
    const response = await context.dataSources.studentManagementAPI.getStudent(parent.returnerStudentId);
    const found = response?.student;
    if (!found) return null;
    return { id: found.id, firstName: found.firstName, lastName: found.lastName, groupName: found.groupId ?? null };
}

export const ProjectReturnNotification = {
    project,
    projectSubmitterStudentId,
    student,
}
