-- Removes Sähkö- ja automaatioalan perustutkinto (koulutuskoodi 351407): it is no
-- longer imported from ePerusteet (EPERUSTEET_EDUCATION_CODES).
--
-- Units shared with other qualifications (e.g. Huippuosaajana toimiminen) are kept,
-- and so are units that are in use (students, themes, internships, teachers).
-- Data only; no schema changes.

DO $$
DECLARE
    students_count integer;
BEGIN
    SELECT count(*) INTO students_count
    FROM "students" s
    WHERE s."qualification_id" IN (SELECT "eperuste_id" FROM "qualifications" WHERE "education_code" = '351407')
       OR s."qualification_title_id" IN (
            SELECT t."eperuste_id" FROM "qualification_titles" t
            JOIN "qualifications" q ON q."eperuste_id" = t."qualification_id"
            WHERE q."education_code" = '351407');
    IF students_count > 0 THEN
        RAISE EXCEPTION 'Sähkö- ja automaatioalan perustutkinnolla on % opiskelijaa. Vaihda heille ensin toinen tutkinto.', students_count;
    END IF;
END $$;

CREATE TEMP TABLE "removed_qualifications" AS
SELECT "eperuste_id" AS "id" FROM "qualifications" WHERE "education_code" = '351407';

CREATE TEMP TABLE "removed_titles" AS
SELECT "eperuste_id" AS "id" FROM "qualification_titles"
WHERE "qualification_id" IN (SELECT "id" FROM "removed_qualifications");

-- Units only in the removed perusteet and not used anywhere.
CREATE TEMP TABLE "removed_units" AS
SELECT DISTINCT uq."qualification_unit_id" AS "id"
FROM "qualification_units_in_qualifications" uq
WHERE uq."qualification_id" IN (SELECT "id" FROM "removed_qualifications")
  AND NOT EXISTS (SELECT 1 FROM "qualification_units_in_qualifications" o
                  WHERE o."qualification_unit_id" = uq."qualification_unit_id"
                    AND o."qualification_id" NOT IN (SELECT "id" FROM "removed_qualifications"))
  AND NOT EXISTS (SELECT 1 FROM "assigned_qualification_units_for_students" a WHERE a."qualification_unit_id" = uq."qualification_unit_id")
  AND NOT EXISTS (SELECT 1 FROM "qualification_unit_parts" p WHERE p."qualification_unit_id" = uq."qualification_unit_id")
  AND NOT EXISTS (SELECT 1 FROM "Internship" i WHERE i."qualificationUnitId" = uq."qualification_unit_id")
  AND NOT EXISTS (SELECT 1 FROM "_QualificationUnitToTeacher" t WHERE t."A" = uq."qualification_unit_id");

-- Teachers' qualification choices pointing to the removed ones (no foreign keys).
UPDATE "teachers" SET "teachingQualificationId" = NULL
WHERE "teachingQualificationId" IN (SELECT "id" FROM "removed_qualifications");
UPDATE "teachers" SET "teachingQualificationTitleId" = NULL
WHERE "teachingQualificationTitleId" IN (SELECT "id" FROM "removed_titles");

-- Titles and perusteet (units_in_qualifications is removed by cascade).
DELETE FROM "mandatory_qualification_units_for_title" WHERE "title_id" IN (SELECT "id" FROM "removed_titles");
DELETE FROM "qualification_titles" WHERE "eperuste_id" IN (SELECT "id" FROM "removed_titles");
DELETE FROM "qualifications" WHERE "eperuste_id" IN (SELECT "id" FROM "removed_qualifications");

-- Units and their osaamisryhmät (placements are removed by cascade).
DELETE FROM "mandatory_qualification_units_for_title" WHERE "unit_id" IN (SELECT "id" FROM "removed_units");
DELETE FROM "qualification_competence_requirements" WHERE "qualification_unit_id" IN (SELECT "id" FROM "removed_units");
DELETE FROM "qualification_units" WHERE "eperuste_id" IN (SELECT "id" FROM "removed_units");

-- Osaamiset no longer in any unit or project.
DELETE FROM "qualification_competence_requirement" r
WHERE NOT EXISTS (SELECT 1 FROM "competence_requirements_in_groups" g WHERE g."requirement_id" = r."eperuste_id")
  AND NOT EXISTS (SELECT 1 FROM "competence_requirements_in_projects" p WHERE p."qualification_competence_requirement_id" = r."eperuste_id");

-- Kept units first imported from a removed peruste: point them to a remaining one.
UPDATE "qualification_units" u
SET "qualification_id" = (SELECT max(uq."qualification_id") FROM "qualification_units_in_qualifications" uq
                          WHERE uq."qualification_unit_id" = u."eperuste_id")
WHERE u."qualification_id" IN (SELECT "id" FROM "removed_qualifications");

DROP TABLE "removed_units";
DROP TABLE "removed_titles";
DROP TABLE "removed_qualifications";
