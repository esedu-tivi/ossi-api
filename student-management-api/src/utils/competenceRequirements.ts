// Osaamiset (ammattitaitovaatimukset) linked to a project, in API shape.

/** Prisma include for QualificationProject.competenceRequirements. */
export const projectCompetenceRequirementsInclude = {
    include: { qualificationCompetenceRequirement: true },
    orderBy: { qualificationCompetenceRequirementId: "asc" as const },
};

export const toCompetenceRequirements = (
    links: { qualificationCompetenceRequirement: { id: number; description: string | null } }[],
) => links.map(({ qualificationCompetenceRequirement: { id, description } }) => ({ id, description }));
