# FOV Backend - Development Guide

How to run the website on your machine without Docker, add a route and write a test.

> To only try FOV, Docker is faster: see the [Quick start](https://github.com/Flexible-Output-View/web-fov#-quick-start) of `web-fov`.

---

## Contents

1. [Run the Website Without Docker](#run-the-website-without-docker)
2. [Send a Test Stream](#send-a-test-stream)
3. [Adding a Route](#adding-a-route)
4. [Database](#database)
5. [Adding a Setting](#adding-a-setting)
6. [Writing Tests](#writing-tests)
7. [Code Style](#code-style)
8. [Debugging](#debugging)
9. [Commits and Pull Requests](#commits-and-pull-requests)

---

## Run the Website Without Docker

**Needed:** Node.js 22 (see `.nvmrc`), PostgreSQL 18, and FFmpeg with SRT support (`ffmpeg -protocols | grep -w srt` must print `srt`).

### 1. Prepare the database

`fovwebdb.sql`, at the root of `web-fov`, creates the tables and the categories. The backend does not start without them.

With your own PostgreSQL, as a PostgreSQL administrator:

```bash
psql -d postgres -c "CREATE ROLE root LOGIN PASSWORD 'examplepassword'" -c "CREATE DATABASE fovwebdb OWNER root"
psql -h localhost -U root -d fovwebdb -f fovwebdb.sql
```

Or with only the database in Docker, from the root of `web-fov`:

```bash
docker run -d --name fov-dev-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=root -e POSTGRES_PASSWORD=examplepassword -e POSTGRES_DB=fovwebdb \
  -v "$PWD/fovwebdb.sql:/docker-entrypoint-initdb.d/init.sql:ro" \
  postgres:18-bookworm
```

> `fovwebdb.sql` starts by deleting the existing tables. Do not run it on a database you want to keep.

### 2. Start the backend

```bash
cd backend
npm ci
cp .env.example .env     # the default values match the database of step 1
node test-db.js          # must print "✅ Connected!"
npm run dev              # http://localhost:4000
```

`npm run dev` restarts the backend when a file in `src/` changes. Live streams stop at each restart.

### 3. Start the frontend

In a second terminal:

```bash
cd fov-angular
npm ci
cp src/environments/environment.example.ts src/environments/environment.ts
```

In `src/environments/environment.ts`, replace `API_URL_HERE` with the address of the backend:

```typescript
export const environment = {
  apiUrl: 'http://localhost:4000/api'
};
```

Then:

```bash
npm start                # http://localhost:4200
```

Git ignores `environment.ts`. Without this file, the build stops with `Could not resolve ".../environments/environment"`.

---

## Send a Test Stream

The usual way is [FOV Software](https://github.com/Flexible-Output-View/obs-studio-fov). To test without it, create an account on the website, copy the key from the stream settings page, then:

```bash
KEY="fov_..."   # your stream key

# 1. Announce the stream. The answer contains the SRT address ("srtUrl").
curl -X POST http://localhost:4000/api/ffmpeg/register \
  -H "Content-Type: application/json" \
  -d "{\"streamId\":\"$KEY\",\"tracks\":2,\"audioTracks\":2}"

# 2. Send two video tracks and two audio tracks to this address.
ffmpeg -re -f lavfi -i testsrc=size=640x360:rate=30 -f lavfi -i testsrc2=size=640x360:rate=30 \
  -f lavfi -i sine=440 -f lavfi -i sine=880 \
  -map 0 -map 1 -map 2 -map 3 -c:v libx264 -preset ultrafast -g 60 -pix_fmt yuv420p -c:a aac \
  -f mpegts "<srtUrl>"
```

The stream appears on the home page after a few seconds.

---

## Adding a Route

Example with `GET /api/comments/:streamId`.

**1. Write the route** in `src/routes/comments.js`:

```javascript
import express from 'express';
import db from '../db.js';
import { sanitizeId } from '../utils/validation.js';

const router = express.Router();

router.get('/:streamId', async (req, res, next) => {
    try {
        const streamId = sanitizeId(req.params.streamId);
        if (!streamId) {
            return res.status(400).json({ error: 'Invalid stream id' });
        }
        const rows = await db.query('SELECT id, text FROM comments WHERE stream_id = ?', [streamId]);
        res.json(rows);
    } catch (err) {
        next(err);
    }
});

export default router;
```

**2. Register it** in `src/routes/index.js`:

```javascript
import comments from './comments.js';

router.use('/comments', comments);
```

**3. Describe it** in `src/swagger.js`, so that it appears in `/api-docs`.

**4. Test it** in `src/__tests__/comments.test.js`: see [Writing Tests](#writing-tests).

Rules for every route:

- Check each value received: [Input Validation and Error Handling](https://flexible-output-view.github.io/documentation-fov/input_validation.html).
- Give errors to `next(err)`. The central handler chooses the status, hides the details and writes the log line.
- Add `requireAuth` (`src/middleware/auth.js`) when the route needs a logged-in user. The user id is then in `req.userId`.

---

## Database

```javascript
const rows = await db.query('SELECT id, username FROM users WHERE id = ?', [id]);
```

- Always write `?` and pass the values in the array. `db.js` turns them into PostgreSQL parameters. Never build a query by joining strings.
- `db.query()` takes a connection from the pool and gives it back. The pool holds 5 connections (`max` in `src/db.js`).
- To change the schema, edit `fovwebdb.sql` for new databases **and** `src/schema.js` for the existing ones. `schema.js` runs at every start, so its queries must be safe to repeat (`IF NOT EXISTS`).

---

## Adding a Setting

1. Read it with a default value: `process.env.MY_SETTING || 'default'`.
2. Add it to `backend/.env.example`, with a comment.
3. For Docker, add it to the root `.env.example` and to the `environment` of the `backend` service in `docker-compose.yml`.
4. Add it to the table of the [backend README](README.md#configuration).

---

## Writing Tests

Tests are in `src/__tests__/`, one file per module. The backend uses ES modules: replace a module with `jest.unstable_mockModule`, **before** importing the code to test.

```javascript
import { jest } from '@jest/globals';
import request from 'supertest';
import express from 'express';

const mockQuery = jest.fn();
jest.unstable_mockModule('../db.js', () => ({ default: { query: mockQuery } }));

const { default: categories } = await import('../routes/categories.js');

const app = express();
app.use('/categories', categories);

describe('GET /categories/:id', () => {
    test('answers 404 when the category does not exist', async () => {
        mockQuery.mockResolvedValue([]);

        const res = await request(app).get('/categories/999');

        expect(res.status).toBe(404);
    });
});
```

```bash
npm test                        # All unit tests
npm test -- users.test.js       # One file
npm run test:watch              # Runs the tests again when a file changes
npm run test:coverage           # Report in coverage/lcov-report/index.html
npm run test:integration        # Real PostgreSQL, started with Docker
```

Where tests live, how they are named and the coverage targets are in the [Testing Policy](https://flexible-output-view.github.io/documentation-fov/testing_policy.html). CI fails below 80% of lines, branches, functions or statements.

---

## Code Style

ESLint checks the style (`npm run lint`) and fixes most problems (`npm run lint:fix`): 4 spaces, single quotes, semicolons, `const` instead of `var`, `===`, braces on every block.

| Name | Style | Example |
| :--- | :--- | :--- |
| Variable, function | camelCase | `streamCount`, `getOrCreateSettings()` |
| Constant | UPPER_SNAKE_CASE | `MAX_TRACKS` |
| File | camelCase | `streamSettings.js` |
| Database column | snake_case | `created_at` |

---

## Debugging

- `LOG_LEVEL=debug npm run dev` also prints the FFmpeg output. How to read the log lines: [Logs](https://flexible-output-view.github.io/documentation-fov/resilience/logging.html).
- Write your own lines with `createLogger('component')` from `src/logger.js`, not with `console.log`.
- For a step-by-step debugger: `node --inspect-brk src/index.js`, then open `chrome://inspect` in Chrome.
- `GET /api/ffmpeg/status` lists the streams being received.

---

## Commits and Pull Requests

Start each commit message with one of the accepted prefixes, for example `ADD: search by username`. CI refuses the others. The prefixes, the branches and the pull request steps are in the [Contribution Guidelines](https://flexible-output-view.github.io/documentation-fov/contributing.html).

Before you push: `npm run lint && npm run test:coverage`.

---

**Last updated:** December 13, 2026
