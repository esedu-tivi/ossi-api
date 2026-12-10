-- CreateEnum
CREATE TYPE "AdvisorAlertKind" AS ENUM ('INACTIVE', 'HOKS_DUE');

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "advisor_assigned_at" TIMESTAMPTZ(6),
ADD COLUMN     "advisor_id" INTEGER,
ADD COLUMN     "inactivity_alert_days" INTEGER DEFAULT 14;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "last_login_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "hoks_discussions" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "recorded_by_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hoks_discussions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advisor_alerts" (
    "id" SERIAL NOT NULL,
    "advisor_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "kind" "AdvisorAlertKind" NOT NULL,
    "days" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notified_at" TIMESTAMPTZ(6),
    "emailed_at" TIMESTAMPTZ(6),

    CONSTRAINT "advisor_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hoks_discussions_student_id_date_idx" ON "hoks_discussions"("student_id", "date");

-- CreateIndex
CREATE INDEX "advisor_alerts_advisor_id_emailed_at_idx" ON "advisor_alerts"("advisor_id", "emailed_at");

-- CreateIndex
CREATE INDEX "advisor_alerts_student_id_kind_created_at_idx" ON "advisor_alerts"("student_id", "kind", "created_at");

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_advisor_id_fkey" FOREIGN KEY ("advisor_id") REFERENCES "teachers"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hoks_discussions" ADD CONSTRAINT "hoks_discussions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hoks_discussions" ADD CONSTRAINT "hoks_discussions_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisor_alerts" ADD CONSTRAINT "advisor_alerts_advisor_id_fkey" FOREIGN KEY ("advisor_id") REFERENCES "teachers"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisor_alerts" ADD CONSTRAINT "advisor_alerts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The latest login of each user so far, from the activity log (kept for a year).
UPDATE "users" AS u
SET "last_login_at" = l."last"
FROM (
    SELECT "user_id", MAX("created_at") AS "last"
    FROM "activity_log"
    WHERE "action" IN ('LOGIN', 'FIRST_LOGIN') AND "user_id" IS NOT NULL
    GROUP BY "user_id"
) AS l
WHERE l."user_id" = u."id";
