import express from 'express';
import request from 'supertest';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const runIntegration = process.env.RUN_INTEGRATION === '1';

const { default: db } = await import('../db.js');
const { default: apiRoutes } = await import('../routes/index.js');
const { removeInvalidImages } = await import('../schema.js');

const app = express();
app.use(express.json());
app.use('/api', apiRoutes);
app.use((err, req, res, _next) => {
    res.status(500).json({ error: err.message });
});

(runIntegration ? describe : describe.skip)('Postgres integration', () => {
    beforeEach(async () => {
        await db.query('TRUNCATE users, streams RESTART IDENTITY CASCADE');
    });

    afterAll(async () => {
        await db.pool.end();
    });

    test('serves categories and known streams from PostgreSQL', async () => {
        const categories = await request(app).get('/api/categories');
        expect(categories.status).toBe(200);
        expect(Array.isArray(categories.body)).toBe(true);
        expect(categories.body.length).toBeGreaterThan(0);

        // The schema ships without sample streams, so seed one for the lookup.
        const categoryId = categories.body[0].id;
        await db.query(
            `INSERT INTO streams (streamer, title, category_id, viewers, thumbnail_url, avatar_url)
             VALUES (?, ?, ?, ?, ?, ?)`,
            ['integration_streamer', 'Integration stream', categoryId, 42, 'thumb.png', 'avatar.png']
        );

        const stream = await request(app).get('/api/streams/1');
        expect(stream.status).toBe(200);
        expect(stream.body.id).toBe(1);
        expect(stream.body.title).toBe('Integration stream');
        expect(stream.body.category_id).toBe(categoryId);

        const missingStream = await request(app).get('/api/streams/999999');
        expect(missingStream.status).toBe(404);

        const invalidStream = await request(app).get('/api/streams/not-a-number');
        expect([400, 404]).toContain(invalidStream.status);
    });

    test('registers and logs in a user with the real database', async () => {
        const username = `integration_${Date.now()}`;
        const credentials = {
            username,
            email: `${username}@example.com`,
            password: 'integration-secret'
        };

        const registration = await request(app).post('/api/auth/register').send(credentials);
        expect(registration.status).toBe(201);
        expect(registration.body.token).toEqual(expect.any(String));
        expect(registration.body.user).not.toHaveProperty('password_hash');

        const login = await request(app).post('/api/auth/login').send({
            login: credentials.email,
            password: credentials.password
        });
        expect(login.status).toBe(200);
        expect(login.body.token).toEqual(expect.any(String));

        const badInput = await request(app).post('/api/auth/login').send({ login: credentials.username });
        expect(badInput.status).toBe(400);
    });

    test('searches users by username with escaped wildcards', async () => {
        await db.query(
            `INSERT INTO users (username, email, password_hash, created_at)
             VALUES (?, ?, 'x', NOW()), (?, ?, 'x', NOW()), (?, ?, 'x', NOW())`,
            ['ab_cd', 'ab_cd@example.com', 'abxcd', 'abxcd@example.com', 'zab', 'zab@example.com']
        );

        const prefixFirst = await request(app).get('/api/users').query({ q: 'AB' });
        expect(prefixFirst.status).toBe(200);
        expect(prefixFirst.body.map((user) => user.username)).toEqual(['ab_cd', 'abxcd', 'zab']);
        expect(prefixFirst.body[0]).toEqual({ username: 'ab_cd', avatarUrl: '' });

        const literalUnderscore = await request(app).get('/api/users').query({ q: 'b_c' });
        expect(literalUnderscore.body.map((user) => user.username)).toEqual(['ab_cd']);

        const noMatch = await request(app).get('/api/users').query({ q: '%' });
        expect(noMatch.body).toEqual([]);
    });

    test('supports profile update, password change, and follow/unfollow', async () => {
        const register = async (name) => {
            const res = await request(app).post('/api/auth/register').send({
                username: name,
                email: `${name}@example.com`,
                password: 'integration-secret'
            });
            expect(res.status).toBe(201);
            return res.body.token;
        };

        const suffix = Date.now();
        const aliceName = `alice_${suffix}`;
        const bobName = `bob_${suffix}`;
        const aliceToken = await register(aliceName);
        const bobToken = await register(bobName);
        const auth = (token) => ({ Authorization: `Bearer ${token}` });

        // public profile (no email exposed)
        const publicProfile = await request(app).get(`/api/users/${bobName}`);
        expect(publicProfile.status).toBe(200);
        expect(publicProfile.body).not.toHaveProperty('email');
        expect(publicProfile.body.followersCount).toBe(0);

        // update own profile
        const update = await request(app)
            .put('/api/users/me')
            .set(auth(bobToken))
            .send({ bio: 'Hello world', avatarUrl: PNG_DATA_URL, bannerUrl: '' });
        expect(update.status).toBe(200);
        expect(update.body.bio).toBe('Hello world');
        expect(update.body.email).toBe(`${bobName}@example.com`);

        // alice follows bob
        const follow = await request(app).post(`/api/users/${bobName}/follow`).set(auth(aliceToken));
        expect(follow.status).toBe(200);
        expect(follow.body).toEqual({ following: true, followersCount: 1 });

        const bobAsSeenByAlice = await request(app).get(`/api/users/${bobName}`).set(auth(aliceToken));
        expect(bobAsSeenByAlice.body.followersCount).toBe(1);
        expect(bobAsSeenByAlice.body.isFollowing).toBe(true);

        const following = await request(app).get('/api/users/me/following').set(auth(aliceToken));
        expect(following.status).toBe(200);
        expect(following.body).toHaveLength(1);
        expect(following.body[0]).toMatchObject({
            username: bobName,
            isFollowing: true,
            followersCount: 1
        });
        expect(following.body[0]).not.toHaveProperty('email');

        const unfollow = await request(app).delete(`/api/users/${bobName}/follow`).set(auth(aliceToken));
        expect(unfollow.status).toBe(200);
        expect(unfollow.body).toEqual({ following: false, followersCount: 0 });

        // cannot follow yourself
        const selfFollow = await request(app).post(`/api/users/${bobName}/follow`).set(auth(bobToken));
        expect(selfFollow.status).toBe(400);

        // change password (wrong current one is rejected)
        const wrongPassword = await request(app)
            .put('/api/users/me/password')
            .set(auth(bobToken))
            .send({ currentPassword: 'nope', newPassword: 'brand-new-secret' });
        expect(wrongPassword.status).toBe(401);

        const changePassword = await request(app)
            .put('/api/users/me/password')
            .set(auth(bobToken))
            .send({ currentPassword: 'integration-secret', newPassword: 'brand-new-secret' });
        expect(changePassword.status).toBe(200);

        const login = await request(app)
            .post('/api/auth/login')
            .send({ login: bobName, password: 'brand-new-secret' });
        expect(login.status).toBe(200);
    });

    test('deletes an account, cascades follows, and invalidates access', async () => {
        const register = async (name) => {
            const res = await request(app).post('/api/auth/register').send({
                username: name,
                email: `${name}@example.com`,
                password: 'integration-secret'
            });
            expect(res.status).toBe(201);
            return res.body.token;
        };

        const suffix = Date.now();
        const aliceName = `del_alice_${suffix}`;
        const bobName = `del_bob_${suffix}`;
        const aliceToken = await register(aliceName);
        const bobToken = await register(bobName);
        const auth = (token) => ({ Authorization: `Bearer ${token}` });

        // Alice follows Bob so we can verify the cascade later.
        await request(app).post(`/api/users/${bobName}/follow`).set(auth(aliceToken));

        // A wrong password keeps the account intact.
        const wrongPassword = await request(app)
            .delete('/api/users/me')
            .set(auth(bobToken))
            .send({ password: 'not-the-password' });
        expect(wrongPassword.status).toBe(400);
        expect((await request(app).get(`/api/users/${bobName}`)).status).toBe(200);

        // The correct password deletes the account.
        const deletion = await request(app)
            .delete('/api/users/me')
            .set(auth(bobToken))
            .send({ password: 'integration-secret' });
        expect(deletion.status).toBe(200);
        expect(deletion.body).toEqual({ ok: true });

        // Profile is gone, follows were cascaded, and the old token is rejected.
        expect((await request(app).get(`/api/users/${bobName}`)).status).toBe(404);
        expect((await request(app).get(`/api/users/${aliceName}`)).body.followingCount).toBe(0);
        expect((await request(app).get('/api/users/me').set(auth(bobToken))).status).toBe(401);

        const login = await request(app)
            .post('/api/auth/login')
            .send({ login: bobName, password: 'integration-secret' });
        expect(login.status).toBe(401);
    });

    test('configures stream properties, retrieves the key, and rotates it', async () => {
        const username = `streamer_${Date.now()}`;
        const registration = await request(app).post('/api/auth/register').send({
            username,
            email: `${username}@example.com`,
            password: 'integration-secret'
        });
        expect(registration.status).toBe(201);

        const token = registration.body.token;
        const auth = { Authorization: `Bearer ${token}` };

        const initial = await request(app).get('/api/streams/me').set(auth);
        expect(initial.status).toBe(200);
        expect(initial.body.streamKey).toMatch(/^fov_[A-Za-z0-9_-]{43}$/);
        expect(initial.body.streamId).toBe(username);
        expect(initial.body.title).toBe(username);
        expect(initial.body.visibility).toBe('public');
        expect(initial.body.isLive).toBe(false);

        const update = await request(app)
            .put('/api/streams/me')
            .set(auth)
            .send({
                title: 'Ranked grind',
                description: 'Climbing the ladder',
                visibility: 'unlisted',
                thumbnailUrl: PNG_DATA_URL,
                categoryId: 1
            });
        expect(update.status).toBe(200);
        expect(update.body).toMatchObject({
            title: 'Ranked grind',
            description: 'Climbing the ladder',
            visibility: 'unlisted',
            thumbnailUrl: PNG_DATA_URL,
            categoryId: 1,
            category: 'League of Legends'
        });

        const unknownCategory = await request(app)
            .put('/api/streams/me')
            .set(auth)
            .send({ categoryId: 999999 });
        expect(unknownCategory.status).toBe(400);

        const currentKey = await request(app).get('/api/streams/me/stream-key').set(auth);
        expect(currentKey.status).toBe(200);
        expect(currentKey.body.streamKey).toBe(initial.body.streamKey);

        const rotated = await request(app).post('/api/streams/me/stream-key/rotate').set(auth);
        expect(rotated.status).toBe(200);
        expect(rotated.body.streamKey).toMatch(/^fov_[A-Za-z0-9_-]{43}$/);
        expect(rotated.body.streamKey).not.toBe(initial.body.streamKey);
        expect(rotated.body.streamId).toBe(username);

        const afterRotation = await request(app).get('/api/streams/me/stream-key').set(auth);
        expect(afterRotation.body.streamKey).toBe(rotated.body.streamKey);

        // Unlisted streams stay off the profile but keep their direct link.
        const unlistedProfile = await request(app).get(`/api/users/${username}`);
        expect(unlistedProfile.status).toBe(200);
        expect(unlistedProfile.body).not.toHaveProperty('stream');

        const makePublic = await request(app)
            .put('/api/streams/me')
            .set(auth)
            .send({ visibility: 'public' });
        expect(makePublic.status).toBe(200);

        const publicProfile = await request(app).get(`/api/users/${username}`);
        expect(publicProfile.status).toBe(200);
        expect(publicProfile.body.stream).toMatchObject({
            streamId: username,
            title: 'Ranked grind',
            isLive: false
        });

        const anonymous = await request(app).get('/api/streams/me');
        expect(anonymous.status).toBe(401);
    });

    test('removes stored images that are not base64 raster data URLs', async () => {
        const rows = await db.query(
            `INSERT INTO users (username, email, password_hash, avatar_url, banner_url)
             VALUES (?, ?, 'hash', ?, ?), (?, ?, 'hash', ?, ?)
             RETURNING id`,
            [
                'legacy_bad', 'legacy_bad@example.com', 'https://evil.example/track.png', 'x) , url(https://evil.example/y',
                'legacy_good', 'legacy_good@example.com', PNG_DATA_URL, null
            ]
        );
        await db.query(
            'INSERT INTO stream_settings (user_id, stream_key, thumbnail_url) VALUES (?, ?, ?), (?, ?, ?)',
            [
                rows[0].id, `fov_${'a'.repeat(43)}`, 'data:image/svg+xml;base64,PHN2Zz4=',
                rows[1].id, `fov_${'b'.repeat(43)}`, PNG_DATA_URL
            ]
        );

        await removeInvalidImages();

        const users = await db.query('SELECT username, avatar_url, banner_url FROM users ORDER BY username');
        expect(users).toEqual([
            { username: 'legacy_bad', avatar_url: null, banner_url: null },
            { username: 'legacy_good', avatar_url: PNG_DATA_URL, banner_url: null }
        ]);
        const thumbnails = await db.query('SELECT thumbnail_url FROM stream_settings ORDER BY user_id');
        expect(thumbnails).toEqual([{ thumbnail_url: null }, { thumbnail_url: PNG_DATA_URL }]);
    });
});