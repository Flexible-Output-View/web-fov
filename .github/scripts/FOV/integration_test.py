#!/usr/bin/env python3

import datetime
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple, TypedDict


class Track(TypedDict, total=False):
    trackId: str
    name: str
    videoUrl: str
    isVideo: bool
    isAudio: bool


class Stream(TypedDict, total=False):
    streamId: str
    trackCount: int
    tracks: List[Track]
    title: str
    description: str
    visibility: str
    category: str
    viewers: int
    streamer: str
    streamerUsername: Optional[str]
    avatarUrl: str
    thumbnailUrl: str


ApiResponse = List[Stream]

_raw_api_base = os.getenv("FOV_INTEGRATION_TEST_SERVER", "http://localhost:4000/api").strip().rstrip("/")
API_BASE: str = _raw_api_base if _raw_api_base.endswith("/api") else f"{_raw_api_base}/api"
AVAILABLE_STREAMS_URL: str = f"{API_BASE}/streams/available"

EXPECTED_USERNAME: str = os.getenv("FOV_TEST_USERNAME", "TestStreamer")
EXPECTED_PASSWORD: str = os.getenv("FOV_TEST_PASSWORD", "SecurePassword123!")
EXPECTED_TITLE: str = os.getenv("FOV_TEST_STREAM_TITLE", "Automated E2E Integration Test Stream")
EXPECTED_DESC: str = os.getenv(
    "FOV_TEST_STREAM_DESC",
    "Testing multi-track streaming, titles, descriptions, and authentication.",
)
EXPECTED_BIO: str = os.getenv("FOV_TEST_STREAM_BIO", "Automated E2E test streamer account for FOV.")

MAX_RETRIES: int = 180
INTERVAL: float = 1.0
STREAM_LIVE_MAX_WAIT: float = 60.0
HLS_READY_MAX_WAIT: float = 30.0


def ts() -> str:
    return datetime.datetime.now().strftime("%H:%M:%S.%f")[:-3]


def log_info(msg: str) -> None:
    print(f"[{ts()}] {msg}", flush=True)


def log_pass(msg: str) -> None:
    print(f"[{ts()}] [PASS] {msg}", flush=True)


def log_warn(msg: str) -> None:
    print(f"[{ts()}] [WARN] {msg}", flush=True)


def log_error(msg: str) -> None:
    print(f"[{ts()}] [ERROR] {msg}", flush=True)


def sanitize_value(value: Any) -> Any:
    if isinstance(value, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in value.items():
            if k in ("token", "streamKey") and isinstance(v, str) and len(v) > 12:
                cleaned[k] = f"{v[:8]}...<{len(v)} chars>"
            elif k in ("avatarUrl", "thumbnailUrl", "bannerUrl") and isinstance(v, str) and len(v) > 120:
                cleaned[k] = f"{v[:60]}...<{len(v)} chars>"
            else:
                cleaned[k] = sanitize_value(v)
        return cleaned
    if isinstance(value, list):
        return [sanitize_value(item) for item in value]
    return value


def format_preview(value: Any, limit: int = 400) -> str:
    sanitized = sanitize_value(value)
    try:
        text = sanitized if isinstance(sanitized, str) else json.dumps(sanitized, ensure_ascii=False)
    except Exception:
        text = repr(sanitized)
    if len(text) > limit:
        return f"{text[:limit]}... ({len(text)} chars total)"
    return text


def sanitize_streams_for_log(streams: Optional[ApiResponse]) -> Any:
    if not streams:
        return streams
    return sanitize_value(streams)


def http_json(
    url: str,
    method: str = "GET",
    payload: Optional[Dict[str, Any]] = None,
    token: Optional[str] = None,
    timeout: float = 5.0,
    log_response: bool = True,
    preview_limit: int = 350,
) -> Tuple[int, Any]:
    headers = {"Accept": "application/json"}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"

    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    start = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            elapsed_ms = (time.monotonic() - start) * 1000
            raw = resp.read().decode("utf-8", errors="ignore")
            parsed = json.loads(raw) if raw else None
            if log_response:
                log_info(
                    f"HTTP {method} {url} -> {resp.status} ({elapsed_ms:.0f}ms) "
                    f"response={format_preview(parsed, preview_limit)}"
                )
            else:
                log_info(f"HTTP {method} {url} -> {resp.status} ({elapsed_ms:.0f}ms)")
            return resp.status, parsed
    except urllib.error.HTTPError as e:
        elapsed_ms = (time.monotonic() - start) * 1000
        raw = e.read().decode("utf-8", errors="ignore")
        try:
            parsed: Any = json.loads(raw) if raw else None
        except Exception:
            parsed = raw
        log_warn(f"HTTP {method} {url} -> {e.code} ({elapsed_ms:.0f}ms) body={format_preview(parsed, 250)}")
        return e.code, parsed
    except Exception as e:
        elapsed_ms = (time.monotonic() - start) * 1000
        log_warn(f"HTTP {method} {url} -> transport error after {elapsed_ms:.0f}ms: {type(e).__name__}: {e}")
        return 0, {"error": str(e)}


def http_text(
    url: str,
    timeout: float = 5.0,
    quiet_404: bool = False,
    log_response: bool = True,
    preview_limit: int = 300,
) -> Tuple[int, str]:
    req = urllib.request.Request(url, headers={"Accept": "*/*"}, method="GET")
    start = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            elapsed_ms = (time.monotonic() - start) * 1000
            body = resp.read().decode("utf-8", errors="ignore")
            if log_response:
                log_info(
                    f"HTTP GET {url} -> {resp.status} ({elapsed_ms:.0f}ms, {len(body)} bytes) "
                    f"response={format_preview(body, preview_limit)!r}"
                )
            else:
                log_info(f"HTTP GET {url} -> {resp.status} ({elapsed_ms:.0f}ms, {len(body)} bytes)")
            return resp.status, body
    except urllib.error.HTTPError as e:
        elapsed_ms = (time.monotonic() - start) * 1000
        body = e.read().decode("utf-8", errors="ignore")
        if e.code == 404 and quiet_404:
            log_info(f"HTTP GET {url} -> 404 ({elapsed_ms:.0f}ms, resource not ready yet)")
        else:
            log_warn(f"HTTP GET {url} -> {e.code} ({elapsed_ms:.0f}ms) body={format_preview(body, 200)}")
        return e.code, body
    except Exception as e:
        elapsed_ms = (time.monotonic() - start) * 1000
        err_msg = f"{type(e).__name__}: {e}"
        log_warn(f"HTTP GET {url} -> transport error after {elapsed_ms:.0f}ms: {err_msg}")
        return 0, err_msg


def tail_log(filename: str = "obs-stdout.log", lines: int = 50) -> None:
    paths_to_check = [filename, f"../{filename}", f"web-fov/{filename}"]
    log_path: Optional[str] = None
    for p in paths_to_check:
        if os.path.exists(p):
            log_path = p
            break

    if log_path:
        log_info(f"=== Last {lines} lines of {log_path} ===")
        try:
            with open(log_path, "r", encoding="utf-8", errors="ignore") as f:
                for line in f.readlines()[-lines:]:
                    print(line, end="")
        except Exception as e:
            log_warn(f"Could not read {log_path}: {e}")
    else:
        log_warn(f"Log file '{filename}' not found (checked {paths_to_check}).")


def resolve_playlist_url(stream: Stream) -> Optional[str]:
    tracks = stream.get("tracks") or []
    for t in tracks:
        video_url = t.get("videoUrl")
        if isinstance(video_url, str) and video_url.strip():
            if video_url.startswith("http://") or video_url.startswith("https://"):
                return video_url
            if video_url.startswith("/api/"):
                base_root = API_BASE[: -len("/api")]
                return f"{base_root}{video_url}"
            if video_url.startswith("/"):
                return f"{API_BASE}{video_url}"
            return f"{API_BASE}/{video_url.lstrip('/')}"

    stream_id = stream.get("streamId")
    if stream_id and tracks:
        first_track_id = tracks[0].get("trackId") or "0"
        return f"{API_BASE}/hls/{urllib.parse.quote(str(stream_id))}/{urllib.parse.quote(str(first_track_id))}/playlist.m3u8"
    return None


def run_api_checks(target_stream: Stream) -> None:
    log_info("--- Running Extended API & Feature Checks ---")
    log_info(
        f"Target stream summary: streamId={target_stream.get('streamId')!r}, "
        f"streamer={target_stream.get('streamer')!r}, visibility={target_stream.get('visibility')!r}, "
        f"trackCount={target_stream.get('trackCount')}, tracks={target_stream.get('tracks')}"
    )

    # 1. Protected endpoint rejects unauthenticated requests with 401
    unauth_code, unauth_body = http_json(f"{API_BASE}/streams/me")
    if unauth_code != 401:
        raise AssertionError(
            f"Expected 401 for unauthenticated GET /streams/me, got {unauth_code} (body={format_preview(unauth_body)})"
        )
    log_pass(f"Unauthenticated GET /streams/me returned expected 401 (body={format_preview(unauth_body, 200)})")

    # 2. Login and verify /users/me and /users/{username}
    login_code, login_data = http_json(
        f"{API_BASE}/auth/login",
        method="POST",
        payload={"login": EXPECTED_USERNAME, "password": EXPECTED_PASSWORD},
    )
    if login_code != 200 or not isinstance(login_data, dict) or not login_data.get("token"):
        raise AssertionError(f"Login failed: HTTP {login_code}, payload={format_preview(login_data)}")
    token = str(login_data["token"])
    log_pass(f"Authenticated login succeeded for user={EXPECTED_USERNAME!r}")

    me_code, me_data = http_json(f"{API_BASE}/users/me", token=token)
    if me_code != 200 or not isinstance(me_data, dict):
        raise AssertionError(f"GET /users/me failed: HTTP {me_code}, payload={format_preview(me_data)}")
    if me_data.get("username") != EXPECTED_USERNAME:
        raise AssertionError(f"Expected username {EXPECTED_USERNAME!r}, got {me_data.get('username')!r}")
    log_pass(f"GET /users/me returned expected user (id={me_data.get('id')}, username={me_data.get('username')!r})")

    pub_code, pub_data = http_json(f"{API_BASE}/users/{urllib.parse.quote(EXPECTED_USERNAME)}")
    if pub_code != 200 or not isinstance(pub_data, dict):
        raise AssertionError(
            f"GET /users/{EXPECTED_USERNAME} failed: HTTP {pub_code}, payload={format_preview(pub_data)}"
        )
    if pub_data.get("bio") != EXPECTED_BIO:
        raise AssertionError(f"Expected bio {EXPECTED_BIO!r}, got {pub_data.get('bio')!r}")
    log_pass(f"Public profile bio matches expected value (bio={pub_data.get('bio')!r})")

    # 3. User search returns TestStreamer
    search_query = EXPECTED_USERNAME[:4]
    search_code, search_data = http_json(f"{API_BASE}/users?q={urllib.parse.quote(search_query)}")
    if search_code != 200 or not isinstance(search_data, list):
        raise AssertionError(
            f"GET /users?q={search_query} failed: HTTP {search_code}, payload={format_preview(search_data)}"
        )
    if not any(u.get("username") == EXPECTED_USERNAME for u in search_data if isinstance(u, dict)):
        raise AssertionError(
            f"Search for {search_query!r} did not include {EXPECTED_USERNAME!r}: {format_preview(search_data)}"
        )
    log_pass(f"User search endpoint includes {EXPECTED_USERNAME!r} (results={format_preview(search_data, 250)})")

    # 4. Categories endpoint responds with list
    cat_code, cat_data = http_json(f"{API_BASE}/categories")
    if cat_code != 200 or not isinstance(cat_data, list):
        raise AssertionError(f"GET /categories failed: HTTP {cat_code}, payload={format_preview(cat_data)}")
    log_pass(f"GET /categories returned {len(cat_data)} categories: {format_preview(cat_data, 300)}")

    # 5. Live stream lookup via /streams/{streamId}/live (retry up to 60s while stream/HLS initializes)
    stream_id = str(target_stream.get("streamId", ""))
    if not stream_id:
        raise AssertionError(f"Target stream missing streamId: {format_preview(target_stream)}")

    live_url = f"{API_BASE}/streams/{urllib.parse.quote(stream_id)}/live"
    live_deadline = time.monotonic() + STREAM_LIVE_MAX_WAIT
    live_code = 0
    live_data: Any = None
    attempts = 0
    while time.monotonic() < live_deadline:
        attempts += 1
        live_code, live_data = http_json(live_url, token=token)
        if live_code == 200 and isinstance(live_data, dict):
            break
        remaining = max(0.0, live_deadline - time.monotonic())
        if attempts == 1 or attempts % 5 == 0:
            log_info(
                f"Waiting for {live_url} (attempt={attempts}, last HTTP={live_code}, "
                f"remaining={remaining:.1f}s, body={format_preview(live_data, 160)})"
            )
        time.sleep(1.0)

    if live_code != 200 or not isinstance(live_data, dict):
        raise AssertionError(
            f"GET /streams/{stream_id}/live failed after {attempts} attempts ({STREAM_LIVE_MAX_WAIT:.0f}s): "
            f"last HTTP {live_code}, payload={format_preview(live_data)}"
        )
    log_pass(
        f"GET /streams/{stream_id}/live succeeded after {attempts} attempt(s) "
        f"(title={live_data.get('title')!r}, trackCount={live_data.get('trackCount')})"
    )

    # 6. HLS playlist & segment availability
    playlist_url = resolve_playlist_url(target_stream)
    if not playlist_url:
        raise AssertionError(f"Could not determine HLS playlist URL from stream tracks: {target_stream.get('tracks')}")

    log_info(f"Checking HLS playlist availability at {playlist_url} (timeout={HLS_READY_MAX_WAIT:.0f}s)...")
    hls_deadline = time.monotonic() + HLS_READY_MAX_WAIT
    hls_ok = False
    last_hls_status = 0
    last_hls_body = ""
    hls_attempts = 0
    while time.monotonic() < hls_deadline:
        hls_attempts += 1
        status, body = http_text(playlist_url, quiet_404=True, log_response=False)
        last_hls_status = status
        last_hls_body = body
        has_header = "#EXTM3U" in body
        has_segment = any(
            line.strip() and not line.strip().startswith("#") and ".ts" in line
            for line in body.splitlines()
        )
        if status == 200 and has_header and has_segment:
            log_info(f"HLS playlist ready response: {format_preview(body, 400)!r}")
            hls_ok = True
            break
        if status == 200 and (hls_attempts == 1 or hls_attempts % 5 == 0):
            log_info(
                f"Playlist returned 200 but not yet populated (attempt={hls_attempts}, "
                f"has_header={has_header}, has_segment={has_segment}, preview={format_preview(body, 140)})"
            )
        time.sleep(1.0)

    if not hls_ok:
        raise AssertionError(
            f"HLS playlist not ready at {playlist_url} after {hls_attempts} attempt(s) "
            f"(last status={last_hls_status}, body={format_preview(last_hls_body, 250)})"
        )
    log_pass(f"HLS playlist & segments verified at {playlist_url} after {hls_attempts} attempt(s)")

    # 7. Viewer heartbeat & leave presence lifecycle
    visitor_id = "e2e-integration-visitor-1"
    hb_code, hb_data = http_json(
        f"{API_BASE}/streams/{urllib.parse.quote(stream_id)}/viewers/heartbeat",
        method="POST",
        payload={"visitorId": visitor_id},
        token=token,
    )
    if hb_code != 200 or not isinstance(hb_data, dict) or int(hb_data.get("total", 0)) < 1:
        raise AssertionError(f"Viewer heartbeat failed: HTTP {hb_code}, payload={format_preview(hb_data)}")
    log_pass(f"Viewer heartbeat registered viewer (counts={format_preview(hb_data, 200)})")

    leave_code, leave_data = http_json(
        f"{API_BASE}/streams/{urllib.parse.quote(stream_id)}/viewers/leave",
        method="POST",
        payload={"visitorId": visitor_id},
    )
    if leave_code not in (200, 204):
        raise AssertionError(f"Viewer leave failed: HTTP {leave_code}, payload={format_preview(leave_data)}")
    log_pass(f"Viewer leave endpoint succeeded (HTTP {leave_code}, body={format_preview(leave_data, 150)})")

    # 8. FFmpeg status endpoint responds cleanly
    ff_code, ff_data = http_json(f"{API_BASE}/ffmpeg/status")
    if ff_code != 200 or ff_data is None:
        raise AssertionError(f"GET /ffmpeg/status failed: HTTP {ff_code}, payload={format_preview(ff_data)}")
    log_pass(f"GET /ffmpeg/status returned status payload: {format_preview(ff_data, 350)}")


def main() -> None:
    log_info(
        f"Starting E2E test against API_BASE={API_BASE!r}, user={EXPECTED_USERNAME!r}, "
        f"expectedTitle={EXPECTED_TITLE!r}"
    )
    log_info(f"Waiting up to {MAX_RETRIES}s for live stream with 2 video and 2 audio tracks in {AVAILABLE_STREAMS_URL}...")

    last_response: Optional[ApiResponse] = None
    target_stream: Optional[Stream] = None

    for count in range(MAX_RETRIES + 1):
        code, parsed = http_json(AVAILABLE_STREAMS_URL, log_response=False)
        if code == 200 and isinstance(parsed, list):
            last_response = parsed
        else:
            log_warn(f"Unexpected response from {AVAILABLE_STREAMS_URL}: HTTP {code}, body={format_preview(parsed, 200)}")

        stream_count = len(last_response) if last_response is not None else 0
        target_stream = None
        seen_streams_summary: List[str] = []

        if last_response:
            for stream in last_response:
                sid = str(stream.get("streamId", "<unknown>"))
                tracks = stream.get("tracks", [])
                v_count = sum(1 for t in tracks if t.get("isVideo") is True)
                a_count = sum(1 for t in tracks if t.get("isAudio") is True)
                seen_streams_summary.append(f"{sid}(v={v_count},a={a_count})")

                if sid == "FOVDemo":
                    continue

                if v_count == 2 and a_count == 2 and target_stream is None:
                    target_stream = stream

        video_count = sum(1 for t in target_stream["tracks"] if t.get("isVideo") is True) if target_stream else 0
        audio_count = sum(1 for t in target_stream["tracks"] if t.get("isAudio") is True) if target_stream else 0
        stream_title = target_stream.get("title", "") if target_stream else ""
        stream_desc = target_stream.get("description", "") if target_stream else ""
        target_found = target_stream is not None

        if count % 5 == 0 or stream_count > 0 or target_found:
            log_info(
                f"[{count}/{MAX_RETRIES}s] Total Streams: {stream_count} | Target Found: {int(target_found)} "
                f"| Video: {video_count} | Audio: {audio_count} | Streams: [{', '.join(seen_streams_summary)}]"
            )

        if target_found and target_stream is not None and video_count == 2 and audio_count == 2:
            log_info(f"Matched target stream response: {format_preview(target_stream, 450)}")
            title_matches = stream_title == EXPECTED_TITLE
            desc_matches = stream_desc == EXPECTED_DESC

            log_pass("Stream successfully verified with 2 video and 2 audio tracks!")
            log_info(f"Verified Title: {stream_title!r} (Expected: {EXPECTED_TITLE!r}) -> Match: {title_matches}")
            log_info(f"Verified Description: {stream_desc!r} (Expected: {EXPECTED_DESC!r}) -> Match: {desc_matches}")

            if not (title_matches and desc_matches):
                log_error("Stream metadata (title or description) did not match expected values!")
                print(json.dumps(sanitize_streams_for_log(last_response), indent=2), flush=True)
                tail_log("obs-stdout.log", 50)
                sys.exit(1)

            try:
                run_api_checks(target_stream)
            except AssertionError as err:
                log_error(f"Extended integration check failed: {err}")
                print(json.dumps(sanitize_streams_for_log(last_response), indent=2), flush=True)
                tail_log("obs-stdout.log", 50)
                sys.exit(1)

            log_pass("All E2E integration checks passed!")
            sys.exit(0)

        if count < MAX_RETRIES:
            time.sleep(INTERVAL)

    log_error(f"Stream with required tracks and metadata was not detected after {MAX_RETRIES} seconds.")
    if last_response is not None:
        print(json.dumps(sanitize_streams_for_log(last_response), indent=2), flush=True)
    tail_log("obs-stdout.log", 50)
    sys.exit(1)


if __name__ == "__main__":
    main()
