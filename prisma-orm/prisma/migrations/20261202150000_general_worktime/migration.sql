-- General study time: a worktime entry without a project (issue #66).
ALTER TABLE "student_worktime_tracker" ALTER COLUMN "project_id" DROP NOT NULL;

-- The student of an entry, also when it has no project.
ALTER TABLE "student_worktime_tracker" ADD CONSTRAINT "student_worktime_tracker_student_id_fkey"
FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "student_worktime_tracker_student_id_start_date_idx" ON "student_worktime_tracker"("student_id", "start_date");

-- Reminder of open projects without worktime, after this many weekdays (null or 0 = none).
ALTER TABLE "students" ADD COLUMN "worktime_reminder_days" INTEGER DEFAULT 2;
