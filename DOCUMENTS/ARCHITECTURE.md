# FOV Backend - Architecture

## 1. Overview

The backend is one Node.js program. It does three jobs:

- **API**: accounts, profiles, follows, stream settings, categories (Express, under `/api`)
- **Video**: receives the streams over SRT, cuts them into HLS files with FFmpeg, and serves these files
- **Live**: chat messages and viewer counts, over Socket.IO

```
 FOV Software (streamer)                  Browser (viewer)
        │                                        │
        │                                        ▼
        │                              nginx (port 4200)
        │                               │              │
        │                  /api, /socket.io/     everything else
        │ SRT, UDP 9999-10010           │              │
        │                               ▼              ▼
        │                     ┌──────────────────┐  Frontend
        └────────────────────►│ Backend (4000)   │  (Angular files)
                              │  API + chat      │
                              │  FFmpeg per stream│
                              └───┬──────────┬───┘
                                  │          │
                                  ▼          ▼
                            PostgreSQL   MEDIA_ROOT/hls
                            (accounts,   (video files of
                             settings)    the live streams)
```

More drawings: [Diagrams](DIAGRAMS.md).

---

## 2. Technology Choices

| Choice | Why | What we did not choose |
| :--- | :--- | :--- |
| **Node.js 22 and Express** | Same language as the frontend, large ecosystem, enough for our traffic: the heavy work is done by FFmpeg | Fastify and NestJS: more to learn for no need of ours |
| **PostgreSQL 18** | The data is relational (users, follows, settings). Constraints and `ON CONFLICT` keep it consistent. We moved from MySQL in version 1.1 | MySQL |
| **SRT for the ingest** | Carries several video and audio tracks in one connection, and recovers lost packets | RTMP: one video track only |
| **HLS for the playback** | Plain files over HTTP, read by every browser with `hls.js` | WebRTC: lower latency, but a server much harder to run |
| **FFmpeg** | Splits the tracks and writes HLS without encoding the video again | A media server in Node.js: we removed it, FFmpeg does the whole job |

The measurements behind these choices are in [Research and Development](https://flexible-output-view.github.io/documentation-fov/r&d.html).

---

## 3. Modules

| File | Role |
| :--- | :--- |
| `src/index.js` | Checks the database, updates the schema, deletes the old HLS files, then starts the API, the media server and the chat |
| `src/db.js` | One connection pool for the whole program (5 connections). Turns the `?` of our queries into PostgreSQL parameters |
| `src/schema.js` | Adds the columns and tables missing from an older database |
| `src/mediaServer.mjs` | Registers the streams, starts and stops one FFmpeg process per stream, serves `/api/hls` |
| `src/streamTrackUtils.js` | Finds the name and type of each track |
| `src/streamSettings.js`, `src/streamKey.js` | Stream settings, and creation, check and rotation of the stream keys |
| `src/viewerPresence.js` | Counts the viewers, in memory |
| `src/chatSocket.js` | Chat rooms, one per stream. Messages are never saved |
| `src/middleware/` | `auth.js` (login), `security.js` (limits and headers), `requestLogger.js` (one line per request), `errorHandler.js` (error answers) |
| `src/routes/` | One file per group of endpoints |
| `src/utils/` | Validation, passwords and tokens, database errors |

### Data

| Table | Content |
| :--- | :--- |
| `users` | Account and profile: `username`, `email`, `password_hash`, `bio`, `avatar_url`, `banner_url` |
| `follows` | Who follows whom. A user cannot follow themselves |
| `stream_settings` | One row per user: `stream_key`, `title`, `description`, `visibility`, `thumbnail_url`, `category_id` |
| `categories` | Categories shown on the website |
| `streams` | Old table, kept for the numeric stream links. The live streams do not use it |

The schema is in `fovwebdb.sql`.

---

## 4. How It Works

### A request

1. The request log gives it an id.
2. `security.js` adds the security headers, checks the request limits, then reads the JSON body (100 KB at most, 9 MB for the two routes that receive images).
3. The route checks the values it received and queries the database.
4. If something fails, `errorHandler.js` answers: `503` when PostgreSQL is unreachable, the 4xx status of the error, or `500` without details.

### A stream

1. FOV Software sends the stream key to `POST /api/ffmpeg/register`, with the number of tracks.
2. The backend finds the owner of the key, picks a free port from `9999` to `10010` and starts FFmpeg on it.
3. It answers with the SRT address once FFmpeg is listening.
4. FFmpeg writes one folder per track index: `hls/u<user id>/0/`, `hls/u<user id>/1/`…
5. The website asks `GET /api/streams/available`, then plays the playlists of each track.
6. When the stream ends, the files are deleted.

The stream key never appears in the public addresses.

### A chat message

The browser joins the room of the stream, then sends its messages with the login token. The backend checks the token, the length and the rate, then sends the message to everyone in the room.

---

## 5. Security

See [Security](SECURITY.md) for the details. In short: passwords hashed with bcrypt, login tokens (JWT), validation of every value received, request limits per IP address, security headers, and no secret in the logs. Known gap: the API accepts requests from every website (CORS).

---

## 6. Failures

| Failure | Effect |
| :--- | :--- |
| PostgreSQL stops | Routes that need it answer `503`. Live streams continue. The pool reconnects by itself |
| FFmpeg stops | Only its stream ends |
| The backend stops | Every live stream ends. Docker starts the backend again |

How we tested it: [Resilience](https://flexible-output-view.github.io/documentation-fov/resilience.html).

---

## 7. Limits

- **One backend only.** FFmpeg processes, HLS files, chat rooms and viewer counts belong to one program on one machine. Separating the video from the API is the first step to go further ([#112](https://github.com/Flexible-Output-View/web-fov/issues/112)).
- **12 streams at the same time**, one SRT port each.
- **No quality levels.** Each track is played as the streamer sent it.

What we plan next: [What's Next](https://flexible-output-view.github.io/documentation-fov/whats_next.html).

---

**Last updated:** December 13, 2026
