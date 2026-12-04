import { assertRequiredEnv } from "prisma-orm/validate-env";

// SMTP_USER and SMTP_PASS are optional: Esedu's mail connector (Office 365) sends without a
// login, the server recognised by its address (see utils/sendEmail.ts).

assertRequiredEnv("auth-api", [
    "JWT_SECRET_KEY",
    "MS_CLIENT_ID",
    "MS_TENANT_ID",
    "SMTP_HOST",
    "SMTP_PORT",
    "APP_URL",
]);
