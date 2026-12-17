// Sending email from OSSI. In production the mail goes through Esedu's mail connector (Office
// 365): SMTP without a user name, the server recognised by its address, so SMTP_USER and
// SMTP_PASS are optional. Without SMTP_HOST no email is sent; the caller goes on without it.
//
//   SMTP_HOST   e.g. esedu-fi.mail.protection.outlook.com
//   SMTP_PORT   25 (connector, STARTTLS), 587 (STARTTLS) or 465 (TLS)
//   SMTP_USER, SMTP_PASS   only for a server that needs a login
//   SMTP_FROM   the sender, e.g. "OSSI <ossi@esedu.fi>"

import nodemailer from "nodemailer";

export interface Mail {
    to: string[]
    subject: string
    text: string
    html: string
}

export type SendMail = (mail: Mail) => Promise<boolean>;

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

export const isMailConfigured = () => Boolean(process.env.SMTP_HOST);

/** Sends the mail; false when email is not configured or there is no recipient. */
export const sendMail: SendMail = async mail => {
    // The reserved .invalid domain (e.g. the mallioppilaat) never gets mail.
    mail = { ...mail, to: mail.to.filter(address => !address.trim().toLowerCase().endsWith(".invalid")) };
    if (!isMailConfigured() || mail.to.length === 0) return false;
    if (!transporter) {
        const port = Number(process.env.SMTP_PORT || 25);
        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}),
        });
    }
    await transporter.sendMail({ from: process.env.SMTP_FROM || "OSSI <no-reply@esedu.fi>", ...mail, to: mail.to.join(", ") });
    return true;
};

export const escapeHtml = (text: string) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
