import { isDatabaseUnavailable } from '../utils/dbError.js';

// One line for the logs: never the raw error object. A malformed-JSON error
// carries the request body (passwords included) and used to be dumped in full
// with its stack trace (debt item D21).
function logDetail(err) {
    if (err?.type === 'entity.parse.failed') {
        return 'Malformed JSON in request body';
    }
    const message = err?.message ? String(err.message) : 'Internal Server Error';
    return message.split('\n')[0];
}

export function createErrorHandler(log = (...args) => console.error(...args)) {
    // Express recognises an error handler by its 4 arguments.
    return (err, req, res, _next) => {
        const databaseUnavailable = isDatabaseUnavailable(err);
        const status = databaseUnavailable ? 503 : err?.status || err?.statusCode || 500;
        const path = req.path || (req.url || '').split('?')[0];
        log(`${req.method} ${path} ${status}: ${logDetail(err)}`);
        res.status(status).json({
            error: databaseUnavailable
                ? 'Database unavailable'
                : status < 500 && err.expose !== false ? err.message : 'Internal Server Error'
        });
    };
}

export const errorHandler = createErrorHandler();

export default errorHandler;
