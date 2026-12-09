import { type Resolver } from "../resolver.js"
import { forStudent, type ForStudent } from "./for-student.js"

const competenceRequirementGroups: Resolver<{ id: number }, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getQualificationUnitCompetenceRequirements(parent.id);
}

const parts: Resolver<{ id: number } & ForStudent, null> = async (parent, _, context) => {
    return forStudent(await context.dataSources.studentManagementAPI.getQualificationUnitParts(parent.id), parent.forStudentId);
}

export const QualificationUnit = {
    competenceRequirementGroups,
    parts
}
