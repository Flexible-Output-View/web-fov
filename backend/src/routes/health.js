import express from 'express';
import db from '../db.js';

const router = express.Router();

// GET /api/health -> liveness probe (also verifies the database answers)
router.get('/', async (req, res) => {
    try {
        await db.query('SELECT 1');
        res.json({ ok: true, db: 'up', uptime: Date.now() });
    } catch (err) {
        res.status(503).json({ ok: false, db: 'down', error: err.message });
    }
});

export default router;
