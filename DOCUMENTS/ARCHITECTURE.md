# FOV Backend - Architecture & Design

## 1. System Overview

The FOV Backend is a **modular Express.js REST API** with media streaming capabilities. It separates concerns into:
- **API Layer**: RESTful routes for data management (including auth)
- **Database Layer**: Postgres connection pooling (`pg` Pool)
- **Media Layer**: HLS video streaming (SRT ingest)
- **Middleware Layer**: CORS, logging, error handling

```
┌─────────────────────────────────────┐
│         Client Applications          │
│    (Angular Frontend, Mobile, etc)   │
└──────────────┬──────────────────────┘
               │ HTTPS/HTTP
┌──────────────▼──────────────────────┐
│     Express.js REST API Server       │
│  (Port 4000 - Main API)              │
├──────────────────────────────────────┤
│  Routes: /api/auth, /api/users, /streams, etc   │
│  Middleware: CORS, request logger,  │
│              JSON parser            │
│  Error Handling: Centralized         │
└──────────────┬──────────────────────┘
               │
       ┌───────┴────────┐
       │                │
┌──────▼─────┐   ┌──────▼─────────┐
│ Postgres   │   │ Media Server    │
│ (Port 5432)│   │ SRT/HLS        │
│            │   │ (Port 9999)     │
└────────────┘   └─────────────────┘
       │                │
       │                │
┌──────▼──────┐  ┌──────▼──────────┐
│  Database   │  │  Media Files    │
│  fovwebdb   │  │  /media/hls/    │
│             │  │  (segments, m3u)│
└─────────────┘  └─────────────────┘
```

---

## 2. Technology Stack & Justification

### Core Framework: **Express.js**

**Why Express?**
- Lightweight and performant
- Large ecosystem & community support
- Flexible routing and middleware system
- Minimal setup overhead (perfect for microservices)
- Battle-tested in production environments

**Alternatives Considered:**
- Fastify: Faster but smaller ecosystem; Express sufficient for our throughput
- NestJS: Excellent but heavier; unnecessary for our current scope
- Koa: Modern but less mature; Express more stable

### Database: **Postgres 18**

**Why Postgres?**
- Mature, stable, widely-hosted (AWS RDS, DigitalOcean, managed Postgres)
- ACID compliance ensures data integrity
- Good performance for structured data (users, streams, categories)
- Connection pooling support (`pg` Pool)
- Cost-effective at scale

**Schema Highlights:**
- Users: `id`, `username`, `email`, `password_hash`, `display_name`, `bio`, `avatar_url`, `banner_url`, `created_at`, `updated_at`
- Follows: `follower_id`, `following_id`, `created_at` (composite PK, no self-follow)
- Stream settings: `user_id` (PK), `stream_key` (unique), `title`, `description`, `visibility`, `thumbnail_url`, `category_id`, `created_at`, `updated_at` (one config and one backend-generated key per user)
- Streams: `id`, `streamer`, `title`, `category_id`, `viewers`, `thumbnail_url`, `avatar_url`, `is_live`
- Categories: `id`, `name`, `viewers`, `image_url`

### Media Streaming: **SRT → HLS**

**Why SRT Ingest + HLS Delivery?**

| Component | Purpose | Alternative | Why Not |
|-----------|---------|-------------|---------|
| **SRT Input** | Secure, low-latency protocol (OBS, FFmpeg) | RTMP, RTSP | Superior reliability and latency performance |
| **HLS Output** | HTTP-based delivery | DASH, RTMP | Most compatible (Safari, iOS native, widely supported) |
| **FFmpeg** | Transcoding/segmentation & format conversion | Node-media-server only | Better quality control, codec flexibility, extensive format support |

**Media Pipeline:**
```
Encoder → SRT Server → FFmpeg → Segmentation → HLS Segments → CDN/Client
(OBS)     (Port 9999) (Transcode) (/media/hls/) (.m3u8, .ts files)
```

### Connection Management: **pg Pool**

**Why Pooling?**
- Reuses connections, reduces overhead
- Prevents "too many connections" errors
- Auto-reconnection on failure
- Default: 5 connections (configurable via `max`)

---

## 3. Module Structure & Responsibility

### `src/index.js` - Application Entry Point

**Responsibility:**
- Initialize Express app
- Configure middleware (CORS, structured request logger, JSON parser)
- Mount routes and media server
- Start HTTP listener
- Handle application-level errors

**Key Design:**
- Error handler at bottom (Express middleware order)
- Database validation before server start
- Graceful error messages

### `src/db.js` - Database Access Layer

**Responsibility:**
- Create and manage connection pool
- Provide query interface
- Handle connection cleanup

**Design Pattern:** **Singleton Pool**
```javascript
const pool = new Pool({...})
export default { pool, getClient(), query() }
```

Route handlers write `?` placeholders; `db.js` rewrites them to Postgres `$1, $2, ...` before execution.

**Why:**
- Single pool instance across app lifetime
- All modules share connections
- Automatic cleanup via connection release

### `src/routes/index.js` - Route Aggregator

**Responsibility:**
- Mount sub-routers at `/api` prefix
- Provide root health check

**Separation of Concerns:**
```
/api/auth → routes/auth.js
/api/users → routes/users.js
/api/streams → routes/streams.js
/api/categories → routes/categories.js
```

### `src/routes/auth.js` - Auth API

**Operations:**
- `POST /auth/register` - Register (`username`, `email`, `password`) → `201 {token, user}`
- `POST /auth/login` - Login (`login`, `password`, username or email) → `200 {token, user}`

**Implementation Notes:**
- Validation in `src/utils/auth.js` (username regex, email format, password length)
- Email normalized to lowercase; password hashed with bcrypt (10 rounds)
- JWT signed with `JWT_SECRET`, expiry `JWT_EXPIRES_IN` (default `7d`)
- Duplicate username/email (Postgres `23505`) → `409`; bad credentials → `401`

### `src/routes/users.js` - User API

**Operations:**
- `GET /:id` - Fetch user by ID

### `src/routes/streams.js` - Stream Management

**Operations:**
- HLS playlist validation & serving
- Stream status checking
- Segment counting for health monitoring

**Key Functions:**
- `isPlaylistReady()` - Ensures 2+ segments before serving (reliability)
- `getSegmentCount()` - Monitors growth (debugging)

### `src/mediaServer.mjs` - Media Server

**Features:**
- SRT server (ingest from encoders on port 9999)
- SRT → HLS transcoding via FFmpeg
- Stream monitoring and segment management
- Automatic process lifecycle management

**Why Separate File:**
- Complex live-streaming logic isolated
- Future migration to dedicated media service easier

---

## 4. Data Flow Architecture

### API Request Flow

```
Client Request (JSON)
    ↓
Express Middleware (CORS, JSON parse, logging)
    ↓
Route Handler (async)
    ↓
Database Query (pg Pool, `?` rewritten to `$n`)
    ↓
Response (JSON)
    ↓
Error Handler (if exception)
```

### Live Stream Ingestion Flow

```
EncodeSRT (Port 9999)
SRT Server (mediaServer.mjs)
    ↓ Transcode via FFmpeg
FFmpeg Process
    ↓ Segment & Outpuss
    ↓ Segment
/media/hls/ (m3u8 + .ts files)
    ↓ HTTP GET
Client HLS Player
```

---

## 5. Error Handling Strategy

**Layers:**

1. **Application Level** (`src/index.js`):
   ```javascript
   app.use((err, req, res, next) => {
       console.error(err);
       const status = err.status || err.statusCode || 500;
       // 4xx: the message says what to fix. 5xx: no internal details.
       res.status(status).json({ error: status < 500 && err.expose !== false ? err.message : 'Internal Server Error' });
   });
   ```

2. **Route Level** (`src/routes/*.js`):
   ```javascript
   try {
       // DB operation
   } catch (err) {
       next(err); // Pass to app handler
   }
   ```

3. **Database Level** (`src/db.js`):
   - Finally block ensures connection release
   - Pool handles reconnection

**Future Improvements:**
- Circuit breaker for DB failover
- Log aggregation and alerting
- Error tracking (Sentry)

---

## 6. Security Architecture

**Current State:**
- ✅ CORS enabled (configurable)
- ✅ User registration and login with JWT issuance
- ✅ Protected routes (`requireAuth` in `src/middleware/auth.js`)
- ✅ Password hashing (bcrypt)
- ✅ Input validation on every route that receives data, see [Input Validation and Error Handling](https://flexible-output-view.github.io/documentation-fov/input_validation.html)
- ✅ Rate limiting, request size limits and security headers (`src/middleware/security.js`)
- ✅ Structured request logging (timestamp, component, request id, status, duration)
- ⚠️ CORS accepts every origin
- ✅ Errors are logged on one line without request bodies or stream keys; DB-backed routes answer `503` when PostgreSQL is unreachable while HLS keeps playing (debt items D19/D21 fixed)

**Roadmap:**
- CORS allowlist in production
- Database credentials rotation

See [SECURITY.md](SECURITY.md) for detailed policies.

---

## 7. Scalability Considerations

### Current Limitations

| Component | Bottleneck | Solution |
|-----------|-----------|----------|
| **Single Express** | CPU-bound work | Cluster module / Load balancer |
| **Single DB Pool** | Connection limit | Read replicas, sharding |
| **Local Media Files** | Disk I/O | S3/Object storage + CDN |

### Scaling Strategy

**Phase 1 (Current):**
- Single region, containerized

**Phase 2:**
- Load balancer (Nginx)
- Dedicated media server (Wowza/SRT Live Server)

**Phase 3:**
- Database replication (Master-Slave)
- Media on S3 + CloudFront CDN

---

## 8. Deployment Architecture

### Development
```
Laptop → npm run dev → localhost:4000
```

### Production (Docker)
```
Dockerfile → Image → Container → Port 4000
    ↓
  Volume Mounts: /media/hls
    ↓
  Docker Network: postgres, frontend
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for full instructions.

---

## 9. Module Dependencies

```
index.js
  ├── express
  ├── cors
  ├── logger.js
  ├── middleware/requestLogger.js
  ├── db.js
  │   └── pg (Pool)
  ├── routes/
  │   ├── auth.js → db.js, bcryptjs, jsonwebtoken
  │   ├── users.js → db.js
  │   ├── streams.js → db.js, fs, path
  │   └── categories.js → db.js
  └── mediaServer.mjs

jest.config.js (Testing)
supertest (API testing)
```

---

## 10. Code Quality Standards

**Enforced by ESLint:**
- Indentation: 4 spaces
- Quotes: Single
- Semicolons: Always
- Variable: prefer `const`
- Equality: Strict (`===`)

**Testing:**
- Unit tests for critical modules (DB, routes)
- Mocked external dependencies
- 80% code coverage threshold (enforced in `backend/jest.config.js`, `fov-angular/karma.conf.js` and `codecov.yml`)

---

## 11. Version Control & Releases

**Current Version:** 0.1.0

**Versioning:** Semantic Versioning (MAJOR.MINOR.PATCH)
- MAJOR: Breaking API changes
- MINOR: New features (backwards compatible)
- PATCH: Bug fixes

See [CHANGELOG.md](CHANGELOG.md) for version history.

---

**Document Version:** 1.1  
**Last Updated:** September 2026
