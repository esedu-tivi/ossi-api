-- Units taken into a qualification from another qualification's peruste.

-- Links added by teachers (local units and units from other qualifications); the
-- ePerusteet sync keeps them.
ALTER TABLE "qualification_units_in_qualifications" ADD COLUMN "is_added" BOOLEAN NOT NULL DEFAULT false;
UPDATE "qualification_units_in_qualifications" SET "is_added" = true
WHERE "qualification_unit_id" IN (SELECT "eperuste_id" FROM "qualification_units" WHERE "is_local");

-- Source peruste of a unit taken from another qualification.
ALTER TABLE "qualification_units" ADD COLUMN "borrowed_from_peruste_id" INTEGER,
ADD COLUMN "borrowed_from_name" VARCHAR(128);
