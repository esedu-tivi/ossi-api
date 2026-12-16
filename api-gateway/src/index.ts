import "./env-bootstrap.js";
import { GraphQLError } from "graphql";
import { useServer } from "graphql-ws/lib/use/ws";
import { createServer } from "http";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { WebSocketServer } from "ws";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { schema } from "./controllers/graphql.js";
import { publisher, redisClient, subscriber } from "./redis-client.js";

const app = createApp({
    readinessCheck: async () => redisClient.isOpen && publisher.isOpen && subscriber.isOpen
});

const httpServer = createServer(app);
const wsServer = new WebSocketServer({ server: httpServer, path: "/graphql" });

const getUser = (token: unknown) => {
    if (typeof token !== "string") return null;

    try {
        const user = jwt.verify(token, config.JWT_SECRET_KEY);
        if (typeof user === "string" || typeof user.email !== "string" || !user.email) return null;
        if (user.type !== "STUDENT" && user.type !== "TEACHER") return null;
        return user;
    } catch {
        return null;
    }
};

const mongo = new mongoose.mongo.MongoClient("mongodb://mongo:27017/messaging", {
    serverSelectionTimeoutMS: 5000
});
const messageReceived = schema.getSubscriptionType()?.getFields().messageReceived;
const subscribe = messageReceived?.subscribe;
if (!messageReceived || !subscribe) throw new Error("Missing messageReceived resolver");

messageReceived.subscribe = async (source, args, context, info) => {
    const { conversationId } = args;
    if (!context?.user || !mongoose.isObjectIdOrHexString(conversationId)) {
        throw new GraphQLError("Not authorized.");
    }

    const conversation = await mongo.db().collection("conversations").findOne({
        _id: new mongoose.Types.ObjectId(conversationId),
        participants: context.user.email
    }, { projection: { _id: 1 } });

    if (!conversation) throw new GraphQLError("Not authorized.");
    return subscribe(source, args, context, info);
};

useServer({
    schema,
    onConnect: (ctx) => !!getUser(ctx.connectionParams?.Authorization),
    context: (ctx) => ({ user: getUser(ctx.connectionParams?.Authorization) }),
    execute: async () => ({ errors: [new GraphQLError("Use HTTP for queries and mutations.")] })
}, wsServer as Parameters<typeof useServer>[1]);

httpServer.listen(3000);
