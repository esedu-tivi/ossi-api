// The old OSSI's own links in theme and project texts (issue #77): "/projects/details/<prj_id>"
// and "/themes/details/<teemapaivat.id>". They become OSSI 2's links "/projects/<id>" and
// "/themes/<id>" (see the frontend's lib/internal-links.ts), found by name like the import
// matches projects. A link without a match is left as it is and reported.
//
// The texts may be HTML (from the old OSSI) or Markdown (saved in OSSI 2 before #41), so
// both href="…" and Markdown's ](…) are handled. Besides relative links, full addresses of
// the old OSSI (the host of LEGACY_OSSI_API_URL) are handled.

import type { LegacyData } from "./legacy.js";
import { normalize } from "./matching.js";

export interface LinkTargets {
    /** Old project id → OSSI 2 project id, or the reason there is none. */
    project: (oldId: number) => number | string;
    /** Old theme day id → OSSI 2 theme id, or the reason there is none. */
    theme: (oldId: number) => number | string;
}

export interface UnresolvedLink {
    href: string;
    text: string;
    reason: string;
}

export interface LinkConversion {
    text: string;
    converted: number;
    unresolved: UnresolvedLink[];
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function legacyHost() {
    try {
        return process.env.LEGACY_OSSI_API_URL ? new URL(process.env.LEGACY_OSSI_API_URL).host : null;
    } catch {
        return null;
    }
}

/** An old OSSI link in an href="…" attribute or a Markdown ](…) target. */
function linkPattern() {
    const host = legacyHost();
    const origin = host ? `(?:https?://${escapeRegExp(host)})?` : "";
    return new RegExp(`(href="|\\]\\()(${origin}/(projects|themes)/details/(\\d+)/?)(?=["\\)])`, "g");
}

/** The text of the link at a position: the HTML element's or the Markdown link's text. */
function linkTextAt(text: string, index: number, opener: string) {
    if (opener === "](") {
        const start = text.lastIndexOf("[", index);
        return start >= 0 ? text.slice(start + 1, index) : "";
    }
    const tagEnd = text.indexOf(">", index);
    const close = text.indexOf("</a>", tagEnd);
    return tagEnd >= 0 && close >= 0 ? text.slice(tagEnd + 1, close).replace(/<[^>]*>/g, "").trim() : "";
}

export function convertLegacyLinks(text: string | null | undefined, targets: LinkTargets): LinkConversion {
    const unresolved: UnresolvedLink[] = [];
    let converted = 0;
    if (!text) return { text: text ?? "", converted, unresolved };

    const result = text.replace(linkPattern(), (match, opener: string, href: string, kind: string, id: string, offset: number) => {
        const target = kind === "projects" ? targets.project(Number(id)) : targets.theme(Number(id));
        if (typeof target === "number") {
            converted++;
            return `${opener}/${kind}/${target}`;
        }
        unresolved.push({ href, text: linkTextAt(text, offset, opener), reason: target });
        return match;
    });
    return { text: result, converted, unresolved };
}

/** Targets by name: an old project or theme day → the OSSI 2 project or theme with the same name. */
export function linkTargetsByName(
    data: LegacyData,
    projects: { id: number, name: string | null }[],
    themes: { id: number, name: string | null }[],
): LinkTargets {
    const byName = (rows: { id: number, name: string | null }[]) => {
        const map = new Map<string, number[]>();
        for (const row of rows) {
            const key = normalize(row.name);
            map.set(key, [...(map.get(key) ?? []), row.id]);
        }
        return map;
    };
    const projectIds = byName(projects);
    const themeIds = byName(themes);
    const themeDays = new Map(data.themeDays.map(day => [day.id, day]));

    const find = (ids: Map<string, number[]>, name: string | undefined, what: string, kind: string) => {
        if (name === undefined) return `${kind} ei löydy vanhasta OSSIsta.`;
        const found = ids.get(normalize(name)) ?? [];
        if (found.length === 0) return `${what} "${name}" ei ole OSSI 2:ssa. Tuo se ensin.`;
        if (found.length > 1) return `OSSI 2:ssa on useita ${kind === "Projekti" ? "projekteja" : "teemoja"} nimellä "${name}".`;
        return found[0];
    };

    return {
        project: oldId => find(projectIds, data.projects.get(oldId)?.name, "Projektia", "Projekti"),
        theme: oldId => find(themeIds, themeDays.get(oldId)?.name, "Teemaa", "Teema"),
    };
}
