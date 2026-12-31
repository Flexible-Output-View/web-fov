# FOV Backend - Security Policy

## Overview

How the FOV backend is protected, which risks remain, and how to report a problem.

---

## Current Status

### ✅ Implemented
- User registration and login (`POST /api/auth/register`, `POST /api/auth/login`), with JWT (`JWT_SECRET` / `JWT_EXPIRES_IN`)
- Password hashing (bcrypt, 10 rounds; hash never returned)
- Protected routes: `requireAuth` (`src/middleware/auth.js`) on profile, follows, stream settings, stream key and chat messages
- Input validation on every route that receives data (`src/utils/auth.js`, `src/utils/validation.js`), see [Input Validation and Error Handling](https://flexible-output-view.github.io/documentation-fov/input_validation.html)
- Parameterized SQL queries everywhere
- Rate limiting and request size limits (`src/middleware/security.js`)
- Security headers: `helmet` on the API, `nginx.conf.template` on the website
- Generic message for unexpected errors (500), without internal details
- Environment variable separation (no hardcoded secrets)
- Connection pooling (prevents connection exhaustion)
- Structured HTTP request logging (timestamp, component, request id, status, duration)
- Error logs on one line, without request bodies or stream keys (`src/middleware/errorHandler.js`, [debt item D21](https://flexible-output-view.github.io/documentation-fov/code_quality.html#3-technical-debt-log))

### ⚠️ Partially Implemented
- HTTPS: the HSTS header is sent, but TLS itself depends on the reverse proxy placed in front of `nginx`

### ❌ NOT Implemented
- CORS strict allowlist (the API accepts requests from any website)

---

## Vulnerability Assessment

### High Risk 🔴

#### 1. Passwords and Stream Keys in the Logs
**Impact**: Anyone who can read the server logs can read a password sent in a malformed request
**Fixed** on December 12, 2026 ([web-fov PR #258](https://github.com/Flexible-Output-View/web-fov/pull/258)): malformed requests are logged on one line without the body, the stream key is no longer logged on stop, and 5xx answers send a generic message (`src/middleware/errorHandler.js`). When PostgreSQL is unreachable, DB-backed routes answer `503 Database unavailable` while HLS playback keeps running (debt item D19, `pool.on('error')` in `src/db.js`)

#### 2. SQL Injection Risk (Low due to parameterized queries)
**Current Status**: Using parameterized queries with `?` placeholders rewritten to Postgres `$n` in `src/db.js`
**Rule**: Never build a query by concatenating a value

```javascript
// ✅ Safe
db.query('SELECT * FROM users WHERE id = ?', [userId])

// ❌ Unsafe (don't do this)
db.query(`SELECT * FROM users WHERE id = ${userId}`)
```

#### 3. Brute Force and Flooding (Mitigated)
**Current**: `src/middleware/security.js` limits API requests per IP address, failed logins, uploads, chat messages and stream registrations. Beyond the limit, the API answers `429`.
**Remaining**: The counters are kept in memory, so they restart from zero with the backend

### Medium Risk 🟡

#### 1. Input Validation (Implemented)
**Current**: Type, length and format are checked on accounts, profiles, images, stream settings, chat, search and stream registration
**Fixed** on December 13, 2026 (debt item D24): numbers too large for PostgreSQL answer 404, null characters are refused before the database, and an invalid `Host` header answers 400
**Details**: [Input Validation and Error Handling](https://flexible-output-view.github.io/documentation-fov/input_validation.html)

#### 2. Password Hashing (Implemented)
**Current**: Passwords hashed with bcrypt (10 rounds) in `src/utils/auth.js`; only `password_hash` stored; `sanitizeUser()` strips it from responses
```javascript
import bcrypt from 'bcryptjs';
const passwordHash = await bcrypt.hash(password, 10);
```

#### 3. Error Messages (Implemented)
**Current**: Unexpected errors answer `{ "error": "Internal Server Error" }`. The details are only in the server logs.

### Low Risk 🟢

#### 1. HTTPS Depends on the Reverse Proxy
**Note**: The application is served over HTTP; the reverse proxy in front of it provides TLS
**Current**: The `Strict-Transport-Security` header is sent by the API (`helmet`) and by `nginx`

#### 2. CORS Not Strictly Configured
**Current**: `cors()` accepts every origin. The `CORS_ORIGIN` variable is not read by the code.
**Why it is acceptable today**: The login token is sent in a header, not in a cookie, so another website cannot act in the name of a visitor
**Next step**: Accept only the address of the website in production

---

## Security Best Practices

### 1. Database Credentials

- Keep them in `.env` or in the GitHub environments of the server, never in the code
- Use a different password for each server
- Git ignores `.env`: never force it into a commit

### 2. API Authentication

**Current**: JWT issued at register/login, valid for 7 days by default (`JWT_EXPIRES_IN`). `requireAuth` answers `401` when the token is missing, invalid or expired.

```javascript
// src/routes/users.js
router.put('/me', requireAuth, async (req, res, next) => {
    // req.userId is the authenticated user
});
```

### 3. Input Validation

**Example Attack:**
```
POST /api/auth/register
{"username": "'; DROP TABLE users; --", "email": "x@y.z", "password": "secret123"}
```

**Prevention:**
```javascript
// Implemented in src/utils/auth.js
if (!username || !/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
    return res.status(400).json({ errors: { username: '...' } });
}

// And use parameterized queries (rewritten to $n for Postgres)
db.query('INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, NOW())', [username, email, passwordHash])
```

### 4. Logging & Monitoring

Each request writes one line, with its id, its status and its duration. Errors add a short message and a code.

Never log a password, a login token, a stream key or the body of a request. The format of the lines is described in [Logs](https://flexible-output-view.github.io/documentation-fov/resilience/logging.html).

### 5. Secrets Management

- **On your machine**: a `.env` file, created from `.env.example`
- **On our servers**: the GitHub environments `Deploy-Main-EPITECH` and `Deploy-Dev-Selfhost`. The deployment workflow writes the `.env` file
- **If a secret leaks**: replace it first, then remove it from the code. Changing `JWT_SECRET` logs everybody out

### 6. HTTPS/TLS

**Ensure in production:**
```nginx
# Nginx reverse proxy
server {
    listen 443 ssl;
    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    
    location / {
        proxy_pass http://nginx:80;   # the nginx service of docker-compose.yml
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### 7. Image Uploads

Avatars, banners and thumbnails are sent as base64 data URLs and checked by `validateImageDataUrl()` in `src/utils/validation.js`:

- PNG, JPEG, GIF or WebP only (no SVG, no link to another site)
- 3 MB at most
- The first bytes must match the announced type

---

## Incident Response

1. **Contain**: stop the affected service, or close its port
2. **Replace the secrets**: database password, `JWT_SECRET`, stream keys
3. **Investigate**: read the logs, find what was read or changed
4. **Fix**: publish the correction on `dev`, then on `main`
5. **Inform**: tell the users what was exposed, and the data protection authority within 72 hours if personal data is concerned (GDPR)
6. **Write it down**: the cause, the correction, and the test that prevents it from coming back

---

## Security Headers

**On the API** (`securityHeaders()` in `src/middleware/security.js`): `helmet`, with a `Content-Security-Policy` that blocks everything (`default-src 'none'`), except on the Swagger pages.

**On the website** (`nginx.conf.template`): `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security` and `Cross-Origin-Opener-Policy`.

---

## Security Tests

| Test | State |
| :--- | :--- |
| Review of every value the API receives, and of the answer to invalid ones | Done in December 2026, see [Input Validation and Error Handling](https://flexible-output-view.github.io/documentation-fov/input_validation.html) |
| Automated tests on login, limits, headers and invalid values | Done, in CI (`security.test.js`, `validation.test.js`, `auth.test.js`) |
| Known vulnerabilities in the dependencies | Continuous: Dependabot and Dependency-Track |
| Review of the OWASP Top 10 | Not done |
| Penetration test by someone outside the team | Not done |
| Load test against a flood of requests | Not done |

### Tools

```bash
# Dependency scanning
npm audit

# Automatic scan of a running website
docker run -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:4200
```

---

## Personal Data (GDPR)

FOV stores an email address, a username, a hashed password and an optional profile (text and images). Chat messages and videos are not kept.

| Right | State |
| :--- | :--- |
| Read and correct your data | Profile page |
| Delete your account | Profile page, or `DELETE /api/users/me` |
| Export your data | Not available yet |

---

## Reporting Security Issues

Open an issue on the [`web-fov` repository](https://github.com/Flexible-Output-View/web-fov/issues/new/choose).

Issues are public: do not include passwords, stream keys or personal data.

Include:
- Description of vulnerability
- Steps to reproduce
- Potential impact
- Suggested fix (if any)

**Response time**: We are a student team and work on FOV mainly on Thursdays and Fridays. Expect a first answer on one of these days, as explained in the [Contribution Guidelines](https://flexible-output-view.github.io/documentation-fov/contributing.html#response-time--review-sla).

---

## References

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [Node.js Security Best Practices](https://nodejs.org/en/learn/getting-started/security-best-practices)
- [Express.js Security Best Practices](https://expressjs.com/en/advanced/best-practice-security.html)
- [bcryptjs Documentation](https://www.npmjs.com/package/bcryptjs)
- [JWT Introduction](https://jwt.io/introduction)

---

**Last updated:** December 13, 2026
