// Units from other qualifications: browse any vocational peruste in ePerusteet and
// add some of its units to OSSI's own perusteet (e.g. one unit of another
// perustutkinto offered to TVP students).
//
//   GET    /qualification/eperusteet              vocational perusteet in ePerusteet
//   GET    /qualification/eperusteet/:id/units    units of one peruste with osaamiset
//   POST   /qualification/units/borrowed          add units to OSSI perusteet
//   DELETE /qualification/units/borrowed/:id      remove an added unit from OSSI perusteet
//
// Added units keep their ePerusteet ids. Their links are marked isAdded, so the sync
// keeps them, and the sync refreshes their osaamiset from the source peruste.

import express from "express";
import prisma from "prisma-orm";
import { parseId } from "../utils/middleware.js";
import { type RequestWithId } from "../types.js";
import { HttpError } from "../classes/HttpError.js";
import { educationCodesOf, fetchPeruste, listVocationalPerusteet } from "../eperusteet/client.js";
import { parsePeruste, type ParsedPeruste } from "../eperusteet/parser.js";
import { saveUnitCompetences } from "../eperusteet/sync.js";

const CACHE_MS = 60 * 60 * 1000;
const MAX_CACHED_PERUSTEET = 20;

let perusteList: { at: number; value: Promise<Awaited<ReturnType<typeof listVocationalPerusteet>>> } | null = null;
const parsedCache = new Map<number, { at: number; value: Promise<ParsedPeruste> }>();

function cachedList() {
    if (!perusteList || Date.now() - perusteList.at > CACHE_MS) {
        const value = listVocationalPerusteet();
        value.catch(() => { perusteList = null; });
        perusteList = { at: Date.now(), value };
    }
    return perusteList.value;
}

function cachedPeruste(perusteId: number) {
    const hit = parsedCache.get(perusteId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = fetchPeruste(perusteId).then(parsePeruste);
    value.catch(() => parsedCache.delete(perusteId));
    parsedCache.set(perusteId, { at: Date.now(), value });
    while (parsedCache.size > MAX_CACHED_PERUSTEET) parsedCache.delete(parsedCache.keys().next().value!);
    return value;
}

const toDate = (millis: number | null | undefined) => (typeof millis === "number" ? new Date(millis) : null);

// ---------- browsing ePerusteet ----------

export const EPerusteetRouter = express();

EPerusteetRouter.get("/", async (_req, res, next) => {
    try {
        const perusteet = await cachedList();
        res.json(perusteet
            .map(p => ({
                id: p.id,
                name: p.nimi?.fi ?? p.nimi?.sv ?? String(p.id),
                diaarinumero: p.diaarinumero ?? null,
                educationCode: educationCodesOf(p)[0] ?? null,
                validFrom: toDate(p.voimassaoloAlkaa),
                validUntil: toDate(p.voimassaoloLoppuu),
                transitionEndsAt: toDate(p.siirtymaPaattyy),
            }))
            .sort((a, b) => a.name.localeCompare(b.name, "fi") || (b.validFrom?.getTime() ?? 0) - (a.validFrom?.getTime() ?? 0)));
    } catch (error) {
        next(error);
    }
});

EPerusteetRouter.get("/:id/units", parseId, async (req: RequestWithId, res, next) => {
    try {
        const parsed = await cachedPeruste(req.id);
        const unitIds = parsed.units.map(u => u.id);
        const links = await prisma.qualificationUnitInQualification.findMany({
            where: { qualificationUnitId: { in: unitIds } },
            select: { qualificationUnitId: true, qualificationId: true },
        });

        res.json(parsed.units
            .map(unit => {
                const groups = parsed.competenceRequirementGroups.filter(g => g.qualificationUnitId === unit.id);
                const description = new Map(parsed.competenceRequirements.map(r => [r.id, r.description]));
                return {
                    id: unit.id,
                    name: unit.name,
                    scope: unit.scope,
                    isMandatory: unit.isMandatory,
                    inQualificationIds: links.filter(l => l.qualificationUnitId === unit.id).map(l => l.qualificationId),
                    competenceRequirementGroups: groups.map(group => ({
                        id: group.ePerusteetId,
                        title: group.title,
                        requirements: parsed.competenceRequirementPlacements
                            .filter(p => p.qualificationUnitId === unit.id && p.groupEPerusteetId === group.ePerusteetId)
                            .map(p => ({ id: p.requirementId, description: description.get(p.requirementId) ?? "" })),
                    })),
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name, "fi")));
    } catch (error) {
        next(error);
    }
});

// ---------- adding and removing ----------

export const BorrowedUnitsRouter = express();

BorrowedUnitsRouter.post("/", async (req, res, next) => {
    try {
        const perusteId = Number(req.body?.perusteId);
        const unitIds = [...new Set((Array.isArray(req.body?.unitIds) ? req.body.unitIds : []).map(Number))] as number[];
        const qualificationIds = [...new Set((Array.isArray(req.body?.qualificationIds) ? req.body.qualificationIds : []).map(Number))] as number[];
        if (!Number.isInteger(perusteId)) throw new HttpError(400, "Peruste puuttuu.");
        if (unitIds.length === 0 || unitIds.some(id => !Number.isInteger(id))) throw new HttpError(400, "Valitse vähintään yksi tutkinnon osa.");
        if (qualificationIds.length === 0 || qualificationIds.some(id => !Number.isInteger(id))) throw new HttpError(400, "Valitse vähintään yksi oma peruste.");

        const known = await prisma.qualification.count({ where: { id: { in: qualificationIds } } });
        if (known !== qualificationIds.length) throw new HttpError(400, "Osa valituista perusteista puuttuu.");
        if (qualificationIds.includes(perusteId)) throw new HttpError(400, "Tutkinnon osat kuuluvat jo tähän perusteeseen.");

        const parsed = await cachedPeruste(perusteId);
        const units = unitIds.map(id => parsed.units.find(u => u.id === id));
        if (units.some(u => !u)) throw new HttpError(400, "Osaa tutkinnon osista ei löydy perusteesta.");

        const result = await prisma.$transaction(async (tx) => {
            let createdUnits = 0;
            let createdLinks = 0;
            const newUnitIds: number[] = [];
            for (const unit of units as NonNullable<(typeof units)[number]>[]) {
                const existing = await tx.qualificationUnit.findUnique({ where: { id: unit.id } });
                if (!existing) {
                    await tx.qualificationUnit.create({
                        data: {
                            id: unit.id,
                            name: unit.name,
                            scope: unit.scope,
                            qualificationId: qualificationIds[0],
                            borrowedFromPerusteId: perusteId,
                            borrowedFromName: parsed.qualification.name,
                        },
                    });
                    newUnitIds.push(unit.id);
                    createdUnits++;
                }
                // Links that already exist (e.g. the unit is in the peruste in ePerusteet too) stay as they are.
                const links = await tx.qualificationUnitInQualification.createMany({
                    data: qualificationIds.map(qualificationId => ({
                        qualificationId,
                        qualificationUnitId: unit.id,
                        scope: unit.scope,
                        isMandatory: false,
                        isAdded: true,
                    })),
                    skipDuplicates: true,
                });
                createdLinks += links.count;
            }
            await saveUnitCompetences(tx, parsed, newUnitIds);
            return { createdUnits, createdLinks };
        }, { timeout: 60_000 });

        res.json({ status: 200, success: true, ...result });
    } catch (error) {
        next(error);
    }
});

// Removes a unit added from another qualification from every OSSI peruste it was
// added to. Not allowed while the unit is in use. A unit left in no peruste is deleted.
BorrowedUnitsRouter.delete("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        await prisma.$transaction(async (tx) => {
            const unit = await tx.qualificationUnit.findUnique({
                where: { id: req.id },
                include: { _count: { select: { assignedQualificationUnitsForStudents: true, qualificationUnitParts: true, internships: true, teachingTeacher: true } } },
            });
            if (!unit) throw new HttpError(404, "Tutkinnon osaa ei löytynyt.");
            if (unit.isLocal) throw new HttpError(400, "Paikallinen tutkinnon osa poistetaan omalla toiminnollaan.");

            const added = await tx.qualificationUnitInQualification.count({ where: { qualificationUnitId: req.id, isAdded: true } });
            if (added === 0) throw new HttpError(400, "Tutkinnon osa tulee ePerusteista tämän tutkinnon perusteessa, eikä sitä voi poistaa.");

            const uses = [
                unit._count.assignedQualificationUnitsForStudents && `${unit._count.assignedQualificationUnitsForStudents} opiskelijalla`,
                unit._count.qualificationUnitParts && `${unit._count.qualificationUnitParts} teemassa`,
                unit._count.internships && `${unit._count.internships} harjoittelujaksossa`,
                unit._count.teachingTeacher && `${unit._count.teachingTeacher} opettajan opetettavana`,
            ].filter(Boolean);
            if (uses.length) {
                throw new HttpError(400, `Tutkinnon osaa ei voi poistaa, koska se on käytössä (${uses.join(", ")}). Voit poistaa sen käytöstä, jolloin sitä ei enää tarjota valittavaksi.`);
            }

            await tx.qualificationUnitInQualification.deleteMany({ where: { qualificationUnitId: req.id, isAdded: true } });

            const remaining = await tx.qualificationUnitInQualification.count({ where: { qualificationUnitId: req.id } });
            if (remaining === 0) {
                const groups = await tx.qualificationCompetenceRequirements.findMany({ where: { qualificationUnitId: req.id }, include: { requirements: true } });
                const requirementIds = groups.flatMap(g => g.requirements.map(r => r.requirementId));
                await tx.qualificationCompetenceRequirements.deleteMany({ where: { qualificationUnitId: req.id } });
                await tx.mandatoryQualificationUnitsForTitle.deleteMany({ where: { unitId: req.id } });
                await tx.qualificationUnit.delete({ where: { id: req.id } });
                // Osaamiset left in no unit go too (with their project links).
                await tx.qualificationCompetenceRequirement.deleteMany({ where: { id: { in: requirementIds }, groups: { none: {} } } });
            }
        });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});
