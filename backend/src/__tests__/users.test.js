import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

// Mock the database module
jest.unstable_mockModule('../db.js', () => ({
    default: {
        query: jest.fn()
    }
}));

// Mock the auth utilities so we can control token verification and password checks
jest.unstable_mockModule('../utils/auth.js', () => ({
    verifyToken: jest.fn(),
    comparePassword: jest.fn(),
    hashPassword: jest.fn(),
    MAX_PASSWORD_LENGTH: 72
}));

const { default: usersRouter } = await import('../routes/users.js');
const { default: db } = await import('../db.js');
const authUtils = await import('../utils/auth.js');

const AUTH_HEADER = { Authorization: 'Bearer test-token' };

function createApp() {
    const app = express();
    app.use(express.json());
    app.use('/', usersRouter);
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, _next) => res.status(500).json({ error: err.message }));
    return app;
}

function profileRow(overrides = {}) {
    return {
        id: 1,
        username: 'alice',
        email: 'alice@example.com',
        bio: 'Hello',
        avatar_url: null,
        banner_url: null,
        created_at: '2026-01-01T00:00:00Z',
        followers_count: 2,
        following_count: 3,
        ...overrides
    };
}

describe('Users Routes', () => {
    let app;

    beforeEach(() => {
        app = createApp();
        jest.clearAllMocks();
        process.env.JWT_SECRET = 'test-secret';
        authUtils.verifyToken.mockReturnValue({ userId: 1 });
    });

    describe('GET /me', () => {
        test('returns the authenticated user full profile', async () => {
            db.query
                .mockResolvedValueOnce([profileRow()])
                .mockResolvedValueOnce([]);

            const response = await request(app).get('/me').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body).toEqual({
                id: 1,
                username: 'alice',
                bio: 'Hello',
                avatarUrl: '',
                bannerUrl: '',
                followersCount: 2,
                followingCount: 3,
                isFollowing: false,
                email: 'alice@example.com'
            });
            expect(db.query).toHaveBeenCalledWith(expect.stringContaining('WHERE u.id = ?'), [1]);
        });

        test('includes the public stream block on the profile', async () => {
            db.query
                .mockResolvedValueOnce([profileRow()])
                .mockResolvedValueOnce([{
                    title: 'Ranked grind',
                    description: 'Climbing the ladder',
                    visibility: 'public',
                    thumbnail_url: 'thumb.png',
                    category: 'Just Chatting',
                    username: 'alice'
                }]);

            const response = await request(app).get('/me').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body.stream).toEqual({
                streamId: 'alice',
                title: 'Ranked grind',
                description: 'Climbing the ladder',
                visibility: 'public',
                thumbnailUrl: 'thumb.png',
                category: 'Just Chatting',
                isLive: false
            });
        });

        test('shows the owner their own unlisted and private streams', async () => {
            for (const visibility of ['unlisted', 'private']) {
                db.query
                    .mockReset()
                    .mockResolvedValueOnce([profileRow()])
                    .mockResolvedValueOnce([{
                        title: 'Hidden',
                        description: '',
                        visibility,
                        thumbnail_url: '',
                        category: null,
                        username: 'alice'
                    }]);

                const response = await request(app).get('/me').set(AUTH_HEADER);

                expect(response.status).toBe(200);
                expect(response.body.stream).toMatchObject({
                    streamId: 'alice',
                    title: 'Hidden',
                    visibility,
                    isLive: false
                });
            }
        });

        test('returns 401 without a token', async () => {
            const response = await request(app).get('/me');

            expect(response.status).toBe(401);
            expect(response.body).toHaveProperty('error', 'Authentication required');
            expect(db.query).not.toHaveBeenCalled();
        });

        test('returns 401 when the user no longer exists', async () => {
            db.query.mockResolvedValue([]);

            const response = await request(app).get('/me').set(AUTH_HEADER);

            expect(response.status).toBe(401);
        });
    });

    describe('PUT /me', () => {
        test('updates the profile fields and returns the updated profile', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 1 }])
                .mockResolvedValueOnce([profileRow({ bio: 'New bio', avatar_url: PNG_DATA_URL, banner_url: JPEG_DATA_URL })]);

            const response = await request(app)
                .put('/me')
                .set(AUTH_HEADER)
                .send({ bio: 'New bio', avatarUrl: PNG_DATA_URL, bannerUrl: JPEG_DATA_URL });

            expect(response.status).toBe(200);
            expect(response.body.bio).toBe('New bio');
            expect(response.body.avatarUrl).toBe(PNG_DATA_URL);
            expect(response.body.bannerUrl).toBe(JPEG_DATA_URL);
            expect(db.query).toHaveBeenCalledWith(
                'UPDATE users SET bio = ?, avatar_url = ?, banner_url = ?, updated_at = NOW() WHERE id = ? RETURNING id',
                ['New bio', PNG_DATA_URL, JPEG_DATA_URL, 1]
            );
        });

        test('rejects external URLs, SVG and fake images without touching the database', async () => {
            const response = await request(app)
                .put('/me')
                .set(AUTH_HEADER)
                .send({
                    bio: 42,
                    avatarUrl: 'https://evil.example/track.png',
                    bannerUrl: `data:image/png;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`
                });

            expect(response.status).toBe(400);
            expect(response.body.errors).toEqual({
                bio: 'Bio must be a string',
                avatarUrl: 'Avatar must be a base64 image data URL',
                bannerUrl: 'Banner content does not match its declared image type'
            });
            expect(db.query).not.toHaveBeenCalled();
        });

        test('cleans control characters from the bio before storing it', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 1 }])
                .mockResolvedValueOnce([profileRow()]);

            await request(app).put('/me').set(AUTH_HEADER).send({ bio: '  line\u0000one\r\nline\u202Etwo  ' });

            expect(db.query).toHaveBeenCalledWith(
                'UPDATE users SET bio = ?, avatar_url = ?, banner_url = ?, updated_at = NOW() WHERE id = ? RETURNING id',
                ['lineone\nlinetwo', null, null, 1]
            );
        });

        test('stores null when image fields are empty', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 1 }])
                .mockResolvedValueOnce([profileRow()]);

            await request(app).put('/me').set(AUTH_HEADER).send({ bio: '', avatarUrl: '', bannerUrl: '' });

            expect(db.query).toHaveBeenCalledWith(
                'UPDATE users SET bio = ?, avatar_url = ?, banner_url = ?, updated_at = NOW() WHERE id = ? RETURNING id',
                ['', null, null, 1]
            );
        });

        test('rejects a bio longer than 300 characters', async () => {
            const response = await request(app)
                .put('/me')
                .set(AUTH_HEADER)
                .send({ bio: 'x'.repeat(301) });

            expect(response.status).toBe(400);
            expect(response.body.errors).toHaveProperty('bio');
            expect(db.query).not.toHaveBeenCalled();
        });

        test('returns 401 without a token', async () => {
            const response = await request(app).put('/me').send({ bio: 'hi' });

            expect(response.status).toBe(401);
            expect(db.query).not.toHaveBeenCalled();
        });
    });

    describe('PUT /me/password', () => {
        test('changes the password when the current one is correct', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 1, password_hash: 'old-hash' }])
                .mockResolvedValueOnce([]);
            authUtils.comparePassword.mockResolvedValue(true);
            authUtils.hashPassword.mockResolvedValue('new-hash');

            const response = await request(app)
                .put('/me/password')
                .set(AUTH_HEADER)
                .send({ currentPassword: 'old-secret', newPassword: 'new-secret' });

            expect(response.status).toBe(200);
            expect(response.body).toEqual({ ok: true });
            expect(authUtils.comparePassword).toHaveBeenCalledWith('old-secret', 'old-hash');
            expect(db.query).toHaveBeenCalledWith(
                'UPDATE users SET password_hash = ?, updated_at = NOW() WHERE id = ?',
                ['new-hash', 1]
            );
        });

        test('rejects a new password longer than 72 characters', async () => {
            const response = await request(app)
                .put('/me/password')
                .set(AUTH_HEADER)
                .send({ currentPassword: 'old-secret', newPassword: 'p'.repeat(73) });

            expect(response.status).toBe(400);
            expect(response.body.errors.newPassword).toBe('New password must be between 8 and 72 characters');
            expect(db.query).not.toHaveBeenCalled();
        });

        test('returns 401 when the current password is wrong', async () => {
            db.query.mockResolvedValueOnce([{ id: 1, password_hash: 'old-hash' }]);
            authUtils.comparePassword.mockResolvedValue(false);

            const response = await request(app)
                .put('/me/password')
                .set(AUTH_HEADER)
                .send({ currentPassword: 'wrong', newPassword: 'new-secret' });

            expect(response.status).toBe(401);
            expect(response.body.error).toBe('Current password is incorrect');
        });

        test('returns 400 when the new password is too short', async () => {
            const response = await request(app)
                .put('/me/password')
                .set(AUTH_HEADER)
                .send({ currentPassword: 'old-secret', newPassword: 'short' });

            expect(response.status).toBe(400);
            expect(response.body.errors).toHaveProperty('newPassword');
            expect(db.query).not.toHaveBeenCalled();
        });

        test('returns 400 when the new password equals the current one', async () => {
            const response = await request(app)
                .put('/me/password')
                .set(AUTH_HEADER)
                .send({ currentPassword: 'same-secret', newPassword: 'same-secret' });

            expect(response.status).toBe(400);
            expect(response.body.errors).toHaveProperty('newPassword');
        });
    });

    describe('DELETE /me', () => {
        test('deletes the authenticated account when the password is correct', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 1, password_hash: 'stored-hash' }])
                .mockResolvedValueOnce([{ id: 1 }]);
            authUtils.comparePassword.mockResolvedValue(true);

            const response = await request(app)
                .delete('/me')
                .set(AUTH_HEADER)
                .send({ password: 'correct-secret' });

            expect(response.status).toBe(200);
            expect(response.body).toEqual({ ok: true });
            expect(authUtils.comparePassword).toHaveBeenCalledWith('correct-secret', 'stored-hash');
            expect(db.query).toHaveBeenNthCalledWith(
                1,
                'SELECT id, password_hash FROM users WHERE id = ?',
                [1]
            );
            expect(db.query).toHaveBeenNthCalledWith(
                2,
                'DELETE FROM users WHERE id = ? RETURNING id',
                [1]
            );
        });

        test('returns 400 when the password is missing', async () => {
            const response = await request(app).delete('/me').set(AUTH_HEADER).send({});

            expect(response.status).toBe(400);
            expect(response.body.errors).toHaveProperty('password');
            expect(db.query).not.toHaveBeenCalled();
        });

        test('returns 400 and keeps the account when the password is incorrect', async () => {
            db.query.mockResolvedValueOnce([{ id: 1, password_hash: 'stored-hash' }]);
            authUtils.comparePassword.mockResolvedValue(false);

            const response = await request(app)
                .delete('/me')
                .set(AUTH_HEADER)
                .send({ password: 'wrong-secret' });

            expect(response.status).toBe(400);
            expect(response.body.errors).toHaveProperty('password', 'Password is incorrect');
            expect(db.query).toHaveBeenCalledTimes(1);
            expect(db.query).not.toHaveBeenCalledWith(
                'DELETE FROM users WHERE id = ? RETURNING id',
                [1]
            );
        });

        test('returns 401 when the user no longer exists', async () => {
            db.query.mockResolvedValueOnce([]);

            const response = await request(app)
                .delete('/me')
                .set(AUTH_HEADER)
                .send({ password: 'correct-secret' });

            expect(response.status).toBe(401);
            expect(db.query).toHaveBeenCalledTimes(1);
        });

        test('returns 401 without a token', async () => {
            const response = await request(app).delete('/me').send({ password: 'correct-secret' });

            expect(response.status).toBe(401);
            expect(db.query).not.toHaveBeenCalled();
        });

        test('handles database errors', async () => {
            db.query.mockRejectedValue(new Error('Database connection failed'));

            const response = await request(app)
                .delete('/me')
                .set(AUTH_HEADER)
                .send({ password: 'correct-secret' });

            expect(response.status).toBe(500);
        });
    });

    describe('GET /me/following', () => {
        test('returns the users followed by the authenticated user', async () => {
            db.query.mockResolvedValueOnce([
                profileRow({ id: 2, username: 'bob', email: 'bob@example.com' }),
                profileRow({ id: 3, username: 'carol', email: 'carol@example.com', followers_count: 0 })
            ]);

            const response = await request(app).get('/me/following').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body).toEqual([
                {
                    id: 2,
                    username: 'bob',
                    bio: 'Hello',
                    avatarUrl: '',
                    bannerUrl: '',
                    followersCount: 2,
                    followingCount: 3,
                    isFollowing: true
                },
                {
                    id: 3,
                    username: 'carol',
                    bio: 'Hello',
                    avatarUrl: '',
                    bannerUrl: '',
                    followersCount: 0,
                    followingCount: 3,
                    isFollowing: true
                }
            ]);
            expect(response.body[0]).not.toHaveProperty('email');
            expect(db.query).toHaveBeenCalledWith(
                expect.stringContaining('WHERE f.follower_id = ?'),
                [1]
            );
        });

        test('returns an empty list when nothing is followed', async () => {
            db.query.mockResolvedValueOnce([]);

            const response = await request(app).get('/me/following').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body).toEqual([]);
        });

        test('returns 401 without a token', async () => {
            const response = await request(app).get('/me/following');

            expect(response.status).toBe(401);
            expect(db.query).not.toHaveBeenCalled();
        });
    });

    describe('POST /:username/follow', () => {
        test('returns 404 for a malformed username without querying the database', async () => {
            const response = await request(app).post(`/${encodeURIComponent("bob' OR 1=1")}/follow`).set(AUTH_HEADER);

            expect(response.status).toBe(404);
            expect(db.query).not.toHaveBeenCalled();
        });

        test('follows another user and returns the new follower count', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 2 }])
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([{ followers_count: 4 }]);

            const response = await request(app).post('/bob/follow').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body).toEqual({ following: true, followersCount: 4 });
            expect(db.query).toHaveBeenCalledWith(
                'INSERT INTO follows (follower_id, following_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
                [1, 2]
            );
            expect(db.query).toHaveBeenCalledWith(
                'SELECT COUNT(*)::int AS followers_count FROM follows WHERE following_id = ?',
                [2]
            );
        });

        test('returns 404 for an unknown user', async () => {
            db.query.mockResolvedValueOnce([]);

            const response = await request(app).post('/ghost/follow').set(AUTH_HEADER);

            expect(response.status).toBe(404);
        });

        test('returns 400 when following yourself', async () => {
            db.query.mockResolvedValueOnce([{ id: 1 }]);

            const response = await request(app).post('/alice/follow').set(AUTH_HEADER);

            expect(response.status).toBe(400);
            expect(response.body.error).toBe('You cannot follow yourself');
        });

        test('returns 401 without a token', async () => {
            const response = await request(app).post('/bob/follow');

            expect(response.status).toBe(401);
            expect(db.query).not.toHaveBeenCalled();
        });
    });

    describe('DELETE /:username/follow', () => {
        test('unfollows a user and returns the new follower count', async () => {
            db.query
                .mockResolvedValueOnce([{ id: 2 }])
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([{ followers_count: 1 }]);

            const response = await request(app).delete('/bob/follow').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body).toEqual({ following: false, followersCount: 1 });
            expect(db.query).toHaveBeenCalledWith(
                'DELETE FROM follows WHERE follower_id = ? AND following_id = ?',
                [1, 2]
            );
        });

        test('returns 404 for an unknown user', async () => {
            db.query.mockResolvedValueOnce([]);

            const response = await request(app).delete('/ghost/follow').set(AUTH_HEADER);

            expect(response.status).toBe(404);
        });
    });

    describe('GET /?q= (search)', () => {
        test('returns matching users with their avatar', async () => {
            db.query.mockResolvedValueOnce([
                { username: 'alice', avatar_url: 'https://example.com/a.png' },
                { username: 'malice', avatar_url: null }
            ]);

            const res = await request(app).get('/').query({ q: '  ali ' });

            expect(res.status).toBe(200);
            expect(res.body).toEqual([
                { username: 'alice', avatarUrl: 'https://example.com/a.png' },
                { username: 'malice', avatarUrl: '' }
            ]);
            const [sql, params] = db.query.mock.calls[0];
            expect(sql).toContain('ILIKE');
            expect(sql).not.toContain('email');
            expect(params).toEqual(['%ali%', 'ali%', 5]);
        });

        test('escapes LIKE wildcards in the query', async () => {
            db.query.mockResolvedValueOnce([]);

            await request(app).get('/').query({ q: '50%_a\\b' });

            const [, params] = db.query.mock.calls[0];
            expect(params[0]).toBe('%50\\%\\_a\\\\b%');
        });

        test.each([
            ['missing', {}],
            ['blank', { q: '   ' }],
            ['too long', { q: 'a'.repeat(51) }],
            ['containing a null character', { q: 'ali\u0000ce' }]
        ])('returns an empty list without querying when the query is %s', async (_label, query) => {
            const res = await request(app).get('/').query(query);

            expect(res.status).toBe(200);
            expect(res.body).toEqual([]);
            expect(db.query).not.toHaveBeenCalled();
        });

        test('forwards database errors', async () => {
            db.query.mockRejectedValueOnce(new Error('db down'));

            const res = await request(app).get('/').query({ q: 'ali' });

            expect(res.status).toBe(500);
        });
    });

    describe('GET /:username', () => {
        test('returns 404 for a malformed username without querying the database', async () => {
            const response = await request(app).get(`/${encodeURIComponent('<script>')}`);

            expect(response.status).toBe(404);
            expect(db.query).not.toHaveBeenCalled();
        });

        test('returns a public profile without the email', async () => {
            db.query
                .mockResolvedValueOnce([profileRow({ id: 2, username: 'bob' })])
                .mockResolvedValueOnce([]);

            const response = await request(app).get('/bob');

            expect(response.status).toBe(200);
            expect(response.body.username).toBe('bob');
            expect(response.body).not.toHaveProperty('email');
            expect(response.body.isFollowing).toBe(false);
            expect(response.body.followersCount).toBe(2);
            // Profile query plus the public stream lookup; no follow lookup without auth.
            expect(db.query).toHaveBeenCalledTimes(2);
        });

        test('shows a public stream on the profile with the username as id', async () => {
            db.query
                .mockResolvedValueOnce([profileRow({ id: 2, username: 'bob' })])
                .mockResolvedValueOnce([{
                    title: 'Chill stream',
                    description: '',
                    visibility: 'public',
                    thumbnail_url: '',
                    category: null,
                    username: 'bob'
                }]);

            const response = await request(app).get('/bob');

            expect(response.status).toBe(200);
            expect(response.body.stream).toMatchObject({
                streamId: 'bob',
                title: 'Chill stream',
                visibility: 'public',
                isLive: false
            });
        });

        test('shows the owner their own unlisted and private streams on the public profile route', async () => {
            for (const visibility of ['unlisted', 'private']) {
                db.query
                    .mockReset()
                    .mockResolvedValueOnce([profileRow({ id: 1, username: 'alice' })])
                    .mockResolvedValueOnce([{
                        title: 'My hidden stream',
                        description: '',
                        visibility,
                        thumbnail_url: '',
                        category: null,
                        username: 'alice'
                    }]);

                const response = await request(app).get('/alice').set(AUTH_HEADER);

                expect(response.status).toBe(200);
                expect(response.body.stream).toMatchObject({
                    streamId: 'alice',
                    title: 'My hidden stream',
                    visibility,
                    isLive: false
                });
            }
        });

        test('hides unlisted and private streams from other visitors', async () => {
            authUtils.verifyToken.mockReturnValue({ userId: 3 });

            for (const visibility of ['unlisted', 'private']) {
                db.query
                    .mockReset()
                    .mockResolvedValueOnce([profileRow({ id: 2, username: 'bob' })])
                    .mockResolvedValueOnce([])
                    .mockResolvedValueOnce([{
                        title: 'Hidden',
                        description: '',
                        visibility,
                        thumbnail_url: '',
                        category: null,
                        username: 'bob'
                    }]);

                const response = await request(app).get('/bob').set(AUTH_HEADER);

                expect(response.status).toBe(200);
                expect(response.body).not.toHaveProperty('stream');
            }
        });

        test('reports isFollowing for an authenticated follower', async () => {
            db.query
                .mockResolvedValueOnce([profileRow({ id: 2, username: 'bob' })])
                .mockResolvedValueOnce([{ '?column?': 1 }]);

            const response = await request(app).get('/bob').set(AUTH_HEADER);

            expect(response.status).toBe(200);
            expect(response.body.isFollowing).toBe(true);
            expect(db.query).toHaveBeenCalledWith(
                'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1',
                [1, 2]
            );
        });

        test('returns 404 when the user does not exist', async () => {
            db.query.mockResolvedValue([]);

            const response = await request(app).get('/ghost');

            expect(response.status).toBe(404);
            expect(response.body.error).toBe('User not found');
        });

        test('handles database errors', async () => {
            db.query.mockRejectedValue(new Error('Database connection failed'));

            const response = await request(app).get('/bob');

            expect(response.status).toBe(500);
        });
    });
});
