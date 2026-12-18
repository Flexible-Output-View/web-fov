# FOV — Flexible Output View

Web platform for **Flexible Output View (FOV)**: streamers broadcast multi-track video/audio over SRT, and viewers watch in the browser with a layout and audio mix they customize themselves.

![The FOV player: the webcam and the game are two separate videos that the viewer moves and resizes, with a volume slider for each audio track](DOCUMENTS/images/player.jpg)

## Quick links

- 🌐 **Live site:** [fovapp.live](https://fovapp.live)
- 📥 **FOV Software (OBS):** [precompiled releases](https://github.com/Flexible-Output-View/obs-studio-fov/releases) — use the **same version** as this repo (release `v1.3` ↔ tag `v1.3`, `master` ↔ `main`, `dev` ↔ `dev`)
- 📚 **Documentation:** [Official FOV Documentation](https://flexible-output-view.github.io/documentation-fov)
- 🖥️ **Streamer app:** [obs-studio-fov](https://github.com/Flexible-Output-View/obs-studio-fov)
- 🛡️ **Dependency tracking:** [DOCUMENTS/DEPENDENCY-TRACK.md](DOCUMENTS/DEPENDENCY-TRACK.md)

---

## 🚀 Quick start

Prerequisite: Docker & Docker Compose.

```bash
git clone https://github.com/Flexible-Output-View/web-fov.git
cd web-fov
cp .env.example .env   # set DB_PASSWORD, JWT_SECRET, DEMO_USER_PASSWORD (TWITCH_* optional)
docker compose up --build
```

Then open http://localhost:4200 — frontend, backend API, Postgres, demo stream and nginx all start together.

> [!IMPORTANT]
> `.env` is required even with Docker (git ignores it): without `DB_PASSWORD` the database refuses to start.

---

## How it works

- **Streamer** → multi-track SRT (port `9999`+) via FOV Software ([obs-studio-fov](https://github.com/Flexible-Output-View/obs-studio-fov))
- **Backend** → Node.js/Express API + FFmpeg transcoding to HLS, Postgres for users/streams
- **Viewer** → Angular web client, plays HLS and customizes layout/audio mixing

Details: [Architecture](DOCUMENTS/ARCHITECTURE.md)

---

## What FOV does not do

- **No streaming from standard OBS Studio:** separate tracks need [FOV Software](https://github.com/Flexible-Output-View/obs-studio-fov).
- **No replay and no chat history:** videos are deleted when the stream ends, and chat messages are not saved.
- **No quality adapted to each viewer:** tracks are played as the streamer sent them.
- **No large scale:** one server and 12 streams at most at the same time. [fovapp.live](https://fovapp.live) is a demo.
- **No restart during a stream:** live streams stop if the backend restarts ([#112](https://github.com/Flexible-Output-View/web-fov/issues/112)).

Full list: [What FOV Does Not Do](https://flexible-output-view.github.io/documentation-fov/presentation.html#what-fov-does-not-do)

---

## 🛠️ Development (without Docker)

Requires Node.js 22 (see `.nvmrc`), PostgreSQL 18 and FFmpeg with SRT support. Every step is explained in the [Development guide](DOCUMENTS/DEVELOPMENT.md).

```bash
# 1. Database: only PostgreSQL runs in Docker here. fovwebdb.sql creates the tables.
docker run -d --name fov-dev-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=root -e POSTGRES_PASSWORD=examplepassword -e POSTGRES_DB=fovwebdb \
  -v "$PWD/fovwebdb.sql:/docker-entrypoint-initdb.d/init.sql:ro" postgres:18-bookworm

# 2. Backend: http://localhost:4000
cd backend
npm ci
cp .env.example .env     # the default values match the database above
npm run dev

# 3. Frontend, in a second terminal: http://localhost:4200
cd fov-angular
npm ci
sed 's|API_URL_HERE|http://localhost:4000/api|' src/environments/environment.example.ts > src/environments/environment.ts
npm start
```

Run `npm test` in each folder (plus `npm run lint` in `backend/`).

---

## CI Status

| Component / Pipeline | Main (Production) | Dev (Development) |
| ---: | :--- | :--- |
| **Deployment** | [![Deploy Public](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy-public.yml/badge.svg)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy-public.yml) | [![Deploy Dev](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy.yml/badge.svg?branch=dev)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/fov-deploy.yml) |
| **Backend Tests & Lint** | [![Backend Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml/badge.svg)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml) | [![Backend Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml/badge.svg?branch=dev)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/backend-tests.yml) |
| **Angular Tests** | [![Angular Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml/badge.svg)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml) | [![Angular Tests](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml/badge.svg?branch=dev)](https://github.com/Flexible-Output-View/web-fov/actions/workflows/angular-tests.yml) |
| **Backend Coverage** | [![Backend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/main?flag=backend&label=Backend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/main) | [![Backend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/dev?flag=backend&label=Backend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/dev) |
| **Frontend Coverage** | [![Frontend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/main?flag=frontend&label=Frontend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/main) | [![Frontend Coverage](https://img.shields.io/codecov/c/github/Flexible-Output-View/web-fov/dev?flag=frontend&label=Frontend%20Coverage)](https://codecov.io/gh/Flexible-Output-View/web-fov/branch/dev) |

---

## 📖 Documentation

- [API testing](DOCUMENTS/API-TESTING.md) — interactive API docs at `http://localhost:4000/api-docs` when running locally
- [Deployment](DOCUMENTS/DEPLOYMENT.md)
- [Security](DOCUMENTS/SECURITY.md)
- [Changelog](DOCUMENTS/CHANGELOG.md)

---

## 🐛 Troubleshooting

| Issue | Solution |
|-------|----------|
| **`fov-db` unhealthy / database won't start** | `.env` missing or `DB_PASSWORD` empty at the repo root — see [Quick start](#-quick-start). After changing `DB_PASSWORD`, run `docker compose down -v` first (deletes the local database). |
| **No HLS segments / SRT errors (OBS)** | FFmpeg must be built with SRT support: check with `ffmpeg -protocols \| grep -w srt` (on macOS: `brew install ffmpeg-full`, set `FFMPEG_PATH` accordingly). |

---

## 👥 Maintainers

| Name | GitHub |
|------|--------|
| Raphael Scandella | [@RaphxelS](https://github.com/RaphxelS) |
| Samy Nasset | [@Slymoz](https://github.com/Slymoz) |
| Lucas Loustalot | [@LucasLoustalot](https://github.com/LucasLoustalot) |

---

> [!IMPORTANT]
> To learn how to install, deploy, or contribute to this repository, please visit our [Official Documentation Hub](https://flexible-output-view.github.io/documentation-fov).

## 📝 License

MIT — see [LICENSE](LICENSE).
