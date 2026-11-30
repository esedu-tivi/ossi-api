// Where the old OSSI's content tables are read from: a mysqldump file, or the old
// OSSI's content API (GET /api/sisalto, app/controllers/api/Sisalto.php in the old
// OSSI repo). Both give the same rows: objects keyed by column name, values as
// strings or null.

import { basename } from "node:path";
import { readTables, type Record_ } from "./dump.js";

export type LegacySource =
    | { kind: "dump"; path: string }
    | { kind: "api"; url: string; token: string };

export function sourceLabel(source: LegacySource): string {
    return source.kind === "dump" ? basename(source.path) : new URL(source.url).host;
}

export async function readSourceTables(source: LegacySource, tables: string[]): Promise<Record<string, Record_[]>> {
    if (source.kind === "dump") return readTables(source.path, tables);

    const response = await fetch(source.url, {
        headers: { Authorization: `Bearer ${source.token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(120_000),
    });
    if (response.status === 401) throw new Error("Vanha OSSI ei hyväksynyt avainta (OSSI2_API_TOKEN).");
    if (response.status === 404) throw new Error(`Rajapintaa ei löydy: ${source.url}. Onko OSSI2_API_TOKEN asetettu vanhan OSSIn palvelimella?`);
    if (!response.ok) throw new Error(`Vanha OSSI vastasi ${response.status} ${response.statusText}.`);

    const body = await response.json() as { tables?: Record<string, unknown> };
    const result: Record<string, Record_[]> = {};
    for (const table of tables) {
        const rows = body.tables?.[table];
        if (!Array.isArray(rows)) throw new Error(`Taulu \`${table}\` puuttuu rajapinnan vastauksesta.`);
        result[table] = rows.map(row => Object.fromEntries(
            Object.entries(row as Record<string, unknown>).map(([key, value]) => [key, value == null ? null : String(value)]),
        ));
    }
    return result;
}
