// Images in the rich text of themes and projects (see utils/images.ts and the Image model).
//
//   POST /images       the image's bytes as the body (Content-Type image/*), by a teacher whose
//                      role may change things (ADMIN, TEACHER; teacher-roles.ts); gives { id }
//   GET  /images/:id   the image, for anyone: an <img> sends no login, and the id is random

import express from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { getRequester } from "../utils/requester.js";
import { IMAGE_MAX_BYTES, imageType, isImageId } from "../utils/images.js";

const router = express.Router();

const rawImage = express.raw({ type: "image/*", limit: IMAGE_MAX_BYTES });

router.post("/", (req, res, next) => {
    rawImage(req, res, error => {
        if (error) {
            const tooLarge = (error as { type?: string }).type === "entity.too.large";
            return next(new HttpError(tooLarge ? 413 : 400, tooLarge ? "Kuva on liian suuri (enintään 5 Mt)." : "Kuvan lukeminen epäonnistui."));
        }
        next();
    });
}, async (req, res, next) => {
    try {
        const requester = getRequester(req);
        // Teachers only, for now; a request from inside the system (no token) is let through.
        if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain opettaja voi lisätä kuvia.");
        const data = Buffer.isBuffer(req.body) ? req.body : null;
        if (!data || data.length === 0) throw new HttpError(400, "Kuva puuttuu.");
        const mimeType = imageType(data);
        if (!mimeType) throw new HttpError(415, "Kuvan pitää olla PNG-, JPEG-, WebP- tai GIF-kuva.");
        const image = await prisma.image.create({
            data: { mimeType, data: new Uint8Array(data), size: data.length, uploadedById: requester?.id ?? null },
            select: { id: true },
        });
        res.status(201).json({ status: 201, success: true, id: image.id });
    } catch (error) {
        next(error);
    }
});

router.get("/:id", async (req, res, next) => {
    try {
        if (!isImageId(req.params.id)) throw new HttpError(404, "Kuvaa ei löytynyt.");
        const image = await prisma.image.findUnique({ where: { id: req.params.id }, select: { mimeType: true, data: true } });
        if (!image) throw new HttpError(404, "Kuvaa ei löytynyt.");
        res.set({
            "Content-Type": image.mimeType,
            // An image never changes: a new one gets a new id.
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'",
        });
        res.send(Buffer.from(image.data));
    } catch (error) {
        next(error);
    }
});

export const ImageRouter = router;
