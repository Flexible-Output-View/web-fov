import { jest } from '@jest/globals';
import {
    createLogger,
    formatLogLine,
    getLogLevel,
    writeLog
} from '../logger.js';

describe('logger', () => {
    const originalLevel = process.env.LOG_LEVEL;

    afterEach(() => {
        jest.restoreAllMocks();
        if (originalLevel === undefined) {
            delete process.env.LOG_LEVEL;
        } else {
            process.env.LOG_LEVEL = originalLevel;
        }
    });

    test('formats an ISO time, a level, a component and JSON context', () => {
        const line = formatLogLine(
            'info',
            'api',
            'GET /api/health 200',
            { requestId: 'b7f3c2', durationMs: 1.2 },
            new Date('2026-12-10T15:41:05.010Z')
        );

        expect(line).toBe(
            '2026-12-10T15:41:05.010Z INFO  [api] GET /api/health 200 '
            + '{"requestId":"b7f3c2","durationMs":1.2}'
        );
    });

    test('writes warnings and errors to stderr, info to stdout', () => {
        process.env.LOG_LEVEL = 'debug';
        const stdout = jest.spyOn(console, 'log').mockImplementation(() => {});
        const stderr = jest.spyOn(console, 'error').mockImplementation(() => {});
        const log = createLogger('ingest');

        log.error('failure', { streamId: 'u1' });
        log.warn('warning');
        log.info('started');
        log.debug('details');

        expect(stderr).toHaveBeenCalledTimes(2);
        expect(stdout).toHaveBeenCalledTimes(2);
        expect(stderr.mock.calls[0][0]).toMatch(/^.+Z ERROR \[ingest\] failure \{"streamId":"u1"\}$/);
        expect(stderr.mock.calls[1][0]).toMatch(/^.+Z WARN {2}\[ingest\] warning$/);
        expect(stdout.mock.calls[0][0]).toMatch(/^.+Z INFO {2}\[ingest\] started$/);
        expect(stdout.mock.calls[1][0]).toMatch(/^.+Z DEBUG \[ingest\] details$/);
    });

    test('hides debug lines at the default level', () => {
        delete process.env.LOG_LEVEL;
        const stdout = jest.spyOn(console, 'log').mockImplementation(() => {});

        writeLog('debug', 'ingest', 'progress');

        expect(stdout).not.toHaveBeenCalled();
    });

    test('falls back to info for an unknown LOG_LEVEL', () => {
        process.env.LOG_LEVEL = 'verbose';
        expect(getLogLevel()).toBe('info');
    });

    test('never throws when the context cannot be serialised', () => {
        const circular = {};
        circular.self = circular;
        const stdout = jest.spyOn(console, 'log').mockImplementation(() => {});

        writeLog('info', 'api', 'cycle', circular);

        expect(stdout).toHaveBeenCalledWith(expect.stringMatching(/INFO {2}\[api\] cycle$/));
    });
});
