-- AlterTable
ALTER TABLE "qualification_projects" ADD COLUMN     "external_key_created_at" TIMESTAMPTZ(6),
ADD COLUMN     "external_key_hash" TEXT,
ADD COLUMN     "external_key_hint" TEXT;

-- CreateTable
CREATE TABLE "external_results" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "student_email" VARCHAR(128),
    "student_id" INTEGER,
    "passed" BOOLEAN,
    "score" DOUBLE PRECISION,
    "details" TEXT,
    "url" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "external_results_project_id_created_at_idx" ON "external_results"("project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "qualification_projects_external_key_hash_key" ON "qualification_projects"("external_key_hash");

-- AddForeignKey
ALTER TABLE "external_results" ADD CONSTRAINT "external_results_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "qualification_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

