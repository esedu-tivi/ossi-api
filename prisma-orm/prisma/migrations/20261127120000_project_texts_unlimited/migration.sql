-- Project descriptions and materials are rich text (HTML) and often longer than
-- 1024 characters (e.g. projects imported from the old OSSI). No data changes.
ALTER TABLE "qualification_projects" ALTER COLUMN "description" SET DATA TYPE TEXT,
ALTER COLUMN "materials" SET DATA TYPE TEXT;
