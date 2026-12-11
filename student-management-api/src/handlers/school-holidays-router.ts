// The school's holidays and other days without teaching (joululoma, koulutuspäivä…): no work is
// planned on them in the students' etenemissuunnitelmat. Admins set them (teacher-roles.ts);
// every logged-in teacher and student reads them, as the plans are computed in the front.
//
//   GET    /school-holidays          all, in order ({ holidays })
//   POST   /school-holidays          { holidays: [{ label, start, end }] } adds one or more
//   PUT    /school-holidays/:id      { label, start, end }
//   DELETE /school-holidays/:id

import express, { type Request } from "express";
import prisma from "prisma-orm";
import { HttpError } from "../classes/HttpError.js";
import { parseId } from "../utils/middleware.js";
import { getRequester } from "../utils/requester.js";
import type { RequestWithId } from "../types.js";
import { day } from "./study-schedule-router.js";

const router = express.Router();

export const MAX_HOLIDAY_DAYS = 120;
const MAX_AT_ONCE = 50;
const DAY = 86_400_000;

/** Only staff change holidays (admins, by teacher-roles.ts); students and job supervisors are refused. */
function staff(req: Request) {
    const requester = getRequester(req);
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain pääkäyttäjä voi muuttaa lomia.");
    return requester;
}

function parseHoliday(value: unknown) {
    const raw = (value ?? {}) as Record<string, unknown>;
    const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 100) : "";
    if (!label) throw new HttpError(400, "Anna lomalle nimi.");
    const start = day(raw.start, label);
    const end = day(raw.end, label);
    if (end < start) throw new HttpError(400, `${label}: loppu ei voi olla ennen alkua.`);
    if ((Date.parse(end) - Date.parse(start)) / DAY + 1 > MAX_HOLIDAY_DAYS) throw new HttpError(400, `${label}: loma voi olla enintään ${MAX_HOLIDAY_DAYS} päivää.`);
    return { label, startDate: new Date(`${start}T00:00:00Z`), endDate: new Date(`${end}T00:00:00Z`) };
}

const toJson = (h: { id: number; label: string; startDate: Date; endDate: Date; updatedAt: Date; updatedBy: { id: number; firstName: string; lastName: string } | null }) => ({
    id: h.id,
    label: h.label,
    start: h.startDate.toISOString().slice(0, 10),
    end: h.endDate.toISOString().slice(0, 10),
    updatedAt: h.updatedAt,
    updatedBy: h.updatedBy,
});

async function all() {
    const holidays = await prisma.schoolHoliday.findMany({
        orderBy: [{ startDate: "asc" }, { id: "asc" }],
        include: { updatedBy: { select: { id: true, firstName: true, lastName: true } } },
    });
    return holidays.map(toJson);
}

router.get("/", async (_req, res, next) => {
    try {
        res.json({ status: 200, success: true, holidays: await all() });
    } catch (error) {
        next(error);
    }
});

router.post("/", async (req, res, next) => {
    try {
        const requester = staff(req);
        const list = Array.isArray(req.body?.holidays) ? req.body.holidays : [req.body];
        if (list.length === 0 || list.length > MAX_AT_ONCE) throw new HttpError(400, `Lisää kerralla 1–${MAX_AT_ONCE} lomaa.`);
        const data = list.map(parseHoliday).map((h: ReturnType<typeof parseHoliday>) => ({ ...h, updatedById: requester?.id ?? null }));
        await prisma.schoolHoliday.createMany({ data });
        res.json({ status: 200, success: true, holidays: await all() });
    } catch (error) {
        next(error);
    }
});

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        const requester = staff(req);
        const holiday = parseHoliday(req.body);
        const { count } = await prisma.schoolHoliday.updateMany({ where: { id: req.id }, data: { ...holiday, updatedById: requester?.id ?? null } });
        if (!count) throw new HttpError(404, "Lomaa ei löytynyt.");
        res.json({ status: 200, success: true, holidays: await all() });
    } catch (error) {
        next(error);
    }
});

router.delete("/:id", parseId, async (req: RequestWithId, res, next) => {
    try {
        staff(req);
        const { count } = await prisma.schoolHoliday.deleteMany({ where: { id: req.id } });
        if (!count) throw new HttpError(404, "Lomaa ei löytynyt.");
        res.json({ status: 200, success: true, holidays: await all() });
    } catch (error) {
        next(error);
    }
});

export const SchoolHolidaysRouter = router;
