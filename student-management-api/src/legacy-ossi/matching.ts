// Rules shared by the teachers' import in OSSI 2 and tools/legacy-import: how old
// OSSI content is matched to OSSI 2 content and how it is written.

import { cleanText, type LegacyData, type LegacyThemeDay } from "./legacy.js";

/** Comparable text: plain, lower case. Same text = same theme, project or unit. */
export const normalize = (value: string | null | undefined) => cleanText(value).toLocaleLowerCase("fi");

/** Old skill texts at least this similar to an osaaminen are linked to it. */
export const SIMILAR = 0.6;

/** Share of common words (first 5 letters, so "ratkoa" ≈ "ratkoo"); 1 = same words. */
export function similarity(a: string, b: string) {
    const stems = (text: string) => new Set(text.split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2).map(w => w.slice(0, 5)));
    const A = stems(a), B = stems(b);
    const common = [...A].filter(w => B.has(w)).length;
    return common / Math.max(1, A.size + B.size - common);
}

/** Old OSSI skills (osaamiset) appended to a project description as a list. */
export function withSkills(html: string, skills: string[]) {
    if (skills.length === 0) return html;
    const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const list = `<h3>Osaamiset (vanha OSSI)</h3>\n<ul>${skills.map(s => `<li>${escape(s)}</li>`).join("")}</ul>`;
    return html.trim() ? `${html}\n${list}` : list;
}

/** Order within a unit: by the number in the code (TVP0, TVP1 …), then by name. */
export const byThemeOrder = (a: LegacyThemeDay, b: LegacyThemeDay) =>
    (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, "fi");

/** Old units with the same name as the OSSI 2 unit (in any old peruste). */
export function legacyUnitIdsFor(data: LegacyData, unitName: string | null | undefined): Set<number> {
    const key = normalize(unitName);
    return new Set(data.units.filter(unit => key !== "" && normalize(unit.name) === key).map(unit => unit.id));
}
