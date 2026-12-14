// External services (e.g. the TVP-simulaattori) that users open from OSSI's menu. Admins add them
// in Ylläpito > Ulkoiset palvelut without code changes. Opening one gives the user's browser the
// service's address with a launch token: a JWT signed with OSSI's key (ES256, utils/signing-key.ts),
// living one minute, with a jti for the service to accept it once. Claims: iss "ossi", aud = the
// service's slug, sub = the OSSI user id, name, role (teacher or student) and a student's group.
// The service checks it with OSSI's public key (JWKS or the PEM in the setup instructions).
//
//   GET    /external-services               the user's menu: enabled services for their role
//   POST   /external-services/:slug/launch  { url }: the service's address with a new launch token
//   GET    /external-services/jwks          the public keys (public through the gateway: /api/external/jwks.json)
//   GET    /external-services/all           admin: every service
//   GET    /external-services/setup         admin: what a service needs (issuer, JWKS address, public key)
//   POST   /external-services               admin: add
//   PUT    /external-services/:id           admin: change
//   DELETE /external-services/:id           admin: remove

import express, { type Request } from "express";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import prisma, { Prisma } from "prisma-orm";
import { logActivity } from "prisma-orm/activity";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "../utils/requester.js";
import { activeSigningKey, jwks, publicKeyPem } from "../utils/signing-key.js";

const router = express.Router();

export const LAUNCH_ISSUER = "ossi";
const LIFETIME_S = 60;
const SLUG = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;
const ICON = /^[a-z0-9-]{1,30}$/;

const UPDATER = { select: { id: true, firstName: true, lastName: true } } as const;

/** Who sees a service: students, staff or both. Job supervisors never. */
function visibleTo(type: string | undefined) {
    if (type === "STUDENT") return { forStudents: true };
    if (type === "TEACHER") return { forStaff: true };
    return null;
}

function staffOnly(req: Request) {
    if (getRequester(req)?.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta voi hallita ulkoisia palveluita.");
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** The fields of a service from the request, checked. */
function serviceInput(body: Record<string, unknown> | undefined) {
    const b = body ?? {};
    const slug = text(b.slug, 60).toLowerCase();
    const name = text(b.name, 100);
    const description = text(b.description, 300) || null;
    const launchUrl = text(b.launchUrl, 500);
    const icon = text(b.icon, 30) || "globe";
    if (!SLUG.test(slug)) throw new HttpError(400, "Tunnisteessa saa olla vain pieniä kirjaimia a–z, numeroita ja väliviivoja (3–60 merkkiä).");
    if (!name) throw new HttpError(400, "Nimi puuttuu.");
    if (!ICON.test(icon)) throw new HttpError(400, "Virheellinen kuvake.");
    if (!launchUrl.includes("{token}")) throw new HttpError(400, "Osoitteessa pitää olla kohta {token}, johon kirjautumistunniste tulee.");
    let url: URL;
    try {
        url = new URL(launchUrl.replace("{token}", "x"));
    } catch {
        throw new HttpError(400, "Virheellinen osoite.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new HttpError(400, "Osoitteen pitää alkaa http:// tai https://.");
    return {
        slug, name, description, launchUrl, icon,
        forStudents: b.forStudents !== false,
        forStaff: b.forStaff !== false,
        enabled: b.enabled !== false,
    };
}

function parseServiceId(value: string) {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Virheellinen palvelu.");
    return id;
}

const duplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

router.get("/", async (req, res, next) => {
    try {
        const where = visibleTo(getRequester(req)?.type);
        const services = where ? await prisma.externalService.findMany({
            where: { enabled: true, ...where },
            select: { id: true, slug: true, name: true, description: true, icon: true },
            orderBy: { name: "asc" },
        }) : [];
        res.json({ status: 200, success: true, services });
    } catch (error) {
        next(error);
    }
});

router.get("/jwks", async (_req, res, next) => {
    try {
        res.json(await jwks());
    } catch (error) {
        next(error);
    }
});

router.post("/:slug/launch", async (req, res, next) => {
    try {
        const requester = getRequester(req);
        if (!requester) throw new HttpError(401, "Kirjaudu ensin OSSIin.");
        const where = visibleTo(requester.type);
        const service = where ? await prisma.externalService.findFirst({ where: { slug: String(req.params.slug), enabled: true, ...where } }) : null;
        if (!service) throw new HttpError(404, "Palvelua ei löytynyt tai se ei ole käytössäsi.");

        const user = await prisma.user.findUnique({ where: { id: requester.id }, select: { firstName: true, lastName: true, archived: true } });
        if (!user || user.archived) throw new HttpError(403, "Tunnus ei ole käytössä.");

        const teacher = requester.type === "TEACHER";
        const group = teacher ? null : (await prisma.student.findUnique({
            where: { userId: requester.id }, select: { group: { select: { groupName: true } } },
        }))?.group?.groupName ?? null;
        const name = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim();

        const key = await activeSigningKey();
        const token = jwt.sign({ name, role: teacher ? "teacher" : "student", ...(group ? { group } : {}) }, key.privateKey, {
            algorithm: "ES256",
            keyid: key.kid,
            subject: String(requester.id),
            issuer: LAUNCH_ISSUER,
            audience: service.slug,
            expiresIn: LIFETIME_S,
            jwtid: randomUUID(),
        });

        res.json({ status: 200, success: true, url: service.launchUrl.replace("{token}", encodeURIComponent(token)) });
    } catch (error) {
        next(error);
    }
});

router.get("/all", async (req, res, next) => {
    try {
        staffOnly(req);
        const services = await prisma.externalService.findMany({ include: { updatedBy: UPDATER }, orderBy: { name: "asc" } });
        res.json({ status: 200, success: true, services });
    } catch (error) {
        next(error);
    }
});

router.get("/setup", async (req, res, next) => {
    try {
        staffOnly(req);
        const key = await activeSigningKey();
        const base = (process.env.PUBLIC_URL ?? "").replace(/\/+$/, "");
        res.json({
            status: 200,
            success: true,
            setup: {
                issuer: LAUNCH_ISSUER,
                algorithm: "ES256",
                jwksUrl: `${base}/api/external/jwks.json`,
                ossiUrl: base,
                publicKeyPem: publicKeyPem(key.publicJwk),
                publicJwk: JSON.stringify(key.publicJwk),
            },
        });
    } catch (error) {
        next(error);
    }
});

router.post("/", async (req, res, next) => {
    try {
        staffOnly(req);
        const data = serviceInput(req.body);
        const userId = getRequester(req)!.id;
        const service = await prisma.externalService.create({ data: { ...data, updatedById: userId }, include: { updatedBy: UPDATER } })
            .catch(error => { throw duplicate(error) ? new HttpError(400, `Tunniste ${data.slug} on jo käytössä.`) : error; });
        await logActivity({ action: "EXTERNAL_SERVICE_ADD", userId, details: { slug: service.slug, name: service.name } });
        res.json({ status: 200, success: true, service });
    } catch (error) {
        next(error);
    }
});

router.put("/:id", async (req, res, next) => {
    try {
        staffOnly(req);
        const id = parseServiceId(req.params.id);
        const data = serviceInput(req.body);
        const userId = getRequester(req)!.id;
        if (!await prisma.externalService.findUnique({ where: { id } })) throw new HttpError(404, "Palvelua ei löytynyt.");
        const service = await prisma.externalService.update({ where: { id }, data: { ...data, updatedById: userId }, include: { updatedBy: UPDATER } })
            .catch(error => { throw duplicate(error) ? new HttpError(400, `Tunniste ${data.slug} on jo käytössä.`) : error; });
        await logActivity({ action: "EXTERNAL_SERVICE_UPDATE", userId, details: { slug: service.slug, name: service.name } });
        res.json({ status: 200, success: true, service });
    } catch (error) {
        next(error);
    }
});

router.delete("/:id", async (req, res, next) => {
    try {
        staffOnly(req);
        const id = parseServiceId(req.params.id);
        const service = await prisma.externalService.findUnique({ where: { id } });
        if (!service) throw new HttpError(404, "Palvelua ei löytynyt.");
        await prisma.externalService.delete({ where: { id } });
        await logActivity({ action: "EXTERNAL_SERVICE_REMOVE", userId: getRequester(req)!.id, details: { slug: service.slug, name: service.name } });
        res.json({ status: 200, success: true });
    } catch (error) {
        next(error);
    }
});

export const ExternalServicesRouter = router;
