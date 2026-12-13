import express from 'express';
const router = express.Router();
import db from '../db.js';
import fs from 'fs';
import path from 'path';
import { ffmpegProcesses } from '../mediaServer.mjs';
import {
    buildSeparatedAvailableTracks,
    probeTrackHasVideo,
    probeTrackHasAudio,
    sortTrackIds
} from '../streamTrackUtils.js';
import { optionalAuth } from '../middleware/auth.js';
import { sanitizeStreamId, sanitizeVisitorId, viewerPresence } from '../viewerPresence.js';
import streamSettingsRouter from './streamSettings.js';
import { parseUserStreamId, toPublicStreamId, toStreamHandle } from '../streamSettings.js';
import { parseDatabaseId } from '../utils/validation.js';
import { createLogger } from '../logger.js';

const log = createLogger('api');

const MEDIA_ROOT = process.env.MEDIA_ROOT || path.join(process.cwd(), 'media');
const HLS_DIR = path.join(MEDIA_ROOT, 'hls');

// Authenticated stream configuration endpoints. Mounted before `/:id` so
// `/api/streams/me` is never interpreted as a stream id.
router.use('/me', streamSettingsRouter);

/*function isPlaylistReady(playlistPath, minSegments = 2) {
    try {
        if (!fs.existsSync(playlistPath)) {
            return false;
        }

        const content = fs.readFileSync(playlistPath, 'utf8');

        if (!content.includes('#EXTM3U')) {
            return false;
        }

        const segmentMatches = content.match(/\.ts/g);
        if (!segmentMatches) {
            return false;
        }

        return segmentMatches.length >= minSegments;
    } catch (err) {
        console.error(`Error checking playlist ${playlistPath}:`, err.message);
        return false;
    }
}*/

/*function getSegmentCount(playlistPath) {
    try {
        if (!fs.existsSync(playlistPath)) {
            return 0;
        }
        const content = fs.readFileSync(playlistPath, 'utf8');
        const segmentMatches = content.match(/\.ts/g);
        return segmentMatches ? segmentMatches.length : 0;
    } catch (err) {
        return 0;
    }
}*/

/*function getCurrentTracksState(protocol = 'http') {
    try {
        if (!fs.existsSync(HLS_DIR)) {
            return {
                tracks: [],
                videoCount: 0,
                ready: false,
                pending: 0,
                totalDirs: 0,
                message: 'HLS directory does not exist yet'
            };
        }

        let dirs;
        try {
            dirs = fs.readdirSync(HLS_DIR, { withFileTypes: true })
                .filter(dirent => dirent.isDirectory())
                .map(dirent => dirent.name)
                .sort((a, b) => parseInt(a) - parseInt(b));
        } catch (err) {
            return {
                tracks: [],
                videoCount: 0,
                ready: false,
                pending: 0,
                totalDirs: 0,
                message: 'Cannot read HLS directory'
            };
        }

        if (dirs.length === 0) {
            return {
                tracks: [],
                videoCount: 0,
                ready: false,
                pending: 0,
                totalDirs: 0,
                message: 'No track directories found'
            };
        }

        const httpPort = `localhost:${process.env.PORT || 4000}`;
        const readyTracks = [];
        const pendingTracks = [];

        for (const id of dirs) {
            const playlistPath = path.join(HLS_DIR, id, 'playlist.m3u8');
            const segmentCount = getSegmentCount(playlistPath);

            if (isPlaylistReady(playlistPath, 2)) {
                readyTracks.push({
                    index: readyTracks.length,
                    name: id,
                    videoUrl: `${protocol}://${httpPort}/api/hls/${id}/playlist.m3u8`,
                    segments: segmentCount
                });
            } else {
                pendingTracks.push({
                    name: id,
                    segments: segmentCount,
                    exists: fs.existsSync(playlistPath)
                });
            }
        }

        return {
            tracks: readyTracks,
            videoCount: readyTracks.length,
            ready: readyTracks.length > 0 && pendingTracks.length === 0 && readyTracks.length === dirs.length,
            pending: pendingTracks.length,
            totalDirs: dirs.length
        };
    } catch (err) {
        console.error('[getCurrentTracksState] Error:', err);
        return {
            tracks: [],
            videoCount: 0,
            ready: false,
            pending: 0,
            totalDirs: 0,
            message: 'Error reading tracks'
        };
    }
}*/

async function buildTracks(streamId, trackDirs, url) {
    const trackOptions = { hlsDir: HLS_DIR, ffmpegProcesses };
    const separated = buildSeparatedAvailableTracks(streamId, trackDirs, url, trackOptions);
    if (separated && separated.length > 0) {
        return separated;
    }

    const sortedTrackIds = sortTrackIds(trackDirs);
    const tracks = [];
    let videoIndex = 0;
    let audioIndex = 0;

    for (const variantId of sortedTrackIds) {
        const trackPath = path.join(HLS_DIR, streamId, variantId);
        const hasVideo = await probeTrackHasVideo(trackPath);
        const hasAudio = await probeTrackHasAudio(trackPath);

        if (hasVideo) {
            tracks.push({
                trackId: `v:${videoIndex}`,
                name: `Video ${videoIndex}`,
                videoUrl: `${url}/api/hls/${streamId}/${variantId}/playlist.m3u8`,
                isVideo: true,
                isAudio: false
            });
            videoIndex++;
        }

        if (hasAudio) {
            tracks.push({
                trackId: `a:${audioIndex}`,
                name: `Audio ${audioIndex}`,
                videoUrl: `${url}/api/hls/${streamId}/${variantId}/playlist.m3u8`,
                isVideo: false,
                isAudio: true
            });
            audioIndex++;
        }
    }

    return tracks;
}

function isNumericStreamId(streamId) {
    return /^\d+$/.test(streamId);
}

const USER_STREAM_SELECT = `
    SELECT
        ss.user_id,
        ss.title,
        ss.description,
        ss.visibility,
        ss.thumbnail_url,
        c.name AS category,
        u.username,
        u.avatar_url
    FROM stream_settings ss
    JOIN users u ON u.id = ss.user_id
    LEFT JOIN categories c ON c.id = ss.category_id
`;

function toUserStreamInfo(row) {
    return {
        user_id: row.user_id,
        username: row.username,
        streamer: row.username,
        streamer_username: row.username,
        title: row.title,
        description: row.description,
        visibility: row.visibility,
        category: row.category,
        viewers: 0,
        avatar_url: row.avatar_url,
        thumbnail_url: row.thumbnail_url
    };
}

async function fetchUserStreamInfo(userId) {
    const rows = await db.query(
        `${USER_STREAM_SELECT} WHERE ss.user_id = ? LIMIT 1`,
        [userId]
    );

    return rows.length > 0 ? toUserStreamInfo(rows[0]) : null;
}

async function fetchUserStreamInfoByUsername(username) {
    if (typeof username !== 'string' || username.trim().length === 0) {
        return null;
    }

    const handle = username.trim();

    // Exact match first: usernames are stored as registered and this keeps
    // `Alice` and `alice` distinct when both accounts exist.
    const rows = await db.query(
        `${USER_STREAM_SELECT} WHERE u.username = ? LIMIT 1`,
        [handle]
    );

    if (rows?.length > 0) {
        return toUserStreamInfo(rows[0]);
    }

    // Direct links are shared and typed by hand, so fall back to a
    // case-insensitive match. Without this, an unlisted stream (which is only
    // reachable through its direct link) returns 404 when the link casing
    // differs from the registered username.
    const insensitiveRows = await db.query(
        `${USER_STREAM_SELECT}
         WHERE LOWER(u.username) = LOWER(?)
         ORDER BY u.id
         LIMIT 1`,
        [handle]
    );

    return insensitiveRows?.length > 0 ? toUserStreamInfo(insensitiveRows[0]) : null;
}

async function fetchStreamInfo(streamId) {
    if (isNumericStreamId(streamId)) {
        const databaseId = parseDatabaseId(streamId);
        if (databaseId === null) {
            // Too large for the database's `integer` columns: no row can
            // exist, and querying would fail with a server error (D24).
            return null;
        }
        const dbRows = await db.query(
            `SELECT
                s.id,
                s.streamer,
                s.title,
                s.viewers,
                s.avatar_url,
                s.thumbnail_url,
                c.name as category,
                (
                    SELECT u.username
                    FROM users u
                    WHERE LOWER(u.username) = LOWER(s.streamer)
                    ORDER BY u.id
                    LIMIT 1
                ) AS streamer_username
            FROM streams s
            LEFT JOIN categories c ON s.category_id = c.id
            WHERE s.id = ?`,
            [databaseId]
        );

        return dbRows.length > 0 ? dbRows[0] : null;
    }

    // Legacy `u<userId>` links still resolve to the same account.
    const userId = parseUserStreamId(streamId);
    if (userId) {
        return fetchUserStreamInfo(userId);
    }

    // Otherwise the id is the public handle: the streamer's username.
    return fetchUserStreamInfoByUsername(streamId);
}

/** HLS directory / runtime key backing a stream (always numeric-safe). */
function streamDirId(streamId, streamInfo) {
    if (streamInfo?.user_id) {
        return toPublicStreamId(streamInfo.user_id);
    }
    return streamId;
}

/** Id exposed to viewers: the username for account streams, else the row id. */
function streamPublicId(streamId, streamInfo) {
    if (streamInfo?.user_id) {
        return toStreamHandle(streamInfo);
    }
    return streamId;
}

/** Normalize a user id coming from the DB or a JWT for safe comparisons. */
function normalizeUserId(value) {
    const userId = Number(value);
    return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

/** Whether a stream may appear in discovery listings (`/available`). */
function canDiscover(streamInfo) {
    // Only public streams are discoverable. Private streams stay on their
    // owner's profile, and unlisted streams stay reachable through their
    // direct link, but neither belongs in the public home/discover/followed
    // listings — not even for the owner.
    return (streamInfo?.visibility || 'public') === 'public';
}

/** Whether the caller may open a stream page / fetch its tracks. */
function canView(streamInfo, viewerId) {
    const visibility = streamInfo?.visibility || 'public';
    if (visibility === 'public' || visibility === 'unlisted') {
        return true;
    }
    const ownerId = normalizeUserId(streamInfo?.user_id);
    return Boolean(ownerId) && ownerId === normalizeUserId(viewerId);
}

function buildStreamEntry(streamId, tracks, streamInfo) {
    return {
        streamId,
        trackCount: tracks.length,
        tracks,
        title: streamInfo?.title || '',
        description: streamInfo?.description || '',
        visibility: streamInfo?.visibility || 'public',
        category: streamInfo?.category || '',
        viewers: streamInfo?.viewers || 0,
        streamer: streamInfo?.streamer || '',
        streamerUsername: streamInfo?.streamer_username || null,
        avatarUrl: streamInfo?.avatar_url || '',
        thumbnailUrl: streamInfo?.thumbnail_url || ''
    };
}

function buildBaseUrl(req) {
    const port = process.env.PORT || 4000;
    const rawHost = req.get('host') || `localhost:${port}`;
    const normalizedHost = rawHost.trim().replace(/:\s*/, ':');

    try {
        const hostUrl = new URL(/^https?:\/\//i.test(normalizedHost) ? normalizedHost : `http://${normalizedHost}`);
        const host = hostUrl.host.replace(/\/api(?:\/.*)?$/i, '');
        const protocol = req.protocol || hostUrl.protocol.replace(':', '') || 'http';
        return `${protocol}://${host}`;
    } catch {
        // A malformed `Host` header is a client mistake, not a server
        // failure: the caller answers 400 instead of letting `new URL` throw
        // through to the error handler (debt item D24).
        return null;
    }
}

export function broadcastViewerCount(app, streamId, counts) {
    if (!counts) {
        return;
    }
    const io = app?.get?.('io');
    if (io && typeof io.to === 'function') {
        io.to(`stream:${streamId}`).emit('viewer-count', counts);
    }
}

// Public: every viewer on a stream page reports presence here, authenticated
// or not. Counts are kept in memory and pushed live to the stream room.
router.post('/:id/viewers/heartbeat', optionalAuth, (req, res) => {
    const visitorId = sanitizeVisitorId(req.body?.visitorId);
    if (!visitorId) {
        return res.status(400).json({ error: 'Invalid visitor id' });
    }

    const counts = viewerPresence.touch(req.params.id, visitorId, {
        authenticated: Boolean(req.userId)
    });
    if (!counts) {
        return res.status(400).json({ error: 'Invalid stream id' });
    }

    broadcastViewerCount(req.app, counts.streamId, counts);
    res.json(counts);
});

router.post('/:id/viewers/leave', (req, res) => {
    const visitorId = sanitizeVisitorId(req.body?.visitorId);
    if (!visitorId) {
        return res.status(400).json({ error: 'Invalid visitor id' });
    }

    const counts = viewerPresence.remove(req.params.id, visitorId);
    if (!counts) {
        return res.status(400).json({ error: 'Invalid stream id' });
    }

    broadcastViewerCount(req.app, counts.streamId, counts);
    res.status(204).end();
});

router.get('/', async (req, res, next) => {
    try {
        const rows = await db.query('SELECT id, streamer, title, category_id, viewers, thumbnail_url, avatar_url, is_live FROM streams ORDER BY viewers DESC');
        res.json(rows);
    } catch (err) {
        next(err);
    }
});

router.get('/available', optionalAuth, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store'); // Disable caching
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');

        const url = buildBaseUrl(req);
        if (!url) {
            return res.status(400).json({ error: 'Invalid Host header' });
        }
        const streams = [];

        // Get all stream directories
        const streamDirs = fs.readdirSync(HLS_DIR, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name);

        // For each stream, get database info and HLS tracks
        for (const streamId of streamDirs) {
            const isUserStream = Boolean(parseUserStreamId(streamId));

            try {
                const streamInfo = await fetchStreamInfo(streamId);

                // A user stream without settings cannot be attributed safely.
                if (isUserStream && !streamInfo) {
                    continue;
                }

                if (!canDiscover(streamInfo)) {
                    continue;
                }

                const streamPath = path.join(HLS_DIR, streamId);
                const trackDirs = fs.readdirSync(streamPath, { withFileTypes: true })
                    .filter(dirent => dirent.isDirectory())
                    .map(dirent => dirent.name);

                const tracks = await buildTracks(streamId, trackDirs, url);
                streams.push(buildStreamEntry(streamPublicId(streamId, streamInfo), tracks, streamInfo));
            } catch (err) {
                log.error('Error processing stream', { streamId, message: err.message });

                // Never expose an unverified user stream with default metadata.
                if (isUserStream) {
                    continue;
                }

                const streamPath = path.join(HLS_DIR, streamId);
                const trackDirs = fs.readdirSync(streamPath, { withFileTypes: true })
                    .filter(dirent => dirent.isDirectory())
                    .map(dirent => dirent.name);

                const tracks = await buildTracks(streamId, trackDirs, url);
                streams.push(buildStreamEntry(streamId, tracks, null));
            }
        }

        res.status(200).json(streams);
    } catch (err) {
        // The error handler and request logger write the single 500 line.
        next(err);
    }
});

// GET /api/streams/:id/live -> one live stream with tracks, visibility-aware.
// `:id` is the streamer username (preferred) or a legacy `u<userId>` / numeric
// stream id. This is the direct-link lookup for unlisted streams and for
// private streams opened by their owner.
router.get('/:id/live', optionalAuth, async (req, res, next) => {
    try {
        const requestedId = sanitizeStreamId(req.params.id);
        if (!requestedId) {
            return res.status(404).json({ error: 'Stream not found' });
        }
        if (isNumericStreamId(requestedId) && parseDatabaseId(requestedId) === null) {
            return res.status(404).json({ error: 'Stream not found' });
        }

        const url = buildBaseUrl(req);
        if (!url) {
            return res.status(400).json({ error: 'Invalid Host header' });
        }
        const legacyUserStream = Boolean(parseUserStreamId(requestedId));

        if (!legacyUserStream) {
            // Public handle: resolve the username to its account stream. This
            // runs before the numeric lookup so a digits-only username still
            // owns its `/stream/<username>` URL.
            const userStreamInfo = await fetchUserStreamInfoByUsername(requestedId);
            if (userStreamInfo) {
                return sendLiveStream(req, res, userStreamInfo, streamDirId(requestedId, userStreamInfo), url);
            }
            if (!isNumericStreamId(requestedId)) {
                return res.status(404).json({ error: 'Stream not found' });
            }
        } else {
            const streamInfo = await fetchStreamInfo(requestedId);
            if (!streamInfo) {
                return res.status(404).json({ error: 'Stream not found' });
            }
            return sendLiveStream(req, res, streamInfo, streamDirId(requestedId, streamInfo), url);
        }

        // Numeric ids belong to the legacy `streams` table.
        const streamInfo = await fetchStreamInfo(requestedId);
        const streamPath = path.join(HLS_DIR, requestedId);
        if (!fs.existsSync(streamPath)) {
            return res.status(404).json({ error: 'Stream not found' });
        }

        const trackDirs = fs.readdirSync(streamPath, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name);

        if (trackDirs.length === 0) {
            return res.status(404).json({ error: 'Stream not found' });
        }

        const tracks = await buildTracks(requestedId, trackDirs, url);
        res.json(buildStreamEntry(requestedId, tracks, streamInfo));
    } catch (err) {
        next(err);
    }
});

async function sendLiveStream(req, res, streamInfo, dirId, url) {
    if (!canView(streamInfo, req.userId)) {
        return res.status(404).json({ error: 'Stream not found' });
    }

    const streamPath = path.join(HLS_DIR, dirId);
    if (!fs.existsSync(streamPath)) {
        return res.status(404).json({ error: 'Stream not found' });
    }

    const trackDirs = fs.readdirSync(streamPath, { withFileTypes: true })
        .filter(dirent => dirent.isDirectory())
        .map(dirent => dirent.name);

    if (trackDirs.length === 0) {
        return res.status(404).json({ error: 'Stream not found' });
    }

    const tracks = await buildTracks(dirId, trackDirs, url);
    return res.json(buildStreamEntry(streamPublicId(dirId, streamInfo), tracks, streamInfo));
}

router.get('/:id', async (req, res, next) => {
    try {
        const databaseId = parseDatabaseId(req.params.id);
        if (databaseId === null) {
            return res.status(404).json({ error: 'Stream not found' });
        }
        const rows = await db.query(
            `SELECT
                s.id,
                s.streamer,
                s.title,
                s.category_id,
                s.viewers,
                s.thumbnail_url,
                s.avatar_url,
                s.is_live,
                (
                    SELECT u.username
                    FROM users u
                    WHERE LOWER(u.username) = LOWER(s.streamer)
                    ORDER BY u.id
                    LIMIT 1
                ) AS "streamerUsername"
            FROM streams s
            WHERE s.id = ?`,
            [databaseId]
        );
        if (!rows || rows.length === 0) {
            return res.status(404).json({ error: 'Stream not found' });
        }
        res.json(rows[0]);
    } catch (err) {
        next(err);
    }
});

router.get('/:id/hls', async (req, res, next) => {
    try {
        const streamId = sanitizeStreamId(req.params.id);
        if (!streamId) {
            return res.status(404).json({ error: 'Stream not found' });
        }
        if (isNumericStreamId(streamId) && parseDatabaseId(streamId) === null) {
            return res.status(404).json({ error: 'Stream not found' });
        }
        const streamInfo = await fetchStreamInfo(streamId);
        const dirId = streamDirId(streamId, streamInfo);
        const host = req.get('host') || `localhost:${process.env.PORT || 4000}`;
        const protocol = req.protocol || 'http';
        const hlsUrl = `${protocol}://${host}/api/hls/live/${dirId}/playlist.m3u8`;
        log.debug('HLS URL built', { streamId, hlsUrl });
        res.json({ hls: hlsUrl });
    } catch (err) {
        next(err);
    }
});

export default router;
