import { randomBytes } from 'crypto';
import { createLogger } from '../logger.js';

const log = createLogger('api');

export function createRequestId() {
    return randomBytes(3).toString('hex');
}

function durationMs(startedAt) {
    const elapsed = Number(process.hrtime.bigint() - startedAt) / 1e6;
    return Math.round(elapsed * 10) / 10;
}

/**
 * One structured line per request, written when the answer is sent.
 *
 * Client errors (4xx) stay at INFO: a bad request is not a server incident.
 * Server errors (5xx) are logged at ERROR with the error stored on
 * `res.locals.error` by the error handler, so the stack trace is never
 * printed twice.
 */
export function requestLogger(req, res, next) {
    const startedAt = process.hrtime.bigint();
    const requestId = createRequestId();
    req.requestId = requestId;
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);

    res.on('finish', () => {
        const status = res.statusCode;
        const path = (req.originalUrl || req.url || '').split('?')[0];

        // Video segments are requested every couple of seconds by every
        // viewer. Logging them would recreate the flood this debt item is
        // about, so only API and page requests get a line.
        if (path === '/api/hls' || path.startsWith('/api/hls/')) {
            return;
        }

        const context = {
            requestId,
            method: req.method,
            path,
            status,
            durationMs: durationMs(startedAt)
        };

        const error = res.locals?.error;
        if (error) {
            context.error = error;
        }

        const message = `${req.method} ${path} ${status}`;
        if (status >= 500) {
            log.error(message, context);
        } else {
            log.info(message, context);
        }
    });

    next();
}

export default requestLogger;
