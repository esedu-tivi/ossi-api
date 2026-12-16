import 'dotenv/config'
import express from 'express';
import { createServer } from 'http';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import { makeExecutableSchema } from '@graphql-tools/schema';
import cors from 'cors';
import { typeDefs } from './schema.js';
import { resolvers } from './resolvers.js';
import { publisher, redisClient, subscriber } from './redis-client.js';
import { Message } from './models/message.js';
import mongoose from 'mongoose';
import { Conversation } from './models/conversation.js';
import { MessageDocument, ConversationDocument } from './types.js';
import { getUserFromDatabase } from './resolvers.js';
import { Types } from 'mongoose';

mongoose.connect("mongodb://mongo:27017/messaging")
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB connection error:', err));

const app = express();
const httpServer = createServer(app);

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "messaging-server" });
});

app.get("/ready", (_req, res) => {
  const isReady =
    mongoose.connection.readyState === 1 &&
    redisClient.isOpen &&
    publisher.isOpen &&
    subscriber.isOpen;

  if (!isReady) {
    return res.status(503).json({ ok: false, service: "messaging-server" });
  }

  return res.json({ ok: true, service: "messaging-server" });
});

const schema = makeExecutableSchema({ typeDefs, resolvers });

const server = new ApolloServer({
  schema,
  plugins: [
    ApolloServerPluginDrainHttpServer({ httpServer }),
  ],
});

await server.start();

app.use(
  '/graphql',
  cors<cors.CorsRequest>(),
  express.json(),
  expressMiddleware(server, {
    context: async ({ req }) => {
      try {
        const token = req.headers.authorization || '';
        console.log('GraphQL request context:', { token });
        return { 
          user: {
            email: token
          }
        };
      } catch (error) {
        console.error('Error creating context:', error);
        return { user: null };
      }
    },
  }),
);

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('Error:', err);
    const statusCode = err.statusCode || 500;
    const message = err.message || 'Internal server error';
    
    res.status(statusCode).json({
        errors: [{
            message,
            extensions: {
                code: err.code || 'INTERNAL_SERVER_ERROR',
                stacktrace: process.env.NODE_ENV === 'development' ? err.stack?.split('\n') : undefined
            }
        }]
    });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
    console.log(`Server is running at http://localhost:${PORT}/graphql`);
});

// Keep sends and deletion for the same conversation in order.
const pending = new Map<string, Promise<void>>();

async function inOrder(key: string, action: () => Promise<void>) {
  const previous = pending.get(key) ?? Promise.resolve();
  const current = previous.then(action, action);
  pending.set(key, current);
  try {
    await current;
  } finally {
    if (pending.get(key) === current) pending.delete(key);
  }
}

subscriber.subscribe('new_message', async (message) => {
  try {
    const { conversationId, content, sender } = JSON.parse(message);
    if (!mongoose.isObjectIdOrHexString(conversationId) || typeof sender?.email !== 'string') return;

    await inOrder(conversationId.toLowerCase(), async () => {
      const room = { _id: conversationId, participants: sender.email };
      if (!await Conversation.exists(room)) return;

      const newMessage = await Message.create({
        conversationId,
        content,
        sender: sender.email,
        readBy: [sender.email],
        createdAt: new Date()
      });

      const updated = await Conversation.updateOne(room, { lastMessage: newMessage._id });
      if (!updated.matchedCount) {
        await Message.deleteOne({ _id: newMessage._id });
        return;
      }

      await publisher.publish('message_received', JSON.stringify({
        id: newMessage._id,
        conversationId,
        content,
        sender,
        readBy: [sender],
        createdAt: newMessage.createdAt
      }));
    });
  } catch (error) {
    console.error('Error processing message:', error);
  }
});

subscriber.subscribe('get_conversations', async (message) => {
  try {
    const { userEmail } = JSON.parse(message);
    
    const conversations = await Conversation.find({
      participants: userEmail
    }).populate<{ lastMessage: MessageDocument }>('lastMessage');
    
    const mappedConversations = await Promise.all(conversations.map(async (conv: ConversationDocument) => ({
      id: conv._id.toString(),
      participants: await Promise.all(conv.participants.map(email => getUserFromDatabase(email))),
      lastMessage: conv.lastMessage && 'content' in conv.lastMessage ? {
        id: conv.lastMessage._id.toString(),
        content: conv.lastMessage.content,
        createdAt: conv.lastMessage.createdAt.toISOString(),
        sender: await getUserFromDatabase(conv.lastMessage.sender)
      } : null,
      createdAt: conv.createdAt.toISOString()
    })));

    // A missing participant would invalidate the entire GraphQL response.
    const validConversations = mappedConversations.filter(conv =>
      conv.participants.every(user => user !== null)
    );

    await publisher.publish('conversations_response', JSON.stringify(validConversations));
  } catch (error) {
    console.error('Error fetching conversations:', error);
    await publisher.publish('conversations_response', JSON.stringify([]));
  }
});

subscriber.subscribe('get_messages', async (message) => {
    try {
        const { conversationId, userEmail } = JSON.parse(message);

        const conversation = await Conversation.findById(conversationId);
        if (!conversation || !conversation.participants.includes(userEmail)) {
            throw new Error('Not authorized to view these messages');
        }

        const messages = await Message.find({ 
            conversationId: new Types.ObjectId(conversationId) 
        }).sort({ createdAt: 1 });

        const mappedMessages = await Promise.all(messages.map(async (msg) => ({
            id: msg._id.toString(),
            content: msg.content,
            sender: await getUserFromDatabase(msg.sender),
            readBy: await Promise.all(msg.readBy.map((email) => getUserFromDatabase(email))),
            createdAt: msg.createdAt.toISOString()
        })));

        await publisher.publish('messages_response', JSON.stringify(mappedMessages));
    } catch (error) {
        console.error('Error processing get_messages:', error);
        await publisher.publish('messages_response', JSON.stringify([]));
    }
});

subscriber.subscribe('create_conversation', async (message) => {
  let reply = 'conversation_created';
  try {
    const { participantIds, userEmail, requestId } = JSON.parse(message);
    if (requestId) reply += ':' + requestId;
    if (!Array.isArray(participantIds) || !participantIds.length ||
        typeof userEmail !== 'string' || participantIds.some(id => typeof id !== 'string')) {
      await publisher.publish(reply, 'null');
      return;
    }

    const emails = [...participantIds.map((id: string) => id.trim()), userEmail];
    const unique = new Set(emails.map(email => email.toLowerCase()));
    if (unique.has('') || unique.size !== emails.length) {
      await publisher.publish(reply, 'null');
      return;
    }

    const participants = await Promise.all(emails.map(getUserFromDatabase));
    if (participants.some(user => !user || user.archived)) {
      await publisher.publish(reply, 'null');
      return;
    }

    // Reuse a direct conversation even when the other participant started it.
    await inOrder('create:' + JSON.stringify([...emails].sort()), async () => {
      const existing = emails.length === 2
        ? await Conversation.findOne({ participants: { $all: emails, $size: 2 } })
            .sort({ createdAt: -1 }).populate<{ lastMessage: MessageDocument | null }>('lastMessage')
        : null;
      const conversation = existing ?? await Conversation.create({ participants: emails });
      const last = existing?.lastMessage;

      await publisher.publish(reply, JSON.stringify({
        id: conversation._id.toString(),
        participants,
        lastMessage: last ? {
          id: last._id.toString(),
          conversationId: conversation._id.toString(),
          content: last.content,
          sender: await getUserFromDatabase(last.sender),
          readBy: await Promise.all(last.readBy.map(email => getUserFromDatabase(email))),
          createdAt: last.createdAt.toISOString()
        } : null,
        createdAt: conversation.createdAt.toISOString()
      }));
    });
  } catch (error) {
    console.error('Error creating conversation:', error);
    await publisher.publish(reply, 'null');
  }
});

subscriber.subscribe('delete_conversation', async (message) => {
  let reply: string | undefined;
  try {
    const { conversationId, userEmail, requestId } = JSON.parse(message);
    if (typeof requestId !== 'string' || !requestId) return;
    const responseChannel = 'delete_conversation_response:' + requestId;
    reply = responseChannel;
    if (process.env.NODE_ENV !== 'development' || typeof userEmail !== 'string' ||
        !userEmail || !mongoose.isObjectIdOrHexString(conversationId)) {
      await publisher.publish(responseChannel, 'false');
      return;
    }

    await inOrder(conversationId.toLowerCase(), async () => {
      const room = { _id: conversationId, participants: { $all: [userEmail], $size: 2 } };
      if (!await Conversation.exists(room)) {
        await publisher.publish(responseChannel, 'false');
        return;
      }

      await Message.deleteMany({ conversationId });
      const result = await Conversation.deleteOne(room);
      if (result.deletedCount === 1) {
        await publisher.publish('conversation_deleted', JSON.stringify({ conversationId }));
      }
      await publisher.publish(responseChannel, JSON.stringify(result.deletedCount === 1));
    });
  } catch (error) {
    console.error('Error deleting conversation:', error);
    if (reply) await publisher.publish(reply, 'false');
  }
});
