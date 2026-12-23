#!/usr/bin/env bash
#
# Build the iOS app (iPhone and iPad) for one deployment — `npm run ios:simulator`
# or `npm run ios:archive`. Needs a Mac with Xcode 26 or later (Capacitor 8).
#
# Like the Android app (scripts/build-apk.sh), the app carries the web app's
# static export, with the relay, district service and assistant addresses (and
# its Content Security Policy) fixed at build time, so each deployment builds
# its own app:
#
#   NEXT_PUBLIC_MESH_URL        relay, e.g. http://<facility LAN IP>:3001 (required)
#   NEXT_PUBLIC_REPORTING_URL   district service (optional)
#   NEXT_PUBLIC_CHAT_URL        assistant (optional)
#   NEXT_PUBLIC_MESH_TRANSPORT  "http" for a hosted relay (no websockets)
#   NEXT_PUBLIC_DEPLOYMENT_MODE "production" for a production app
#   NEXT_PUBLIC_VAULT_ESCROW_KEY the relay's recovery key; required by a production
#                               build whose relay is on plain HTTP
#   NALAMMESH_VERSION_CODE      build number, raised for every App Store or
#                               TestFlight upload (default 1); the version
#                               people see is package.json's
#
# Plain-HTTP hosts above are the only cleartext the app may use
# (scripts/ios-network-config.mts).
#
#   simulator (default)  an unsigned build for the iOS Simulator:
#                        dist/NalamMesh-<mode>-simulator.zip (unzip, then
#                        drag App.app onto a booted simulator, or
#                        `xcrun simctl install booted App.app`)
#   archive              a signed archive for TestFlight, the App Store or an
#                        MDM: dist/NalamMesh-<mode>.xcarchive. Needs
#                        IOS_TEAM_ID (your Apple Developer team ID); signing
#                        is automatic. Distribute it from Xcode's Organizer
#                        (docs/MOBILE.md).
#
# Usage: NEXT_PUBLIC_MESH_URL=http://192.168.1.20:3001 bash scripts/build-ios.sh [simulator|archive]

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KIND="${1:-simulator}"
case "$KIND" in
    simulator|archive) ;;
    *) echo "Usage: build-ios.sh [simulator|archive]" >&2; exit 2 ;;
esac
[ "$(uname)" = "Darwin" ] || { echo "The iOS app builds on a Mac with Xcode." >&2; exit 1; }
command -v xcodebuild >/dev/null || { echo "xcodebuild not found: install Xcode 26 or later." >&2; exit 1; }
: "${NEXT_PUBLIC_MESH_URL:?Set NEXT_PUBLIC_MESH_URL to the relay this app should use}"
# The smoke-test probe (lib/native/smokeProbe.ts) reports every screen to a test
# server: CI's test builds only, never an app to ship. An archive build refuses
# it from the shell, sets it empty so no .env file can set it (Next keeps a
# variable the shell defines), and checks the export below.
if [ "$KIND" = archive ]; then
    if [ -n "${NEXT_PUBLIC_SMOKE_PROBE_URL:-}" ]; then
        echo "NEXT_PUBLIC_SMOKE_PROBE_URL is set, so this build would report every screen to $NEXT_PUBLIC_SMOKE_PROBE_URL. Unset it to build an app to ship." >&2
        exit 1
    fi
    export NEXT_PUBLIC_SMOKE_PROBE_URL=
fi
if [ "$KIND" = archive ]; then
    : "${IOS_TEAM_ID:?Set IOS_TEAM_ID to your Apple Developer team ID to sign the archive}"
fi
MODE="${NEXT_PUBLIC_DEPLOYMENT_MODE:-evaluation}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/nalammesh-ios.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

echo "▸ Static export ($MODE) for relay $NEXT_PUBLIC_MESH_URL"
rsync -a --exclude node_modules --exclude .next --exclude out --exclude android --exclude ios --exclude .git --exclude dist "$REPO/" "$STAGE/"
ln -s "$REPO/node_modules" "$STAGE/node_modules"
(cd "$REPO" && npx tsx scripts/verify-district-config.mts >/dev/null) || { echo "config/district.json has problems: run npm run verify:district-config"; exit 1; }
(cd "$STAGE" && npx next build >"$STAGE/build.log" 2>&1) || { tail -40 "$STAGE/build.log"; exit 1; }
if grep -q __nalamProbe "$STAGE/out/index.html"; then
    if [ "$KIND" = archive ]; then
        echo "The export carries the smoke-test probe (NEXT_PUBLIC_SMOKE_PROBE_URL): refusing to build an app to ship." >&2
        exit 1
    fi
    echo "▸ Test build: every screen reports to the smoke-test probe (NEXT_PUBLIC_SMOKE_PROBE_URL)"
fi

echo "▸ iOS project"
rm -rf "$REPO/out" && cp -R "$STAGE/out" "$REPO/out"
cd "$REPO"
npx tsx scripts/ios-network-config.mts
npx cap sync ios >/dev/null

mkdir -p dist
DERIVED="$REPO/ios/DerivedData"
VERSION="$(node -p "require('./package.json').version")"
BUILD_NUMBER="${NALAMMESH_VERSION_CODE:-1}"
if [ "$KIND" = simulator ]; then
    echo "▸ Xcode (iOS Simulator, unsigned)"
    xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
        -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
        -derivedDataPath "$DERIVED" CODE_SIGNING_ALLOWED=NO \
        MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" -quiet build
    OUT="dist/NalamMesh-$MODE-simulator.zip"
    rm -f "$OUT"
    ditto -c -k --keepParent "$DERIVED/Build/Products/Release-iphonesimulator/App.app" "$OUT"
else
    echo "▸ Xcode (archive, team $IOS_TEAM_ID)"
    OUT="dist/NalamMesh-$MODE.xcarchive"
    rm -rf "$OUT"
    xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
        -destination 'generic/platform=iOS' -derivedDataPath "$DERIVED" \
        -archivePath "$OUT" -allowProvisioningUpdates \
        DEVELOPMENT_TEAM="$IOS_TEAM_ID" CODE_SIGN_STYLE=Automatic \
        MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" -quiet archive
fi
echo "✓ $OUT ($(du -sh "$OUT" | cut -f1))"
