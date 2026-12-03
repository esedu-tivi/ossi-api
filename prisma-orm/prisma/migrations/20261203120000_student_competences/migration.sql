-- Osaamiset acknowledged for students, and whole units acknowledged (issue #61).

-- CreateEnum
CREATE TYPE "enum_competence_method" AS ENUM ('PROJECT', 'RECOGNITION', 'WORKPLACE');

-- CreateTable
CREATE TABLE "student_competences" (
    "student_id" INTEGER NOT NULL,
    "competence_requirement_id" INTEGER NOT NULL,
    "method" "enum_competence_method" NOT NULL,
    "project_id" INTEGER,
    "internship_id" INTEGER,
    "description" TEXT,
    "unit_completion_id" INTEGER,
    "acknowledged_by_id" INTEGER,
    "acknowledged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_competences_pkey" PRIMARY KEY ("student_id","competence_requirement_id")
);

-- CreateTable
CREATE TABLE "student_qualification_unit_completions" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "qualification_unit_id" INTEGER NOT NULL,
    "method" "enum_competence_method" NOT NULL,
    "description" TEXT,
    "internship_id" INTEGER,
    "acknowledged_by_id" INTEGER,
    "acknowledged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_qualification_unit_completions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_competences_competence_requirement_id_idx" ON "student_competences"("competence_requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_qualification_unit_completions_student_id_qualifica_key" ON "student_qualification_unit_completions"("student_id", "qualification_unit_id");

-- AddForeignKey
ALTER TABLE "student_competences" ADD CONSTRAINT "student_competences_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_competences" ADD CONSTRAINT "student_competences_competence_requirement_id_fkey" FOREIGN KEY ("competence_requirement_id") REFERENCES "qualification_competence_requirement"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_competences" ADD CONSTRAINT "student_competences_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "qualification_projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_competences" ADD CONSTRAINT "student_competences_internship_id_fkey" FOREIGN KEY ("internship_id") REFERENCES "Internship"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_competences" ADD CONSTRAINT "student_competences_unit_completion_id_fkey" FOREIGN KEY ("unit_completion_id") REFERENCES "student_qualification_unit_completions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_competences" ADD CONSTRAINT "student_competences_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "teachers"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_qualification_unit_completions" ADD CONSTRAINT "student_qualification_unit_completions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_qualification_unit_completions" ADD CONSTRAINT "student_qualification_unit_completions_qualification_unit__fkey" FOREIGN KEY ("qualification_unit_id") REFERENCES "qualification_units"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_qualification_unit_completions" ADD CONSTRAINT "student_qualification_unit_completions_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "teachers"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

