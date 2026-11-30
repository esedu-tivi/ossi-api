-- Osaamiset (ammattitaitovaatimukset) from ePerusteet:
--  * a project can develop many osaamiset and an osaaminen can belong to many
--    projects (before, an osaaminen could be linked to one project only),
--  * ePerusteet reuses group and requirement ids between units, so groups get
--    their own id per unit and requirements are linked to groups via a join table.

-- 1. Project links: from the one-to-many column to the join table.
INSERT INTO "competence_requirements_in_projects" ("qualification_project_id", "qualification_competence_requirement_id")
SELECT "qualificationProjectId", "eperuste_id"
FROM "qualification_competence_requirement"
WHERE "qualificationProjectId" IS NOT NULL
ON CONFLICT DO NOTHING;

-- The join table had no foreign keys; drop rows that point nowhere.
DELETE FROM "competence_requirements_in_projects" c
WHERE NOT EXISTS (SELECT 1 FROM "qualification_projects" p WHERE p."id" = c."qualification_project_id")
   OR NOT EXISTS (SELECT 1 FROM "qualification_competence_requirement" r WHERE r."eperuste_id" = c."qualification_competence_requirement_id");

CREATE INDEX "competence_requirements_in_projects_qualification_competenc_idx" ON "competence_requirements_in_projects"("qualification_competence_requirement_id");

ALTER TABLE "competence_requirements_in_projects" ADD CONSTRAINT "competence_requirements_in_projects_qualification_project__fkey" FOREIGN KEY ("qualification_project_id") REFERENCES "qualification_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "competence_requirements_in_projects" ADD CONSTRAINT "competence_requirements_in_projects_qualification_competen_fkey" FOREIGN KEY ("qualification_competence_requirement_id") REFERENCES "qualification_competence_requirement"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Groups: own id, unique per unit, ordered.
ALTER TABLE "qualification_competence_requirement" DROP CONSTRAINT "qualification_competence_requirement_group_id_fkey";
ALTER TABLE "qualification_competence_requirement" DROP CONSTRAINT "qualification_competence_requirement_qualificationProjectI_fkey";

DELETE FROM "qualification_competence_requirements" WHERE "qualification_unit_id" IS NULL;

ALTER TABLE "qualification_competence_requirements" DROP CONSTRAINT "qualification_competence_requirements_pkey",
ADD COLUMN "id" SERIAL NOT NULL,
ADD COLUMN "order_index" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "qualification_unit_id" SET NOT NULL,
ADD CONSTRAINT "qualification_competence_requirements_pkey" PRIMARY KEY ("id");

CREATE UNIQUE INDEX "qualification_competence_requirements_qualification_unit_id_key" ON "qualification_competence_requirements"("qualification_unit_id", "eperuste_id");

-- 3. Requirements in groups.
CREATE TABLE "competence_requirements_in_groups" (
    "group_id" INTEGER NOT NULL,
    "requirement_id" INTEGER NOT NULL,
    "order_index" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "competence_requirements_in_groups_pkey" PRIMARY KEY ("group_id","requirement_id")
);

INSERT INTO "competence_requirements_in_groups" ("group_id", "requirement_id")
SELECT g."id", r."eperuste_id"
FROM "qualification_competence_requirement" r
JOIN "qualification_competence_requirements" g ON g."eperuste_id" = r."group_id";

CREATE INDEX "competence_requirements_in_groups_requirement_id_idx" ON "competence_requirements_in_groups"("requirement_id");

ALTER TABLE "competence_requirements_in_groups" ADD CONSTRAINT "competence_requirements_in_groups_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "qualification_competence_requirements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "competence_requirements_in_groups" ADD CONSTRAINT "competence_requirements_in_groups_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "qualification_competence_requirement"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "qualification_competence_requirement" DROP COLUMN "group_id",
DROP COLUMN "qualificationProjectId";

-- 4. Re-import all perusteet on the next sync so that groups missing because of
--    the reused ids are added and the ePerusteet order is stored.
UPDATE "qualifications" SET "eperusteet_published_at" = NULL;
