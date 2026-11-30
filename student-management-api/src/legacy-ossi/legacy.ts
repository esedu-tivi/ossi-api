// The old OSSI's content model, built from its content tables. The tables come from
// the old OSSI's content API (GET /api/sisalto, app/controllers/api/Sisalto.php in the
// old OSSI repo) or, in tools/legacy-import, also from a mysqldump file.
//
//   tutkinnonosa → teemapaivat               theme days: the parts a unit is split into
//                                            (e.g. "TVP1 - Tietoteknisen ympäristön käyttö")
//                                            → OSSI 2 themes (qualification_unit_parts)
//   tutkinnonosa → teema → teos → osaaminen ← prjos ← projektit
//                                            old "teema" = ammattitaitovaatimuksen alaotsikko
//                                            (in OSSI 2 these come from ePerusteet); used here
//                                            only to group projects by unit and topic
//
// Only content tables are read; users, students and their work are never touched.

export type LegacyRow = Record<string, string | null | undefined>;
export type LegacyTables = Record<string, LegacyRow[]>;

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
export const LEGACY_TABLES = [
    "ops_perusteet", "tutkinnonosa", "teemapaivat", "teemapaiva_liitteet",
    "teema", "teos", "osaaminen", "prjos", "projektit", "projekti_liitteet",
];

const num = (value: string | null | undefined) => (value == null || value === "" ? null : Number(value));
const id = (value: string | null | undefined) => num(value) ?? 0;

/** Plain text from the old OSSI's HTML-ish names ("<br>", "&nbsp;", non-breaking spaces). */
export function cleanText(value: string | null | undefined): string {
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

const countBy = (rows: LegacyRow[], key: string) => {
    const counts = new Map<number, number>();
    for (const r of rows) counts.set(id(r[key]), (counts.get(id(r[key])) ?? 0) + 1);
    return counts;
};

const table = (t: LegacyTables, name: string) => {
    const rows = t[name];
    if (!rows) throw new Error(`Taulu \`${name}\` puuttuu vanhan OSSI:n tiedoista.`);
    return rows;
};

export function parseLegacyTables(t: LegacyTables): LegacyData {
    const curricula = table(t, "ops_perusteet").map(r => ({
        id: id(r.ops_id),
        name: cleanText(r.perusteen_nimi),
        diaarinumero: r.diaarinumero ?? null,
        educationCode: r.tutkinnon_koodi ?? null,
    }));

    const units = table(t, "tutkinnonosa")
        .map(r => ({
            id: id(r.to_id),
            curriculumId: id(r.ops_id),
            code: cleanText(r.to_koodi) || null,
            name: cleanText(r.to_nimi),
            osp: num(r.to_osp) ?? 0,
            ePerusteetCode: cleanText(r.to_epkoodi) || null,
        }))
        .filter(unit => unit.name !== "");
    const unitIds = new Set(units.map(unit => unit.id));

    const themeDayAttachments = countBy(table(t, "teemapaiva_liitteet"), "teemapaiva_id");
    const themeDays = table(t, "teemapaivat")
        .map(r => {
            const name = cleanText(r.aihe);
            const unitId = num(r.tutkinnonosa_id);
            return {
                id: id(r.id),
                unitId: unitId != null && unitIds.has(unitId) ? unitId : null,
                name,
                ...parseThemeCode(name),
                description: r.kuvaus ?? "",
                materials: r.materiaali ?? "",
                attachments: themeDayAttachments.get(id(r.id)) ?? 0,
            };
        })
        .filter(day => day.name !== "");

    const skillName = new Map(table(t, "osaaminen").map(r => [id(r.oid), cleanText(r.kuvaus)]));
    const skillNames = (ids: number[]) =>
        [...new Set(ids.map(skillId => skillName.get(skillId)).filter((name): name is string => !!name))];

    const areaSkills = new Map<number, number[]>();
    const skillAreas = new Map<number, number[]>();
    for (const r of table(t, "teos")) {
        const areaId = id(r.teid);
        const skillId = id(r.oid);
        areaSkills.set(areaId, [...(areaSkills.get(areaId) ?? []), skillId]);
        skillAreas.set(skillId, [...(skillAreas.get(skillId) ?? []), areaId]);
    }

    const areas = table(t, "teema")
        .map(r => {
            const areaId = id(r.teid);
            return {
                id: areaId,
                unitId: id(r.toid),
                code: cleanText(r.ops_koodi) || null,
                name: cleanText(r.nimi),
                skills: skillNames(areaSkills.get(areaId) ?? []),
            };
        })
        .filter(area => area.name !== "" && unitIds.has(area.unitId));
    const areaIds = new Set(areas.map(area => area.id));

    const projectSkills = new Map<number, number[]>();
    for (const r of table(t, "prjos")) {
        const projectId = id(r.pid);
        projectSkills.set(projectId, [...(projectSkills.get(projectId) ?? []), id(r.oid)]);
    }
    const projectAttachments = countBy(table(t, "projekti_liitteet"), "projekti_id");

    const projects = new Map<number, LegacyProject>(
        table(t, "projektit").map(r => {
            const projectId = id(r.prj_id);
            const skills = projectSkills.get(projectId) ?? [];
            return [projectId, {
                id: projectId,
                name: cleanText(r.prj_nimi),
                level: num(r.prj_taso),
                active: r.prj_aktiivinen === "1",
                maxDays: num(r.prj_max_aika),
                description: r.prj_kuvaus ?? "",
                materials: r.prj_materiaali ?? "",
                skills: skillNames(skills),
                attachments: projectAttachments.get(projectId) ?? 0,
                areaIds: [...new Set(skills.flatMap(skill => skillAreas.get(skill) ?? []))].filter(a => areaIds.has(a)).sort((a, b) => a - b),
            }];
        }),
    );

    return { curricula, units, areas, themeDays, projects };
}
