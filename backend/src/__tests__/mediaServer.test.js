import express from 'express';
import fs from 'fs';
import dgram from 'dgram';
import path from 'path';
import { EventEmitter } from 'events';
import request from 'supertest';
import { PassThrough } from 'stream';
import { jest } from '@jest/globals';

const mediaRoot = path.join(process.cwd(), 'src', '__tests__', 'media-server-test-media');
const spawnMock = jest.fn();
const execFileMock = jest.fn();
const execFileSyncMock = jest.fn();
const findSettingsByStreamKey = jest.fn();
const toPublicStreamId = jest.fn(userId => `u${Number(userId)}`);

process.env.MEDIA_ROOT = mediaRoot;
process.env.SRT_PORT = '9999';

jest.unstable_mockModule('child_process', () => ({
    spawn: spawnMock,
    execFile: execFileMock,
    execFileSync: execFileSyncMock
}));
jest.unstable_mockModule('../streamSettings.js', () => ({
    findSettingsByStreamKey,
    toPublicStreamId
}));

const {
    createMediaRoutes,
    startFFmpegListener,
    ffmpegProcesses,
    registeredStreams,
    killFFmpegProcess,
    clearHLSFiles,
    logFfmpegLine,
    normalizeSrtHost,
    isUdpPortBound,
    waitForSrtListener,
    startMediaServer
} = await import('../mediaServer.mjs');

function createProcess({ exitsOnSigint = false } = {}) {
    const process = new EventEmitter();
    process.pid = Math.floor(Math.random() * 10000) + 1;
    process.killed = false;
    process.kill = jest.fn(signal => {
        process.killed = true;
        if (signal === 'SIGINT' && exitsOnSigint) {
            process.emit('exit', 0, signal);
        }
    });
    return process;
}

// A pipe-mode ingest socket: an EventEmitter carrying the `pipe`/`destroy`
// surface `startFFmpegListener` uses, without opening a real TCP stream.
function createSocket() {
    const socket = new EventEmitter();
    socket.pipe = jest.fn();
    socket.destroy = jest.fn();
    return socket;
}

// Deterministic, correctly-shaped keys so tests exercise the production
// format without needing a database. `knownKeys` maps each key to the internal
// stream id the fake resolver will return.
const knownKeys = new Map();

function keyFor(streamId) {
    const suffix = Buffer.from(String(streamId))
        .toString('base64url')
        .padEnd(43, '0')
        .slice(0, 43);
    const key = `fov_${suffix}`;
    knownKeys.set(key, String(streamId));
    return key;
}

function createApp(options = {}) {
    const app = express();
    const resolveStreamKey = options.resolveStreamKey
        || (async (key) => {
            const streamId = knownKeys.get(key);
            return streamId ? { userId: 1, streamId } : null;
        });
    app.use(createMediaRoutes({
        // ffmpeg is mocked in these tests, so the real UDP readiness probe
        // would always report "not bound" and wait for the full timeout.
        isSrtListenerReady: async () => true,
        ...options,
        resolveStreamKey
    }));
    return app;
}

describe('Media server lifecycle', () => {
    beforeEach(() => {
        jest.useRealTimers();
        spawnMock.mockReset();
        findSettingsByStreamKey.mockReset();
        knownKeys.clear();
        ffmpegProcesses.clear();
        registeredStreams.clear();
        fs.rmSync(mediaRoot, { recursive: true, force: true });
    });

    afterAll(() => {
        fs.rmSync(mediaRoot, { recursive: true, force: true });
    });

    test('force kills a process that ignores SIGINT after the grace period', async () => {
        jest.useFakeTimers();
        const process = createProcess();
        const stopping = killFFmpegProcess('ignored', process, 1000);

        expect(process.kill).toHaveBeenCalledWith('SIGINT');
        jest.advanceTimersByTime(1000);
        await stopping;

        expect(process.kill).toHaveBeenCalledWith('SIGKILL');
    });

    test('resolves false and logs when sending SIGINT itself fails', async () => {
        const process = createProcess();
        const notPermitted = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
        process.kill = jest.fn(() => {
            throw notPermitted;
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            await expect(killFFmpegProcess('sigint-fails', process, 1000)).resolves.toBe(false);
            expect(process.kill).toHaveBeenCalledWith('SIGINT');
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to SIGINT FFmpeg'));
        } finally {
            errorSpy.mockRestore();
        }
    });

    test('logs and still resolves when sending SIGKILL after the grace period fails', async () => {
        jest.useFakeTimers();
        const process = createProcess();
        const gone = Object.assign(new Error('no such process'), { code: 'ESRCH' });
        process.kill = jest.fn(signal => {
            process.killed = true;
            if (signal === 'SIGKILL') {
                throw gone;
            }
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            const stopping = killFFmpegProcess('sigkill-fails', process, 1000);
            jest.advanceTimersByTime(1000);
            await stopping;

            expect(process.kill).toHaveBeenCalledWith('SIGKILL');
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to SIGKILL FFmpeg'));
        } finally {
            errorSpy.mockRestore();
            jest.useRealTimers();
        }
    });

    test('cleans up a stream and frees its port when ffmpeg spawn fails', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const app = createApp();

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('spawn-error'),
            tracks: 1,
            audioTracks: 1
        });
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        process.emit('error', new Error('ffmpeg not installed'));
        consoleErrorSpy.mockRestore();

        expect(response.status).toBe(200);
        expect(ffmpegProcesses.has('spawn-error')).toBe(false);
        expect(registeredStreams.has('spawn-error')).toBe(false);
        expect(fs.existsSync(path.join(mediaRoot, 'hls', 'spawn-error'))).toBe(false);

        const replacement = createProcess();
        spawnMock.mockReturnValue(replacement);
        const reused = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('replacement'),
            tracks: 1,
            audioTracks: 1
        });

        expect(reused.body.srtUrl).toContain(':9999?');
    });

    test('validates registration requests and supports debug registration', async () => {
        const app = createApp();

        const invalid = await request(app).post('/api/ffmpeg/register').send({ tracks: 0, audioTracks: 1 });
        expect(invalid.status).toBe(400);

        const tooManyVideo = await request(app).post('/api/ffmpeg/register').send({ tracks: 17, audioTracks: 1 });
        expect(tooManyVideo.status).toBe(400);
        const tooManyAudio = await request(app).post('/api/ffmpeg/register').send({ tracks: 1, audioTracks: 17 });
        expect(tooManyAudio.status).toBe(400);
        expect(spawnMock).not.toHaveBeenCalled();

        const debugKey = keyFor('debug-stream');
        const debug = await request(app).post('/api/ffmpeg/register/debug').send({
            streamId: debugKey,
            tracks: 1,
            audioTracks: 1
        });
        expect(debug.status).toBe(200);
        expect(debug.body.srtUrl).toBe('srt://0.0.0.0:5555?mode=listener');

        const duplicate = await request(app).post('/api/ffmpeg/register/debug').send({
            streamId: debugKey,
            tracks: 1,
            audioTracks: 1
        });
        expect(duplicate.status).toBe(409);
    });

    test('links an arriving stream key to the owner public stream id', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });
        const streamKey = `fov_${'a'.repeat(43)}`;

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: streamKey,
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(200);
        expect(response.body.streamId).toBe('u12');
        expect(response.body.srtUrl).toContain('connect_timeout=15000');
        expect(response.body.hlsUrl).toBe('/api/hls/u12/0/playlist.m3u8');
        expect(resolveStreamKey).toHaveBeenCalledWith(streamKey);
        expect(ffmpegProcesses.has('u12')).toBe(true);
        expect(fs.existsSync(path.join(mediaRoot, 'hls', 'u12'))).toBe(true);
    });

    test('rejects an unknown arriving stream key without registering anything', async () => {
        const resolveStreamKey = jest.fn(async () => null);
        const app = createApp({ resolveStreamKey });

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: `fov_${'c'.repeat(43)}`,
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: 'Invalid stream key' });
        expect(spawnMock).not.toHaveBeenCalled();
        expect(ffmpegProcesses.size).toBe(0);
        expect(registeredStreams.size).toBe(0);
    });

    test('refuses to register into a u<id> folder without a key', async () => {
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: 'u12',
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: 'Invalid stream key' });
        expect(resolveStreamKey).not.toHaveBeenCalled();
        expect(ffmpegProcesses.size).toBe(0);
    });

    test('refuses registration when no stream key is provided', async () => {
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });

        const response = await request(app).post('/api/ffmpeg/register').send({
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: 'Invalid stream key' });
        expect(resolveStreamKey).not.toHaveBeenCalled();
        expect(spawnMock).not.toHaveBeenCalled();
        expect(ffmpegProcesses.size).toBe(0);
        expect(registeredStreams.size).toBe(0);
    });

    test('refuses legacy arbitrary stream ids and usernames', async () => {
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });

        for (const streamId of ['FOVDemo', 'alice', 'stream-0', 'u12']) {
            const response = await request(app).post('/api/ffmpeg/register').send({
                streamId,
                tracks: 1,
                audioTracks: 1
            });

            expect(response.status).toBe(401);
            expect(response.body).toEqual({ error: 'Invalid stream key' });
        }

        expect(resolveStreamKey).not.toHaveBeenCalled();
        expect(spawnMock).not.toHaveBeenCalled();
        expect(ffmpegProcesses.size).toBe(0);
        expect(registeredStreams.size).toBe(0);
    });

    test('refuses malformed stream keys before querying the database', async () => {
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });

        for (const streamId of [
            'fov_',
            'fov_short',
            `fov_${'a'.repeat(42)}`,
            `fov_${'a'.repeat(44)}`,
            `fov_${'a'.repeat(42)}!`,
            `FOV_${'a'.repeat(43)}`
        ]) {
            const response = await request(app).post('/api/ffmpeg/register').send({
                streamId,
                tracks: 1,
                audioTracks: 1
            });

            expect(response.status).toBe(401);
            expect(response.body).toEqual({ error: 'Invalid stream key' });
        }

        expect(resolveStreamKey).not.toHaveBeenCalled();
        expect(spawnMock).not.toHaveBeenCalled();
        expect(ffmpegProcesses.size).toBe(0);
    });

    test('refuses an invalid key on the debug registration endpoint', async () => {
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });

        const response = await request(app).post('/api/ffmpeg/register/debug').send({
            streamId: 'debug-stream',
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: 'Invalid stream key' });
        expect(resolveStreamKey).not.toHaveBeenCalled();
        expect(spawnMock).not.toHaveBeenCalled();
        expect(registeredStreams.size).toBe(0);
    });

    test('answers 503 on register and stop when PostgreSQL is down, without logging the stream key (D19/D21)', async () => {
        const dbDown = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
        const resolveStreamKey = jest.fn(async () => {
            throw dbDown;
        });
        const app = createApp({ resolveStreamKey });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const key = keyFor('db-down');

        const registered = await request(app).post('/api/ffmpeg/register').send({
            streamId: key,
            tracks: 1,
            audioTracks: 1
        });
        const stopped = await request(app).post('/api/ffmpeg/stop').send({ streamId: key });
        const logged = errorSpy.mock.calls.map(args => args.join(' ')).join('\n');
        errorSpy.mockRestore();

        expect(registered.status).toBe(503);
        expect(registered.body).toEqual({ error: 'Database unavailable' });
        expect(stopped.status).toBe(503);
        expect(stopped.body).toEqual({ error: 'Database unavailable' });
        expect(logged).not.toContain(key);
        expect(spawnMock).not.toHaveBeenCalled();
        expect(registeredStreams.size).toBe(0);

        // Playback itself never touches the database: HLS keeps being served.
        fs.mkdirSync(path.join(mediaRoot, 'hls', 'u1', '0'), { recursive: true });
        fs.writeFileSync(path.join(mediaRoot, 'hls', 'u1', '0', 'playlist.m3u8'), '#EXTM3U\n');
        const playlist = await request(app).get('/api/hls/u1/0/playlist.m3u8');
        expect(playlist.status).toBe(200);
        expect(playlist.text).toContain('#EXTM3U');
    });

    test('answers a generic 500 on debug registration when key validation fails for another reason', async () => {
        const resolveStreamKey = jest.fn(async () => {
            throw new Error('boom');
        });
        const app = createApp({ resolveStreamKey });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const key = keyFor('debug-boom');

        const response = await request(app).post('/api/ffmpeg/register/debug').send({
            streamId: key,
            tracks: 1,
            audioTracks: 1
        });
        const logged = errorSpy.mock.calls.map(args => args.join(' ')).join('\n');
        errorSpy.mockRestore();

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Failed to validate stream key' });
        // The request logger writes the single 500 line in the real app.
        expect(logged).not.toContain(key);
    });

    test('refuses stop requests with an invalid key without touching the stream', async () => {
        const process = createProcess({ exitsOnSigint: true });
        spawnMock.mockReturnValue(process);
        const validKey = `fov_${'e'.repeat(43)}`;
        const resolveStreamKey = jest.fn(async (key) => (
            key === validKey ? { userId: 12, streamId: 'u12' } : null
        ));
        const app = createApp({ resolveStreamKey });

        await request(app).post('/api/ffmpeg/register').send({
            streamId: validKey,
            tracks: 1,
            audioTracks: 1
        });
        expect(registeredStreams.has('u12')).toBe(true);

        for (const streamId of ['u12', 'alice', `fov_${'z'.repeat(43)}`]) {
            const refused = await request(app).post('/api/ffmpeg/stop').send({ streamId });
            expect(refused.status).toBe(401);
            expect(refused.body).toEqual({ error: 'Invalid stream key' });
        }

        expect(process.kill).not.toHaveBeenCalled();
        expect(registeredStreams.has('u12')).toBe(true);
        expect(ffmpegProcesses.has('u12')).toBe(true);
    });

    test('resolves the arriving key when stopping an owned stream', async () => {
        const process = createProcess({ exitsOnSigint: true });
        spawnMock.mockReturnValue(process);
        const resolveStreamKey = jest.fn(async () => ({ userId: 12, streamId: 'u12' }));
        const app = createApp({ resolveStreamKey });
        const streamKey = `fov_${'d'.repeat(43)}`;

        await request(app).post('/api/ffmpeg/register').send({
            streamId: streamKey,
            tracks: 1,
            audioTracks: 1
        });
        expect(registeredStreams.has('u12')).toBe(true);

        const stopped = await request(app).post('/api/ffmpeg/stop').send({ streamId: streamKey });
        expect(stopped.status).toBe(200);
        expect(stopped.body.streamId).toBe('u12');
        expect(registeredStreams.has('u12')).toBe(false);
    });

    test('reports active, missing, and all stream status', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const app = createApp();

        await request(app).post('/api/ffmpeg/register').send({ streamId: keyFor('status-stream'), tracks: 1, audioTracks: 1 });

        const active = await request(app).get('/api/ffmpeg/status').query({ streamId: 'status-stream' });
        expect(active.status).toBe(200);
        expect(active.body).toMatchObject({
            streamId: 'status-stream',
            status: 'active',
            running: true,
            pid: process.pid,
            srtUrl: expect.stringContaining(':9999?mode=caller')
        });

        const all = await request(app).get('/api/ffmpeg/status');
        expect(all.status).toBe(200);
        expect(all.body).toMatchObject({ totalStreams: 1, activeStreams: 1 });
        expect(all.body.streams['status-stream'].srtPort).toBe(9999);

        const missing = await request(app).get('/api/ffmpeg/status').query({ streamId: 'missing' });
        expect(missing.body).toEqual({ streamId: 'missing', status: 'not_found' });

        const invalid = await request(app).get('/api/ffmpeg/status?streamId=a&streamId=b');
        expect(invalid.status).toBe(400);
        expect(invalid.body).toEqual({ error: "Invalid 'streamId' parameter" });
    });

    test('handles stop requests for missing and registration-only streams', async () => {
        const app = createApp();

        const missingParameter = await request(app).post('/api/ffmpeg/stop').send({});
        expect(missingParameter.status).toBe(400);

        const missing = await request(app).post('/api/ffmpeg/stop').send({ streamId: keyFor('missing') });
        expect(missing.status).toBe(200);
        expect(missing.body).toEqual({ status: 'not_found', streamId: 'missing' });

        await request(app).post('/api/ffmpeg/register/debug').send({ streamId: keyFor('debug-stop'), tracks: 1, audioTracks: 1 });
        const stopped = await request(app).post('/api/ffmpeg/stop').send({ streamId: keyFor('debug-stop') });
        expect(stopped.status).toBe(200);
        expect(registeredStreams.has('debug-stop')).toBe(false);
    });

    test('sets cache headers for HLS playlists and segments', async () => {
        const playlistDir = path.join(mediaRoot, 'hls', 'headers');
        fs.mkdirSync(playlistDir, { recursive: true });
        fs.writeFileSync(path.join(playlistDir, 'playlist.m3u8'), '#EXTM3U\n');
        fs.writeFileSync(path.join(playlistDir, 'segment.ts'), 'segment');
        const app = createApp();

        const playlist = await request(app).get('/api/hls/headers/playlist.m3u8');
        expect(playlist.status).toBe(200);
        expect(playlist.headers['cache-control']).toContain('no-cache');

        const segment = await request(app).get('/api/hls/headers/segment.ts');
        expect(segment.status).toBe(200);
        expect(segment.headers['cache-control']).toBe('public, max-age=30');
    });

    test('an old process exit cannot remove a replacement registration or HLS folder', async () => {
        const oldProcess = createProcess({ exitsOnSigint: true });
        spawnMock.mockReturnValue(oldProcess);
        const app = createApp();

        await request(app).post('/api/ffmpeg/register').send({ streamId: keyFor('same-id'), tracks: 1, audioTracks: 1 });
        await request(app).post('/api/ffmpeg/stop').send({ streamId: keyFor('same-id') });

        const newProcess = createProcess();
        spawnMock.mockReturnValue(newProcess);
        await request(app).post('/api/ffmpeg/register').send({ streamId: keyFor('same-id'), tracks: 1, audioTracks: 1 });
        const hlsFolder = path.join(mediaRoot, 'hls', 'same-id');

        oldProcess.emit('exit', 0, 'SIGINT');

        expect(ffmpegProcesses.get('same-id').process).toBe(newProcess);
        expect(registeredStreams.get('same-id').port).toBe(9999);
        expect(fs.existsSync(hlsFolder)).toBe(true);
    });

    test('reuses a port after a stream stops and rejects exhausted allocation', async () => {
        const app = createApp();
        const processes = [];

        for (let index = 0; index < 12; index++) {
            const process = createProcess();
            processes.push(process);
            spawnMock.mockReturnValueOnce(process);
            const response = await request(app).post('/api/ffmpeg/register').send({
                streamId: keyFor(`stream-${index}`),
                tracks: 1,
                audioTracks: 1
            });
            expect(response.status).toBe(200);
            expect(response.body.srtUrl).toContain(`:${9999 + index}?`);
        }

        const exhausted = await request(app).post('/api/ffmpeg/register').send({ streamId: keyFor('exhausted'), tracks: 1, audioTracks: 1 });
        expect(exhausted.status).toBe(503);

        processes[0].kill.mockImplementation(signal => {
            processes[0].killed = true;
            if (signal === 'SIGINT') {
                processes[0].emit('exit', 0, signal);
            }
        });
        const stopped = await request(app).post('/api/ffmpeg/stop').send({ streamId: keyFor('stream-0') });
        expect(stopped.status).toBe(200);

        const replacement = createProcess();
        spawnMock.mockReturnValue(replacement);
        const reused = await request(app).post('/api/ffmpeg/register').send({ streamId: keyFor('reused'), tracks: 1, audioTracks: 1 });
        expect(reused.status).toBe(200);
        expect(reused.body.srtUrl).toContain(':9999?');
    });

    test('does not acknowledge registration before the SRT listener is ready', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        let releaseListener;
        const listenerReady = new Promise(resolve => {
            releaseListener = resolve;
        });
        const isSrtListenerReady = jest.fn(() => listenerReady);
        const app = createApp({ isSrtListenerReady });

        let settled = false;
        const pending = request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('slow-listener'),
            tracks: 1,
            audioTracks: 1
        }).then(response => {
            settled = true;
            return response;
        });

        await new Promise(resolve => setTimeout(resolve, 40));
        expect(isSrtListenerReady).toHaveBeenCalledWith(9999, expect.objectContaining({
            timeoutMs: expect.any(Number),
            isAlive: expect.any(Function)
        }));
        expect(isSrtListenerReady.mock.calls[0][1].isAlive()).toBe(true);
        expect(settled).toBe(false);
        expect(registeredStreams.get('slow-listener')).toMatchObject({ port: 9999, pending: true });

        releaseListener(true);
        const response = await pending;
        expect(response.status).toBe(200);
        expect(registeredStreams.get('slow-listener').pending).toBe(false);
    });

    test('returns 500 and cleans up when readiness probing throws', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const isSrtListenerReady = jest.fn(async () => {
            throw new Error('probe exploded');
        });
        const app = createApp({ isSrtListenerReady });

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('probe-throws'),
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Failed to register stream' });
        expect(process.kill).toHaveBeenCalledWith('SIGKILL');
        expect(ffmpegProcesses.has('probe-throws')).toBe(false);
        expect(registeredStreams.has('probe-throws')).toBe(false);
        expect(fs.existsSync(path.join(mediaRoot, 'hls', 'probe-throws'))).toBe(false);
    });

    test('returns 503 and cleans up when the SRT listener never binds', async () => {
        const process = createProcess({ exitsOnSigint: true });
        spawnMock.mockReturnValue(process);
        const isSrtListenerReady = jest.fn(async () => false);
        const app = createApp({ isSrtListenerReady, srtReadyTimeoutMs: 25 });

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('not-ready'),
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(503);
        expect(response.body).toMatchObject({
            error: 'SRT listener did not become ready',
            streamId: 'not-ready',
            port: 9999
        });
        expect(isSrtListenerReady).toHaveBeenCalledWith(9999, expect.objectContaining({ timeoutMs: 25 }));
        expect(process.kill).toHaveBeenCalledWith('SIGINT');
        expect(ffmpegProcesses.has('not-ready')).toBe(false);
        expect(registeredStreams.has('not-ready')).toBe(false);
        expect(fs.existsSync(path.join(mediaRoot, 'hls', 'not-ready'))).toBe(false);
    });

    test('normalizes unreachable SRT host names and formats IPv6 hosts', async () => {
        const originalHost = process.env.SRT_URL;
        const cases = [
            ['localhost', '127.0.0.1'],
            ['web-fov-backend-1', '127.0.0.1'],
            ['::1', '127.0.0.1'],
            ['api.example.com', 'api.example.com'],
            ['192.168.1.10', '192.168.1.10'],
            ['2001:db8::1', '[2001:db8::1]']
        ];
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });

        try {
            for (let index = 0; index < cases.length; index++) {
                const [configuredHost, expectedHost] = cases[index];
                process.env.SRT_URL = configuredHost;
                spawnMock.mockReturnValue(createProcess());

                const app = createApp();
                const response = await request(app).post('/api/ffmpeg/register').send({
                    streamId: keyFor(`host-${index}`),
                    tracks: 1,
                    audioTracks: 1
                });

                expect(response.status).toBe(200);
                expect(response.body.srtUrl).toContain(`srt://${expectedHost}:${9999 + index}?`);
            }
        } finally {
            warnSpy.mockRestore();
            if (originalHost === undefined) {
                delete process.env.SRT_URL;
            } else {
                process.env.SRT_URL = originalHost;
            }
        }
    });

    test('detects an occupied UDP port and waits for it to become ready', async () => {
        const socket = dgram.createSocket('udp4');
        await new Promise((resolve, reject) => {
            socket.once('error', reject);
            socket.bind({ address: '0.0.0.0', port: 0 }, resolve);
        });
        const occupiedPort = socket.address().port;

        expect(await isUdpPortBound(occupiedPort)).toBe(true);
        expect(await waitForSrtListener(occupiedPort, { timeoutMs: 100 })).toBe(true);
        expect(await waitForSrtListener(occupiedPort)).toBe(true);
        await new Promise(resolve => socket.close(resolve));

        const freeSocket = dgram.createSocket('udp4');
        await new Promise(resolve => freeSocket.bind({ address: '0.0.0.0', port: 0 }, resolve));
        const freePort = freeSocket.address().port;
        await new Promise(resolve => freeSocket.close(resolve));

        expect(await isUdpPortBound(freePort)).toBe(false);
        expect(await waitForSrtListener(freePort, { timeoutMs: 25 })).toBe(false);
        expect(await waitForSrtListener(freePort, { timeoutMs: 100, isAlive: () => false })).toBe(false);
        expect(await waitForSrtListener(freePort, {
            timeoutMs: 'invalid',
            pollMs: 0,
            isAlive: () => false
        })).toBe(false);
    });

    test('startFFmpegListener rejects an empty video track set without spawning', async () => {
        const socket = { destroy: jest.fn() };

        const result = startFFmpegListener('zero-tracks', 0, 1, socket, 'srt://0.0.0.0:9999', {});

        expect(result).toBeNull();
        expect(socket.destroy).toHaveBeenCalledTimes(1);
        expect(spawnMock).not.toHaveBeenCalled();
        expect(ffmpegProcesses.has('zero-tracks')).toBe(false);
    });

    test('routes FFmpeg stderr lines: progress to debug, errors to error, blanks ignored (D15)', () => {
        const originalLevel = globalThis.process.env.LOG_LEVEL;
        globalThis.process.env.LOG_LEVEL = 'debug';
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            logFfmpegLine('route-stream', '   ');
            logFfmpegLine('route-stream', '');
            expect(logSpy).not.toHaveBeenCalled();
            expect(errorSpy).not.toHaveBeenCalled();

            logFfmpegLine('route-stream', 'frame=  123 fps=25 q=-1.0 size=1024kB');
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg output'));
            expect(errorSpy).not.toHaveBeenCalled();

            for (const line of [
                'Error opening input file',
                'srt: fatal handshake failure',
                'Failed to write segment',
                'Invalid data found when processing input',
                'No such file or directory',
                'Unable to decode frame'
            ]) {
                errorSpy.mockClear();
                logFfmpegLine('route-stream', line);
                expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg error'));
            }
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
            if (originalLevel === undefined) {
                delete globalThis.process.env.LOG_LEVEL;
            } else {
                globalThis.process.env.LOG_LEVEL = originalLevel;
            }
        }
    });

    test('pipes the ingest socket into FFmpeg stdin, filters its stderr and logs a failing exit', async () => {
        const originalLevel = globalThis.process.env.LOG_LEVEL;
        globalThis.process.env.LOG_LEVEL = 'debug';
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
        const process = createProcess();
        process.stderr = new PassThrough();
        process.stdin = new PassThrough();
        spawnMock.mockReturnValue(process);
        const socket = createSocket();

        try {
            // No SRT URL: pipe mode, so the socket must be wired to stdin.
            const entry = startFFmpegListener('pipe-stream', 1, 1, socket, null, {});
            expect(entry.process).toBe(process);
            expect(socket.pipe).toHaveBeenCalledWith(process.stdin);

            process.stderr.write('frame=    1 fps=25\n[srt] error: connection reset\n');
            await new Promise(resolve => setTimeout(resolve, 30));
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg output'));
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg error'));

            process.emit('exit', 1, null);
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg exited with an error'));
            expect(socket.destroy).toHaveBeenCalled();
            expect(ffmpegProcesses.has('pipe-stream')).toBe(false);
        } finally {
            process.stderr.end();
            logSpy.mockRestore();
            errorSpy.mockRestore();
            if (originalLevel === undefined) {
                delete globalThis.process.env.LOG_LEVEL;
            } else {
                globalThis.process.env.LOG_LEVEL = originalLevel;
            }
        }
    });

    test('logs a signal-terminated FFmpeg exit at info level, not error', () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            startFFmpegListener('signal-stream', 1, 1, null, 'srt://0.0.0.0:9999', {});
            process.emit('exit', 2, 'SIGKILL');

            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg exited'));
            expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining('FFmpeg exited with an error'));
            expect(ffmpegProcesses.has('signal-stream')).toBe(false);
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    test('logs destroying-socket failures on FFmpeg exit and spawn error without throwing', () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const socket = createSocket();
        socket.destroy.mockImplementation(() => {
            throw new Error('destroy boom');
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            startFFmpegListener('destroy-fails', 1, 1, socket, 'srt://0.0.0.0:9999', {});
            process.emit('exit', 0, null);
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Error destroying socket'));
            expect(ffmpegProcesses.has('destroy-fails')).toBe(false);

            const failingSpawn = createProcess();
            spawnMock.mockReturnValue(failingSpawn);
            startFFmpegListener('spawn-destroy-fails', 1, 1, socket, 'srt://0.0.0.0:9999', {});
            failingSpawn.emit('error', Object.assign(new Error('spawn boom'), { code: 'ENOENT' }));
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg spawn failed'));
            expect(ffmpegProcesses.has('spawn-destroy-fails')).toBe(false);
        } finally {
            errorSpy.mockRestore();
        }
    });

    test('handles socket error and close events for a pipe-mode stream', async () => {
        const originalLevel = globalThis.process.env.LOG_LEVEL;
        globalThis.process.env.LOG_LEVEL = 'debug';
        const process = createProcess({ exitsOnSigint: true });
        process.stderr = new PassThrough();
        spawnMock.mockReturnValue(process);
        const socket = createSocket();
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            startFFmpegListener('socket-events', 1, 1, socket, null, {});

            socket.emit('error', new Error('socket boom'));
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Socket error'));
            expect(process.kill).toHaveBeenCalledWith('SIGINT');

            socket.emit('close');
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Socket fully closed'));
        } finally {
            process.stderr.end();
            logSpy.mockRestore();
            errorSpy.mockRestore();
            if (originalLevel === undefined) {
                delete globalThis.process.env.LOG_LEVEL;
            } else {
                globalThis.process.env.LOG_LEVEL = originalLevel;
            }
        }
    });

    test('logs a failed FFmpeg kill after the ingest socket ends', async () => {
        jest.useFakeTimers();
        const process = createProcess({ exitsOnSigint: true });
        // killFFmpegProcess can only reject if arming its exit listener
        // throws; that is exactly the failure the socket handlers guard.
        process.once = jest.fn(() => {
            throw new Error('once boom');
        });
        spawnMock.mockReturnValue(process);
        const socket = createSocket();
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            startFFmpegListener('socket-end', 1, 1, socket, null, {});
            socket.emit('end');
            await Promise.resolve();
            await Promise.resolve();

            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Socket closed'));
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Error killing FFmpeg'));
        } finally {
            jest.clearAllTimers();
            jest.useRealTimers();
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    test('logs a failed FFmpeg kill after an ingest socket error', async () => {
        jest.useFakeTimers();
        const process = createProcess({ exitsOnSigint: true });
        process.once = jest.fn(() => {
            throw new Error('once boom');
        });
        spawnMock.mockReturnValue(process);
        const socket = createSocket();
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            startFFmpegListener('socket-error-kill', 1, 1, socket, null, {});
            socket.emit('error', new Error('socket boom'));
            await Promise.resolve();
            await Promise.resolve();

            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Socket error'));
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Error killing FFmpeg'));
        } finally {
            jest.clearAllTimers();
            jest.useRealTimers();
            errorSpy.mockRestore();
        }
    });

    test('clearHLSFiles empties the HLS directory and logs instead of throwing when it cannot be read', () => {
        const hlsDir = path.join(mediaRoot, 'hls');
        fs.mkdirSync(hlsDir, { recursive: true });
        fs.writeFileSync(path.join(hlsDir, 'stale.txt'), 'stale');
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            clearHLSFiles();
            expect(fs.readdirSync(hlsDir)).toEqual([]);
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('HLS directory cleared'));

            const readSpy = jest.spyOn(fs, 'readdirSync').mockImplementation(() => {
                throw Object.assign(new Error('read boom'), { code: 'EIO' });
            });
            try {
                expect(() => clearHLSFiles()).not.toThrow();
                expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to clear HLS directory'));
            } finally {
                readSpy.mockRestore();
            }
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    test('logs when clearing a stream HLS directory fails while FFmpeg exits', () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        startFFmpegListener('clear-stream-fails', 1, 1, null, null, {});
        const streamHlsDir = path.join(mediaRoot, 'hls', 'clear-stream-fails');
        fs.mkdirSync(streamHlsDir, { recursive: true });
        fs.writeFileSync(path.join(streamHlsDir, 'segment.ts'), 'segment');
        const removeSpy = jest.spyOn(fs, 'rmSync').mockImplementationOnce(() => {
            throw Object.assign(new Error('remove boom'), { code: 'EPERM' });
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            process.emit('exit', 0, null);
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to clear HLS directory'));
        } finally {
            removeSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    test('answers 500 and records the request error when debug registration cannot write stream meta', async () => {
        const app = createApp();
        const mkdirSpy = jest.spyOn(fs, 'mkdirSync').mockImplementationOnce(() => {
            throw Object.assign(new Error('mkdir boom'), { code: 'EPERM' });
        });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            const response = await request(app).post('/api/ffmpeg/register/debug').send({
                streamId: keyFor('debug-meta-fails'),
                tracks: 1,
                audioTracks: 1
            });

            expect(response.status).toBe(500);
            expect(response.body).toEqual({ error: 'Failed to register stream' });
        } finally {
            mkdirSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    test('answers 500 and records the request error when stopping a stream fails', async () => {
        const app = createApp();
        const process = createProcess({ exitsOnSigint: true });
        ffmpegProcesses.set('stop-fails', {
            process,
            socket: {
                destroy: jest.fn(() => {
                    throw new Error('destroy boom');
                })
            }
        });
        registeredStreams.set('stop-fails', { port: 9999 });
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            const response = await request(app).post('/api/ffmpeg/stop').send({
                streamId: keyFor('stop-fails')
            });

            expect(response.status).toBe(500);
            expect(response.body).toEqual({ error: 'Failed to stop stream' });
        } finally {
            errorSpy.mockRestore();
        }
    });

    test('resolves immediately when there is no process to stop', async () => {
        await expect(killFFmpegProcess('missing-process', null)).resolves.toBe(true);
    });

    test('validates track name arrays on both registration endpoints', async () => {
        const app = createApp();

        const badVideo = await request(app).post('/api/ffmpeg/register').send({
            tracks: 1,
            audioTracks: 1,
            videoTrackNames: 'not-an-array'
        });
        expect(badVideo.status).toBe(400);
        expect(badVideo.body).toEqual({ error: "Invalid 'videoTrackNames' parameter." });

        const badAudio = await request(app).post('/api/ffmpeg/register/debug').send({
            tracks: 1,
            audioTracks: 1,
            audioTrackNames: 'not-an-array'
        });
        expect(badAudio.status).toBe(400);
        expect(badAudio.body).toEqual({ error: "Invalid 'audioTrackNames' parameter." });

        const invalidDebug = await request(app).post('/api/ffmpeg/register/debug').send({
            tracks: 0,
            audioTracks: 1
        });
        expect(invalidDebug.status).toBe(400);
    });

    test('rejects requests without a JSON body', async () => {
        const app = createApp();

        const register = await request(app).post('/api/ffmpeg/register');
        expect(register.status).toBe(400);

        const stop = await request(app).post('/api/ffmpeg/stop');
        expect(stop.status).toBe(400);
        expect(stop.body).toEqual({ error: "Missing 'streamId' parameter" });
    });

    test('rejects duplicate registration on the streaming endpoint', async () => {
        spawnMock.mockReturnValue(createProcess());
        const app = createApp();
        const body = { streamId: keyFor('duplicate-main'), tracks: 1, audioTracks: 1 };

        const first = await request(app).post('/api/ffmpeg/register').send(body);
        expect(first.status).toBe(200);

        const second = await request(app).post('/api/ffmpeg/register').send(body);
        expect(second.status).toBe(409);
        expect(second.body).toMatchObject({ error: 'StreamId already registered', streamId: 'duplicate-main' });
    });

    test('resolves stream keys through stream settings when no resolver is supplied', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        findSettingsByStreamKey
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ user_id: 12 });
        const app = express();
        app.use(createMediaRoutes({ isSrtListenerReady: async () => true }));
        const unknownKey = `fov_${'a'.repeat(43)}`;
        const knownKey = `fov_${'b'.repeat(43)}`;

        const unknown = await request(app).post('/api/ffmpeg/register').send({
            streamId: unknownKey,
            tracks: 1,
            audioTracks: 1
        });
        expect(unknown.status).toBe(401);

        const known = await request(app).post('/api/ffmpeg/register').send({
            streamId: knownKey,
            tracks: 1,
            audioTracks: 1
        });
        expect(known.status).toBe(200);
        expect(known.body.streamId).toBe('u12');
        expect(findSettingsByStreamKey).toHaveBeenNthCalledWith(1, unknownKey);
        expect(findSettingsByStreamKey).toHaveBeenNthCalledWith(2, knownKey);
        expect(toPublicStreamId).toHaveBeenCalledWith(12);
    });

    test('createMediaRoutes works with default options and serves status', async () => {
        const app = express();
        app.use(createMediaRoutes());

        const response = await request(app).get('/api/ffmpeg/status');

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ totalStreams: 0, activeStreams: 0 });
    });

    test('mixes video-only and audio-only variants when track counts differ', () => {
        spawnMock.mockReturnValueOnce(createProcess());
        startFFmpegListener('video-only', 2, 1, null, 'srt://0.0.0.0:9999', {});
        const videoArgs = spawnMock.mock.calls.at(-1)[1];
        expect(videoArgs[videoArgs.indexOf('-var_stream_map') + 1]).toBe('v:0,a:0 v:1');

        spawnMock.mockReturnValueOnce(createProcess());
        startFFmpegListener('audio-only', 1, 2, null, 'srt://0.0.0.0:9999', {});
        const audioArgs = spawnMock.mock.calls.at(-1)[1];
        expect(audioArgs[audioArgs.indexOf('-var_stream_map') + 1]).toBe('v:0,a:0 a:1');
    });

    test('applies default listener arguments and tolerates zero tracks without a socket', () => {
        spawnMock.mockReturnValue(createProcess());

        expect(startFFmpegListener('zero-no-socket', 0, 1, null)).toBeNull();
        expect(startFFmpegListener('default-args', 1, 1, null)).not.toBeNull();
        expect(spawnMock).toHaveBeenCalledTimes(1);
    });

    test('normalizes empty SRT host names', () => {
        expect(normalizeSrtHost('')).toBe('127.0.0.1');
        expect(normalizeSrtHost()).toBe('127.0.0.1');
    });

    test('a stale process error does not remove its replacement', () => {
        const oldProcess = createProcess();
        const newProcess = createProcess();
        spawnMock.mockReturnValueOnce(oldProcess).mockReturnValueOnce(newProcess);
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

        try {
            startFFmpegListener('error-race', 1, 1, null);
            startFFmpegListener('error-race', 1, 1, null);
            oldProcess.emit('error', Object.assign(new Error('stale spawn'), { code: 'ENOENT' }));

            expect(ffmpegProcesses.get('error-race').process).toBe(newProcess);
        } finally {
            errorSpy.mockRestore();
        }
    });

    test('logs null SRT details for a process without a registration', async () => {
        ffmpegProcesses.set('orphan', { process: createProcess(), tracks: 1 });
        const app = createApp();

        const single = await request(app).get('/api/ffmpeg/status').query({ streamId: 'orphan' });
        expect(single.status).toBe(200);
        expect(single.body.srtUrl).toBeNull();

        const all = await request(app).get('/api/ffmpeg/status');
        expect(all.status).toBe(200);
        expect(all.body.streams.orphan).toMatchObject({ srtUrl: null, srtPort: null });
    });

    test('stops a stream entry that has no process and no registration', async () => {
        ffmpegProcesses.set('stale-entry', { tracks: 1, socket: null });
        const app = createApp();

        const response = await request(app).post('/api/ffmpeg/stop').send({
            streamId: keyFor('stale-entry')
        });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ status: 'stopped', streamId: 'stale-entry' });
        expect(ffmpegProcesses.has('stale-entry')).toBe(false);
    });

    test('rejects non-string stream ids on stop and serves unknown HLS static paths', async () => {
        const app = createApp();

        const stop = await request(app).post('/api/ffmpeg/stop').send({ streamId: 123 });
        expect(stop.status).toBe(401);
        expect(stop.body).toEqual({ error: 'Invalid stream key' });

        const staticFile = await request(app).get('/api/hls/missing/notes.txt');
        expect(staticFile.status).toBe(404);
    });

    test('returns 503 and cleans up when the listener is not ready after the process exited', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const app = createApp({
            isSrtListenerReady: async () => {
                process.emit('exit', 0, null);
                return false;
            },
            srtReadyTimeoutMs: 25
        });

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('not-ready-exited'),
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(503);
        expect(response.body).toMatchObject({ error: 'SRT listener did not become ready' });
        expect(process.kill).not.toHaveBeenCalledWith('SIGINT');
    });

    test('returns 500 when readiness probing throws after the process exited', async () => {
        const process = createProcess();
        spawnMock.mockReturnValue(process);
        const app = createApp({
            isSrtListenerReady: async () => {
                ffmpegProcesses.delete('probe-throws-exited');
                throw new Error('probe exploded');
            }
        });

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('probe-throws-exited'),
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Failed to register stream' });
        expect(process.kill).not.toHaveBeenCalled();
    });
});
describe('startMediaServer', () => {
    let processOnSpy;
    let exitSpy;
    let logSpy;
    let errorSpy;
    let handlers;

    beforeEach(() => {
        jest.useFakeTimers();
        execFileSyncMock.mockReset();
        ffmpegProcesses.clear();
        registeredStreams.clear();
        handlers = {};
        processOnSpy = jest.spyOn(process, 'on').mockImplementation((event, handler) => {
            handlers[event] = handler;
            return process;
        });
        exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => { });
        logSpy = jest.spyOn(console, 'log').mockImplementation(() => { });
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
        processOnSpy.mockRestore();
        exitSpy.mockRestore();
        logSpy.mockRestore();
        errorSpy.mockRestore();
        ffmpegProcesses.clear();
        registeredStreams.clear();
        fs.rmSync(mediaRoot, { recursive: true, force: true });
    });

    test('logs readiness with SRT support and registers shutdown handlers', async () => {
        execFileSyncMock.mockReturnValue('Input:\n  srt\nOutput:\n  srt\n');

        await startMediaServer();

        expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg is ready with SRT support'));
        expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('GET /api/ffmpeg/status'));
        expect(Object.keys(handlers)).toEqual(
            expect.arrayContaining(['SIGTERM', 'SIGINT', 'uncaughtException'])
        );
    });

    test('reports disabled SRT when ffmpeg runs but has no SRT protocol', async () => {
        execFileSyncMock.mockReturnValue('Input:\n  http\n  file\nOutput:\n  http\n');

        await startMediaServer();

        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('FFmpeg has no SRT support'));
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('SRT streaming is disabled'));
    });

    test('reports disabled SRT when ffmpeg cannot be run', async () => {
        execFileSyncMock.mockImplementation(() => {
            throw new Error('not found');
        });

        await startMediaServer();

        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('SRT streaming is disabled'));
    });

    test('health check removes streams whose ffmpeg was killed', async () => {
        execFileSyncMock.mockReturnValue('srt\n');
        const dead = createProcess();
        dead.killed = true;
        const alive = createProcess();
        ffmpegProcesses.set('dead', { process: dead });
        ffmpegProcesses.set('alive', { process: alive });
        registeredStreams.set('dead', { port: 1 });

        await startMediaServer();
        jest.advanceTimersByTime(30000);

        expect(ffmpegProcesses.has('dead')).toBe(false);
        expect(registeredStreams.has('dead')).toBe(false);
        expect(ffmpegProcesses.has('alive')).toBe(true);
    });

    test('graceful shutdown stops running ffmpeg processes and exits', async () => {
        execFileSyncMock.mockReturnValue('srt\n');
        const running = createProcess({ exitsOnSigint: true });
        ffmpegProcesses.set('running', { process: running });

        await startMediaServer();
        await handlers.SIGTERM();
        await Promise.resolve();
        await jest.runAllTimersAsync();

        expect(running.kill).toHaveBeenCalledWith('SIGINT');
        expect(exitSpy).toHaveBeenCalledWith(0);
    });

    test('uncaught exceptions log the error and trigger a graceful shutdown', async () => {
        execFileSyncMock.mockReturnValue('srt\n');

        await startMediaServer();
        await handlers.uncaughtException(new Error('boom'));

        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('ERROR [ingest] Uncaught exception'));
        expect(exitSpy).toHaveBeenCalledWith(0);
    });

    test('SIGINT triggers a graceful shutdown and exits', async () => {
        execFileSyncMock.mockReturnValue('srt\n');

        await startMediaServer();
        await handlers.SIGINT();
        await jest.runAllTimersAsync();

        expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Shutting down FFmpeg processes'));
        expect(exitSpy).toHaveBeenCalledWith(0);
    });

    test('refuses registrations when the FFmpeg SRT check failed', async () => {
        execFileSyncMock.mockReturnValue('Input:\n  http\n');
        await startMediaServer();
        spawnMock.mockReset();
        const app = createApp();

        const response = await request(app).post('/api/ffmpeg/register').send({
            streamId: keyFor('no-srt'),
            tracks: 1,
            audioTracks: 1
        });

        expect(response.status).toBe(503);
        expect(response.body.error).toContain('does not support SRT');
        expect(spawnMock).not.toHaveBeenCalled();

        execFileSyncMock.mockReturnValue('srt\n');
        await startMediaServer();
    });
});
