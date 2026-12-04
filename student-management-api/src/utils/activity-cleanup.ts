// Removes the activity log entries older than ACTIVITY_LOG_RETENTION_DAYS (default 365) (#93),
// at the start and then every six hours.

import { removeOldActivity, retentionDays } from "prisma-orm/activity";

const INTERVAL_MS = 6 * 60 * 60 * 1000;

async function cleanUp() {
    try {
        const removed = await removeOldActivity();
        if (removed > 0) console.log(`[activity-log] Removed ${removed} entries older than ${retentionDays()} days.`);
    } catch (error) {
        console.error("[activity-log] Removing old entries failed:", error);
    }
}

export function startActivityLogCleanup() {
    void cleanUp();
    setInterval(cleanUp, INTERVAL_MS).unref();
}
