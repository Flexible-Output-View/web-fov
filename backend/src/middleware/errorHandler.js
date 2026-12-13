import { isDatabaseUnavailable } from '../utils/dbError.js';

/**
 * Central error handler.
 *
 * It builds the answer and records a log-safe description of the error on
 * `res.locals.error`; the request logger writes the single log line when the
 * response is sent. This keeps one line per failed request and never logs the
 * request body (debt items D15, D19 and D21).
 *
 * `createErrorHandler(log)` accepts an optional logger for callers that do not
 * use the request logger (tests and small standalone apps).
 */

function logSafeError(err, status) {
    if (err?.type === 'entity.parse.failed') {
        return { message: 'Malformed JSON in request body' };
    }

    const error = {};
    if (typeof err?.message === 'string' && err.message.length > 0) {
        error.message = err.message.split('\n')[0];
    }
    if (typeof err?.code === 'string') {
        error.code = err.code;
    }
    if (status >= 500 && typeof err?.stack === 'string') {
        error.stack = err.stack;
    }
    return Object.keys(error).length > 0 ? error : undefined;
}

export function createErrorHandler(log = null) {
    // Express recognises an error handler by its 4 arguments.
    return (err, req, res, _next) => {
        const databaseUnavailable = isDatabaseUnavailable(err);
        const status = databaseUnavailable ? 503 : err?.status || err?.statusCode || 500;
        res.locals.error = logSafeError(err, status);

        if (typeof log === 'function') {
            const path = (req.originalUrl || req.url || '').split('?')[0];
            const detail = res.locals.error?.message || 'Internal Server Error';
            log(`${req.method} ${path} ${status}: ${detail}`);
        }

        res.status(status).json({
            error: databaseUnavailable
                ? 'Database unavailable'
                : status < 500 && err?.expose !== false ? err.message : 'Internal Server Error'
        });
    };
}

export const errorHandler = createErrorHandler();

export default errorHandler;
