import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../../config.js';
import axios from 'axios';
import { publisher, subscriber } from '../../redis-client.js';
import { PubSub } from 'graphql-subscriptions';
import { type ApolloContext } from '../context.js';

const messagingPubSub = new PubSub();
let redisSubscriptionInitialized = false;

const initializeRedisSubscription = () => {
    if (!redisSubscriptionInitialized) {
        subscriber.subscribe('message_received', (message) => {
            const parsedMessage = JSON.parse(message);
            messagingPubSub.publish(`MESSAGE_RECEIVED.${parsedMessage.conversationId}`, {
                messageReceived: parsedMessage
            });
        });
        redisSubscriptionInitialized = true;
    }
};

const conversations = new mongoose.mongo.MongoClient('mongodb://mongo:27017/messaging', {
    serverSelectionTimeoutMS: 5000
}).db().collection('conversations');

// Each request listens on its own reply channel.
async function requestConversation(channel: string, response: string, payload: object) {
    const requestId = randomUUID();
    const reply = response + ':' + requestId;
    let onReply: (message: string) => void;
    let timeout: ReturnType<typeof setTimeout>;

    try {
        return await new Promise<unknown>((resolve, reject) => {
            onReply = message => {
                try {
                    resolve(JSON.parse(message));
                } catch (error) {
                    reject(error);
                }
            };
            subscriber.subscribe(reply, onReply).then(() => {
                timeout = setTimeout(() => reject(new Error('Conversation request timeout')), 5000);
                return publisher.publish(channel, JSON.stringify({ ...payload, requestId }));
            }).catch(reject);
        });
    } finally {
        clearTimeout(timeout);
        await subscriber.unsubscribe(reply, onReply);
    }
}

let deletionSubscription: Promise<void> | undefined;

function listenForDeletions() {
    if (!deletionSubscription) {
        deletionSubscription = subscriber.subscribe('conversation_deleted', message => {
            const { conversationId } = JSON.parse(message);
            messagingPubSub.publish(`CONVERSATION_DELETED.${conversationId}`, {
                conversationDeleted: conversationId
            });
        }).catch(error => {
            deletionSubscription = undefined;
            throw error;
        });
    }
    return deletionSubscription;
}

export const MessagingResolvers = {
    Query: {
        conversations: async (_, __, context: ApolloContext) => {
            try {
                if (!context.user?.email) {
                    return [];
                }

                await publisher.publish('get_conversations', JSON.stringify({
                    userEmail: context.user.email
                }));

                return new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => {
                        reject(new Error('Conversations fetch timeout'));
                    }, 5000);

                    subscriber.subscribe('conversations_response', (message) => {
                        clearTimeout(timeout);
                        subscriber.unsubscribe('conversations_response');
                        resolve(JSON.parse(message));
                    });
                });
            } catch (error) {
                console.error('Error fetching conversations:', error);
                return [];
            }
        },
        messages: async (_, { conversationId }, context: ApolloContext) => {
            try {
                if (!context.user?.email) {
                    return [];
                }

                await publisher.publish('get_messages', JSON.stringify({
                    conversationId,
                    userEmail: context.user.email
                }));

                return new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => {
                        reject(new Error('Messages fetch timeout'));
                    }, 5000);

                    subscriber.subscribe('messages_response', (message) => {
                        clearTimeout(timeout);
                        subscriber.unsubscribe('messages_response');
                        resolve(JSON.parse(message));
                    });
                });
            } catch (error) {
                console.error('Error fetching messages:', error);
                return [];
            }
        },
        searchUsers: async (_, { query }, context: ApolloContext) => {
            try {
                console.log('API Gateway searching users with query:', query);
                console.log('Context:', context);
                console.log('Messaging server URL:', process.env.INTERNAL_MESSAGING_SERVER_URL);

                const response: any = await axios.post(
                    `${process.env.INTERNAL_MESSAGING_SERVER_URL}/graphql`,
                    {
                        query: `
                            query SearchUsers($query: String!) {
                                searchUsers(query: $query) {
                                    id
                                    firstName
                                    lastName
                                    email
                                    phoneNumber
                                    archived
                                }
                            }
                        `,
                        variables: { query },
                    },
                    {
                        headers: {
                            Authorization: context.user?.email || '',
                            'Content-Type': 'application/json',
                        },
                    }
                );

                console.log('Search response:', response.data);
                return response?.data?.data?.searchUsers || [];
            } catch (error) {
                console.error('Error searching users:', error);
                console.error('Error details:', {
                    url: process.env.INTERNAL_MESSAGING_SERVER_URL,
                    query,
                    context: context.user?.email
                });
                return [];
            }
        },
    },
    Mutation: {
        createConversation: async (_, { participantIds }, context: ApolloContext) => {
            if (!context.user?.email) throw new Error('User not authenticated');

            const conversation = await requestConversation('create_conversation', 'conversation_created', {
                participantIds,
                userEmail: context.user.email
            });
            if (!conversation) throw new Error('Unable to create conversation');
            return conversation;
        },
        deleteConversation: async (_, { conversationId }, context: ApolloContext) => {
            if (process.env.NODE_ENV !== 'development' || !context.user?.email ||
                !mongoose.isObjectIdOrHexString(conversationId)) return false;

            // Verify the token before deleting, even in development.
            const user = jwt.verify(context.token, config.JWT_SECRET_KEY);
            if (typeof user === 'string' || user.email !== context.user.email ||
                (user.type !== 'STUDENT' && user.type !== 'TEACHER')) return false;

            const deleted = await requestConversation('delete_conversation', 'delete_conversation_response', {
                conversationId: conversationId.toLowerCase(),
                userEmail: user.email
            });
            return deleted === true;
        },
        sendMessage: async (_, { conversationId, content }, context: ApolloContext) => {
            try {
                if (!context.user?.email) {
                    throw new Error('User not authenticated');
                }

                const sender = context.user;
                let onMessage: (message: string) => void;
                let timeout: ReturnType<typeof setTimeout>;

                try {
                    return await new Promise((resolve, reject) => {
                        onMessage = (message) => {
                            const parsedMessage = JSON.parse(message);
                            if (parsedMessage.conversationId === conversationId &&
                                parsedMessage.sender?.email === sender.email &&
                                parsedMessage.content === content) {
                                resolve(parsedMessage);
                            }
                        };

                        subscriber.subscribe('message_received', onMessage).then(() => {
                            timeout = setTimeout(() => {
                                reject(new Error('Message sending timeout'));
                            }, 5000);

                            return publisher.publish('new_message', JSON.stringify({
                                conversationId,
                                content,
                                sender
                            }));
                        }).catch(reject);
                    });
                } finally {
                    clearTimeout(timeout);
                    await subscriber.unsubscribe('message_received', onMessage);
                }
            } catch (error) {
                console.error('Error sending message:', error);
                throw error;
            }
        },
    },
    Subscription: {
        conversationDeleted: {
            subscribe: async (_, { conversationId }, context: ApolloContext) => {
                if (process.env.NODE_ENV !== 'development' || !context.user?.email ||
                    !mongoose.isObjectIdOrHexString(conversationId)) throw new Error('Not authorized');

                const room = await conversations.findOne({
                    _id: new mongoose.Types.ObjectId(conversationId),
                    participants: context.user.email
                }, { projection: { _id: 1 } });
                if (!room) throw new Error('Not authorized');

                await listenForDeletions();
                return messagingPubSub.asyncIterator([`CONVERSATION_DELETED.${conversationId.toLowerCase()}`]);
            },
            resolve: (event: { conversationDeleted: string }) => event.conversationDeleted
        },
        messageReceived: {
            subscribe: (_, { conversationId }) => {
                initializeRedisSubscription();
                return messagingPubSub.asyncIterator([`MESSAGE_RECEIVED.${conversationId}`]);
            }
        }
    }
};
