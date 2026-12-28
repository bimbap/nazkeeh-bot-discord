#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "[1/3] Installing Discord bot production dependencies..."
cd "$BOT_DIR"
if [ -f package-lock.json ]; then
  npm ci --omit=dev --no-audit
else
  npm install --omit=dev --no-audit
fi
npm cache clean --force >/dev/null 2>&1 || true

echo "[2/3] Checking ffmpeg and yt-dlp binaries for music playback..."
if ! command -v ffmpeg >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get update -y
  apt-get install -y ffmpeg
fi
echo "ffmpeg: $(command -v ffmpeg)"

if ! command -v yt-dlp >/dev/null 2>&1; then
  curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
    -o /usr/local/bin/yt-dlp
  chmod a+rx /usr/local/bin/yt-dlp
fi
echo "yt-dlp version: $(yt-dlp --version)"

echo "[3/3] Verifying entrypoint syntax..."
node -c "$BOT_DIR/src/index.js"
echo "Discord bot install complete."
