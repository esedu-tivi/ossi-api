// Reads rows of selected tables from a mysqldump file (extended INSERT statements,
// one statement per line, as mysqldump writes them). Other tables, including the
// ones with personal data, are skipped without being parsed.

import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

export type Row = (string | null)[];

const ESCAPES: Record<string, string> = { "0": "\0", n: "\n", r: "\r", t: "\t", Z: "\x1a", b: "\b" };

/** Parses `(...),(...)` value lists. Strings are unescaped; NULL becomes null. */
export function parseValues(text: string): Row[] {
    const rows: Row[] = [];
    let row: Row = [];
    let value = "";
    let quoted = false;
    let inString = false;
    let inRow = false;

    const pushValue = () => {
        row.push(!quoted && value === "NULL" ? null : value);
        value = "";
        quoted = false;
    };

    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            if (c === "\\") {
                const next = text[++i];
                value += ESCAPES[next] ?? next;
            } else if (c === "'") {
                inString = false;
            } else {
                value += c;
            }
        } else if (!inRow) {
            // Between rows: only "(" (start of a row) matters; "," and spaces are skipped.
            if (c === "(") {
                inRow = true;
                row = [];
                value = "";
                quoted = false;
            }
        } else if (c === "'") {
            inString = true;
            quoted = true;
        } else if (c === ",") {
            pushValue();
        } else if (c === ")") {
            pushValue();
            rows.push(row);
            inRow = false;
        } else if (c !== " ") {
            value += c;
        }
    }
    return rows;
}

export type Record_ = Record<string, string | null>;

/**
 * Reads all rows of the given tables as objects keyed by column name. Column names
 * come from the dump's CREATE TABLE statements, so the column order does not matter.
 */
export async function readTables(path: string, tables: string[]): Promise<Record<string, Record_[]>> {
    const wanted = new Set(tables);
    const columns: Record<string, string[]> = {};
    const rows: Record<string, Row[]> = Object.fromEntries(tables.map(table => [table, []]));
    let creating: string | null = null;

    const lines = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
    for await (const line of lines) {
        if (creating) {
            const column = /^\s+`([^`]+)`/.exec(line);
            if (column) columns[creating].push(column[1]);
            else if (line.startsWith(")")) creating = null;
            continue;
        }

        const create = /^CREATE TABLE `([^`]+)`/.exec(line);
        if (create && wanted.has(create[1])) {
            creating = create[1];
            columns[creating] = [];
            continue;
        }

        const insert = /^INSERT INTO `([^`]+)` VALUES /.exec(line);
        if (insert && wanted.has(insert[1])) {
            rows[insert[1]].push(...parseValues(line.slice(insert[0].length).replace(/;\s*$/, "")));
        }
    }

    const result: Record<string, Record_[]> = {};
    for (const table of tables) {
        const names = columns[table];
        if (!names) throw new Error(`Table \`${table}\` not found in the dump.`);
        result[table] = rows[table].map(row => Object.fromEntries(names.map((name, i) => [name, row[i] ?? null])));
    }
    return result;
}
