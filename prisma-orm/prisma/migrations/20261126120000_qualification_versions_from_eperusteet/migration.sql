-- Support several ePerusteet peruste versions per qualification and several
-- assigned qualification units per student.

-- Rows without a unit carry no information and would block the NOT NULL change.
DELETE FROM "assigned_qualification_units_for_students" WHERE "qualification_unit_id" IS NULL;

-- AlterTable
ALTER TABLE "assigned_qualification_units_for_students" DROP CONSTRAINT "assigned_qualification_units_for_students_pkey",
ALTER COLUMN "qualification_unit_id" SET NOT NULL,
ADD CONSTRAINT "assigned_qualification_units_for_students_pkey" PRIMARY KEY ("student_id", "qualification_unit_id");

-- AlterTable
ALTER TABLE "qualifications" ADD COLUMN     "diaarinumero" VARCHAR(64),
ADD COLUMN     "education_code" VARCHAR(16),
ADD COLUMN     "eperusteet_published_at" TIMESTAMPTZ(6),
ADD COLUMN     "synced_at" TIMESTAMPTZ(6),
ADD COLUMN     "transition_ends_at" TIMESTAMPTZ(6),
ADD COLUMN     "valid_from" TIMESTAMPTZ(6),
ADD COLUMN     "valid_until" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "qualification_units_in_qualifications" (
    "qualification_id" INTEGER NOT NULL,
    "qualification_unit_id" INTEGER NOT NULL,
    "scope" INTEGER,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "qualification_units_in_qualifications_pkey" PRIMARY KEY ("qualification_id","qualification_unit_id")
);

-- CreateIndex
CREATE INDEX "qualification_units_in_qualifications_qualification_unit_id_idx" ON "qualification_units_in_qualifications"("qualification_unit_id");

-- CreateIndex
CREATE INDEX "qualifications_education_code_idx" ON "qualifications"("education_code");

-- AddForeignKey
ALTER TABLE "qualification_units_in_qualifications" ADD CONSTRAINT "qualification_units_in_qualifications_qualification_id_fkey" FOREIGN KEY ("qualification_id") REFERENCES "qualifications"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qualification_units_in_qualifications" ADD CONSTRAINT "qualification_units_in_qualifications_qualification_unit_i_fkey" FOREIGN KEY ("qualification_unit_id") REFERENCES "qualification_units"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: existing units belong to the peruste they were imported from.
-- The ePerusteet sync fills in scope, mandatoriness and validity dates.
INSERT INTO "qualification_units_in_qualifications" ("qualification_id", "qualification_unit_id", "scope")
SELECT u."qualification_id", u."eperuste_id", u."scope"
FROM "qualification_units" u
JOIN "qualifications" q ON q."eperuste_id" = u."qualification_id"
ON CONFLICT DO NOTHING;
