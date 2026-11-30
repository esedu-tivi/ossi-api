// Paikallisesti tarjottavat tutkinnon osat: units created in OSSI with their own
// osaamisryhmät and ammattitaitovaatimukset. They are linked to chosen perusteet
// like ePerusteet units, so they can be chosen in HOKS, themes and internships.
//
// Local units, groups and osaamiset use negative ids (ePerusteet ids are positive),
// and the ePerusteet sync never touches them.

import express from "express";
import prisma from "prisma-orm";
import { parseId } from "../utils/middleware.js";
import { type RequestWithId } from "../types.js";
import { HttpError } from "../classes/HttpError.js";

const router = express();

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

interface LocalUnitInput {
    name: string;
    scope: number | null;
    qualificationIds: number[];
    groups: { id: number | null; title: string; requirements: { id: number | null; description: string }[] }[];
}

const MAX_NAME = 128;
const MAX_GROUP_TITLE = 128;
const MAX_REQUIREMENT = 1024;

const optionalId = (value: unknown) => value === null || value === undefined || value === "" ? null : Number(value);

/** Validates and normalizes the request body. */
function parseInput(body: any): LocalUnitInput {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) throw new HttpError(400, "Tutkinnon osan nimi puuttuu.");
    if (name.length > MAX_NAME) throw new HttpError(400, `Nimi saa olla enintään ${MAX_NAME} merkkiä.`);

    const scope = body?.scope === null || body?.scope === undefined || body?.scope === "" ? null : Number(body.scope);
    if (scope !== null && (!Number.isInteger(scope) || scope < 0 || scope > 1000)) {
        throw new HttpError(400, "Laajuuden pitää olla kokonaisluku (osp).");
    }

    const qualificationIds = [...new Set((Array.isArray(body?.qualificationIds) ? body.qualificationIds : []).map(Number))] as number[];
    if (qualificationIds.length === 0 || qualificationIds.some(id => !Number.isInteger(id))) {
        throw new HttpError(400, "Valitse vähintään yksi peruste.");
    }

    const groups = (Array.isArray(body?.groups) ? body.groups : []).map((group: any, index: number) => {
        const title = typeof group?.title === "string" ? group.title.trim() : "";
        if (!title) throw new HttpError(400, `Osaamisryhmän ${index + 1} otsikko puuttuu.`);
        if (title.length > MAX_GROUP_TITLE) throw new HttpError(400, `Osaamisryhmän otsikko saa olla enintään ${MAX_GROUP_TITLE} merkkiä.`);
        const requirements = (Array.isArray(group?.requirements) ? group.requirements : [])
            .map((r: any) => ({ id: optionalId(r?.id), description: typeof r?.description === "string" ? r.description.trim() : "" }))
            .filter((r: { description: string }) => r.description !== "");
        if (requirements.length === 0) throw new HttpError(400, `Osaamisryhmällä "${title}" ei ole ammattitaitovaatimuksia.`);
        if (requirements.some((r: { description: string }) => r.description.length > MAX_REQUIREMENT)) {
            throw new HttpError(400, `Ammattitaitovaatimus saa olla enintään ${MAX_REQUIREMENT} merkkiä.`);
        }
        return { id: optionalId(group?.id), title, requirements };
    });
    if (groups.length === 0) throw new HttpError(400, "Lisää vähintään yksi osaamisryhmä ja sille ammattitaitovaatimukset.");

    return { name, scope, qualificationIds, groups };
}

/** Next free negative id: one below the smallest id in use (0 when there are none). */
async function nextNegativeId(tx: Tx, table: "qualification_units" | "qualification_competence_requirement") {
    const rows = await tx.$queryRawUnsafe<{ min: number | null }[]>(`SELECT min("eperuste_id") AS min FROM "${table}"`);
    return Math.min(Number(rows[0]?.min ?? 0), 0) - 1;
}

/** Creates or updates a local unit and replaces its links, groups and osaamiset with the input. */
async function saveLocalUnit(tx: Tx, unitId: number | null, input: LocalUnitInput) {
    const qualifications = await tx.qualification.count({ where: { id: { in: input.qualificationIds } } });
    if (qualifications !== input.qualificationIds.length) throw new HttpError(400, "Osa valituista perusteista puuttuu.");

    let id: number;
    if (unitId === null) {
        id = await nextNegativeId(tx, "qualification_units");
        await tx.qualificationUnit.create({
            data: { id, name: input.name, scope: input.scope, isLocal: true, qualificationId: input.qualificationIds[0] },
        });
    } else {
        const unit = await tx.qualificationUnit.findUnique({ where: { id: unitId } });
        if (!unit) throw new HttpError(404, "Tutkinnon osaa ei löytynyt.");
        if (!unit.isLocal) throw new HttpError(400, "Vain paikallisia tutkinnon osia voi muokata; muut tulevat ePerusteista.");
        id = unitId;
        await tx.qualificationUnit.update({ where: { id }, data: { name: input.name, scope: input.scope } });
    }

    // Perusteet the unit belongs to; a local unit is never mandatory.
    await tx.qualificationUnitInQualification.deleteMany({
        where: { qualificationUnitId: id, qualificationId: { notIn: input.qualificationIds } },
    });
    for (const qualificationId of input.qualificationIds) {
        await tx.qualificationUnitInQualification.upsert({
            where: { qualificationId_qualificationUnitId: { qualificationId, qualificationUnitId: id } },
            create: { qualificationId, qualificationUnitId: id, scope: input.scope, isMandatory: false, isAdded: true },
            update: { scope: input.scope, isAdded: true },
        });
    }

    const existingGroups = await tx.qualificationCompetenceRequirements.findMany({
        where: { qualificationUnitId: id },
        include: { requirements: true },
    });
    const existingGroupIds = new Set(existingGroups.map(g => g.id));
    const existingRequirementIds = new Set(existingGroups.flatMap(g => g.requirements.map(r => r.requirementId)));
    for (const group of input.groups) {
        if (group.id !== null && !existingGroupIds.has(group.id)) throw new HttpError(400, "Osaamisryhmä ei kuulu tähän tutkinnon osaan.");
        for (const r of group.requirements) {
            if (r.id !== null && !existingRequirementIds.has(r.id)) throw new HttpError(400, "Ammattitaitovaatimus ei kuulu tähän tutkinnon osaan.");
        }
    }

    // Groups: keep the given ones, create new ones, remove the rest (their placements cascade).
    const keptGroupIds = input.groups.map(g => g.id).filter((gid): gid is number => gid !== null);
    await tx.qualificationCompetenceRequirements.deleteMany({ where: { qualificationUnitId: id, id: { notIn: keptGroupIds } } });
    await tx.competenceRequirementInGroup.deleteMany({ where: { groupId: { in: keptGroupIds } } });

    let nextGroupKey = Math.min(0, ...existingGroups.map(g => g.ePerusteetId)) - 1;
    let nextRequirementId = await nextNegativeId(tx, "qualification_competence_requirement");
    const keptRequirementIds = new Set<number>();

    for (const [groupIndex, group] of input.groups.entries()) {
        const groupId = group.id !== null
            ? (await tx.qualificationCompetenceRequirements.update({ where: { id: group.id }, data: { title: group.title, orderIndex: groupIndex } })).id
            : (await tx.qualificationCompetenceRequirements.create({
                data: { qualificationUnitId: id, ePerusteetId: nextGroupKey--, title: group.title, orderIndex: groupIndex },
            })).id;

        for (const [orderIndex, r] of group.requirements.entries()) {
            let requirementId = r.id;
            if (requirementId !== null && keptRequirementIds.has(requirementId)) requirementId = null; // listed twice: copy
            if (requirementId === null) {
                requirementId = nextRequirementId--;
                await tx.qualificationCompetenceRequirement.create({ data: { id: requirementId, description: r.description } });
            } else {
                await tx.qualificationCompetenceRequirement.update({ where: { id: requirementId }, data: { description: r.description } });
            }
            keptRequirementIds.add(requirementId);
            await tx.competenceRequirementInGroup.create({ data: { groupId, requirementId, orderIndex } });
        }
    }

    // Removed osaamiset are deleted with their project links.
    const removed = [...existingRequirementIds].filter(rid => rid < 0 && !keptRequirementIds.has(rid));
    if (removed.length) await tx.qualificationCompetenceRequirement.deleteMany({ where: { id: { in: removed } } });

    return tx.qualificationUnit.findUnique({ where: { id } });
}

router.post("/", async (req, res, next) => {
    try {
        const input = parseInput(req.body);
        const unit = await prisma.$transaction(tx => saveLocalUnit(tx, null, input));
        res.json({ status: 200, success: true, unit });
    } catch (error) {
        next(error);
    }
});

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const input = parseInput(req.body);
        const unit = await prisma.$transaction(tx => saveLocalUnit(tx, req.id, input));
        res.json({ status: 200, success: true, unit });
    } catch (error) {
        next(error);
    }
});

// Deletes a local unit that is not in use.
router.delete("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        await prisma.$transaction(async tx => {
            const unit = await tx.qualificationUnit.findUnique({
                where: { id: req.id },
                include: { _count: { select: { assignedQualificationUnitsForStudents: true, qualificationUnitParts: true, internships: true, teachingTeacher: true } } },
            });
            if (!unit) throw new HttpError(404, "Tutkinnon osaa ei löytynyt.");
            if (!unit.isLocal) throw new HttpError(400, "Vain paikallisia tutkinnon osia voi poistaa.");

            const uses = [
                unit._count.assignedQualificationUnitsForStudents && `${unit._count.assignedQualificationUnitsForStudents} opiskelijalla`,
                unit._count.qualificationUnitParts && `${unit._count.qualificationUnitParts} teemassa`,
                unit._count.internships && `${unit._count.internships} harjoittelujaksossa`,
                unit._count.teachingTeacher && `${unit._count.teachingTeacher} opettajan opetettavana`,
            ].filter(Boolean);
            if (uses.length) {
                throw new HttpError(400, `Tutkinnon osaa ei voi poistaa, koska se on käytössä (${uses.join(", ")}). Voit poistaa sen käytöstä, jolloin sitä ei enää tarjota valittavaksi.`);
            }

            const groups = await tx.qualificationCompetenceRequirements.findMany({ where: { qualificationUnitId: req.id }, include: { requirements: true } });
            const requirementIds = groups.flatMap(g => g.requirements.map(r => r.requirementId)).filter(rid => rid < 0);
            await tx.qualificationCompetenceRequirements.deleteMany({ where: { qualificationUnitId: req.id } });
            await tx.qualificationCompetenceRequirement.deleteMany({ where: { id: { in: requirementIds } } });
            await tx.qualificationUnit.delete({ where: { id: req.id } });
        });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export const LocalUnitsRouter = router;
