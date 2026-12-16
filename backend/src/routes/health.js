import express from 'express';
import db from '../db.js';

export const HEALTH_TIMEOUT_MS = 2000;

// GET /api/health -> liveness probe; also verifies the database answers.
// The query is bounded by a timeout below the 5s Docker healthcheck timeout,
// and failures return a generic body (internal details stay in server logs).
export function createHealthRouter(query = (text) => db.query(text), timeoutMs = HEALTH_TIMEOUT_MS) {
    const router = express.Router();

    router.get('/', async (req, res) => {
        let timer;
        try {
            const timeout = new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error('health db timeout')), timeoutMs);
            });
            const queryPromise = Promise.resolve().then(() => query('SELECT 1'));
            queryPromise.catch(() => {});
            await Promise.race([queryPromise, timeout]);
            res.json({ ok: true, db: 'up', uptimeSeconds: Math.round(process.uptime()) });
        } catch (err) {
            // The request logger writes the single 503 line with this detail.
            res.locals.error = { message: err.message };
            res.status(503).json({ ok: false, db: 'down' });
        } finally {
            clearTimeout(timer);
        }
    });

    return router;
}

export default createHealthRouter();
