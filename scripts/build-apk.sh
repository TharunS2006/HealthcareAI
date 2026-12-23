#!/usr/bin/env bash
#
# Build the Android app for one deployment — `npm run apk` (debug APK) or
# `npm run apk:release` (signed APK and Play Store bundle).
#
# The APK carries the web app's static export, and the export has the relay,
# district service and assistant addresses (and its Content Security Policy)
# fixed at build time. So each deployment builds its own APK:
#
#   NEXT_PUBLIC_MESH_URL        relay, e.g. https://<relay>.vercel.app or
#                               http://<facility LAN IP>:3001 (required)
#   NEXT_PUBLIC_REPORTING_URL   district service (optional)
#   NEXT_PUBLIC_CHAT_URL        assistant (optional)
#   NEXT_PUBLIC_MESH_TRANSPORT  "http" for a hosted relay (no websockets)
#   NEXT_PUBLIC_DEPLOYMENT_MODE "production" for a production APK
#   NEXT_PUBLIC_VAULT_ESCROW_KEY the relay's recovery key; required by a production
#                               build whose relay is on plain HTTP
#   NALAMMESH_VERSION_CODE      versionCode, raised for every Play Store upload
#                               (default 1); the versionName is package.json's
#
# The export is built in a scratch copy so a running `next dev` keeps its .next;
# plain-HTTP hosts above are the only cleartext the APK may use
# (scripts/android-network-config.mts). Needs a JDK 21: Android Studio's is
# used when JAVA_HOME is unset.
#
#   debug (default)  dist/NalamMesh-<mode>-debug.apk, signed with the debug key:
#                    for testing and evaluation only
#   release          dist/NalamMesh-<mode>-<version>.apk (install directly or
#                    through an MDM) and .aab (Google Play), signed with your
#                    release key: android/keystore.properties or the
#                    NALAMMESH_KEYSTORE_* variables (docs/MOBILE.md, "Signing")
#
# Usage: NEXT_PUBLIC_MESH_URL=http://10.0.2.2:3001 bash scripts/build-apk.sh [debug|release]

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KIND="${1:-debug}"
case "$KIND" in
    debug|release) ;;
    *) echo "Usage: build-apk.sh [debug|release]" >&2; exit 2 ;;
esac
: "${NEXT_PUBLIC_MESH_URL:?Set NEXT_PUBLIC_MESH_URL to the relay this APK should use}"
# The smoke-test probe (lib/native/smokeProbe.ts) reports every screen to a test
# server: CI's test builds only, never an app to ship. A release build refuses
# it from the shell, sets it empty so no .env file can set it (Next keeps a
# variable the shell defines), and checks the export below.
if [ "$KIND" = release ]; then
    if [ -n "${NEXT_PUBLIC_SMOKE_PROBE_URL:-}" ]; then
        echo "NEXT_PUBLIC_SMOKE_PROBE_URL is set, so this build would report every screen to $NEXT_PUBLIC_SMOKE_PROBE_URL. Unset it to build an app to ship." >&2
        exit 1
    fi
    export NEXT_PUBLIC_SMOKE_PROBE_URL=
fi
if [ "$KIND" = release ] && [ ! -f "$REPO/android/keystore.properties" ] && [ -z "${NALAMMESH_KEYSTORE_FILE:-}" ]; then
    echo "A release build is signed with your release key: add android/keystore.properties or set NALAMMESH_KEYSTORE_FILE (docs/MOBILE.md, \"Signing\")." >&2
    exit 1
fi
MODE="${NEXT_PUBLIC_DEPLOYMENT_MODE:-evaluation}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/nalammesh-apk.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
    export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
fi
: "${JAVA_HOME:?Set JAVA_HOME to a JDK (Android Studio ships one)}"

echo "▸ Static export ($MODE) for relay $NEXT_PUBLIC_MESH_URL"
rsync -a --exclude node_modules --exclude .next --exclude out --exclude android --exclude ios --exclude .git --exclude dist "$REPO/" "$STAGE/"
ln -s "$REPO/node_modules" "$STAGE/node_modules"
(cd "$REPO" && npx tsx scripts/verify-district-config.mts >/dev/null) || { echo "config/district.json has problems: run npm run verify:district-config"; exit 1; }
(cd "$STAGE" && npx next build >"$STAGE/build.log" 2>&1) || { tail -40 "$STAGE/build.log"; exit 1; }
if grep -q __nalamProbe "$STAGE/out/index.html"; then
    if [ "$KIND" = release ]; then
        echo "The export carries the smoke-test probe (NEXT_PUBLIC_SMOKE_PROBE_URL): refusing to build an app to ship." >&2
        exit 1
    fi
    echo "▸ Test build: every screen reports to the smoke-test probe (NEXT_PUBLIC_SMOKE_PROBE_URL)"
fi

echo "▸ Android project"
rm -rf "$REPO/out" && cp -R "$STAGE/out" "$REPO/out"
cd "$REPO"
npx tsx scripts/android-network-config.mts
npx cap sync android >/dev/null

mkdir -p dist
if [ "$KIND" = debug ]; then
    echo "▸ Gradle (debug)"
    (cd android && ./gradlew assembleDebug -q)
    cp android/app/build/outputs/apk/debug/app-debug.apk "dist/NalamMesh-$MODE-debug.apk"
    echo "✓ dist/NalamMesh-$MODE-debug.apk ($(du -h "dist/NalamMesh-$MODE-debug.apk" | cut -f1))"
else
    echo "▸ Gradle (release)"
    VERSION="$(node -p "require('./package.json').version")"
    (cd android && ./gradlew assembleRelease bundleRelease -q)
    cp android/app/build/outputs/apk/release/app-release.apk "dist/NalamMesh-$MODE-$VERSION.apk"
    cp android/app/build/outputs/bundle/release/app-release.aab "dist/NalamMesh-$MODE-$VERSION.aab"
    echo "✓ dist/NalamMesh-$MODE-$VERSION.apk and .aab"
fi
