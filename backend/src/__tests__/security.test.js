import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';
import { applySecurity, parseTrustProxy, RATE_LIMITS } from '../middleware/security.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

const SMALL_LIMITS = {
    api: { windowMs: 60000, limit: 5 },
    sensitive: { windowMs: 60000, limit: 2 },
    uploads: { windowMs: 60000, limit: 2 },
    chat: { windowMs: 60000, limit: 2 },
    ingest: { windowMs: 60000, limit: 2 }
};

function tokenFor(userId) {
    return `Bearer ${jwt.sign({ userId }, 'test-secret')}`;
}

function createApp(options = {}) {
    const app = express();
    applySecurity(app, options);
    app.get('/api/ip', (req, res) => res.json({ ip: req.ip }));
    app.post('/api/auth/login', (req, res) => {
        res.status(req.body.password === 'good' ? 200 : 401).json({});
    });
    app.put('/api/users/me', (req, res) => res.json({ size: JSON.stringify(req.body).length }));
    app.put('/api/streams/me', (req, res) => res.json({ ok: true }));
    app.post('/api/chat/:streamId', (req, res) => res.status(201).json({}));
    app.post('/api/ffmpeg/register', (req, res) => res.json({}));
    app.get('/api/hls/:file', (req, res) => res.send('segment'));
    app.get('/api-docs', (req, res) => res.send('<html></html>'));
    app.get('/', (req, res) => res.json({ ok: true }));
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
    return app;
}

describe('security middleware', () => {
    test('sends hardening headers on API responses', async () => {
        const response = await request(createApp()).get('/api/ip');

        expect(response.headers['x-powered-by']).toBeUndefined();
        expect(response.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
        expect(response.headers['referrer-policy']).toBe('no-referrer');
        expect(response.headers['strict-transport-security']).toBe('max-age=15552000');
        expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
    });

    test('lets the Swagger UI run its scripts', async () => {
        const response = await request(createApp()).get('/api-docs');

        expect(response.headers['content-security-policy']).toBeUndefined();
        expect(response.headers['x-content-type-options']).toBe('nosniff');
    });

    test('reads the client IP through private proxies but ignores spoofed entries', async () => {
        const app = createApp();

        const direct = await request(app).get('/api/ip').set('X-Forwarded-For', '203.0.113.7');
        expect(direct.body.ip).toBe('203.0.113.7');

        const spoofed = await request(app)
            .get('/api/ip')
            .set('X-Forwarded-For', '198.51.100.1, 203.0.113.7, 172.18.0.2');
        expect(spoofed.body.ip).toBe('203.0.113.7');
    });

    test('parses the TRUST_PROXY setting', () => {
        expect(parseTrustProxy(undefined)).toBe('loopback, linklocal, uniquelocal');
        expect(parseTrustProxy('')).toBe('loopback, linklocal, uniquelocal');
        expect(parseTrustProxy('true')).toBe(true);
        expect(parseTrustProxy('false')).toBe(false);
        expect(parseTrustProxy('2')).toBe(2);
        expect(parseTrustProxy('10.0.0.0/8')).toBe('10.0.0.0/8');
    });

    test('accepts an explicit trust proxy setting', async () => {
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const response = await request(createApp({ trustProxy: 'false' }))
            .get('/api/ip')
            .set('X-Forwarded-For', '203.0.113.7');

        expect(response.body.ip).not.toBe('203.0.113.7');
        errorSpy.mockRestore();
    });

    test('limits API requests per IP but never HLS media or non-API routes', async () => {
        const app = createApp({ limits: SMALL_LIMITS });
        const from = (ip) => ({ 'X-Forwarded-For': ip });

        for (let i = 0; i < 5; i += 1) {
            expect((await request(app).get('/api/ip').set(from('203.0.113.1'))).status).toBe(200);
        }
        const blocked = await request(app).get('/api/ip').set(from('203.0.113.1'));
        expect(blocked.status).toBe(429);
        expect(blocked.body).toEqual({ error: 'Too many requests, please try again later' });
        expect(blocked.headers['ratelimit-policy']).toBeDefined();

        expect((await request(app).get('/api/ip').set(from('203.0.113.2'))).status).toBe(200);
        for (let i = 0; i < 10; i += 1) {
            expect((await request(app).get('/api/hls/seg.ts').set(from('203.0.113.1'))).status).toBe(200);
            expect((await request(app).get('/').set(from('203.0.113.1'))).status).toBe(200);
        }
    });

    test('counts only failed attempts on sensitive routes', async () => {
        const app = createApp({ limits: { ...SMALL_LIMITS, api: RATE_LIMITS.api } });
        const login = (password) => request(app)
            .post('/api/auth/login')
            .set('X-Forwarded-For', '203.0.113.3')
            .send({ password });

        for (let i = 0; i < 5; i += 1) {
            expect((await login('good')).status).toBe(200);
        }
        expect((await login('bad')).status).toBe(401);
        expect((await login('bad')).status).toBe(401);

        const blocked = await login('good');
        expect(blocked.status).toBe(429);
        expect(blocked.body).toEqual({ error: 'Too many attempts, please try again later' });
    });

    test('limits uploads per account rather than per IP', async () => {
        const app = createApp({ limits: { ...SMALL_LIMITS, api: RATE_LIMITS.api } });
        const update = (userId) => request(app)
            .put('/api/users/me')
            .set('Authorization', tokenFor(userId))
            .set('X-Forwarded-For', '203.0.113.4')
            .send({ bio: 'hi' });

        expect((await update(1)).status).toBe(200);
        expect((await update(1)).status).toBe(200);
        expect((await update(1)).status).toBe(429);
        expect((await update(2)).status).toBe(200);
        expect((await request(app).put('/api/streams/me').set('X-Forwarded-For', '203.0.113.4').send({})).status).toBe(200);
    });

    test('limits chat messages per account', async () => {
        const app = createApp({ limits: { ...SMALL_LIMITS, api: RATE_LIMITS.api } });
        const send = () => request(app).post('/api/chat/alice').set('Authorization', tokenFor(9)).send({ message: 'hi' });

        expect((await send()).status).toBe(201);
        expect((await send()).status).toBe(201);
        const blocked = await send();
        expect(blocked.status).toBe(429);
        expect(blocked.body).toEqual({ error: 'Too many messages, slow down' });
    });

    test('limits stream registration attempts', async () => {
        const app = createApp({ limits: { ...SMALL_LIMITS, api: RATE_LIMITS.api } });
        const register = () => request(app).post('/api/ffmpeg/register').set('X-Forwarded-For', '203.0.113.5').send({});

        expect((await register()).status).toBe(200);
        expect((await register()).status).toBe(200);
        expect((await register()).status).toBe(429);
    });

    test('allows large bodies only on the image upload routes', async () => {
        const app = createApp();
        const bigBody = { bio: 'x'.repeat(200 * 1024) };

        const upload = await request(app).put('/api/users/me').set('Authorization', tokenFor(1)).send(bigBody);
        expect(upload.status).toBe(200);

        const trailingSlash = await request(app).put('/api/users/me/').set('Authorization', tokenFor(1)).send(bigBody);
        expect(trailingSlash.status).toBe(200);

        const login = await request(app).post('/api/auth/login').send({ password: 'x'.repeat(200 * 1024) });
        expect(login.status).toBe(413);
    });
});
