-- CreateTable
CREATE TABLE "study_schedules" (
    "student_id" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "start_date" DATE NOT NULL,
    "studies_start_date" DATE,
    "rows" JSONB NOT NULL DEFAULT '[]',
    "breaks" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_id" INTEGER,

    CONSTRAINT "study_schedules_pkey" PRIMARY KEY ("student_id")
);

-- AddForeignKey
ALTER TABLE "study_schedules" ADD CONSTRAINT "study_schedules_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_schedules" ADD CONSTRAINT "study_schedules_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

