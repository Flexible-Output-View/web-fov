const DATABASE_UNAVAILABLE_CODES = new Set([
    'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET',
    'ECONNABORTED', 'EPIPE', '57P01', '57P02', '57P03'
]);

// True when the failure means "PostgreSQL is not there" (connection refused,
// host gone, server shut down) rather than a bug in the query itself. Callers
// map it to 503 so DB-backed routes degrade instead of answering 500 (D19).
// Kept out of db.js so modules that must load without a pool (and their tests'
// db.js mocks) can still classify errors.
export function isDatabaseUnavailable(err) {
    if (!err) {
        return false;
    }
    const code = err.code || err.cause?.code;
    if (code) {
        return DATABASE_UNAVAILABLE_CODES.has(code) || String(code).startsWith('08');
    }
    const message = err.message || '';
    return message.includes('Connection terminated') || message.includes('timeout exceeded when trying to connect');
}
