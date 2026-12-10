import 'dotenv/config';
import app from "./app.js";
import { redisPublisher } from './redis.js';
import { startQualificationSync } from './eperusteet/sync.js';
import { publishNotification } from './redis.js';
import { sendMail } from './utils/mailer.js';
import { startNewUserAnnouncements } from './utils/new-users.js';
import { startActivityLogCleanup } from './utils/activity-cleanup.js';
import { startAdvisorAlerts } from './utils/advisor.js';

const main = async () => {
    // Imports qualifications (tutkinnon perusteet) from ePerusteet, then keeps them up to date.
    await startQualificationSync();

    redisPublisher.connect();
    // The admins are told of first logins (notification, email of staff, daily summary of students).
    startNewUserAnnouncements({ publish: publishNotification, sendMail });
    // Activity log entries older than ACTIVITY_LOG_RETENTION_DAYS are removed (#93).
    startActivityLogCleanup();
    // Vastuuohjaajat are told of their students' absences and reminded of HOKS discussions.
    startAdvisorAlerts({ publish: publishNotification, sendMail });
    app.listen(3000);
}

main()
