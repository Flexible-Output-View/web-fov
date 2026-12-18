import { jest } from '@jest/globals';

const poolQuery = jest.fn();
const poolConnect = jest.fn();
let poolErrorHandler;
const poolOn = jest.fn((event, handler) => {
    if (event === 'error') {
        poolErrorHandler = handler;
    }
});

jest.unstable_mockModule('pg', () => ({
    Pool: jest.fn(() => ({
        query: poolQuery,
        connect: poolConnect,
        on: poolOn
    }))
}));

const { default: db, isDatabaseUnavailable } = await import('../db.js');

describe('Database Module', () => {
    afterEach(() => {
        jest.clearAllMocks();
        jest.restoreAllMocks();
    });

    test('registers a pool error handler that logs instead of throwing (D19)', () => {
        expect(poolOn).toHaveBeenCalledWith('error', expect.any(Function));
        expect(typeof poolErrorHandler).toBe('function');
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        expect(() => poolErrorHandler(new Error('terminating connection due to administrator command'))).not.toThrow();
        expect(errorSpy).toHaveBeenCalledWith(
            expect.stringContaining('ERROR [db] PostgreSQL pool error')
        );
        expect(errorSpy.mock.calls[0][0]).toContain('terminating connection due to administrator command');
    });

    test('isDatabaseUnavailable recognises a stopped PostgreSQL', () => {
        const withCode = (code) => Object.assign(new Error('boom'), { code });

        expect(isDatabaseUnavailable(withCode('ECONNREFUSED'))).toBe(true);
        expect(isDatabaseUnavailable(withCode('ENOTFOUND'))).toBe(true);
        expect(isDatabaseUnavailable(withCode('57P01'))).toBe(true);
        expect(isDatabaseUnavailable(withCode('08006'))).toBe(true);
        expect(isDatabaseUnavailable(new Error('Connection terminated unexpectedly'))).toBe(true);
        expect(isDatabaseUnavailable(new Error('timeout exceeded when trying to connect'))).toBe(true);
        expect(isDatabaseUnavailable(Object.assign(new Error('boom'), { cause: { code: 'ECONNRESET' } }))).toBe(true);
    });

    test('isDatabaseUnavailable leaves ordinary errors alone', () => {
        expect(isDatabaseUnavailable(null)).toBe(false);
        expect(isDatabaseUnavailable(new Error('boom'))).toBe(false);
        expect(isDatabaseUnavailable(Object.assign(new Error('duplicate key'), { code: '23505' }))).toBe(false);
    });

    test('exports the pool and adapter methods', () => {
        expect(typeof db.getClient).toBe('function');
        expect(typeof db.query).toBe('function');
        expect(db.pool).toBeDefined();
    });

    describe('getClient', () => {
        test('delegates to the pool connection method', async () => {
            const client = { release: jest.fn() };
            poolConnect.mockResolvedValue(client);

            await expect(db.getClient()).resolves.toBe(client);
            expect(poolConnect).toHaveBeenCalledTimes(1);
        });
    });

    describe('query', () => {
        test('converts question-mark placeholders and returns rows', async () => {
            poolQuery.mockResolvedValue({ rows: [{ id: 1 }] });

            await expect(db.query('SELECT * FROM users WHERE id = ? AND name = ?', [1, 'Ada']))
                .resolves.toEqual([{ id: 1 }]);
            expect(poolQuery).toHaveBeenCalledWith(
                'SELECT * FROM users WHERE id = $1 AND name = $2',
                [1, 'Ada']
            );
        });

        test('leaves SQL without parameters unchanged', async () => {
            poolQuery.mockResolvedValue({ rows: [] });

            await expect(db.query('SELECT NOW()')).resolves.toEqual([]);
            expect(poolQuery).toHaveBeenCalledWith('SELECT NOW()', []);
        });
    });
});
