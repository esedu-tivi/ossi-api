import { Schema, model } from "mongoose";

const notificationSchema = new Schema({
    recipient: String,
    hasBeenRead: { type: Boolean, default: false },
    time: { type: Date, default: Date.now },
    id: Schema.Types.ObjectId,
}, { discriminatorKey: "kind" });

notificationSchema.set("toJSON", {
    transform: (document, returnedObject) => {
        returnedObject.id = returnedObject._id
        delete returnedObject.__v;
        delete returnedObject._id;
    }
});

export const Notification = model('Notification', notificationSchema);

export const ProjectReturnNotification = Notification.discriminator("ProjectReturnNotification",
    new Schema({ projectId: Number, returnerStudentId: String }, { discriminatorKey: "kind" }));

export const ProjectUpdateNotification = Notification.discriminator("ProjectUpdateNotification",
    new Schema({ projectId: Number, updateMessage: String }, { discriminatorKey: "kind" }
    ));

/** A user's first login, for the admins. */
export const NewUserNotification = Notification.discriminator("NewUserNotification",
    new Schema({ userId: Number, scope: String, name: String, email: String, groupName: String, message: String }, { discriminatorKey: "kind" }));

/** A job supervisor commented on a workday of the student's internship diary (työpäiväkirja). */
export const DiaryCommentNotification = Notification.discriminator("DiaryCommentNotification",
    new Schema({ internshipId: Number, entryId: Number, entryDate: Date, supervisorName: String, workplaceName: String, message: String }, { discriminatorKey: "kind" }));

/** A change of a theme, unit or project a teacher follows. */
export const CurriculumUpdateNotification = Notification.discriminator("CurriculumUpdateNotification",
    new Schema({ partId: Number, unitId: Number, projectId: Number, message: String }, { discriminatorKey: "kind" }));

/** A vastuuohjaaja's alert of a student: an absence (INACTIVE) or a HOKS discussion due (HOKS_DUE). */
export const AdvisorAlertNotification = Notification.discriminator("AdvisorAlertNotification",
    new Schema({ studentId: Number, studentName: String, groupName: String, alertKind: { type: String, enum: ["INACTIVE", "HOKS_DUE", "DEMO_DEADLINE"] }, days: Number, message: String, projectId: Number }, { discriminatorKey: "kind" }));

/** Palaute: new feedback for the admins, or the sender's feedback handled (issueUrl when an issue was made). */
export const FeedbackNotification = Notification.discriminator("FeedbackNotification",
    new Schema({ event: { type: String, enum: ["NEW", "HANDLED"] }, feedbackId: Number, feedbackKind: String, message: String, issueUrl: String }, { discriminatorKey: "kind" }));

export const ProjectStatusChangeNotification = Notification.discriminator("ProjectStatusChangeNotification",
    new Schema({ projectId: Number, message: String, status: { type: String, enum: ["ACCEPTED", "REJECTED"] }, teacherComment: String }, { discriminatorKey: "kind" }
    ));
