import { searchBlueskyPosts } from "../lib/leads/blueskySearch";

/**
 * One synthetic search, one result, outside production cron.
 * Run only in an approved environment that already has the service account:
 * node --experimental-strip-types --import ./lib/auth/registerRelativeTs.mjs scripts/bluesky-connection-check.ts
 *
 * A 2xx response with a posts array is the only passing connection result.
 * This script prints the count and status, never post text, handles, or tokens.
 */
const result = await searchBlueskyPosts({
  query: "autoaffi-connection-check",
  limit: 1,
});

if (result.ok && result.status >= 200 && result.status < 300 && Array.isArray(result.posts)) {
  console.log(JSON.stringify({ ok: true, status: result.status, postCount: result.postCount, postsShape: "array" }));
  process.exit(0);
}

console.log(
  JSON.stringify({
    ok: false,
    verified: false,
    kind: result.ok ? "invalid_response" : result.kind,
    status: result.ok ? result.status : result.status,
    missing: result.ok ? undefined : result.missing,
  })
);
process.exit(result.ok ? 1 : 2);
