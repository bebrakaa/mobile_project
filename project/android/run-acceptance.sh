#!/usr/bin/env bash
set -euo pipefail

mkdir -p acceptance-output
export JWT_SECRET
JWT_SECRET=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
(cd server && exec node --experimental-strip-types src/index.ts) >acceptance-output/api.log 2>&1 &
api_pid=$!
trap 'kill "$api_pid" 2>/dev/null || true; adb logcat -d -t 500 >acceptance-output/android.log || true' EXIT
for attempt in {1..10}; do
  if curl --fail --silent --output /dev/null http://127.0.0.1:4000/health; then break; fi
  sleep 1
done
curl --fail --silent --show-error http://127.0.0.1:4000/health
printf '\n'

adb shell wm size 1080x2160
adb shell wm density 360
adb shell wm dismiss-keyguard
# The display changes can leave Pixel Launcher blocked during a cold boot.
adb shell am force-stop com.google.android.apps.nexuslauncher
adb install -r app/android/app/build/outputs/apk/release/app-release.apk
adb reverse tcp:4000 tcp:4000
python3 -u project/android/acceptance.py
