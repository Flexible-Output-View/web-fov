import * as dotenv from 'dotenv';
dotenv.config();
import { Pool } from 'pg';
import { isDatabaseUnavailable } from './utils/dbError.js';
import { createLogger } from './logger.js';

export { isDatabaseUnavailable };

const log = createLogger('db');

const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USER || 'admin',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'fovwebdb',
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    keepAlive: true
});

// An idle client whose connection is closed (PostgreSQL stopped or restarted)
// emits 'error' on the pool. Without a listener Node turns it into an
// uncaught exception, which used to kill every live FFmpeg/HLS stream even
// though playback does not need the database (debt item D19). Log it and let
// the pool drop the dead client; the next query opens a fresh connection.
pool.on('error', (err) => {
    log.error('PostgreSQL pool error', { code: err.code, message: err.message });
});

function toPostgresPlaceholders(text) {
    let index = 0;
    return text.replace(/\?/g, () => `$${++index}`);
}

export default {
    pool,
    isDatabaseUnavailable,
    async query(text, params = []) {
        const sql = params.length > 0 ? toPostgresPlaceholders(text) : text;
        const res = await pool.query(sql, params);
        return res.rows;
    },
    async getClient() {
        return pool.connect();
    }
};