import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { createApp } from "../src/app.js";
import {
    AdvisorAlertNotification,
    DiaryCommentNotification,
    ProjectReturnNotification,
    ProjectStatusChangeNotification,
} from "../src/models/notification.js";
import { notificationSubscriberHandler } from "../src/handlers/notification-redis-subscriber.js";

const api = supertest(createApp());

const restoreSave = (ctor: any, calls: any[]) => {
    const original = ctor.prototype.save;
    ctor.prototype.save = async function saveMock() {
        calls.push(this);
        return this;
    };
    return () => {
        ctor.prototype.save = original;
    };
};

test("notification route creates one notification per recipient", async () => {
    const saved: any[] = [];
    const restore = restoreSave(ProjectReturnNotification, saved);

    try {
        await api
            .post("/notifications/send_notification")
            .send({
                recipients: ["user-1", "user-2"],
                notification: {
                    type: "ProjectReturn",
                    projectId: 42,
                    returnerStudentId: "student-1",
                },
            })
            .expect(200);

        assert.equal(saved.length, 2);
        assert.deepEqual(saved.map((doc) => doc.recipient), ["user-1", "user-2"]);
    } finally {
        restore();
    }
});

test("redis subscriber handler persists project status change notifications", async () => {
    const saved: any[] = [];
    const restore = restoreSave(ProjectStatusChangeNotification, saved);

    try {
        await notificationSubscriberHandler(
            JSON.stringify({
                recipients: ["teacher-1"],
                notification: {
                    type: "ProjectStatusChange",
                    projectId: 101,
                    message: "Status changed",
                    status: "ACCEPTED",
                    teacherComment: "Looks good",
                },
            })
        );

        assert.equal(saved.length, 1);
        assert.equal(saved[0].recipient, "teacher-1");
        assert.equal(saved[0].projectId, 101);
    } finally {
        restore();
    }
});

test("redis subscriber rejects unknown notification types", async () => {
    await assert.rejects(async () => {
        await notificationSubscriberHandler(
            JSON.stringify({
                recipients: ["teacher-1"],
                notification: {
                    type: "Unknown",
                },
            })
        );
    });
});

test("notification health endpoint responds", async () => {
    const response = await api.get("/health").expect(200);
    assert.equal(response.body.ok, true);
    assert.equal(response.body.service, "notification-server");
});

test("notification readiness endpoint responds", async () => {
    const response = await api.get("/ready").expect(200);
    assert.equal(response.body.ok, true);
    assert.equal(response.body.service, "notification-server");
});

test("notification readiness returns 503 when dependency check fails", async () => {
    const failingApi = supertest(
        createApp({
            readinessCheck: async () => false,
        })
    );

    const response = await failingApi.get("/ready").expect(503);
    assert.equal(response.body.ok, false);
    assert.equal(response.body.service, "notification-server");
});

test("a cancelled return marks the teachers' notifications of it read", async () => {
    const calls: any[] = [];
    const original = ProjectReturnNotification.updateMany;
    (ProjectReturnNotification as any).updateMany = async (filter: any, update: any) => {
        calls.push({ filter, update });
        return { modifiedCount: 1 };
    };
    try {
        await notificationSubscriberHandler(JSON.stringify({
            recipients: [],
            notification: { type: "ProjectReturnCancelled", projectId: "19", returnerStudentId: 20 },
        }));
        assert.deepEqual(calls, [{
            filter: { projectId: 19, returnerStudentId: "20", hasBeenRead: false },
            update: { hasBeenRead: true },
        }]);
    } finally {
        (ProjectReturnNotification as any).updateMany = original;
    }
});

test("redis subscriber handler persists diary comment notifications for the student", async () => {
    const saved: any[] = [];
    const restore = restoreSave(DiaryCommentNotification, saved);

    try {
        await notificationSubscriberHandler(JSON.stringify({
            recipients: [42],
            notification: {
                type: "DiaryComment",
                internshipId: 5,
                entryId: 9,
                entryDate: "2026-12-07T06:00:00.000Z",
                supervisorName: "Maija Ohjaaja",
                workplaceName: "Yritys Oy",
                message: "Työpaikkaohjaaja Maija Ohjaaja kommentoi työpäivääsi 7.12.2026.",
            },
        }));

        assert.equal(saved.length, 1);
        assert.equal(saved[0].recipient, "42");
        assert.equal(saved[0].kind, "DiaryCommentNotification");
        assert.equal(saved[0].internshipId, 5);
        assert.equal(saved[0].supervisorName, "Maija Ohjaaja");
    } finally {
        restore();
    }
});

test("redis subscriber handler persists a vastuuohjaaja's alert of a student", async () => {
    const saved: any[] = [];
    const restore = restoreSave(AdvisorAlertNotification, saved);

    try {
        await notificationSubscriberHandler(JSON.stringify({
            recipients: [7],
            notification: {
                type: "AdvisorAlert",
                studentId: 42,
                studentName: "Tessi Testaaja",
                groupName: "TVT25",
                alertKind: "INACTIVE",
                days: 15,
                message: "Tessi Testaaja (TVT25) ei ole kirjautunut OSSIin 15 päivään.",
            },
        }));

        assert.equal(saved.length, 1);
        assert.equal(saved[0].recipient, "7");
        assert.equal(saved[0].kind, "AdvisorAlertNotification");
        assert.equal(saved[0].studentId, 42);
        assert.equal(saved[0].alertKind, "INACTIVE");
        assert.equal(saved[0].days, 15);
    } finally {
        restore();
    }
});
