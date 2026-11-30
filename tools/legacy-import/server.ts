// Local tool for choosing which themes and projects of the old OSSI to import into OSSI 2.
//
//   npm run legacy-import -- --dump ~/Downloads/ossi_db.sql [--port 5180]
//
// Writes to the database in DATABASE_URL (default: local dev database). Listens on
// 127.0.0.1 only. See README.md.

import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

function arg(name: string): string | undefined {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : undefined;
}

const dumpPath = arg("dump");
const port = Number(arg("port") ?? 5180);

if (!dumpPath) {
    console.error("Usage: npm run legacy-import -- --dump <old OSSI mysqldump .sql> [--port 5180]");
    process.exit(1);
}

// prisma-orm reads DATABASE_URL when it is imported, so set the default first.
process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/postgres";
const databaseLabel = (() => {
    const url = new URL(process.env.DATABASE_URL!);
    return `${url.hostname}:${url.port || 5432}${url.pathname}`;
})();

const { loadLegacyData, cleanText } = await import("./legacy.js");
const { NO_UNIT, applyCompetenceMapping, buildPlan, loadCompetenceMapping, loadExisting, loadTargets, runImport, suggestTargets } = await import("./importer.js");

console.log(`Reading ${dumpPath} ...`);
const data = await loadLegacyData(dumpPath);
console.log(`Old OSSI: ${data.units.length} units, ${data.themeDays.length} theme days, ${data.projects.size} projects.`);

const excerpt = (html: string) => {
    const text = cleanText(html);
    return text.length > 280 ? `${text.slice(0, 280)}…` : text;
};

const app = express();
app.use(express.json({ limit: "2mb" }));

const here = dirname(fileURLToPath(import.meta.url));
app.get("/", async (_req, res) => {
    res.type("html").send(await readFile(join(here, "index.html"), "utf8"));
});

app.get("/api/data", async (_req, res, next) => {
    try {
        const [targets, existing, competences] = await Promise.all([loadTargets(), loadExisting(), loadCompetenceMapping(data)]);
        const suggestions = suggestTargets(data, targets);
        res.json({
            dump: basename(dumpPath),
            database: databaseLabel,
            noUnitKey: NO_UNIT,
            curricula: data.curricula,
            units: data.units.map(unit => ({ ...unit, suggestedTargetUnitId: suggestions[unit.id] })),
            themeDays: data.themeDays.map(({ description, materials, ...day }) => ({ ...day, excerpt: excerpt(description), hasMaterials: materials.trim() !== "" })),
            areas: data.areas,
            projects: [...data.projects.values()]
                .map(({ description, materials, ...project }) => ({ ...project, excerpt: excerpt(description), hasMaterials: materials.trim() !== "" })),
            targets,
            existing,
            competences,
        });
    } catch (error) {
        next(error);
    }
});

app.post("/api/preview", async (req, res, next) => {
    try {
        res.json(await buildPlan(data, req.body));
    } catch (error) {
        next(error);
    }
});

app.post("/api/import", async (req, res, next) => {
    try {
        const result = await runImport(data, req.body);
        console.log(`Imported: ${result.createdThemes} themes, ${result.createdProjects} projects, ${result.createdLinks} links.`);
        res.json(result);
    } catch (error) {
        next(error);
    }
});

app.post("/api/competences", async (req, res, next) => {
    try {
        const result = await applyCompetenceMapping(data, req.body?.mappings ?? {});
        console.log(`Linked osaamiset: ${result.createdLinks} new links in ${result.projects} projects.`);
        res.json(result);
    } catch (error) {
        next(error);
    }
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(error);
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
});

app.listen(port, "127.0.0.1", () => {
    console.log(`Target database: ${databaseLabel}`);
    console.log(`Open http://localhost:${port}`);
});
