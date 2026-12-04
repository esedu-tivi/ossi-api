import * as redis from 'redis';

const redisPublisher = redis.createClient({ url: "redis://redis:6379" });

/**
 * Sends a notification to the notification server. A failure is only logged: the change
 * that caused the notification is already saved, and an unhandled rejection would stop
 * the service.
 */
function publishNotification(payload: unknown): boolean {
    if (!redisPublisher.isOpen) {
        console.error('Notification not sent, Redis is not connected:', payload);
        return false;
    }
    redisPublisher.publish('notification', JSON.stringify(payload))
        .catch(error => console.error('Notification not sent:', error));
    return true;
}

export { redisPublisher, publishNotification };
