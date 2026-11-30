import prisma from "prisma-orm";
import { educationCodesOf, fetchPeruste, listVocationalPerusteet } from "./client.js";
import { qualificationSyncConfig } from "./config.js";
import { parsePeruste, type ParsedPeruste } from "./parser.js";

/** What an import changed in a peruste compared to the previously imported version. */
export interface PerusteChanges {
    addedUnits: string[];
    removedUnits: string[];
    addedCompetences: number;
    removedCompetences: number;
    addedTitles: string[];
    removedTitles: string[];
}

export interface PerusteSyncResult {
    perusteId: number;
    name: string;
    /** "new": a peruste that was not in OSSI before. */
    status: "new" | "imported" | "unchanged" | "failed";
    message?: string;
    changes?: PerusteChanges;
}

const log = (message: string) => console.log(`[eperusteet] ${message}`);

/**
 * Imports all perusteet of the given qualifications (koulutuskoodit) from ePerusteet.
 * Perusteet whose published version has not changed since the last sync are skipped.
 * A failure in one peruste does not stop the others.
 */
let running: Promise<PerusteSyncResult[]> | null = null;

/** Runs the sync, or waits for the one already running (scheduled or started by a teacher). */
export function syncQualifications(
    educationCodes: string[] = qualificationSyncConfig.educationCodes,
    options: { force?: boolean } = {},
): Promise<PerusteSyncResult[]> {
    running ??= doSync(educationCodes, options).finally(() => { running = null; });
    return running;
}

/** Units, osaamiset and titles of a peruste as stored in OSSI, for comparing versions. */
async function snapshot(qualificationId: number) {
    const units = await prisma.qualificationUnitInQualification.findMany({
        where: { qualificationId },
        include: { qualificationUnit: { select: { name: true } } },
    });
    const unitIds = units.map(u => u.qualificationUnitId);
    const placements = await prisma.competenceRequirementInGroup.findMany({
        where: { group: { qualificationUnitId: { in: unitIds } } },
        select: { requirementId: true, group: { select: { qualificationUnitId: true } } },
    });
    const titles = await prisma.qualificationTitle.findMany({ where: { qualificationId }, select: { name: true } });
    return {
        units: new Map(units.map(u => [u.qualificationUnitId, u.qualificationUnit.name ?? String(u.qualificationUnitId)])),
        competences: new Set(placements.map(p => `${p.group.qualificationUnitId}:${p.requirementId}`)),
        titles: new Set(titles.map(t => t.name ?? "")),
    };
}

function compare(before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>): PerusteChanges {
    const missingFrom = <T>(a: Iterable<T>, b: { has(value: T): boolean }) => [...a].filter(x => !b.has(x));
    return {
        addedUnits: missingFrom(after.units.keys(), before.units).map(id => after.units.get(id)!),
        removedUnits: missingFrom(before.units.keys(), after.units).map(id => before.units.get(id)!),
        addedCompetences: missingFrom(after.competences, before.competences).length,
        removedCompetences: missingFrom(before.competences, after.competences).length,
        addedTitles: missingFrom(after.titles, before.titles),
        removedTitles: missingFrom(before.titles, after.titles),
    };
}

async function doSync(educationCodes: string[], { force = false }: { force?: boolean }): Promise<PerusteSyncResult[]> {
    const wanted = new Set(educationCodes);
    const perusteet = (await listVocationalPerusteet()).filter(p => educationCodesOf(p).some(code => wanted.has(code)));

    for (const code of wanted) {
        if (!perusteet.some(p => educationCodesOf(p).includes(code))) {
            log(`No peruste found for koulutuskoodi ${code}.`);
        }
    }

    const results: PerusteSyncResult[] = [];
    for (const summary of perusteet) {
        const name = summary.nimi?.fi ?? String(summary.id);
        const publishedAt = typeof summary.julkaistu === "number" ? new Date(summary.julkaistu) : null;

        try {
            const existing = await prisma.qualification.findUnique({ where: { id: summary.id } });
            if (!force && publishedAt && existing?.ePerusteetPublishedAt?.getTime() === publishedAt.getTime()) {
                results.push({ perusteId: summary.id, name, status: "unchanged" });
                continue;
            }

            const parsed = parsePeruste(await fetchPeruste(summary.id));
            const before = existing ? await snapshot(summary.id) : null;
            await savePeruste(parsed, publishedAt);
            for (const warning of parsed.warnings) log(`${summary.id} ${name}: ${warning}`);

            results.push(before
                ? { perusteId: summary.id, name, status: "imported", changes: compare(before, await snapshot(summary.id)) }
                : { perusteId: summary.id, name, status: "new" });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            log(`Failed to import ${summary.id} ${name}: ${message}`);
            results.push({ perusteId: summary.id, name, status: "failed", message });
        }
    }

    return results;
}

/** Writes one parsed peruste. Safe to run repeatedly (upserts). */
export async function savePeruste(parsed: ParsedPeruste, publishedAt: Date | null = null) {
    const { qualification } = parsed;
    const qualificationData = {
        name: qualification.name,
        diaarinumero: qualification.diaarinumero,
        educationCode: qualification.educationCode,
        validFrom: qualification.validFrom,
        validUntil: qualification.validUntil,
        transitionEndsAt: qualification.transitionEndsAt,
        ePerusteetPublishedAt: publishedAt,
        syncedAt: new Date(),
    };

    await prisma.$transaction(async (tx) => {
        await tx.qualification.upsert({
            where: { id: qualification.id },
            create: { id: qualification.id, ...qualificationData },
            update: qualificationData,
        });

        // Units are shared between peruste versions and referenced by parts,
        // internships etc., so they are never deleted. Only the name is refreshed.
        for (const unit of parsed.units) {
            await tx.qualificationUnit.upsert({
                where: { id: unit.id },
                create: { id: unit.id, name: unit.name, scope: unit.scope, qualificationId: qualification.id },
                update: { name: unit.name },
            });
        }

        await tx.qualificationUnitInQualification.deleteMany({ where: { qualificationId: qualification.id } });
        await tx.qualificationUnitInQualification.createMany({
            data: parsed.units.map(unit => ({
                qualificationId: qualification.id,
                qualificationUnitId: unit.id,
                scope: unit.scope,
                isMandatory: unit.isMandatory,
            })),
        });

        // Osaamiset are linked to projects, so they are only upserted, never deleted.
        for (const requirement of parsed.competenceRequirements) {
            await tx.qualificationCompetenceRequirement.upsert({
                where: { id: requirement.id },
                create: requirement,
                update: { description: requirement.description },
            });
        }

        // The groups of the peruste's units and the osaamiset in them follow ePerusteet:
        // stale groups are removed and the contents of the others are replaced.
        const unitIds = parsed.units.map(unit => unit.id);
        const groupKey = (unitId: number, ePerusteetId: number) => `${unitId}:${ePerusteetId}`;
        const groupIdByKey = new Map<string, number>();
        for (const group of parsed.competenceRequirementGroups) {
            const saved = await tx.qualificationCompetenceRequirements.upsert({
                where: { qualificationUnitId_ePerusteetId: { qualificationUnitId: group.qualificationUnitId, ePerusteetId: group.ePerusteetId } },
                create: group,
                update: { title: group.title, orderIndex: group.orderIndex },
            });
            groupIdByKey.set(groupKey(group.qualificationUnitId, group.ePerusteetId), saved.id);
        }

        const groupIds = [...groupIdByKey.values()];
        await tx.qualificationCompetenceRequirements.deleteMany({
            where: { qualificationUnitId: { in: unitIds }, id: { notIn: groupIds } },
        });
        await tx.competenceRequirementInGroup.deleteMany({ where: { groupId: { in: groupIds } } });
        await tx.competenceRequirementInGroup.createMany({
            data: parsed.competenceRequirementPlacements.map(placement => ({
                groupId: groupIdByKey.get(groupKey(placement.qualificationUnitId, placement.groupEPerusteetId))!,
                requirementId: placement.requirementId,
                orderIndex: placement.orderIndex,
            })),
        });

        for (const title of parsed.titles) {
            await tx.qualificationTitle.upsert({
                where: { id: title.id },
                create: { ...title, qualificationId: qualification.id },
                update: { name: title.name, qualificationId: qualification.id },
            });
        }

        const titleIds = parsed.titles.map(title => title.id);
        await tx.mandatoryQualificationUnitsForTitle.deleteMany({ where: { titleId: { in: titleIds } } });
        await tx.mandatoryQualificationUnitsForTitle.createMany({ data: parsed.titleMandatoryUnits, skipDuplicates: true });
    }, { timeout: 120_000, maxWait: 30_000 });
}

/**
 * The peruste of a qualification that is in force at the given time.
 * New students start on this one; students who started earlier keep theirs.
 */
export async function findCurrentQualification(educationCode: string, at: Date = new Date()) {
    // ePerusteet gives the last day as midnight (Finnish time) at its start, so the
    // peruste is still in force for that whole day. When old and new overlap, the
    // newest validFrom wins.
    const lastDayStart = new Date(at.getTime() - 24 * 60 * 60 * 1000);

    return prisma.qualification.findFirst({
        where: {
            educationCode,
            validFrom: { lte: at },
            OR: [{ validUntil: null }, { validUntil: { gt: lastDayStart } }],
        },
        orderBy: { validFrom: "desc" },
    });
}

let timer: NodeJS.Timeout | undefined;

async function runSync() {
    const started = Date.now();
    try {
        const results = await syncQualifications();
        const count = (status: PerusteSyncResult["status"]) => results.filter(r => r.status === status).length;
        log(`Sync done in ${Math.round((Date.now() - started) / 1000)} s: ${count("new")} new, ${count("imported")} updated, ${count("unchanged")} unchanged, ${count("failed")} failed.`);
    } catch (error) {
        log(`Sync failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/**
 * Runs the sync now and then every `intervalHours`. The first run is awaited so a
 * fresh database has qualifications before the API starts serving requests;
 * errors are logged and never stop the service.
 */
export async function startQualificationSync() {
    if (!qualificationSyncConfig.enabled) {
        log("Sync disabled.");
        return;
    }

    await runSync();

    const intervalMs = qualificationSyncConfig.intervalHours * 60 * 60 * 1000;
    if (intervalMs > 0 && !timer) {
        timer = setInterval(runSync, intervalMs);
        timer.unref();
    }
}
