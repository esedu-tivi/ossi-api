// The old OSSI's content model, read from its MySQL dump or content API (source.ts).
//
//   tutkinnonosa → teemapaivat               theme days: the parts a unit is split into
//                                            (e.g. "TVP1 - Tietoteknisen ympäristön käyttö")
//                                            → OSSI 2 themes (qualification_unit_parts)
//   tutkinnonosa → teema → teos → osaaminen ← prjos ← projektit
//                                            old "teema" = ammattitaitovaatimuksen alaotsikko
//                                            (in OSSI 2 these come from ePerusteet); used here
//                                            only to group projects by unit and topic
//
// Only these content tables are read; users, students and their work are never touched.

import { type Record_ } from "./dump.js";
import { readSourceTables, type LegacySource } from "./source.js";

export interface LegacyCurriculum { id: number; name: string; diaarinumero: string | null; educationCode: string | null }
export interface LegacyUnit { id: number; curriculumId: number; code: string | null; name: string; osp: number; ePerusteetCode: string | null }

/** Old "teema": a competence requirement heading under a unit, with its skills. Not imported. */
export interface LegacyArea { id: number; unitId: number; code: string | null; name: string; skills: string[] }

/** Old "teemapäivä": a part of a unit. Imported as an OSSI 2 theme. */
export interface LegacyThemeDay {
    id: number;
    /** null when the theme day is not attached to a unit. */
    unitId: number | null;
    name: string;
    /** Code from the start of the name, e.g. "TVP1". */
    code: string | null;
    /** Number of the code, used to order the themes within a unit. */
    order: number | null;
    description: string;
    materials: string;
    attachments: number;
}

export interface LegacyProject {
    id: number;
    name: string;
    level: number | null;
    active: boolean;
    maxDays: number | null;
    description: string;
    materials: string;
    skills: string[];
    attachments: number;
    /** Old "teema" (area) ids the project belongs to through shared skills. */
    areaIds: number[];
}

export interface LegacyData {
    curricula: LegacyCurriculum[];
    units: LegacyUnit[];
    areas: LegacyArea[];
    themeDays: LegacyThemeDay[];
    projects: Map<number, LegacyProject>;
}

/** Tables read. The old OSSI's api/Sisalto.php returns the same tables and columns. */
const TABLES = [
    "ops_perusteet", "tutkinnonosa", "teemapaivat", "teemapaiva_liitteet",
    "teema", "teos", "osaaminen", "prjos", "projektit", "projekti_liitteet",
];

const num = (value: string | null) => (value === null || value === "" ? null : Number(value));

/** Plain text from the old OSSI's HTML-ish names ("<br>", "&nbsp;", non-breaking spaces). */
export function cleanText(value: string | null): string {
    return (value ?? "")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/ /g, " ")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim();
}

/** "TVP1 - Tietoteknisen ympäristön käyttö" → { code: "TVP1", order: 1 }. Codes are upper case letters + number. */
export function parseThemeCode(name: string): { code: string | null; order: number | null } {
    const match = /^\s*([A-ZÅÄÖ]{2,})\s*-?\s*(\d+)/.exec(name);
    return match ? { code: `${match[1]}${match[2]}`, order: Number(match[2]) } : { code: null, order: null };
}

const countBy = (rows: Record_[], key: string) => {
    const counts = new Map<number, number>();
    for (const r of rows) counts.set(num(r[key])!, (counts.get(num(r[key])!) ?? 0) + 1);
    return counts;
};

export async function loadLegacyData(source: LegacySource): Promise<LegacyData> {
    const t = await readSourceTables(source, TABLES);

    const curricula = t.ops_perusteet.map((r: Record_) => ({
        id: num(r.ops_id)!,
        name: cleanText(r.perusteen_nimi),
        diaarinumero: r.diaarinumero,
        educationCode: r.tutkinnon_koodi,
    }));

    const units = t.tutkinnonosa
        .map((r: Record_) => ({
            id: num(r.to_id)!,
            curriculumId: num(r.ops_id)!,
            code: cleanText(r.to_koodi) || null,
            name: cleanText(r.to_nimi),
            osp: num(r.to_osp) ?? 0,
            ePerusteetCode: cleanText(r.to_epkoodi) || null,
        }))
        .filter(unit => unit.name !== "");
    const unitIds = new Set(units.map(unit => unit.id));

    const themeDayAttachments = countBy(t.teemapaiva_liitteet, "teemapaiva_id");
    const themeDays = t.teemapaivat
        .map((r: Record_) => {
            const name = cleanText(r.aihe);
            const unitId = num(r.tutkinnonosa_id);
            return {
                id: num(r.id)!,
                unitId: unitId != null && unitIds.has(unitId) ? unitId : null,
                name,
                ...parseThemeCode(name),
                description: r.kuvaus ?? "",
                materials: r.materiaali ?? "",
                attachments: themeDayAttachments.get(num(r.id)!) ?? 0,
            };
        })
        .filter(day => day.name !== "");

    const skillName = new Map(t.osaaminen.map((r: Record_) => [num(r.oid)!, cleanText(r.kuvaus)]));
    const skillNames = (ids: number[]) =>
        [...new Set(ids.map(id => skillName.get(id)).filter((name): name is string => !!name))];

    const areaSkills = new Map<number, number[]>();
    const skillAreas = new Map<number, number[]>();
    for (const r of t.teos) {
        const areaId = num(r.teid)!;
        const skillId = num(r.oid)!;
        areaSkills.set(areaId, [...(areaSkills.get(areaId) ?? []), skillId]);
        skillAreas.set(skillId, [...(skillAreas.get(skillId) ?? []), areaId]);
    }

    const areas = t.teema
        .map((r: Record_) => {
            const id = num(r.teid)!;
            return {
                id,
                unitId: num(r.toid)!,
                code: cleanText(r.ops_koodi) || null,
                name: cleanText(r.nimi),
                skills: skillNames(areaSkills.get(id) ?? []),
            };
        })
        .filter(area => area.name !== "" && unitIds.has(area.unitId));
    const areaIds = new Set(areas.map(area => area.id));

    const projectSkills = new Map<number, number[]>();
    for (const r of t.prjos) {
        const projectId = num(r.pid)!;
        projectSkills.set(projectId, [...(projectSkills.get(projectId) ?? []), num(r.oid)!]);
    }
    const projectAttachments = countBy(t.projekti_liitteet, "projekti_id");

    const projects = new Map<number, LegacyProject>(
        t.projektit.map((r: Record_) => {
            const id = num(r.prj_id)!;
            const skills = projectSkills.get(id) ?? [];
            return [id, {
                id,
                name: cleanText(r.prj_nimi),
                level: num(r.prj_taso),
                active: r.prj_aktiivinen === "1",
                maxDays: num(r.prj_max_aika),
                description: r.prj_kuvaus ?? "",
                materials: r.prj_materiaali ?? "",
                skills: skillNames(skills),
                attachments: projectAttachments.get(id) ?? 0,
                areaIds: [...new Set(skills.flatMap(skill => skillAreas.get(skill) ?? []))].filter(a => areaIds.has(a)).sort((a, b) => a - b),
            }];
        }),
    );

    return { curricula, units, areas, themeDays, projects };
}
