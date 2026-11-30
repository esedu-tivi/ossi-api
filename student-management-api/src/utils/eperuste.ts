import { fetchPeruste } from "../eperusteet/client.js";
import { parsePeruste } from "../eperusteet/parser.js";

/**
 * Fetches one peruste and returns it in the shape of the database tables.
 * Kept for the test helpers; the service itself uses eperusteet/sync.ts.
 */
async function getExternalQualificationData(qualificationId: number) {
    const parsed = parsePeruste(await fetchPeruste(qualificationId));

    return {
        parsed,
        units: parsed.units.map(({ id, name, scope }) => ({ id, name, scope, qualificationId })),
        competenceRequirementGroups: parsed.competenceRequirementGroups,
        competenceRequirements: parsed.competenceRequirements,
        competenceRequirementPlacements: parsed.competenceRequirementPlacements,
        qualificationTitles: parsed.titles,
        mandatoryQualificationTitleUnits: parsed.titleMandatoryUnits,
    };
}

export { getExternalQualificationData };
