import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { ONE_REPLY_INTENT } from "./contactRelease";
import { recipientDraft } from "./contactCustomerView";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const PIPELINE_NEW = "33333333-3333-4333-8333-333333333334";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const CONTACT_OLD = "44444444-4444-4444-8444-444444444445";
const INBOX = "55555555-5555-4555-8555-555555555555";
const TOKEN = "66666666-6666-4666-8666-666666666666";
const ROOT = path.resolve(import.meta.dirname, "../..");
const SQL = path.join(ROOT, "db/review/contact-release.sql");
const PG_BIN = "/usr/lib/postgresql/16/bin";
const PORT = "54341";

type RouteState = {
  tables: Record<string, Array<Record<string, unknown>>>;
  inserts: Array<{ table: string; payload: Record<string, unknown> }>;
  leadError: { code: string; message: string } | null;
  nextLeadId: number;
  gmailStatus: number;
  gmailBody?: unknown;
  lastMime?: string;
  dropFinish?: boolean;
  dropReconcile?: boolean;
  updates: Array<{ table: string; payload: Record<string, unknown> }>;
  receiptIds?: string[];
  failNextEvent?: boolean;
};

const state: RouteState = {
  tables: {},
  inserts: [],
  leadError: null,
  nextLeadId: 101,
  gmailStatus: 200,
  updates: [],
};
(globalThis as typeof globalThis & { __contactReleaseRoute: RouteState }).__contactReleaseRoute = state;

let gmailCalls = 0;
let beforeHandoff: null | ((payload?: { recipient?: string }) => Promise<void>) = null;
let pgRoot = "";

registerHooks({
  load(url, context, nextLoad) {
    if (url === "teststub:contact-release-google") {
      return { format: "module", shortCircuit: true, source: "export default function GoogleProvider(){ return { id: 'google' }; }\n" };
    }
    if (url === "teststub:contact-release-auth") {
      return { format: "module", shortCircuit: true, source: "export async function getServerSession(){ return null; }\n" };
    }
    if (url !== "teststub:contact-release-supabase") return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        function rows(table, filters) {
          const state = globalThis.__contactReleaseRoute;
          return (state.tables[table] || []).filter((row) =>
            filters.every((filter) => {
              const left = row[filter[0]];
              if (filter[2] === "in") return filter[1].map(String).includes(String(left));
              if (left === filter[1]) return true;
              if (left == null || filter[1] == null) return false;
              return String(left) === String(filter[1]);
            })
          );
        }
        function builder(table) {
          const filters = [];
          let pending = null;
          const api = {
            select() { return api; },
            eq(column, value) { filters.push([column, value]); return api; },
            neq() { return api; },
            not() { return api; },
            or() { return api; },
            gte() { return api; },
            lt() { return api; },
            order() { return api; },
            limit() { return api; },
            in(column, values) { filters.push([column, values, "in"]); return api; },
            delete() { return api; },
            update(payload) {
              globalThis.__contactReleaseRoute.updates.push({ table, payload });
              return api;
            },
            insert(payload) {
              if (table === "business_events" && globalThis.__contactReleaseRoute.failNextEvent) {
                globalThis.__contactReleaseRoute.failNextEvent = false;
                throw new Error("EVENT_STORE_FAILED");
              }
              pending = payload;
              globalThis.__contactReleaseRoute.inserts.push({ table, payload });
              if (table === "business_events" || table === "business_suppressions") {
                const stored = globalThis.__contactReleaseRoute;
                stored.tables[table] = stored.tables[table] || [];
                stored.tables[table].push({ ...payload });
              }
              if (table === "qr_leads" && !globalThis.__contactReleaseRoute.leadError) {
                const id = globalThis.__contactReleaseRoute.nextLeadId;
                const row = { id, ...payload };
                const state = globalThis.__contactReleaseRoute;
                state.tables.qr_leads = state.tables.qr_leads || [];
                state.tables.qr_leads.push(row);
              }
              if (table === "contact_manager_items") {
                const state = globalThis.__contactReleaseRoute;
                const id = state.nextContactId || "44444444-4444-4444-8444-444444444444";
                const row = { ...payload, id };
                state.tables.contact_manager_items = state.tables.contact_manager_items || [];
                state.tables.contact_manager_items.push(row);
              }
              return api;
            },
            upsert(payload) { pending = payload; globalThis.__contactReleaseRoute.inserts.push({ table, payload }); return api; },
            async maybeSingle() {
              if (pending && table === "qr_leads") {
                const error = globalThis.__contactReleaseRoute.leadError;
                const id = globalThis.__contactReleaseRoute.nextLeadId;
                pending = null;
                return error ? { data: null, error } : { data: { id }, error: null };
              }
              return { data: rows(table, filters)[0] || null, error: null };
            },
            async single() {
              if (pending) {
                const payload = pending;
                pending = null;
                const id = table === "contact_manager_items"
                  ? (globalThis.__contactReleaseRoute.nextContactId || "44444444-4444-4444-8444-444444444444")
                  : "new-contact";
                return { data: { ...payload, id }, error: null };
              }
              return { data: rows(table, filters)[0] || null, error: null };
            },
            then(resolve, reject) {
              return Promise.resolve({ data: rows(table, filters), error: null, count: null }).then(resolve, reject);
            },
          };
          return api;
        }
        export function createClient() { return { from(table) { return builder(table); } }; }
      `,
    };
  },
  resolve(specifier, context, nextResolve) {
    if (specifier === "next-auth/providers/google") return { url: "teststub:contact-release-google", shortCircuit: true };
    if (specifier === "next-auth/next") return { url: "teststub:contact-release-auth", shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return { url: "teststub:contact-release-supabase", shortCircuit: true };
    if (specifier === "next/server") {
      return { url: pathToFileURL(path.join(ROOT, "node_modules/next/server.js")).href, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return { url: pathToFileURL(path.join(ROOT, `${specifier.slice(2)}.ts`)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

function psql(statement: string): string {
  const result = spawnSync("/usr/bin/psql", ["-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", statement], {
    encoding: "utf8",
    env: pgEnv(),
  });
  if (result.status !== 0) throw new Error(`CONTACT_RELEASE_SQL_FAILED ${result.stderr || ""}`);
  return result.stdout.trim();
}

function psqlStatus(statement: string): number {
  const result = spawnSync("/usr/bin/psql", ["-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", statement], {
    encoding: "utf8",
    env: pgEnv(),
  });
  return result.status ?? 1;
}

function pgEnv(database = "contact_release_test"): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    NODE_ENV: process.env.NODE_ENV,
    PGHOST: process.env.CONTACT_RELEASE_PGHOST,
    PGPORT: PORT,
    PGUSER: "contact_release_test",
    PGDATABASE: database,
  };
}

function resetRoute() {
  state.tables = {};
  state.inserts = [];
  state.updates = [];
  state.receiptIds = undefined;
  state.failNextEvent = false;
  state.leadError = null;
  state.gmailStatus = 200;
  state.gmailBody = undefined;
  state.dropFinish = false;
  state.dropReconcile = false;
  gmailCalls = 0;
  beforeHandoff = null;
  psql(`
    truncate public.contact_send_reservations,
      public.contact_verified_requests,
      public.contact_address_bindings,
      public.contact_permitted_actions,
      public.contact_recipient_stops,
      public.contact_manager_items,
      public.business_pipeline,
      public.business_suppressions
  `);
}

function request(url: string, userId: string, body?: unknown) {
  return new Request(url, {
    method: body ? "POST" : "GET",
    headers: {
      host: "localhost:3000",
      "content-type": "application/json",
      "x-autoaffi-user-id": userId,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function seedInbox() {
  state.tables.user_connected_inboxes = [{
    id: INBOX,
    user_id: USER_A,
    provider: "gmail",
    email: "owner@example.com",
    display_name: "Owner",
    status: "connected",
    is_active: true,
    send_enabled: true,
    connected_at: "2026-01-01T00:00:00.000Z",
  }];
  state.tables.user_connected_inbox_tokens = [{
    id: TOKEN,
    inbox_id: INBOX,
    user_id: USER_A,
    provider: "gmail",
    access_token: "gmail-access-double",
    refresh_token: null,
    expires_at: "2099-01-01T00:00:00.000Z",
    is_active: true,
  }];
}

function seedContact(input: Record<string, unknown>) {
  state.tables.contact_manager_items = [input];
}

function allowBusiness(pipeline = PIPELINE, recipient = "shop@example.com") {
  psql(`insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
    values ('${USER_A}', 'business-finder', '${pipeline}', 'email', '${recipient}', 'server')`);
  psql(`insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action)
    values ('${USER_A}', 'email', '${recipient}', 'first_outreach')
    on conflict do nothing`);
  psql(`insert into public.business_pipeline (id, user_id, target_id, status)
    values ('${pipeline}', '${USER_A}', 'target-${pipeline}', 'CLAIMED')
    on conflict (id) do update set user_id = excluded.user_id, target_id = excluded.target_id`);
  state.tables.business_pipeline = state.tables.business_pipeline || [];
  state.tables.business_pipeline.push({
    id: pipeline,
    user_id: USER_A,
    target_id: `target-${pipeline}`,
    status: "CLAIMED",
  });
}

before(async () => {
  if (!fs.existsSync(path.join(PG_BIN, "initdb")) || !fs.existsSync("/usr/bin/psql")) {
    throw new Error("ISOLATED_POSTGRES_BINARIES_MISSING");
  }
  pgRoot = fs.mkdtempSync(path.join(os.tmpdir(), "contact-release-pg-"));
  const data = path.join(pgRoot, "data");
  const sock = path.join(pgRoot, "sock");
  fs.mkdirSync(sock, { mode: 0o700 });
  const init = spawnSync(path.join(PG_BIN, "initdb"), [
    "-D", data, "--username=contact_release_test", "--auth-local=trust", "--auth-host=reject", "--no-sync", "--encoding=UTF8", "--locale=C",
  ], { encoding: "utf8" });
  if (init.status !== 0) throw new Error("ISOLATED_POSTGRES_INIT_FAILED");
  const start = spawnSync(path.join(PG_BIN, "pg_ctl"), [
    "-D", data, "-l", path.join(pgRoot, "server.log"), "-o", `-c listen_addresses= -c unix_socket_directories=${sock} -c port=${PORT}`, "-w", "-t", "30", "start",
  ], { encoding: "utf8" });
  if (start.status !== 0) throw new Error("ISOLATED_POSTGRES_START_FAILED");
  process.env.CONTACT_RELEASE_PGHOST = sock;
  process.env.CONTACT_RELEASE_PGPORT = PORT;
  process.env.CONTACT_RELEASE_PGUSER = "contact_release_test";
  process.env.CONTACT_RELEASE_PGDATABASE = "contact_release_test";
  const created = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-c", "create database contact_release_test"], {
    encoding: "utf8",
    env: pgEnv("postgres"),
  });
  if (created.status !== 0) throw new Error(`ISOLATED_POSTGRES_CREATE_FAILED ${created.stderr || ""}`);
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  (process.env as { NODE_ENV?: string }).NODE_ENV = "test";
  const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", SQL], { encoding: "utf8", env: pgEnv() });
  if (applied.status !== 0) throw new Error(`CONTACT_RELEASE_SQL_APPLY_FAILED ${applied.stderr || applied.stdout || ""}`);
  const { setContactReleaseCallerForTests } = await import("./contactReleaseClient");
  const { callLocalContactRelease } = await import("./contactReleaseLocalCall");
  setContactReleaseCallerForTests(async (name, args) => {
    if (name === "contact_release_handoff" && beforeHandoff) await beforeHandoff(args.payload as { recipient?: string });
    if (name === "contact_release_finish" && state.dropFinish) {
      state.dropFinish = false;
      return null;
    }
    if (name === "contact_release_reconcile_receipt" && state.dropReconcile) return null;
    return callLocalContactRelease(name, args);
  });
  globalThis.fetch = async (input, init) => {
    const href = String(input);
    if (!href.includes("gmail.googleapis.com")) throw new Error("UNEXPECTED_FETCH");
    gmailCalls += 1;
    try {
      const body = JSON.parse(String(init?.body || "{}")) as { raw?: string };
      const padded = String(body.raw || "").replace(/-/g, "+").replace(/_/g, "/");
      state.lastMime = Buffer.from(padded, "base64").toString("utf8");
    } catch {
      state.lastMime = "";
    }
    return {
      ok: state.gmailStatus === 200,
      status: state.gmailStatus,
      json: async () => {
        if (state.gmailBody !== undefined) return state.gmailBody;
        if (state.gmailStatus !== 200) return { error: "failed" };
        const queued = state.receiptIds?.shift();
        return { id: queued || "gmail-double", threadId: queued ? "thread-" + queued : "thread-double" };
      },
    } as Response;
  };
});

after(async () => {
  beforeHandoff = null;
  const { setContactReleaseCallerForTests } = await import("./contactReleaseClient");
  setContactReleaseCallerForTests(null);
  if (!pgRoot) return;
  spawnSync(path.join(PG_BIN, "pg_ctl"), ["-D", path.join(pgRoot, "data"), "-m", "immediate", "-w", "-t", "20", "stop"], { encoding: "utf8" });
  fs.rmSync(pgRoot, { recursive: true, force: true });
  delete process.env.CONTACT_RELEASE_PGHOST;
  delete process.env.CONTACT_RELEASE_PGPORT;
  delete process.env.CONTACT_RELEASE_PGUSER;
  delete process.env.CONTACT_RELEASE_PGDATABASE;
});

describe("contact release on isolated postgres", { concurrency: 1 }, () => {
  it("shows the old source-id key accepting a second row while the new key does not", () => {
    psql(`
      do $$
      begin
        create table old_reservation_key (
          user_id uuid not null,
          source_type text not null,
          source_record_id text not null,
          purpose_kind text not null,
          primary key (user_id, source_type, source_record_id, purpose_kind)
        );
        insert into old_reservation_key values ('${USER_A}', 'business-finder', 'pipeline-1', 'first_outreach');
        insert into old_reservation_key values ('${USER_A}', 'business-finder', 'pipeline-2', 'first_outreach');
        if (select count(*) from old_reservation_key) <> 2 then
          raise exception 'old key rejected a changed source id';
        end if;
        drop table old_reservation_key;
      end $$;
    `);
    const definition = psql(`select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.contact_send_reservations'::regclass and contype = 'p'`);
    assert.match(definition, /user_id, channel, action, right_key/);
    assert.equal(definition.includes("source_record_id"), false);
    assert.equal(psql("select public.contact_release_item_stopped(null, null, null)"), "f");
    assert.equal(psql("select public.contact_release_item_stopped(null, null, '')"), "f");
    assert.equal(psql("select public.contact_release_item_stopped(null, null, '   ')"), "f");
    assert.equal(psql("select public.contact_release_item_stopped(null, null, 'stop')"), "t");
    assert.equal(psql("select (not (null::text = 'stop_contact')) is null"), "t");
  });

  it("blocks anon and authenticated from the tables and functions", () => {
    assert.notEqual(psqlStatus("set role anon; select count(*) from public.contact_send_reservations;"), 0);
    assert.notEqual(psqlStatus("set role authenticated; insert into public.contact_recipient_stops (user_id, channel, recipient_identity) values ('" + USER_A + "', 'email', 'ada@example.com');"), 0);
    assert.notEqual(psqlStatus("set role anon; select public.contact_release_decide('{}'::jsonb, false);"), 0);
    assert.equal(psqlStatus("set role service_role; select public.contact_release_decide('{}'::jsonb, false);"), 0);
    const columns = psql(`select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'contact_release_stranded'`);
    assert.equal(columns.includes("recipient"), false);
  });

  it("returns one suggestion and one Gmail call for a verified QR request", async () => {
    resetRoute();
    seedInbox();
    state.tables.user_qr_assets = [{
      id: "asset-1",
      user_id: USER_A,
      token: "qr-token",
      destination_mode: "lead",
      destination_url: "https://example.test/offer",
      product_type: "hoodie",
      slug: "qr-token",
    }];
    const { POST: capture } = await import("../../app/api/etsy/qr/lead/route");
    const captured = await capture(request("https://autoaffi.test/api/etsy/qr/lead", USER_A, {
      token: "qr-token",
      name: "Ada",
      email: "Ada@Example.com",
      message: "When do you open?",
      reply_intent: ONE_REPLY_INTENT,
    }));
    const capturedBody = await captured.json();
    assert.equal(captured.status, 200);
    assert.equal(capturedBody.confirmation, "one_reply");
    assert.equal(psql("select count(*) from public.contact_verified_requests"), "1");
    const hub = await import("../../app/api/leads-hub/send-to-contact-manager/route");
    const imported = await hub.POST(request("https://autoaffi.test/api/leads-hub/send-to-contact-manager", USER_A, {
      sourceId: "qr-leads",
      leadId: "qr:101",
    }));
    const importedBody = await imported.json();
    assert.equal(imported.status, 200, JSON.stringify(importedBody));
    assert.equal(importedBody.contactItem.email, "ada@example.com");
    assert.equal(importedBody.contactItem.name, "Ada");
    assert.equal(importedBody.reason, "ALLOWED");
    const { GET } = await import("../../app/api/contact-manager/overview/route");
    const overview = await GET(request("https://autoaffi.test/api/contact-manager/overview", USER_A));
    const overviewBody = await overview.json();
    const overviewText = JSON.stringify(overviewBody);
    assert.equal(overview.status, 200, overviewText);
    assert.match(overviewBody.items[0].server_suggestion, /one reply/i);
    assert.equal(overviewBody.items[0].contact_send, true);
    assert.equal(overviewBody.items[0].name, "Ada");
    assert.equal(overviewBody.items[0].email, "ada@example.com");
    assert.equal(overviewBody.items[0].question, "When do you open?");
    const stored = state.tables.contact_manager_items.find((row) => row.id === overviewBody.items[0].id);
    if (!stored) throw new Error("CONTACT_MISSING");
    stored.notes = "PRIVATE_TEST_17";
    assert.equal(recipientDraft(overviewBody.items[0]), "");
    assert.equal(String(overviewBody.items[0].question).includes("PRIVATE_TEST_17"), false);
    const greeting = await import("./contactCustomerView");
    const { POST } = await import("../../app/api/contact-manager/send-email/route");
    const untouched = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: overviewBody.items[0].id,
      message: greeting.defaultQuotedGreeting("Ada", "When do you open?"),
    }));
    assert.equal(untouched.status, 403);
    assert.equal((await untouched.json()).error, "MESSAGE_NOT_A_REPLY");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select count(*) from public.contact_send_reservations"), "0");

    const sent = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: overviewBody.items[0].id,
      message: "We open at nine.",
    }));
    const sentBody = await sent.json();
    assert.equal(sent.status, 200, JSON.stringify(sentBody));
    assert.equal(sentBody.delivery, "sent");
    assert.equal(sentBody.sent.providerThreadId, "thread-double");
    assert.match(state.lastMime || "", /We open at nine/);
    assert.equal((state.lastMime || "").includes("PRIVATE_TEST_17"), false);
    assert.equal(gmailCalls, 1);
    assert.equal(psql("select state from public.contact_send_reservations"), "sent");
    const repeat = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: overviewBody.items[0].id,
      message: "We open at nine.",
    }));
    assert.equal(repeat.status, 403);
    assert.equal(gmailCalls, 1);
  });

  it("lets one of two concurrent routes deliver and blocks a new pipeline id", async () => {
    resetRoute();
    seedInbox();
    allowBusiness();
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const manager = await import("../../app/api/contact-manager/send-email/route");
    const business = await import("../../app/api/business/email/send/route");
    const [left, right] = await Promise.all([
      manager.POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
        contactId: CONTACT,
        message: "First note",
      })),
      business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
        to: "shop@example.com",
        subject: "First note",
        text: "First note",
        pipelineId: PIPELINE,
        permitted: true,
        contact_strategy: "email them",
      })),
    ]);
    const statuses = [left.status, right.status].sort();
    assert.deepEqual(statuses, [200, 403]);
    assert.equal(gmailCalls, 1);
    assert.equal(psql("select count(*) from public.contact_send_reservations"), "1");
    assert.equal(psql("select state from public.contact_send_reservations"), "sent");

    allowBusiness(PIPELINE_NEW);
    seedContact({
      id: CONTACT_OLD,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE_NEW,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const again = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com",
      subject: "Again",
      text: "Again",
      pipelineId: PIPELINE_NEW,
    }));
    assert.equal(again.status, 403);
    assert.equal((await again.json()).error, "ONE_REPLY_ALREADY_USED");
    assert.equal(gmailCalls, 1);
  });

  it("honors an older stop, a stop after reservation, a wrong recipient, and another owner", async () => {
    resetRoute();
    seedInbox();
    allowBusiness();
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status, do_not_contact_reason)
      values ('${CONTACT_OLD}', '${USER_A}', 'business-finder', '${PIPELINE_NEW}', 'shop@example.com', true, 'stop_contact', 'Stop')`);
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const { POST } = await import("../../app/api/contact-manager/send-email/route");
    const stopped = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "Hello",
    }));
    assert.equal(stopped.status, 403);
    assert.equal((await stopped.json()).error, "STOP_HAS_PRIORITY");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select count(*) from public.contact_recipient_stops"), "0");

    psql("delete from public.contact_manager_items");
    beforeHandoff = async () => {
      psql(`insert into public.contact_recipient_stops (user_id, channel, recipient_identity) values ('${USER_A}', 'email', 'shop@example.com')`);
    };
    const interrupted = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "Hello",
    }));
    beforeHandoff = null;
    assert.equal(interrupted.status, 403);
    assert.equal((await interrupted.json()).error, "STOP_HAS_PRIORITY");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select state from public.contact_send_reservations"), "stopped");

    psql("truncate public.contact_send_reservations, public.contact_recipient_stops");
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "other@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const wrong = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "Hello",
    }));
    const wrongBody = await wrong.json();
    assert.equal(wrong.status, 403);
    assert.equal(wrongBody.error, "RECIPIENT_MISMATCH");
    assert.equal(JSON.stringify(wrongBody).includes("shop@example.com"), false);
    assert.equal(gmailCalls, 0);

    seedContact({
      id: CONTACT,
      user_id: USER_B,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    state.tables.user_connected_inboxes = [{
      ...state.tables.user_connected_inboxes[0],
      user_id: USER_B,
    }];
    state.tables.user_connected_inbox_tokens = [{
      ...state.tables.user_connected_inbox_tokens[0],
      user_id: USER_B,
    }];
    const other = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_B, {
      contactId: CONTACT,
      message: "Hello",
    }));
    const otherBody = await other.json();
    assert.equal(other.status, 403);
    assert.equal(otherBody.error, "ADDRESS_NOT_CONFIRMED");
    assert.equal(JSON.stringify(otherBody).includes("shop@example.com"), false);
    assert.equal(gmailCalls, 0);
  });

  it("keeps an unclear Gmail result from being sent again and rejects a mixed recipient list", async () => {
    resetRoute();
    seedInbox();
    allowBusiness();
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    state.gmailStatus = 500;
    const business = await import("../../app/api/business/email/send/route");
    const failed = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE,
    }));
    assert.equal(failed.status, 403);
    assert.equal((await failed.json()).error, "DELIVERY_UNCLEAR");
    assert.equal(gmailCalls, 1);
    assert.equal(psql("select state from public.contact_send_reservations"), "unclear");
    state.gmailStatus = 200;
    const retry = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE,
    }));
    assert.equal(retry.status, 403);
    assert.equal((await retry.json()).error, "DELIVERY_UNRESOLVED");
    assert.equal(gmailCalls, 1);
    const stranded = psql("select state from public.contact_release_stranded");
    assert.equal(stranded, "unclear");

    psql("truncate public.contact_send_reservations");
    const mixed = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["shop@example.com", "other@example.com"],
      subject: "Hello",
      text: "Hello",
      pipelineIds: [PIPELINE, PIPELINE_NEW],
    }));
    assert.equal(mixed.status, 403);
    assert.equal(gmailCalls, 1);
    assert.equal(psql("select count(*) from public.contact_send_reservations"), "0");
  });

  it("does not grant a QR duplicate, a reload, Profile Connect, an old row, or a missing business rule", async () => {
    resetRoute();
    state.tables.user_qr_assets = [{
      id: "asset-1",
      user_id: USER_A,
      token: "qr-token",
      destination_mode: "lead",
      destination_url: "https://example.test/offer",
      product_type: "hoodie",
      slug: "qr-token",
    }];
    const { POST: capture } = await import("../../app/api/etsy/qr/lead/route");
    const plain = await capture(request("https://autoaffi.test/api/etsy/qr/lead", USER_A, {
      token: "qr-token",
      email: "ada@example.com",
    }));
    assert.equal(plain.status, 200);
    assert.equal(psql("select count(*) from public.contact_verified_requests"), "0");

    const first = await capture(request("https://autoaffi.test/api/etsy/qr/lead", USER_A, {
      token: "qr-token",
      email: "ada@example.com",
      reply_intent: ONE_REPLY_INTENT,
    }));
    assert.equal(first.status, 200);
    assert.equal(psql("select count(*) from public.contact_verified_requests"), "1");
    state.leadError = { code: "23505", message: "duplicate" };
    state.tables.qr_leads = [{
      id: 101,
      user_id: USER_A,
      email: "ada@example.com",
      phone: null,
      name: null,
      message: null,
      source_token: "qr-token",
    }];
    const duplicate = await capture(request("https://autoaffi.test/api/etsy/qr/lead", USER_A, {
      token: "qr-token",
      email: "ada@example.com",
      phone: "+460000",
      reply_intent: ONE_REPLY_INTENT,
    }));
    assert.equal(duplicate.status, 200);
    assert.equal(psql("select count(*) from public.contact_verified_requests"), "1");

    state.leadError = null;
    state.tables.user_qr_assets = [];
    state.tables.profile_connect_state = [{
      user_id: USER_A,
      platform: "instagram",
      state_json: JSON.stringify({ slug: "profile-token" }),
    }];
    const profile = await capture(request("https://autoaffi.test/api/etsy/qr/lead", USER_A, {
      token: "profile-token",
      email: "ada@example.com",
      reply_intent: ONE_REPLY_INTENT,
    }));
    assert.equal(profile.status, 200);
    assert.equal(psql("select count(*) from public.contact_verified_requests"), "1");

    seedInbox();
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "qr-leads",
      source_record_id: "old-row",
      email: "ada@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const { POST } = await import("../../app/api/contact-manager/send-email/route");
    const oldRow = await POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "Hello",
    }));
    assert.equal(oldRow.status, 403);
    assert.equal((await oldRow.json()).error, "PURPOSE_NOT_VERIFIED");
    assert.equal(gmailCalls, 0);

    state.tables.business_pipeline = [{
      id: PIPELINE,
      user_id: USER_A,
      target_id: "target-1",
      score: 80,
      contact_strategy: "email scraped@example.com",
    }];
    state.tables.business_targets = [{ id: "target-1", name: "North Shop", phone: "123" }];
    psql(`insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
      values ('${USER_A}', 'business-finder', '${PIPELINE}', 'email', 'shop@example.com', 'server')`);
    const hub = await import("../../app/api/leads-hub/send-to-contact-manager/route");
    const imported = await hub.POST(request("https://autoaffi.test/api/leads-hub/send-to-contact-manager", USER_A, {
      sourceId: "business-finder",
      leadId: `business:${PIPELINE}`,
    }));
    const importedBody = await imported.json();
    assert.equal(imported.status, 200);
    assert.equal(importedBody.contactItem.email, "shop@example.com");
    assert.notEqual(importedBody.contactItem.email, "scraped@example.com");

    const business = await import("../../app/api/business/email/send/route");
    const missingRule = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE,
      permitted: true,
      contact_strategy: "email scraped@example.com",
    }));
    const missingBody = await missingRule.json();
    assert.equal(missingRule.status, 403);
    assert.equal(missingBody.error, "PRODUCT_RULE_MISSING");
    assert.equal(missingBody.rule, "FIRST_OUTREACH_PERMISSION");
    assert.match(missingBody.message, /contact_strategy/);
    assert.equal(gmailCalls, 0);
  });

  it("blocks a stopped company with an empty address after the binding arrives and an unreadable receipt", async () => {
    resetRoute();
    seedInbox();
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status, do_not_contact_reason)
      values ('${CONTACT}', '${USER_A}', 'business-finder', '${PIPELINE}', null, true, null, 'Stop')`);
    psql(`insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
      values ('${USER_A}', 'business-finder', '${PIPELINE}', 'email', 'shop@example.com', 'server')`);
    psql(`insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action)
      values ('${USER_A}', 'email', 'shop@example.com', 'first_outreach')`);
    const business = await import("../../app/api/business/email/send/route");
    const stopped = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE,
    }));
    assert.equal(stopped.status, 403);
    assert.equal((await stopped.json()).error, "STOP_HAS_PRIORITY");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select do_not_contact from public.contact_manager_items"), "t");

    psql("delete from public.contact_manager_items");
    psql("delete from public.contact_recipient_stops");
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    state.gmailStatus = 200;
    state.gmailBody = {};
    psql(`insert into public.business_pipeline (id, user_id, target_id, status)
      values ('${PIPELINE}', '${USER_A}', 'target-${PIPELINE}', 'CLAIMED')`);
    const unread = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE,
    }));
    assert.equal(unread.status, 403);
    assert.equal((await unread.json()).error, "DELIVERY_UNCLEAR");
    assert.equal(gmailCalls, 1);
    assert.equal(psql("select state from public.contact_send_reservations"), "unclear");
    const client = fs.readFileSync(path.join(ROOT, "app/login/dashboard/business-finder/page.tsx"), "utf8");
    assert.match(client, /pipelineId/);
    assert.equal(client.includes("targetId: targetId"), false);
  });

  it("follows a stopped company address to a new id and keeps an unrelated source open", async () => {
    resetRoute();
    seedInbox();
    const pipelineA = PIPELINE;
    const pipelineB = PIPELINE_NEW;
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status, do_not_contact_reason)
      values ('${CONTACT}', '${USER_A}', 'business-finder', '${pipelineA}', null, true, null, 'Stop')`);
    psql(`insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
      values ('${USER_A}', 'business-finder', '${pipelineA}', 'email', 'shop@example.test', 'server')`);
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status, do_not_contact_reason)
      values ('${CONTACT_OLD}', '${USER_A}', 'business-finder', '${pipelineB}', 'shop@example.test', false, 'new', null)`);
    psql(`insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
      values ('${USER_A}', 'business-finder', '${pipelineB}', 'email', 'shop@example.test', 'server'),
             ('${USER_B}', 'business-finder', '${pipelineA}', 'email', 'shop@example.test', 'server')`);
    psql(`insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action)
      values ('${USER_A}', 'email', 'shop@example.test', 'first_outreach'),
             ('${USER_B}', 'email', 'shop@example.test', 'first_outreach')`);
    psql(`insert into public.contact_verified_requests (user_id, channel, action, recipient_identity, source_token, source_record_id)
      values ('${USER_A}', 'email', 'explicit_request_one_reply', 'shop@example.test', 'qr-token', 'qr-stop')`);
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: pipelineA,
      email: "shop@example.test",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const business = await import("../../app/api/business/email/send/route");
    const stoppedA = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.test", subject: "Hello", text: "Hello", pipelineId: pipelineA,
    }));
    seedContact({
      id: CONTACT_OLD,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: pipelineB,
      email: "shop@example.test",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const stoppedB = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.test", subject: "Hello", text: "Hello", pipelineId: pipelineB,
    }));
    const manager = await import("../../app/api/contact-manager/send-email/route");
    seedContact({
      id: "44444444-4444-4444-8444-444444444446",
      user_id: USER_A,
      source_type: "qr-leads",
      source_record_id: "qr-stop",
      email: "shop@example.test",
      name: "Ada",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    const stoppedQr = await manager.POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: "44444444-4444-4444-8444-444444444446",
      message: "A written reply.",
    }));
    assert.equal((await stoppedA.json()).error, "STOP_HAS_PRIORITY");
    assert.equal((await stoppedB.json()).error, "STOP_HAS_PRIORITY");
    assert.equal((await stoppedQr.json()).error, "STOP_HAS_PRIORITY");
    assert.equal(gmailCalls, 0);
    const otherOwner = psql(`select public.contact_release_decide('{"actor_id":"${USER_B}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${pipelineA}","recipient":"shop@example.test"}'::jsonb, false)->>'reason'`);
    assert.notEqual(otherOwner, "STOP_HAS_PRIORITY");
    psql(`insert into public.contact_verified_requests (user_id, channel, action, recipient_identity, source_token, source_record_id)
      values ('${USER_A}', 'email', 'explicit_request_one_reply', 'other-source@example.test', 'other-token', '${pipelineA}')`);
    const otherKind = psql(`select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${pipelineA}","recipient":"other-source@example.test"}'::jsonb, false)->>'ok'`);
    assert.equal(otherKind, "true");

    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status, do_not_contact_reason)
      values ('44444444-4444-4444-8444-444444444447', '${USER_A}', 'business-finder', 'null-reason', 'null@example.test', null, null, null),
             ('44444444-4444-4444-8444-444444444448', '${USER_A}', 'business-finder', 'blank-reason', 'blank@example.test', null, null, '   '),
             ('44444444-4444-4444-8444-444444444449', '${USER_A}', 'business-finder', 'real-reason', 'real@example.test', null, null, 'Stop')`);
    psql(`update public.contact_manager_items set status = 'touched'
      where user_id = '${USER_A}'
        and (do_not_contact is null or do_not_contact = false)
        and (status is null or lower(btrim(status)) is distinct from 'stop_contact')
        and (do_not_contact_reason is null or btrim(do_not_contact_reason) = '')`);
    assert.equal(psql("select count(*) from public.contact_manager_items where status = 'touched'"), "3");
    assert.equal(psql("select status from public.contact_manager_items where source_record_id = 'real-reason'"), "");
  });

  it("keeps an abandoned delivery closed and reconciles only the database write", async () => {
    resetRoute();
    seedInbox();
    allowBusiness();
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      status: "new",
      do_not_contact: false,
      is_archived: false,
    });
    state.dropFinish = true;
    const business = await import("../../app/api/business/email/send/route");
    const sent = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com", subject: "Hello", text: "Hello", pipelineId: PIPELINE,
    }));
    const sentBody = await sent.json();
    assert.equal(sent.status, 200, JSON.stringify(sentBody));
    assert.equal(sentBody.sent.providerMessageId, "gmail-double");
    assert.equal(sentBody.sent.providerThreadId, "thread-double");
    assert.equal(gmailCalls, 1);
    assert.equal(psql("select state from public.contact_send_reservations"), "sent");
    const again = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com", subject: "Hello", text: "Hello", pipelineId: PIPELINE,
    }));
    assert.equal(again.status, 403);
    assert.notEqual((await again.json()).error, "sent");
    assert.equal(gmailCalls, 1);

    psql("truncate public.contact_send_reservations");
    state.dropFinish = true;
    state.dropReconcile = true;
    const unclear = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com", subject: "Hello", text: "Hello", pipelineId: PIPELINE,
    }));
    const unclearBody = await unclear.json();
    assert.equal(unclearBody.finishSaved, false);
    assert.match(unclearBody.message, /status needs to be checked/i);
    assert.equal(gmailCalls, 2);
    assert.equal(psql("select state from public.contact_send_reservations"), "delivering");
    psql("update public.contact_send_reservations set attempt_deadline = now() - interval '1 minute'");
    const abandoned = psql("select count(*) from public.contact_release_abandoned");
    assert.equal(abandoned, "1");
    const columns = psql("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name = 'contact_release_abandoned'");
    assert.equal(columns.includes("recipient"), false);
    const retry = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "shop@example.com", subject: "Hello", text: "Hello", pipelineId: PIPELINE,
    }));
    assert.equal(retry.status, 403);
    assert.equal(gmailCalls, 2);
  });

  it("rejects a mixed original list before reservation and records one tracked event", async () => {
    resetRoute();
    seedInbox();
    allowBusiness();
    allowBusiness(PIPELINE_NEW, "other@example.com");
    const business = await import("../../app/api/business/email/send/route");
    const mixed = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["shop@example.com", "not-an-email"],
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE,
    }));
    assert.equal(mixed.status, 403);
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select count(*) from public.contact_send_reservations"), "0");

    beforeHandoff = async (payload) => {
      if (payload?.recipient === "other@example.com") {
        psql(`insert into public.contact_recipient_stops (user_id, channel, recipient_identity) values ('${USER_A}', 'email', 'other@example.com') on conflict do nothing`);
      }
    };
    const partial = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["shop@example.com", "other@example.com"],
      subject: "Hello",
      text: "Hello",
      pipelineIds: [PIPELINE, PIPELINE_NEW],
    }));
    const partialBody = await partial.json();
    assert.notEqual(partialBody.error, "sent");
    assert.equal(partialBody.deliveries[0].state, "sent");
    assert.notEqual(partialBody.deliveries[1].state, "sent");
    assert.equal(gmailCalls, 1);
    const { trackedSendEvent } = await import("../business/email/trackedSendEvent");
    const event = trackedSendEvent({
      targetId: "target-1",
      recipient: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      templateMode: "custom",
      send: partialBody,
    });
    assert.equal((event as { meta: { providerMessageId: string } }).meta.providerMessageId, "gmail-double");
    assert.equal(fs.readFileSync(path.join(ROOT, "app/login/dashboard/business-finder/page.tsx"), "utf8").includes("/api/business/events/log"), false);
    const single = {
      ok: true,
      provider: "gmail",
      inbox: { email: "owner@example.com" },
      sent: { to: "shop@example.com", providerMessageId: "gmail-double", providerThreadId: "thread-double" },
    };
    const logged = trackedSendEvent({
      targetId: "target-1",
      recipient: "shop@example.com",
      subject: "Hello",
      text: "Hello",
      templateMode: "custom",
      send: single,
    });
    assert.equal((logged as { meta: { providerMessageId: string; providerThreadId: string } }).meta.providerMessageId, "gmail-double");
    assert.equal((logged as { meta: { providerThreadId: string } }).meta.providerThreadId, "thread-double");
    const events = await import("../../app/api/business/events/log/route");
    const loggedOnce = await events.POST(request("https://autoaffi.test/api/business/events/log", USER_A, logged));
    assert.equal(loggedOnce.status, 200);
    assert.equal(state.inserts.filter((row) => row.table === "business_events").length, 1);
    const { getReplyStateForUser } = await import("../business/db/eventsRepo");
    state.tables.business_events = [{ user_id: USER_A, target_id: "target-1", event_type: "stop", channel: "email", meta: {}, created_at: "2030-01-01T00:00:00.000Z" }];
    const reply = await getReplyStateForUser({ userId: USER_A, targetId: "target-1" });
    assert.equal(reply.shouldStopOutreach, true);
  });

  it("closes first contact when only a business suppression is active", async () => {
    resetRoute();
    seedInbox();
    allowBusiness();
    allowBusiness(PIPELINE_NEW, "other@example.com");
    seedContact({
      id: CONTACT,
      user_id: USER_A,
      source_type: "business-finder",
      source_record_id: PIPELINE,
      email: "shop@example.com",
      name: "Shop",
      status: "new",
      do_not_contact: false,
      do_not_contact_reason: null,
      notes: "PRIVATE_TEST_17",
      is_archived: false,
    });
    const target = `target-${PIPELINE}`;
    psql(`insert into public.business_suppressions (target_id, type, reason, suppressed_until)
      values ('${target}', 'hard', 'stop', null)`);
    const business = await import("../../app/api/business/email/send/route");
    const contact = await import("../../app/api/contact-manager/send-email/route");
    const overviewRoute = await import("../../app/api/contact-manager/overview/route");
    const blocked = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["shop@example.com", "other@example.com"],
      subject: "Hello",
      text: "Hello",
      pipelineIds: [PIPELINE, PIPELINE_NEW],
    }));
    const blockedBody = await blocked.json();
    assert.equal(blocked.status, 403, JSON.stringify(blockedBody));
    assert.equal(blockedBody.error, "BUSINESS_SUPPRESSED");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select count(*) from public.contact_send_reservations"), "0");
    const contactBlocked = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "Hello from the shop.",
    }));
    assert.equal(contactBlocked.status, 403);
    assert.equal((await contactBlocked.json()).error, "BUSINESS_SUPPRESSED");
    assert.equal(gmailCalls, 0);
    const overview = await overviewRoute.GET(request("https://autoaffi.test/api/contact-manager/overview", USER_A));
    const overviewBody = await overview.json();
    const listed = overviewBody.items.find((item: { email?: string }) => item.email === "shop@example.com");
    assert.equal(listed.contact_send, false);
    assert.equal(listed.contact_suggest, false);
    const qrReason = psql(`select coalesce(public.contact_release_decide(jsonb_build_object(
      'actor_id', '${USER_A}', 'channel', 'email', 'action', 'explicit_request_one_reply',
      'source_type', 'qr-leads', 'source_record_id', '${PIPELINE}', 'recipient', 'shop@example.com'
    ), false)->>'reason', 'open')`);
    assert.notEqual(qrReason, "BUSINESS_SUPPRESSED");

    psql("delete from public.business_suppressions");
    beforeHandoff = async () => {
      psql(`insert into public.business_suppressions (target_id, type, reason, suppressed_until)
        values ('target-${PIPELINE_NEW}', 'hard', 'stop', null)`);
    };
    const raced = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "other@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: PIPELINE_NEW,
    }));
    const racedBody = await raced.json();
    assert.equal(raced.status, 403, JSON.stringify(racedBody));
    assert.equal(racedBody.error, "BUSINESS_SUPPRESSED");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select state from public.contact_send_reservations where right_key = 'other@example.com'"), "stopped");
    beforeHandoff = null;

    psql("delete from public.business_suppressions");
    psql(`insert into public.business_suppressions (target_id, type, reason, suppressed_until)
      values ('somewhere-else', 'hard', 'stop', null),
             ('${target}', 'hard', 'expired', now() - interval '1 minute')`);
    const empty = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "   ",
    }));
    assert.equal((await empty.json()).error, "MESSAGE_REQUIRED");
    const greeting = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "Hi Shop,",
    }));
    assert.equal((await greeting.json()).error, "MESSAGE_NOT_A_REPLY");
    assert.equal(gmailCalls, 0);
    assert.equal(psql("select count(*) from public.contact_send_reservations where right_key = 'shop@example.com'"), "0");
    const written = await contact.POST(request("https://autoaffi.test/api/contact-manager/send-email", USER_A, {
      contactId: CONTACT,
      message: "We can visit on Friday.",
    }));
    const writtenBody = await written.json();
    assert.equal(written.status, 200, JSON.stringify(writtenBody));
    assert.equal(writtenBody.sent.providerMessageId, "gmail-double");
    assert.equal(gmailCalls, 1);
    const fresh = "55555555-5555-4555-8555-555555555559";
    allowBusiness(fresh, "fresh@example.com");
    const opened = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "fresh@example.com",
      subject: "Hello",
      text: "Hello from the shop.",
      pipelineId: fresh,
    }));
    const openedBody = await opened.json();
    assert.equal(opened.status, 200, JSON.stringify(openedBody));
    assert.equal(openedBody.sent.providerMessageId, "gmail-double");
    assert.equal(gmailCalls, 2);
    const saved = state.inserts.filter((row) => row.table === "business_events" && row.payload.event_type === "sent");
    assert.equal(saved.length, 1);
    assert.equal((saved[0].payload.meta as { providerMessageId: string; recipient: string }).providerMessageId, "gmail-double");
    assert.equal((saved[0].payload.meta as { recipient: string }).recipient, "fresh@example.com");
    assert.equal(saved[0].payload.target_id, `target-${fresh}`);
    const repeat = await import("../business/services/eventsService");
    await repeat.recordBusinessEvent({
      userId: USER_A,
      targetId: target,
      eventType: "sent",
      channel: "email",
      meta: { providerMessageId: "gmail-double", attemptId: "same-attempt", recipient: "shop@example.com" },
    });
    assert.equal(state.inserts.filter((row) => row.table === "business_events" && row.payload.event_type === "sent").length, 1);
    const mismatched = psql(`select public.contact_release_finish(jsonb_build_object(
      'actor_id', '${USER_A}', 'action', 'first_outreach', 'right_key', 'shop@example.com', 'state', 'sent',
      'attempt_id', (select attempt_id::text from public.contact_send_reservations where right_key = 'shop@example.com'),
      'provider_message_id', 'gmail-other'
    ))->>'finished'`);
    assert.equal(mismatched, "false");
    assert.equal(psql("select provider_message_id from public.contact_send_reservations where right_key = 'shop@example.com'"), "gmail-double");

    const { getReplyStateForUser } = await import("../business/db/eventsRepo");
    for (const kind of ["stop", "no", "bounce"] as const) {
      const lead = `lead-${kind}`;
      state.tables.business_suppressions = [];
      state.tables.business_events = [];
      state.updates = [];
      await repeat.recordBusinessEvent({ userId: USER_A, targetId: lead, eventType: kind, channel: "email", meta: {} });
      state.tables.business_events = [
        { user_id: USER_A, target_id: lead, event_type: "sent", channel: "email", meta: { providerMessageId: `old-${kind}` }, created_at: "2031-01-01T00:00:00.000Z" },
        { user_id: USER_A, target_id: lead, event_type: kind, channel: "email", meta: {}, created_at: "2030-01-01T00:00:00.000Z" },
      ];
      const closed = await getReplyStateForUser({ userId: USER_A, targetId: lead });
      assert.equal(closed.shouldStopOutreach, true, kind);
      assert.equal(closed.shouldFollowUp, false, kind);
      const before = state.updates.filter((row) => row.payload.status === "CLAIMED").length;
      await repeat.recordBusinessEvent({
        userId: USER_A,
        targetId: lead,
        eventType: "sent",
        channel: "email",
        meta: { providerMessageId: `late-${kind}`, attemptId: kind },
      });
      await repeat.recordBusinessEvent({ userId: USER_A, targetId: lead, eventType: "reply", channel: "email", meta: {} });
      assert.equal(state.updates.filter((row) => row.payload.status === "CLAIMED").length, before, kind);
      assert.equal(state.tables.business_events.some((row) => (row.meta as { providerMessageId?: string } | undefined)?.providerMessageId === `late-${kind}`), true);
    }
    state.tables.business_suppressions = [{ target_id: "lead-stop", type: "hard", suppressed_until: null }];
    const claimedBefore = state.updates.filter((row) => row.payload.status === "CLAIMED").length;
    await Promise.all([
      repeat.recordBusinessEvent({ userId: USER_A, targetId: "lead-stop", eventType: "sent", channel: "email", meta: { providerMessageId: "concurrent-sent", attemptId: "concurrent" } }),
      repeat.recordBusinessEvent({ userId: USER_A, targetId: "lead-stop", eventType: "reply", channel: "email", meta: {} }),
    ]);
    assert.equal(state.updates.filter((row) => row.payload.status === "CLAIMED").length, claimedBefore);
    state.tables.business_suppressions = [{ target_id: "expired-lead", suppressed_until: "2000-01-01T00:00:00.000Z" }];
    state.tables.business_events = [{ user_id: USER_A, target_id: "expired-lead", event_type: "sent", channel: "email", meta: {}, created_at: "2031-01-01T00:00:00.000Z" }];
    const expiredState = await getReplyStateForUser({ userId: USER_A, targetId: "expired-lead" });
    assert.equal(expiredState.shouldFollowUp, true);
    state.tables.business_events = [{ user_id: USER_A, target_id: "open-lead", event_type: "sent", channel: "email", meta: {}, created_at: "2031-01-01T00:00:00.000Z" }];
    const otherLead = await getReplyStateForUser({ userId: USER_A, targetId: "open-lead" });
    assert.equal(otherLead.shouldFollowUp, true);
    psql(`do $$
      declare result text;
      begin
        alter table public.business_pipeline rename to business_pipeline_hidden;
        result := public.contact_release_business_block('${USER_A}', '${PIPELINE}');
        alter table public.business_pipeline_hidden rename to business_pipeline;
        if result is distinct from 'TARGET_NOT_CONFIRMED' then
          raise exception 'EXPECTED_CLOSED %', coalesce(result, 'open');
        end if;
      end $$;`);
  });

  it("stores each accepted Gmail receipt once on the server", async () => {
    resetRoute();
    seedInbox();
    const left = "55555555-5555-4555-8555-555555555551";
    const right = "55555555-5555-4555-8555-555555555552";
    const third = "55555555-5555-4555-8555-555555555553";
    const fourth = "55555555-5555-4555-8555-555555555554";
    allowBusiness(left, "a@example.com");
    allowBusiness(right, "b@example.com");
    const business = await import("../../app/api/business/email/send/route");
    beforeHandoff = async () => {
      psql(`insert into public.business_suppressions (target_id, type, reason, suppressed_until)
        values ('target-${right}', 'hard', 'stop', null)`);
    };
    state.receiptIds = ["gmail-a"];
    const firstOrder = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["a@example.com", "b@example.com"],
      subject: "Hello",
      text: "Hello",
      pipelineIds: [left, right],
    }));
    const firstBody = await firstOrder.json();
    assert.equal(firstBody.deliveries[0].state, "sent");
    assert.notEqual(firstBody.deliveries[1].state, "sent");
    assert.notEqual(firstBody.error, "sent");
    assert.equal(gmailCalls, 1);
    const firstRows = state.inserts.filter((row) => row.table === "business_events" && row.payload.event_type === "sent");
    assert.equal(firstRows.length, 1);
    assert.equal(firstRows[0].payload.target_id, `target-${left}`);
    assert.equal((firstRows[0].payload.meta as { providerMessageId: string }).providerMessageId, "gmail-a");

    beforeHandoff = async () => {
      psql(`insert into public.business_suppressions (target_id, type, reason, suppressed_until)
        values ('target-${third}', 'hard', 'stop', null)`);
    };
    allowBusiness(third, "c@example.com");
    allowBusiness(fourth, "d@example.com");
    state.receiptIds = ["gmail-d"];
    const reverse = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["c@example.com", "d@example.com"],
      subject: "Hello",
      text: "Hello",
      pipelineIds: [third, fourth],
    }));
    const reverseBody = await reverse.json();
    assert.notEqual(reverseBody.deliveries[0].state, "sent");
    assert.equal(reverseBody.deliveries[1].state, "sent");
    assert.equal(gmailCalls, 2);
    const reverseRows = state.inserts.filter((row) => row.table === "business_events" && (row.payload.meta as { providerMessageId?: string }).providerMessageId === "gmail-d");
    assert.equal(reverseRows.length, 1);
    assert.equal(reverseRows[0].payload.target_id, `target-${fourth}`);

    const fifth = "55555555-5555-4555-8555-555555555555";
    const sixth = "55555555-5555-4555-8555-555555555556";
    allowBusiness(fifth, "e@example.com");
    allowBusiness(sixth, "f@example.com");
    beforeHandoff = null;
    psql("delete from public.business_suppressions");
    state.receiptIds = ["gmail-e", "gmail-f"];
    const both = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: ["e@example.com", "f@example.com"],
      subject: "Hello",
      text: "Hello",
      pipelineIds: [fifth, sixth],
    }));
    assert.equal((await both.json()).ok, true);
    assert.equal(gmailCalls, 4);
    const pair = state.inserts.filter((row) => row.table === "business_events" && ["gmail-e", "gmail-f"].includes(String((row.payload.meta as { providerMessageId?: string }).providerMessageId)));
    assert.equal(pair.length, 2);
    assert.equal(pair[0].payload.target_id, `target-${fifth}`);
    assert.equal(pair[1].payload.target_id, `target-${sixth}`);
    const { recordBusinessEvent } = await import("../business/services/eventsService");
    await recordBusinessEvent({
      userId: USER_A,
      targetId: `target-${fifth}`,
      eventType: "sent",
      channel: "email",
      meta: { providerMessageId: "gmail-e", attemptId: "repeat-e", recipient: "e@example.com" },
    });
    assert.equal(state.inserts.filter((row) => (row.payload.meta as { providerMessageId?: string } | undefined)?.providerMessageId === "gmail-e").length, 1);

    const seventh = "55555555-5555-4555-8555-555555555557";
    allowBusiness(seventh, "g@example.com");
    state.failNextEvent = true;
    state.receiptIds = ["gmail-g"];
    const retried = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "g@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: seventh,
    }));
    const retriedBody = await retried.json();
    assert.equal(retried.status, 200, JSON.stringify(retriedBody));
    assert.equal(gmailCalls, 5);
    assert.equal(state.inserts.filter((row) => (row.payload.meta as { providerMessageId?: string } | undefined)?.providerMessageId === "gmail-g").length, 1);
    assert.equal(retriedBody.historySaved, true);

    const eighth = "55555555-5555-4555-8555-555555555558";
    allowBusiness(eighth, "h@example.com");
    state.gmailStatus = 500;
    const unknown = await business.POST(request("https://autoaffi.test/api/business/email/send", USER_A, {
      to: "h@example.com",
      subject: "Hello",
      text: "Hello",
      pipelineId: eighth,
    }));
    const unknownBody = await unknown.json();
    state.gmailStatus = 200;
    assert.notEqual(unknownBody.error, "sent");
    assert.equal(unknownBody.deliveries[0].state, "unclear");
    assert.equal(gmailCalls, 6);
    assert.equal(state.inserts.filter((row) => row.payload.target_id === `target-${eighth}`).length, 0);
  });

  it("rejects an explicit send false, a contradictory claim, and a missing final state", async () => {
    const { setContactReleaseCallerForTests } = await import("./contactReleaseClient");
    const { callLocalContactRelease } = await import("./contactReleaseLocalCall");
    const { contactReleasePreview, contactReleaseClaim, contactReleaseFinish } = await import("./contactReleaseGateway");
    const subject = {
      actorId: USER_A,
      action: "first_outreach" as const,
      sourceType: "business-finder" as const,
      sourceRecordId: PIPELINE,
      recipient: "shop@example.com",
    };
    try {
      setContactReleaseCallerForTests(async () => ({ ok: true, send: false, suggest: true }));
      const closed = await contactReleasePreview(subject);
      assert.equal(closed.send, false);
      assert.equal(closed.suggest, false);
      assert.equal(closed.ok, false);
      setContactReleaseCallerForTests(async () => ({ ok: true, claimed: false }));
      const missingClaim = await contactReleaseClaim(subject);
      assert.equal(missingClaim.claimed, false);
      assert.equal(missingClaim.send, false);
      setContactReleaseCallerForTests(async () => ({ ok: false, claimed: true }));
      const reversed = await contactReleaseClaim(subject);
      assert.equal(reversed.ok, false);
      assert.equal(reversed.claimed, false);
      setContactReleaseCallerForTests(async () => ({ ok: true, finished: true }));
      const unfinished = await contactReleaseFinish({
        actorId: USER_A,
        action: "first_outreach",
        rightKey: "shop@example.com",
        state: "sent",
        attemptId: "55555555-5555-4555-8555-555555555555",
        providerMessageId: "gmail-double",
      });
      assert.equal(unfinished.finished, false);
    } finally {
      setContactReleaseCallerForTests(async (name, args) => {
        if (name === "contact_release_handoff" && beforeHandoff) await beforeHandoff(args.payload as { recipient?: string });
        if (name === "contact_release_finish" && state.dropFinish) {
          state.dropFinish = false;
          return null;
        }
        if (name === "contact_release_reconcile_receipt" && state.dropReconcile) return null;
        return callLocalContactRelease(name, args);
      });
    }
  });

  it("matches the real open-contact predicate for blank and active reasons", () => {
    resetRoute();
    assert.equal(psql("select public.contact_release_row_open(null, null, null)"), "t");
    assert.equal(psql("select public.contact_release_row_open(false, '', '')"), "t");
    assert.equal(psql("select public.contact_release_row_open(false, '   ', '   ')"), "t");
    assert.equal(psql("select public.contact_release_row_open(false, 'new', 'Stop')"), "f");
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status, do_not_contact_reason)
      values ('${CONTACT}', '${USER_A}', 'business-finder', '${PIPELINE}', 'shop@example.com', false, '   ', '   ')`);
    assert.equal(psql(`update public.contact_manager_items set do_not_contact_reason = 'Stop', status = 'stop_contact'
      where id = '${CONTACT}' and public.contact_release_row_open(do_not_contact, status, do_not_contact_reason)`), "");
    assert.equal(psql(`select do_not_contact_reason from public.contact_manager_items where id = '${CONTACT}'`), "Stop");
    const overwritten = psql(`with changed as (
      update public.contact_manager_items set status = 'contacted'
      where id = '${CONTACT}' and public.contact_release_row_open(do_not_contact, status, do_not_contact_reason)
      returning id
    ) select count(*) from changed`);
    assert.equal(overwritten, "0");
    assert.equal(psql(`select status from public.contact_manager_items where id = '${CONTACT}'`), "stop_contact");
    const updateRoute = fs.readFileSync(path.join(ROOT, "app/api/contact-manager/update-item/route.ts"), "utf8");
    const sendRoute = fs.readFileSync(path.join(ROOT, "app/api/contact-manager/send-email/route.ts"), "utf8");
    assert.equal(updateRoute.includes("do_not_contact_reason.eq."), false);
    assert.equal(sendRoute.includes("do_not_contact_reason.eq."), false);
    assert.match(updateRoute, /keepOpenContact/);
    assert.match(sendRoute, /keepOpenContact/);
  });

  it("keeps the form promises and the profile client from requesting a reply", () => {
    const swedish = fs.readFileSync(path.join(ROOT, "app/qr/lead/[token]/page.tsx"), "utf8");
    const english = fs.readFileSync(path.join(ROOT, "app/lead/[token]/page.tsx"), "utf8");
    const client = fs.readFileSync(path.join(ROOT, "app/lead/[token]/LeadCaptureClient.tsx"), "utf8");
    const profile = fs.readFileSync(path.join(ROOT, "app/profile/lead/[token]/capture/page.tsx"), "utf8");
    assert.match(swedish, /kan svara en gång om servern registrerar förfrågan/);
    assert.match(swedish, /lovar inte att ett mejl skickas/);
    assert.match(english, /does not promise that an email will be sent/);
    const thanks = fs.readFileSync(path.join(ROOT, "app/lead/thanks/[token]/page.tsx"), "utf8");
    assert.match(thanks, /does not confirm a reply right/);
    assert.match(english, /ONE_REPLY_INTENT/);
    assert.match(client, /reply_intent: replyIntent/);
    assert.equal(profile.includes("replyIntent={ONE_REPLY_INTENT}"), false);
    assert.equal(ONE_REPLY_INTENT, "one_reply_from_link_owner");
  });
});
