# FOV Backend

The backend of [fovapp.live](https://fovapp.live): an Express API and a media server. It manages the accounts, profiles, stream settings and chat, receives the streams over SRT and turns them into HLS for the website.

- REST API under `/api`, interactive reference at `/api-docs`
- Registration and login with JWT, passwords hashed with bcrypt
- PostgreSQL through a connection pool (`pg`)
- SRT ingest and HLS output with FFmpeg, one track per folder
- Live chat and viewer count over Socket.IO
- Input validation, rate limiting and structured logs

---

## Contents

1. [Installation](#installation)
2. [Configuration](#configuration)
3. [Project Structure](#project-structure)
4. [API Endpoints](#api-endpoints)
5. [Testing and Code Quality](#testing-and-code-quality)
6. [Deployment](#deployment)
7. [Other Pages](#other-pages)
8. [Troubleshooting](#troubleshooting)

---

## Installation

To run the whole website, use Docker: see the [Quick start](https://github.com/Flexible-Output-View/web-fov#-quick-start) of `web-fov`.

To run the backend alone, on your machine:

| Needed | Version |
| :--- | :--- |
| Node.js | 22 (see `.nvmrc`) |
| npm | 10 |
| PostgreSQL | 18 |
| FFmpeg | Any recent version **with SRT**: `ffmpeg -protocols \| grep -w srt` must print `srt` |

```bash
cd backend
npm ci
cp .env.example .env     # then set the database settings
node test-db.js          # must print "✅ Connected!"
npm run dev              # http://localhost:4000
```

The database must contain the tables of `fovwebdb.sql` before the first start. The commands are in the [Development Guide](DEVELOPMENT.md#1-prepare-the-database).

---

## Configuration

The backend reads its settings from the environment, or from `backend/.env` (template: `backend/.env.example`).

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `4000` | Port of the API |
| `DB_HOST` | `localhost` | PostgreSQL host |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_USER` | `admin` | PostgreSQL user |
| `DB_PASSWORD` | empty | PostgreSQL password |
| `DB_NAME` | `fovwebdb` | Database name |
| `JWT_SECRET` | none, **required** | Secret used to sign the login tokens |
| `JWT_EXPIRES_IN` | `7d` | Lifetime of the login tokens |
| `MEDIA_ROOT` | `./media` | Folder of the HLS files (`hls/` is created inside) |
| `FFMPEG_PATH` | `ffmpeg` | FFmpeg with SRT support. On macOS: `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` |
| `SRT_PORT` | `9999` | First SRT port. 12 ports are used: `9999` to `10010` |
| `SRT_URL` | `127.0.0.1` | Host name or IP address given to the streamers |
| `SRT_READY_TIMEOUT_MS` | `5000` | Maximum time to wait for FFmpeg to open its SRT port |
| `SRT_READY_POLL_MS` | `50` | Time between two checks of this port |
| `MAX_TRACKS` | `16` | Maximum number of video tracks, and of audio tracks, in a stream |
| `LOG_LEVEL` | `info` | `error`, `warn`, `info` or `debug` |
| `TRUST_PROXY` | private networks | Proxies allowed to give the IP address of the visitor |
| `TWITCH_ID`, `TWITCH_SECRET` | none | Optional, for the Twitch categories of the home page |
| `DEBUG_SRT_PORT` | `SRT_PORT` | Port of the debug route |

There is no setting for the accepted origins: the API answers requests from every website.

---

## Project Structure

```
backend/
├── src/
│   ├── index.js              # Starts the API, the media server and the chat
│   ├── db.js                 # PostgreSQL connection pool
│   ├── schema.js             # Adds missing columns and tables at startup
│   ├── logger.js             # Structured logs
│   ├── mediaServer.mjs       # SRT ingest, FFmpeg processes, HLS files
│   ├── streamTrackUtils.js   # Names and types of the tracks
│   ├── streamKey.js          # Format of the stream keys
│   ├── streamSettings.js     # Stream settings and keys in the database
│   ├── viewerPresence.js     # Viewer count, in memory
│   ├── chatSocket.js         # Live chat (Socket.IO)
│   ├── swagger.js            # Content of /api-docs
│   ├── middleware/           # Login check, security limits, request log, errors
│   ├── routes/               # One file per group of endpoints
│   ├── utils/                # Validation, passwords and tokens, database errors
│   └── __tests__/            # Tests
├── .env.example              # Template of the settings
├── .eslintrc.json            # Code style
├── Dockerfile
├── jest.config.js            # Tests and coverage threshold
├── run-integration-tests.sh  # Starts a test database and runs the integration tests
└── test-db.js                # Checks the database connection
```

The database schema is `fovwebdb.sql`, at the root of `web-fov`.

---

## API Endpoints

🔒 means that the request needs the header `Authorization: Bearer <token>`.

| Group | Endpoints |
| :--- | :--- |
| Status | `GET /`, `GET /api`, `GET /api/health` (`503` when the database is down) |
| Accounts | `POST /api/auth/register`, `POST /api/auth/login` |
| Own profile 🔒 | `GET`, `PUT`, `DELETE /api/users/me`, `PUT /api/users/me/password`, `GET /api/users/me/following` |
| Profiles | `GET /api/users?q=`, `GET /api/users/:username`, `POST` and `DELETE /api/users/:username/follow` 🔒 |
| Live streams | `GET /api/streams/available`, `GET /api/streams/:id/live`, `POST /api/streams/:id/viewers/heartbeat`, `POST /api/streams/:id/viewers/leave` |
| Stream settings 🔒 | `GET` and `PUT /api/streams/me`, `GET /api/streams/me/stream-key`, `POST /api/streams/me/stream-key/rotate` |
| Categories | `GET /api/categories`, `GET /api/categories/:id`, `GET /api/twitch/top-categories` |
| Chat 🔒 | `POST /api/chat/:streamId` |
| Video | `GET /api/hls/:streamId/:track/playlist.m3u8` |
| Streaming software | `POST /api/ffmpeg/register`, `POST /api/ffmpeg/stop`, `GET /api/ffmpeg/status` |

Examples with real answers: [API Testing](API-TESTING.md).

---

## Testing and Code Quality

```bash
npm test                   # Unit tests
npm run test:coverage      # Unit tests with the coverage report
npm run test:integration   # Tests against a real PostgreSQL (needs Docker)
npm run lint               # Code style
npm run lint:fix           # Fixes most style problems
```

CI runs the same commands on every pull request to `main` or `dev`. It fails when coverage goes below 80%. See the [QA Checklist](QA-CHECKLIST.md).

---

## Deployment

See the [Deployment](DEPLOYMENT.md) page.

---

## Other Pages

- [Architecture](ARCHITECTURE.md): how the backend is built, and why
- [Diagrams](DIAGRAMS.md): the same thing in pictures
- [Development Guide](DEVELOPMENT.md): setup, adding a route, writing tests
- [Deployment](DEPLOYMENT.md): production, backups
- [API Testing](API-TESTING.md): examples of requests and answers
- [Security](SECURITY.md): protections, remaining risks, how to report a problem
- [QA Checklist](QA-CHECKLIST.md): what to check before a commit and a release
- [Quick Reference](QUICK_REFERENCE.md): all the commands on one page
- [Changelog](CHANGELOG.md): what changed in each version

---

## Troubleshooting

| Problem | Solution |
| :--- | :--- |
| `Unable to start backend` with `ECONNREFUSED` | PostgreSQL is not running, or `DB_HOST` / `DB_PORT` are wrong. Check with `node test-db.js` |
| `Unable to start backend` with `relation "users" does not exist` | The database is empty: [load `fovwebdb.sql`](DEVELOPMENT.md#1-prepare-the-database) |
| `EADDRINUSE` on port 4000 | Another program uses the port: stop it, or change `PORT` in `.env` |
| `FFmpeg has no SRT support` | Install an FFmpeg with SRT, then set `FFMPEG_PATH` |

---

**Last updated:** December 13, 2026
