import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

const { createHealthRouter } = await import('../routes/health.js');
const { default: db } = await import('../db.js');

function appWith(query, timeoutMs) {
    const app = express();
    app.use('/health', createHealthRouter(query, timeoutMs));
    return app;
}

describe('Health route', () => {
    beforeEach(() => {
        jest.restoreAllMocks();
    });

    test('returns ok when the database answers', async () => {
        const query = jest.fn().mockResolvedValue([{ '?column?': 1 }]);

        const response = await request(appWith(query)).get('/health');

        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(response.body.db).toBe('up');
        expect(typeof response.body.uptimeSeconds).toBe('number');
        expect(query).toHaveBeenCalledWith('SELECT 1');
    });

    test('returns a generic 503 without leaking the database error', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const query = jest.fn().mockRejectedValue(new Error('boom: password authentication failed'));

        const response = await request(appWith(query)).get('/health');

        expect(response.status).toBe(503);
        expect(response.body).toEqual({ ok: false, db: 'down' });
        expect(JSON.stringify(response.body)).not.toContain('boom');
    });

    test('returns 503 when the database never answers', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const query = jest.fn().mockImplementation(() => new Promise(() => {}));

        const response = await request(appWith(query, 10)).get('/health');

        expect(response.status).toBe(503);
        expect(response.body).toEqual({ ok: false, db: 'down' });
    });

    test('uses the default database query when no override is supplied', async () => {
        const querySpy = jest.spyOn(db, 'query').mockResolvedValue([{ '?column?': 1 }]);

        try {
            const response = await request(appWith(undefined)).get('/health');

            expect(response.status).toBe(200);
            expect(response.body).toMatchObject({ ok: true, db: 'up' });
            expect(querySpy).toHaveBeenCalledWith('SELECT 1');
        } finally {
            querySpy.mockRestore();
        }
    });
});
