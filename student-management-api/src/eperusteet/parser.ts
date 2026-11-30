// Turns an ePerusteet peruste document into OSSI's qualification data.
//
// Structure of a vocational peruste (relevant parts):
//   tutkinnonOsat[]                      units (tyyppi "normaali" = ammatillinen, others = yhteiset/YTO)
//   tutkintonimikkeet[]                  titles, identified by tutkintonimikeArvo
//   suoritustavat[].tutkinnonOsaViitteet references: viite id -> unit id, with the peruste-specific laajuus
//   suoritustavat[].rakenne              tree of groups; leaves point to a viite. A group with
//                                        rooli "tutkintonimike" / "osaamisala" limits its units to
//                                        students of that title / competence area.
//
// Units are matched by ids and codes only, never by names.

import type { LocalizedText } from "./client.js";

export interface ParsedQualification {
    id: number;
    name: string;
    diaarinumero: string | null;
    educationCode: string | null;
    validFrom: Date | null;
    validUntil: Date | null;
    transitionEndsAt: Date | null;
}

export interface ParsedUnit {
    id: number;
    name: string;
    /** Laajuus in this peruste (osaamispisteet). */
    scope: number | null;
    /** Mandatory for every student of the qualification. */
    isMandatory: boolean;
}

/** Osaamisryhmä (kohdealue) of a unit. ePerusteet reuses the id between units. */
export interface ParsedCompetenceRequirementGroup {
    ePerusteetId: number;
    qualificationUnitId: number;
    title: string;
    orderIndex: number;
}

/** Osaaminen (ammattitaitovaatimus), identified by its koodi id. */
export interface ParsedCompetenceRequirement {
    id: number;
    description: string;
}

/** An osaaminen in an osaamisryhmä of a unit. */
export interface ParsedCompetenceRequirementPlacement {
    qualificationUnitId: number;
    groupEPerusteetId: number;
    requirementId: number;
    orderIndex: number;
}

export interface ParsedTitle {
    id: number;
    name: string;
}

export interface ParsedTitleMandatoryUnit {
    titleId: number;
    unitId: number;
}

export interface ParsedPeruste {
    qualification: ParsedQualification;
    units: ParsedUnit[];
    competenceRequirementGroups: ParsedCompetenceRequirementGroup[];
    competenceRequirements: ParsedCompetenceRequirement[];
    competenceRequirementPlacements: ParsedCompetenceRequirementPlacement[];
    titles: ParsedTitle[];
    titleMandatoryUnits: ParsedTitleMandatoryUnit[];
    warnings: string[];
}

// Column sizes in prisma/schema.prisma.
const MAX_QUALIFICATION_NAME = 128;
const MAX_UNIT_NAME = 128;
const MAX_TITLE_NAME = 256;
const MAX_GROUP_TITLE = 128;
const MAX_REQUIREMENT = 1024;

const text = (value: LocalizedText | null | undefined): string =>
    (value?.fi ?? value?.sv ?? value?.en ?? "").trim();

const truncate = (value: string, max: number) => (value.length > max ? value.slice(0, max - 1) + "…" : value);

const toDate = (millis: number | null | undefined) => (typeof millis === "number" ? new Date(millis) : null);

function pickSuoritustapa(peruste: any) {
    const suoritustavat: any[] = peruste.suoritustavat ?? [];
    return suoritustavat.find(s => s.suoritustapakoodi === "reformi") ?? suoritustavat[0];
}

interface RakenneLeaf {
    viiteId: string;
    pakollinen: boolean;
    /** tutkintonimikeArvo of the closest title group, if any. */
    titleCode: string | null;
    /** True when the unit sits under a title or competence area group. */
    restricted: boolean;
}

function collectLeaves(node: any, titleCode: string | null, restricted: boolean, out: RakenneLeaf[]) {
    if (!node) return;

    if (node._tutkinnonOsaViite != null) {
        out.push({ viiteId: String(node._tutkinnonOsaViite), pakollinen: node.pakollinen === true, titleCode, restricted });
        return;
    }

    let nextTitleCode = titleCode;
    let nextRestricted = restricted;
    if (node.rooli === "tutkintonimike") {
        nextTitleCode = node.tutkintonimike?.arvo ?? titleCode;
        nextRestricted = true;
    } else if (node.rooli === "osaamisala") {
        nextRestricted = true;
    }

    for (const child of node.osat ?? []) {
        collectLeaves(child, nextTitleCode, nextRestricted, out);
    }
}

export function parsePeruste(peruste: any): ParsedPeruste {
    const warnings: string[] = [];
    const perusteId = Number(peruste.id);
    const educationCodes: string[] = (peruste.koulutukset ?? []).map((k: any) => k.koulutuskoodiArvo).filter(Boolean);

    const qualification: ParsedQualification = {
        id: perusteId,
        name: truncate(text(peruste.nimi), MAX_QUALIFICATION_NAME),
        diaarinumero: peruste.diaarinumero ?? null,
        educationCode: educationCodes[0] ?? null,
        validFrom: toDate(peruste.voimassaoloAlkaa),
        validUntil: toDate(peruste.voimassaoloLoppuu),
        transitionEndsAt: toDate(peruste.siirtymaPaattyy),
    };
    if (educationCodes.length > 1) {
        warnings.push(`Peruste ${perusteId} has several koulutuskoodit (${educationCodes.join(", ")}); using ${educationCodes[0]}.`);
    }

    const vocationalUnits: any[] = (peruste.tutkinnonOsat ?? []).filter((unit: any) => unit.tyyppi === "normaali");
    const unitById = new Map<string, any>(vocationalUnits.map(unit => [String(unit.id), unit]));

    const suoritustapa = pickSuoritustapa(peruste);
    const viiteToUnit = new Map<string, { unitId: string; scope: number | null }>();
    for (const viite of suoritustapa?.tutkinnonOsaViitteet ?? []) {
        viiteToUnit.set(String(viite.id), { unitId: String(viite._tutkinnonOsa), scope: viite.laajuus ?? null });
    }

    const leaves: RakenneLeaf[] = [];
    collectLeaves(suoritustapa?.rakenne, null, false, leaves);

    const mandatoryUnitIds = new Set<string>();
    const titleCodeMandatory = new Map<string, Set<string>>();
    for (const leaf of leaves) {
        const ref = viiteToUnit.get(leaf.viiteId);
        if (!ref || !unitById.has(ref.unitId) || !leaf.pakollinen) continue;

        if (!leaf.restricted) {
            mandatoryUnitIds.add(ref.unitId);
        } else if (leaf.titleCode) {
            if (!titleCodeMandatory.has(leaf.titleCode)) titleCodeMandatory.set(leaf.titleCode, new Set());
            titleCodeMandatory.get(leaf.titleCode)!.add(ref.unitId);
        }
    }

    const scopeByUnit = new Map<string, number | null>();
    for (const { unitId, scope } of viiteToUnit.values()) scopeByUnit.set(unitId, scope);

    const units: ParsedUnit[] = vocationalUnits.map(unit => ({
        id: Number(unit.id),
        name: truncate(text(unit.nimi), MAX_UNIT_NAME),
        scope: scopeByUnit.get(String(unit.id)) ?? unit.laajuus ?? null,
        isMandatory: mandatoryUnitIds.has(String(unit.id)),
    }));

    const competenceRequirementGroups: ParsedCompetenceRequirementGroup[] = [];
    const competenceRequirements: ParsedCompetenceRequirement[] = [];
    const competenceRequirementPlacements: ParsedCompetenceRequirementPlacement[] = [];
    let unitsWithoutStructuredRequirements = 0;
    let requirementsWithoutCode = 0;

    for (const unit of vocationalUnits) {
        const areas: any[] | undefined = unit.ammattitaitovaatimukset2019?.kohdealueet;
        if (!areas) {
            // Older perusteet describe requirements as free text only; nothing to import.
            unitsWithoutStructuredRequirements++;
            continue;
        }

        const qualificationUnitId = Number(unit.id);
        const groupIds = new Set<number>();
        for (const area of areas) {
            const groupId = Number(area.kuvaus?._id);
            if (!Number.isFinite(groupId) || groupIds.has(groupId)) continue;
            groupIds.add(groupId);

            competenceRequirementGroups.push({
                ePerusteetId: groupId,
                qualificationUnitId,
                title: truncate(text(area.kuvaus), MAX_GROUP_TITLE),
                orderIndex: competenceRequirementGroups.filter(g => g.qualificationUnitId === qualificationUnitId).length,
            });

            const requirementIds = new Set<number>();
            for (const requirement of area.vaatimukset ?? []) {
                const requirementId = Number(requirement.koodi?.id);
                if (!Number.isFinite(requirementId)) {
                    requirementsWithoutCode++;
                    continue;
                }
                if (requirementIds.has(requirementId)) continue;
                requirementIds.add(requirementId);

                competenceRequirements.push({
                    id: requirementId,
                    description: truncate(text(requirement.vaatimus), MAX_REQUIREMENT),
                });
                competenceRequirementPlacements.push({
                    qualificationUnitId,
                    groupEPerusteetId: groupId,
                    requirementId,
                    orderIndex: requirementIds.size - 1,
                });
            }
        }
    }

    if (unitsWithoutStructuredRequirements > 0) {
        warnings.push(`${unitsWithoutStructuredRequirements} unit(s) have no structured ammattitaitovaatimukset; requirements skipped.`);
    }
    if (requirementsWithoutCode > 0) {
        warnings.push(`${requirementsWithoutCode} ammattitaitovaatimus/vaatimukset have no koodi id; skipped.`);
    }

    const titles: ParsedTitle[] = [];
    const titleMandatoryUnits: ParsedTitleMandatoryUnit[] = [];
    for (const title of peruste.tutkintonimikkeet ?? []) {
        const titleId = Number(title.id);
        titles.push({ id: titleId, name: truncate(text(title.nimi), MAX_TITLE_NAME) });

        for (const unitId of titleCodeMandatory.get(String(title.tutkintonimikeArvo)) ?? []) {
            titleMandatoryUnits.push({ titleId, unitId: Number(unitId) });
        }
    }

    return {
        qualification,
        units,
        competenceRequirementGroups,
        competenceRequirements: dedupeById(competenceRequirements),
        competenceRequirementPlacements,
        titles,
        titleMandatoryUnits,
        warnings,
    };
}

function dedupeById<T extends { id: number }>(items: T[]): T[] {
    return [...new Map(items.map(item => [item.id, item])).values()];
}
