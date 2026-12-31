# FOV Web - Changelog

What changed in each version of `web-fov`. The versions follow the tags of the repository, and match the versions of [FOV Software](https://github.com/Flexible-Output-View/obs-studio-fov/releases). The files of each version are on the [Releases](https://github.com/Flexible-Output-View/web-fov/releases) page.

---

## Unreleased (on `dev`)

### Added
- Structured logs: each line has a time, a level and a component, and each request has an id. `LOG_LEVEL` chooses the level
- A script that applies the protection of `main`, and the end-to-end test on pull requests to `main`

### Fixed
- The backend and the live streams keep running when PostgreSQL stops. Routes that need the database answer `503` until it is back
- Passwords sent in a malformed request and stream keys no longer appear in the logs
- Values too large for the database, null characters and invalid `Host` headers no longer answer `500`
- The backend of the development server restarts by itself after a crash
- `npm run dev` no longer restarts the backend when a stream starts: it only watches `src/`
- `npm run test:watch` works again
- `backend/.env.example` uses the names that the code reads (`TWITCH_ID`, `TWITCH_SECRET`)

### Changed
- `morgan` was removed, replaced by the structured logs
- The backend pages of `DOCUMENTS/` were rewritten to match the code

---

## v1.4 - December 12, 2026

### Added
- `GET /api/health`, and Docker health checks on every service
- Validation of every value received by the API, limits on the number and the size of requests, security headers
- Avatars, banners and thumbnails: only PNG, JPEG, GIF and WebP, checked on the website and on the API
- `nginx` in front of the website and the API
- `MAX_TRACKS`: the maximum number of tracks of a stream is a setting
- Minimum coverage of 80%, checked by CI

### Fixed
- The chat works on the public website
- The player could stay stuck when a video track started badly
- "Reset layout" goes back to the layout of the stream

---

## v1.3 - November 20, 2026

### Added
- Stream settings page: title, description, category, thumbnail, visibility (public, unlisted, private) and stream key
- Streams are only accepted with a valid stream key
- Live chat and viewer count
- Profiles, follows, account deletion and user search
- Stream links by username: `/stream/<username>`
- Demo stream, always on
- End-to-end test with FOV Software, accessibility checks and dependency tracking in CI
- Docker images of each version

### Fixed
- Accessibility of the whole website: contrast, links, labels
- FFmpeg without SRT support is detected at startup, with a clear message on macOS
- FFmpeg is ready before FOV Software receives the address to use

---

## v1.2 - October 1, 2026

### Added
- Registration and login: JWT, passwords hashed with bcrypt
- The layout chosen by the viewer is saved
- Full screen mode, with the volume of each track
- "How does it work" page
- License report of the dependencies

### Fixed
- Synchronization of the audio and video tracks
- Streams without tracks are hidden

---

## v1.1 - September 9, 2026

### Added
- API reference at `/api-docs` (Swagger)

### Changed
- The database moved from MySQL to PostgreSQL

### Fixed
- Empty video boxes when a stream had more audio tracks than video tracks
- Videos of finished streams are deleted when the backend starts

---

## v1.0 - June 5, 2026

### Added
- Several audio tracks in a stream, each with its own volume
- Player adapted to phones

---

## v0.9 - May 5, 2026

First version online.

- Multi-track streams received over SRT and turned into HLS
- Player where each video can be moved and resized
- Home page, stream page, categories, Twitch categories
- Deployment with Docker Compose, first automated tests

---

## Upgrading

- The backend adds the missing columns and tables by itself when it starts.
- From v1.0 or older: the database was MySQL. Start with an empty PostgreSQL database and `fovwebdb.sql`.
- From v1.2 or older: streamers need an account and a stream key.
- From v1.3 or older: `nginx` is now the entry point, on port `4200`. The API port `4000` is no longer published.

---

**Last updated:** December 13, 2026
