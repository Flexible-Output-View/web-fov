#!/usr/bin/env python3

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
STREAM_DETAIL_MAX_WAIT: float = 60.0


def http_json(
    url: str,
    method: str = "GET",
    payload: Optional[Dict[str, Any]] = None,
    token: Optional[str] = None,
    timeout: float = 5.0,
) -> Tuple[int, Any]:
    headers = {"Accept": "application/json"}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"

    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        try:
            parsed = json.loads(raw) if raw else None
        except Exception:
            parsed = raw
        return e.code, parsed


def http_text(url: str, timeout: float = 5.0) -> Tuple[int, str]:
    req = urllib.request.Request(url, headers={"Accept": "*/*"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", errors="ignore")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="ignore")


def tail_log(filename: str = "obs-stdout.log", lines: int = 50) -> None:
    paths_to_check = [filename, f"../{filename}", f"web-fov/{filename}"]
    log_path: Optional[str] = None
    for p in paths_to_check:
        if os.path.exists(p):
            log_path = p
            break

    if log_path:
        print(f"=== Last {lines} lines of {log_path} ===")
        try:
            with open(log_path, "r", encoding="utf-8", errors="ignore") as f:
                for line in f.readlines()[-lines:]:
                    print(line, end="")
        except Exception as e:
            print(f"Could not read {log_path}: {e}")
    else:
        print(f"Log file '{filename}' not found.")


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
    print("\n--- Running Extended API & Feature Checks ---")

    # 1. Protected endpoint rejects unauthenticated requests with 401
    unauth_code, _ = http_json(f"{API_BASE}/streams/me")
    if unauth_code != 401:
        raise AssertionError(f"Expected 401 for unauthenticated GET /streams/me, got {unauth_code}")
    print("[PASS] Unauthenticated GET /streams/me returns 401")

    # 2. Login and verify /users/me and /users/{username}
    login_code, login_data = http_json(
        f"{API_BASE}/auth/login",
        method="POST",
        payload={"login": EXPECTED_USERNAME, "password": EXPECTED_PASSWORD},
    )
    if login_code != 200 or not isinstance(login_data, dict) or not login_data.get("token"):
        raise AssertionError(f"Login failed: HTTP {login_code}, payload={login_data}")
    token = str(login_data["token"])
    print("[PASS] Authenticated login succeeded")

    me_code, me_data = http_json(f"{API_BASE}/users/me", token=token)
    if me_code != 200 or not isinstance(me_data, dict):
        raise AssertionError(f"GET /users/me failed: HTTP {me_code}")
    if me_data.get("username") != EXPECTED_USERNAME:
        raise AssertionError(f"Expected username {EXPECTED_USERNAME}, got {me_data.get('username')}")
    user_id = me_data.get("id")
    print("[PASS] GET /users/me returned expected user")

    pub_code, pub_data = http_json(f"{API_BASE}/users/{urllib.parse.quote(EXPECTED_USERNAME)}")
    if pub_code != 200 or not isinstance(pub_data, dict):
        raise AssertionError(f"GET /users/{EXPECTED_USERNAME} failed: HTTP {pub_code}")
    if pub_data.get("bio") != EXPECTED_BIO:
        raise AssertionError(f"Expected bio '{EXPECTED_BIO}', got '{pub_data.get('bio')}'")
    print("[PASS] Public profile bio matches expected value")

    # 3. User search returns TestStreamer
    search_code, search_data = http_json(f"{API_BASE}/users?q={urllib.parse.quote(EXPECTED_USERNAME[:4])}")
    if search_code != 200 or not isinstance(search_data, list):
        raise AssertionError(f"GET /users search failed: HTTP {search_code}")
    if not any(u.get("username") == EXPECTED_USERNAME for u in search_data if isinstance(u, dict)):
        raise AssertionError(f"Search did not include {EXPECTED_USERNAME}: {search_data}")
    print("[PASS] User search endpoint includes test user")

    # 4. Categories endpoint responds with list
    cat_code, cat_data = http_json(f"{API_BASE}/categories")
    if cat_code != 200 or not isinstance(cat_data, list):
        raise AssertionError(f"GET /categories failed: HTTP {cat_code}")
    print(f"[PASS] GET /categories returned {len(cat_data)} categories")

    # 5. Stream detail & /live lookup (retry up to 60s while stream/HLS initializes)
    stream_id = str(target_stream.get("streamId", ""))
    if not stream_id:
        raise AssertionError("Target stream missing streamId")

    candidate_ids: List[str] = [stream_id]
    if user_id is not None:
        for cand in (f"u{user_id}", str(user_id)):
            if cand not in candidate_ids:
                candidate_ids.append(cand)

    detail_deadline = time.time() + STREAM_DETAIL_MAX_WAIT
    matched_id: Optional[str] = None
    last_detail_code = 0
    while time.time() < detail_deadline and matched_id is None:
        for cand in candidate_ids:
            code, data = http_json(f"{API_BASE}/streams/{urllib.parse.quote(cand)}")
            last_detail_code = code
            if code == 200 and isinstance(data, dict):
                matched_id = cand
                break
        if matched_id is None:
            time.sleep(1.0)

    if matched_id is None:
        raise AssertionError(
            f"GET /streams/<id> for candidates {candidate_ids} failed after {STREAM_DETAIL_MAX_WAIT:.0f}s "
            f"(last HTTP {last_detail_code})"
        )
    print(f"[PASS] Stream detail endpoint returned live stream via id='{matched_id}'")

    live_code, live_data = http_json(f"{API_BASE}/streams/{urllib.parse.quote(stream_id)}/live", token=token)
    if live_code != 200 or not isinstance(live_data, dict):
        raise AssertionError(f"GET /streams/{stream_id}/live failed: HTTP {live_code}, payload={live_data}")
    print("[PASS] Stream /live lookup endpoint returned live stream")

    # 6. HLS playlist availability
    playlist_url = resolve_playlist_url(target_stream)
    if not playlist_url:
        raise AssertionError("Could not determine HLS playlist URL from stream tracks")

    hls_deadline = time.time() + 30.0
    hls_ok = False
    last_hls_status = 0
    last_hls_body = ""
    while time.time() < hls_deadline:
        status, body = http_text(playlist_url)
        last_hls_status = status
        last_hls_body = body
        if status == 200 and "#EXTM3U" in body:
            hls_ok = True
            break
        time.sleep(1.0)

    if not hls_ok:
        raise AssertionError(
            f"HLS playlist not ready at {playlist_url} (last status={last_hls_status}, body={last_hls_body[:200]})"
        )
    print(f"[PASS] HLS playlist verified (#EXTM3U) at {playlist_url}")

    # 7. Viewer heartbeat & leave presence lifecycle
    visitor_id = "e2e-integration-visitor-1"
    hb_code, hb_data = http_json(
        f"{API_BASE}/streams/{urllib.parse.quote(stream_id)}/viewers/heartbeat",
        method="POST",
        payload={"visitorId": visitor_id},
        token=token,
    )
    if hb_code != 200 or not isinstance(hb_data, dict) or int(hb_data.get("total", 0)) < 1:
        raise AssertionError(f"Viewer heartbeat failed: HTTP {hb_code}, payload={hb_data}")
    print(f"[PASS] Viewer heartbeat registered viewer (total={hb_data.get('total')})")

    leave_code, _ = http_json(
        f"{API_BASE}/streams/{urllib.parse.quote(stream_id)}/viewers/leave",
        method="POST",
        payload={"visitorId": visitor_id},
    )
    if leave_code not in (200, 204):
        raise AssertionError(f"Viewer leave failed: HTTP {leave_code}")
    print("[PASS] Viewer leave endpoint succeeded")

    # 8. FFmpeg status endpoint responds cleanly
    ff_code, ff_data = http_json(f"{API_BASE}/ffmpeg/status")
    if ff_code != 200 or ff_data is None:
        raise AssertionError(f"GET /ffmpeg/status failed: HTTP {ff_code}")
    print("[PASS] GET /ffmpeg/status returned status payload")


def main() -> None:
    print(f"Waiting for live stream with 2 video and 2 audio tracks in {AVAILABLE_STREAMS_URL}...")
    last_response: Optional[ApiResponse] = None
    target_stream: Optional[Stream] = None

    for count in range(MAX_RETRIES + 1):
        code, parsed = http_json(AVAILABLE_STREAMS_URL)
        last_response = parsed if (code == 200 and isinstance(parsed, list)) else None

        stream_count = len(last_response) if last_response else 0
        target_stream = None

        if last_response:
            for stream in last_response:
                if stream.get("streamId") == "FOVDemo":
                    continue

                v_count = sum(1 for t in stream.get("tracks", []) if t.get("isVideo") is True)
                a_count = sum(1 for t in stream.get("tracks", []) if t.get("isAudio") is True)
                if v_count == 2 and a_count == 2:
                    target_stream = stream
                    break

        video_count = sum(1 for t in target_stream["tracks"] if t.get("isVideo") is True) if target_stream else 0
        audio_count = sum(1 for t in target_stream["tracks"] if t.get("isAudio") is True) if target_stream else 0
        stream_title = target_stream.get("title", "") if target_stream else ""
        stream_desc = target_stream.get("description", "") if target_stream else ""
        target_found = target_stream is not None

        if count % 5 == 0 or stream_count > 0:
            print(
                f"[{count}/{MAX_RETRIES}s] Total Streams: {stream_count} | Target Found: {int(target_found)} "
                f"| Video: {video_count} | Audio: {audio_count}"
            )

        if target_found and target_stream is not None and video_count == 2 and audio_count == 2:
            title_matches = stream_title == EXPECTED_TITLE
            desc_matches = stream_desc == EXPECTED_DESC

            print("Stream successfully verified with 2 video and 2 audio tracks!")
            print(f"Verified Title: '{stream_title}' (Expected: '{EXPECTED_TITLE}') -> Match: {title_matches}")
            print(f"Verified Description: '{stream_desc}' (Expected: '{EXPECTED_DESC}') -> Match: {desc_matches}")

            if not (title_matches and desc_matches):
                print("ERROR: Stream metadata (title or description) did not match expected values!")
                print(json.dumps(last_response, indent=2))
                sys.exit(1)

            try:
                run_api_checks(target_stream)
            except AssertionError as err:
                print(f"ERROR: Extended integration check failed: {err}")
                print(json.dumps(last_response, indent=2))
                tail_log("obs-stdout.log", 50)
                sys.exit(1)

            print("\nAll E2E integration checks passed!")
            sys.exit(0)

        if count < MAX_RETRIES:
            time.sleep(INTERVAL)

    print(f"ERROR: Stream with required tracks and metadata was not detected after {MAX_RETRIES} seconds.")
    if last_response is not None:
        print(json.dumps(last_response, indent=2))
    tail_log("obs-stdout.log", 50)
    sys.exit(1)


if __name__ == "__main__":
    main()
