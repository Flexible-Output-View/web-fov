# FOV Backend - Deployment

How we deploy FOV, and how to run your own server. For a step-by-step guide of the whole website, see [All-in-one Deployment](https://flexible-output-view.github.io/documentation-fov/docs-web/deploy_aio.html).

---

## Contents

1. [How fovapp.live Is Deployed](#how-fovapplive-is-deployed)
2. [Docker Compose](#docker-compose)
3. [Production Settings](#production-settings)
4. [Docker Images](#docker-images)
5. [Without Docker](#without-docker)
6. [Monitoring and Logs](#monitoring-and-logs)
7. [Backup and Restore](#backup-and-restore)
8. [Updating](#updating)
9. [Limits](#limits)
10. [Troubleshooting](#troubleshooting)

---

## How fovapp.live Is Deployed

A push to a deployed branch starts a GitHub Actions workflow on our own server. The workflow writes the `.env` file from the GitHub secrets, copies the repository and starts Docker Compose.

| Website | Branch | Workflow | Compose files |
| :--- | :--- | :--- | :--- |
| Public, [fovapp.live](https://fovapp.live) | `main` | `fov-deploy-public.yml` | `docker-compose.yml` + `docker-compose.prod.yml` |
| Development | `dev` | `fov-deploy.yml` | `docker-compose.yml` + `docker-compose.dev.yml` |

A deployment restarts the backend, so it stops the live streams.

---

## Docker Compose

```bash
git clone https://github.com/Flexible-Output-View/web-fov.git
cd web-fov
cp .env.example .env     # set DB_PASSWORD, JWT_SECRET, SRT_URL and DEMO_USER_PASSWORD
docker compose up -d --build
```

The website is on port `4200`. Five services start:

| Service | Role | Published ports |
| :--- | :--- | :--- |
| `nginx` | Receives every request, sends `/api` and `/socket.io/` to the backend and the rest to the frontend | `4200` |
| `frontend` | Serves the built Angular website | none |
| `backend` | API, SRT ingest, HLS files | `9999-10010` (UDP, for the streams) |
| `fov-db` | PostgreSQL 18. Loads `fovwebdb.sql` at the first start only | none |
| `demo` | Publishes a demo stream | none |

The backend port `4000` is not published: everything goes through `nginx`.

### Production file

`docker-compose.prod.yml` is made for a server that already has a public reverse proxy in Docker:

- `nginx` publishes no port. It joins the external network `nginx-proxy-network`, where the public proxy finds it.
- PostgreSQL is reachable on `127.0.0.1:5432`, from the server only.

```bash
docker network create nginx-proxy-network     # once
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

The public proxy provides HTTPS. It must accept WebSocket on `/socket.io/`, and requests up to 10 MB for the images.

---

## Production Settings

In the `.env` file at the root of `web-fov`:

| Variable | Value |
| :--- | :--- |
| `DB_PASSWORD` | A long random password. PostgreSQL keeps the one used at the first start |
| `JWT_SECRET` | A long random value, for example from `openssl rand -hex 32`. Changing it logs everybody out |
| `SRT_URL` | The public host name of the server. FOV Software sends the streams to it |
| `DEMO_USER_PASSWORD` | Password of the demo account |
| `LOG_LEVEL` | `info`. Use `debug` only while looking for a problem |
| `TWITCH_ID`, `TWITCH_SECRET` | Optional |

The full list is in the [backend README](README.md#configuration).

Open the port of the website (TCP) and the ports `9999` to `10010` (UDP) in the firewall.

Never commit `.env`. On fovapp.live, the values are stored in the GitHub environments `Deploy-Main-EPITECH` and `Deploy-Dev-Selfhost`.

---

## Docker Images

The workflow `build-images.yml` publishes an image of the backend and of the frontend for each push to `main` and `dev`, and for each version:

```bash
docker pull ghcr.io/flexible-output-view/fov-backend:main
docker pull ghcr.io/flexible-output-view/fov-frontend:main
```

To build and run the backend image alone, with an existing PostgreSQL:

```bash
docker build -t fov-backend ./backend
docker run -d --name fov-backend \
  -p 4000:4000 -p 9999-10010:9999-10010/udp \
  -v /srv/fov/media:/var/media -e MEDIA_ROOT=/var/media \
  -e DB_HOST=db.example.com -e DB_USER=fov -e DB_PASSWORD=... -e DB_NAME=fovwebdb \
  -e JWT_SECRET=... -e SRT_URL=stream.example.com \
  fov-backend
```

The container runs as the user `node` (id 1000): this user must be able to write in the media folder.

---

## Without Docker

Needed on the server: Node.js 22, FFmpeg with SRT support, PostgreSQL 18 and nginx.

**1. Database**

```bash
psql -d postgres -c "CREATE ROLE fov LOGIN PASSWORD '...'" -c "CREATE DATABASE fovwebdb OWNER fov"
psql -h localhost -U fov -d fovwebdb -f fovwebdb.sql
```

`fovwebdb.sql` deletes the existing tables: run it once, on an empty database. After that, the backend adds the missing columns and tables by itself when it starts.

**2. Backend**

```bash
cd backend
npm ci --omit=dev
cp .env.example .env     # set DB_*, JWT_SECRET, SRT_URL and MEDIA_ROOT
npm start
```

Keep it running with the service manager of the server. Example for systemd, in `/etc/systemd/system/fov-backend.service`:

```ini
[Unit]
Description=FOV backend
After=network.target postgresql.service

[Service]
User=fov
WorkingDirectory=/srv/web-fov/backend
ExecStart=/usr/bin/node src/index.js
Restart=always

[Install]
WantedBy=multi-user.target
```

**3. Frontend**

```bash
cd fov-angular
npm ci
sed 's|API_URL_HERE|/api|' src/environments/environment.example.ts > src/environments/environment.ts
npm run build            # result: dist/fov-angular/browser
```

**4. nginx**

Start from `nginx.conf.template`, at the root of `web-fov`:

- in `/api` and `/socket.io/`, replace `http://backend:4000` with `http://127.0.0.1:4000`;
- in `/`, keep the `add_header` lines, and replace the `proxy_*` lines with the folder of the website:

```nginx
root /srv/web-fov/fov-angular/dist/fov-angular/browser;
try_files $uri $uri/ /index.html;
```

---

## Monitoring and Logs

```bash
docker compose ps                      # state of each service
docker compose logs -f backend         # live logs
curl http://localhost:4200/api/health  # {"ok":true,"db":"up","uptimeSeconds":120}
```

`/api/health` answers `503` with `"db":"down"` when PostgreSQL does not answer. Docker Compose calls it every 10 seconds, but Docker does not restart a container only because it is unhealthy.

Each log line has a time, a level and a component. Details: [Logs](https://flexible-output-view.github.io/documentation-fov/resilience/logging.html).

We have no log collection and no automatic alerts.

---

## Backup and Restore

Only the database needs a backup: the videos are deleted at the end of each stream. FOV makes no automatic backup.

```bash
# Backup
docker compose exec -T fov-db pg_dump -U root --clean --if-exists fovwebdb | gzip > fovwebdb-$(date +%F).sql.gz

# Restore
gunzip -c fovwebdb-2026-12-13.sql.gz | docker compose exec -T fov-db psql -U root -d fovwebdb
```

> `docker compose down -v` deletes the database volume.

---

## Updating

```bash
git pull
docker compose up -d --build
```

The backend updates the database schema when it starts. To go back, check out the previous version tag and start again. The added columns stay in the database and do not disturb the older version.

---

## Limits

- **One server.** Streams, chat and viewer counts are kept in the memory and on the disk of one backend. Two backends behind a load balancer do not work ([#112](https://github.com/Flexible-Output-View/web-fov/issues/112)).
- **12 streams at most** at the same time: one SRT port each, from `9999` to `10010`.
- **A restart of the backend stops the live streams.** The streamers must start again.

---

## Troubleshooting

| Problem | What to check |
| :--- | :--- |
| `fov-db` is unhealthy | `DB_PASSWORD` is empty or `.env` is missing. If you changed the password after the first start: `docker compose down -v` (deletes the database) |
| The backend restarts in a loop | `docker compose logs backend`. Usually the database password, or a media folder the user `node` cannot write |
| The website works but streams do not arrive | UDP ports `9999-10010` closed in the firewall, or `SRT_URL` is not the public host name |
| The chat does not work behind your proxy | The proxy does not forward WebSocket on `/socket.io/` |
| Image uploads answer `413` | The public proxy limits the request size: allow 10 MB |

---

**Last updated:** December 13, 2026
