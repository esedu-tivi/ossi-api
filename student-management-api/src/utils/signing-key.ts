// OSSI's key for signing the launch tokens of external services (ES256). It is made on first use
// and kept in the database; only the public half leaves this service: as JWKS for the services
// (/api/external/jwks.json) and in the setup instructions.

import { createPublicKey, generateKeyPairSync, randomUUID, type JsonWebKey } from "node:crypto";
import prisma from "prisma-orm";

export interface PublicJwk extends JsonWebKey {
    kid: string;
    alg: "ES256";
    use: "sig";
}

export interface ActiveKey {
    kid: string;
    privateKey: string;
    publicJwk: PublicJwk;
}

/** The newest signing key; made when there is none. */
export async function activeSigningKey(): Promise<ActiveKey> {
    const existing = await prisma.signingKey.findFirst({ orderBy: { createdAt: "desc" } });
    if (existing) return { kid: existing.kid, privateKey: existing.privateKey, publicJwk: existing.publicJwk as unknown as PublicJwk };

    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const kid = randomUUID();
    const publicJwk: PublicJwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" };
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await prisma.signingKey.create({ data: { kid, privateKey: pem, publicJwk: publicJwk as object } });
    return { kid, privateKey: pem, publicJwk };
}

/** Every public key, newest first, as a JSON Web Key Set. */
export async function jwks(): Promise<{ keys: PublicJwk[] }> {
    const keys = await prisma.signingKey.findMany({ orderBy: { createdAt: "desc" }, select: { publicJwk: true } });
    return { keys: keys.map(k => k.publicJwk as unknown as PublicJwk) };
}

/** The public key as SPKI PEM, for services that take a PEM. */
export const publicKeyPem = (jwk: PublicJwk) =>
    createPublicKey({ key: jwk, format: "jwk" }).export({ type: "spki", format: "pem" }).toString();
