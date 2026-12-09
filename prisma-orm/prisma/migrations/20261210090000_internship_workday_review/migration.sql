-- CreateEnum
CREATE TYPE "workday_review_status" AS ENUM ('APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "student_worktime_tracker" ADD COLUMN     "review_status" "workday_review_status",
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN     "reviewed_by_id" INTEGER;

-- AddForeignKey
ALTER TABLE "student_worktime_tracker" ADD CONSTRAINT "student_worktime_tracker_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
