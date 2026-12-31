import express from 'express';
import fs from 'fs';
import path from 'path';
import dgram from 'dgram';
import cors from 'cors';
import readline from 'readline';
import { spawn, execFileSync } from 'child_process';
import {
    writeStreamMeta,
    parseNamedTrackArray,
    MAX_TRACKS
} from './streamTrackUtils.js';
import { isStreamKeyFormat } from './streamKey.js';
import { createLogger } from './logger.js';
import { isDatabaseUnavailable } from './utils/dbError.js';

const log = createLogger('ingest');

const MEDIA_ROOT = process.env.MEDIA_ROOT || path.join(process.cwd(), 'media');
const HLS_DIR = path.join(MEDIA_ROOT, 'hls');

await fs.promises.mkdir(HLS_DIR, { recursive: true });

const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';

const ffmpegProcesses = new Map();
const registeredStreams = new Map();
const baseSrtPort = parseInt(process.env.SRT_PORT || '9999', 10);
const maxSrtPort = baseSrtPort + 11;
const debugSrtPort = parseInt(process.env.DEBUG_SRT_PORT || String(baseSrtPort), 10);

// Registration only answers 200 once the FFmpeg SRT listener owns its UDP
// port. Encoders otherwise connect too early - noticeably on macOS, where a
// packet sent before the listener binds can break Docker's UDP port mapping
// for the rest of the session.
const parsedReadyTimeout = parseInt(process.env.SRT_READY_TIMEOUT_MS || '5000', 10);
const SRT_READY_TIMEOUT_MS = Number.isFinite(parsedReadyTimeout) ? parsedReadyTimeout : 5000;
const parsedReadyPoll = parseInt(process.env.SRT_READY_POLL_MS || '50', 10);
const SRT_READY_POLL_MS = Number.isFinite(parsedReadyPoll) && parsedReadyPoll > 0 ? parsedReadyPoll : 50;

// Optimistic until startMediaServer() has actually probed the binary. This
// keeps createMediaRoutes() usable in tests and in code paths that never spawn
// FFmpeg, while still failing registration loudly when SRT is unavailable.
let ffmpegSrtSupported = true;

function checkFfmpegSrtSupport() {
    try {
        const protocols = execFileSync(FFMPEG_BIN, ['-hide_banner', '-protocols'], {
            encoding: 'utf8'
        });
        ffmpegSrtSupported = /^\s*srt\s*$/m.test(protocols);
        if (!ffmpegSrtSupported) {
            log.error('FFmpeg has no SRT support', { ffmpegPath: FFMPEG_BIN });
        }
    } catch (err) {
        ffmpegSrtSupported = false;
        log.error('Cannot run FFmpeg', {
            ffmpegPath: FFMPEG_BIN,
            code: err.code,
            message: err.message
        });
    }
    return ffmpegSrtSupported;
}

function normalizeSrtHost(host) {
    const value = (host || '').trim();

    // FFmpeg binds the listener on IPv4 (0.0.0.0). On macOS `localhost`
    // resolves to ::1 first, so always hand the encoder an IPv4 address.
    if (!value || value === 'localhost' || value === '::1' || value === '[::1]') {
        return '127.0.0.1';
    }

    const isIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value);
    const isIpv6 = value.includes(':');
    const hasDot = value.includes('.');

    // Docker Compose service/container names (e.g. `web-fov-backend-1`) only
    // resolve inside the Docker network. Encoders run on the host, so emit a
    // reachable loopback address instead of a URL that can never connect.
    if (!isIpv4 && !isIpv6 && !hasDot) {
        log.warn('SRT_URL looks like a container name; using 127.0.0.1', {
            configured: value
        });
        return '127.0.0.1';
    }

    return isIpv6 && !value.startsWith('[') ? `[${value}]` : value;
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Check whether a UDP port is already owned by another socket.
 *
 * `bind()` succeeding means nobody is listening yet; `EADDRINUSE` means the
 * FFmpeg SRT listener has bound the port. This works both inside Docker and
 * when the backend runs natively.
 */
function isUdpPortBound(port) {
    return new Promise((resolve) => {
        const socket = dgram.createSocket('udp4');

        const finish = (bound) => {
            try {
                socket.close();
            } catch (err) {
                // Socket already closed - nothing to do.
            }
            resolve(bound);
        };

        socket.once('error', (err) => finish(err?.code === 'EADDRINUSE'));
        socket.bind({ address: '0.0.0.0', port, exclusive: true }, () => finish(false));
    });
}

/**
 * Wait until the SRT listener spawned for a stream is accepting traffic.
 *
 * @param {number} port Allocated SRT port.
 * @param {object} [options]
 * @param {number} [options.timeoutMs] Maximum time to wait.
 * @param {number} [options.pollMs] Delay between probes.
 * @param {() => boolean} [options.isAlive] Return false to abort (FFmpeg exited).
 * @returns {Promise<boolean>} true when the listener owns the UDP port.
 */
async function waitForSrtListener(port, options = {}) {
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : SRT_READY_TIMEOUT_MS;
    const pollMs = Number.isFinite(options.pollMs) ? options.pollMs : SRT_READY_POLL_MS;
    const { isAlive } = options;
    const deadline = Date.now() + Math.max(0, timeoutMs);

    for (;;) {
        if (typeof isAlive === 'function' && !isAlive()) {
            return false;
        }
        if (await isUdpPortBound(port)) {
            return true;
        }
        if (Date.now() >= deadline) {
            return false;
        }
        await delay(pollMs);
    }
}

function parseRegisterRequest(body) {
    const { tracks: tracksV, audioTracks: tracksA, streamId: providedStreamId } = body ?? {};
    const trackVNum = Number.parseInt(tracksV, 10);
    const trackANum = Number.parseInt(tracksA, 10);
    const videoTrackNames = parseNamedTrackArray(body?.videoTrackNames, 'videoTrackNames');
    const audioTrackNames = parseNamedTrackArray(body?.audioTrackNames, 'audioTrackNames');

    if (!Number.isInteger(trackVNum) || trackVNum <= 0 || trackVNum > MAX_TRACKS) {
        return { error: "Invalid 'video tracks' parameter." };
    }
    if (!Number.isInteger(trackANum) || trackANum <= 0 || trackANum > MAX_TRACKS) {
        return { error: "Invalid 'audio tracks' parameter." };
    }
    if (videoTrackNames.error) {
        return { error: videoTrackNames.error };
    }
    if (audioTrackNames.error) {
        return { error: audioTrackNames.error };
    }

    return {
        trackVNum,
        trackANum,
        videoTrackNames,
        audioTrackNames,
        streamKey: typeof providedStreamId === 'string' ? providedStreamId.trim() : ''
    };
}

/**
 * Default stream key resolver. Imported lazily so the media server can be
 * loaded (and its tests can run) without touching the database unless a key
 * is actually supplied by a caller.
 */
async function resolveStreamKeyFromDatabase(streamKey) {
    if (!streamKey) {
        return null;
    }

    const { findSettingsByStreamKey, toPublicStreamId } = await import('./streamSettings.js');
    const settings = await findSettingsByStreamKey(streamKey);
    if (!settings) {
        return null;
    }

    return {
        userId: settings.user_id,
        streamId: toPublicStreamId(settings.user_id)
    };
}

function buildSrtUrl(host, port, mode) {
    return [
        `srt://${normalizeSrtHost(host)}:${port}`,
        `?mode=${mode}`,
        '&connect_timeout=15000',
        '&latency=4000000',
        '&rcvbuf=134217728',
        '&sndbuf=134217728',
        '&peerlatency=4000000',
        '&tlpktdrop=0',
        '&nakreport=1'
    ].join('');
}

// Configuration for process termination
const PROCESS_GRACE_PERIOD = 5000; // 5 seconds to gracefully shut down
const PROCESS_CHECK_INTERVAL = 30000; // Check every 30 seconds for zombie processes

// Record a failure for the request logger so the 500 is written once, with
// its route, request id and stack, instead of twice (debt item D15).
function recordRequestError(res, err) {
    res.locals.error = {
        message: err?.message,
        code: err?.code,
        stack: err?.stack
    };
}

// A stream-key lookup can fail because PostgreSQL is unreachable (D19) or
// for another reason (a real server error). Both are recorded once for the
// request logger, and only the database outage gets a 503 (D15/D19/D21).
function respondKeyError(res, err, message) {
    const unavailable = isDatabaseUnavailable(err);
    recordRequestError(res, err);
    return res.status(unavailable ? 503 : 500).json({
        error: unavailable ? 'Database unavailable' : message
    });
}

function clearHLSFiles() {
    try {
        if (fs.existsSync(HLS_DIR)) {
            for (const file of fs.readdirSync(HLS_DIR)) {
                fs.rmSync(path.join(HLS_DIR, file), { recursive: true, force: true });
            }
            log.info('HLS directory cleared');
        }
    } catch (err) {
        log.error('Failed to clear HLS directory', { code: err.code, message: err.message });
    }
}

function clearStreamHLSFiles(streamId) {
    try {
        const streamHlsDir = path.join(HLS_DIR, streamId);
        if (fs.existsSync(streamHlsDir)) {
            fs.rmSync(streamHlsDir, { recursive: true, force: true });
            log.debug('HLS directory cleared', { streamId });
        }
    } catch (err) {
        log.error('Failed to clear HLS directory', { streamId, code: err.code, message: err.message });
    }
}

// Safely kill a process with grace period - try SIGINT first, then SIGKILL
function killFFmpegProcess(streamId, process, timeout = PROCESS_GRACE_PERIOD) {
    return new Promise((resolve) => {
        if (!process) {
            resolve(true);
            return;
        }

        const killTimer = setTimeout(() => {
            log.warn('FFmpeg did not exit gracefully, sending SIGKILL', { streamId });
            try {
                process.kill('SIGKILL');
            } catch (err) {
                log.error('Failed to SIGKILL FFmpeg', { streamId, code: err.code, message: err.message });
            }
            resolve(true);
        }, timeout);

        process.once('exit', () => {
            clearTimeout(killTimer);
            resolve(true);
        });

        // Try graceful shutdown first
        try {
            process.kill('SIGINT');
        } catch (err) {
            log.error('Failed to SIGINT FFmpeg', { streamId, code: err.code, message: err.message });
            clearTimeout(killTimer);
            resolve(false);
        }
    });
}

function buildFfmpegArgs(videoTrackCount, audioTrackCount, streamId, srtUrl) {
    const streamHlsDir = path.join(HLS_DIR, streamId);
    const mapArgs = [];
    const audioCodecArgs = [];
    const varStreamEntries = [];

    // 1. Map all available video tracks
    for (let v = 0; v < videoTrackCount; v++) {
        mapArgs.push('-map', `0:v:${v}`);
    }

    // 2. Map all available audio tracks
    for (let a = 0; a < audioTrackCount; a++) {
        mapArgs.push('-map', `0:a:${a}`);
        audioCodecArgs.push(`-c:a:${a}`, 'copy');
    }

    // 3. Pair each video track with its audio at the same index (v:0,a:0).
    // Extra audio tracks beyond the video count get their own audio-only variant.
    const maxTracks = Math.max(videoTrackCount, audioTrackCount);

    for (let i = 0; i < maxTracks; i++) {
        const hasVideo = i < videoTrackCount;
        const hasAudio = i < audioTrackCount;

        if (hasVideo && hasAudio) {
            varStreamEntries.push(`v:${i},a:${i}`);
        } else if (hasVideo) {
            varStreamEntries.push(`v:${i}`);
        } else if (hasAudio) {
            varStreamEntries.push(`a:${i}`);
        }
    }

    const srtParams = [
        'mode=listener',
        'latency=4000000',
        'rcvbuf=134217728',
        'sndbuf=134217728',
        'peerlatency=4000000',
        'tlpktdrop=0',
        'nakreport=1',
        'connect_timeout=5000',
        'linger=0'
    ].join('&');

    const inputSource = srtUrl
        ? `${srtUrl}?${srtParams}`
        : 'pipe:';

    const ffmpegArgs = [
        '-err_detect', 'ignore_err',
        '-fflags', '+genpts+discardcorrupt+igndts',
        '-flags', 'low_delay',
        '-strict', 'experimental',
        '-i', inputSource,
        ...mapArgs,
        '-c:v', 'copy',
        ...audioCodecArgs,
        '-f', 'hls',
        '-hls_time', '2',
        '-hls_list_size', '15',
        // ↓ Added: program_date_time — injects EXT-X-PROGRAM-DATE-TIME into every
        //   playlist segment. HLS.js uses wall-clock timestamps to align tracks,
        //   bypassing the sequence×duration arithmetic that breaks when video
        //   segments are longer than audio segments due to keyframe-only cutting.
        '-hls_flags', 'delete_segments+independent_segments+omit_endlist+program_date_time',
        '-hls_segment_type', 'mpegts',
        '-hls_segment_filename', path.join(streamHlsDir, '%v', 'seg%05d.ts'),
        '-var_stream_map', varStreamEntries.join(' '),
        path.join(streamHlsDir, '%v', 'playlist.m3u8')
    ];

    return ffmpegArgs;
}

/**
 * Route one FFmpeg stderr line to the right level (debt item D15).
 *
 * FFmpeg writes a progress line every second, plus one line per HLS segment,
 * for every stream. At INFO they drowned real events, so progress goes to
 * DEBUG (hidden unless LOG_LEVEL=debug) while errors stay visible.
 */
export function logFfmpegLine(streamId, line) {
    const text = String(line).trim();
    if (!text) {
        return;
    }

    if (/\b(error|fatal|failed|invalid|no such file|unable to)\b/i.test(text)) {
        log.error('FFmpeg error', { streamId, line: text });
        return;
    }

    log.debug('FFmpeg output', { streamId, line: text });
}

function attachFfmpegLogging(streamId, ffmpegProc) {
    if (!ffmpegProc.stderr) {
        return;
    }

    const lines = readline.createInterface({ input: ffmpegProc.stderr });
    lines.on('line', (line) => logFfmpegLine(streamId, line));
}

function startFFmpegListener(streamId, tracksV, tracksA, socket, srtUrl = null, nameOptions = {}) {
    if (!tracksV || tracksV === 0) {
        if (socket) {
            socket.destroy();
        }
        return null;
    }

    const ffmpegArgs = buildFfmpegArgs(tracksV, tracksA, streamId, srtUrl);

    log.info('Spawning FFmpeg', { streamId, ffmpegPath: FFMPEG_BIN });
    log.debug('FFmpeg arguments', { streamId, args: ffmpegArgs });

    // `pipe:` input needs a writable stdin for the socket; the SRT listener
    // does not read stdin. FFmpeg logs on stderr, which we filter above.
    const stdio = srtUrl ? ['ignore', 'ignore', 'pipe'] : ['pipe', 'ignore', 'pipe'];
    const ffmpegProc = spawn(FFMPEG_BIN, ffmpegArgs, { stdio });
    attachFfmpegLogging(streamId, ffmpegProc);

    if (socket && ffmpegProc.stdin) {
        socket.pipe(ffmpegProc.stdin);
    }

    ffmpegProc.on('exit', (code, signal) => {
        const context = { streamId, code, signal, activeStreams: ffmpegProcesses.size };
        if (code !== 0 && signal === null) {
            log.error('FFmpeg exited with an error', context);
        } else {
            log.info('FFmpeg exited', context);
        }
        const currentProcess = ffmpegProcesses.get(streamId);
        if (currentProcess?.process === ffmpegProc) {
            clearStreamHLSFiles(streamId);
            ffmpegProcesses.delete(streamId);
            registeredStreams.delete(streamId);
        }
        log.debug('Active streams', { count: ffmpegProcesses.size });
        if (socket) {
            try {
                socket.destroy();
            } catch (err) {
                log.error('Error destroying socket', { streamId, message: err.message });
            }
        }
    });

    ffmpegProc.on('error', (err) => {
        log.error('FFmpeg spawn failed', { streamId, code: err.code, message: err.message });
        const currentProcess = ffmpegProcesses.get(streamId);
        if (currentProcess?.process === ffmpegProc) {
            clearStreamHLSFiles(streamId);
            ffmpegProcesses.delete(streamId);
            registeredStreams.delete(streamId);
        }
        if (socket) {
            try {
                socket.destroy();
            } catch (destroyErr) {
                log.error('Error destroying socket', { streamId, message: destroyErr.message });
            }
        }
    });

    if (socket) {
        socket.on('error', (err) => {
            log.error('Socket error', { streamId, message: err.message });
            // Use the new kill function with grace period
            killFFmpegProcess(streamId, ffmpegProc).catch(killErr => {
                log.error('Error killing FFmpeg', { streamId, message: killErr.message });
            });
        });

        socket.on('end', () => {
            log.info('Socket closed', { streamId });
            killFFmpegProcess(streamId, ffmpegProc).catch(err => {
                log.error('Error killing FFmpeg', { streamId, message: err.message });
            });
        });

        socket.on('close', () => {
            log.debug('Socket fully closed', { streamId });
        });
    }

    const streamEntry = {
        process: ffmpegProc,
        tracksV,
        tracksA,
        videoTrackNames: nameOptions.videoTrackNames ?? [],
        audioTrackNames: nameOptions.audioTrackNames ?? [],
        socket,
        stopped: false,
        createdAt: Date.now()
    };

    ffmpegProcesses.set(streamId, streamEntry);
    return streamEntry;
}

function createMediaRoutes(options = {}) {
    const router = express.Router();
    const resolveStreamKey = typeof options.resolveStreamKey === 'function'
        ? options.resolveStreamKey
        : resolveStreamKeyFromDatabase;
    const isSrtListenerReady = typeof options.isSrtListenerReady === 'function'
        ? options.isSrtListenerReady
        : waitForSrtListener;
    const requestedReadyTimeout = Number(options.srtReadyTimeoutMs);
    const srtReadyTimeoutMs = Number.isFinite(requestedReadyTimeout) && requestedReadyTimeout >= 0
        ? requestedReadyTimeout
        : SRT_READY_TIMEOUT_MS;

    /**
     * Resolve the stream key presented at registration.
     *
     * Ingest is key-only: a missing, malformed, unknown, or revoked key is
     * refused. `u<userId>`, usernames and arbitrary ids are not credentials,
     * so they are rejected before the database is queried.
     */
    async function resolveRegistration(parsed) {
        const { streamKey } = parsed;

        if (!isStreamKeyFormat(streamKey)) {
            return { error: 'Invalid stream key' };
        }

        const identity = await resolveStreamKey(streamKey);
        if (!identity || !identity.streamId) {
            return { error: 'Invalid stream key' };
        }

        return { streamId: identity.streamId, userId: identity.userId };
    }

    router.use(cors({
        origin: '*',
        methods: ['GET', 'HEAD', 'OPTIONS'],
        allowedHeaders: ['Range', 'Content-Type', 'Cache-Control'],
        exposedHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges']
    }));

    router.use('/api/hls', (req, res, next) => {
        if (req.path.endsWith('.m3u8')) {
            res.set({
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0',
                'Access-Control-Allow-Origin': '*',
                'Content-Type': 'application/vnd.apple.mpegurl'
            });
        } else if (req.path.endsWith('.ts')) {
            res.set({
                'Cache-Control': 'public, max-age=30',
                'Access-Control-Allow-Origin': '*',
                'Content-Type': 'video/mp2t'
            });
        }
        next();
    }, express.static(HLS_DIR, {
        etag: false,
        lastModified: false
    }));

    router.use(express.json());

    // POST api/ffmpeg/register — register a stream and create a unique SRT listener
    router.post('/api/ffmpeg/register', async (req, res) => {
        const parsed = parseRegisterRequest(req.body);
        if (parsed.error) {
            return res.status(400).json({ error: parsed.error });
        }

        if (!ffmpegSrtSupported) {
            return res.status(503).json({
                error:
                    `FFmpeg at "${FFMPEG_BIN}" does not support SRT. ` +
                    'Install an SRT-enabled build and set FFMPEG_PATH to its full path ' +
                    '(macOS: brew install ffmpeg-full, then ' +
                    'FFMPEG_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg).'
            });
        }

        let registration;
        try {
            registration = await resolveRegistration(parsed);
        } catch (err) {
            return respondKeyError(res, err, 'Failed to validate stream key');
        }
        if (registration.error) {
            return res.status(401).json({ error: registration.error });
        }

        const { trackVNum, trackANum, videoTrackNames, audioTrackNames } = parsed;
        const { streamId } = registration;
        const nameOptions = { videoTrackNames, audioTrackNames };

        if (registeredStreams.has(streamId)) {
            return res.status(409).json({ error: 'StreamId already registered', streamId });
        }

        try {
            const host = process.env.SRT_URL || '127.0.0.1';
            let srtPort = baseSrtPort;
            while (srtPort <= maxSrtPort && Array.from(registeredStreams.values()).some(s => s.port === srtPort)) {
                srtPort++;
            }

            if (srtPort > maxSrtPort) {
                res.locals.error = {
                    message: 'No SRT ports available',
                    streamId,
                    portsInUse: registeredStreams.size
                };
                return res.status(503).json({ error: 'No SRT ports available' });
            }

            const srtUrl = `srt://0.0.0.0:${srtPort}`;
            const srtUrlExternal = buildSrtUrl(host, srtPort, 'caller');

            // Reserve the port before the readiness probe so concurrent
            // registrations cannot be handed the same port while we wait.
            const registrationState = {
                tracksV: trackVNum,
                tracksA: trackANum,
                videoTrackNames,
                audioTrackNames,
                port: srtPort,
                srtUrl,
                pending: true
            };
            registeredStreams.set(streamId, registrationState);

            writeStreamMeta(streamId, trackVNum, trackANum, nameOptions, HLS_DIR);
            const started = startFFmpegListener(streamId, trackVNum, trackANum, null, srtUrl, nameOptions);

            // Do not acknowledge before the listener owns its UDP port: an
            // encoder that connects too early can lose the handshake (and on
            // macOS/Docker Desktop break the published UDP mapping entirely).
            const ready = await isSrtListenerReady(srtPort, {
                timeoutMs: srtReadyTimeoutMs,
                isAlive: () => ffmpegProcesses.get(streamId)?.process === started.process
            });

            if (!ready) {
                log.error('SRT listener did not become ready', {
                    streamId,
                    port: srtPort,
                    timeoutMs: srtReadyTimeoutMs
                });
                if (ffmpegProcesses.get(streamId)?.process === started.process) {
                    await killFFmpegProcess(streamId, started.process);
                    ffmpegProcesses.delete(streamId);
                }
                registeredStreams.delete(streamId);
                clearStreamHLSFiles(streamId);
                return res.status(503).json({
                    error: 'SRT listener did not become ready',
                    streamId,
                    port: srtPort
                });
            }

            log.info('Stream registered', {
                streamId,
                videoTracks: trackVNum,
                audioTracks: trackANum,
                port: srtPort
            });

            registrationState.pending = false;

            return res.status(200).json({
                status: 'registered',
                streamId,
                tracksV: trackVNum,
                tracksA: trackANum,
                srtUrl: srtUrlExternal,
                hlsUrl: `/api/hls/${streamId}/0/playlist.m3u8`
            });
        } catch (err) {
            registeredStreams.delete(streamId);
            const running = ffmpegProcesses.get(streamId);
            if (running?.process) {
                try {
                    running.process.kill('SIGKILL');
                } catch (killErr) {
                    // Process already gone.
                }
                ffmpegProcesses.delete(streamId);
            }
            clearStreamHLSFiles(streamId);
            recordRequestError(res, err);
            return res.status(500).json({ error: 'Failed to register stream' });
        }
    });

    // POST api//ffmpeg/register/debug — same as register but returns a hardcoded SRT listener URL for VLC (no FFmpeg)
    router.post('/api/ffmpeg/register/debug', async (req, res) => {
        const parsed = parseRegisterRequest(req.body);
        if (parsed.error) {
            return res.status(400).json({ error: parsed.error });
        }

        let registration;
        try {
            registration = await resolveRegistration(parsed);
        } catch (err) {
            return respondKeyError(res, err, 'Failed to validate stream key');
        }
        if (registration.error) {
            return res.status(401).json({ error: registration.error });
        }

        const { trackVNum, trackANum, videoTrackNames, audioTrackNames } = parsed;
        const { streamId } = registration;
        const nameOptions = { videoTrackNames, audioTrackNames };

        if (registeredStreams.has(streamId)) {
            return res.status(409).json({ error: 'StreamId already registered', streamId });
        }

        try {
            const srtUrlListener = 'srt://0.0.0.0:5555?mode=listener';
            writeStreamMeta(streamId, trackVNum, trackANum, nameOptions, HLS_DIR);

            registeredStreams.set(streamId, {
                tracksV: trackVNum,
                tracksA: trackANum,
                videoTrackNames,
                audioTrackNames,
                port: debugSrtPort,
                debug: true
            });

            log.info('Debug stream registered', {
                streamId,
                videoTracks: trackVNum,
                audioTracks: trackANum,
                port: debugSrtPort
            });

            return res.status(200).json({
                status: 'registered',
                streamId,
                tracksV: trackVNum,
                tracksA: trackANum,
                srtUrl: srtUrlListener,
                hlsUrl: `/api/hls/${streamId}/0/playlist.m3u8`
            });
        } catch (err) {
            recordRequestError(res, err);
            return res.status(500).json({ error: 'Failed to register stream' });
        }
    });

    // POST api/ffmpeg/stop — request FFmpeg to stop for a specific stream
    router.post('/api/ffmpeg/stop', async (req, res) => {
        const { streamId: requestedStreamId } = req.body ?? {};

        if (!requestedStreamId) {
            return res.status(400).json({ error: "Missing 'streamId' parameter" });
        }

        const requested = typeof requestedStreamId === 'string'
            ? requestedStreamId.trim()
            : '';

        if (!isStreamKeyFormat(requested)) {
            return res.status(401).json({ error: 'Invalid stream key' });
        }

        // The encoder stops with the same key it arrived with; resolve it to
        // the internal stream id. A revoked or unknown key cannot stop a
        // stream, including its own previous registration.
        let identity;
        try {
            identity = await resolveStreamKey(requested);
        } catch (err) {
            // Never log the stream key itself (debt item D21).
            return respondKeyError(res, err, 'Failed to resolve stream key');
        }

        if (!identity?.streamId) {
            return res.status(401).json({ error: 'Invalid stream key' });
        }

        const streamId = identity.streamId;
        const streamData = ffmpegProcesses.get(streamId);
        const registered = registeredStreams.get(streamId);

        if (!streamData && !registered) {
            return res.status(200).json({ status: 'not_found', streamId });
        }

        try {
            if (streamData) {
                if (streamData.process) {
                    const pid = streamData.process.pid;
                    log.info('FFmpeg stop requested', { streamId, pid });
                    await killFFmpegProcess(streamId, streamData.process);
                }
                if (streamData.socket) {
                    streamData.socket.destroy();
                }
                ffmpegProcesses.delete(streamId);
            }

            if (registered) {
                registeredStreams.delete(streamId);
                log.info('Cancelled registration', { streamId });
            }

            clearStreamHLSFiles(streamId);
            return res.status(200).json({ status: 'stopped', streamId });
        } catch (err) {
            recordRequestError(res, err);
            return res.status(500).json({ error: 'Failed to stop stream' });
        }
    });

    // GET api/ffmpeg/status — get current FFmpeg state for all or a specific stream
    router.get('/api/ffmpeg/status', (req, res) => {
        const { streamId } = req.query;

        if (streamId !== undefined && typeof streamId !== 'string') {
            return res.status(400).json({ error: "Invalid 'streamId' parameter" });
        }

        if (streamId) {
            const streamData = ffmpegProcesses.get(streamId);
            const registered = registeredStreams.get(streamId);

            if (streamData) {
                return res.status(200).json({
                    streamId,
                    status: 'active',
                    running: true,
                    pid: streamData.process?.pid,
                    tracks: streamData.tracks,
                    hlsUrl: `/api/hls/${streamId}/0/playlist.m3u8`,
                    srtUrl: registered
                        ? buildSrtUrl(process.env.SRT_URL || '127.0.0.1', registered.port, 'caller')
                        : null
                });
            }

            return res.status(200).json({ streamId, status: 'not_found' });
        }

        const allStreams = {};

        for (const [id, data] of ffmpegProcesses.entries()) {
            const registered = registeredStreams.get(id);
            allStreams[id] = {
                status: 'active',
                running: true,
                pid: data.process.pid,
                tracks: data.tracks,
                hlsUrl: `/api/hls/${id}/0/playlist.m3u8`,
                srtUrl: registered
                    ? buildSrtUrl(process.env.SRT_URL || '127.0.0.1', registered.port, 'caller')
                    : null,
                srtPort: registered ? registered.port : null
            };
        }

        return res.status(200).json({
            totalStreams: ffmpegProcesses.size,
            activeStreams: ffmpegProcesses.size,
            streams: allStreams
        });
    });

    return router;
}

async function startMediaServer() {
    const srtReady = checkFfmpegSrtSupport();
    if (srtReady) {
        log.info('FFmpeg is ready with SRT support', { ffmpegPath: FFMPEG_BIN });
    } else {
        log.error('SRT streaming is disabled until FFMPEG_PATH points to an SRT-enabled FFmpeg');
    }

    log.info('Media server ready', { statusEndpoint: 'GET /api/ffmpeg/status' });

    // Periodic check for zombie processes (every 30 seconds)
    const healthCheckInterval = setInterval(async () => {
        const deadStreams = [];
        for (const [streamId, streamData] of ffmpegProcesses.entries()) {
            if (streamData.process && streamData.process.killed) {
                log.warn('Detected killed FFmpeg, cleaning up', { streamId });
                deadStreams.push(streamId);
            }
        }
        // Clean up dead processes
        for (const streamId of deadStreams) {
            clearStreamHLSFiles(streamId);
            ffmpegProcesses.delete(streamId);
            registeredStreams.delete(streamId);
        }
    }, PROCESS_CHECK_INTERVAL);

    // Graceful shutdown handler
    async function gracefulShutdown(signal) {
        log.info('Shutting down FFmpeg processes', { signal });

        const shutdownPromises = [];
        for (const [streamId, streamData] of ffmpegProcesses.entries()) {
            log.info('Stopping stream', { streamId });
            shutdownPromises.push(killFFmpegProcess(streamId, streamData.process));
        }

        await Promise.all(shutdownPromises);

        // Clear HLS files
        clearHLSFiles();

        // Clean up health check interval
        clearInterval(healthCheckInterval);

        log.info('All FFmpeg processes stopped');
        process.exit(0);
    }

    // Register shutdown handlers
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    // Handle uncaught exceptions
    process.on('uncaughtException', async (err) => {
        log.error('Uncaught exception', {
            name: err.name,
            message: err.message,
            code: err.code,
            stack: err.stack
        });
        await gracefulShutdown('uncaughtException');
    });
}

export {
    createMediaRoutes,
    startMediaServer,
    startFFmpegListener,
    ffmpegProcesses,
    registeredStreams,
    killFFmpegProcess,
    clearHLSFiles,
    normalizeSrtHost,
    waitForSrtListener,
    isUdpPortBound
};
