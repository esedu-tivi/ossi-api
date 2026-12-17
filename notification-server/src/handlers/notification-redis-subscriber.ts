import { AdvisorAlertNotification, CurriculumUpdateNotification, DiaryCommentNotification, FeedbackNotification, NewUserNotification, ProjectReturnNotification, ProjectStatusChangeNotification, ProjectUpdateNotification } from '../models/notification.js';

export const notificationSubscriberHandler = async (notificationPayload) => {
    const { recipients, notification } = JSON.parse(notificationPayload);

    // A cancelled return: the teachers' notifications of it are read, as there is nothing to review.
    if (notification.type == "ProjectReturnCancelled") {
        await ProjectReturnNotification.updateMany(
            { projectId: Number(notification.projectId), returnerStudentId: String(notification.returnerStudentId), hasBeenRead: false },
            { hasBeenRead: true },
        );
        return;
    }

    let notifications;

    if (notification.type == "ProjectReturn") {
        notifications = recipients.map(recipient => new ProjectReturnNotification({
            recipient,
            ...notification
        }));
    } else if (notification.type == "ProjectUpdate") {
        notifications = recipients.map(recipient => new ProjectUpdateNotification({
            recipient,
            ...notification
        }));
    } else if (notification.type == "ProjectStatusChange") {
        notifications = recipients.map(recipient => new ProjectStatusChangeNotification({
            recipient,
            ...notification
        }))
    } else if (notification.type == "DiaryComment") {
        notifications = recipients.map(recipient => new DiaryCommentNotification({
            recipient,
            ...notification
        }))
    } else if (notification.type == "CurriculumUpdate") {
        notifications = recipients.map(recipient => new CurriculumUpdateNotification({
            recipient,
            ...notification
        }))
    } else if (notification.type == "AdvisorAlert") {
        notifications = recipients.map(recipient => new AdvisorAlertNotification({
            recipient,
            ...notification
        }))
    } else if (notification.type == "NewUser") {
        notifications = recipients.map(recipient => new NewUserNotification({
            recipient,
            ...notification
        }))
    } else if (notification.type == "Feedback") {
        notifications = recipients.map(recipient => new FeedbackNotification({
            recipient,
            ...notification
        }))
    } else {
        throw Error();
    }

    notifications.forEach(async notification => await notification.save())
};
