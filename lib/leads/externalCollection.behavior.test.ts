import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  disabledExternalLeadCollection,
  EXTERNAL_LEAD_PROVIDERS,
  externalLeadCollectionDecision,
  isActionableCustomerLead,
  mockSocialLeadsAllowed,
  PERMITTED_STORED_LEAD_ORIGINS,
  prohibitedSocialLeadProvider,
  socialLeadMayBecomeContact,
} from "./externalCollectionPolicy.ts";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

type SafetyState = {
  tables: Record<string, Array<Record<string, unknown>>>;
  upserts: Array<{ table: string; payload: Record<string, unknown> }>;
  updates: number;
  updatePayloads: Array<{ table: string; payload: Record<string, unknown> }>;
  onRead?: (table: string, row: Record<string, unknown> | null) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null;
};

const safety: SafetyState = {
  tables: {},
  upserts: [],
  updates: 0,
  updatePayloads: [],
};

(globalThis as typeof globalThis & { __leadSafetyTest: SafetyState }).__leadSafetyTest = safety;

const root = path.resolve(import.meta.dirname, "../..");

registerHooks({
  load(url, context, nextLoad) {
    if (url === "teststub:lead-safety-google") {
      return {
        format: "module",
        shortCircuit: true,
        source: "export default function GoogleProvider(){ return { id: 'google' }; }\n",
      };
    }
    if (url === "teststub:lead-safety-next-auth") {
      return {
        format: "module",
        shortCircuit: true,
        source: "export async function getServerSession(){ return null; }\n",
      };
    }
    if (url !== "teststub:lead-safety-supabase") return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        function rowsFor(table, filters, max) {
          const state = globalThis.__leadSafetyTest;
          return (state.tables[table] || []).filter((row) =>
            filters.every((filter) => {
              if (filter[2] === "in") return filter[1].includes(row[filter[0]]);
              return row[filter[0]] === filter[1];
            })
          ).slice(0, max);
        }
        function builder(table) {
          const filters = [];
          let max = 100000;
          const api = {
            select() { return api; },
            eq(column, value) { filters.push([column, value]); return api; },
            neq() { return api; },
            not() { return api; },
            or() { return api; },
            order() { return api; },
            limit(value) { max = Number(value) || max; return api; },
            in(column, values) { filters.push([column, values, "in"]); return api; },
            update(payload) {
              globalThis.__leadSafetyTest.updates += 1;
              globalThis.__leadSafetyTest.updatePayloads.push({ table, payload });
              return api;
            },
            insert(payload) {
              globalThis.__leadSafetyTest.upserts.push({ table, payload, op: "insert" });
              return api;
            },
            upsert(payload) {
              globalThis.__leadSafetyTest.upserts.push({ table, payload, op: "upsert" });
              return api;
            },
            async maybeSingle() {
              const found = rowsFor(table, filters, max)[0] || null;
              const hook = globalThis.__leadSafetyTest.onRead;
              const data = hook ? await hook(table, found) : found;
              return { data, error: null };
            },
            async single() {
              const found = rowsFor(table, filters, max)[0] || null;
              if (!found && table === "contact_manager_items") {
                const last = globalThis.__leadSafetyTest.upserts.at(-1);
                return { data: last ? { id: "contact-1", ...last.payload } : null, error: null };
              }
              return { data: found, error: null };
            },
            then(resolve, reject) {
              return Promise.resolve({ data: rowsFor(table, filters, max), error: null, count: null }).then(resolve, reject);
            },
          };
          return api;
        }
        export function createClient() {
          return { from(table) { return builder(table); }, async rpc(name) {
            if (name === "contact_transition_send_ready") return { data: true, error: null };
            throw new Error("Unexpected RPC");
          } };
        }
      `,
    };
  },
  resolve(specifier, context, nextResolve) {
    if (specifier === "next-auth/providers/google") {
      return { url: "teststub:lead-safety-google", shortCircuit: true };
    }
    if (specifier === "next-auth/next") {
      return { url: "teststub:lead-safety-next-auth", shortCircuit: true };
    }
    if (specifier === "@supabase/supabase-js") {
      return { url: "teststub:lead-safety-supabase", shortCircuit: true };
    }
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

const previousEnv = {
  NODE_ENV: process.env.NODE_ENV,
  VERCEL_ENV: process.env.VERCEL_ENV,
  CRON_SECRET: process.env.CRON_SECRET,
  CONTACT_SEND_MODE: process.env.CONTACT_SEND_MODE,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  ENABLE_MOCK_LEADS: process.env.ENABLE_MOCK_LEADS,
};

let externalCalls = 0;
const originalFetch = globalThis.fetch;

function restoreEnv(name: keyof typeof previousEnv) {
  const value = previousEnv[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

before(() => {
  process.env.CONTACT_SEND_MODE = "ready";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  process.env.CRON_SECRET = "cron-test-secret";
  globalThis.fetch = async () => {
    externalCalls += 1;
    throw new Error("external lead collection was called");
  };
});

after(() => {
  globalThis.fetch = originalFetch;
  for (const name of Object.keys(previousEnv) as Array<keyof typeof previousEnv>) {
    restoreEnv(name);
  }
});

function localhostRequest(url: string, init?: RequestInit & { userId?: string }) {
  const headers = new Headers(init?.headers);
  headers.set("host", "localhost:3000");
  if (init?.userId) headers.set("x-autoaffi-user-id", init.userId);
  return new Request(url, { ...init, headers });
}

describe("external lead collection policy", () => {
  it("refuses every provider on its own and has no combined enable switch", () => {
    const decisions = EXTERNAL_LEAD_PROVIDERS.map((provider) =>
      externalLeadCollectionDecision(provider)
    );
    assert.equal(decisions.length, EXTERNAL_LEAD_PROVIDERS.length);
    for (const decision of decisions) {
      assert.equal(decision.allowed, false);
      assert.equal(decision.state, "disabled");
      assert.ok(decision.reason.length > 0);
    }
    const youtube = decisions.find((item) => item.provider === "youtube");
    const bluesky = decisions.find((item) => item.provider === "bluesky");
    assert.notEqual(youtube?.reason, bluesky?.reason);
    const batch = disabledExternalLeadCollection({
      route: "/api/cron/social-lead-refresh",
      providers: ["youtube", "bluesky", "reddit"],
    });
    assert.deepEqual(
      batch.providers.map((item) => item.provider),
      ["youtube", "bluesky", "reddit"]
    );
    assert.ok(batch.providers.every((item) => item.allowed === false));
  });

  it("allowlists stored origins and refuses unknown, empty, conflicting, and pasted rows", () => {
    assert.deepEqual(PERMITTED_STORED_LEAD_ORIGINS, []);
    assert.equal(
      prohibitedSocialLeadProvider({
        source: "youtube",
        source_platform: "youtube",
        source_type: "youtube_comment",
      }),
      "youtube"
    );
    assert.equal(
      prohibitedSocialLeadProvider({
        source: "manual_scan",
        source_platform: "youtube",
        source_type: "manual_scan",
      }),
      "youtube"
    );
    assert.equal(prohibitedSocialLeadProvider({ source: "ig" }), "instagram");
    assert.equal(prohibitedSocialLeadProvider({ source: "yt", source_type: "comment" }), "youtube");
    assert.equal(prohibitedSocialLeadProvider({ source: "bsky" }), "bluesky");
    assert.equal(prohibitedSocialLeadProvider({ source: "fb" }), "facebook");
    assert.equal(prohibitedSocialLeadProvider({ source: "tw" }), "x");
    assert.equal(prohibitedSocialLeadProvider({ source: "hn" }), "hacker_news");
    const denied = [
      {},
      { source: "", source_platform: "  ", source_type: null },
      { source: "newsletter" },
      { source: "form", source_type: "opt_in" },
      { source: "manual_scan", source_platform: "manual_scan", source_type: "manual_scan" },
      { source: "manual_scan", source_platform: "youtube", source_type: "manual_scan" },
      { source: "qr-leads", source_type: "qr-leads" },
      { source: "lead_engine" },
    ];
    for (const row of denied) {
      assert.equal(isActionableCustomerLead(row), false);
      assert.equal(socialLeadMayBecomeContact(row), false);
    }
    assert.equal(
      socialLeadMayBecomeContact({
        source: "bluesky",
        source_type: "bluesky_search_post",
      }),
      false
    );
  });

  it("keeps synthetic social rows out of production even when the flag is set", () => {
    assert.equal(
      mockSocialLeadsAllowed({
        nodeEnv: "production",
        vercelEnv: "production",
        flag: "true",
      }),
      false
    );
    assert.equal(
      mockSocialLeadsAllowed({
        nodeEnv: "development",
        vercelEnv: "production",
        flag: "true",
      }),
      false
    );
    assert.equal(
      mockSocialLeadsAllowed({
        nodeEnv: "test",
        vercelEnv: "preview",
        flag: "true",
      }),
      true
    );
    assert.equal(
      mockSocialLeadsAllowed({
        nodeEnv: "test",
        vercelEnv: "preview",
        flag: "false",
      }),
      false
    );
  });
});

describe("collector routes make no external calls", () => {
  it("rejects an unauthorized cron call before collection", async () => {
    externalCalls = 0;
    const { GET } = await import("../../app/api/cron/social-lead-refresh/route.ts");
    const response = await GET(
      new Request("https://autoaffi.test/api/cron/social-lead-refresh", {
        headers: { authorization: "Bearer wrong" },
      })
    );
    assert.equal(response.status, 401);
    assert.equal(externalCalls, 0);
  });

  it("returns each disabled provider for an authorized cron call", async () => {
    externalCalls = 0;
    safety.upserts = [];
    const { GET } = await import("../../app/api/cron/social-lead-refresh/route.ts");
    const response = await GET(
      new Request("https://autoaffi.test/api/cron/social-lead-refresh?force=true", {
        headers: { authorization: "Bearer cron-test-secret" },
      })
    );
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error, "LEAD_COLLECTION_DISABLED");
    assert.deepEqual(
      body.providers.map((item: { provider: string; allowed: boolean }) => item.provider),
      ["youtube", "bluesky", "reddit", "telegram", "mlgs"]
    );
    assert.ok(body.providers.every((item: { allowed: boolean }) => item.allowed === false));
    assert.equal(externalCalls, 0);
    assert.equal(safety.upserts.length, 0);

    process.env.BLUESKY_SCHEDULED_SEARCH = "true";
    const isolatedFlag = await GET(
      new Request("https://autoaffi.test/api/cron/social-lead-refresh?force=true", {
        headers: { authorization: "Bearer cron-test-secret" },
      })
    );
    assert.equal(isolatedFlag.status, 503);
    assert.equal((await isolatedFlag.json()).error, "LEAD_COLLECTION_DISABLED");
    assert.equal(externalCalls, 0);
    delete process.env.BLUESKY_SCHEDULED_SEARCH;
  });

  it("disables public previews before any fetch", async () => {
    externalCalls = 0;
    const bluesky = await import("../../app/api/social/public-feeds/bluesky/preview/route.ts");
    const reddit = await import("../../app/api/social/public-feeds/reddit/preview/route.ts");
    const feeds = await import("../../app/api/social/public-feeds/preview/route.ts");
    const blueskyResponse = await bluesky.GET(
      new Request("https://autoaffi.test/api/social/public-feeds/bluesky/preview") as never
    );
    const redditResponse = await reddit.GET(
      new Request("https://autoaffi.test/api/social/public-feeds/reddit/preview") as never
    );
    const feedResponse = await feeds.GET(
      new Request("https://autoaffi.test/api/social/public-feeds/preview") as never
    );
    assert.equal(blueskyResponse.status, 503);
    assert.equal(redditResponse.status, 503);
    assert.equal(feedResponse.status, 503);
    const feedBody = await feedResponse.json();
    assert.deepEqual(
      feedBody.providers.map((item: { provider: string }) => item.provider),
      ["hacker_news", "devto"]
    );
    assert.equal(externalCalls, 0);
  });

  it("keeps YouTube comment collection unauthorized, then disabled, with no outbound call", async () => {
    externalCalls = 0;
    const { POST } = await import("../../app/api/social/youtube/comments/route.ts");
    const anonymous = await POST(
      new Request("https://autoaffi.test/api/social/youtube/comments", {
        method: "POST",
        headers: { host: "autoaffi.com", "content-type": "application/json" },
        body: JSON.stringify({
          videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          save: true,
        }),
      }) as never
    );
    assert.equal(anonymous.status, 401);
    assert.equal(externalCalls, 0);

    const signedIn = await POST(
      localhostRequest("https://autoaffi.test/api/social/youtube/comments", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          save: true,
          userId: USER_B,
        }),
      }) as never
    );
    const body = await signedIn.json();
    assert.equal(signedIn.status, 503);
    assert.equal(body.providers[0].provider, "youtube");
    assert.equal(body.providers[0].allowed, false);
    assert.equal(externalCalls, 0);
  });

  it("disables pasted-text scoring after auth and does not write a lead", async () => {
    externalCalls = 0;
    safety.upserts = [];
    const { POST } = await import("../../app/api/dashboard/lead-engine/route.ts");
    const pasted = "https://www.youtube.com/watch?v=dQw4w9WgXcQ please help me start";
    const anonymous = await POST(
      new Request("https://autoaffi.test/api/dashboard/lead-engine", {
        method: "POST",
        headers: { host: "autoaffi.com", "content-type": "application/json" },
        body: JSON.stringify({ input: pasted, source: "youtube" }),
      })
    );
    assert.equal(anonymous.status, 401);
    const response = await POST(
      localhostRequest("https://autoaffi.test/api/dashboard/lead-engine", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          input: pasted,
          source: "youtube",
          source_platform: "youtube",
        }),
      })
    );
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error, "MANUAL_LEAD_SCAN_DISABLED");
    assert.equal(body.state, "disabled");
    assert.equal(JSON.stringify(body).includes(pasted), false);
    assert.equal(body.result, undefined);
    assert.equal(externalCalls, 0);
    assert.equal(safety.upserts.length, 0);
  });

  it("blocks telegram lead scanning after auth and before getUpdates", async () => {
    externalCalls = 0;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const { GET } = await import("../../app/api/social/telegram/updates/route.ts");
    const unauthorized = await GET(
      new Request("https://autoaffi.test/api/social/telegram/updates") as never
    );
    assert.equal(unauthorized.status, 401);
    process.env.NODE_ENV = previousNodeEnv;
    const authorized = await GET(
      new Request("https://autoaffi.test/api/social/telegram/updates?saveSources=true", {
        headers: { authorization: "Bearer cron-test-secret" },
      }) as never
    );
    if (process.env.NODE_ENV === "production") {
      assert.equal(authorized.status, 503);
    } else {
      assert.equal(authorized.status, 503);
    }
    assert.equal(externalCalls, 0);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });
});

describe("customer reads and contact handoff", () => {
  it("drops stored third-party signals from the lead engine response", async () => {
    externalCalls = 0;
    safety.tables.lead_signals = [
      {
        id: "yt-1",
        user_id: USER_A,
        source: "youtube",
        source_platform: "youtube",
        source_type: "youtube_comment",
        snippet: "hidden third-party comment",
        source_text: "hidden third-party comment",
        status: "new",
        temperature: "HOT",
        score: 90,
        created_at: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "own-1",
        user_id: USER_A,
        source: "manual_scan",
        source_platform: "manual_scan",
        source_type: "manual_scan",
        snippet: "A note I saved myself",
        status: "new",
        temperature: "WARM",
        score: 10,
        created_at: "2026-12-02T00:00:00.000Z",
        why: [],
        why_matched: [],
        tags: [],
      },
      {
        id: "other-user",
        user_id: USER_B,
        source: "manual_scan",
        source_platform: "manual_scan",
        source_type: "manual_scan",
        snippet: "belongs to someone else",
        status: "new",
        temperature: "HOT",
        score: 10,
        created_at: "2026-12-03T00:00:00.000Z",
      },
    ];
    const { GET } = await import("../../app/api/dashboard/lead-engine/route.ts");
    const response = await GET(
      localhostRequest("https://autoaffi.test/api/dashboard/lead-engine", { userId: USER_A })
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(
      body.items.map((item: { id: string }) => item.id),
      []
    );
    assert.equal(JSON.stringify(body).includes("hidden third-party comment"), false);
    assert.equal(JSON.stringify(body).includes("A note I saved myself"), false);
    assert.equal(externalCalls, 0);
  });

  it("refuses a third-party comment and a forged source label, and still accepts a QR lead", async () => {
    safety.upserts = [];
    safety.tables.lead_signals = [
      {
        id: "yt-1",
        user_id: USER_A,
        source: "youtube",
        source_platform: "youtube",
        source_type: "youtube_comment",
        temperature: "hot",
        snippet: "hidden third-party comment",
      },
      {
        id: "scan-1",
        user_id: USER_A,
        source: "manual_scan",
        source_platform: "manual_scan",
        source_type: "manual_scan",
        temperature: "warm",
        snippet: "pasted note",
      },
      {
        id: "unknown-1",
        user_id: USER_A,
        source: null,
        source_platform: "",
        source_type: "legacy_unknown",
        temperature: "hot",
        snippet: "unclassified row",
      },
    ];
    safety.tables.qr_leads = [
      {
        id: "qr-1",
        user_id: USER_A,
        name: "Ada",
        email: "ada@example.com",
        phone: null,
        message: "Please contact me",
        source_type: "etsy_qr",
      },
    ];
    safety.tables.business_pipeline = [
      {
        id: "biz-1",
        user_id: USER_A,
        target_id: "target-1",
        status: "new",
        score: 80,
        why: ["fit"],
        contact_strategy: null,
      },
    ];
    safety.tables.business_targets = [
      {
        id: "target-1",
        name: "North Shop",
        category: "retail",
        city: "Stockholm",
        country: "SE",
        website: "https://north.example",
        phone: "+460000",
      },
    ];

    const { POST } = await import("../../app/api/leads-hub/send-to-contact-manager/route.ts");

    const comment = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "social-lead-engine",
          leadId: "yt-1",
          source: "manual_scan",
          email: "forged@example.com",
          name: "Forged",
        }),
      })
    );
    const commentBody = await comment.json();
    assert.equal(comment.status, 403);
    assert.equal(commentBody.error, "PROHIBITED_SOCIAL_LEAD");
    assert.equal(JSON.stringify(commentBody).includes("hidden third-party comment"), false);
    assert.equal(safety.upserts.length, 0);

    const pasted = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "social-lead-engine",
          leadId: "scan-1",
          source: "qr-leads",
          email: "forged@example.com",
          name: "Forged",
        }),
      })
    );
    assert.equal(pasted.status, 403);
    assert.equal((await pasted.json()).error, "PROHIBITED_SOCIAL_LEAD");
    assert.equal(safety.upserts.length, 0);

    const unknown = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "social-lead-engine",
          leadId: "unknown-1",
          source: "qr-leads",
          source_type: "qr-leads",
          email: "forged@example.com",
        }),
      })
    );
    assert.equal(unknown.status, 403);
    assert.equal(safety.upserts.length, 0);

    const forgedQr = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "qr-leads",
          leadId: "yt-1",
          email: "forged@example.com",
          name: "Forged",
        }),
      })
    );
    assert.equal(forgedQr.status, 404);
    assert.equal(safety.upserts.length, 0);

    const otherUser = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_B,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "qr-leads",
          leadId: "qr-1",
          email: "forged@example.com",
        }),
      })
    );
    assert.equal(otherUser.status, 404);
    assert.equal(safety.upserts.length, 0);

    const qr = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "qr-leads",
          leadId: "qr-1",
          email: "forged@example.com",
          name: "Forged",
        }),
      })
    );
    const qrBody = await qr.json();
    assert.equal(qr.status, 200);
    assert.equal(qrBody.ok, true);
    assert.equal(safety.upserts.length, 1);
    assert.equal(safety.upserts[0].payload.email, "ada@example.com");
    assert.equal(safety.upserts[0].payload.source_type, "qr-leads");
    assert.notEqual(safety.upserts[0].payload.email, "forged@example.com");

    const business = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: "business-finder",
          leadId: "biz-1",
          email: "forged@example.com",
        }),
      })
    );
    const businessBody = await business.json();
    assert.equal(business.status, 200);
    assert.equal(businessBody.ok, true);
    assert.equal(safety.upserts[1].payload.source_type, "business-finder");
    assert.equal(safety.upserts[1].payload.name, "North Shop");
    assert.equal(safety.upserts[1].payload.email, null);
  });
});

describe("contact manager release routes", () => {
  const contactA = "33333333-3333-4333-8333-333333333333";
  const contactB = "44444444-4444-4444-8444-444444444444";

  function resetSafety() {
    safety.tables = {};
    safety.upserts = [];
    safety.updates = 0;
    safety.updatePayloads = [];
    delete safety.onRead;
  }

  it("keeps a stop on reimport and does not grant a send for a new id", async () => {
    resetSafety();
    safety.tables.qr_leads = [
      { id: "qr-1", user_id: USER_A, name: "Ada", email: "ada@example.com", phone: null, message: "Please contact me", source_type: "etsy_qr" },
      { id: "qr-2", user_id: USER_A, name: "Bea", email: "bea@example.com", phone: null, message: "Another request", source_type: "etsy_qr" },
    ];
    safety.tables.contact_manager_items = [
      {
        id: contactA,
        user_id: USER_A,
        source_type: "qr-leads",
        source_record_id: "qr-1",
        status: "stop_contact",
        do_not_contact: true,
        do_not_contact_reason: "Asked to stop",
        notes: "Keep this note",
        name: "Ada",
        email: "ada@example.com",
      },
    ];

    const { POST } = await import("../../app/api/leads-hub/send-to-contact-manager/route.ts");
    const same = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceId: "qr-leads", leadId: "qr-1" }),
      })
    );
    const sameBody = await same.json();
    assert.equal(same.status, 200);
    assert.equal(sameBody.conflict, true);
    assert.equal(sameBody.contactItem.do_not_contact, true);
    assert.equal(sameBody.contactItem.do_not_contact_reason, "Asked to stop");
    assert.equal(sameBody.contactItem.notes, "Keep this note");
    assert.equal(sameBody.contactItem.suggested_opener, null);
    assert.equal(safety.upserts.length, 0);

    const fresh = await POST(
      localhostRequest("https://autoaffi.test/api/leads-hub/send-to-contact-manager", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceId: "qr-leads", leadId: "qr-2" }),
      })
    );
    const freshBody = await fresh.json();
    assert.equal(fresh.status, 200);
    assert.equal(freshBody.reason, "PURPOSE_NOT_VERIFIED");
    assert.equal(safety.upserts.length, 1);
    assert.equal(safety.upserts[0].payload.source_record_id, "qr-2");
    assert.notEqual(safety.upserts[0].payload.source_record_id, "qr-1");
  });

  it("preserves a stop when status, an empty reason, or follow-up fields arrive", async () => {
    resetSafety();
    safety.tables.contact_manager_items = [
      {
        id: contactA,
        user_id: USER_A,
        source_type: "qr-leads",
        status: "new",
        do_not_contact: true,
        do_not_contact_reason: "Asked to stop",
      },
    ];
    const { POST } = await import("../../app/api/contact-manager/update-item/route.ts");

    const contacted = await POST(
      localhostRequest("https://autoaffi.test/api/contact-manager/update-item", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: contactA, status: "contacted", do_not_contact_reason: "   " }),
      })
    );
    assert.equal(contacted.status, 200);
    assert.equal(safety.updatePayloads.at(-1)?.payload.do_not_contact, true);
    assert.equal(safety.updatePayloads.at(-1)?.payload.do_not_contact_reason, "Asked to stop");

    const followUp = await POST(
      localhostRequest("https://autoaffi.test/api/contact-manager/update-item", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: contactA, next_follow_up_at: "2030-01-01T00:00:00.000Z" }),
      })
    );
    assert.equal(followUp.status, 409);
    assert.equal((await followUp.json()).error, "STOP_HAS_PRIORITY");

    const combined = await POST(
      localhostRequest("https://autoaffi.test/api/contact-manager/update-item", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: contactA,
          status: "stop_contact",
          next_step: "Send another pitch",
          next_follow_up_at: "2030-01-01T00:00:00.000Z",
        }),
      })
    );
    assert.equal(combined.status, 200);
    const written = safety.updatePayloads.at(-1)?.payload;
    assert.equal(written?.do_not_contact, true);
    assert.equal(written?.status, "stop_contact");
    assert.equal(written?.next_follow_up_at, null);
    assert.equal(written?.next_step, null);
    assert.equal(written?.suggested_opener, null);
  });

  it("stores a hidden stop without returning the hidden post", async () => {
    resetSafety();
    safety.tables.contact_manager_items = [
      {
        id: contactA,
        user_id: USER_A,
        source_type: "social-lead-engine",
        status: "new",
        name: "Hidden Person",
        email: "hidden@example.com",
        do_not_contact: false,
      },
    ];
    const { POST } = await import("../../app/api/contact-manager/update-item/route.ts");
    const response = await POST(
      localhostRequest("https://autoaffi.test/api/contact-manager/update-item", {
        method: "POST",
        userId: USER_A,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: contactA, do_not_contact: true, do_not_contact_reason: "Stop" }),
      })
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.stored, "stop");
    assert.equal(JSON.stringify(body).includes("Hidden Person"), false);
    assert.equal(JSON.stringify(body).includes("hidden@example.com"), false);
    assert.equal(safety.updatePayloads.at(-1)?.payload.do_not_contact, true);

    const other = await POST(
      localhostRequest("https://autoaffi.test/api/contact-manager/update-item", {
        method: "POST",
        userId: USER_B,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: contactA, status: "won" }),
      })
    );
    assert.equal(other.status, 404);
  });

  it("filters overview by owner and viewable source before the page limit", async () => {
    resetSafety();
    safety.tables.contact_manager_items = [
      { id: contactA, user_id: USER_A, source_type: "qr-leads", status: "stop_contact", do_not_contact: true, do_not_contact_reason: "Stop", name: "Ada", is_archived: false, suggested_opener: "Pitch Ada", next_step: "Follow up" },
      { id: contactB, user_id: USER_A, source_type: "social-lead-engine", status: "new", name: "Social Person", email: "social@example.com", is_archived: false },
      { id: "55555555-5555-4555-8555-555555555555", user_id: USER_B, source_type: "qr-leads", status: "new", name: "Other Owner", is_archived: false },
      { id: "66666666-6666-4666-8666-666666666666", user_id: USER_A, source_type: "qr-leads", status: "new", name: "Archived Ada", is_archived: true },
      { id: "77777777-7777-4777-8777-777777777777", user_id: USER_A, source_type: "business-finder", status: "new", name: "North Shop", is_archived: false },
    ];
    const { GET } = await import("../../app/api/contact-manager/overview/route.ts");
    const response = await GET(
      localhostRequest("https://autoaffi.test/api/contact-manager/overview?limit=1", { userId: USER_A })
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.count, 1);
    assert.equal(body.items[0].source_type, "qr-leads");
    assert.equal(body.items[0].suggested_opener, null);
    assert.equal(body.items[0].next_step, null);
    assert.equal(body.items[0].do_not_contact, true);
    assert.equal(JSON.stringify(body).includes("Social Person"), false);
    assert.equal(JSON.stringify(body).includes("Other Owner"), false);
    assert.equal(JSON.stringify(body).includes("Archived Ada"), false);
  });

  it("rebuilds the daily brief and withholds a previously stored narrative", async () => {
    resetSafety();
    safety.tables.contact_manager_daily_briefs = [
      {
        user_id: USER_A,
        title: "Old pitch",
        summary: "Find people on Reddit and contact Hidden Person",
        manual_lead_task: "Comment in Facebook groups",
        hot_lead_ids: [],
      },
    ];
    safety.tables.contact_manager_items = [
      { id: contactA, user_id: USER_A, source_type: "social-lead-engine", name: "Hidden Person", is_archived: false },
      { id: contactB, user_id: USER_A, source_type: "qr-leads", name: "Visible Ada", email: "ada@example.com", is_archived: false },
    ];
    const reader = await import("../../app/api/contact-manager/daily-brief/route.ts");
    const response = await reader.GET(localhostRequest("https://autoaffi.test/api/contact-manager/daily-brief", { userId: USER_A }));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.brief.meta.contactActions, "blocked");
    assert.equal(body.brief.messageSuggestions, null);
    assert.equal(JSON.stringify(body).includes("Hidden Person"), false);
    assert.equal(JSON.stringify(body).includes("Reddit"), false);
    assert.equal(JSON.stringify(body).includes("Facebook"), false);

    const cron = await import("../../app/api/cron/contact-manager/daily-brief/route.ts");
    const cronResponse = await cron.GET(
      new Request("https://autoaffi.test/api/cron/contact-manager/daily-brief", {
        headers: { authorization: "Bearer cron-test-secret" },
      })
    );
    const cronBody = await cronResponse.json();
    assert.equal(cronResponse.status, 200);
    assert.equal(cronBody.generated, 1);
    const savedBrief = JSON.stringify(safety.upserts);
    assert.equal(savedBrief.includes("Reddit"), false);
    assert.equal(savedBrief.includes("Facebook"), false);
    assert.equal(savedBrief.includes("Hidden Person"), false);
    assert.equal(savedBrief.includes("Visible Ada"), false);
    assert.equal(savedBrief.includes("ada@example.com"), false);
  });

  it("does not call Gmail for a stop, an unknown purpose, another user, or two concurrent attempts", async () => {
    resetSafety();
    const callsBefore = externalCalls;
    safety.tables.contact_manager_items = [
      { id: contactA, user_id: USER_A, source_type: "qr-leads", status: "stop_contact", do_not_contact: true, do_not_contact_reason: "Stop", email: "ada@example.com", name: "Ada", is_archived: false },
      { id: contactB, user_id: USER_A, source_type: "business-finder", status: "new", do_not_contact: false, email: "shop@example.com", name: "North Shop", is_archived: false },
    ];
    const { POST } = await import("../../app/api/contact-manager/send-email/route.ts");
    const send = (id: string, userId = USER_A) =>
      POST(
        localhostRequest("https://autoaffi.test/api/contact-manager/send-email", {
          method: "POST",
          userId,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ contactId: id, message: "Hello" }),
        })
      );

    const stopped = await send(contactA);
    assert.equal(stopped.status, 403);
    assert.equal((await stopped.json()).error, "STOP_HAS_PRIORITY");

    const unknownPurpose = await send(contactB);
    const unknownBody = await unknownPurpose.json();
    assert.equal(unknownPurpose.status, 403);
    assert.equal(unknownBody.error, "PURPOSE_NOT_VERIFIED");

    const otherUser = await send(contactB, USER_B);
    assert.equal(otherUser.status, 400);

    const [first, second] = await Promise.all([send(contactB), send(contactB)]);
    assert.equal(first.status, 403);
    assert.equal(second.status, 403);
    assert.equal(externalCalls, callsBefore);
    assert.equal(safety.upserts.some((row) => row.table === "contact_manager_activity_log"), false);
  });
});
