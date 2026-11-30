import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePeruste } from "../src/eperusteet/parser.js";

// Minimal peruste with the same structure as ePerusteet's external API.
const unit = (id: number, nimi: string, extra: Record<string, unknown> = {}) => ({
    id, nimi: { fi: nimi }, tyyppi: "normaali", laajuus: 99, ...extra,
});
const leaf = (viite: number, pakollinen: boolean) => ({ _tutkinnonOsaViite: String(viite), pakollinen });

const peruste = {
    id: 1000,
    nimi: { fi: "Testialan perustutkinto" },
    diaarinumero: "OPH-1-2025",
    voimassaoloAlkaa: Date.UTC(2026, 6, 31, 21),
    voimassaoloLoppuu: null,
    siirtymaPaattyy: null,
    koulutukset: [{ koulutuskoodiArvo: "399999" }],
    tutkintonimikkeet: [
        { id: 501, tutkintonimikeArvo: "10001", nimi: { fi: "Asentaja" } },
        { id: 502, tutkintonimikeArvo: "10002", nimi: { fi: "Kehittäjä" } },
    ],
    tutkinnonOsat: [
        unit(1, "Yhteinen pakollinen", {
            ammattitaitovaatimukset2019: {
                kohdealueet: [{
                    kuvaus: { _id: "9001", fi: "Opiskelija osaa" },
                    vaatimukset: [
                        { koodi: { id: 7001 }, vaatimus: { fi: "toimia" } },
                        { koodi: null, vaatimus: { fi: "vapaa teksti ilman koodia" } },
                    ],
                }],
            },
        }),
        unit(2, "Asentajan pakollinen"),
        unit(3, "Osaamisalan pakollinen"),
        unit(4, "Valinnainen"),
        { id: 5, nimi: { fi: "Viestintä (YTO)" }, tyyppi: "reformi_tutke2" },
    ],
    suoritustavat: [{
        suoritustapakoodi: "reformi",
        tutkinnonOsaViitteet: [
            { id: 11, _tutkinnonOsa: "1", laajuus: 45 },
            { id: 12, _tutkinnonOsa: "2", laajuus: 30 },
            { id: 13, _tutkinnonOsa: "3", laajuus: 25 },
            { id: 14, _tutkinnonOsa: "4", laajuus: 15 },
            { id: 15, _tutkinnonOsa: "5", laajuus: 11 },
        ],
        rakenne: {
            osat: [
                {
                    nimi: { fi: "Ammatilliset tutkinnon osat" }, rooli: "määritelty",
                    osat: [
                        { nimi: { fi: "Pakolliset" }, rooli: "määritelty", osat: [leaf(11, true)] },
                        { rooli: "tutkintonimike", tutkintonimike: { arvo: "10001" }, osat: [{ osat: [leaf(12, true)] }] },
                        { rooli: "osaamisala", osaamisala: { osaamisalakoodiArvo: "2000" }, osat: [leaf(13, true)] },
                        { nimi: { fi: "Valinnaiset" }, rooli: "määritelty", osat: [leaf(14, false)] },
                    ],
                },
                { nimi: { fi: "Yhteiset tutkinnon osat" }, rooli: "vieras", osat: [leaf(15, true)] },
            ],
        },
    }],
};

test("parses qualification metadata", () => {
    const { qualification } = parsePeruste(peruste);

    assert.equal(qualification.id, 1000);
    assert.equal(qualification.name, "Testialan perustutkinto");
    assert.equal(qualification.educationCode, "399999");
    assert.equal(qualification.diaarinumero, "OPH-1-2025");
    assert.equal(qualification.validFrom?.toISOString(), "2026-07-31T21:00:00.000Z");
    assert.equal(qualification.validUntil, null);
});

test("imports vocational units only, with the peruste-specific scope", () => {
    const { units } = parsePeruste(peruste);

    assert.deepEqual(units.map(u => u.id), [1, 2, 3, 4]);
    assert.equal(units.find(u => u.id === 1)?.scope, 45);
});

test("marks only units mandatory for every student as mandatory", () => {
    const { units } = parsePeruste(peruste);

    // 2 is mandatory only for one tutkintonimike, 3 only for one osaamisala.
    assert.deepEqual(units.filter(u => u.isMandatory).map(u => u.id), [1]);
});

test("links title-specific mandatory units by tutkintonimike code", () => {
    const { titles, titleMandatoryUnits } = parsePeruste(peruste);

    assert.deepEqual(titles.map(t => t.id), [501, 502]);
    assert.deepEqual(titleMandatoryUnits, [{ titleId: 501, unitId: 2 }]);
});

test("imports competence requirements and skips ones without a code", () => {
    const { competenceRequirementGroups, competenceRequirements, competenceRequirementPlacements, warnings } = parsePeruste(peruste);

    assert.deepEqual(competenceRequirementGroups, [{ ePerusteetId: 9001, qualificationUnitId: 1, title: "Opiskelija osaa", orderIndex: 0 }]);
    assert.deepEqual(competenceRequirements, [{ id: 7001, description: "toimia" }]);
    assert.deepEqual(competenceRequirementPlacements, [{ qualificationUnitId: 1, groupEPerusteetId: 9001, requirementId: 7001, orderIndex: 0 }]);
    assert.ok(warnings.some(w => w.includes("no koodi id")));
    assert.ok(warnings.some(w => w.includes("no structured ammattitaitovaatimukset")));
});

test("keeps groups and osaamiset that ePerusteet reuses in several units", () => {
    const areas = {
        kohdealueet: [
            { kuvaus: { _id: "9001", fi: "Ryhmä A" }, vaatimukset: [{ koodi: { id: 7001 }, vaatimus: { fi: "toimia" } }] },
            { kuvaus: { _id: "9002", fi: "Ryhmä B" }, vaatimukset: [
                { koodi: { id: 7003 }, vaatimus: { fi: "kolmas" } },
                { koodi: { id: 7002 }, vaatimus: { fi: "toinen" } },
            ] },
        ],
    };
    const { competenceRequirementGroups, competenceRequirements, competenceRequirementPlacements } = parsePeruste({
        ...peruste,
        tutkinnonOsat: [unit(1, "Vanha", { ammattitaitovaatimukset2019: areas }), unit(2, "Uusi", { ammattitaitovaatimukset2019: areas })],
    });

    assert.deepEqual(competenceRequirementGroups.map(g => [g.qualificationUnitId, g.ePerusteetId, g.orderIndex]),
        [[1, 9001, 0], [1, 9002, 1], [2, 9001, 0], [2, 9002, 1]]);
    assert.deepEqual(competenceRequirements.map(r => r.id), [7001, 7003, 7002]);
    assert.deepEqual(competenceRequirementPlacements.filter(p => p.qualificationUnitId === 2).map(p => [p.requirementId, p.orderIndex]),
        [[7001, 0], [7003, 0], [7002, 1]]);
});

test("truncates names to the database column size", () => {
    const longName = "x".repeat(300);
    const { units } = parsePeruste({ ...peruste, tutkinnonOsat: [unit(1, longName)] });

    assert.equal(units[0].name.length, 128);
});
