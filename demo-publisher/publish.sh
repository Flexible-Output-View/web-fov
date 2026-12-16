#!/bin/bash

set -euo pipefail

API_URL="${API_URL:-http://localhost:4000}"
PUBLISH_URL="${API_URL}/api/ffmpeg/register"
SRT_URL="${SRT_URL:-srt://localhost:9999}"

AVATAR_FILE="${AVATAR_FILE:-FOVLogo Square 512.png}"
BANNER_FILE="${BANNER_FILE:-banner.jpeg}"

DEMO_USER_NAME="${DEMO_USER_NAME:-FOVDemo}"
DEMO_USER_EMAIL="${DEMO_USER_EMAIL:-fovdemo@integration.local}"
DEMO_USER_PASSWORD="${DEMO_USER_PASSWORD:-FOVDemoPassword123!}"

DEMO_BIO="${DEMO_BIO:-Official FOV demo channel showcasing multi-track live streaming.}"
STREAM_DESCRIPTION="${STREAM_DESCRIPTION:-A demo stream for FOV showcasing Big Buck Bunny and Caminandes 2: Gran Dillama. Credits: Big Buck Bunny (c) copyright 2008, Blender Foundation / www.bigbuckbunny.org; Caminandes 2: Gran Dillama (c) Blender Foundation / studio.blender.org (CC BY).}"

for f in "${AVATAR_FILE}" "${BANNER_FILE}"; do
  if [ ! -f "$f" ]; then
    echo "Missing image file: $f" >&2
    exit 1
  fi
done

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

base64 -w 0 "${AVATAR_FILE}" > "${TMP_DIR}/avatar.b64"
base64 -w 0 "${BANNER_FILE}" > "${TMP_DIR}/banner.b64"

curl --silent --show-error \
  --header "Content-Type: application/json" \
  --request POST \
  --data "$(jq -n \
    --arg username "${DEMO_USER_NAME}" \
    --arg email "${DEMO_USER_EMAIL}" \
    --arg password "${DEMO_USER_PASSWORD}" \
    '{username: $username, email: $email, password: $password}')" \
  "${API_URL}/api/auth/register" > /dev/null || true

TOKEN="$(curl --silent --show-error \
  --header "Content-Type: application/json" \
  --request POST \
  --data "$(jq -n \
    --arg login "${DEMO_USER_NAME}" \
    --arg password "${DEMO_USER_PASSWORD}" \
    '{login: $login, password: $password}')" \
  "${API_URL}/api/auth/login" | jq -r '.token // empty')"

if [ -z "${TOKEN}" ]; then
  echo "Unable to authenticate the demo account" >&2
  exit 1
fi

# Update user profile: bio, avatarUrl, bannerUrl
jq -n \
  --arg bio "${DEMO_BIO}" \
  --rawfile avatar_b64 "${TMP_DIR}/avatar.b64" \
  --rawfile banner_b64 "${TMP_DIR}/banner.b64" \
  '{
    bio: $bio,
    avatarUrl: ("data:image/png;base64," + ($avatar_b64 | gsub("[\\r\\n]"; ""))),
    bannerUrl: ("data:image/jpeg;base64," + ($banner_b64 | gsub("[\\r\\n]"; "")))
  }' \
  | curl --fail --silent --show-error \
      --header "Content-Type: application/json" \
      --header "Authorization: Bearer ${TOKEN}" \
      --request PUT \
      --data-binary @- \
      "${API_URL}/api/users/me" > /dev/null

# Update stream settings: description and thumbnailUrl (banner.jpeg)
jq -n \
  --arg description "${STREAM_DESCRIPTION}" \
  --rawfile banner_b64 "${TMP_DIR}/banner.b64" \
  '{
    description: $description,
    thumbnailUrl: ("data:image/jpeg;base64," + ($banner_b64 | gsub("[\\r\\n]"; "")))
  }' \
  | curl --fail --silent --show-error \
      --header "Content-Type: application/json" \
      --header "Authorization: Bearer ${TOKEN}" \
      --request PUT \
      --data-binary @- \
      "${API_URL}/api/streams/me" > /dev/null

STREAM_KEY="$(curl --silent --show-error \
  --header "Authorization: Bearer ${TOKEN}" \
  "${API_URL}/api/streams/me/stream-key" | jq -r '.streamKey // empty')"

if [ -z "${STREAM_KEY}" ]; then
  echo "The backend did not return a stream key for the demo account" >&2
  exit 1
fi

curl --fail --silent --show-error \
  --header "Content-Type: application/json" \
  --request POST \
  --data "$(jq -n \
    --arg streamKey "${STREAM_KEY}" \
    '{
      streamId: $streamKey,
      tracks: 2,
      videoTrackNames: ["BigBuckBunny", "Caminandes 2: Gran Dillama"],
      audioTracks: 2,
      audioTrackNames: ["BigBuckBunny", "Caminandes 2: Gran Dillama"]
    }')" \
  "$PUBLISH_URL"

ffmpeg -re \
  -stream_loop -1 -i "bbb_sunflower_1080p_60fps_normal.mp4" \
  -stream_loop -1 -i "caminandes_gran_dillama.mp4" \
  -map 0:v:0 -c:v:0 copy \
  -map 1:v:0 -c:v:1 copy \
  -map 0:a:0 -c:a:0 copy \
  -map 1:a:0 -c:a:1 copy \
  -f mpegts "${SRT_URL}"

# libx264 -preset veryfast -b:v:0 2000k -pix_fmt yuv420p to transcode video instead of copy
# aac -b:a:0 128k to transcode audio instead of copy
