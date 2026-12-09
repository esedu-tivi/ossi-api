-- CreateTable
CREATE TABLE "job_supervisor_sessions" (
    "id" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "method" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "job_supervisor_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_supervisor_login_codes" (
    "email" VARCHAR(128) NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_supervisor_login_codes_pkey" PRIMARY KEY ("email")
);

-- CreateIndex
CREATE INDEX "job_supervisor_sessions_user_id_idx" ON "job_supervisor_sessions"("user_id");

-- AddForeignKey
ALTER TABLE "job_supervisor_sessions" ADD CONSTRAINT "job_supervisor_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
