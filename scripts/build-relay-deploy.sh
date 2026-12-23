#!/usr/bin/env bash
#
# Stage the hosted mesh relay into a deploy root of its own.
#
# The relay (server/relay/vercel.ts) is bundled with esbuild into one file, so
# the deploy tree holds nothing but it: no backend/, no district.db, no .env —
# the same reason the assistant is staged outside the repository
# (backend/scripts/build_assistant_deploy.sh). Deployed as a Vercel function
# with every path rewritten to it, and a second, private one that a schedule
# calls: the escalation clock for when no device is asking (server/relay/clock.ts).
#
# The project needs three environment variables (never in this tree):
#   NALAMMESH_AUTH_SECRET     32+ random characters; signs session tokens
#   KV_REST_API_URL / _TOKEN  from the Upstash for Redis Marketplace integration
#                             (created in bom1; without it every request is a 503)
#                             (UPSTASH_REDIS_REST_URL / _TOKEN also accepted)
# To text the District Health Officer, the variables in server/relay/alerts.ts.
#
# Usage:  bash scripts/build-relay-deploy.sh [out-dir]
#         cd <out-dir> && npx vercel@latest deploy --prod

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$HOME/nalammesh-relay-deploy}"

# Only what this script generates. .vercel/ (the project link) and .env.local
# (the CLI's token) belong to the Vercel CLI: removing them silently creates a
# second project at a different URL on the next deploy.
rm -rf "$OUT/api" "$OUT/vercel.json" "$OUT/package.json"
mkdir -p "$OUT/api"

cd "$REPO"
node_modules/.bin/esbuild server/relay/vercel.ts \
  --bundle --platform=node --format=cjs --target=node20 \
  --outfile="$OUT/api/relay.js" --log-level=warning

# Vercel calls the module's export as the request handler; the relay's is an Express app.
cat > "$OUT/api/index.js" <<'JS'
module.exports = require('./relay.js').default;
JS

# Only Vercel's scheduler can call this one: its trigger gives it no address.
cat > "$OUT/api/clock.js" <<'JS'
const { handleSchedule } = require('@vercel/schedules');
const { runClock } = require('./relay.js');

exports.POST = handleSchedule(async () => {
  await runClock();
});
JS

# Every 15 minutes is the most often Vercel's free plan allows, and it may start
# each run up to 15 minutes late. A paid plan can run it every minute
# ("* * * * *"). While any device is open the clock runs every 10 seconds anyway.
# bom1 (Mumbai): beside the Upstash database, and patient data stays in India.
cat > "$OUT/vercel.json" <<'JSON'
{
  "regions": ["bom1"],
  "functions": {
    "api/index.js": { "regions": ["bom1"] },
    "api/clock.js": { "regions": ["bom1"], "experimentalTriggers": [{ "type": "schedule/v1beta" }] }
  },
  "schedules": {
    "escalation-clock": { "schedule": "*/15 * * * *", "function": "api/clock" }
  },
  "rewrites": [{ "source": "/(.*)", "destination": "/api" }]
}
JSON

cat > "$OUT/package.json" <<'JSON'
{
  "name": "nalammesh-relay",
  "private": true,
  "engines": { "node": "24.x" },
  "dependencies": { "@vercel/schedules": "0.1.0" }
}
JSON

echo "Relay staged in $OUT ($(du -h "$OUT/api/relay.js" | cut -f1) bundle)"
