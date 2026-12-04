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
const projectField = (field: "type" | "passPercent" | "groupMin" | "groupMax", fallback: string | number): Resolver<ProjectParent & Record<string, unknown>, null> =>
    async (parent, _, context) => {
        if (parent[field] !== undefined && parent[field] !== null) return parent[field];
        return (await context.dataSources.studentManagementAPI.getProject(parent.id))?.project?.[field] ?? fallback;
    };

// For a student, whether a test is open to them (#83); the service reads the student from the token.
const testAccess: Resolver<ProjectParent & Record<string, unknown>, null> = async (parent, args, context) => {
    if (context.user?.type !== "STUDENT") return null;
    const type = await projectField("type", "NORMAL")(parent, args, context);
    if (type !== "TEST") return null;
    const access = await context.dataSources.studentManagementAPI.getTestAccess(parent.id);
    return access?.success ? access : null;
};

export const QualificationProject = {
    testAccess,
    type: projectField("type", "NORMAL"),
    passPercent: projectField("passPercent", 80),
    groupMin: projectField("groupMin", 2),
    groupMax: projectField("groupMax", 4),
    includedInQualificationUnitParts,
    competenceRequirements,
    competenceCount,
}
