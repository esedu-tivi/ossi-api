-- Palaute: feedback and bug reports from users; an admin makes GitHub issues of them.
-- CreateEnum
CREATE TYPE "feedback_kind" AS ENUM ('BUG', 'IDEA', 'OTHER');

-- CreateEnum
CREATE TYPE "feedback_status" AS ENUM ('NEW', 'ISSUE_CREATED', 'CLOSED');

-- CreateTable
CREATE TABLE "feedback" (
    "id" SERIAL NOT NULL,
    "kind" "feedback_kind" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "page_path" VARCHAR(500),
    "user_agent" VARCHAR(500),
    "status" "feedback_status" NOT NULL DEFAULT 'NEW',
    "sender_id" INTEGER,
    "issue_number" INTEGER,
    "issue_url" VARCHAR(500),
    "handled_by_id" INTEGER,
    "handled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "feedback_status_created_at_idx" ON "feedback"("status", "created_at");

-- AddForeignKey
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

