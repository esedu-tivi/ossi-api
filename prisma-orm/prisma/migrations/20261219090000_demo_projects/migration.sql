-- AlterEnum
ALTER TYPE "enum_project_type" ADD VALUE 'DEMO';

-- AlterEnum
ALTER TYPE "AdvisorAlertKind" ADD VALUE 'DEMO_DEADLINE';

-- AlterTable
ALTER TABLE "advisor_alerts" ADD COLUMN     "deadline" DATE,
ADD COLUMN     "project_id" INTEGER;

-- AddForeignKey
ALTER TABLE "advisor_alerts" ADD CONSTRAINT "advisor_alerts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "qualification_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
