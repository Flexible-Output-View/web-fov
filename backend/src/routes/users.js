import express from 'express';
const router = express.Router();
import db from '../db.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { MAX_PASSWORD_LENGTH, comparePassword, hashPassword } from '../utils/auth.js';
import { ffmpegProcesses } from '../mediaServer.mjs';
import { toPublicStreamId } from '../streamSettings.js';
import {
    containsNullCharacter,
    sanitizeId,
    sanitizeText,
    validateImageDataUrl
} from '../utils/validation.js';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_BIO_LENGTH = 300;

const PROFILE_SELECT = `
    SELECT
        u.id,
        u.username,
        u.email,
        u.bio,
        u.avatar_url,
        u.banner_url,
        u.created_at,
        (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers_count,
        (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id = u.id) AS following_count
    FROM users u
`;

function toProfile(row, { includeEmail = false, isFollowing = false, stream = null } = {}) {
    const profile = {
        id: row.id,
        username: row.username,
        bio: row.bio || '',
        avatarUrl: row.avatar_url || '',
        bannerUrl: row.banner_url || '',
        followersCount: Number(row.followers_count) || 0,
        followingCount: Number(row.following_count) || 0,
        isFollowing: !!isFollowing
    };

    if (includeEmail) {
        profile.email = row.email;
    }

    // Omitted entirely when the user has no public stream to show.
    if (stream) {
        profile.stream = stream;
    }

    return profile;
}

/**
 * Stream block shown on a profile.
 *
 * Public streams are visible to everyone. Unlisted and private streams are
 * only returned when the viewer is the owner, so the owner sees their own
 * stream on their profile while other visitors do not.
 */
async function getProfileStream(userId, { includeHidden = false } = {}) {
    const rows = await db.query(
        `SELECT
            ss.title,
            ss.description,
            ss.visibility,
            ss.thumbnail_url,
            c.name AS category,
            u.username
        FROM stream_settings ss
        JOIN users u ON u.id = ss.user_id
        LEFT JOIN categories c ON c.id = ss.category_id
        WHERE ss.user_id = ?
        LIMIT 1`,
        [userId]
    );

    if (!rows || rows.length === 0) {
        return null;
    }

    const row = rows[0];
    const visibility = row.visibility || 'public';
    if (visibility !== 'public' && !includeHidden) {
        return null;
    }

    return {
        streamId: row.username,
        title: row.title || '',
        description: row.description || '',
        visibility,
        thumbnailUrl: row.thumbnail_url || '',
        category: row.category || '',
        isLive: ffmpegProcesses.has(toPublicStreamId(userId))
    };
}

async function findUserByUsername(rawUsername) {
    const username = sanitizeId(rawUsername);
    if (!username) {
        return null;
    }
    const rows = await db.query('SELECT id FROM users WHERE username = ?', [username]);
    return rows.length > 0 ? rows[0] : null;
}

// GET /api/users/me -> own full profile (requires auth)
router.get('/me', requireAuth, async (req, res, next) => {
    try {
        const rows = await db.query(`${PROFILE_SELECT} WHERE u.id = ?`, [req.userId]);
        if (!rows || rows.length === 0) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        const stream = await getProfileStream(req.userId, { includeHidden: true });
        res.json(toProfile(rows[0], { includeEmail: true, stream }));
    } catch (err) {
        next(err);
    }
});

// PUT /api/users/me -> update own public profile fields
router.put('/me', requireAuth, async (req, res, next) => {
    const { bio = '', avatarUrl = '', bannerUrl = '' } = req.body ?? {};

    const errors = {};
    const cleanBio = sanitizeText(bio, { maxLength: MAX_BIO_LENGTH, multiline: true });
    if (cleanBio.error) {
        errors.bio = `Bio ${cleanBio.error}`;
    }
    const cleanAvatar = validateImageDataUrl(avatarUrl, { maxBytes: MAX_IMAGE_BYTES });
    if (cleanAvatar.error) {
        errors.avatarUrl = `Avatar ${cleanAvatar.error}`;
    }
    const cleanBanner = validateImageDataUrl(bannerUrl, { maxBytes: MAX_IMAGE_BYTES });
    if (cleanBanner.error) {
        errors.bannerUrl = `Banner ${cleanBanner.error}`;
    }
    if (Object.keys(errors).length > 0) {
        return res.status(400).json({ errors });
    }

    try {
        const rows = await db.query(
            'UPDATE users SET bio = ?, avatar_url = ?, banner_url = ?, updated_at = NOW() WHERE id = ? RETURNING id',
            [cleanBio.value, cleanAvatar.value || null, cleanBanner.value || null, req.userId]
        );

        if (!rows || rows.length === 0) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const profileRows = await db.query(`${PROFILE_SELECT} WHERE u.id = ?`, [req.userId]);
        const stream = await getProfileStream(req.userId, { includeHidden: true });
        res.json(toProfile(profileRows[0], { includeEmail: true, stream }));
    } catch (err) {
        next(err);
    }
});

// PUT /api/users/me/password -> change own password
router.put('/me/password', requireAuth, async (req, res, next) => {
    const { currentPassword, newPassword } = req.body ?? {};

    const errors = {};
    if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
        errors.currentPassword = 'Current password is required';
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > MAX_PASSWORD_LENGTH) {
        errors.newPassword = `New password must be between 8 and ${MAX_PASSWORD_LENGTH} characters`;
    }
    if (Object.keys(errors).length > 0) {
        return res.status(400).json({ errors });
    }
    if (currentPassword === newPassword) {
        return res.status(400).json({
            errors: { newPassword: 'New password must be different from the current one' }
        });
    }

    try {
        const rows = await db.query('SELECT id, password_hash FROM users WHERE id = ?', [req.userId]);
        if (!rows || rows.length === 0) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const matches = await comparePassword(currentPassword, rows[0].password_hash);
        if (!matches) {
            return res.status(401).json({ error: 'Current password is incorrect' });
        }

        const passwordHash = await hashPassword(newPassword);
        await db.query('UPDATE users SET password_hash = ?, updated_at = NOW() WHERE id = ?', [passwordHash, req.userId]);

        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
});

// DELETE /api/users/me -> permanently delete own account
router.delete('/me', requireAuth, async (req, res, next) => {
    const { password } = req.body ?? {};

    if (typeof password !== 'string' || password.length === 0) {
        return res.status(400).json({ errors: { password: 'Password is required' } });
    }

    try {
        const rows = await db.query('SELECT id, password_hash FROM users WHERE id = ?', [req.userId]);
        if (!rows || rows.length === 0) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const matches = await comparePassword(password, rows[0].password_hash);
        if (!matches) {
            // 400 rather than 401: the session is valid, only the confirmation failed.
            // A 401 here would make the frontend interceptor log the user out.
            return res.status(400).json({ errors: { password: 'Password is incorrect' } });
        }

        // `follows` rows are removed automatically via ON DELETE CASCADE.
        const deleted = await db.query('DELETE FROM users WHERE id = ? RETURNING id', [req.userId]);
        if (!deleted || deleted.length === 0) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
});

async function countFollowers(userId) {
    const rows = await db.query(
        'SELECT COUNT(*)::int AS followers_count FROM follows WHERE following_id = ?',
        [userId]
    );
    return Number(rows?.[0]?.followers_count) || 0;
}

// GET /api/users/me/following -> users followed by the authenticated user
router.get('/me/following', requireAuth, async (req, res, next) => {
    try {
        const rows = await db.query(
            `SELECT
                u.id,
                u.username,
                u.bio,
                u.avatar_url,
                u.banner_url,
                u.created_at,
                (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = u.id) AS followers_count,
                (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id = u.id) AS following_count
            FROM follows f
            JOIN users u ON u.id = f.following_id
            WHERE f.follower_id = ?
            ORDER BY u.username ASC`,
            [req.userId]
        );

        res.json(rows.map((row) => toProfile(row, { isFollowing: true })));
    } catch (err) {
        next(err);
    }
});

// POST /api/users/:username/follow -> follow a user
router.post('/:username/follow', requireAuth, async (req, res, next) => {
    try {
        const target = await findUserByUsername(req.params.username);
        if (!target) {
            return res.status(404).json({ error: 'User not found' });
        }
        if (target.id === req.userId) {
            return res.status(400).json({ error: 'You cannot follow yourself' });
        }

        await db.query(
            'INSERT INTO follows (follower_id, following_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
            [req.userId, target.id]
        );
        res.json({ following: true, followersCount: await countFollowers(target.id) });
    } catch (err) {
        next(err);
    }
});

// DELETE /api/users/:username/follow -> unfollow a user
router.delete('/:username/follow', requireAuth, async (req, res, next) => {
    try {
        const target = await findUserByUsername(req.params.username);
        if (!target) {
            return res.status(404).json({ error: 'User not found' });
        }

        await db.query(
            'DELETE FROM follows WHERE follower_id = ? AND following_id = ?',
            [req.userId, target.id]
        );
        res.json({ following: false, followersCount: await countFollowers(target.id) });
    } catch (err) {
        next(err);
    }
});

const SEARCH_LIMIT = 5;
const MAX_SEARCH_LENGTH = 50;

function escapeLikePattern(value) {
    return value.replace(/[\\%_]/g, '\\$&');
}

// GET /api/users?q=... -> users whose username contains the query
router.get('/', async (req, res, next) => {
    try {
        const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        if (!query || query.length > MAX_SEARCH_LENGTH || containsNullCharacter(query)) {
            // A NUL byte makes PostgreSQL reject the ILIKE query with a 500;
            // an unusable search simply has no result (D24).
            return res.json([]);
        }

        const escaped = escapeLikePattern(query);
        const rows = await db.query(
            `SELECT username, avatar_url
             FROM users
             WHERE username ILIKE ?
             ORDER BY (username ILIKE ?) DESC, LENGTH(username), username
             LIMIT ?`,
            [`%${escaped}%`, `${escaped}%`, SEARCH_LIMIT]
        );

        res.json(rows.map((row) => ({
            username: row.username,
            avatarUrl: row.avatar_url || ''
        })));
    } catch (err) {
        next(err);
    }
});

// GET /api/users/:username -> public profile
router.get('/:username', optionalAuth, async (req, res, next) => {
    try {
        const username = sanitizeId(req.params.username);
        if (!username) {
            return res.status(404).json({ error: 'User not found' });
        }
        const rows = await db.query(`${PROFILE_SELECT} WHERE u.username = ?`, [username]);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        const row = rows[0];
        let isFollowing = false;

        if (req.userId && req.userId !== row.id) {
            const followRows = await db.query(
                'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1',
                [req.userId, row.id]
            );
            isFollowing = followRows.length > 0;
        }

        const isOwner = Boolean(req.userId) && req.userId === Number(row.id);
        const stream = await getProfileStream(row.id, { includeHidden: isOwner });
        res.json(toProfile(row, { isFollowing, stream }));
    } catch (err) {
        next(err);
    }
});

export default router;
