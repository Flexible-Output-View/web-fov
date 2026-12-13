import { Server } from 'socket.io';
import db from './db.js';
import { verifyToken } from './middleware/auth.js';
import { buildMessage, lookupUsername, sanitizeChatMessage, sanitizeStreamId } from './routes/chat.js';
import { CHAT_MESSAGE_LIMIT, createThrottle } from './utils/throttle.js';
import { createLogger } from './logger.js';

const MAX_ROOMS_PER_SOCKET = 10;
const log = createLogger('chat');

let ioInstance = null;

export function getChatIo() {
    return ioInstance;
}

export function broadcastChatMessage(streamId, message) {
    if (ioInstance) {
        ioInstance.to(roomName(streamId)).emit('chat-message', message);
    }
}

export function roomName(streamId) {
    return `stream:${String(streamId)}`;
}

export function initChatSocket(httpServer, { messageLimit = CHAT_MESSAGE_LIMIT } = {}) {
    const io = new Server(httpServer, {
        cors: {
            origin: '*',
            methods: ['GET', 'POST']
        }
    });

    ioInstance = io;
    const allowMessage = createThrottle(messageLimit);

    io.on('connection', (socket) => {
        socket.on('join-stream', (streamId) => {
            const clean = sanitizeStreamId(streamId);
            if (!clean) {
                socket.emit('chat-error', { error: 'Invalid stream id' });
                return;
            }
            if (socket.rooms.size > MAX_ROOMS_PER_SOCKET) {
                socket.emit('chat-error', { error: 'Too many streams joined' });
                return;
            }
            socket.join(roomName(clean));
        });

        socket.on('leave-stream', (streamId) => {
            const clean = sanitizeStreamId(streamId);
            if (!clean) {
                return;
            }
            socket.leave(roomName(clean));
        });

        socket.on('send-message', async (payload, ack) => {
            try {
                const streamId = sanitizeStreamId(payload?.streamId);
                const token = payload?.token;
                const rawMessage = payload?.message;

                if (!streamId) {
                    const err = { error: 'Invalid stream id' };
                    if (typeof ack === 'function') {
                        ack(err);
                    } else {
                        socket.emit('chat-error', err);
                    }
                    return;
                }

                if (typeof token !== 'string' || !token) {
                    const err = { error: 'Authentication required' };
                    if (typeof ack === 'function') {
                        ack(err);
                    } else {
                        socket.emit('chat-error', err);
                    }
                    return;
                }

                let userId;
                try {
                    const decoded = verifyToken(token);
                    userId = decoded.userId;
                } catch {
                    const err = { error: 'Invalid or expired token' };
                    if (typeof ack === 'function') {
                        ack(err);
                    } else {
                        socket.emit('chat-error', err);
                    }
                    return;
                }

                if (!allowMessage(userId)) {
                    const err = { error: 'Too many messages, slow down' };
                    if (typeof ack === 'function') {
                        ack(err);
                    } else {
                        socket.emit('chat-error', err);
                    }
                    return;
                }

                const { value: text, error: messageError } = sanitizeChatMessage(rawMessage);
                if (messageError) {
                    const err = { error: messageError };
                    if (typeof ack === 'function') {
                        ack(err);
                    } else {
                        socket.emit('chat-error', err);
                    }
                    return;
                }

                const username = await lookupUsername(userId);
                if (!username) {
                    const err = { error: 'User not found' };
                    if (typeof ack === 'function') {
                        ack(err);
                    } else {
                        socket.emit('chat-error', err);
                    }
                    return;
                }

                const message = buildMessage(
                    {
                        id: `mem-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
                        stream_id: streamId,
                        user_id: userId,
                        message: text,
                        created_at: new Date().toISOString()
                    },
                    username
                );

                io.to(roomName(streamId)).emit('chat-message', message);
                if (typeof ack === 'function') {
                    ack({ ok: true, message });
                }
            } catch (err) {
                log.error('Unable to send chat message', {
                    message: err?.message || String(err)
                });
                if (typeof ack === 'function') {
                    ack({ error: 'Unable to send message' });
                } else {
                    socket.emit('chat-error', { error: 'Unable to send message' });
                }
            }
        });
    });

    return io;
}

// Kept for testability: ensures db import is referenced when socket module is loaded standalone.
export function __socketDb() {
    return db;
}
