import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';
import { requestLogger } from '../middleware/requestLogger.js';
import { errorHandler } from '../middleware/errorHandler.js';

function createApp() {
    const app = express();
    app.use(requestLogger);
    app.use(express.json());
    app.get('/ok', (req, res) => res.json({ ok: true }));
    app.get('/client', (req, res, next) => {
        next(Object.assign(new Error('bad input'), { status: 400 }));
    });
    app.get('/boom', (req, res, next) => {
        next(new Error('boom'));
    });
    app.post('/json', (req, res) => res.json({ ok: true }));
    app.get('/api/hls/:file', (req, res) => res.send('segment'));
    app.use(errorHandler);
    return app;
}

describe('request logger and error handler', () => {
    let stdout;
    let stderr;

    beforeEach(() => {
        stdout = jest.spyOn(console, 'log').mockImplementation(() => {});
        stderr = jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('logs one INFO line for a successful request, with a request id and a duration', async () => {
        const response = await request(createApp()).get('/ok');

        expect(response.status).toBe(200);
        expect(response.headers['x-request-id']).toMatch(/^[0-9a-f]{6}$/);
        expect(stderr).not.toHaveBeenCalled();
        expect(stdout).toHaveBeenCalledTimes(1);
        expect(stdout.mock.calls[0][0]).toMatch(
            /^\d{4}-\d{2}-\d{2}T.+Z INFO {2}\[api\] GET \/ok 200 \{"requestId":"[0-9a-f]{6}","method":"GET","path":"\/ok","status":200,"durationMs":[\d.]+\}$/
        );
    });

    test('logs a client error once, at INFO, without a stack trace', async () => {
        const response = await request(createApp()).get('/client');

        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: 'bad input' });
        expect(stderr).not.toHaveBeenCalled();
        expect(stdout).toHaveBeenCalledTimes(1);
        const line = stdout.mock.calls[0][0];
        expect(line).toContain('INFO  [api] GET /client 400');
        expect(line).toContain('"error":{"message":"bad input"}');
        expect(line).not.toContain('"stack"');
    });

    test('logs a server error once, at ERROR, with the stack and a generic answer', async () => {
        const response = await request(createApp()).get('/boom');

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Internal Server Error' });
        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).toHaveBeenCalledTimes(1);
        const line = stderr.mock.calls[0][0];
        expect(line).toContain('ERROR [api] GET /boom 500');
        expect(line).toContain('"message":"boom"');
        expect(line).toContain('"stack":"Error: boom');
    });

    test('does not log HLS video segments', async () => {
        const response = await request(createApp()).get('/api/hls/seg00001.ts');

        expect(response.status).toBe(200);
        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });

    test('does not log a malformed request body', async () => {
        const response = await request(createApp())
            .post('/json')
            .set('Content-Type', 'application/json')
            .send('{"password":"super-secret","x":');

        expect(response.status).toBe(400);
        expect(stderr).not.toHaveBeenCalled();
        expect(stdout).toHaveBeenCalledTimes(1);
        const line = stdout.mock.calls[0][0];
        expect(line).toContain('Malformed JSON in request body');
        expect(line).not.toContain('super-secret');
    });
});
