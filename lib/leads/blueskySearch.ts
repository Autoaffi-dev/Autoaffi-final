/**
 * One authenticated Bluesky search path for app.bsky.feed.searchPosts.
 *
 * The session is created on the account PDS (bsky.social by default).
 * The access token is sent only to that PDS, never to api.bsky.app or
 * public.api.bsky.app. An anonymous 403 from those hosts does not identify
 * the cause and is not used as a fallback.
 *
 * BLUESKY_SCHEDULED_SEARCH must be the exact string "true" before the
 * isolated cron searches. It does not open preview, manual refresh, or
 * any other provider. Query parameters cannot turn the search on.
 */

const PUBLIC_APPVIEW_HOSTS = new Set(["api.bsky.app", "public.api.bsky.app"]);
const DEFAULT_PDS = "https://bsky.social";
const MAX_RATE_LIMIT_WAIT_MS = 5_000;

export type BlueskySearchEnv = Record<string, string | undefined>;

export type BlueskySearchFailureKind =
  | "missing_configuration"
  | "invalid_configuration"
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "deferred"
  | "redirect_blocked"
  | "timeout"
  | "invalid_response"
  | "http_error";

export type BlueskyPostRecord = {
  uri: string;
  text: string;
  createdAt: string | null;
  authorHandle: string | null;
};

export type BlueskySearchResult =
  | { ok: true; status: number; postCount: number; posts: BlueskyPostRecord[] }
  | {
      ok: false;
      kind: BlueskySearchFailureKind;
      status: number | null;
      missing?: string[];
      retryAfterMs?: number;
    };

export type BlueskyTopicOutcome = {
  index: number;
  outcome: "found" | "empty" | "failed" | "deferred" | "skipped";
  postCount: number;
  kind?: BlueskySearchFailureKind;
  retryAfterMs?: number;
};

export type BlueskyTopicSummary = {
  ok: boolean;
  partial: boolean;
  empty: boolean;
  deferred: boolean;
  topics: BlueskyTopicOutcome[];
  storedPeople: 0;
};

type FetchLike = typeof fetch;

const sessionCache = new Map<string, { accessJwt: string; expiresAt: number }>();

export function clearBlueskySessionCache() {
  sessionCache.clear();
}

export function blueskyScheduledSearchEnabled(env: BlueskySearchEnv): boolean {
  return env.BLUESKY_SCHEDULED_SEARCH === "true";
}

export function missingBlueskySearchSettings(env: BlueskySearchEnv): string[] {
  const missing: string[] = [];
  if (!String(env.BLUESKY_SERVICE_IDENTIFIER || "").trim()) missing.push("BLUESKY_SERVICE_IDENTIFIER");
  if (!String(env.BLUESKY_APP_PASSWORD || "").trim()) missing.push("BLUESKY_APP_PASSWORD");
  return missing;
}

export function blueskyPdsOrigin(
  env: BlueskySearchEnv
): { ok: true; origin: string } | { ok: false; kind: "invalid_configuration" } {
  const raw = String(env.BLUESKY_PDS_URL || DEFAULT_PDS).trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, kind: "invalid_configuration" };
  }
  if (url.protocol !== "https:" || PUBLIC_APPVIEW_HOSTS.has(url.hostname)) {
    return { ok: false, kind: "invalid_configuration" };
  }
  return { ok: true, origin: url.origin };
}

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 1;
  return Math.min(25, Math.max(1, Math.floor(limit)));
}

function failure(
  kind: BlueskySearchFailureKind,
  status: number | null,
  missing?: string[],
  retryAfterMs?: number
): BlueskySearchResult {
  const result = missing ? { ok: false as const, kind, status, missing } : { ok: false as const, kind, status };
  return retryAfterMs === undefined ? result : { ...result, retryAfterMs };
}

/** Delay-seconds or HTTP-date. Unparseable values are not guessed. */
export function retryAfterDelayMs(header: string | null, now: number): number | null {
  const raw = String(header || "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Math.ceil(Number(raw) * 1_000);
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}

export function retryWithinBudget(
  header: string | null,
  now: number
): { action: "retry"; waitMs: number } | { action: "defer"; waitMs: number | null } {
  const waitMs = retryAfterDelayMs(header, now);
  if (waitMs === null || waitMs > MAX_RATE_LIMIT_WAIT_MS) return { action: "defer", waitMs };
  return { action: "retry", waitMs };
}

export function responseLeftTrustedOrigin(requestedUrl: string, responseUrl: string): boolean {
  if (!responseUrl) return false;
  try {
    return new URL(responseUrl).origin !== new URL(requestedUrl).origin;
  } catch {
    return true;
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function postsFromBody(body: unknown): BlueskyPostRecord[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const posts = (body as { posts?: unknown }).posts;
  if (!Array.isArray(posts)) return null;
  const records: BlueskyPostRecord[] = [];
  for (const post of posts) {
    if (!post || typeof post !== "object") return null;
    const row = post as {
      uri?: unknown;
      record?: { text?: unknown; createdAt?: unknown };
      indexedAt?: unknown;
      author?: { handle?: unknown };
    };
    const uri = String(row.uri || "").trim();
    const text = String(row.record?.text || "").trim();
    if (!uri || !text) continue;
    records.push({
      uri,
      text,
      createdAt: String(row.record?.createdAt || row.indexedAt || "").trim() || null,
      authorHandle: String(row.author?.handle || "").trim() || null,
    });
  }
  return records;
}

async function authorizedFetch(input: {
  fetchImpl: FetchLike;
  url: string;
  accessJwt?: string;
  method: "GET" | "POST";
  body?: string;
  timeoutMs: number;
}): Promise<{ response: Response } | { timedOut: true } | { failed: true } | { redirected: true; status: number }> {
  const headers = new Headers();
  headers.set("accept", "application/json");
  if (input.body) headers.set("content-type", "application/json");
  if (input.accessJwt) {
    headers.set("authorization", `Bearer ${input.accessJwt}`);
    headers.set("atproto-proxy", "did:web:api.bsky.app#bsky_appview");
  }
  try {
    const response = await input.fetchImpl(input.url, {
      method: input.method,
      headers,
      body: input.body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    if (response.status >= 300 && response.status < 400) return { redirected: true, status: response.status };
    if (responseLeftTrustedOrigin(input.url, response.url)) return { redirected: true, status: response.status };
    return { response };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") return { timedOut: true };
    return { failed: true };
  }
}

export async function searchBlueskyPosts(input: {
  query: string;
  limit: number;
  env?: BlueskySearchEnv;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  now?: number;
}): Promise<BlueskySearchResult> {
  const env = input.env ?? process.env;
  const missing = missingBlueskySearchSettings(env);
  if (missing.length > 0) return failure("missing_configuration", null, missing);

  const origin = blueskyPdsOrigin(env);
  if (!origin.ok) return failure(origin.kind, null);

  const fetchImpl = input.fetchImpl ?? fetch;
  const sleep = input.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = input.timeoutMs ?? 8_000;
  const now = input.now ?? Date.now();
  const identifier = String(env.BLUESKY_SERVICE_IDENTIFIER || "").trim();
  const cacheKey = `${origin.origin}|${identifier}`;
  let accessJwt = sessionCache.get(cacheKey);
  if (!accessJwt || accessJwt.expiresAt <= now) {
    const created = await authorizedFetch({
      fetchImpl,
      url: `${origin.origin}/xrpc/com.atproto.server.createSession`,
      method: "POST",
      body: JSON.stringify({
        identifier,
        password: String(env.BLUESKY_APP_PASSWORD || ""),
      }),
      timeoutMs,
    });
    if ("timedOut" in created) return failure("timeout", null);
    if ("failed" in created) return failure("http_error", null);
    if ("redirected" in created) return failure("redirect_blocked", created.status);
    if (created.response.status === 401) return failure("unauthorized", 401);
    if (created.response.status === 403) return failure("forbidden", 403);
    if (created.response.status === 429) {
      const budget = retryWithinBudget(created.response.headers.get("retry-after"), now);
      return failure(budget.action === "defer" ? "deferred" : "rate_limited", 429, undefined, budget.waitMs ?? undefined);
    }
    if (!created.response.ok) return failure("http_error", created.response.status);
    const body = await readJson(created.response);
    const jwt =
      body && typeof body === "object" && !Array.isArray(body)
        ? String((body as { accessJwt?: unknown }).accessJwt || "").trim()
        : "";
    if (!jwt) return failure("invalid_response", created.response.status);
    accessJwt = { accessJwt: jwt, expiresAt: now + 10 * 60 * 1000 };
    sessionCache.set(cacheKey, accessJwt);
  }

  const limit = clampLimit(input.limit);
  const url = new URL(`${origin.origin}/xrpc/app.bsky.feed.searchPosts`);
  url.searchParams.set("q", input.query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("sort", "latest");

  let response = await authorizedFetch({
    fetchImpl,
    url: url.toString(),
    accessJwt: accessJwt.accessJwt,
    method: "GET",
    timeoutMs,
  });
  if ("timedOut" in response) return failure("timeout", null);
  if ("failed" in response) return failure("http_error", null);
  if ("redirected" in response) return failure("redirect_blocked", response.status);
  if (response.response.status === 429) {
    const budget = retryWithinBudget(response.response.headers.get("retry-after"), now);
    if (budget.action === "defer") return failure("deferred", 429, undefined, budget.waitMs ?? undefined);
    await sleep(budget.waitMs);
    response = await authorizedFetch({
      fetchImpl,
      url: url.toString(),
      accessJwt: accessJwt.accessJwt,
      method: "GET",
      timeoutMs,
    });
    if ("timedOut" in response) return failure("timeout", null);
    if ("failed" in response) return failure("http_error", null);
    if ("redirected" in response) return failure("redirect_blocked", response.status);
  }

  const status = response.response.status;
  if (status === 401) {
    sessionCache.delete(cacheKey);
    return failure("unauthorized", 401);
  }
  if (status === 403) return failure("forbidden", 403);
  if (status === 429) return failure("rate_limited", 429);
  if (!response.response.ok) return failure("http_error", status);

  const posts = postsFromBody(await readJson(response.response));
  if (!posts) return failure("invalid_response", status);
  return { ok: true, status, postCount: posts.length, posts };
}

const BLOCKING_KINDS = new Set<BlueskySearchFailureKind>([
  "unauthorized",
  "forbidden",
  "rate_limited",
  "deferred",
  "redirect_blocked",
  "timeout",
]);

export async function summarizeBlueskyTopics(input: {
  queries: string[];
  limit: number;
  env?: BlueskySearchEnv;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  search?: typeof searchBlueskyPosts;
}): Promise<BlueskyTopicSummary> {
  const search = input.search ?? searchBlueskyPosts;
  const topics: BlueskyTopicOutcome[] = [];
  let blockedKind: BlueskySearchFailureKind | null = null;

  for (let index = 0; index < input.queries.length; index += 1) {
    if (blockedKind) {
      topics.push({ index, outcome: "skipped", postCount: 0, kind: blockedKind });
      continue;
    }
    const result = await search({
      query: input.queries[index],
      limit: input.limit,
      env: input.env,
      fetchImpl: input.fetchImpl,
      sleep: input.sleep,
    });
    if (!result.ok) {
      topics.push({
        index,
        outcome: result.kind === "deferred" ? "deferred" : "failed",
        postCount: 0,
        kind: result.kind,
        retryAfterMs: result.retryAfterMs,
      });
      if (BLOCKING_KINDS.has(result.kind)) blockedKind = result.kind;
      continue;
    }
    topics.push({
      index,
      outcome: result.postCount === 0 ? "empty" : "found",
      postCount: result.postCount,
    });
  }

  const completed = topics.filter((topic) => topic.outcome === "found" || topic.outcome === "empty");
  const deferred = topics.some((topic) => topic.outcome === "deferred" || topic.kind === "deferred");
  const unfinished = topics.some(
    (topic) => topic.outcome === "failed" || topic.outcome === "deferred" || topic.outcome === "skipped"
  );
  return {
    ok: completed.length > 0,
    partial: completed.length > 0 && unfinished,
    empty: completed.length > 0 && completed.every((topic) => topic.outcome === "empty") && !unfinished,
    deferred: completed.length === 0 && deferred,
    topics,
    storedPeople: 0,
  };
}

export function configuredBlueskyTopics(env: BlueskySearchEnv): string[] | null {
  const raw = String(env.BLUESKY_TOPIC_QUERIES || "").trim();
  if (!raw) return null;
  const topics = raw
    .split(",")
    .map((topic) => topic.trim())
    .filter((topic) => topic.length > 0 && topic.length <= 80)
    .slice(0, 5);
  return topics.length > 0 ? topics : null;
}
