import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { ONE_REPLY_INTENT } from "./contactRelease";
import { legacySendDecision, receiveLegacySend } from "./legacySendGuard";

const USER_A = "11111111-1111-4111-8111-111111111111";
const OLD = "fc6124295a98b96806218e6be805f07174377c7d";
const ROOT = path.resolve(import.meta.dirname, "../..");
const BASELINE = path.join(ROOT, "db/review/contact-release-production-baseline.sql");
const DRAFT = path.join(ROOT, "db/review/contact-release-production-draft.sql");
const PG_BIN = "/usr/lib/postgresql/16/bin";
const PORT = "54344";
const ASSET = "77777777-7777-4777-8777-777777777777";
const INBOX = "55555555-5555-4555-8555-555555555555";
const TOKEN = "66666666-6666-4666-8666-666666666666";
const STATES = ["sent", "reserved", "delivering", "unclear", "stopped"] as const;

(process.env as { NODE_ENV?: string }).NODE_ENV = "test";

type Row = Record<string, unknown>;
type RouteState = {
  tables: Record<string, Row[]>;
  queried: string[];
  failContactUpdate: boolean;
};

const state: RouteState = { tables: {}, queried: [], failContactUpdate: false };
(globalThis as typeof globalThis & { __rollbackRoute: RouteState }).__rollbackRoute = state;
let gmailCalls = 0;
let pgRoot = "";

registerHooks({
  load(url, context, nextLoad) {
    if (url === "teststub:rollback-google") {
      return { format: "module", shortCircuit: true, source: "export default function GoogleProvider(){ return { id: 'google' }; }\n" };
    }
    if (url === "teststub:rollback-auth") {
      return { format: "module", shortCircuit: true, source: "export async function getServerSession(){ return null; }\n" };
    }
    if (url === "teststub:rollback-crypto") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export function encryptInboxToken(value) { return value; }
          export function encryptInboxTokenNullable(value) { return value ?? null; }
          export function revealStoredInboxTokens(row) { return row; }
        `,
      };
    }
    if (url !== "teststub:rollback-supabase") return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        const state = globalThis.__rollbackRoute;
        function builder(table) {
          state.queried.push(table);
          const filters = [];
          const api = {
            failed: false,
            select() { return api; },
            eq(column, value) { filters.push([column, value]); return api; },
            neq() { return api; },
            not() { return api; },
            or() { return api; },
            gte() { return api; },
            lt() { return api; },
            order() { return api; },
            limit() { return api; },
            in() { return api; },
            insert() { return api; },
            update() {
              if (table === "contact_manager_items" && state.failContactUpdate) api.failed = true;
              return api;
            },
            maybeSingle() {
              if (api.failed) return Promise.resolve({ data: null, error: { message: "CONTACT_UPDATE_FAILED" } });
              const rows = (state.tables[table] || []).filter((row) => filters.every(([column, value]) => String(row[column]) === String(value)));
              return Promise.resolve({ data: rows[0] || null, error: null });
            },
            then(resolve, reject) {
              if (api.failed) return Promise.resolve({ data: null, error: { message: "CONTACT_UPDATE_FAILED" } }).then(resolve, reject);
              return Promise.resolve({ data: [], error: null }).then(resolve, reject);
            },
          };
          return api;
        }
        export function createClient() {
          return { from(table) { return builder(table); }, async rpc(name) {
            if (name === "contact_transition_send_ready") return { data: true, error: null };
            return { data: null, error: { message: "RPC_MISSING" } };
          } };
        }
      `,
    };
  },
  resolve(specifier, context, nextResolve) {
    if (specifier === "next-auth/providers/google") return { url: "teststub:rollback-google", shortCircuit: true };
    if (specifier === "next-auth/next") return { url: "teststub:rollback-auth", shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return { url: "teststub:rollback-supabase", shortCircuit: true };
    if (specifier === "@/lib/inboxTokenCrypto") return { url: "teststub:rollback-crypto", shortCircuit: true };
    if (specifier === "next/server") return { url: pathToFileURL(path.join(ROOT, "node_modules/next/server.js")).href, shortCircuit: true };
    if (specifier.startsWith("@/")) return { url: pathToFileURL(path.join(ROOT, `${specifier.slice(2)}.ts`)).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

function pgEnv(database = "contact_release_test"): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    NODE_ENV: process.env.NODE_ENV,
    PGHOST: path.join(pgRoot, "sock"),
    PGPORT: PORT,
    PGUSER: "contact_release_test",
    PGDATABASE: database,
  };
}

function psql(statement: string): string {
  const result = spawnSync("/usr/bin/psql", ["-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", statement], { encoding: "utf8", env: pgEnv() });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "SQL_FAILED");
  return result.stdout.trim();
}

function asRole(role: string, statement: string): string {
  return psql(`begin; set local role ${role}; ${statement}; commit;`);
}

function request(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
    body: JSON.stringify(body),
  });
}

function seedInbox(contact?: Row) {
  state.queried = [];
  state.failContactUpdate = false;
  state.tables = {
    user_connected_inboxes: [{
      id: INBOX,
      user_id: USER_A,
      provider: "gmail",
      email: "owner@example.com",
      display_name: "Owner",
      status: "connected",
      is_active: true,
      send_enabled: true,
      connected_at: "2026-01-01T00:00:00.000Z",
    }],
    user_connected_inbox_tokens: [{
      id: TOKEN,
      inbox_id: INBOX,
      user_id: USER_A,
      provider: "gmail",
      access_token: "synthetic-access-token",
      refresh_token: null,
      token_type: "Bearer",
      scope: "gmail.send",
      expires_at: "2099-01-01T00:00:00.000Z",
      is_active: true,
      metadata: {},
    }],
    contact_manager_items: contact ? [contact] : [],
    qr_leads: [],
  };
}

before(async () => {
  pgRoot = fs.mkdtempSync(path.join(os.tmpdir(), "contact-release-pg-"));
  const data = path.join(pgRoot, "data");
  const sock = path.join(pgRoot, "sock");
  fs.mkdirSync(sock, { mode: 0o700 });
  const init = spawnSync(path.join(PG_BIN, "initdb"), ["-D", data, "--username=contact_release_test", "--auth-local=trust", "--auth-host=reject", "--no-sync", "--encoding=UTF8", "--locale=C"], { encoding: "utf8" });
  if (init.status !== 0) throw new Error("ISOLATED_POSTGRES_INIT_FAILED");
  const start = spawnSync(path.join(PG_BIN, "pg_ctl"), ["-D", data, "-l", path.join(pgRoot, "server.log"), "-o", `-c listen_addresses= -c unix_socket_directories=${sock} -c port=${PORT}`, "-w", "-t", "30", "start"], { encoding: "utf8" });
  if (start.status !== 0) throw new Error("ISOLATED_POSTGRES_START_FAILED");
  process.env.CONTACT_RELEASE_PGHOST = sock;
  process.env.CONTACT_RELEASE_PGPORT = PORT;
  process.env.CONTACT_RELEASE_PGUSER = "contact_release_test";
  process.env.CONTACT_RELEASE_PGDATABASE = "contact_release_test";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  const created = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-c", "create database contact_release_test"], { encoding: "utf8", env: pgEnv("postgres") });
  if (created.status !== 0) throw new Error(created.stderr || "CREATE_FAILED");
  for (const file of [BASELINE, DRAFT]) {
    const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", file], { encoding: "utf8", env: pgEnv() });
    if (applied.status !== 0) throw new Error(applied.stderr || applied.stdout || "APPLY_FAILED");
  }
  const { setContactReleaseCallerForTests } = await import("./contactReleaseClient");
  const { callLocalContactRelease } = await import("./contactReleaseLocalCall");
  setContactReleaseCallerForTests((name, args) => callLocalContactRelease(name, args));
  globalThis.fetch = async (input) => {
    const href = String(input);
    if (!href.includes("gmail.googleapis.com")) throw new Error(`UNEXPECTED_FETCH ${href}`);
    gmailCalls += 1;
    return { ok: true, status: 200, json: async () => ({ id: "gmail-double", threadId: "thread-double" }) } as Response;
  };
});

after(() => {
  if (!pgRoot) return;
  spawnSync(path.join(PG_BIN, "pg_ctl"), ["-D", path.join(pgRoot, "data"), "-m", "immediate", "-w", "-t", "20", "stop"], { encoding: "utf8" });
  fs.rmSync(pgRoot, { recursive: true, force: true });
});

describe("older app rollback", { concurrency: 1 }, () => {
  it("reaches the Gmail double from the unchanged fc61242 handlers", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-send-"));
    for (const spec of ["app/api/business/email/send/route.ts", "app/api/contact-manager/send-email/route.ts"]) {
      const shown = spawnSync("git", ["show", `${OLD}:${spec}`], { cwd: ROOT, encoding: "utf8" });
      if (shown.status !== 0) throw new Error(shown.stderr || "GIT_SHOW_FAILED");
      fs.mkdirSync(path.dirname(path.join(dir, spec)), { recursive: true });
      fs.writeFileSync(path.join(dir, spec), shown.stdout);
    }
    const business = await import(pathToFileURL(path.join(dir, "app/api/business/email/send/route.ts")).href);
    const contact = await import(pathToFileURL(path.join(dir, "app/api/contact-manager/send-email/route.ts")).href);
    gmailCalls = 0;
    seedInbox({
      id: "44444444-4444-4444-8444-444444444444",
      user_id: USER_A,
      source_type: "qr-leads",
      email: "ada@example.com",
      name: "Ada",
      status: "new",
      is_archived: false,
      do_not_contact: false,
      do_not_contact_reason: null,
    });
    for (const reservationState of STATES) {
      const before = gmailCalls;
      state.queried = [];
      const response = await business.POST(request("https://autoaffi.test/api/business/email/send", {
        to: "ada@example.com",
        subject: "Hello",
        text: `State ${reservationState}`,
      }));
      assert.equal(response.status, 200, reservationState);
      assert.equal(gmailCalls, before + 1, reservationState);
      assert.equal(state.queried.includes("business_suppressions"), false, reservationState);
      assert.equal(state.queried.includes("contact_send_reservations"), false, reservationState);
    }
    assert.equal(gmailCalls, 5);
    for (const reservationState of STATES) {
      const before = gmailCalls;
      const response = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", {
        contactId: "44444444-4444-4444-8444-444444444444",
        message: `State ${reservationState}`,
      }));
      assert.equal(response.status, 200, reservationState);
      assert.equal(gmailCalls, before + 1, reservationState);
    }
    assert.equal(gmailCalls, 10);
    state.tables.contact_manager_items[0].do_not_contact = true;
    state.tables.contact_manager_items[0].status = "stop_contact";
    const stopped = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", {
      contactId: "44444444-4444-4444-8444-444444444444",
      message: "Still there",
    }));
    assert.equal(stopped.status, 400);
    assert.equal(gmailCalls, 10);
    state.tables.contact_manager_items[0].do_not_contact = false;
    state.tables.contact_manager_items[0].status = "new";
    state.failContactUpdate = true;
    const afterReceipt = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", {
      contactId: "44444444-4444-4444-8444-444444444444",
      message: "Receipt then failure",
    }));
    assert.equal(afterReceipt.status, 500);
    assert.equal(gmailCalls, 11);
  });

  it("stops the same calls before the old handler and leaves the saved rows unchanged", async () => {
    psql(`insert into public.user_qr_assets (id, user_id) values ('${ASSET}', '${USER_A}')`);
    const leads: Record<string, string> = {};
    for (const reservationState of STATES) {
      leads[reservationState] = psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', 'ada@example.com', 'qr-${reservationState}', 'hoodie') returning id`);
    }
    const { callLocalContactRelease } = await import("./contactReleaseLocalCall");
    async function release(name: string, payload: Record<string, unknown>, persist = false) {
      const args = name === "contact_release_decide" ? { payload, persist } : { payload };
      return callLocalContactRelease(name, args) as Promise<Record<string, unknown>>;
    }
    const recorded = await release("contact_release_record_request", {
      actor_id: USER_A,
      recipient: "ada@example.com",
      reply_intent: ONE_REPLY_INTENT,
      owner_kind: "qr_asset",
      source_token: "qr-sent",
      source_record_id: leads.sent,
    });
    assert.equal(recorded.recorded, true);
    const requestId = String(recorded.request_id);
    const claimed = await release("contact_release_decide", {
      actor_id: USER_A,
      channel: "email",
      action: "explicit_request_one_reply",
      source_type: "qr-leads",
      source_record_id: leads.sent,
      recipient: "ada@example.com",
    }, true);
    assert.equal(claimed.right_key, requestId);
    const handed = await release("contact_release_handoff", {
      actor_id: USER_A,
      action: "explicit_request_one_reply",
      right_key: requestId,
      source_record_id: leads.sent,
      recipient: "ada@example.com",
    });
    assert.equal(handed.proceed, true);
    const finished = await release("contact_release_finish", {
      actor_id: USER_A,
      action: "explicit_request_one_reply",
      right_key: requestId,
      attempt_id: handed.attempt_id,
      state: "sent",
      provider_message_id: "gmail-qr",
    });
    assert.equal(finished.state, "sent");
    for (const reservationState of STATES.filter((item) => item !== "sent")) {
      const row = await release("contact_release_record_request", {
        actor_id: USER_A,
        recipient: "ada@example.com",
        reply_intent: ONE_REPLY_INTENT,
        owner_kind: "qr_asset",
        source_token: `qr-${reservationState}`,
        source_record_id: leads[reservationState],
      });
      assert.equal(row.recorded, true);
      await release("contact_release_decide", {
        actor_id: USER_A,
        channel: "email",
        action: "explicit_request_one_reply",
        source_type: "qr-leads",
        source_record_id: leads[reservationState],
        recipient: "ada@example.com",
      }, true);
      if (reservationState !== "reserved") {
        asRole("release_definer", `update public.contact_send_reservations set state = '${reservationState}' where source_record_id = '${leads[reservationState]}'`);
      }
    }
    const target = "15151515-1515-4515-8515-151515151515";
    const pipeline = "16161616-1616-4616-8616-161616161616";
    psql(`insert into public.business_targets (id, name) values ('${target}', 'Blocked Shop')`);
    psql(`insert into public.business_pipeline (id, user_id, target_id, status, contact_strategy) values ('${pipeline}', '${USER_A}', '${target}', 'CLAIMED', 'email the buyer')`);
    asRole("release_definer", `
      insert into public.business_suppressions (target_id, type, reason, suppressed_at) values ('${target}', 'hard', 'explicit_stop', timestamptz '2024-01-01');
      insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by) values ('${USER_A}', 'business-finder', '${pipeline}', 'email', 'shop@example.com', 'server');
      insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action) values ('${USER_A}', 'email', 'shop@example.com', 'first_outreach');
    `);
    const snapshot = psql(`select source_record_id || ':' || state from public.contact_send_reservations order by source_record_id`);
    gmailCalls = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-send-guard-"));
    const shown = spawnSync("git", ["show", `${OLD}:app/api/business/email/send/route.ts`], { cwd: ROOT, encoding: "utf8" });
    fs.mkdirSync(path.join(dir, "app/api/business/email/send"), { recursive: true });
    fs.writeFileSync(path.join(dir, "app/api/business/email/send/route.ts"), shown.stdout);
    const contactShown = spawnSync("git", ["show", `${OLD}:app/api/contact-manager/send-email/route.ts`], { cwd: ROOT, encoding: "utf8" });
    fs.mkdirSync(path.join(dir, "app/api/contact-manager/send-email"), { recursive: true });
    fs.writeFileSync(path.join(dir, "app/api/contact-manager/send-email/route.ts"), contactShown.stdout);
    const oldBusiness = await import(pathToFileURL(path.join(dir, "app/api/business/email/send/route.ts")).href);
    const oldContact = await import(pathToFileURL(path.join(dir, "app/api/contact-manager/send-email/route.ts")).href);
    const stops: string[] = [];
    for (const reservationState of STATES) {
      const facts = {
        reservationState: psql(`select state from public.contact_send_reservations where source_record_id = '${leads[reservationState]}'`),
        businessSuppressed: false,
        contactStopped: false,
      };
      let called = 0;
      const outcome = await receiveLegacySend(legacySendDecision(facts), async () => {
        called += 1;
        return oldContact.POST(request("https://autoaffi.test/api/contact-manager/send-email", {
          contactId: "44444444-4444-4444-8444-444444444444",
          message: "We open at nine.",
        }));
      });
      assert.equal(called, 0, reservationState);
      assert.equal(outcome.blocked?.closed, true, reservationState);
      assert.equal(outcome.blocked?.stoppedBefore, "legacy-handler", reservationState);
      stops.push(`${reservationState}:${outcome.blocked?.reason}`);
    }
    const businessFacts = {
      reservationState: null,
      businessSuppressed: psql(`select count(*) from public.business_suppressions where target_id = '${target}' and type = 'hard'`) === "1",
      contactStopped: false,
    };
    let businessCalled = 0;
    const businessOutcome = await receiveLegacySend(legacySendDecision(businessFacts), async () => {
      businessCalled += 1;
      return oldBusiness.POST(request("https://autoaffi.test/api/business/email/send", {
        to: "shop@example.com",
        subject: "Hello",
        text: "Blocked",
      }));
    });
    assert.equal(businessCalled, 0);
    assert.equal(businessOutcome.blocked?.reason, "BUSINESS_SUPPRESSED");
    assert.equal(gmailCalls, 0);
    assert.deepEqual(stops, [
      "sent:RESERVATION_SENT",
      "reserved:RESERVATION_RESERVED",
      "delivering:RESERVATION_DELIVERING",
      "unclear:RESERVATION_UNCLEAR",
      "stopped:RESERVATION_STOPPED",
    ]);

    seedInbox();
    let positiveCalled = 0;
    const positive = await receiveLegacySend(legacySendDecision({
      reservationState: null,
      businessSuppressed: false,
      contactStopped: false,
    }), async () => {
      positiveCalled += 1;
      return oldBusiness.POST(request("https://autoaffi.test/api/business/email/send", {
        to: "open@example.com",
        subject: "Hello",
        text: "This control may reach the double.",
      }));
    });
    assert.equal(positiveCalled, 1);
    assert.equal(positive.blocked, null);
    assert.equal(positive.result?.status, 200);
    assert.equal(gmailCalls, 1);

    process.env.CONTACT_SEND_MODE = "ready";
    const currentContact = await import("../../app/api/contact-manager/send-email/route");
    seedInbox({
      id: "44444444-4444-4444-8444-444444444441",
      user_id: USER_A,
      source_type: "qr-leads",
      source_record_id: leads.sent,
      email: "ada@example.com",
      name: "Ada",
      status: "new",
      is_archived: false,
      do_not_contact: false,
      do_not_contact_reason: null,
    });
    const currentStopped = await currentContact.POST(request("https://autoaffi.test/api/contact-manager/send-email", {
      contactId: "44444444-4444-4444-8444-444444444441",
      message: "We open at nine.",
    }));
    const currentStoppedBody = await currentStopped.json();
    assert.equal(currentStopped.status, 403, JSON.stringify(currentStoppedBody));
    assert.equal(currentStoppedBody.error, "ONE_REPLY_ALREADY_USED");
    assert.equal(gmailCalls, 1);
    const currentBusiness = await import("../../app/api/business/email/send/route");
    const currentBlocked = await currentBusiness.POST(request("https://autoaffi.test/api/business/email/send", {
      to: "shop@example.com",
      subject: "Hello",
      text: "Blocked",
      pipelineId: pipeline,
    }));
    const currentBlockedBody = await currentBlocked.json();
    assert.equal(currentBlocked.status, 403, JSON.stringify(currentBlockedBody));
    assert.equal(currentBlockedBody.error, "BUSINESS_SUPPRESSED");
    assert.equal(gmailCalls, 1);

    assert.equal(psql(`select id::text from public.contact_verified_requests where source_record_id = '${leads.sent}'`), requestId);
    assert.equal(psql(`select count(*) from public.contact_verified_requests where id = '${requestId}'`), "1");
    assert.equal(psql(`select source_record_id || ':' || state from public.contact_send_reservations order by source_record_id`), snapshot);
    assert.equal(psql(`select reason from public.business_suppressions where target_id = '${target}'`), "explicit_stop");
    assert.equal(gmailCalls, 1);
  });
});
