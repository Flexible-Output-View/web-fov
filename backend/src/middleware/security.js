import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { resolveUserId } from './auth.js';
import { CHAT_MESSAGE_LIMIT } from '../utils/throttle.js';

const MINUTE = 60 * 1000;

const LARGE_BODY_ROUTES = [
    { method: 'PUT', path: '/api/users/me' },
    { method: 'PUT', path: '/api/streams/me' }
];

const SENSITIVE_ROUTES = [
    { method: 'POST', path: '/api/auth/login' },
    { method: 'POST', path: '/api/auth/register' },
    { method: 'PUT', path: '/api/users/me/password' },
    { method: 'DELETE', path: '/api/users/me' }
];

function normalizePath(path) {
    return path.length > 1 ? path.replace(/\/+$/, '').toLowerCase() : path;
}

function matches(routes, req) {
    const path = normalizePath(req.path);
    return routes.some((route) => route.method === req.method && route.path === path);
}

function userOrIpKey(req) {
    const userId = resolveUserId(req);
    return userId ? `user:${userId}` : `ip:${req.ip}`;
}

function tooManyRequests(message) {
    return (req, res, next, options) => {
        res.status(options.statusCode).json({ error: message });
    };
}

export const RATE_LIMITS = {
    api: { windowMs: MINUTE, limit: 1500 },
    sensitive: { windowMs: 15 * MINUTE, limit: 20 },
    uploads: { windowMs: 15 * MINUTE, limit: 60 },
    chat: CHAT_MESSAGE_LIMIT,
    ingest: { windowMs: MINUTE, limit: 30 }
};

export function createRateLimiters(limits = RATE_LIMITS) {
    const common = { standardHeaders: 'draft-7', legacyHeaders: false };

    return {
        api: rateLimit({
            ...common,
            ...limits.api,
            skip: (req) => !req.path.toLowerCase().startsWith('/api/')
                || req.path.toLowerCase().startsWith('/api/hls/'),
            handler: tooManyRequests('Too many requests, please try again later')
        }),
        sensitive: rateLimit({
            ...common,
            ...limits.sensitive,
            skipSuccessfulRequests: true,
            skip: (req) => !matches(SENSITIVE_ROUTES, req),
            handler: tooManyRequests('Too many attempts, please try again later')
        }),
        uploads: rateLimit({
            ...common,
            ...limits.uploads,
            keyGenerator: userOrIpKey,
            skip: (req) => !matches(LARGE_BODY_ROUTES, req),
            handler: tooManyRequests('Too many updates, please try again later')
        }),
        chat: rateLimit({
            ...common,
            ...limits.chat,
            keyGenerator: userOrIpKey,
            skip: (req) => req.method !== 'POST' || !req.path.toLowerCase().startsWith('/api/chat/'),
            handler: tooManyRequests('Too many messages, slow down')
        }),
        ingest: rateLimit({
            ...common,
            ...limits.ingest,
            skip: (req) => req.method !== 'POST' || !req.path.toLowerCase().startsWith('/api/ffmpeg/'),
            handler: tooManyRequests('Too many requests, please try again later')
        })
    };
}

export function jsonBodyParser() {
    const large = express.json({ limit: '9mb' });
    const small = express.json({ limit: '100kb' });
    return (req, res, next) => (matches(LARGE_BODY_ROUTES, req) ? large : small)(req, res, next);
}

export function securityHeaders() {
    const apiHeaders = helmet({
        contentSecurityPolicy: {
            useDefaults: false,
            directives: {
                defaultSrc: ["'none'"],
                frameAncestors: ["'none'"]
            }
        },
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        strictTransportSecurity: { maxAge: 15552000, includeSubDomains: false }
    });
    const docsHeaders = helmet({
        contentSecurityPolicy: false,
        strictTransportSecurity: { maxAge: 15552000, includeSubDomains: false }
    });
    return (req, res, next) => (req.path.startsWith('/api-docs') ? docsHeaders : apiHeaders)(req, res, next);
}

export function parseTrustProxy(value) {
    if (value === undefined || value === '') {
        return 'loopback, linklocal, uniquelocal';
    }
    if (value === 'true' || value === 'false') {
        return value === 'true';
    }
    return /^\d+$/.test(value) ? Number(value) : value;
}

export function applySecurity(app, { limits = RATE_LIMITS, trustProxy = process.env.TRUST_PROXY } = {}) {
    app.disable('x-powered-by');
    app.set('trust proxy', parseTrustProxy(trustProxy));
    app.use(securityHeaders());

    const limiters = createRateLimiters(limits);
    app.use(limiters.api, limiters.sensitive, limiters.uploads, limiters.chat, limiters.ingest);
    app.use(jsonBodyParser());

    return limiters;
}
