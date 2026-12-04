-- CreateEnum
CREATE TYPE "enum_project_team_status" AS ENUM ('WAITING', 'STARTED');

-- AlterTable
ALTER TABLE "qualification_projects" ADD COLUMN     "group_max" INTEGER NOT NULL DEFAULT 4,
ADD COLUMN     "group_min" INTEGER NOT NULL DEFAULT 2;

-- CreateTable
CREATE TABLE "project_teams" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "status" "enum_project_team_status" NOT NULL DEFAULT 'WAITING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),

    CONSTRAINT "project_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_team_members" (
    "team_id" INTEGER NOT NULL,
    "project_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_team_members_pkey" PRIMARY KEY ("team_id","student_id")
);

-- CreateIndex
CREATE INDEX "project_teams_project_id_idx" ON "project_teams"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_team_members_project_id_student_id_key" ON "project_team_members"("project_id", "student_id");

-- AddForeignKey
ALTER TABLE "project_teams" ADD CONSTRAINT "project_teams_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "qualification_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "project_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

