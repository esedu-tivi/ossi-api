-- When a student project was returned and reviewed, and by which teacher (issue #58).
ALTER TABLE "assigned_projects_for_students" ADD COLUMN "returned_at" TIMESTAMPTZ(6),
ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN "reviewed_by_id" INTEGER;

ALTER TABLE "assigned_projects_for_students" ADD CONSTRAINT "assigned_projects_for_students_reviewed_by_id_fkey"
FOREIGN KEY ("reviewed_by_id") REFERENCES "teachers"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;
