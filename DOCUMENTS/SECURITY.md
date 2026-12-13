# FOV Backend - Security Policy

## Overview

This document outlines security practices, vulnerabilities, and the roadmap for securing the FOV Backend. **Current Status: Beta - Security hardening in progress.**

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
- HTTP request logging (Morgan)
- Error logs on one line, without request bodies or stream keys (debt item D21 fixed; the central handler in `src/middleware/errorHandler.js` never logs the raw error object)

### ⚠️ Partially Implemented
- Invalid values: a few of them answer 500 instead of 400 or 404 ([debt item D24](https://flexible-output-view.github.io/documentation-fov/code_quality.html#3-technical-debt-log))
- HTTPS: the HSTS header is sent, but TLS itself depends on the reverse proxy placed in front of `nginx`

### ❌ NOT Implemented
- CORS strict allowlist (the API accepts requests from any website)

---

## Vulnerability Assessment

### High Risk 🔴

#### 1. Passwords and Stream Keys in the Logs
**Impact**: Anyone who can read the server logs can read a password sent in a malformed request
**Fixed** (debt item D21): malformed requests are logged on one line without the body, the stream key is no longer logged on stop, and 5xx answers send a generic message (`src/middleware/errorHandler.js`). When PostgreSQL is unreachable, DB-backed routes answer `503 Database unavailable` while HLS playback keeps running (debt item D19, `pool.on('error')` in `src/db.js`)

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
**Remaining**: A few invalid values still answer 500 (debt item D24)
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
**Fix**: Whitelist specific origins in production
```javascript
app.use(cors({
    origin: process.env.CORS_ORIGIN || ['https://yourdomain.com'],
    credentials: true
}));
```

---

## Security Best Practices

### 1. Database Credentials

**✅ DO:**
- Store in environment variables
- Use different credentials for dev/prod
- Rotate passwords quarterly
- Use managed database (AWS RDS) when possible

**❌ DON'T:**
- Hardcode credentials in code
- Commit `.env` files
- Use default Postgres password
- Share database password in Slack/email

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

**DO log:**
- Authentication attempts (success/failure)
- Failed validation attempts
- Database errors (generic)
- Security-sensitive operations

**DON'T log:**
- Passwords
- API keys
- Personal data
- Sensitive database content

### 5. Secrets Management

**Development:**
- `.env` file locally (never commit)
- `.env.example` as template

**Production:**
- AWS Secrets Manager
- Docker Secrets (if using Swarm)
- Environment variables from CI/CD

**Example:**
```bash
# AWS Secrets Manager
aws secretsmanager create-secret \
  --name fov/db/password \
  --secret-string "securepassword123"

# Retrieve in app
const secret = aws.secretsmanager.getSecretValue({SecretId: 'fov/db/password'});
```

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
        proxy_pass http://backend:4000;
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

### Data Breach Protocol

1. **Detect**: Monitor logs, alerts for suspicious activity
2. **Contain**: Disable affected accounts, revoke tokens
3. **Investigate**: Review logs, identify scope
4. **Remediate**: Patch vulnerability, force password resets
5. **Communicate**: Notify users, regulatory bodies (if required)
6. **Document**: Post-mortem, process improvements

### Example Response:

```
Breach Detected: Unauthorized database access on 2024-04-15 10:30 UTC
├─ Impact: All user data exposed (names, usernames, created_at only - no passwords)
├─ Scope: ~500 user records
├─ Response:
│  ├─ Disabled public API endpoints (2 hours)
│  ├─ Rotated database credentials
│  ├─ Reviewed container logs for other access
│  ├─ Deployed security patch
│  └─ Notified users via email
└─ Root Cause: Unsecured admin debugging endpoint
   Future: Remove debug endpoints in production
```

---

## Security Headers

**On the API** (`securityHeaders()` in `src/middleware/security.js`): `helmet`, with a `Content-Security-Policy` that blocks everything (`default-src 'none'`), except on the Swagger pages.

**On the website** (`nginx.conf.template`): `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security` and `Cross-Origin-Opener-Policy`.

---

## Penetration Testing Checklist

### To Do Before v1.0.0

- [ ] OWASP Top 10 review
- [ ] SQL injection testing
- [ ] XSS testing (if web interface)
- [ ] Authentication bypass attempts
- [ ] Rate limiting testing
- [ ] CORS misconfiguration review
- [ ] API parameter fuzzing
- [ ] Secrets exposure scan (git history)
- [ ] Dependencies vulnerability scan
- [ ] Load testing (DoS resistance)

### Tools

```bash
# Dependency scanning
npm audit

# OWASP ZAP
docker run -t owasp/zap2docker-stable zap-baseline.py -t http://localhost:4000

# Burp Suite (manual testing)
# - Download: https://portswigger.net/burp

# git-secrets (prevent credentials in commits)
brew install git-secrets
git secrets --install
```

---

## Compliance & Standards

### GDPR (if European users)
- ✅ Environment variable protection
- ❌ Data export endpoint (TODO)
- ✅ Account deletion (`DELETE /api/users/me`)
- ❌ Consent management (TODO)

### PCI DSS (if handling payments - future)
- Encryption at rest and in transit
- Access controls with authentication
- Regular security testing
- Vulnerability management

### SOC 2 Type II (if enterprise)
- Audit logging
- Access controls
- Change management
- Incident response

---

## Roadmap


---

## Reporting Security Issues

Open an issue on the [`web-fov` repository](https://github.com/Flexible-Output-View/web-fov/issues/new/choose).

Issues are public: do not include passwords, stream keys or personal data.

Include:
- Description of vulnerability
- Steps to reproduce
- Potential impact
- Suggested fix (if any)

**Response time**: Within 48 hours

---

## References

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [Node.js Security Checklist](https://blog.risingstack.com/node-js-security-checklist/)
- [Express.js Security Best Practices](https://expressjs.com/en/advanced/best-practice-security.html)
- [bcrypt Documentation](https://www.npmjs.com/package/bcrypt)
- [JWT Introduction](https://jwt.io/introduction)

---

**Document Version**: 1.2  
**Last Updated**: December 2026 
**Status**: Active Review Required Before Production
