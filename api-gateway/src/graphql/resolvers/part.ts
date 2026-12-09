import { type Resolver } from "../resolver.js"
import { forStudent, type ForStudent } from "./for-student.js"

const projects: Resolver<{ id: number } & ForStudent, null> = async (parent, _, context) => {
    return forStudent(await context.dataSources.studentManagementAPI.getPartProjects(parent.id), parent.forStudentId);
}

const parentQualificationUnit: Resolver<{ id: number }, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getPartParentQualificationUnit(parent.id);
}

export const QualificationUnitPart = {
    projects,
    parentQualificationUnit,
}
