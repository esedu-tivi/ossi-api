// A user's profile (UserProfile): checking what the user writes, and who sees whose profile.
// Links are http(s) only, so that a profile cannot carry e.g. a javascript: link. The free
// text is HTML, sanitized by the user interface when shown.

import { HttpError } from "../classes/HttpError.js";
import type { Requester } from "./requester.js";

export const PROFILE_LIMITS = { url: 500, contactInfo: 1000, phone: 30, about: 20_000 } as const;

export interface ProfileFields {
    about?: string | null;
    contactInfo?: string | null;
    phone?: string | null;
    bookingUrl?: string | null;
    githubUrl?: string | null;
    websiteUrl?: string | null;
}

const text = (value: unknown, field: string): string | null => {
    if (value === null || value === undefined) return null;
    if (typeof value !== "string") throw new HttpError(400, `${field} pitää olla tekstiä.`);
    return value.trim() || null;
};

/** An http(s) address; "example.com" becomes "https://example.com". */
export function profileUrl(value: unknown, label: string): string | null {
    const raw = text(value, label);
    if (!raw) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    let url: URL;
    try {
        url = new URL(withScheme);
    } catch {
        throw new HttpError(400, `${label}: virheellinen osoite.`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new HttpError(400, `${label}: osoitteen pitää alkaa https:// tai http://.`);
    if (!url.hostname.includes(".")) throw new HttpError(400, `${label}: virheellinen osoite.`);
    if (url.href.length > PROFILE_LIMITS.url) throw new HttpError(400, `${label}: osoite on liian pitkä.`);
    return url.href;
}

/**
 * A phone number as written, its spaces tidied: digits, spaces, "+", "-" and parentheses, with
 * 5–15 digits, e.g. "040 123 4567" or "+358 40 123 4567".
 */
export function phoneNumber(value: unknown): string | null {
    const raw = text(value, "Puhelinnumero");
    if (!raw) return null;
    const phone = raw.replace(/\s+/g, " ");
    const digits = phone.replace(/\D/g, "").length;
    if (!/^\+?[\d\s()-]+$/.test(phone) || digits < 5 || digits > 15 || phone.length > PROFILE_LIMITS.phone) {
        throw new HttpError(400, "Puhelinnumero: anna numero, esimerkiksi 040 123 4567 tai +358 40 123 4567.");
    }
    return phone;
}

/** A GitHub address, or a GitHub user name made one. */
export function githubUrl(value: unknown): string | null {
    const raw = text(value, "GitHub");
    if (!raw) return null;
    if (/^@?[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(raw)) return `https://github.com/${raw.replace(/^@/, "")}`;
    const url = profileUrl(raw, "GitHub");
    const host = new URL(url!).hostname;
    if (host !== "github.com" && host !== "www.github.com") throw new HttpError(400, "GitHub: osoitteen pitää olla github.com-osoite.");
    return url;
}

/** HTML of an empty editor counts as no text. */
const isEmptyHtml = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "";

/** The fields given, checked; a field not given is kept as it is. */
export function parseProfile(body: unknown): ProfileFields {
    if (!body || typeof body !== "object") throw new HttpError(400, "Profiilin tiedot puuttuvat.");
    const input = body as Record<string, unknown>;
    const fields: ProfileFields = {};
    if ("about" in input) {
        const about = text(input.about, "Esittely");
        if (about && about.length > PROFILE_LIMITS.about) throw new HttpError(400, "Esittely on liian pitkä.");
        fields.about = about && !isEmptyHtml(about) ? about : null;
    }
    if ("contactInfo" in input) {
        const contactInfo = text(input.contactInfo, "Yhteystiedot");
        if (contactInfo && contactInfo.length > PROFILE_LIMITS.contactInfo) throw new HttpError(400, "Yhteystiedot ovat liian pitkät.");
        fields.contactInfo = contactInfo;
    }
    if ("phone" in input) fields.phone = phoneNumber(input.phone);
    if ("bookingUrl" in input) fields.bookingUrl = profileUrl(input.bookingUrl, "Ajanvarauslinkki");
    if ("websiteUrl" in input) fields.websiteUrl = profileUrl(input.websiteUrl, "Kotisivu");
    if ("githubUrl" in input) fields.githubUrl = githubUrl(input.githubUrl);
    return fields;
}

/**
 * Whether the requester sees the profile of a user: their own, a teacher's (all students and
 * teachers) or a student's (teachers). A request from inside the system sees all.
 */
export function canSeeProfile(requester: Requester | null, user: { id: number; scope: string }) {
    if (!requester) return true;
    if (requester.id === user.id) return true;
    if (user.scope === "TEACHER") return requester.type === "STUDENT" || requester.type === "TEACHER";
    if (user.scope === "STUDENT") return requester.type === "TEACHER";
    return false;
}
