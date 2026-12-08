import crypto from "crypto";

/** A link token for the email and its hash to store. The link is valid for LINK_VALID_MS. */
export function generateMagicLinkToken() {
    const token = crypto.randomBytes(32).toString("base64url"); // user-facing token
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex"); // stored in DB

    return { token, tokenHash };
}
