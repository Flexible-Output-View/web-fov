# FOV Backend - Diagrams

The flows of the backend, in pictures. The explanations are in [Architecture](ARCHITECTURE.md).

---

## Services (Docker Compose)

```
                    Browser                         FOV Software
                       │                                 │
                       │ HTTP, port 4200                 │ SRT, UDP 9999-10010
                       ▼                                 │
                 ┌───────────┐                           │
                 │   nginx   │                           │
                 └──┬─────┬──┘                           │
  /api, /socket.io/ │     │ everything else              │
                    ▼     ▼                              │
           ┌──────────┐ ┌──────────┐                     │
           │ backend  │ │ frontend │                     │
           │  (4000)  │ │  (4200)  │                     │
           └──┬────▲──┘ └──────────┘                     │
              │    └─────────────────────────────────────┘
              ▼
        ┌────────────┐          ┌────────────────────────────┐
        │   fov-db   │          │ demo: publishes a demo     │
        │ PostgreSQL │          │ stream to the backend      │
        └────────────┘          └────────────────────────────┘
```

---

## A Request

```
Request
   │
   ▼
CORS → request log → security headers → request limits → JSON body
   │                                         │               │
   │                                         ▼               ▼
   │                                        429         400 or 413
   ▼
Route
   ├─ login needed and no valid token ──► 401
   ├─ invalid value ────────────────────► 400
   ├─ nothing found ────────────────────► 404
   ├─ already exists ───────────────────► 409
   ├─ success ──────────────────────────► 200, 201 or 204
   └─ unexpected error → error handler
                            ├─ PostgreSQL unreachable ──► 503 "Database unavailable"
                            └─ anything else ───────────► 500 "Internal Server Error"

The request log writes one line when the answer is sent.
```

---

## A Stream, from the Streamer to the Viewer

```
FOV Software                  Backend                        Browser
     │                           │                              │
     │ POST /api/ffmpeg/register │                              │
     │ (stream key, tracks)      │                              │
     ├──────────────────────────►│ checks the key               │
     │                           │ picks a free SRT port        │
     │                           │ starts FFmpeg                │
     │ SRT address               │                              │
     │◄──────────────────────────┤                              │
     │                           │                              │
     │ video and audio tracks    │                              │
     ├══════════ SRT ═══════════►│ FFmpeg writes                │
     │                           │ hls/u12/0/playlist.m3u8      │
     │                           │ hls/u12/1/playlist.m3u8      │
     │                           │                              │
     │                           │ GET /api/streams/available   │
     │                           │◄─────────────────────────────┤
     │                           │ list of tracks               │
     │                           ├─────────────────────────────►│
     │                           │                              │
     │                           │ GET /api/hls/u12/0/...       │
     │                           │◄─────────────────────────────┤
     │                           │ playlist and segments        │
     │                           ├─────────────────────────────►│ plays every track
     │                           │                              │
     │ POST /api/ffmpeg/stop     │                              │
     ├──────────────────────────►│ stops FFmpeg, deletes files  │
```

Each folder holds the video track and the audio track with the same number. `u12` is the internal id of the streamer. The public address of the page is `/stream/<username>`.

---

## Login

```
Browser                              Backend                     PostgreSQL
   │ POST /api/auth/login               │                             │
   │ {login, password}                  │                             │
   ├───────────────────────────────────►│ finds the user              │
   │                                    ├────────────────────────────►│
   │                                    │◄────────────────────────────┤
   │                                    │ bcrypt compares the password│
   │ 200 {token, user}                  │                             │
   │◄───────────────────────────────────┤                             │
   │                                                                  │
   │ next requests: Authorization: Bearer <token>                     │
```

---

## Chat

```
Viewer A                   Backend                    Viewer B
   │ join-stream              │              join-stream │
   ├─────────────────────────►│◄─────────────────────────┤
   │ send-message             │                          │
   │ (token, text)            │                          │
   ├─────────────────────────►│ checks token, length,    │
   │                          │ number of messages       │
   │ chat-message             │             chat-message │
   │◄─────────────────────────┤─────────────────────────►│

Messages are never saved.
```

---

## From a Commit to the Website

```
Branch → pull request to dev → CI + review → merge into dev
                                                  │
                                  development website is updated
                                                  │
                                                  ▼
                              pull request dev → main → CI + approval
                                                  │
                                                  ▼
                                   fovapp.live is updated
```

The checks are described in [Continuous Integration](https://flexible-output-view.github.io/documentation-fov/docs-web/continuous_integration.html).

---

**Last updated:** December 13, 2026
