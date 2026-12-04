-- CreateTable
CREATE TABLE "new_user_announcements" (
    "user_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notified_at" TIMESTAMPTZ(6),
    "digested_at" TIMESTAMPTZ(6),

    CONSTRAINT "new_user_announcements_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "new_user_announcements" ADD CONSTRAINT "new_user_announcements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

