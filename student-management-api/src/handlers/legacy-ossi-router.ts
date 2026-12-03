// Teachers' import from the old OSSI during the transition period. Reads the old
// OSSI's content API (see legacy-ossi/client.ts) and creates OSSI 2 themes and projects.
//
//   GET  /legacy-ossi/status                        is the import in use
//   GET  /legacy-ossi/theme-days?unitId=&fresh=     old theme days for an OSSI 2 unit
//   POST /legacy-ossi/theme-days                    { unitId, themeDayIds } → themes in the unit
//   GET  /legacy-ossi/projects?partId=&fresh=       old projects for an OSSI 2 theme
//   POST /legacy-ossi/projects                      { partId, projectIds } → projects in the theme
//   POST /legacy-ossi/convert-links                 { dryRun } → the old OSSI's links to OSSI 2 links (#77)
//
// Same rules as tools/legacy-import: a theme with the same name in the same unit, or
// a project with the same name, is not created again (an existing project is only
// linked). New projects get the old skills as a list in the description, and links to
// the osaamiset (ammattitaitovaatimukset) whose text is the same or nearly the same.

import express from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { getLegacyData, isLegacyOssiEnabled } from "../legacy-ossi/client.js";
import { cleanText, type LegacyData, type LegacyProject } from "../legacy-ossi/legacy.js";
import { byThemeOrder, legacyUnitIdsFor, normalize, similarity, SIMILAR, withSkills } from "../legacy-ossi/matching.js";
import { convertLegacyLinks, linkTargetsByName, type UnresolvedLink } from "../legacy-ossi/links.js";

const router = express();

const excerpt = (html: string) => {
    const text = cleanText(html);
    return text.length > 280 ? `${text.slice(0, 280)}…` : text;
};

const positiveInt = (value: unknown, message: string) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number <= 0) throw new HttpError(400, message);
    return number;
};

const idList = (value: unknown, message: string) => {
    const ids = [...new Set((Array.isArray(value) ? value : []).map(Number))];
    if (ids.length === 0 || ids.some(id => !Number.isInteger(id))) throw new HttpError(400, message);
    return ids;
};

const isFresh = (value: unknown) => value === "1" || value === "true";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

interface LinkReportRow extends UnresolvedLink {
    kind: "theme" | "project";
    id: number;
    name: string | null;
    field: "description" | "materials";
}

/**
 * Converts the old OSSI's links in the descriptions and materials of themes and projects
 * (issue #77). Without ids, all of them. Returns the counts and the links left as they are.
 */
async function convertLinks(tx: Tx, data: LegacyData, only: { themeIds?: number[], projectIds?: number[] }, save: boolean) {
    const [allProjects, allThemes] = await Promise.all([
        tx.qualificationProject.findMany({ select: { id: true, name: true } }),
        tx.qualificationUnitPart.findMany({ select: { id: true, name: true } }),
    ]);
    const targets = linkTargetsByName(data, allProjects, allThemes);
    const themes = await tx.qualificationUnitPart.findMany({
        where: only.themeIds ? { id: { in: only.themeIds } } : {},
        select: { id: true, name: true, description: true, materials: true },
    });
    const projects = await tx.qualificationProject.findMany({
        where: only.projectIds ? { id: { in: only.projectIds } } : {},
        select: { id: true, name: true, description: true, materials: true },
    });

    let converted = 0;
    let changedTexts = 0;
    const unresolved: LinkReportRow[] = [];
    const rows = [
        ...themes.map(row => ({ ...row, kind: "theme" as const })),
        ...projects.map(row => ({ ...row, kind: "project" as const })),
    ];
    for (const row of rows) {
        const update: { description?: string, materials?: string } = {};
        for (const field of ["description", "materials"] as const) {
            const result = convertLegacyLinks(row[field], targets);
            converted += result.converted;
            unresolved.push(...result.unresolved.map(link => ({ ...link, kind: row.kind, id: row.id, name: row.name, field })));
            if (result.converted > 0) update[field] = result.text;
        }
        if (Object.keys(update).length === 0) continue;
        changedTexts++;
        if (!save) continue;
        if (row.kind === "theme") await tx.qualificationUnitPart.update({ where: { id: row.id }, data: update });
        else await tx.qualificationProject.update({ where: { id: row.id }, data: update });
    }
    return { convertedLinks: converted, changedTexts, unresolvedLinks: unresolved };
}

router.get("/status", (_req, res) => {
    res.json({ status: 200, success: true, enabled: isLegacyOssiEnabled() });
});

// ---------- themes ----------

async function findUnit(unitId: number) {
    const unit = await prisma.qualificationUnit.findUnique({ where: { id: unitId }, select: { id: true, name: true } });
    if (!unit) throw new HttpError(404, "Tutkinnon osaa ei löytynyt.");
    return unit;
}

router.get("/theme-days", async (req, res, next) => {
    try {
        const unit = await findUnit(positiveInt(req.query.unitId, "Tutkinnon osa puuttuu."));
        const data = await getLegacyData({ fresh: isFresh(req.query.fresh) });
        const suggestedUnits = legacyUnitIdsFor(data, unit.name);
        const legacyUnits = new Map(data.units.map(u => [u.id, u]));
        const curricula = new Map(data.curricula.map(c => [c.id, c]));
        const existing = new Map((await prisma.qualificationUnitPart.findMany({
            where: { qualificationUnitId: unit.id },
            select: { id: true, name: true },
        })).map(part => [normalize(part.name), part.id]));

        const themeDays = data.themeDays
            .map(day => {
                const legacyUnit = day.unitId != null ? legacyUnits.get(day.unitId) : undefined;
                return {
                    day,
                    suggested: day.unitId != null && suggestedUnits.has(day.unitId),
                    legacyUnitName: legacyUnit?.name ?? null,
                    legacyCurriculumName: legacyUnit ? curricula.get(legacyUnit.curriculumId)?.name ?? null : null,
                };
            })
            .sort((a, b) => Number(b.suggested) - Number(a.suggested)
                || Number(a.legacyUnitName == null) - Number(b.legacyUnitName == null)
                || (a.legacyUnitName ?? "").localeCompare(b.legacyUnitName ?? "", "fi")
                || byThemeOrder(a.day, b.day))
            .map(({ day, ...rest }) => ({
                id: day.id,
                name: day.name,
                ...rest,
                excerpt: excerpt(day.description),
                hasMaterials: day.materials.trim() !== "",
                attachments: day.attachments,
                existingPartId: existing.get(normalize(day.name)) ?? null,
            }));

        res.json({ status: 200, success: true, unit, themeDays });
    } catch (error) {
        next(error);
    }
});

router.post("/theme-days", async (req, res, next) => {
    try {
        const unit = await findUnit(positiveInt(req.body?.unitId, "Tutkinnon osa puuttuu."));
        const ids = idList(req.body?.themeDayIds, "Valitse vähintään yksi teema.");
        const data = await getLegacyData();
        const byId = new Map(data.themeDays.map(day => [day.id, day]));
        if (ids.some(id => !byId.has(id))) throw new HttpError(400, "Osaa teemoista ei löydy vanhasta OSSIsta.");
        const days = ids.map(id => byId.get(id)!).sort(byThemeOrder);

        const result = await prisma.$transaction(async (tx) => {
            const existing = new Set((await tx.qualificationUnitPart.findMany({
                where: { qualificationUnitId: unit.id },
                select: { name: true },
            })).map(part => normalize(part.name)));
            const last = await tx.qualificationUnitPart.aggregate({ where: { qualificationUnitId: unit.id }, _max: { unitOrderIndex: true } });
            let order = (last._max.unitOrderIndex ?? -1) + 1;

            let createdThemes = 0;
            const createdIds: number[] = [];
            for (const day of days) {
                const key = normalize(day.name);
                if (existing.has(key)) continue;
                const created = await tx.qualificationUnitPart.create({
                    data: {
                        name: day.name.slice(0, 128),
                        description: day.description,
                        materials: day.materials,
                        qualificationUnitId: unit.id,
                        unitOrderIndex: order++,
                    },
                });
                existing.add(key);
                createdIds.push(created.id);
                createdThemes++;
            }
            // Links of the new themes to the old OSSI's themes and projects (#77).
            await convertLinks(tx, data, { themeIds: createdIds, projectIds: [] }, true);
            return { createdThemes, skippedThemes: days.length - createdThemes };
        });

        res.json({ status: 200, success: true, ...result });
    } catch (error) {
        next(error);
    }
});

// ---------- projects ----------

async function findPart(partId: number) {
    const part = await prisma.qualificationUnitPart.findUnique({
        where: { id: partId },
        select: { id: true, name: true, qualificationUnitId: true, qualificationUnits: { select: { name: true } } },
    });
    if (!part) throw new HttpError(404, "Teemaa ei löytynyt.");
    return part;
}

/** Old units the project belongs to (through its old skills' competence headings). */
function projectLegacyUnitIds(data: LegacyData, project: LegacyProject) {
    const areaUnit = new Map(data.areas.map(area => [area.id, area.unitId]));
    return new Set(project.areaIds.map(id => areaUnit.get(id)).filter((id): id is number => id != null));
}

router.get("/projects", async (req, res, next) => {
    try {
        const part = await findPart(positiveInt(req.query.partId, "Teema puuttuu."));
        const data = await getLegacyData({ fresh: isFresh(req.query.fresh) });
        const suggestedUnits = legacyUnitIdsFor(data, part.qualificationUnits?.name);
        const legacyUnitName = new Map(data.units.map(u => [u.id, u.name]));

        const projects = [...data.projects.values()].filter(p => p.name !== "");
        const existing = await prisma.qualificationProject.findMany({
            where: { name: { in: [...new Set(projects.map(p => p.name.slice(0, 128)))] } },
            select: { id: true, name: true, parts: { select: { qualificationUnitPartId: true } } },
        });
        const existingByName = new Map(existing.map(p => [normalize(p.name), p]));

        const rows = projects
            .map(project => {
                const unitIds = projectLegacyUnitIds(data, project);
                const match = existingByName.get(normalize(project.name.slice(0, 128)));
                return {
                    id: project.id,
                    name: project.name,
                    active: project.active,
                    maxDays: project.maxDays,
                    excerpt: excerpt(project.description),
                    hasMaterials: project.materials.trim() !== "",
                    attachments: project.attachments,
                    skills: project.skills,
                    legacyUnitNames: [...new Set([...unitIds].map(id => legacyUnitName.get(id)).filter((n): n is string => !!n))].sort(),
                    suggested: [...unitIds].some(id => suggestedUnits.has(id)),
                    existingProjectId: match?.id ?? null,
                    alreadyLinked: !!match?.parts.some(link => link.qualificationUnitPartId === part.id),
                };
            })
            .sort((a, b) => Number(b.suggested) - Number(a.suggested) || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "fi"));

        res.json({
            status: 200,
            success: true,
            part: { id: part.id, name: part.name, unitName: part.qualificationUnits?.name ?? null },
            projects: rows,
        });
    } catch (error) {
        next(error);
    }
});

router.post("/projects", async (req, res, next) => {
    try {
        const part = await findPart(positiveInt(req.body?.partId, "Teema puuttuu."));
        const ids = idList(req.body?.projectIds, "Valitse vähintään yksi projekti.");
        const data = await getLegacyData();
        if (ids.some(id => !data.projects.has(id))) throw new HttpError(400, "Osaa projekteista ei löydy vanhasta OSSIsta.");
        const selected = ids.map(id => data.projects.get(id)!).filter(p => p.name !== "");

        // Osaamiset offered for linking: the theme's unit, and OSSI 2 units named like the projects' old units.
        const ossiUnits = await prisma.qualificationUnit.findMany({ select: { id: true, name: true } });
        const legacyUnitName = new Map(data.units.map(u => [u.id, normalize(u.name)]));
        const candidateUnitIds = (project: LegacyProject) => {
            const names = new Set([...projectLegacyUnitIds(data, project)].map(id => legacyUnitName.get(id)));
            const ids = ossiUnits.filter(u => names.has(normalize(u.name))).map(u => u.id);
            return part.qualificationUnitId != null ? [part.qualificationUnitId, ...ids] : ids;
        };
        const groups = await prisma.qualificationCompetenceRequirements.findMany({
            where: { qualificationUnitId: { in: [...new Set(selected.flatMap(candidateUnitIds))] } },
            select: { qualificationUnitId: true, requirements: { select: { requirement: { select: { id: true, description: true } } } } },
        });
        const competencesOf = (unitIds: number[]) => groups
            .filter(g => unitIds.includes(g.qualificationUnitId))
            .flatMap(g => g.requirements.map(r => ({ id: r.requirement.id, key: normalize(r.requirement.description) })));
        const matchCompetences = (project: LegacyProject) => {
            const candidates = competencesOf(candidateUnitIds(project));
            return [...new Set(project.skills.flatMap(skill => {
                const key = normalize(skill);
                return candidates.filter(c => c.key === key || similarity(key, c.key) >= SIMILAR).map(c => c.id);
            }))];
        };

        const result = await prisma.$transaction(async (tx) => {
            const last = await tx.qualificationProjectsPartsRelation.aggregate({ where: { qualificationUnitPartId: part.id }, _max: { partOrderIndex: true } });
            let order = (last._max.partOrderIndex ?? -1) + 1;
            let createdProjects = 0, linkedProjects = 0, competenceLinks = 0;
            const createdIds: number[] = [];

            for (const project of selected) {
                const name = project.name.slice(0, 128);
                const existing = await tx.qualificationProject.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true } });
                let projectId = existing?.id;
                if (projectId == null) {
                    const competenceIds = matchCompetences(project);
                    const created = await tx.qualificationProject.create({
                        data: {
                            name,
                            description: withSkills(project.description, project.skills),
                            materials: project.materials,
                            duration: project.maxDays ?? 0,
                            isActive: project.active,
                            competenceRequirements: { create: competenceIds.map(id => ({ qualificationCompetenceRequirementId: id })) },
                        },
                    });
                    projectId = created.id;
                    createdIds.push(created.id);
                    createdProjects++;
                    competenceLinks += competenceIds.length;
                }
                const link = await tx.qualificationProjectsPartsRelation.createMany({
                    data: [{ qualificationProjectId: projectId, qualificationUnitPartId: part.id, partOrderIndex: order }],
                    skipDuplicates: true,
                });
                if (link.count > 0) {
                    order++;
                    linkedProjects++;
                }
            }
            // Links of the new projects to the old OSSI's themes and projects (#77).
            await convertLinks(tx, data, { themeIds: [], projectIds: createdIds }, true);
            return { createdProjects, linkedProjects, competenceLinks };
        }, { timeout: 60_000 });

        res.json({ status: 200, success: true, ...result });
    } catch (error) {
        next(error);
    }
});

// Converts the old OSSI's links in all themes and projects (#77). dryRun: only report.
// Can be run again, e.g. after importing the projects some links point to.
router.post("/convert-links", async (req, res, next) => {
    try {
        const dryRun = req.body?.dryRun !== false;
        const data = await getLegacyData({ fresh: true });
        const result = await prisma.$transaction(tx => convertLinks(tx, data, {}, !dryRun), { timeout: 120_000 });
        res.json({ status: 200, success: true, dryRun, ...result });
    } catch (error) {
        next(error);
    }
});

export { router as LegacyOssiRouter };
