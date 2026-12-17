-- Mallioppilaat: students whose view staff open to show OSSI; nobody can log in as them.
ALTER TABLE "users" ADD COLUMN "is_sample" BOOLEAN NOT NULL DEFAULT false;
