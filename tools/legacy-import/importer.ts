// Plans and runs the import of selected legacy content into OSSI 2, in two steps:
//
//   "themes"   legacy teemapäivä → OSSI 2 theme (qualification_unit_parts) in the chosen unit
//   "projects" legacy projekti   → qualification_projects, linked to an already imported theme
//
// Nothing is created twice: a theme with the same name in the same unit, or a
// project with the same name, is reused (and only linked).

import prisma from "prisma-orm";
import { cleanText, type LegacyData, type LegacyProject, type LegacyThemeDay } from "./legacy.js";

/** unitTargets key for theme days that are not attached to any legacy unit. */
export const NO_UNIT = "0";

export interface Selection {
    /**
     * "themes": import the selected theme days as themes (projects are ignored).
     * "projects": import the selected projects into themes that already exist in OSSI 2.
     */
    mode: "themes" | "projects";
    /** Legacy unit id (or NO_UNIT) → OSSI 2 unit id (ePerusteet id) to import the themes into. */
    unitTargets: Record<string, number | null>;
    /** Legacy theme day ids to import (mode "themes"). */
    themes: number[];
    /** [legacy theme day id, legacy project id]: which project to link to which theme (mode "projects"). */
    projects: [number, number][];
}

export interface TargetUnit { id: number; name: string; scope: number | null; isMandatory: boolean }
export interface TargetQualification {
    id: number;
    name: string;
    diaarinumero: string | null;
    educationCode: string | null;
    validFrom: Date | null;
    validUntil: Date | null;
    units: TargetUnit[];
}

export interface ExistingContent {
    parts: { id: number; unitId: number | null; name: string }[];
    projects: { id: number; name: string; partIds: number[] }[];
}

const normalize = (value: string | null | undefined) => cleanText(value ?? null).toLocaleLowerCase("fi");

/** OSSI 2 qualifications (perusteet) and their units, newest peruste first. */
export async function loadTargets(): Promise<TargetQualification[]> {
    const qualifications = await prisma.qualification.findMany({
        orderBy: [{ educationCode: "asc" }, { validFrom: "desc" }],
        include: { units: { include: { qualificationUnit: true } } },
    });

    return qualifications.map(q => ({
        id: q.id,
        name: q.name ?? String(q.id),
        diaarinumero: q.diaarinumero,
        educationCode: q.educationCode,
        validFrom: q.validFrom,
        validUntil: q.validUntil,
        units: q.units
            .map(u => ({ id: u.qualificationUnitId, name: u.qualificationUnit.name ?? "", scope: u.scope, isMandatory: u.isMandatory }))
            .sort((a, b) => Number(b.isMandatory) - Number(a.isMandatory) || a.name.localeCompare(b.name, "fi")),
    }));
}

/** Themes and projects already in OSSI 2, for showing what has been imported. */
export async function loadExisting(): Promise<ExistingContent> {
    const [parts, projects] = await Promise.all([
        prisma.qualificationUnitPart.findMany({ select: { id: true, qualificationUnitId: true, name: true } }),
        prisma.qualificationProject.findMany({ select: { id: true, name: true, parts: { select: { qualificationUnitPartId: true } } } }),
    ]);
    return {
        parts: parts.map(p => ({ id: p.id, unitId: p.qualificationUnitId, name: p.name ?? "" })),
        projects: projects.map(p => ({ id: p.id, name: p.name ?? "", partIds: p.parts.map(link => link.qualificationUnitPartId) })),
    };
}

/** Suggests an OSSI 2 unit for each legacy unit by exact (normalized) name, preferring the newest peruste. */
export function suggestTargets(data: LegacyData, targets: TargetQualification[]): Record<number, number | null> {
    const byName = new Map<string, number>();
    for (const q of targets) {
        for (const unit of q.units) {
            const key = normalize(unit.name);
            if (!byName.has(key)) byName.set(key, unit.id);
        }
    }
    return Object.fromEntries(data.units.map(unit => [unit.id, byName.get(normalize(unit.name)) ?? null]));
}

/** Old OSSI skills (osaamiset) appended to a project description as a list. */
function withSkills(html: string, skills: string[]) {
    if (skills.length === 0) return html;
    const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const list = `<h3>Osaamiset (vanha OSSI)</h3>\n<ul>${skills.map(s => `<li>${escape(s)}</li>`).join("")}</ul>`;
    return html.trim() ? `${html}\n${list}` : list;
}

/** Order within a unit: by the number in the code (TVP0, TVP1 …), then by name. */
const byThemeOrder = (a: LegacyThemeDay, b: LegacyThemeDay) =>
    (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, "fi");

export interface PlanTheme {
    legacyThemeDayId: number;
    name: string;
    targetUnitId: number;
    targetUnitName: string;
    existingPartId: number | null;
    projects: { legacyProjectId: number; name: string; existingProjectId: number | null; alreadyLinked: boolean }[];
}

export interface Plan {
    themes: PlanTheme[];
    skipped: { name: string; reason: string }[];
    counts: { newThemes: number; reusedThemes: number; newProjects: number; reusedProjects: number; newLinks: number };
    withAttachments: { name: string; attachments: number }[];
}

export async function buildPlan(data: LegacyData, raw: Selection): Promise<Plan> {
    const projectsMode = raw.mode === "projects";
    const pairs = projectsMode ? raw.projects ?? [] : [];
    const themeDayIds = projectsMode ? pairs.map(([dayId]) => dayId) : raw.themes ?? [];

    const daysById = new Map(data.themeDays.map(day => [day.id, day]));
    const days = [...new Set(themeDayIds)].map(id => daysById.get(id)).filter((d): d is LegacyThemeDay => !!d).sort(byThemeOrder);
    const projectsByDay = new Map<number, number[]>();
    for (const [dayId, projectId] of pairs) projectsByDay.set(dayId, [...new Set([...(projectsByDay.get(dayId) ?? []), projectId])]);

    const targetOf = (day: LegacyThemeDay) => raw.unitTargets[day.unitId == null ? NO_UNIT : String(day.unitId)] ?? null;
    const targetUnitIds = [...new Set(days.map(targetOf).filter((id): id is number => id != null))];
    const targetUnits = new Map((await prisma.qualificationUnit.findMany({ where: { id: { in: targetUnitIds } } })).map(u => [u.id, u]));
    const existingParts = await prisma.qualificationUnitPart.findMany({ where: { qualificationUnitId: { in: targetUnitIds } } });

    const projectNames = [...new Set(pairs.map(([, id]) => data.projects.get(id)?.name).filter((n): n is string => !!n))];
    const existingProjects = await prisma.qualificationProject.findMany({ where: { name: { in: projectNames } }, include: { parts: true } });
    const existingProjectByName = new Map(existingProjects.map(p => [normalize(p.name), p]));

    const plan: Plan = {
        themes: [],
        skipped: [],
        counts: { newThemes: 0, reusedThemes: 0, newProjects: 0, reusedProjects: 0, newLinks: 0 },
        withAttachments: [],
    };
    const plannedNewProjects = new Set<string>();

    for (const day of days) {
        const unitId = targetOf(day);
        const unit = unitId != null ? targetUnits.get(unitId) : undefined;
        if (!unit) {
            plan.skipped.push({ name: day.name, reason: "Tutkinnon osalle ei ole valittu kohdetta OSSI 2:ssa." });
            continue;
        }

        const existingPart = existingParts.find(p => p.qualificationUnitId === unit.id && normalize(p.name) === normalize(day.name));
        if (projectsMode && !existingPart) {
            plan.skipped.push({ name: day.name, reason: "Teemaa ei ole vielä tuotu OSSI 2:een. Tuo ensin teema." });
            continue;
        }
        plan.counts[existingPart ? "reusedThemes" : "newThemes"]++;
        if (!projectsMode && !existingPart && day.attachments > 0) plan.withAttachments.push({ name: day.name, attachments: day.attachments });

        const projects = (projectsByDay.get(day.id) ?? [])
            .map(id => data.projects.get(id))
            .filter((p): p is LegacyProject => !!p)
            .map(project => {
                const key = normalize(project.name);
                const existing = existingProjectByName.get(key);
                const alreadyLinked = !!(existing && existingPart && existing.parts.some(link => link.qualificationUnitPartId === existingPart.id));
                // A project linked to several themes is created once.
                if (!existing && !plannedNewProjects.has(key)) {
                    plan.counts.newProjects++;
                    plannedNewProjects.add(key);
                    if (project.attachments > 0) plan.withAttachments.push({ name: project.name, attachments: project.attachments });
                }
                if (!alreadyLinked) plan.counts.newLinks++;
                return { legacyProjectId: project.id, name: project.name, existingProjectId: existing?.id ?? null, alreadyLinked };
            });

        plan.themes.push({
            legacyThemeDayId: day.id,
            name: day.name,
            targetUnitId: unit.id,
            targetUnitName: unit.name ?? String(unit.id),
            existingPartId: existingPart?.id ?? null,
            projects,
        });
    }

    plan.counts.reusedProjects = new Set(plan.themes.flatMap(t => t.projects.filter(p => p.existingProjectId).map(p => p.existingProjectId))).size;
    return plan;
}

export interface ImportResult { createdThemes: number; createdProjects: number; createdLinks: number }

/** Runs the plan in one transaction: either everything is imported or nothing. */
export async function runImport(data: LegacyData, selection: Selection): Promise<ImportResult> {
    const plan = await buildPlan(data, selection);
    const daysById = new Map(data.themeDays.map(day => [day.id, day]));
    const result: ImportResult = { createdThemes: 0, createdProjects: 0, createdLinks: 0 };

    await prisma.$transaction(async (tx) => {
        const projectIdByName = new Map<string, number>();

        // plan.themes is already in theme order (TVP0, TVP1 …), so new themes are appended in that order.
        for (const planned of plan.themes) {
            const day = daysById.get(planned.legacyThemeDayId)!;

            let partId = planned.existingPartId;
            if (partId == null) {
                const last = await tx.qualificationUnitPart.aggregate({
                    where: { qualificationUnitId: planned.targetUnitId },
                    _max: { unitOrderIndex: true },
                });
                const part = await tx.qualificationUnitPart.create({
                    data: {
                        name: day.name.slice(0, 128),
                        description: day.description,
                        materials: day.materials,
                        qualificationUnitId: planned.targetUnitId,
                        unitOrderIndex: (last._max.unitOrderIndex ?? -1) + 1,
                    },
                });
                partId = part.id;
                result.createdThemes++;
            }

            for (const [index, plannedProject] of planned.projects.entries()) {
                const project = data.projects.get(plannedProject.legacyProjectId)!;
                const key = normalize(project.name);

                let projectId = plannedProject.existingProjectId ?? projectIdByName.get(key) ?? null;
                if (projectId == null) {
                    const created = await tx.qualificationProject.create({
                        data: {
                            name: project.name.slice(0, 128),
                            description: withSkills(project.description, project.skills),
                            materials: project.materials,
                            duration: project.maxDays ?? 0,
                            isActive: project.active,
                        },
                    });
                    projectId = created.id;
                    result.createdProjects++;
                }
                projectIdByName.set(key, projectId);

                const link = await tx.qualificationProjectsPartsRelation.createMany({
                    data: [{ qualificationProjectId: projectId, qualificationUnitPartId: partId, partOrderIndex: index }],
                    skipDuplicates: true,
                });
                result.createdLinks += link.count;
            }
        }
    }, { timeout: 120_000, maxWait: 30_000 });

    return result;
}
