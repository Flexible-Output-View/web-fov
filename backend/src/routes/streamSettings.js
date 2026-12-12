import express from 'express';
import db from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { ffmpegProcesses, registeredStreams } from '../mediaServer.mjs';
import {
    STREAM_VISIBILITIES,
    getOrCreateSettings,
    rotateStreamKey,
    serializeSettings,
    toPublicStreamId,
    toStreamHandle,
    updateSettings
} from '../streamSettings.js';
import { sanitizeText, validateImageDataUrl } from '../utils/validation.js';

const router = express.Router();

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_TITLE_LENGTH = 255;
const MAX_DESCRIPTION_LENGTH = 2000;

// These responses contain a secret (the stream key): never cache them.
router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    next();
});

function validateUpdate(body = {}) {
    const errors = {};
    const updates = {};

    if (body.title !== undefined) {
        const title = sanitizeText(body.title, { maxLength: MAX_TITLE_LENGTH, required: true });
        if (title.error) {
            errors.title = `Title ${title.error}`;
        } else {
            updates.title = title.value;
        }
    }

    if (body.description !== undefined) {
        const description = sanitizeText(body.description, { maxLength: MAX_DESCRIPTION_LENGTH, multiline: true });
        if (description.error) {
            errors.description = `Description ${description.error}`;
        } else {
            updates.description = description.value;
        }
    }

    if (body.visibility !== undefined) {
        if (!STREAM_VISIBILITIES.includes(body.visibility)) {
            errors.visibility = `Visibility must be one of: ${STREAM_VISIBILITIES.join(', ')}`;
        } else {
            updates.visibility = body.visibility;
        }
    }

    if (body.thumbnailUrl !== undefined) {
        const thumbnail = validateImageDataUrl(body.thumbnailUrl, { maxBytes: MAX_IMAGE_BYTES });
        if (thumbnail.error) {
            errors.thumbnailUrl = `Thumbnail ${thumbnail.error}`;
        } else {
            updates.thumbnailUrl = thumbnail.value;
        }
    }

    if (body.categoryId !== undefined) {
        if (body.categoryId === null) {
            updates.categoryId = null;
        } else if (!Number.isInteger(body.categoryId) || body.categoryId <= 0) {
            errors.categoryId = 'Category id must be a positive integer';
        } else {
            updates.categoryId = body.categoryId;
        }
    }

    return { errors, updates };
}

function isUserStreamLive(userId) {
    const internalId = toPublicStreamId(userId);
    return ffmpegProcesses.has(internalId) || registeredStreams.has(internalId);
}

function withLiveStatus(row) {
    const settings = serializeSettings(row);
    return {
        ...settings,
        isLive: isUserStreamLive(row.user_id)
    };
}

function streamKeyResponse(row) {
    return {
        streamKey: row.stream_key,
        streamId: toStreamHandle(row),
        isLive: isUserStreamLive(row.user_id),
        updatedAt: row.updated_at
    };
}

// GET /api/streams/me -> own stream configuration (created on first access)
router.get('/', requireAuth, async (req, res, next) => {
    try {
        const row = await getOrCreateSettings(req.userId);
        if (!row) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        res.json(withLiveStatus(row));
    } catch (err) {
        next(err);
    }
});

// PUT /api/streams/me -> partial update of the stream properties
router.put('/', requireAuth, async (req, res, next) => {
    const { errors, updates } = validateUpdate(req.body ?? {});

    if (Object.keys(errors).length > 0) {
        return res.status(400).json({ errors });
    }

    try {
        const existing = await getOrCreateSettings(req.userId);
        if (!existing) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        if (updates.categoryId !== undefined && updates.categoryId !== null) {
            const categories = await db.query('SELECT id FROM categories WHERE id = ?', [updates.categoryId]);
            if (!categories || categories.length === 0) {
                return res.status(400).json({ errors: { categoryId: 'Unknown category' } });
            }
        }

        const row = await updateSettings(req.userId, updates);
        if (!row) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        res.json(withLiveStatus(row));
    } catch (err) {
        next(err);
    }
});

// GET /api/streams/me/stream-key -> retrieve the current key
router.get('/stream-key', requireAuth, async (req, res, next) => {
    try {
        const row = await getOrCreateSettings(req.userId);
        if (!row) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        res.json(streamKeyResponse(row));
    } catch (err) {
        next(err);
    }
});

// POST /api/streams/me/stream-key/rotate -> replace the key (old one is revoked)
router.post('/stream-key/rotate', requireAuth, async (req, res, next) => {
    try {
        const existing = await getOrCreateSettings(req.userId);
        if (!existing) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const row = await rotateStreamKey(req.userId);
        if (!row) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        res.json(streamKeyResponse(row));
    } catch (err) {
        next(err);
    }
});

export default router;
