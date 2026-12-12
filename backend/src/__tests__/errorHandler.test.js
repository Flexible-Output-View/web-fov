import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

const { createErrorHandler, errorHandler } = await import('../middleware/errorHandler.js');
const { jsonBodyParser } = await import('../middleware/security.js');

function appWith(log) {
    const app = express();
    app.use(jsonBodyParser());
    app.post('/api/auth/login', (req, res) => res.json({ ok: true }));
    app.get('/db-down', (req, res, next) => next(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })));
    app.get('/boom', (req, res, next) => next(new Error('Twitch API error: Service Unavailable')));
    app.get('/bad-input', (req, res, next) => next(Object.assign(new Error('limit must be an integer'), { status: 400 })));
    app.get('/hidden', (req, res, next) => next(Object.assign(new Error('secret reason'), { status: 403, expose: false })));
    app.use(createErrorHandler(log));
    return app;
}

describe('Error handler (D19/D21)', () => {
    test('exports a 4-argument Express error handler', () => {
        expect(typeof errorHandler).toBe('function');
        expect(errorHandler.length).toBe(4);
    });

    test('answers 503 Database unavailable when PostgreSQL is down', async () => {
        const log = jest.fn();
        const response = await request(appWith(log)).get('/db-down');

        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: 'Database unavailable' });
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toContain('GET /db-down 503');
        expect(log.mock.calls[0][0]).not.toContain('\n');
    });

    test('logs malformed JSON on one line without the request body, password included', async () => {
        const log = jest.fn();
        const response = await request(appWith(log))
            .post('/api/auth/login')
            .set('Content-Type', 'application/json')
            .send('{"login":"FOVDemo","password":"MySecretPassw0rd!",}');

        expect(response.status).toBe(400);
        expect(log).toHaveBeenCalledTimes(1);
        const line = log.mock.calls[0][0];
        expect(line).toContain('POST /api/auth/login 400');
        expect(line).toContain('Malformed JSON in request body');
        expect(line).not.toContain('MySecretPassw0rd');
        expect(line).not.toContain('\n');
        expect(JSON.stringify(response.body)).not.toContain('MySecretPassw0rd');
    });

    test('keeps the client message for exposed 4xx errors', async () => {
        const log = jest.fn();
        const response = await request(appWith(log)).get('/bad-input');

        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: 'limit must be an integer' });
    });

    test('hides non-exposed 4xx messages behind a generic answer', async () => {
        const log = jest.fn();
        const response = await request(appWith(log)).get('/hidden');

        expect(response.status).toBe(403);
        expect(response.body).toEqual({ error: 'Internal Server Error' });
    });

    test('answers a generic 500 without leaking the internal message', async () => {
        const log = jest.fn();
        const response = await request(appWith(log)).get('/boom');

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Internal Server Error' });
        expect(log.mock.calls[0][0]).toContain('GET /boom 500');
        expect(log.mock.calls[0][0]).not.toContain('\n');
    });
});
