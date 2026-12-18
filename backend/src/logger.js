/**
 * Structured backend logger (debt item D15).
 *
 * Every line follows the same shape:
 *
 *   2026-12-10T15:37:54.123Z ERROR [db] Connection to PostgreSQL lost {"code":"57P01"}
 *
 * - the time is an ISO 8601 timestamp in UTC, so it survives being copied out
 *   of Docker;
 * - the level and the component say what failed and where;
 * - the optional JSON context carries the identifiers needed to act.
 *
 * FFmpeg output is routed through this module too: progress lines land at
 * `debug` (hidden unless LOG_LEVEL=debug), errors stay at `error`.
 */

const LEVELS = Object.freeze({
    error: 0,
    warn: 1,
    info: 2,
    debug: 3
});

const DEFAULT_LEVEL = 'info';

export function getLogLevel() {
    const configured = String(process.env.LOG_LEVEL || DEFAULT_LEVEL).trim().toLowerCase();
    return Object.hasOwn(LEVELS, configured) ? configured : DEFAULT_LEVEL;
}

function isEnabled(level) {
    return LEVELS[level] <= LEVELS[getLogLevel()];
}

function formatContext(context) {
    if (context === undefined || context === null) {
        return '';
    }

    try {
        return ` ${JSON.stringify(context)}`;
    } catch {
        // A circular or otherwise unserialisable object must never break a
        // request or a stream: log the line without its context instead.
        return '';
    }
}

export function formatLogLine(level, component, message, context = undefined, date = new Date()) {
    const timestamp = date instanceof Date ? date.toISOString() : new Date(date).toISOString();
    const label = level.toUpperCase().padEnd(5);
    return `${timestamp} ${label} [${component}] ${message}${formatContext(context)}`;
}

export function writeLog(level, component, message, context = undefined) {
    if (!isEnabled(level)) {
        return;
    }

    const line = formatLogLine(level, component, message, context);
    if (level === 'error' || level === 'warn') {
        console.error(line);
    } else {
        console.log(line);
    }
}

export function createLogger(component) {
    return {
        error: (message, context) => writeLog('error', component, message, context),
        warn: (message, context) => writeLog('warn', component, message, context),
        info: (message, context) => writeLog('info', component, message, context),
        debug: (message, context) => writeLog('debug', component, message, context)
    };
}
