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

// Sources that leave out the type (issue #82) read it from the project.
const projectField = (field: "type" | "passPercent", fallback: string | number): Resolver<ProjectParent & Record<string, unknown>, null> =>
    async (parent, _, context) => {
        if (parent[field] !== undefined && parent[field] !== null) return parent[field];
        return (await context.dataSources.studentManagementAPI.getProject(parent.id))?.project?.[field] ?? fallback;
    };

export const QualificationProject = {
    type: projectField("type", "NORMAL"),
    passPercent: projectField("passPercent", 80),
    includedInQualificationUnitParts,
    competenceRequirements,
    competenceCount,
}
