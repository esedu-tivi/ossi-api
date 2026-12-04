-- CreateEnum
CREATE TYPE "enum_quiz_question_type" AS ENUM ('CHOICE', 'OPEN');

-- AlterTable
ALTER TABLE "quiz_questions" ADD COLUMN     "type" "enum_quiz_question_type" NOT NULL DEFAULT 'CHOICE';

-- CreateTable
CREATE TABLE "test_unlocks" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "student_id" INTEGER,
    "group_id" INTEGER,
    "unlocked_by_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_unlocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "test_unlocks_project_id_student_id_key" ON "test_unlocks"("project_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "test_unlocks_project_id_group_id_key" ON "test_unlocks"("project_id", "group_id");

-- AddForeignKey
ALTER TABLE "test_unlocks" ADD CONSTRAINT "test_unlocks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "qualification_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_unlocks" ADD CONSTRAINT "test_unlocks_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_unlocks" ADD CONSTRAINT "test_unlocks_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "StudentGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

