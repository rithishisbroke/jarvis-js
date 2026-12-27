#!/usr/bin/env bash
# One-time setup for jarvis-js on Arch Linux.
# Usage: ./install.sh [--system] [--no-deps]
#   --system   Also run sudo pacman for missing system tools
#   --no-deps  Skip system tool checks
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

MODEL_NAME="sherpa-onnx-whisper-base.en"
MODEL_DIR="$ROOT/models/$MODEL_NAME"
MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$MODEL_NAME.tar.bz2"
MOON_NAME="sherpa-onnx-moonshine-base-en-int8"
MOON_DIR="$ROOT/models/$MOON_NAME"
MOON_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$MOON_NAME.tar.bz2"
TTS_NAME="vits-piper-en_GB-alan-medium-int8"
TTS_DIR="$ROOT/models/sherpa-tts/$TTS_NAME"
TTS_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/$TTS_NAME.tar.bz2"
SYSTEM=0
SKIP_DEPS=0
for arg in "$@"; do
  case "$arg" in
    --system) SYSTEM=1 ;;
    --no-deps) SKIP_DEPS=1 ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

# 1. System tools
if [ "$SKIP_DEPS" = 0 ]; then
  MISSING=()
  command -v adb >/dev/null 2>&1 || MISSING+=(android-tools)
  command -v espeak-ng >/dev/null 2>&1 || MISSING+=(espeak-ng)
  if ! command -v parecord >/dev/null 2>&1 && ! command -v arecord >/dev/null 2>&1 && ! command -v ffmpeg >/dev/null 2>&1; then
    MISSING+=(libpulse alsa-utils)
  fi
  command -v curl >/dev/null 2>&1 || MISSING+=(curl)
  command -v unzip >/dev/null 2>&1 || MISSING+=(unzip)
  command -v bzip2 >/dev/null 2>&1 || MISSING+=(bzip2)
  if [ "${#MISSING[@]}" -gt 0 ]; then
    echo "Missing system packages: ${MISSING[*]}"
    echo "Install them with:"
    echo "  sudo pacman -S --needed ${MISSING[*]}"
    if [ "$SYSTEM" = 1 ]; then
      sudo pacman -S --needed --noconfirm "${MISSING[@]}"
    fi
  fi
fi

# 2. Node.js: use system Node, else download a local copy in .tools/node (no root)
if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  NODE_BIN="$(dirname "$(command -v node)")"
  NPM="$(command -v npm)"
  echo "Using system Node.js $(node -v)."
else
  if [ ! -x "$ROOT/.tools/node/bin/node" ]; then
    echo "Node.js not found. Downloading a local copy into .tools/ (no sudo needed)..."
    mkdir -p "$ROOT/.tools"
    VER=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | grep -o 'node-v24[0-9.]*-linux-x64.tar.xz' | head -1)
    if [ -z "$VER" ]; then echo "Could not find a Node.js download." >&2; exit 1; fi
    (
      cd "$ROOT/.tools"
      curl -fL --retry 3 -o "$VER" "https://nodejs.org/dist/latest-v24.x/$VER"
      curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | grep " $VER\$" | sha256sum -c -
      tar -xJf "$VER"
      rm -f "$VER"
      ln -sfn "${VER%.tar.xz}" node
    )
  fi
  NODE_BIN="$ROOT/.tools/node/bin"
  NPM="$NODE_BIN/npm"
  echo "Using local Node.js $("$NODE_BIN/node" -v)."
fi

# 3. Offline speech models: Moonshine base.en (fast, default) and Whisper base.en (backup)
if [ ! -f "$MOON_DIR/preprocess.onnx" ] || [ ! -f "$MOON_DIR/encode.int8.onnx" ]; then
  echo "Downloading the fast speech model (Moonshine base.en, about 240 MB)..."
  mkdir -p "$ROOT/models"
  (
    cd "$ROOT/models"
    curl -fL --retry 3 -o "$MOON_NAME.tar.bz2" "$MOON_URL"
    tar -xjf "$MOON_NAME.tar.bz2"
    rm -f "$MOON_NAME.tar.bz2"
    rm -rf "$MOON_NAME/test_wavs"
  )
fi
echo "Fast speech model: $MOON_DIR"
if [ ! -f "$MODEL_DIR/base.en-encoder.int8.onnx" ] || [ ! -f "$MODEL_DIR/base.en-decoder.int8.onnx" ]; then
  echo "Downloading the offline speech model (Whisper base.en, about 200 MB)..."
  mkdir -p "$ROOT/models"
  (
    cd "$ROOT/models"
    curl -fL --retry 3 -o "$MODEL_NAME.tar.bz2" "$MODEL_URL"
    tar -xjf "$MODEL_NAME.tar.bz2"
    rm -f "$MODEL_NAME.tar.bz2"
    rm -f "$MODEL_NAME/base.en-encoder.onnx" "$MODEL_NAME/base.en-decoder.onnx"
    rm -rf "$MODEL_NAME/test_wavs"
  )
fi
echo "Speech model: $MODEL_DIR"

# 3b. Neural voice model (Piper en_GB alan, about 37 MB unpacked)
if [ ! -f "$TTS_DIR/en_GB-alan-medium.onnx" ]; then
  echo "Downloading the neural voice model (about 40 MB)..."
  mkdir -p "$ROOT/models/sherpa-tts"
  (
    cd "$ROOT/models/sherpa-tts"
    curl -fL --retry 3 -o "$TTS_NAME.tar.bz2" "$TTS_URL"
    tar -xjf "$TTS_NAME.tar.bz2"
    rm -f "$TTS_NAME.tar.bz2"
  )
fi
echo "Voice model: $TTS_DIR"

# 4. Node dependencies
echo "Installing Node modules..."
PATH="$NODE_BIN:$PATH" "$NPM" install --no-fund --no-audit

chmod +x "$ROOT/bin/jarvis" "$ROOT/install.sh" 2>/dev/null || true

cat <<EOF

Install is complete.

Next steps:
  1. On the TV: Settings > System > About > press "Android TV OS build" 7 times.
     Then Developer options > turn on "USB debugging" (and "Network debugging" if shown).
     Find the TV IP: Settings > Network & Internet.
  2. Save the TV address and accept the "Allow USB debugging?" prompt on the TV:
       ./bin/jarvis tv setup <TV-IP>
  3. Check the microphone and clap detection:
       ./bin/jarvis calibrate
  4. Start the assistant:
       ./bin/jarvis
     Clap twice, then say "Control my TV" or "Open YouTube" or
     "Play Back in Black by AC DC".
  5. Optional: start it in the Jarvis window, and add it to your app menu:
       ./bin/jarvis ui
       ./bin/jarvis ui --install-desktop
EOF
