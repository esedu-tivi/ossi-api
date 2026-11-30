-- Teachers can take a unit out of use (not offered here); it is then hidden when choosing units.
ALTER TABLE "qualification_units" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;
