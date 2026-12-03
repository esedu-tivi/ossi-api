import axios from "axios"
import { type Resolver } from "../resolver.js"

const includedInQualificationUnitParts: Resolver<{ id: number }, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getProjectIncludedInQualificationUnitParts(parent.id);
}

type ProjectParent = { id: number, competenceRequirements?: unknown[] };

// The lists and the project itself come with their osaamiset; others are read from the project.
const competenceRequirements: Resolver<ProjectParent, null> = async (parent, _, context) => {
    if (Array.isArray(parent.competenceRequirements)) return parent.competenceRequirements;
    return (await context.dataSources.studentManagementAPI.getProject(parent.id))?.project?.competenceRequirements ?? [];
}

const competenceCount: Resolver<ProjectParent, null> = async (parent, args, context) => {
    return ((await competenceRequirements(parent, args, context)) as unknown[]).length;
}

export const QualificationProject = {
    includedInQualificationUnitParts,
    competenceRequirements,
    competenceCount,
}
