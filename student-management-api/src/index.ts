import 'dotenv/config';
import app from "./app.js";
import { redisPublisher } from './redis.js';
import { startQualificationSync } from './eperusteet/sync.js';

const main = async () => {
    // Imports qualifications (tutkinnon perusteet) from ePerusteet, then keeps them up to date.
    await startQualificationSync();

    redisPublisher.connect();
    app.listen(3000);
}

main()
