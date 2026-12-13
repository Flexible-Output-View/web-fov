# FOV Backend - Quick Reference

## Start

```bash
# Whole website, with Docker (from the root of web-fov)
cp .env.example .env && docker compose up --build     # http://localhost:4200

# Backend only (from backend/)
npm ci && cp .env.example .env
npm run dev                                           # http://localhost:4000
```

The backend alone needs a PostgreSQL database loaded with `fovwebdb.sql`: see the [Development Guide](DEVELOPMENT.md#1-prepare-the-database).

---

## Commands

Run them in `backend/`.

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start, and restart when a file in `src/` changes |
| `npm start` | Start, for production |
| `npm test` | Unit tests |
| `npm test -- users.test.js` | One test file |
| `npm run test:watch` | Run the tests again when a file changes |
| `npm run test:coverage` | Unit tests and coverage report (`coverage/lcov-report/index.html`) |
| `npm run test:integration` | Tests against a real PostgreSQL, started with Docker |
| `npm run lint` | Check the code style |
| `npm run lint:fix` | Fix most style problems |
| `node test-db.js` | Check the database connection |

In `fov-angular/`: `npm start`, `npm test`, `npm run build`, `npm run format`, `npm run test:a11y`.

---

## API Calls

With Docker, replace `4000` with `4200`.

```bash
# State of the backend and of the database
curl http://localhost:4000/api/health

# Create an account, then log in
curl -X POST http://localhost:4000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"john_doe","email":"john@example.com","password":"secret123"}'
curl -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"login":"john_doe","password":"secret123"}'

# Public profile, categories, live streams
curl http://localhost:4000/api/users/john_doe
curl http://localhost:4000/api/categories
curl http://localhost:4000/api/streams/available

# Own profile, with the token received at login
curl http://localhost:4000/api/users/me -H "Authorization: Bearer $TOKEN"
```

More examples: [API Testing](API-TESTING.md). Interactive reference: `http://localhost:4000/api-docs`.

---

## Before a Commit

```bash
npm run lint:fix
npm run test:coverage
git commit -m "ADD: search by username"
```

Accepted prefixes: `ADD`, `FEAT`, `UPDATE`, `FIX`, `RM`, `DOCS`, `REFACT`, `TEST`, `MERGE`. Pull requests go to `dev`.

---

## Logs and Database

```bash
docker compose logs -f backend                         # logs
docker compose exec fov-db psql -U root -d fovwebdb    # SQL console
LOG_LEVEL=debug npm run dev                            # with the FFmpeg output
```

---

## Where to Look

| Subject | Page |
| :--- | :--- |
| Settings, endpoints, files | [README](README.md) |
| How it is built | [Architecture](ARCHITECTURE.md), [Diagrams](DIAGRAMS.md) |
| Adding a route or a test | [Development Guide](DEVELOPMENT.md) |
| Putting it online | [Deployment](DEPLOYMENT.md#docker-compose) |
| Protections and risks | [Security](SECURITY.md) |
| Checks before a release | [QA Checklist](QA-CHECKLIST.md) |

---

**Last updated:** December 13, 2026
