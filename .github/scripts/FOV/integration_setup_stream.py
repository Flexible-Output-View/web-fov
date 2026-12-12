#!/usr/bin/env python3
import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, Optional, TypedDict


class AuthUser(TypedDict):
    id: int
    username: str
    email: str
    created_at: str


class AuthResponse(TypedDict):
    token: str
    user: AuthUser


class StreamKeyResponse(TypedDict):
    streamKey: str
    streamId: str
    isLive: bool
    updatedAt: str


_raw_api_base = os.getenv("FOV_INTEGRATION_TEST_SERVER", "http://localhost:4000/api").strip().rstrip("/")
API_BASE: str = _raw_api_base if _raw_api_base.endswith("/api") else f"{_raw_api_base}/api"
USERNAME: str = os.getenv("FOV_TEST_USERNAME", "TestStreamer")
EMAIL: str = os.getenv("FOV_TEST_EMAIL", "teststreamer@integration.local")
PASSWORD: str = os.getenv("FOV_TEST_PASSWORD", "SecurePassword123!")
STREAM_TITLE: str = os.getenv("FOV_TEST_STREAM_TITLE", "Automated E2E Integration Test Stream")
STREAM_DESC: str = os.getenv(
    "FOV_TEST_STREAM_DESC",
    "Testing multi-track streaming, titles, descriptions, and authentication.",
)
STREAM_BIO: str = os.getenv(
    "FOV_TEST_STREAM_BIO",
    "Automated E2E test streamer account for FOV.",
)


def api_request(
    endpoint: str,
    method: str = "GET",
    data: Optional[Dict[str, Any]] = None,
    token: Optional[str] = None,
) -> Any:
    url = f"{API_BASE}{endpoint}"
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)

    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"{method} {url} failed with HTTP {e.code}: {err_body}") from e


def main() -> None:
    print("1. Registering or authenticating test user account...")
    token: Optional[str] = None
    try:
        reg_res: AuthResponse = api_request(
            "/auth/register",
            method="POST",
            data={"username": USERNAME, "email": EMAIL, "password": PASSWORD},
        )
        token = reg_res.get("token")
    except RuntimeError as e:
        print(f"Registration skipped/failed ({e}), attempting login...")
        login_res: AuthResponse = api_request(
            "/auth/login",
            method="POST",
            data={"login": USERNAME, "password": PASSWORD},
        )
        token = login_res.get("token")

    if not token:
        raise RuntimeError("Failed to obtain authentication token.")
    print("Authentication token acquired successfully.")

    print("2. Updating profile bio...")
    api_request(
        "/users/me",
        method="PUT",
        data={"bio": STREAM_BIO},
        token=token,
    )

    print("3. Updating stream title, description, and visibility...")
    api_request(
        "/streams/me",
        method="PUT",
        data={
            "title": STREAM_TITLE,
            "description": STREAM_DESC,
            "visibility": "public",
        },
        token=token,
    )
    print(f"Stream metadata updated -> Title: '{STREAM_TITLE}'")

    print("4. Retrieving stream key...")
    key_res: StreamKeyResponse = api_request(
        "/streams/me/stream-key",
        method="GET",
        token=token,
    )
    stream_key: Optional[str] = key_res.get("streamKey")
    if not stream_key:
        raise RuntimeError("Stream key was not returned by the backend.")

    print(f"Stream key successfully retrieved: {stream_key[:8]}...")

    github_env = os.getenv("GITHUB_ENV")
    if github_env:
        with open(github_env, "a", encoding="utf-8") as f:
            f.write(f"FOV_INTEGRATION_TEST_KEY={stream_key}\n")

    with open("obs_stream_key.txt", "w", encoding="utf-8") as f:
        f.write(stream_key)
    print("Stream key saved to environment and obs_stream_key.txt")


if __name__ == "__main__":
    main()
