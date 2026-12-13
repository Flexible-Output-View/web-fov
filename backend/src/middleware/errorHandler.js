/**
 * Central error handler.
 *
 * It only builds the answer and records a log-safe description of the error on
 * `res.locals.error`; the request logger writes the single log line when the
 * response is sent. This keeps one line per failed request and never logs the
 * request body (debt items D15 and D21).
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

export function createErrorHandler() {
    // Express recognises an error handler by its 4 arguments.
    return (err, req, res, _next) => {
        const status = err?.status || err?.statusCode || 500;
        res.locals.error = logSafeError(err, status);

        res.status(status).json({
            error: status < 500 && err?.expose !== false ? err.message : 'Internal Server Error'
        });
    };
}

export const errorHandler = createErrorHandler();

export default errorHandler;
