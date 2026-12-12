import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

jest.unstable_mockModule('../db.js', () => ({
    default: {
        query: jest.fn()
    }
}));

const { default: db } = await import('../db.js');
const { default: healthRouter } = await import('../routes/health.js');

describe('Health route', () => {
    let app;

    beforeEach(() => {
        app = express();
        app.use('/health', healthRouter);
        jest.clearAllMocks();
    });

    test('returns ok when the database answers', async () => {
        db.query.mockResolvedValue([{ '?column?': 1 }]);

        const response = await request(app).get('/health');

        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(response.body.db).toBe('up');
    });
});
