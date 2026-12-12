import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { jest } from '@jest/globals';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const testHlsDir = path.join(__dirname, 'test-hls');

describe('streamTrackUtils', () => {
    let isVideoVariant;
    let isAudioVariant;
    let parseNamedTrackArray;
    let buildSeparatedAvailableTracks;
    let readStreamMeta;
    let writeStreamMeta;
    let sortTrackIds;
    let findFirstSegment;
    let resolveTrackIsVideo;
    let resolveTrackIsAudio;
    let resolveTrackName;
    let probeTrackHasVideo;
    let probeTrackHasAudio;
    let getFfprobePath;

    beforeEach(async () => {
        jest.resetModules();
        if (!fs.existsSync(testHlsDir)) {
            fs.mkdirSync(testHlsDir, { recursive: true });
        }

        ({
            isVideoVariant,
            isAudioVariant,
            parseNamedTrackArray,
            buildSeparatedAvailableTracks,
            readStreamMeta,
            writeStreamMeta,
            sortTrackIds,
            findFirstSegment,
            resolveTrackIsVideo,
            resolveTrackIsAudio,
            resolveTrackName,
            probeTrackHasVideo,
            probeTrackHasAudio,
            getFfprobePath
        } = await import('../streamTrackUtils.js'));
    });

    afterEach(() => {
        if (fs.existsSync(testHlsDir)) {
            fs.rmSync(testHlsDir, { recursive: true, force: true });
        }
    });

    describe('isVideoVariant', () => {
        test('returns true for indices below tracksV', () => {
            expect(isVideoVariant(0, 2)).toBe(true);
            expect(isVideoVariant(1, 2)).toBe(true);
        });

        test('returns false for audio-only indices when tracksA exceeds tracksV', () => {
            expect(isVideoVariant(2, 2)).toBe(false);
            expect(isVideoVariant(1, 1)).toBe(false);
            expect(isVideoVariant(2, 1)).toBe(false);
        });
    });

    describe('isAudioVariant', () => {
        test('returns true for indices below tracksA', () => {
            expect(isAudioVariant(0, 3)).toBe(true);
            expect(isAudioVariant(2, 3)).toBe(true);
        });

        test('returns false for indices at or above tracksA', () => {
            expect(isAudioVariant(2, 2)).toBe(false);
            expect(isAudioVariant(3, 3)).toBe(false);
        });
    });

    describe('MAX_TRACKS', () => {
        afterEach(() => {
            delete process.env.MAX_TRACKS;
        });

        test('parseMaxTracks keeps positive integers and falls back to 16 otherwise', async () => {
            const { parseMaxTracks } = await import('../streamTrackUtils.js');

            expect(parseMaxTracks('4')).toBe(4);
            for (const value of [undefined, '', '0', '-3', '2.5', 'abc']) {
                expect(parseMaxTracks(value)).toBe(16);
            }
        });

        test('reads the limit from the MAX_TRACKS environment variable', async () => {
            process.env.MAX_TRACKS = '4';
            jest.resetModules();
            const { MAX_TRACKS, parseNamedTrackArray: parse } = await import('../streamTrackUtils.js');

            expect(MAX_TRACKS).toBe(4);
            expect(parse(new Array(5).fill('cam'), 'videoTrackNames')).toEqual({
                error: "Invalid 'videoTrackNames' parameter."
            });
        });
    });

    describe('getFfprobePath', () => {
        afterEach(() => {
            delete process.env.FFMPEG_PATH;
        });

        test('defaults to ffprobe on PATH', () => {
            delete process.env.FFMPEG_PATH;
            expect(getFfprobePath()).toBe('ffprobe');
        });

        test('derives ffprobe from a configured ffmpeg path', () => {
            process.env.FFMPEG_PATH = '/opt/bin/ffmpeg';
            expect(getFfprobePath()).toBe('/opt/bin/ffprobe');
        });

        test('leaves a configured path without the ffmpeg suffix unchanged', () => {
            process.env.FFMPEG_PATH = '/opt/bin/some-encoder';
            expect(getFfprobePath()).toBe('/opt/bin/some-encoder');
        });
    });

    describe('parseNamedTrackArray', () => {
        test('extracts name from OBS objects', () => {
            expect(parseNamedTrackArray([
                { name: 'Main Cam' },
                { name: 'Side Cam' }
            ], 'videoTrackNames')).toEqual(['Main Cam', 'Side Cam']);
        });

        test('returns empty array when field is missing', () => {
            expect(parseNamedTrackArray(undefined, 'videoTrackNames')).toEqual([]);
        });

        test('cleans control characters, caps length and drops non-string names', () => {
            expect(parseNamedTrackArray([
                { name: 'Cam\u0000\n1' },
                'x'.repeat(150),
                { name: 42 },
                null
            ], 'videoTrackNames')).toEqual(['Cam 1', 'x'.repeat(100), '', '']);
        });

        test('refuses more names than the track limit', () => {
            expect(parseNamedTrackArray(new Array(17).fill('cam'), 'audioTrackNames')).toEqual({
                error: "Invalid 'audioTrackNames' parameter."
            });
        });

        test('returns error for non-array values', () => {
            expect(parseNamedTrackArray('invalid', 'videoTrackNames')).toEqual({
                error: "Invalid 'videoTrackNames' parameter."
            });
        });
    });

    describe('buildSeparatedAvailableTracks', () => {
        test('returns separate video and audio entries from metadata', () => {
            writeStreamMeta('stream-separated', 2, 3, {
                videoTrackNames: ['Main Cam', 'Side Cam'],
                audioTrackNames: ['Game Audio', 'Mic', 'Commentary']
            }, testHlsDir);

            expect(buildSeparatedAvailableTracks(
                'stream-separated',
                ['0', '1', '2'],
                'http://example.test',
                { hlsDir: testHlsDir }
            )).toEqual([
                {
                    trackId: 'v:0',
                    name: 'Main Cam',
                    videoUrl: 'http://example.test/api/hls/stream-separated/0/playlist.m3u8',
                    isVideo: true,
                    isAudio: false
                },
                {
                    trackId: 'v:1',
                    name: 'Side Cam',
                    videoUrl: 'http://example.test/api/hls/stream-separated/1/playlist.m3u8',
                    isVideo: true,
                    isAudio: false
                },
                {
                    trackId: 'a:0',
                    name: 'Game Audio',
                    videoUrl: 'http://example.test/api/hls/stream-separated/0/playlist.m3u8',
                    isVideo: false,
                    isAudio: true
                },
                {
                    trackId: 'a:1',
                    name: 'Mic',
                    videoUrl: 'http://example.test/api/hls/stream-separated/1/playlist.m3u8',
                    isVideo: false,
                    isAudio: true
                },
                {
                    trackId: 'a:2',
                    name: 'Commentary',
                    videoUrl: 'http://example.test/api/hls/stream-separated/2/playlist.m3u8',
                    isVideo: false,
                    isAudio: true
                }
            ]);
        });

        test('returns null when metadata is missing', () => {
            expect(buildSeparatedAvailableTracks(
                'missing-stream',
                ['0'],
                'http://example.test',
                { hlsDir: testHlsDir }
            )).toBeNull();
        });

        test('skips variants that are not on disk', () => {
            writeStreamMeta('stream-sparse', 2, 2, null, testHlsDir);

            const tracks = buildSeparatedAvailableTracks(
                'stream-sparse',
                ['1'],
                'http://example.test',
                { hlsDir: testHlsDir }
            );

            expect(tracks.map((track) => track.trackId)).toEqual(['v:1', 'a:1']);
            expect(tracks[0].name).toBe('Video 1');
            expect(tracks[1].name).toBe('Audio 1');
        });

        test('falls back to live process data when metadata is missing', () => {
            const ffmpegProcesses = new Map([[
                'stream-live',
                {
                    tracksV: 1,
                    tracksA: 1,
                    videoTrackNames: ['Live Cam'],
                    audioTrackNames: ['Live Mic']
                }
            ]]);

            const tracks = buildSeparatedAvailableTracks(
                'stream-live',
                ['0'],
                'http://example.test',
                { hlsDir: testHlsDir, ffmpegProcesses }
            );

            expect(tracks).toEqual([
                {
                    trackId: 'v:0',
                    name: 'Live Cam',
                    videoUrl: 'http://example.test/api/hls/stream-live/0/playlist.m3u8',
                    isVideo: true,
                    isAudio: false
                },
                {
                    trackId: 'a:0',
                    name: 'Live Mic',
                    videoUrl: 'http://example.test/api/hls/stream-live/0/playlist.m3u8',
                    isVideo: false,
                    isAudio: true
                }
            ]);
        });
    });

    describe('readStreamMeta / writeStreamMeta', () => {
        test('writes and reads stream metadata', () => {
            writeStreamMeta('stream-1', 2, 3, null, testHlsDir);
            expect(readStreamMeta('stream-1', testHlsDir)).toEqual({
                tracksV: 2,
                tracksA: 3
            });
        });

        test('writes and reads separate video and audio track names', () => {
            writeStreamMeta('stream-1b', 2, 3, {
                videoTrackNames: ['Main Cam', 'Side Cam'],
                audioTrackNames: ['Mic', 'Game Audio', 'Commentary']
            }, testHlsDir);
            expect(readStreamMeta('stream-1b', testHlsDir)).toEqual({
                tracksV: 2,
                tracksA: 3,
                videoTrackNames: ['Main Cam', 'Side Cam'],
                audioTrackNames: ['Mic', 'Game Audio', 'Commentary']
            });
        });

        test('returns null when metadata is missing', () => {
            expect(readStreamMeta('missing-stream', testHlsDir)).toBeNull();
        });

        test('writes legacy flat track names from an array argument', () => {
            writeStreamMeta('stream-legacy', 1, 1, ['Main', 'Mic'], testHlsDir);
            expect(readStreamMeta('stream-legacy', testHlsDir)).toEqual({
                tracksV: 1,
                tracksA: 1,
                trackNames: ['Main', 'Mic']
            });
        });

        test('ignores empty name arrays when writing metadata', () => {
            writeStreamMeta('stream-empty-names', 1, 1, {
                videoTrackNames: [],
                audioTrackNames: [],
                trackNames: []
            }, testHlsDir);
            expect(readStreamMeta('stream-empty-names', testHlsDir)).toEqual({
                tracksV: 1,
                tracksA: 1
            });
        });

        test('returns null when counts are not integers', () => {
            const streamDir = path.join(testHlsDir, 'stream-bad-counts');
            fs.mkdirSync(streamDir, { recursive: true });
            fs.writeFileSync(path.join(streamDir, 'meta.json'), JSON.stringify({ tracksV: 'two', tracksA: 1 }));

            expect(readStreamMeta('stream-bad-counts', testHlsDir)).toBeNull();
        });

        test.each([
            ['trackNames', 'not-an-array'],
            ['videoTrackNames', 42],
            ['audioTrackNames', { unexpected: true }]
        ])('returns null when %s is not an array', (field, value) => {
            const streamDir = path.join(testHlsDir, `stream-bad-${field}`);
            fs.mkdirSync(streamDir, { recursive: true });
            fs.writeFileSync(
                path.join(streamDir, 'meta.json'),
                JSON.stringify({ tracksV: 1, tracksA: 1, [field]: value })
            );

            expect(readStreamMeta(`stream-bad-${field}`, testHlsDir)).toBeNull();
        });

        test('returns null and logs when metadata is not valid JSON', () => {
            const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
            const streamDir = path.join(testHlsDir, 'stream-corrupt');
            fs.mkdirSync(streamDir, { recursive: true });
            fs.writeFileSync(path.join(streamDir, 'meta.json'), '{not json');

            expect(readStreamMeta('stream-corrupt', testHlsDir)).toBeNull();
            expect(errorSpy).toHaveBeenCalledWith(
                'Error reading stream meta for stream-corrupt:',
                expect.any(String)
            );
            errorSpy.mockRestore();
        });
    });

    describe('sortTrackIds', () => {
        test('sorts track ids numerically', () => {
            expect(sortTrackIds(['2', '10', '1'])).toEqual(['1', '2', '10']);
        });
    });

    describe('findFirstSegment', () => {
        test('returns first segment from playlist', () => {
            const trackDir = path.join(testHlsDir, 'stream-1', '0');
            fs.mkdirSync(trackDir, { recursive: true });
            fs.writeFileSync(path.join(trackDir, 'playlist.m3u8'), '#EXTM3U\nseg00001.ts\n');
            fs.writeFileSync(path.join(trackDir, 'seg00001.ts'), '');

            expect(findFirstSegment(trackDir)).toBe(path.join(trackDir, 'seg00001.ts'));
        });

        test('returns null when no segments exist', () => {
            const trackDir = path.join(testHlsDir, 'stream-1', '1');
            fs.mkdirSync(trackDir, { recursive: true });

            expect(findFirstSegment(trackDir)).toBeNull();
        });

        test('returns null when the track directory does not exist', () => {
            expect(findFirstSegment(path.join(testHlsDir, 'no-such-stream', '0'))).toBeNull();
        });
    });

    describe('resolveTrackIsVideo', () => {
        test('uses metadata when available', async () => {
            writeStreamMeta('stream-2', 2, 3, null, testHlsDir);
            const trackPath = path.join(testHlsDir, 'stream-2', '2');

            await expect(resolveTrackIsVideo('stream-2', '2', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(false);

            await expect(resolveTrackIsVideo('stream-2', '1', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(true);
        });

        test('uses live ffmpeg process data when metadata is missing', async () => {
            const ffmpegProcesses = new Map([
                ['stream-3', { tracksV: 1, tracksA: 2 }]
            ]);
            const trackPath = path.join(testHlsDir, 'stream-3', '1');

            await expect(resolveTrackIsVideo('stream-3', '1', trackPath, {
                hlsDir: testHlsDir,
                ffmpegProcesses
            })).resolves.toBe(false);
        });

        test('falls back to probing when neither metadata nor live data resolves the type', async () => {
            const trackPath = path.join(testHlsDir, 'stream-no-meta', '0');

            await expect(resolveTrackIsVideo('stream-no-meta', '0', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(false);
        });

        test('falls back to probing for a non-numeric track id', async () => {
            const trackPath = path.join(testHlsDir, 'stream-no-meta', '0');

            await expect(resolveTrackIsVideo('stream-no-meta', 'abc', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(false);
        });
    });

    describe('resolveTrackIsAudio', () => {
        test('uses metadata when available', async () => {
            writeStreamMeta('stream-2a', 2, 3, null, testHlsDir);
            const trackPath = path.join(testHlsDir, 'stream-2a', '2');

            await expect(resolveTrackIsAudio('stream-2a', '2', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(true);

            await expect(resolveTrackIsAudio('stream-2a', '3', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(false);
        });

        test('uses live ffmpeg process data when metadata is missing', async () => {
            const ffmpegProcesses = new Map([
                ['stream-2b', { tracksV: 2, tracksA: 1 }]
            ]);
            const trackPath = path.join(testHlsDir, 'stream-2b', '1');

            await expect(resolveTrackIsAudio('stream-2b', '0', trackPath, {
                hlsDir: testHlsDir,
                ffmpegProcesses
            })).resolves.toBe(true);

            await expect(resolveTrackIsAudio('stream-2b', '1', trackPath, {
                hlsDir: testHlsDir,
                ffmpegProcesses
            })).resolves.toBe(false);
        });

        test('falls back to probing when neither metadata nor live data resolves the type', async () => {
            const trackPath = path.join(testHlsDir, 'stream-no-meta-audio', '0');

            await expect(resolveTrackIsAudio('stream-no-meta-audio', '0', trackPath, {
                hlsDir: testHlsDir
            })).resolves.toBe(false);
        });
    });

    describe('resolveTrackName', () => {
        test('returns separated video and audio names', () => {
            writeStreamMeta('stream-6', 2, 2, {
                videoTrackNames: ['Camera', 'Side Cam'],
                audioTrackNames: ['Mic', 'Commentary']
            }, testHlsDir);

            expect(resolveTrackName('stream-6', 'v:1', { hlsDir: testHlsDir })).toBe('Side Cam');
            expect(resolveTrackName('stream-6', 'a:0', { hlsDir: testHlsDir })).toBe('Mic');
        });

        test('falls back to trackId when name is missing', () => {
            writeStreamMeta('stream-7', 1, 1, null, testHlsDir);

            expect(resolveTrackName('stream-7', 'v:0', { hlsDir: testHlsDir })).toBe('v:0');
        });

        test('resolves legacy numeric track ids from flat track names', () => {
            writeStreamMeta('stream-8', 1, 1, ['Main', 'Mic'], testHlsDir);

            expect(resolveTrackName('stream-8', '1', { hlsDir: testHlsDir })).toBe('Mic');
            expect(resolveTrackName('stream-8', '0', { hlsDir: testHlsDir })).toBe('Main');
        });

        test('returns the raw track id for unrecognized formats', () => {
            writeStreamMeta('stream-9', 1, 1, null, testHlsDir);

            expect(resolveTrackName('stream-9', 'mystery', { hlsDir: testHlsDir })).toBe('mystery');
            expect(resolveTrackName('stream-9', '5', { hlsDir: testHlsDir })).toBe('5');
        });
    });

    describe('probeTrackHasVideo', () => {
        test('returns false when track has no segments', async () => {
            const trackDir = path.join(testHlsDir, 'stream-4', '0');
            fs.mkdirSync(trackDir, { recursive: true });

            await expect(probeTrackHasVideo(trackDir)).resolves.toBe(false);
        });

        test('returns false and logs when ffprobe cannot be executed', async () => {
            const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });
            process.env.FFMPEG_PATH = '/definitely/missing/ffmpeg';

            try {
                const trackDir = path.join(testHlsDir, 'stream-4b', '0');
                fs.mkdirSync(trackDir, { recursive: true });
                fs.writeFileSync(path.join(trackDir, 'seg00001.ts'), '');

                await expect(probeTrackHasVideo(trackDir)).resolves.toBe(false);
                expect(errorSpy).toHaveBeenCalledWith(
                    expect.stringContaining('Error probing v track at'),
                    expect.any(String)
                );
            } finally {
                delete process.env.FFMPEG_PATH;
                errorSpy.mockRestore();
            }
        });

        test('probeTrackHasAudio returns false when track has no segments', async () => {
            const trackDir = path.join(testHlsDir, 'stream-4c', '0');
            fs.mkdirSync(trackDir, { recursive: true });

            await expect(probeTrackHasAudio(trackDir)).resolves.toBe(false);
        });

        test('returns true when ffprobe reports a video stream', async () => {
            jest.resetModules();
            const promisifyCustom = Symbol.for('nodejs.util.promisify.custom');
            const mockExecFile = jest.fn();
            mockExecFile[promisifyCustom] = () => Promise.resolve({ stdout: 'video\n', stderr: '' });

            jest.unstable_mockModule('child_process', () => ({
                execFile: mockExecFile
            }));

            ({ probeTrackHasVideo } = await import('../streamTrackUtils.js'));

            const trackDir = path.join(testHlsDir, 'stream-5', '0');
            fs.mkdirSync(trackDir, { recursive: true });
            fs.writeFileSync(path.join(trackDir, 'seg00001.ts'), '');

            await expect(probeTrackHasVideo(trackDir)).resolves.toBe(true);
        });
    });
});
