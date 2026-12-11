// School days, as in the front's etenemissuunnitelma (ossi2.0-front src/lib/study-schedule.ts):
// Monday to Friday, not a Finnish public holiday and not in the school's holidays
// (school_holidays, set by admins). Days are "YYYY-MM-DD" strings, computed in UTC.

import prisma from "prisma-orm";

const DAY = 86_400_000;
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);

export const addDays = (day: string, days: number) => toDay(new Date(toDate(day).getTime() + days * DAY));
const weekday = (day: string) => toDate(day).getUTCDay();

/** Today in Finland. */
export const helsinkiDay = (date = new Date()) => date.toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" });

/** Easter Sunday (the anonymous Gregorian algorithm). */
export function easter(year: number): string {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The Finnish public holidays of a year. */
export function publicHolidays(year: number): Set<string> {
    const e = easter(year);
    let midsummerEve = `${year}-06-19`;
    while (weekday(midsummerEve) !== 5) midsummerEve = addDays(midsummerEve, 1);
    return new Set([
        `${year}-01-01`, `${year}-01-06`, addDays(e, -2), addDays(e, 1), `${year}-05-01`, addDays(e, 39),
        midsummerEve, `${year}-12-06`, `${year}-12-24`, `${year}-12-25`, `${year}-12-26`,
    ]);
}

export interface Holiday { start: string; end: string }

export function isSchoolDay(day: string, holidays: Holiday[]) {
    const w = weekday(day);
    return w !== 0 && w !== 6 && !publicHolidays(Number(day.slice(0, 4))).has(day) && !holidays.some(h => h.start <= day && day <= h.end);
}

const MAX_STEPS = 3660;

/** The day `days` school days from the start; the start day is the first when it is a school day. */
export function addSchoolDays(start: string, days: number, holidays: Holiday[]): string {
    let day = start;
    let steps = 0;
    while (!isSchoolDay(day, holidays) && steps++ < MAX_STEPS) day = addDays(day, 1);
    for (let counted = 1; counted < days && steps < MAX_STEPS; steps++) {
        day = addDays(day, 1);
        if (isSchoolDay(day, holidays)) counted++;
    }
    return day;
}

/** The school's holidays from the database. */
export async function schoolHolidays(): Promise<Holiday[]> {
    const rows = await prisma.schoolHoliday.findMany({ select: { startDate: true, endDate: true } });
    return rows.map(r => ({ start: toDay(r.startDate), end: toDay(r.endDate) }));
}

/** A day as the time stored in a date column of a timestamp type: midnight UTC. */
export const dayToDate = (day: string) => toDate(day);
