import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return {
        url: pathToFileURL(path.join(root, "node_modules/next/server.js")).href,
        shortCircuit: true,
      };
    }
    if (specifier.startsWith("@/")) {
      return {
        url: pathToFileURL(path.join(root, `${specifier.slice(2)}.ts`)).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
import {
  blueskyScheduledSearchEnabled,
  clearBlueskySessionCache,
  missingBlueskySearchSettings,
  searchBlueskyPosts,
  summarizeBlueskyTopics,
} from "./blueskySearch";

const env = {
  BLUESKY_SERVICE_IDENTIFIER: "service.example",
  BLUESKY_APP_PASSWORD: "app-password-example",
  BLUESKY_PDS_URL: "https://bsky.social",
  BLUESKY_TOPIC_QUERIES: "alpha,beta",
  BLUESKY_SCHEDULED_SEARCH: "true",
};

function jsonResponse(status: number, body: unknown, headers?: HeadersInit) {
  return new Response(JSON.stringify(body), { status, headers });
}

afterEach(() => {
  clearBlueskySessionCache();
});

describe("bluesky search", () => {
  it("stays off without configuration and never calls the public appview hosts", async () => {
    assert.equal(blueskyScheduledSearchEnabled({}), false);
    assert.equal(blueskyScheduledSearchEnabled({ BLUESKY_SCHEDULED_SEARCH: "TRUE" }), false);
    assert.deepEqual(missingBlueskySearchSettings({}), ["BLUESKY_SERVICE_IDENTIFIER", "BLUESKY_APP_PASSWORD"]);

    let calls = 0;
    const missing = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env: {},
      fetchImpl: async () => {
        calls += 1;
        throw new Error("fetch should not run");
      },
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.deepEqual(missing.missing, ["BLUESKY_SERVICE_IDENTIFIER", "BLUESKY_APP_PASSWORD"]);
    assert.equal(calls, 0);

    const publicHost = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env: { ...env, BLUESKY_PDS_URL: "https://api.bsky.app" },
      fetchImpl: async () => {
        calls += 1;
        throw new Error("fetch should not run");
      },
    });
    assert.equal(publicHost.ok, false);
    if (!publicHost.ok) assert.equal(publicHost.kind, "invalid_configuration");
    assert.equal(calls, 0);
  });

  it("sends the session token only to the PDS and stops after 401 or 403", async () => {
    const urls: string[] = [];
    const denied = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      fetchImpl: async (url, init) => {
        urls.push(String(url));
        const headers = new Headers(init?.headers);
        const authorization = headers.get("authorization") || "";
        assert.equal(init?.redirect, "error");
        assert.equal(authorization.includes(env.BLUESKY_APP_PASSWORD), false);
        assert.equal(String(url).includes(env.BLUESKY_APP_PASSWORD), false);
        assert.equal(String(init?.body || "").includes(env.BLUESKY_APP_PASSWORD), String(url).includes("createSession"));
        if (String(url).includes("createSession")) assert.equal(headers.get("atproto-proxy"), null);
        else assert.equal(headers.get("atproto-proxy"), "did:web:api.bsky.app#bsky_appview");
        assert.equal(String(url).includes("api.bsky.app"), false);
        assert.equal(String(url).includes("public.api.bsky.app"), false);
        if (String(url).includes("createSession")) {
          return jsonResponse(200, { accessJwt: "session-token" });
        }
        assert.equal(headers.get("authorization"), "Bearer session-token");
        return jsonResponse(403, { error: "raw body that must not leak", q: "alpha" });
      },
    });
    assert.equal(denied.ok, false);
    if (!denied.ok) {
      assert.equal(denied.kind, "forbidden");
      assert.equal(JSON.stringify(denied).includes("raw body"), false);
      assert.equal(JSON.stringify(denied).includes("alpha"), false);
    }
    assert.equal(urls.length, 2);
    assert.equal(urls.some((url) => url.includes("public.api.bsky.app")), false);

    clearBlueskySessionCache();
    urls.length = 0;
    const unauthorized = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      fetchImpl: async (url) => {
        urls.push(String(url));
        return jsonResponse(401, { message: "secret" });
      },
    });
    assert.equal(unauthorized.ok, false);
    if (!unauthorized.ok) assert.equal(unauthorized.kind, "unauthorized");
    assert.equal(urls.length, 1);
  });

  it("retries a short 429 once and defers Retry-After 60 without a second search", async () => {
    let sleeps = 0;
    let searches = 0;
    const limited = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      sleep: async (ms) => {
        sleeps += 1;
        assert.equal(ms, 1000);
      },
      fetchImpl: async (url) => {
        if (String(url).includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        searches += 1;
        return jsonResponse(429, { error: "slow down" }, { "retry-after": "1" });
      },
    });
    assert.equal(limited.ok, false);
    if (!limited.ok) assert.equal(limited.kind, "rate_limited");
    assert.equal(sleeps, 1);
    assert.equal(searches, 2);

    clearBlueskySessionCache();
    sleeps = 0;
    searches = 0;
    const deferred = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      sleep: async () => {
        sleeps += 1;
      },
      fetchImpl: async (url) => {
        if (String(url).includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        searches += 1;
        return jsonResponse(429, { error: "slow down" }, { "retry-after": "60" });
      },
    });
    assert.equal(deferred.ok, false);
    if (!deferred.ok) {
      assert.equal(deferred.kind, "deferred");
      assert.equal(deferred.retryAfterMs, 60_000);
    }
    assert.equal(sleeps, 0);
    assert.equal(searches, 1);

    clearBlueskySessionCache();
    const calls: string[] = [];
    const redirected = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      fetchImpl: async (url, init) => {
        calls.push(String(url));
        assert.equal(init?.redirect, "error");
        if (String(url).includes("createSession")) {
          return jsonResponse(302, null, { location: "https://evil.example/steal" });
        }
        throw new Error("search must not run after a session redirect");
      },
    });
    assert.equal(redirected.ok, false);
    if (!redirected.ok) {
      assert.equal(redirected.kind, "redirect_blocked");
      assert.equal(JSON.stringify(redirected).includes("evil.example"), false);
    }
    assert.deepEqual(calls, ["https://bsky.social/xrpc/com.atproto.server.createSession"]);

    clearBlueskySessionCache();
    const timedOut = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      fetchImpl: async () => {
        throw Object.assign(new Error("timed out talking to https://bsky.social?q=alpha"), { name: "TimeoutError" });
      },
    });
    assert.equal(timedOut.ok, false);
    if (!timedOut.ok) {
      assert.equal(timedOut.kind, "timeout");
      assert.equal(JSON.stringify(timedOut).includes("alpha"), false);
      assert.equal(JSON.stringify(timedOut).includes("bsky.social"), false);
    }

    clearBlueskySessionCache();
    const invalid = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      fetchImpl: async (url) => {
        if (String(url).includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        return jsonResponse(200, { posts: { bad: true } });
      },
    });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.kind, "invalid_response");

    clearBlueskySessionCache();
    const empty = await searchBlueskyPosts({
      query: "alpha",
      limit: 1,
      env,
      fetchImpl: async (url) => {
        if (String(url).includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        return jsonResponse(200, { posts: [] });
      },
    });
    assert.equal(empty.ok, true);
    if (empty.ok) {
      assert.equal(empty.postCount, 0);
      assert.deepEqual(empty.posts, []);
    }
  });

  it("stops the remaining topics after a blocked search and stores no people", async () => {
    const queries: string[] = [];
    const summary = await summarizeBlueskyTopics({
      queries: ["alpha", "beta", "gamma"],
      limit: 1,
      env,
      fetchImpl: async (url) => {
        if (String(url).includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        queries.push(new URL(String(url)).searchParams.get("q") || "");
        return jsonResponse(403, { posts: [] });
      },
    });
    assert.deepEqual(queries, ["alpha"]);
    assert.equal(summary.ok, false);
    assert.equal(summary.storedPeople, 0);
    assert.equal(summary.topics[1].kind, "forbidden");
    assert.equal(summary.topics[2].kind, "forbidden");
    assert.equal(JSON.stringify(summary).includes("session-token"), false);
  });
});

describe("isolated bluesky cron", () => {
  const previous = {
    CRON_SECRET: process.env.CRON_SECRET,
    BLUESKY_SCHEDULED_SEARCH: process.env.BLUESKY_SCHEDULED_SEARCH,
    BLUESKY_SERVICE_IDENTIFIER: process.env.BLUESKY_SERVICE_IDENTIFIER,
    BLUESKY_APP_PASSWORD: process.env.BLUESKY_APP_PASSWORD,
    BLUESKY_TOPIC_QUERIES: process.env.BLUESKY_TOPIC_QUERIES,
    BLUESKY_PDS_URL: process.env.BLUESKY_PDS_URL,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    clearBlueskySessionCache();
  });

  it("keeps auth first, ignores force, and searches only bluesky when the flag is on", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    delete process.env.BLUESKY_SCHEDULED_SEARCH;
    const urls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      throw new Error("network should stay closed");
    };
    try {
      const { GET } = await import("../../app/api/cron/bluesky-topic-refresh/route");
      const denied = await GET(new Request("https://autoaffi.test/api/cron/bluesky-topic-refresh?force=true"));
      assert.equal(denied.status, 401);
      const disabled = await GET(
        new Request("https://autoaffi.test/api/cron/bluesky-topic-refresh?force=true", {
          headers: { authorization: "Bearer cron-test-secret" },
        })
      );
      const disabledBody = await disabled.json();
      assert.equal(disabled.status, 503);
      assert.equal(disabledBody.error, "BLUESKY_SCHEDULED_SEARCH_DISABLED");
      assert.equal(urls.length, 0);

      process.env.BLUESKY_SCHEDULED_SEARCH = "true";
      process.env.BLUESKY_SERVICE_IDENTIFIER = env.BLUESKY_SERVICE_IDENTIFIER;
      process.env.BLUESKY_APP_PASSWORD = env.BLUESKY_APP_PASSWORD;
      process.env.BLUESKY_TOPIC_QUERIES = "alpha,beta";
      process.env.BLUESKY_PDS_URL = "https://bsky.social";
      globalThis.fetch = async (url) => {
        const target = String(url);
        urls.push(target);
        assert.equal(target.includes("api.bsky.app"), false);
        assert.equal(target.includes("public.api.bsky.app"), false);
        assert.equal(target.includes("supabase"), false);
        assert.equal(target.includes("gmail"), false);
        if (target.includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        if (new URL(target).searchParams.get("q") === "alpha") return jsonResponse(403, { error: "no" });
        return jsonResponse(200, { posts: [] });
      };
      urls.length = 0;
      const blocked = await GET(
        new Request("https://autoaffi.test/api/cron/bluesky-topic-refresh?force=true", {
          headers: { authorization: "Bearer cron-test-secret" },
        })
      );
      const blockedBody = await blocked.json();
      assert.equal(blocked.status, 502);
      assert.equal(blockedBody.error, "BLUESKY_SEARCH_FAILED");
      assert.equal(blockedBody.storedPeople, 0);
      assert.equal(urls.some((url) => url.includes("q=beta")), false);
      assert.equal(JSON.stringify(blockedBody).includes("session-token"), false);

      clearBlueskySessionCache();
      globalThis.fetch = async (url) => {
        const target = String(url);
        urls.push(target);
        if (target.includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
        return jsonResponse(200, { posts: [] });
      };
      urls.length = 0;
      const empty = await GET(
        new Request("https://autoaffi.test/api/cron/bluesky-topic-refresh", {
          headers: { authorization: "Bearer cron-test-secret" },
        })
      );
      const emptyBody = await empty.json();
      assert.equal(empty.status, 200);
      assert.equal(emptyBody.ok, true);
      assert.equal(emptyBody.storedPeople, 0);
      assert.equal(emptyBody.topics[0].outcome, "empty");
      assert.equal(emptyBody.empty, true);
      assert.equal(emptyBody.customerVisible, false);
      assert.equal(emptyBody.persisted, false);
      const again = await GET(
        new Request("https://autoaffi.test/api/cron/bluesky-topic-refresh", {
          headers: { authorization: "Bearer cron-test-secret" },
        })
      );
      assert.equal(again.status, 200);
      assert.equal(urls.some((url) => url.includes("gmail") || url.includes("supabase")), false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("returns 503 when the first topic is deferred and does not search the rest", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    process.env.BLUESKY_SCHEDULED_SEARCH = "true";
    process.env.BLUESKY_SERVICE_IDENTIFIER = env.BLUESKY_SERVICE_IDENTIFIER;
    process.env.BLUESKY_APP_PASSWORD = env.BLUESKY_APP_PASSWORD;
    process.env.BLUESKY_TOPIC_QUERIES = "alpha,beta,gamma";
    process.env.BLUESKY_PDS_URL = "https://bsky.social";
    const queries: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target.includes("createSession")) return jsonResponse(200, { accessJwt: "session-token" });
      queries.push(new URL(target).searchParams.get("q") || "");
      return jsonResponse(429, { error: "later" }, { "retry-after": "60" });
    };
    try {
      const { GET } = await import("../../app/api/cron/bluesky-topic-refresh/route");
      const deferred = await GET(
        new Request("https://autoaffi.test/api/cron/bluesky-topic-refresh", {
          headers: { authorization: "Bearer cron-test-secret" },
        })
      );
      const body = await deferred.json();
      assert.equal(deferred.status, 503);
      assert.equal(body.error, "BLUESKY_SEARCH_DEFERRED");
      assert.equal(body.ok, false);
      assert.deepEqual(queries, ["alpha"]);
      assert.equal(body.customerVisible, false);
      assert.equal(body.persisted, false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("describes the manual connection check without calling it", () => {
    const script = fs.readFileSync(path.resolve(import.meta.dirname, "../../scripts/bluesky-connection-check.ts"), "utf8");
    assert.match(script, /autoaffi-connection-check/);
    assert.match(script, /limit: 1/);
    assert.doesNotMatch(script, /api\/cron\/social-lead-refresh/);
    assert.doesNotMatch(script, /console\.log\(result\.posts/);
  });
});
