import { jest } from '@jest/globals';

const dbQuery = jest.fn();
const verifyToken = jest.fn();
const emitted = [];
let connectionHandler;

jest.unstable_mockModule('../db.js', () => ({ default: { query: dbQuery } }));
jest.unstable_mockModule('../middleware/auth.js', () => ({
    verifyToken,
    requireAuth: jest.fn()
}));
jest.unstable_mockModule('socket.io', () => ({
    Server: jest.fn(() => ({
        on: jest.fn((event, handler) => {
            if (event === 'connection') {
                connectionHandler = handler;
            }
        }),
        to: jest.fn((room) => ({
            emit: jest.fn((event, payload) => emitted.push({ room, event, payload }))
        }))
    }))
}));

const {
    initChatSocket,
    getChatIo,
    broadcastChatMessage,
    roomName,
    __socketDb
} = await import('../chatSocket.js');

function connectSocket() {
    const handlers = {};
    const socket = {
        on: jest.fn((event, handler) => {
            handlers[event] = handler;
        }),
        rooms: new Set(['socket-id']),
        emit: jest.fn(),
        join: jest.fn((room) => socket.rooms.add(room)),
        leave: jest.fn((room) => socket.rooms.delete(room))
    };
    connectionHandler(socket);
    return { socket, handlers };
}

describe('chatSocket', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        emitted.length = 0;
        initChatSocket({});
    });

    test('exposes the io instance and broadcasts to a stream room', () => {
        expect(getChatIo()).not.toBeNull();
        expect(__socketDb()).toEqual({ query: dbQuery });
        expect(roomName(42)).toBe('stream:42');

        broadcastChatMessage('alice', { message: 'hi' });

        expect(emitted).toEqual([{ room: 'stream:alice', event: 'chat-message', payload: { message: 'hi' } }]);
    });

    test('joins and leaves only valid stream rooms', () => {
        const { socket, handlers } = connectSocket();

        handlers['join-stream']('alice');
        handlers['join-stream']('../etc');
        handlers['leave-stream']('alice');
        handlers['leave-stream']({ not: 'a string' });

        expect(socket.join).toHaveBeenCalledTimes(1);
        expect(socket.join).toHaveBeenCalledWith('stream:alice');
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error: 'Invalid stream id' });
        expect(socket.leave).toHaveBeenCalledTimes(1);
        expect(socket.leave).toHaveBeenCalledWith('stream:alice');
    });

    test('refuses to join more than 10 stream rooms from one socket', () => {
        const { socket, handlers } = connectSocket();

        for (let i = 0; i < 11; i += 1) {
            handlers['join-stream'](`stream_${i}`);
        }

        expect(socket.join).toHaveBeenCalledTimes(10);
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error: 'Too many streams joined' });
    });

    test('throttles a user who sends messages too fast', async () => {
        initChatSocket({}, { messageLimit: { limit: 2, windowMs: 10000 } });
        verifyToken.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValue([{ username: 'alice' }]);
        const { socket, handlers } = connectSocket();
        const payload = { streamId: 'alice', token: 'jwt', message: 'spam' };
        const acks = [];

        for (let i = 0; i < 3; i += 1) {
            await handlers['send-message'](payload, (result) => acks.push(result));
        }
        await handlers['send-message'](payload);

        expect(acks.map((ack) => ack.ok ?? ack.error)).toEqual([true, true, 'Too many messages, slow down']);
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error: 'Too many messages, slow down' });
        expect(emitted).toHaveLength(2);
    });

    test('broadcasts a cleaned message from an authenticated user', async () => {
        verifyToken.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValueOnce([{ username: 'alice' }]);
        const { handlers } = connectSocket();
        const ack = jest.fn();

        await handlers['send-message']({ streamId: 'alice', token: 'jwt', message: ' hi\u0000\nthere\u202E ' }, ack);

        expect(ack).toHaveBeenCalledWith({ ok: true, message: expect.objectContaining({ message: 'hi there', username: 'alice' }) });
        expect(emitted[0]).toMatchObject({ room: 'stream:alice', event: 'chat-message' });
    });

    test.each([
        [{ streamId: 'bad id!', token: 'jwt', message: 'hi' }, 'Invalid stream id'],
        [{ streamId: 'alice', token: { forged: true }, message: 'hi' }, 'Authentication required'],
        [{ streamId: 'alice', message: 'hi' }, 'Authentication required'],
        [{ streamId: 'alice', token: 'jwt', message: ['hi'] }, 'Message must be between 1 and 500 characters'],
        [{ streamId: 'alice', token: 'jwt', message: 'x'.repeat(501) }, 'Message must be between 1 and 500 characters']
    ])('rejects %j', async (payload, error) => {
        verifyToken.mockReturnValue({ userId: 7 });
        const { socket, handlers } = connectSocket();
        const ack = jest.fn();

        await handlers['send-message'](payload, ack);
        await handlers['send-message'](payload);

        expect(ack).toHaveBeenCalledWith({ error });
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error });
        expect(emitted).toHaveLength(0);
    });

    test('rejects an invalid token and an unknown user', async () => {
        const { socket, handlers } = connectSocket();
        const payload = { streamId: 'alice', token: 'jwt', message: 'hi' };

        verifyToken.mockImplementation(() => {
            throw new Error('bad token');
        });
        await handlers['send-message'](payload, jest.fn());
        await handlers['send-message'](payload);
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error: 'Invalid or expired token' });

        verifyToken.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValue([]);
        const ack = jest.fn();
        await handlers['send-message'](payload, ack);
        await handlers['send-message'](payload);
        expect(ack).toHaveBeenCalledWith({ error: 'User not found' });
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error: 'User not found' });
    });

    test('reports database failures without crashing', async () => {
        verifyToken.mockReturnValue({ userId: 7 });
        dbQuery.mockRejectedValue(new Error('db down'));
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const { socket, handlers } = connectSocket();
        const ack = jest.fn();
        const payload = { streamId: 'alice', token: 'jwt', message: 'hi' };

        await handlers['send-message'](payload, ack);
        await handlers['send-message'](payload);

        expect(ack).toHaveBeenCalledWith({ error: 'Unable to send message' });
        expect(socket.emit).toHaveBeenCalledWith('chat-error', { error: 'Unable to send message' });
        errorSpy.mockRestore();
    });
});
