// Reads the old OSSI's content API (GET /api/sisalto) for the teachers' import during
// the transition period. Off unless LEGACY_OSSI_API_URL and LEGACY_OSSI_API_TOKEN are set.

import { HttpError } from "../classes/HttpError.js";
import { LEGACY_TABLES, parseLegacyTables, type LegacyData, type LegacyRow } from "./legacy.js";

/** Content is fetched again after this, so new projects in the old OSSI show up soon. */
const CACHE_MS = 5 * 60 * 1000;

let cache: { at: number; value: Promise<LegacyData> } | null = null;

const config = () => ({
    url: process.env.LEGACY_OSSI_API_URL?.trim() ?? "",
    token: process.env.LEGACY_OSSI_API_TOKEN?.trim() ?? "",
});

export const isLegacyOssiEnabled = () => {
    const { url, token } = config();
    return url !== "" && token !== "";
};

async function fetchLegacyData(): Promise<LegacyData> {
    const { url, token } = config();
    let response: Response;
    try {
        response = await fetch(url, {
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
            signal: AbortSignal.timeout(60_000),
        });
    } catch (error) {
        console.error("[legacy-ossi] fetch failed:", error);
        throw new HttpError(502, "Vanhaan OSSIin ei saatu yhteyttä.");
    }
    if (!response.ok) {
        console.error(`[legacy-ossi] ${url} responded ${response.status}`);
        throw new HttpError(502, response.status === 401
            ? "Vanha OSSI ei hyväksynyt avainta (LEGACY_OSSI_API_TOKEN)."
            : `Vanha OSSI vastasi virheellä ${response.status}.`);
    }

    const body = await response.json() as { tables?: Record<string, unknown> };
    const tables: Record<string, LegacyRow[]> = {};
    for (const name of LEGACY_TABLES) {
        const rows = body.tables?.[name];
        if (!Array.isArray(rows)) throw new HttpError(502, `Vanhan OSSI:n vastauksesta puuttuu taulu ${name}.`);
        tables[name] = rows.map(row => Object.fromEntries(
            Object.entries(row as Record<string, unknown>).map(([key, value]) => [key, value == null ? null : String(value)]),
        ));
    }
    return parseLegacyTables(tables);
}

/** The old OSSI's content, cached for a few minutes. `fresh` fetches it again now. */
export function getLegacyData({ fresh = false } = {}): Promise<LegacyData> {
    if (!isLegacyOssiEnabled()) throw new HttpError(404, "Tuonti vanhasta OSSIsta ei ole käytössä.");
    if (fresh || !cache || Date.now() - cache.at > CACHE_MS) {
        const value = fetchLegacyData();
        value.catch(() => { if (cache?.value === value) cache = null; });
        cache = { at: Date.now(), value };
    }
    return cache.value;
}
