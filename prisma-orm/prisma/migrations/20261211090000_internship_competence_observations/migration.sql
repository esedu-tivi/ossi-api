-- CreateTable
CREATE TABLE "internship_competence_observations" (
    "id" SERIAL NOT NULL,
    "internship_id" INTEGER NOT NULL,
    "competence_requirement_id" INTEGER NOT NULL,
    "demonstrated" BOOLEAN NOT NULL DEFAULT false,
    "comment" TEXT,
    "author_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "internship_competence_observations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "internship_competence_observations_competence_requirement_i_idx" ON "internship_competence_observations"("competence_requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "internship_competence_observations_internship_id_competence_key" ON "internship_competence_observations"("internship_id", "competence_requirement_id");

-- AddForeignKey
ALTER TABLE "internship_competence_observations" ADD CONSTRAINT "internship_competence_observations_internship_id_fkey" FOREIGN KEY ("internship_id") REFERENCES "Internship"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internship_competence_observations" ADD CONSTRAINT "internship_competence_observations_competence_requirement__fkey" FOREIGN KEY ("competence_requirement_id") REFERENCES "qualification_competence_requirement"("eperuste_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internship_competence_observations" ADD CONSTRAINT "internship_competence_observations_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

