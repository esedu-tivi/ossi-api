-- Teachers' roles and approval of new staff (issue #75).
CREATE TYPE "enum_teacher_role" AS ENUM ('ADMIN', 'TEACHER', 'COUNSELOR', 'PENDING');

-- A new staff member waits for approval.
ALTER TABLE "teachers" ADD COLUMN "role" "enum_teacher_role" NOT NULL DEFAULT 'PENDING';

-- The teachers so far keep all they could do.
UPDATE "teachers" SET "role" = 'ADMIN';
