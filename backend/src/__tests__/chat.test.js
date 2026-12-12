import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

const dbQuery = jest.fn();

jest.unstable_mockModule('../db.js', () => ({
    default: { query: dbQuery }
}));

jest.unstable_mockModule('jsonwebtoken', () => ({
    default: { verify: jest.fn() }
}));

process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const { default: chatRouter, buildMessage, lookupUsername } = await import('../routes/chat.js');
const jwt = (await import('jsonwebtoken')).default;

function createApp(ioMock) {
    const app = express();
    app.use(express.json());
    if (ioMock) {
        app.set('io', ioMock);
    }
    app.use('/', chatRouter);
    // eslint-disable-next-line
    app.use((err, req, res, _next) => {
        res.status(500).json({ error: err.message });
    });
    return app;
}

describe('Chat Routes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('GET /:streamId returns 404 — no chat history is stored', async () => {
        const response = await request(createApp()).get('/1?limit=10');

        expect(response.status).toBe(404);
        expect(dbQuery).not.toHaveBeenCalled();
    });

    test('POST /:streamId requires authentication', async () => {
        const response = await request(createApp()).post('/1').send({ message: 'hi' });
        expect(response.status).toBe(401);
    });

    test('POST /:streamId rejects empty message when authenticated', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValue([{ username: 'alice' }]);

        const response = await request(createApp())
            .post('/1')
            .set('Authorization', 'Bearer valid-token')
            .send({ message: '   ' });

        expect(response.status).toBe(400);
    });

    test('POST /:streamId broadcasts an authenticated message without persisting it', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValueOnce([{ username: 'alice' }]);

        const emitted = [];
        const ioMock = {
            to: jest.fn(() => ({ emit: jest.fn((event, payload) => emitted.push({ event, payload })) }))
        };

        const response = await request(createApp(ioMock))
            .post('/1')
            .set('Authorization', 'Bearer valid-token')
            .send({ message: 'hello chat' });

        expect(response.status).toBe(201);
        expect(response.body.message).toMatchObject({
            username: 'alice',
            message: 'hello chat',
            streamId: '1',
            userId: 7
        });
        expect(String(response.body.message.id)).toMatch(/^mem-/);
        expect(ioMock.to).toHaveBeenCalledWith('stream:1');
        expect(emitted[0].event).toBe('chat-message');
        expect(emitted[0].payload).toEqual(response.body.message);

        const queries = dbQuery.mock.calls.map((call) => String(call[0]));
        expect(queries.some((q) => /INSERT/i.test(q))).toBe(false);
        expect(queries.every((q) => /SELECT username FROM users/i.test(q))).toBe(true);
    });

    test('POST /:streamId strips control characters and flattens line breaks', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValueOnce([{ username: 'alice' }]);

        const response = await request(createApp())
            .post('/alice')
            .set('Authorization', 'Bearer valid-token')
            .send({ message: 'hi\u0000\nthere\u202E' });

        expect(response.status).toBe(201);
        expect(response.body.message.message).toBe('hi there');
    });

    test('POST /:streamId rejects non-string and too long messages', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });

        for (const message of [{ text: 'hi' }, 'x'.repeat(501)]) {
            const response = await request(createApp())
                .post('/alice')
                .set('Authorization', 'Bearer valid-token')
                .send({ message });
            expect(response.status).toBe(400);
            expect(response.body.error).toBe('Message must be between 1 and 500 characters');
        }
        expect(dbQuery).not.toHaveBeenCalled();
    });

    test('POST /:streamId rejects stream ids with unexpected characters', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });

        const response = await request(createApp())
            .post(`/${encodeURIComponent('alice<script>')}`)
            .set('Authorization', 'Bearer valid-token')
            .send({ message: 'hi' });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe('Invalid stream id');
    });

    test('POST /:streamId rejects messages from a user that no longer exists', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValue([]);

        const response = await request(createApp())
            .post('/1')
            .set('Authorization', 'Bearer valid-token')
            .send({ message: 'hello' });

        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: 'User not found' });
    });

    test('POST /:streamId surfaces database failures through the error handler', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });
        dbQuery.mockRejectedValue(new Error('database unavailable'));

        const response = await request(createApp())
            .post('/1')
            .set('Authorization', 'Bearer valid-token')
            .send({ message: 'hello' });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'database unavailable' });
    });

    test('POST /:streamId posts without broadcasting when no io server is attached', async () => {
        jwt.verify.mockReturnValue({ userId: 7 });
        dbQuery.mockResolvedValueOnce([{ username: 'alice' }]);

        const response = await request(createApp())
            .post('/1')
            .set('Authorization', 'Bearer valid-token')
            .send({ message: 'no socket here' });

        expect(response.status).toBe(201);
        expect(response.body.message.message).toBe('no socket here');
    });

    describe('buildMessage fallbacks', () => {
        test('generates an id and defaults when the row is empty', () => {
            const message = buildMessage({}, undefined, undefined, undefined);

            expect(String(message.id)).toMatch(/^mem-\d+-/);
            expect(message.streamId).toBe('');
            expect(message.userId).toBeNull();
            expect(message.username).toBe('unknown');
            expect(message.message).toBe('');
            expect(Number.isNaN(Date.parse(message.createdAt))).toBe(false);
        });

        test('uses camelCase streamId and fallbacks for user, username and text', () => {
            const message = buildMessage(
                { streamId: 'alice', username: 'alice-row' },
                undefined,
                'fallback text',
                42
            );

            expect(message.streamId).toBe('alice');
            expect(message.userId).toBe(42);
            expect(message.username).toBe('alice-row');
            expect(message.message).toBe('fallback text');
        });

        test('serializes Date timestamps to ISO strings', () => {
            const date = new Date('2026-01-01T00:00:00.000Z');
            const message = buildMessage({ created_at: date }, 'alice');

            expect(message.createdAt).toBe('2026-01-01T00:00:00.000Z');
        });
    });

    describe('lookupUsername', () => {
        test('returns null when the query returns no rows value', async () => {
            dbQuery.mockResolvedValue(null);

            await expect(lookupUsername(7)).resolves.toBeNull();
        });

        test('returns the username of the first row', async () => {
            dbQuery.mockResolvedValue([{ username: 'alice' }]);

            await expect(lookupUsername(7)).resolves.toBe('alice');
        });
    });

    test('POST /:streamId rejects invalid token', async () => {
        jwt.verify.mockImplementation(() => {
            throw new Error('invalid');
        });

        const response = await request(createApp())
            .post('/1')
            .set('Authorization', 'Bearer bad-token')
            .send({ message: 'hi' });

        expect(response.status).toBe(401);
    });
});
