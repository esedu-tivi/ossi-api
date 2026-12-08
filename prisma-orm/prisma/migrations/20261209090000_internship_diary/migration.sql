-- AlterTable
ALTER TABLE "student_worktime_tracker" ADD COLUMN "internship_id" INTEGER;

-- CreateTable
CREATE TABLE "internship_diary_comments" (
    "id" SERIAL NOT NULL,
    "entry_id" INTEGER NOT NULL,
    "author_id" INTEGER,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "internship_diary_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_worktime_tracker_internship_id_start_date_idx" ON "student_worktime_tracker"("internship_id", "start_date");

-- CreateIndex
CREATE INDEX "internship_diary_comments_entry_id_idx" ON "internship_diary_comments"("entry_id");

-- AddForeignKey
ALTER TABLE "student_worktime_tracker" ADD CONSTRAINT "student_worktime_tracker_internship_id_fkey" FOREIGN KEY ("internship_id") REFERENCES "Internship"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internship_diary_comments" ADD CONSTRAINT "internship_diary_comments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "student_worktime_tracker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internship_diary_comments" ADD CONSTRAINT "internship_diary_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
