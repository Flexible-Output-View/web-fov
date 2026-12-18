# FOV Backend - API Testing

Examples of requests, with the answers of the backend. The complete reference is interactive: open `/api-docs` on a running backend.

```bash
BASE=http://localhost:4000     # backend started with npm run dev
BASE=http://localhost:4200     # website started with Docker Compose
BASE=https://fovapp.live       # public website
```

With Docker Compose, `nginx` only sends `/api` and `/socket.io/` to the backend. `/`, outside `/api`, is the website.

---

## Contents

1. [Status](#status)
2. [Accounts](#accounts)
3. [Own Profile](#own-profile)
4. [Other Users](#other-users)
5. [Categories](#categories)
6. [Live Streams](#live-streams)
7. [Stream Settings](#stream-settings)
8. [Sending a Stream](#sending-a-stream)
9. [Chat](#chat)
10. [Errors](#errors)
11. [Checklist](#checklist)

---

## Status

```bash
curl $BASE/api/health
```

```json
{ "ok": true, "db": "up", "uptimeSeconds": 120 }
```

When PostgreSQL does not answer: `503` and `{ "ok": false, "db": "down" }`.

---

## Accounts

### Register

```bash
curl -X POST $BASE/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"john_doe","email":"john@example.com","password":"secret123"}'
```

`201`:

```json
{
  "token": "<jwt>",
  "user": {
    "id": 2,
    "username": "john_doe",
    "email": "john@example.com",
    "created_at": "2026-12-13T13:38:53.720Z"
  }
}
```

| Field | Rule |
| :--- | :--- |
| `username` | 3 to 30 letters, digits or underscores |
| `email` | Valid address, saved in lowercase |
| `password` | 8 to 72 characters |

`409` if the name or the email is taken: `{ "error": "Username or email already exists" }`.

### Log in

`login` is the username or the email.

```bash
curl -X POST $BASE/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"login":"john_doe","password":"secret123"}'
```

`200`: same answer as the registration. `401` otherwise: `{ "error": "Invalid credentials" }`.

Keep the token for the next requests:

```bash
TOKEN="<jwt>"
```

---

## Own Profile

Every request of this section needs the token.

```bash
# Read
curl $BASE/api/users/me -H "Authorization: Bearer $TOKEN"

# Change
curl -X PUT $BASE/api/users/me -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"bio":"Streaming enthusiast"}'
```

`200` for both:

```json
{
  "id": 2,
  "username": "john_doe",
  "bio": "Streaming enthusiast",
  "avatarUrl": "",
  "bannerUrl": "",
  "followersCount": 0,
  "followingCount": 0,
  "isFollowing": false,
  "email": "john@example.com"
}
```

- `bio`: 300 characters at most.
- `avatarUrl`, `bannerUrl`: an image as a base64 data URL (PNG, JPEG, GIF or WebP, 3 MB at most), or `""` to remove it. Links to other websites are refused.

```bash
# Change the password → {"ok":true}, or 401 "Current password is incorrect"
curl -X PUT $BASE/api/users/me/password -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"secret123","newPassword":"new-secret-123"}'

# List the users you follow
curl $BASE/api/users/me/following -H "Authorization: Bearer $TOKEN"

# Delete the account → {"ok":true}
curl -X DELETE $BASE/api/users/me -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"password":"new-secret-123"}'
```

---

## Other Users

```bash
# Search by name (50 characters at most)
curl "$BASE/api/users?q=john"
```

```json
[{ "username": "john_doe", "avatarUrl": "" }]
```

```bash
# Public profile, by username
curl $BASE/api/users/john_doe
```

The answer has the same fields as your own profile, without the email. `isFollowing` is `true` when the request has the token of a user who follows this profile. `404` for an unknown name: `{ "error": "User not found" }`.

```bash
# Follow, then unfollow
curl -X POST   $BASE/api/users/jane_smith/follow -H "Authorization: Bearer $TOKEN"
curl -X DELETE $BASE/api/users/jane_smith/follow -H "Authorization: Bearer $TOKEN"
```

```json
{ "following": true, "followersCount": 1 }
```

---

## Categories

```bash
curl $BASE/api/categories
curl $BASE/api/categories/1
```

```json
{
  "id": 1,
  "name": "League of Legends",
  "viewers": 125000,
  "image_url": "assets/category/leagues-of-legends.png"
}
```

The categories come from `fovwebdb.sql`. The API cannot create or change them.

`GET /api/twitch/top-categories` returns the most watched categories of Twitch. It needs `TWITCH_ID` and `TWITCH_SECRET`, and answers `500` without them.

---

## Live Streams

```bash
curl $BASE/api/streams/available        # every public live stream
curl $BASE/api/streams/john_doe/live    # one live stream, by username
```

Example with one video track and one audio track:

```json
[
  {
    "streamId": "john_doe",
    "trackCount": 2,
    "tracks": [
      {
        "trackId": "v:0",
        "name": "Video 0",
        "videoUrl": "http://localhost:4000/api/hls/u2/0/playlist.m3u8",
        "isVideo": true,
        "isAudio": false
      },
      {
        "trackId": "a:0",
        "name": "Audio 0",
        "videoUrl": "http://localhost:4000/api/hls/u2/0/playlist.m3u8",
        "isVideo": false,
        "isAudio": true
      }
    ],
    "title": "john_doe",
    "description": "",
    "visibility": "public",
    "category": "",
    "viewers": 0,
    "streamer": "john_doe",
    "streamerUsername": "john_doe",
    "avatarUrl": "",
    "thumbnailUrl": ""
  }
]
```

`[]` means that nobody is live. `/live` returns one object of the same form, or `404`. A private stream needs the token of its owner.

The video track and the audio track with the same number share one playlist:

```bash
curl $BASE/api/hls/u2/0/playlist.m3u8
```

```
#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-INDEPENDENT-SEGMENTS
#EXTINF:2.000000,
#EXT-X-PROGRAM-DATE-TIME:2026-12-13T14:40:05.218+0100
seg00000.ts
```

> The video files are public for anyone who has their address, even for a private stream.

`GET /api/streams`, `GET /api/streams/:id` and `GET /api/streams/:id/hls` belong to an older version and do not describe the live streams.

### Viewer count

The player sends a heartbeat while a viewer watches, and a message when they leave. `visitorId` is a random id made by the browser.

```bash
curl -X POST $BASE/api/streams/john_doe/viewers/heartbeat \
  -H "Content-Type: application/json" -d '{"visitorId":"9b2f6c1e-3d47-4a58-8f0b-2c7d1e5a9f30"}'
```

---

## Stream Settings

`GET` and `PUT /api/streams/me`, the stream key and its rotation are described in [STREAM-CONFIGURATION-API.md](https://github.com/Flexible-Output-View/web-fov/blob/dev/DOCUMENTS/STREAM-CONFIGURATION-API.md).

```bash
curl $BASE/api/streams/me -H "Authorization: Bearer $TOKEN"
```

---

## Sending a Stream

FOV Software sends these requests by itself. To test without it, see [Send a Test Stream](DEVELOPMENT.md#send-a-test-stream).

```bash
KEY="fov_..."     # your stream key

curl -X POST $BASE/api/ffmpeg/register \
  -H "Content-Type: application/json" \
  -d "{\"streamId\":\"$KEY\",\"tracks\":2,\"audioTracks\":2}"
```

```json
{
  "status": "registered",
  "streamId": "u2",
  "tracksV": 2,
  "tracksA": 2,
  "srtUrl": "srt://127.0.0.1:9999?mode=caller&connect_timeout=15000&latency=4000000&...",
  "hlsUrl": "/api/hls/u2/0/playlist.m3u8"
}
```

| Status | Reason |
| :--- | :--- |
| `400` | Wrong number of tracks |
| `401` | `Invalid stream key`: missing, badly formed, unknown or replaced |
| `409` | `StreamId already registered`: this user is already live |

```bash
# Stop
curl -X POST $BASE/api/ffmpeg/stop \
  -H "Content-Type: application/json" -d "{\"streamId\":\"$KEY\"}"

# Streams being received
curl $BASE/api/ffmpeg/status
```

---

## Chat

The website uses Socket.IO (`join-stream`, `send-message`, `chat-message`). The API can also send a message:

```bash
curl -X POST $BASE/api/chat/john_doe -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"message":"Hello!"}'
```

`201` with the message. 500 characters at most.

---

## Errors

| Status | Meaning | Example |
| :--- | :--- | :--- |
| `400` | Invalid value | `{ "errors": { "email": "A valid email is required" } }` or `{ "error": "Invalid stream id" }` |
| `401` | Not logged in | `{ "error": "Authentication required" }` |
| `404` | Not found | `{ "error": "Stream not found" }` |
| `409` | Already exists | `{ "error": "Username or email already exists" }` |
| `413` | Body too large | Limits: 100 KB, or 9 MB for `PUT /api/users/me` and `PUT /api/streams/me` |
| `429` | Too many requests | `{ "error": "Too many requests, please try again later" }` |
| `500` | Unexpected error | `{ "error": "Internal Server Error" }` |
| `503` | PostgreSQL is unreachable | `{ "error": "Database unavailable" }` |

An address that does not exist answers `404` with a short HTML page. The rules of each field are in [Input Validation and Error Handling](https://flexible-output-view.github.io/documentation-fov/input_validation.html).

---

## Checklist

After a change in the API:

- [ ] `npm test` and `npm run lint` pass
- [ ] Register, log in and read your own profile
- [ ] The same request without a token answers `401`
- [ ] A missing or too long value answers `400`
- [ ] Send a test stream: it appears in `/api/streams/available` with all its tracks
- [ ] An `unlisted` stream is not in `/available`, but its direct link works
- [ ] A `private` stream answers `404` without the token of its owner
- [ ] `/api-docs` describes the change

---

**Last updated:** December 13, 2026
