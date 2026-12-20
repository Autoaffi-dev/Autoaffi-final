import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ROOT = path.resolve(import.meta.dirname, "../..");
const BASELINE = path.join(ROOT, "db/review/contact-release-production-baseline.sql");
const DRAFT = path.join(ROOT, "db/review/contact-release-production-draft.sql");
const PG_BIN = "/usr/lib/postgresql/16/bin";
const PORT = "54343";
const ASSET = "77777777-7777-4777-8777-777777777777";
const UNKNOWN_ASSET = "88888888-8888-4888-8888-888888888888";
const INBOX = "55555555-5555-4555-8555-555555555555";

let pgRoot = "";
let gmailCalls = 0;
const state: { failScore: boolean; targets: Array<Record<string, unknown>> } = { failScore: false, targets: [] };

registerHooks({
  load(url, context, nextLoad) {
    if (url === "teststub:production-google") {
      return { format: "module", shortCircuit: true, source: "export default function GoogleProvider(){ return { id: 'google' }; }\n" };
    }
    if (url === "teststub:production-auth") {
      return { format: "module", shortCircuit: true, source: "export async function getServerSession(){ return null; }\n" };
    }
    if (url !== "teststub:production-supabase") return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        const state = globalThis.__productionRoute;
        function builder(table) {
          const filters = [];
          const api = {
            select() { return api; },
            eq(column, value) { filters.push([column, value]); return api; },
            in() { return api; },
            limit() { return api; },
            update() { api.writing = true; return api; },
            insert() { return api; },
            upsert(payload) {
              state.upserts.push({ table, payload });
              return api;
            },
            async maybeSingle() {
              if (table === "business_pipeline" && typeof state.readPipeline === "function") {
                return state.readPipeline(filters);
              }
              if (table === "contact_manager_items") {
                const rows = (state.items || []).filter((row) => filters.every(([column, value]) => String(row[column]) === String(value)));
                return { data: rows[0] || null, error: null };
              }
              const rows = (state.targets || []).filter((row) => filters.every(([column, value]) => String(row[column]) === String(value)));
              return { data: rows[0] || null, error: null };
            },
            then(resolve, reject) {
              if (table === "business_pipeline" && state.failScore && api.writing) {
                return Promise.resolve({ data: null, error: { message: "score failed" } }).then(resolve, reject);
              }
              if (table === "contact_manager_items") {
                return Promise.resolve({ data: state.items || [], error: null }).then(resolve, reject);
              }
              return Promise.resolve({ data: [], error: null }).then(resolve, reject);
            },
          };
          return api;
        }
        export function createClient() {
          return {
            from(table) { return builder(table); },
            async rpc(name, args) {
              if (name === "contact_transition_send_ready") return { data: true, error: null };
              const hook = globalThis.__contactReleaseRpc;
              if (typeof hook !== "function") return { data: null, error: { message: "RPC_MISSING" } };
              try {
                return { data: await hook(name, args || {}), error: null };
              } catch (error) {
                return { data: null, error: { message: String(error && error.message || error) } };
              }
            },
          };
        }
      `,
    };
  },
  resolve(specifier, context, nextResolve) {
    if (specifier === "next-auth/providers/google") return { url: "teststub:production-google", shortCircuit: true };
    if (specifier === "next-auth/next") return { url: "teststub:production-auth", shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return { url: "teststub:production-supabase", shortCircuit: true };
    if (specifier === "next/server") {
      return { url: pathToFileURL(path.join(ROOT, "node_modules/next/server.js")).href, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return { url: pathToFileURL(path.join(ROOT, `${specifier.slice(2)}.ts`)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

(globalThis as typeof globalThis & { __productionRoute: { failScore: boolean; targets: Array<Record<string, unknown>>; items: Array<Record<string, unknown>>; upserts: Array<Record<string, unknown>>; readPipeline?: (filters: Array<[string, unknown]>) => Promise<{ data: Record<string, unknown> | null; error: null }> } }).__productionRoute = {
  failScore: false,
  targets: state.targets,
  items: [],
  upserts: [],
};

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

function run(statement: string, database = "contact_release_test") {
  return spawnSync("/usr/bin/psql", ["-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", statement], {
    encoding: "utf8",
    env: pgEnv(database),
  });
}

function psql(statement: string, database = "contact_release_test"): string {
  const result = run(statement, database);
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "SQL_FAILED");
  return result.stdout.trim();
}

function psqlStatus(statement: string): number {
  return run(statement).status ?? 1;
}

function asRole(role: string, statement: string): string {
  return psql(`begin; set local role ${role}; ${statement}; commit;`);
}

function roleError(role: string, statement: string): string {
  const result = run(`begin; set local role ${role}; ${statement}; commit;`);
  const text = `${result.stderr || ""}\n${result.stdout || ""}`;
  const state = text.match(/SQLSTATE[: ]+([A-Z0-9]{5})|ERROR:  ([^\n]+)/);
  return `${result.status}:${text.includes("SERVER_WRITE_REQUIRED") ? "SERVER_WRITE_REQUIRED" : ""}${text.includes("STOP_HAS_PRIORITY") ? "STOP_HAS_PRIORITY" : ""}${text.includes("permission denied") ? "permission denied" : ""}:${state?.[2] || ""}`;
}

function openSession() {
  const child = spawn("/usr/bin/psql", ["--no-psqlrc", "-q", "-A", "-v", "ON_ERROR_STOP=1"], {
    env: pgEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  return {
    query(sql: string, timeoutMs = 8000) {
      const statement = sql.trim().endsWith(";") ? sql.trim() : `${sql.trim()};`;
      const mark = `MARK_${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const start = out.length;
      const errStart = err.length;
      child.stdin.write(`${statement}\n\\echo ${mark}\n`);
      return new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => {
          clearInterval(timer);
          reject(new Error(`SESSION_TIMEOUT ${err.slice(errStart).slice(-180)}`));
        }, timeoutMs);
        const timer = setInterval(() => {
          const error = err.slice(errStart);
          if (error.includes("ERROR:")) {
            clearInterval(timer);
            clearTimeout(timeout);
            reject(new Error(error.trim()));
            return;
          }
          const slice = out.slice(start);
          const at = slice.indexOf(mark);
          if (at >= 0) {
            clearInterval(timer);
            clearTimeout(timeout);
            resolve(slice.slice(0, at).trim());
          }
        }, 15);
      });
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

function sessionJson(text: string): Record<string, unknown> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return JSON.parse(text.slice(start, end + 1));
}

function id(nibble: string): string {
  return `${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}-${nibble}${nibble}${nibble}${nibble}-4${nibble}${nibble}${nibble}-8${nibble}${nibble}${nibble}-${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}${nibble}`;
}

function seedCompany(target: string, owner: string, pipeline: string, claim: boolean, strategy = "historical") {
  psql(`insert into public.business_targets (id, name) values ('${target}', 'Company ${target.slice(0, 8)}') on conflict do nothing`);
  psql(`insert into public.business_pipeline (id, user_id, target_id, status, contact_strategy) values ('${pipeline}', '${owner}', '${target}', 'CLAIMED', '${strategy}') on conflict (id) do nothing`);
  if (claim) {
    psql(`insert into public.business_claims (target_id, claimed_by, claimed_at, last_activity_at) values ('${target}', '${owner}', now(), now()) on conflict (target_id) do nothing`);
  }
}

before(async () => {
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
  process.env.CONTACT_SEND_MODE = "ready";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  process.env.CRON_SECRET = "local-cron-secret";
  (process.env as { NODE_ENV?: string }).NODE_ENV = "test";
  psql("create database contact_release_test", "postgres");
  psql("create database contact_release_divergent", "postgres");
  psql("create database contact_release_role", "postgres");
  psql("create database contact_release_legacy", "postgres");
  psql("create database contact_release_views", "postgres");
  const baseline = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", BASELINE], { encoding: "utf8", env: pgEnv() });
  if (baseline.status !== 0) throw new Error(baseline.stderr || baseline.stdout);
  const draftText = fs.readFileSync(DRAFT, "utf8");
  assert.equal(draftText.includes("drop table public.contact_recipient_stops"), false);
  assert.equal(draftText.includes("drop table public.contact_verified_requests"), false);
  assert.equal(draftText.includes("drop table public.contact_send_reservations"), false);
  gmailCalls = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes("gmail.googleapis.com")) {
      gmailCalls += 1;
    }
    throw new Error("UNEXPECTED_FETCH");
  };
});

after(() => {
  if (!pgRoot) return;
  spawnSync(path.join(PG_BIN, "pg_ctl"), ["-D", path.join(pgRoot, "data"), "-m", "immediate", "-w", "-t", "20", "stop"], { encoding: "utf8" });
  fs.rmSync(pgRoot, { recursive: true, force: true });
});

describe("production-shaped package 1C", { concurrency: 1 }, () => {
  it("aborts a divergent definition without leaving objects", () => {
    psql(`
      create table public.business_suppressions (target_id text primary key);
      create table public.business_targets (id text primary key);
      create table public.business_pipeline (id uuid primary key, user_id uuid, target_id text, contact_strategy text);
      create table public.business_claims (target_id text primary key);
      create table public.business_events (id uuid primary key, target_id text);
      create table public.contact_manager_items (id uuid primary key, source_record_id text, notes text);
      create table public.contact_manager_daily_briefs (user_id uuid, brief_date date, message_suggestions jsonb);
      create table public.qr_leads (id bigint primary key, asset_id uuid);
      create table public.user_qr_assets (id uuid primary key);
    `, "contact_release_divergent");
    const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", DRAFT], { encoding: "utf8", env: pgEnv("contact_release_divergent") });
    assert.notEqual(applied.status, 0);
    assert.match(applied.stderr, /DRAFT_ABORTED/);
    assert.equal(psql("select to_regclass('public.contact_release_draft_guard')", "contact_release_divergent"), "");
    assert.equal(psql("select to_regclass('public.contact_recipient_stops')", "contact_release_divergent"), "");
    assert.equal(psql("select data_type from information_schema.columns where table_name = 'business_suppressions' and column_name = 'target_id'", "contact_release_divergent"), "text");
  });

  it("aborts when release_definer already exists and leaves that role unchanged", () => {
    const baseline = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", BASELINE], { encoding: "utf8", env: pgEnv("contact_release_role") });
    if (baseline.status !== 0) throw new Error(baseline.stderr || baseline.stdout);
    psql("create role release_definer nologin", "contact_release_role");
    const before = psql("select rolcanlogin::text || ',' || rolsuper::text || ',' || rolbypassrls::text from pg_roles where rolname = 'release_definer'", "contact_release_role");
    try {
      const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", DRAFT], { encoding: "utf8", env: pgEnv("contact_release_role") });
      assert.notEqual(applied.status, 0);
      assert.match(applied.stderr, /DRAFT_ABORTED/);
      assert.equal(psql("select rolcanlogin::text || ',' || rolsuper::text || ',' || rolbypassrls::text from pg_roles where rolname = 'release_definer'", "contact_release_role"), before);
      assert.equal(psql("select to_regclass('public.contact_recipient_stops')", "contact_release_role"), "");
      assert.equal(psql("select to_regclass('public.contact_release_draft_guard')", "contact_release_role"), "");
    } finally {
      spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-c", "drop owned by release_definer; drop role if exists release_definer;"], { encoding: "utf8", env: pgEnv("contact_release_role") });
    }
  });

  it("aborts when an older stop signature already exists and leaves that function", () => {
    const baseline = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", BASELINE], { encoding: "utf8", env: pgEnv("contact_release_legacy") });
    if (baseline.status !== 0) throw new Error(baseline.stderr || baseline.stdout);
    psql("create function public.contact_release_stop_active(uuid, text) returns boolean language sql as $$ select false $$", "contact_release_legacy");
    psql("grant execute on function public.contact_release_stop_active(uuid, text) to authenticated", "contact_release_legacy");
    const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", DRAFT], { encoding: "utf8", env: pgEnv("contact_release_legacy") });
    assert.notEqual(applied.status, 0);
    assert.match(applied.stderr, /DRAFT_ABORTED/);
    assert.equal(psql("select pg_get_userbyid(proowner) from pg_proc where proname = 'contact_release_stop_active' and pg_get_function_identity_arguments(oid) = 'uuid, text'", "contact_release_legacy"), "contact_release_test");
    assert.equal(psql("select has_function_privilege('authenticated', 'public.contact_release_stop_active(uuid, text)', 'execute')", "contact_release_legacy"), "t");
    assert.equal(psql("select to_regclass('public.contact_recipient_stops')", "contact_release_legacy"), "");
  });

  it("aborts when either release view already exists and leaves both views unchanged", () => {
    const baseline = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", BASELINE], { encoding: "utf8", env: pgEnv("contact_release_views") });
    if (baseline.status !== 0) throw new Error(baseline.stderr || baseline.stdout);
    psql(`
      create view public.contact_release_stranded as select null::uuid as user_id, 'kept-stranded'::text as channel, null::text as action, null::text as state, null::text as source_type, null::text as source_record_id, null::timestamptz as updated_at;
      create view public.contact_release_abandoned as select null::uuid as user_id, 'kept-abandoned'::text as channel, null::text as action, null::text as state, null::uuid as attempt_id, null::timestamptz as attempt_deadline;
      grant select on public.contact_release_stranded to authenticated;
      grant select on public.contact_release_abandoned to authenticated;
    `, "contact_release_views");
    const before = psql(`
      select c.relname || '|' || pg_get_userbyid(c.relowner) || '|' || pg_get_viewdef(c.oid, true) || '|' || has_table_privilege('authenticated', c.oid, 'select')::text
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('contact_release_stranded', 'contact_release_abandoned')
      order by c.relname
    `, "contact_release_views");
    try {
      const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", DRAFT], { encoding: "utf8", env: pgEnv("contact_release_views") });
      assert.notEqual(applied.status, 0);
      assert.match(applied.stderr, /DRAFT_ABORTED/);
      const after = psql(`
        select c.relname || '|' || pg_get_userbyid(c.relowner) || '|' || pg_get_viewdef(c.oid, true) || '|' || has_table_privilege('authenticated', c.oid, 'select')::text
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname in ('contact_release_stranded', 'contact_release_abandoned')
        order by c.relname
      `, "contact_release_views");
      assert.equal(after, before);
      assert.match(before, /kept-stranded/);
      assert.match(before, /kept-abandoned/);
      assert.equal(psql("select to_regclass('public.contact_recipient_stops')", "contact_release_views"), "");
      assert.equal(psql("select to_regclass('public.contact_release_draft_guard')", "contact_release_views"), "");
      assert.equal(psql("select count(*) from pg_roles where rolname = 'release_definer'", "contact_release_views"), "0");
    } finally {
      spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-c", `
        drop view if exists public.contact_release_stranded;
        drop view if exists public.contact_release_abandoned;
        do $$
        begin
          if exists (select 1 from pg_roles where rolname = 'release_definer') then
            execute 'drop owned by release_definer cascade';
            execute 'drop role release_definer';
          end if;
        end $$;
      `], { encoding: "utf8", env: pgEnv("contact_release_views") });
    }
  });

  it("applies the draft after documented tables and synthetic history", () => {
    psql(`
      create function public.business_review_canary() returns text language sql as $$ select 'canary' $$;
      grant execute on function public.business_review_canary() to authenticated;
      create function public.business_event_write(p_note text) returns text language sql as $$ select p_note $$;
      grant execute on function public.business_event_write(text) to authenticated;
    `);
    const shared = id("a");
    const pipeA = id("b");
    const pipeB = id("c");
    seedCompany(shared, USER_A, pipeA, false);
    seedCompany(shared, USER_B, pipeB, true);
    psql(`insert into public.business_suppressions (target_id, type, reason, suppressed_at, suppressed_until) values ('${shared}', 'cooldown', 'season', timestamptz '2024-01-01', now() + interval '2 days')`);
    const historical = id("d");
    seedCompany(historical, USER_A, id("e"), false);
    psql(`
      insert into public.business_events (user_id, target_id, event_type, channel, meta) values
        ('${USER_A}', '${historical}', 'sent', 'email', '{"inboxId":"old-inbox","providerMessageId":"old-message"}'::jsonb),
        ('${USER_A}', '${historical}', 'sent', 'email', '{"attemptId":"old-attempt"}'::jsonb),
        ('${USER_A}', '${historical}', 'sent', 'email', '{"attemptId":""}'::jsonb),
        ('${USER_A}', '${historical}', 'sent', 'email', '{"attemptId":" "}'::jsonb);
    `);
    psql(`insert into public.user_qr_assets (id, user_id) values ('${ASSET}', '${USER_A}')`);
    psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', 'ada@example.com', 'qr-token', 'hoodie')`);
    psql(`insert into public.contact_manager_daily_briefs (user_id, brief_date, message_suggestions) values ('${USER_A}', current_date, '{"firstContact":"old text"}'::jsonb)`);
    psql(`insert into public.user_connected_inbox_tokens (id, user_id, inbox_id, access_token) values ('${INBOX}', '${USER_A}', '${INBOX}', 'local-synthetic-inbox-token'), ('${id("f")}', '${USER_B}', '${id("f")}', 'local-synthetic-other-token')`);
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, notes, status, do_not_contact, do_not_contact_reason, next_follow_up_at) values ('${id("1")}', '${USER_B}', 'business-finder', '${pipeB}', 'shop@example.com', 'keep this note', 'new', false, null, timestamptz '2026-06-01')`);
    const applied = spawnSync("/usr/bin/psql", ["-v", "ON_ERROR_STOP=1", "-f", DRAFT], { encoding: "utf8", env: pgEnv() });
    if (applied.status !== 0) throw new Error(applied.stderr || applied.stdout);
    assert.equal(psql("select to_regclass('public.contact_release_draft_guard')"), "");
    assert.equal(psql("select count(*) from public.business_events where event_type = 'sent' and coalesce(meta->>'attemptId', '') = ''"), "2");
    assert.equal(psql("select count(*) from public.business_events where meta->>'attemptId' = 'old-attempt'"), "1");
    assert.equal(psql("select pg_get_userbyid(proowner) from pg_proc where proname = 'business_review_canary'"), "contact_release_test");
    assert.equal(psql("select has_function_privilege('authenticated', 'public.business_review_canary()', 'execute')"), "t");
    assert.equal(psql("select pg_get_userbyid(proowner) from pg_proc where proname = 'business_event_write' and pg_get_function_identity_arguments(oid) = 'p_note text'"), "contact_release_test");
    assert.equal(psql("select has_function_privilege('authenticated', 'public.business_event_write(text)', 'execute')"), "t");
    assert.equal(psql("select rolbypassrls::text from pg_roles where rolname = 'release_definer'"), "true");
  });

  it("proves roles, search_path, and lock execution without using the database owner as the proof", () => {
    const owner = psql("select rolname from pg_roles r join pg_proc p on p.proowner = r.oid where p.proname = 'business_event_write' and pg_get_function_identity_arguments(p.oid) = 'p_owner uuid, p_target uuid, p_kind text, p_channel text, p_meta jsonb'");
    assert.equal(owner, "release_definer");
    assert.equal(psql("select prosecdef::text || ',' || coalesce(array_to_string(proconfig, '|'), '') from pg_proc where proname = 'business_event_write' and pg_get_function_identity_arguments(oid) = 'p_owner uuid, p_target uuid, p_kind text, p_channel text, p_meta jsonb'"), "true,search_path=pg_catalog, public");
    assert.equal(psql("select has_function_privilege('anon', 'public.business_lock_target(uuid)', 'execute')"), "f");
    assert.equal(psql("select has_function_privilege('authenticated', 'public.business_lock_target(uuid)', 'execute')"), "f");
    assert.equal(psql("select has_function_privilege('service_role', 'public.business_lock_target(uuid)', 'execute')"), "f");
    assert.equal(psql("select has_function_privilege('service_role', 'public.business_event_write(uuid,uuid,text,text,jsonb)', 'execute')"), "t");
    assert.equal(psql("select has_function_privilege('service_role', 'public.business_suppress_apply(uuid,uuid,text,text,timestamptz)', 'execute')"), "t");
    assert.equal(psql("select has_function_privilege('service_role', 'public.business_claim_finish(uuid,uuid,text)', 'execute')"), "t");
    assert.equal(psql("select has_table_privilege('service_role', 'public.contact_permitted_actions', 'insert')"), "f");
    assert.equal(psql("select has_table_privilege('authenticated', 'public.contact_recipient_stops', 'delete')"), "f");
    assert.match(roleError("service_role", `select public.business_lock_target('${id("a")}')`), /permission denied/);
    const written = asRole("service_role", `select public.business_event_write('${USER_A}', '${id("a")}', 'reply', 'email', '{}'::jsonb)->>'saved'`);
    assert.equal(written, "true");
    assert.equal(psql("select polname from pg_policy where polrelid = 'public.business_suppressions'::regclass"), "business_suppressions_read_all");
    assert.equal(psql("select polname from pg_policy where polrelid = 'public.user_connected_inbox_tokens'::regclass"), "inbox_tokens_owner_select");
    const ownTokens = psql(`begin; select set_config('request.jwt.claim.sub', '${USER_A}', true); set local role authenticated; select count(*)::text from public.user_connected_inbox_tokens; commit;`);
    assert.equal(ownTokens.split("\n").pop(), "1");
  });

  it("keeps both owners' rows scoped while one shared suppression blocks both sends", () => {
    const target = id("a");
    const pipeA = id("b");
    const pipeB = id("c");
    assert.equal(psql(`select status from public.business_pipeline where id = '${pipeB}'`), "CLAIMED");
    assert.equal(psql(`select claimed_by::text from public.business_claims where target_id = '${target}'`), USER_B);
    const upgraded = asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'stop', 'email', '{}'::jsonb)->>'saved'`);
    assert.equal(upgraded, "true");
    assert.equal(psql(`select count(*) from public.business_suppressions where target_id = '${target}'`), "1");
    assert.equal(psql(`select type || ',' || reason from public.business_suppressions where target_id = '${target}'`), "hard,explicit_stop");
    assert.equal(psql(`select status from public.business_pipeline where id = '${pipeA}'`), "SUPPRESSED");
    assert.equal(psql(`select status from public.business_pipeline where id = '${pipeB}'`), "CLAIMED");
    assert.equal(psql(`select claimed_by::text from public.business_claims where target_id = '${target}'`), USER_B);
    assert.equal(psql(`select next_follow_up_at::date::text from public.contact_manager_items where user_id = '${USER_B}'`), "2026-06-01");
    const preservedAt = psql(`select suppressed_at::text from public.business_suppressions where target_id = '${target}'`);
    const second = JSON.parse(asRole("service_role", `select public.business_suppress_apply('${USER_A}', '${target}', 'hard', 'later-reason', null)::text`));
    assert.equal(second.preserved, true);
    assert.equal(second.reason, "explicit_stop");
    assert.equal(second.claimRemoved, false);
    assert.equal(second.requestedReason, "later-reason");
    assert.equal(psql(`select reason from public.business_suppressions where target_id = '${target}'`), "explicit_stop");
    assert.equal(psql(`select suppressed_at::text from public.business_suppressions where target_id = '${target}'`), preservedAt);
    assert.equal(psql(`select status from public.business_pipeline where id = '${pipeB}'`), "CLAIMED");
    assert.equal(psql(`select count(*) from public.business_events where target_id = '${target}' and meta->>'requestedReason' = 'later-reason'`), "1");
    asRole("release_definer", `
      insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by) values
        ('${USER_A}', 'business-finder', '${pipeA}', 'email', 'shop@example.com', 'server'),
        ('${USER_B}', 'business-finder', '${pipeB}', 'email', 'shop@example.com', 'server');
      insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action) values
        ('${USER_A}', 'email', 'shop@example.com', 'first_outreach'),
        ('${USER_B}', 'email', 'shop@example.com', 'first_outreach');
    `);
    for (const owner of [USER_A, USER_B]) {
      const blocked = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${owner}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${owner === USER_A ? pipeA : pipeB}","recipient":"shop@example.com"}'::jsonb, false)::text`));
      assert.equal(blocked.reason, "BUSINESS_SUPPRESSED", owner);
    }
    assert.equal(gmailCalls, 0);
  });

  it("upgrades an active or expired cooldown in place for stop, no, and bounce", () => {
    const cases = [
      ["stop", "explicit_stop", "now() + interval '1 day'", "1", "4"],
      ["stop", "explicit_stop", "now() - interval '1 day'", "21212121-2121-4121-8121-212121212121", "22222222-2222-4222-8222-222222222221"],
      ["no", "negative_reply_no", "now() + interval '1 day'", "23232323-2323-4323-8323-232323232323", "24242424-2424-4424-8424-242424242424"],
      ["no", "negative_reply_no", "now() - interval '1 day'", "2", "5"],
      ["bounce", "bounce_invalid_contact", "now() + interval '3 days'", "3", "6"],
      ["bounce", "bounce_invalid_contact", "now() - interval '1 day'", "25252525-2525-4525-8525-252525252525", "26262626-2626-4626-8626-262626262626"],
    ] as const;
    for (const [kind, reason, when, targetNibble, pipeNibble] of cases) {
      const target = targetNibble.includes("-") ? targetNibble : id(targetNibble);
      const pipeline = pipeNibble.includes("-") ? pipeNibble : id(pipeNibble);
      seedCompany(target, USER_A, pipeline, true);
      asRole("release_definer", `insert into public.business_suppressions (target_id, type, reason, suppressed_at, suppressed_until) values ('${target}', 'cooldown', 'temporary', timestamptz '2024-05-01', ${when})`);
      const saved = asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', '${kind}', 'email', '{}'::jsonb)->>'saved'`);
      assert.equal(saved, "true", kind);
      assert.equal(psql(`select count(*) from public.business_suppressions where target_id = '${target}'`), "1", kind);
      assert.equal(psql(`select type || ',' || reason from public.business_suppressions where target_id = '${target}'`), `hard,${reason}`, kind);
      assert.equal(psql(`select suppressed_until is null from public.business_suppressions where target_id = '${target}'`), "t", kind);
      assert.equal(psql(`select count(*) from public.business_claims where target_id = '${target}'`), "0", kind);
      assert.equal(psql(`select status from public.business_pipeline where user_id = '${USER_B}' and target_id = '${target}'`), "", kind);
    }
  });

  it("rejects a cooldown that expires while waiting and still blocks one that remains active", async () => {
    const expired = id("7");
    const active = id("8");
    seedCompany(expired, USER_A, id("9"), false, "email the buyer");
    seedCompany(active, USER_A, "99999999-9999-4999-8999-999999999991", false, "email the buyer");
    asRole("release_definer", `insert into public.business_suppressions (target_id, type, reason, suppressed_at, suppressed_until) values ('${expired}', 'cooldown', 'waiting', now(), now() + interval '1 day'), ('${active}', 'cooldown', 'still', now(), now() + interval '1 day')`);
    const holder = openSession();
    const waiter = openSession();
    try {
      await holder.query("begin");
      await holder.query("set role release_definer");
      await holder.query(`select public.business_lock_target('${expired}')`);
      let finished = false;
      const pending = waiter.query(`begin; set role service_role; select public.business_claim_finish('${USER_A}', '${expired}', 'email the buyer')->>'ok'; commit`).then((value) => {
        finished = true;
        return value;
      });
      let waiting = false;
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (psql("select count(*) from pg_locks where granted = false") !== "0") {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(waiting, true);
      assert.equal(finished, false);
      await holder.query(`update public.business_suppressions set suppressed_until = clock_timestamp() - interval '1 second' where target_id = '${expired}'`);
      await holder.query("commit");
      assert.equal((await pending).includes("t"), true);
      assert.equal(psql(`select contact_strategy from public.business_pipeline where user_id = '${USER_A}' and target_id = '${expired}' and id <> '${id("9")}' or (user_id = '${USER_A}' and target_id = '${expired}' and status = 'CLAIMED') order by updated_at desc limit 1`), "email the buyer");
    } finally {
      holder.close();
      waiter.close();
    }
    const still = JSON.parse(asRole("service_role", `select public.business_claim_finish('${USER_A}', '${active}', 'email the buyer')::text`));
    assert.equal(still.error, "TARGET_SUPPRESSED");
    assert.equal(psql(`select count(*) from public.business_claims where target_id = '${active}'`), "0");
    assert.notEqual(psqlStatus(`select public.business_claim_finish('${USER_A}', '${expired}', '   ')`), 0);

    const handoffTarget = "12121212-1212-4212-8212-121212121212";
    const handoffPipeline = "13131313-1313-4313-8313-131313131313";
    seedCompany(handoffTarget, USER_A, handoffPipeline, false, "email the buyer");
    asRole("release_definer", `
      insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
      values ('${USER_A}', 'business-finder', '${handoffPipeline}', 'email', 'handoff@example.com', 'server');
      insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action)
      values ('${USER_A}', 'email', 'handoff@example.com', 'first_outreach');
      insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state)
      values ('${USER_A}', 'email', 'first_outreach', 'handoff@example.com', 'handoff@example.com', 'business-finder', '${handoffPipeline}', 'reserved');
    `);
    const lockHolder = openSession();
    const handoffWaiter = openSession();
    try {
      await lockHolder.query("begin");
      await lockHolder.query("set role release_definer");
      await lockHolder.query(`select public.business_lock_target('${handoffTarget}')`);
      let finished = false;
      const pending = handoffWaiter.query(`begin; set role service_role; select public.contact_release_handoff('{"actor_id":"${USER_A}","action":"first_outreach","source_record_id":"${handoffPipeline}","right_key":"handoff@example.com","recipient":"handoff@example.com","inbox_id":"${INBOX}"}'::jsonb)->>'proceed'; commit`).then((value) => {
        finished = true;
        return value;
      });
      let waiting = false;
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (psql("select count(*) from pg_locks where granted = false") !== "0") {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(waiting, true);
      assert.equal(finished, false);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await lockHolder.query("commit");
      assert.equal((await pending).includes("t"), true);
    } finally {
      lockHolder.close();
      handoffWaiter.close();
    }
    assert.equal(psql(`select delivery_target_id::text from public.contact_send_reservations where right_key = 'handoff@example.com'`), handoffTarget);
    assert.equal(psql(`select (attempt_deadline > clock_timestamp() + interval '118 seconds')::text from public.contact_send_reservations where right_key = 'handoff@example.com'`), "true");
    assert.equal(psql(`select user_id::text || '|' || id::text || '|' || target_id::text from public.business_pipeline where id = '${handoffPipeline}'`), `${USER_A}|${handoffPipeline}|${handoffTarget}`);
  });

  it("leaves the previous stop intact when a later write fails", () => {
    const target = id("1");
    const reason = psql(`select reason from public.business_suppressions where target_id = '${target}'`);
    psql(`
      create or replace function public.test_fail_pipeline()
      returns trigger language plpgsql as $fn$
      begin
        if current_setting('autoaffi.fail_pipeline', true) = 'on' then
          raise exception 'TEST_PIPELINE_FAILED';
        end if;
        return new;
      end
      $fn$;
      create trigger test_fail_pipeline before update on public.business_pipeline
      for each row execute function public.test_fail_pipeline();
    `);
    const failed = run(`begin; select set_config('autoaffi.fail_pipeline', 'on', true); set local role service_role; select public.business_event_write('${USER_A}', '${target}', 'no', 'email', '{}'::jsonb); commit;`);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /TEST_PIPELINE_FAILED/);
    assert.equal(psql(`select reason from public.business_suppressions where target_id = '${target}'`), reason);
    psql("drop trigger test_fail_pipeline on public.business_pipeline; drop function public.test_fail_pipeline();");
  });

  it("keeps one receipt row for both session orders and does not call Gmail", async () => {
    const target = id("d");
    const pipeline = id("e");
    const attempt = "99999999-9999-4999-8999-999999999999";
    const conflictAttempt = "99999999-9999-4999-8999-999999999998";
    asRole("release_definer", `
      insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id)
      values
        ('${USER_A}', 'email', 'first_outreach', 'shop@example.com', 'shop@example.com', 'business-finder', '${pipeline}', 'delivering', '${attempt}', '${target}', '${INBOX}'),
        ('${USER_A}', 'email', 'first_outreach', 'other@example.com', 'other@example.com', 'business-finder', '${pipeline}', 'delivering', '${conflictAttempt}', '${target}', '${INBOX}')
    `);
    const meta = (message: string, attemptId: string, recipient: string) => `'{"attemptId":"${attemptId}","inboxId":"${INBOX}","providerMessageId":"${message}","providerThreadId":"thread-${message}","pipelineId":"${pipeline}","recipient":"${recipient}"}'::jsonb`;
    const same = asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-same", attempt, "shop@example.com")})->>'duplicate'`);
    assert.equal(same, "false");
    const again = asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-same", attempt, "shop@example.com")})->>'duplicate'`);
    assert.equal(again, "true");
    assert.equal(psql(`select count(*) from public.business_events where meta->>'providerMessageId' = 'gmail-same'`), "1");
    const firstSession = openSession();
    const secondSession = openSession();
    try {
      const settle = (query: Promise<string>) => query.then((value) => ({ ok: true, value }), (error: Error) => ({ ok: false, value: error.message }));
      const [left, right] = await Promise.all([
        settle(firstSession.query(`begin; select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-kept", conflictAttempt, "other@example.com")})->>'id'; commit`)),
        settle(secondSession.query(`begin; select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-conflict", conflictAttempt, "other@example.com")})->>'id'; commit`)),
      ]);
      const outcomes = [left, right];
      assert.equal(outcomes.filter((item) => item.ok).length, 1);
      assert.match(outcomes.find((item) => !item.ok)?.value || "", /RECEIPT_CONFLICT/);
    } finally {
      firstSession.close();
      secondSession.close();
    }
    assert.equal(psql(`select count(*) from public.business_events where meta->>'attemptId' = '${conflictAttempt}'`), "1");
    const reverseAttempt = "99999999-9999-4999-8999-999999999997";
    asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', 'third@example.com', 'third@example.com', 'business-finder', '${pipeline}', 'delivering', '${reverseAttempt}', '${target}', '${INBOX}')`);
    asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-second", reverseAttempt, "third@example.com")})->>'duplicate'`);
    assert.notEqual(psqlStatus(`select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-reverse", reverseAttempt, "third@example.com")})`), 0);
    assert.equal(psql(`select count(*) from public.business_events where meta->>'attemptId' = '${reverseAttempt}'`), "1");
    assert.equal(gmailCalls, 0);
    assert.notEqual(psqlStatus(`select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', '{"attemptId":"missing"}'::jsonb)`), 0);
  });

  it("blocks client and service writes that forge a receipt, lift a stop, or grant a send right", () => {
    const target = id("a");
    assert.match(roleError("service_role", `delete from public.business_suppressions where target_id = '${target}'`), /SERVER_WRITE_REQUIRED/);
    assert.equal(psql(`select count(*) from public.business_suppressions where target_id = '${target}'`), "1");
    assert.match(roleError("anon", `insert into public.business_events (user_id, target_id, event_type, channel, meta) values ('${USER_A}', '${target}', 'sent', 'email', '{"attemptId":"forged","inboxId":"x","providerMessageId":"y","pipelineId":"z","recipient":"a@example.com"}'::jsonb)`), /permission denied/);
    assert.match(roleError("anon", `delete from public.business_suppressions where target_id = '${target}'`), /permission denied/);
    assert.match(roleError("authenticated", `insert into public.business_events (user_id, target_id, event_type, channel, meta) values ('${USER_A}', '${target}', 'sent', 'email', '{"attemptId":"forged","inboxId":"x","providerMessageId":"y","pipelineId":"z","recipient":"a@example.com"}'::jsonb)`), /SERVER_WRITE_REQUIRED|permission denied/);
    const noted = psql(`begin; select set_config('request.jwt.claim.sub', '${USER_A}', true); set local role authenticated; insert into public.business_events (user_id, target_id, event_type, channel, meta) values ('${USER_A}', '${target}', 'dm', 'dm', '{}'::jsonb) returning event_type; commit;`);
    assert.equal(noted.split("\n").pop(), "dm");
    assert.match(roleError("service_role", `update public.business_events set meta = meta || '{"providerMessageId":"forged"}'::jsonb where event_type = 'dm' and user_id = '${USER_A}'`), /SERVER_WRITE_REQUIRED/);
    asRole("release_definer", `update public.contact_manager_items set do_not_contact = true, status = 'stop_contact', do_not_contact_reason = 'Stop' where user_id = '${USER_B}'`);
    assert.match(roleError("service_role", `update public.contact_manager_items set do_not_contact = false, status = 'new', do_not_contact_reason = null where user_id = '${USER_B}'`), /STOP_HAS_PRIORITY/);
    asRole("service_role", `update public.contact_manager_items set notes = 'ordinary note' where user_id = '${USER_B}'`);
    assert.equal(psql(`select notes || ',' || do_not_contact_reason from public.contact_manager_items where user_id = '${USER_B}'`), "ordinary note,Stop");
    assert.match(roleError("service_role", `insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action) values ('${USER_A}', 'email', 'shop@example.com', 'first_outreach')`), /permission denied/);
    assert.match(roleError("authenticated", `insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action) values ('${USER_A}', 'email', 'shop@example.com', 'first_outreach')`), /permission denied/);
    const beforeStops = psql("select count(*) from public.contact_recipient_stops");
    asRole("service_role", `select public.contact_release_record_stop('{"actor_id":"${USER_B}","recipient":"shop@example.com","source_type":"business-finder","source_record_id":"${id("c")}"}'::jsonb)`);
    asRole("service_role", `delete from public.contact_manager_items where user_id = '${USER_B}'`);
    asRole("service_role", `insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, do_not_contact, status) values ('${id("0")}', '${USER_B}', 'business-finder', '${id("c")}', 'shop@example.com', false, 'new')`);
    const blocked = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_B}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${id("c")}","recipient":"shop@example.com"}'::jsonb, false)::text`));
    assert.equal(blocked.reason, "STOP_HAS_PRIORITY");
    assert.equal(Number(psql("select count(*) from public.contact_recipient_stops")) > Number(beforeStops), true);
  });

  it("keeps the same QR request closed across rollback and reintroduction", () => {
    const leadId = psql(`select id::text from public.qr_leads where asset_id = '${ASSET}'`);
    const recorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"ada@example.com","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"qr-token","source_record_id":"${leadId}"}'::jsonb)::text`));
    assert.equal(recorded.recorded, true);
    const requestId = recorded.request_id;
    const claimed = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"ada@example.com"}'::jsonb, true)::text`));
    assert.equal(claimed.right_key, requestId);
    const handed = JSON.parse(asRole("service_role", `select public.contact_release_handoff('{"actor_id":"${USER_A}","action":"explicit_request_one_reply","right_key":"${requestId}","source_record_id":"${leadId}","recipient":"ada@example.com"}'::jsonb)::text`));
    assert.equal(handed.proceed, true);
    const finished = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"explicit_request_one_reply","right_key":"${requestId}","attempt_id":"${handed.attempt_id}","state":"sent","provider_message_id":"gmail-qr"}'::jsonb)::text`));
    assert.equal(finished.state, "sent");
    assert.equal(gmailCalls, 0);
    const callsAfterSend = gmailCalls;
    assert.match(roleError("service_role", `delete from public.contact_verified_requests where id = '${requestId}'`), /permission denied|SERVER_WRITE_REQUIRED/);
    const again = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"ada@example.com"}'::jsonb, true)::text`));
    assert.equal(again.reason, "ONE_REPLY_ALREADY_USED");
    assert.equal(psql(`select count(*) from public.contact_verified_requests where id = '${requestId}'`), "1");
    assert.equal(psql(`select count(*) from public.contact_send_reservations where right_key = '${requestId}'`), "1");
    assert.equal(gmailCalls, callsAfterSend);
    for (const [stateName, expected] of [
      ["delivering", "DELIVERY_UNRESOLVED"],
      ["unclear", "DELIVERY_UNRESOLVED"],
      ["stopped", "STOP_HAS_PRIORITY"],
    ] as const) {
      const key = `state-${stateName}`;
      asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state) values ('${USER_A}', 'email', 'explicit_request_one_reply', '${key}', 'ada@example.com', 'qr-leads', '${leadId}', '${stateName}')`);
      const result = JSON.parse(asRole("service_role", `select public.contact_release_handoff('{"actor_id":"${USER_A}","action":"explicit_request_one_reply","right_key":"${key}","source_record_id":"${leadId}","recipient":"ada@example.com"}'::jsonb)::text`));
      assert.equal(result.proceed, false, stateName);
      assert.equal(result.reason, expected, stateName);
      assert.equal(psql(`select state from public.contact_send_reservations where right_key = '${key}'`), stateName, stateName);
    }
    asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state) values ('${USER_A}', 'email', 'explicit_request_one_reply', 'state-reserved', 'ada@example.com', 'qr-leads', '${leadId}', 'reserved')`);
    const reserved = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"ada@example.com"}'::jsonb, true)::text`));
    assert.equal(reserved.reason, "ONE_REPLY_ALREADY_USED");
    assert.equal(psql("select state from public.contact_send_reservations where right_key = 'state-reserved'"), "reserved");
    assert.equal(gmailCalls, callsAfterSend);
  });

  it("separates a null QR asset from an unknown asset and leaves profile without a reply right", () => {
    const missing = run(`set role service_role; insert into public.qr_leads (asset_id, user_id, email) values (null, '${USER_A}', 'ada@example.com');`);
    assert.match(missing.stderr, /23502|null value/);
    const unknown = run(`set role service_role; insert into public.qr_leads (asset_id, user_id, email) values ('${UNKNOWN_ASSET}', '${USER_A}', 'ada@example.com');`);
    assert.match(unknown.stderr, /23503|foreign key/);
    const before = psql("select count(*) from public.contact_verified_requests");
    const profile = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"ada@example.com","reply_intent":"one_reply_from_link_owner","owner_kind":"profile_connect","source_token":"profile-token","source_record_id":"1"}'::jsonb)::text`));
    assert.equal(profile.reason, "NOT_A_QR_REQUEST");
    assert.equal(psql("select count(*) from public.contact_verified_requests"), before);
    const closed = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${id("9")}","recipient":"fresh@example.com"}'::jsonb, false)::text`));
    assert.notEqual(closed.reason, "ALLOWED");
    assert.equal(gmailCalls, 0);
  });

  it("keeps a saved stop after delete and reimport when the card email is missing, blank, or different", () => {
    const cases = [
      { email: "null", recipient: "missing-stop@example.com", source: "31313131-3131-4131-8131-313131313131", item: "32323232-3232-4232-8232-323232323232", token: "missing-token" },
      { email: "'   '", recipient: "blank-stop@example.com", source: "33333333-3333-4333-8333-333333333332", item: "34343434-3434-4434-8434-343434343434", token: "blank-token" },
      { email: "'other-card@example.com'", recipient: "bound-stop@example.com", source: "35353535-3535-4535-8535-353535353535", item: "36363636-3636-4636-8636-363636363636", token: "bound-token" },
    ] as const;
    for (const item of cases) {
      psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', '${item.recipient}', '${item.token}', 'hoodie')`);
      const leadId = psql(`select id::text from public.qr_leads where source_token = '${item.token}'`);
      psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact, do_not_contact_reason) values ('${item.item}', '${USER_A}', 'business-finder', '${item.source}', ${item.email}, 'stop_contact', false, null)`);
      const recorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"${item.recipient}","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"${item.token}","source_record_id":"${leadId}"}'::jsonb)::text`));
      assert.equal(recorded.recorded, true, item.recipient);
      asRole("release_definer", `
        insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by)
        values ('${USER_A}', 'business-finder', '${item.source}', 'email', '${item.recipient}', 'server');
        insert into public.contact_permitted_actions (user_id, channel, recipient_identity, action)
        values ('${USER_A}', 'email', '${item.recipient}', 'first_outreach');
      `);
      const qrBefore = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${item.recipient}"}'::jsonb, false)::text`));
      const companyBefore = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${item.source}","recipient":"${item.recipient}"}'::jsonb, false)::text`));
      assert.equal(qrBefore.reason, "STOP_HAS_PRIORITY", item.recipient);
      assert.equal(companyBefore.reason, "STOP_HAS_PRIORITY", item.recipient);
      asRole("service_role", `delete from public.contact_manager_items where id = '${item.item}'`);
      asRole("service_role", `insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact) values ('${item.item}', '${USER_A}', 'business-finder', '${item.source}', '${item.recipient}', 'new', false)`);
      const qrAfter = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${item.recipient}"}'::jsonb, true)::text`));
      assert.equal(qrAfter.reason, "STOP_HAS_PRIORITY", item.recipient);
      assert.equal(qrAfter.send, undefined, item.recipient);
      const companyAfter = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${item.source}","recipient":"${item.recipient}"}'::jsonb, true)::text`));
      assert.equal(companyAfter.reason, "STOP_HAS_PRIORITY", item.recipient);
      assert.equal(psql(`select count(*) from public.contact_send_reservations where user_id = '${USER_A}' and recipient_identity = '${item.recipient}' and state = 'delivering'`), "0", item.recipient);
      const other = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_B}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${item.recipient}"}'::jsonb, false)::text`));
      assert.notEqual(other.reason, "STOP_HAS_PRIORITY", item.recipient);
    }
    assert.equal(gmailCalls, 0);
  });

  it("keeps the stop when the server binding arrives after the stopped card is deleted", () => {
    const source = "37373737-3737-4737-8737-373737373737";
    const item = "38383838-3838-4838-8838-383838383838";
    const recipient = "late-binding@example.com";
    psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', '${recipient}', 'late-token', 'hoodie')`);
    const leadId = psql("select id::text from public.qr_leads where source_token = 'late-token'");
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact) values ('${item}', '${USER_A}', 'business-finder', '${source}', null, 'stop_contact', false)`);
    const recorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"${recipient}","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"late-token","source_record_id":"${leadId}"}'::jsonb)::text`));
    assert.equal(recorded.recorded, true);
    asRole("service_role", `delete from public.contact_manager_items where id = '${item}'`);
    asRole("release_definer", `insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by) values ('${USER_A}', 'business-finder', '${source}', 'email', '${recipient}', 'server')`);
    asRole("service_role", `insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact) values ('${item}', '${USER_A}', 'business-finder', '${source}', '${recipient}', 'new', false)`);
    const qr = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, true)::text`));
    assert.equal(qr.reason, "STOP_HAS_PRIORITY");
    const company = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${source}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.equal(company.reason, "STOP_HAS_PRIORITY");
    asRole("service_role", `update public.contact_manager_items set email = 'changed-contact@example.com' where id = '${item}'`);
    const changed = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${source}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.equal(changed.reason, "STOP_HAS_PRIORITY");
    assert.equal(gmailCalls, 0);
  });

  it("allows a note change when the stop itself stays in place", () => {
    const item = "39393939-3939-4939-8939-393939393939";
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, notes, status, do_not_contact) values ('${item}', '${USER_A}', 'business-finder', 'note-stop', null, 'before', 'stop_contact', false)`);
    asRole("service_role", `update public.contact_manager_items set notes = 'after' where id = '${item}'`);
    assert.equal(psql(`select notes || ',' || status || ',' || do_not_contact::text from public.contact_manager_items where id = '${item}'`), "after,stop_contact,false");
    assert.match(roleError("service_role", `update public.contact_manager_items set status = 'new' where id = '${item}'`), /STOP_HAS_PRIORITY/);
  });

  it("keeps a server receipt when the owner changes channel, type, target, recipient, or thread", () => {
    const target = "41414141-4141-4141-8141-414141414141";
    const otherTarget = "42424242-4242-4242-8242-424242424242";
    const pipeline = "43434343-4343-4343-8343-434343434343";
    const attempt = "44444444-4444-4444-8444-444444444441";
    seedCompany(target, USER_A, pipeline, false);
    psql(`insert into public.business_targets (id, name) values ('${otherTarget}', 'Other receipt')`);
    asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', 'receipt-keep@example.com', 'receipt-keep@example.com', 'business-finder', '${pipeline}', 'delivering', '${attempt}', '${target}', '${INBOX}')`);
    const saved = asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', '{"attemptId":"${attempt}","inboxId":"${INBOX}","providerMessageId":"gmail-keep","providerThreadId":"thread-keep","pipelineId":"${pipeline}","recipient":"receipt-keep@example.com"}'::jsonb)->>'saved'`);
    assert.equal(saved, "true");
    const eventId = psql(`select id::text from public.business_events where meta->>'providerMessageId' = 'gmail-keep'`);
    const asOwner = (statement: string) => run(`begin; select set_config('request.jwt.claim.sub', '${USER_A}', true); set local role authenticated; ${statement}; commit;`);
    assert.match(`${asOwner(`delete from public.business_events where id = '${eventId}'`).stderr}`, /SERVER_WRITE_REQUIRED/);
    for (const statement of [
      `update public.business_events set channel = 'dm' where id = '${eventId}'`,
      `update public.business_events set event_type = 'note' where id = '${eventId}'`,
      `update public.business_events set target_id = '${otherTarget}' where id = '${eventId}'`,
      `update public.business_events set meta = jsonb_set(meta, '{recipient}', '"moved@example.com"') where id = '${eventId}'`,
      `update public.business_events set meta = jsonb_set(meta, '{providerThreadId}', '"thread-moved"') where id = '${eventId}'`,
    ]) {
      const changed = asOwner(statement);
      assert.notEqual(changed.status, 0, statement);
      assert.match(changed.stderr, /SERVER_WRITE_REQUIRED/, statement);
    }
    const removed = asOwner(`delete from public.business_events where id = '${eventId}'`);
    assert.notEqual(removed.status, 0);
    assert.equal(psql(`select count(*) from public.business_events where id = '${eventId}'`), "1");
    assert.equal(psql(`select channel || ',' || event_type || ',' || (meta->>'recipient') || ',' || (meta->>'providerThreadId') from public.business_events where id = '${eventId}'`), "email,sent,receipt-keep@example.com,thread-keep");
    const noted = psql(`begin; select set_config('request.jwt.claim.sub', '${USER_A}', true); set local role authenticated; insert into public.business_events (user_id, target_id, event_type, channel, meta) values ('${USER_A}', '${target}', 'note', 'dm', '{}'::jsonb) returning event_type; commit;`);
    assert.equal(noted.split("\n").pop(), "note");
    const manual = psql(`begin; select set_config('request.jwt.claim.sub', '${USER_A}', true); set local role authenticated; insert into public.business_events (user_id, target_id, event_type, channel, meta) values ('${USER_A}', '${target}', 'dm', 'dm', '{}'::jsonb) returning event_type; commit;`);
    assert.equal(manual.split("\n").pop(), "dm");
    const reserved = asOwner(`insert into public.business_events (user_id, target_id, event_type, channel, meta) values ('${USER_A}', '${target}', 'dm', 'dm', '{"attemptId":"forged","inboxId":"x","providerMessageId":"y"}'::jsonb)`);
    assert.notEqual(reserved.status, 0);
    assert.match(reserved.stderr, /SERVER_WRITE_REQUIRED/);
    assert.equal(gmailCalls, 0);
  });

  it("keeps one Gmail id for history, finish, and reconcile in both orders", async () => {
    const target = "45454545-4545-4545-8545-454545454545";
    const pipeline = "46464646-4646-4646-8646-464646464646";
    seedCompany(target, USER_A, pipeline, false);
    const meta = (message: string, attemptId: string, recipient: string) => `'{"attemptId":"${attemptId}","inboxId":"${INBOX}","providerMessageId":"${message}","providerThreadId":"thread-${message}","pipelineId":"${pipeline}","recipient":"${recipient}"}'::jsonb`;
    const reserve = (attempt: string, recipient: string) => asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', '${recipient}', '${recipient}', 'business-finder', '${pipeline}', 'delivering', '${attempt}', '${target}', '${INBOX}')`);
    const historyFirst = "47474747-4747-4747-8747-474747474741";
    reserve(historyFirst, "history-first@example.com");
    assert.equal(asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-a", historyFirst, "history-first@example.com")})->>'saved'`), "true");
    const reconciled = JSON.parse(asRole("service_role", `select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"history-first@example.com","attempt_id":"${historyFirst}","provider_message_id":"gmail-b","provider_thread_id":"thread-gmail-b"}'::jsonb)::text`));
    assert.equal(reconciled.finished, false);
    assert.equal(psql(`select meta->>'providerMessageId' from public.business_events where meta->>'attemptId' = '${historyFirst}'`), "gmail-a");
    assert.notEqual(psql(`select coalesce(provider_message_id, '') || ',' || state from public.contact_send_reservations where attempt_id = '${historyFirst}'`), "gmail-b,sent");
    const finishedConflict = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"history-first@example.com","attempt_id":"${historyFirst}","state":"sent","provider_message_id":"gmail-b","provider_thread_id":"thread-gmail-b"}'::jsonb)::text`));
    assert.equal(finishedConflict.finished, false);
    const sameFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"history-first@example.com","attempt_id":"${historyFirst}","state":"sent","provider_message_id":"gmail-a","provider_thread_id":"thread-gmail-a"}'::jsonb)::text`));
    assert.equal(sameFinish.finished, true);
    assert.equal(psql(`select provider_message_id || ',' || state from public.contact_send_reservations where attempt_id = '${historyFirst}'`), "gmail-a,sent");
    const repeat = JSON.parse(asRole("service_role", `select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"history-first@example.com","attempt_id":"${historyFirst}","provider_message_id":"gmail-a","provider_thread_id":"thread-gmail-a"}'::jsonb)::text`));
    assert.equal(repeat.finished, true);

    const reconcileFirst = "47474747-4747-4747-8747-474747474742";
    reserve(reconcileFirst, "reconcile-first@example.com");
    const firstReconcile = JSON.parse(asRole("service_role", `select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"reconcile-first@example.com","attempt_id":"${reconcileFirst}","provider_message_id":"gmail-c","provider_thread_id":"thread-gmail-c"}'::jsonb)::text`));
    assert.equal(firstReconcile.finished, true);
    assert.notEqual(psqlStatus(`select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-d", reconcileFirst, "reconcile-first@example.com")})`), 0);
    assert.equal(asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-c", reconcileFirst, "reconcile-first@example.com")})->>'saved'`), "true");
    assert.equal(psql(`select count(*) from public.business_events where meta->>'attemptId' = '${reconcileFirst}'`), "1");
    assert.equal(psql(`select provider_message_id from public.contact_send_reservations where attempt_id = '${reconcileFirst}'`), "gmail-c");

    const concurrentHistory = "47474747-4747-4747-8747-474747474743";
    const concurrentReconcile = "47474747-4747-4747-8747-474747474744";
    reserve(concurrentHistory, "concurrent-history@example.com");
    reserve(concurrentReconcile, "concurrent-reconcile@example.com");
    const settle = (query: Promise<string>) => query.then((value) => ({ ok: true, value }), (error: Error) => ({ ok: false, value: error.message }));
    const historySession = openSession();
    const reconcileSession = openSession();
    try {
      const [historyOutcome, reconcileOutcome] = await Promise.all([
        settle(historySession.query(`begin; set role service_role; select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-e", concurrentHistory, "concurrent-history@example.com")})->>'id'; commit`)),
        settle(reconcileSession.query(`begin; set role service_role; select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"concurrent-history@example.com","attempt_id":"${concurrentHistory}","provider_message_id":"gmail-f","provider_thread_id":"thread-gmail-f"}'::jsonb)::text; commit`)),
      ]);
      assert.equal([historyOutcome, reconcileOutcome].filter((item) => item.ok).length >= 1, true);
      assert.equal(psql(`select count(distinct meta->>'providerMessageId') from public.business_events where meta->>'attemptId' = '${concurrentHistory}'`) === "0" || psql(`select meta->>'providerMessageId' from public.business_events where meta->>'attemptId' = '${concurrentHistory}'`) === psql(`select coalesce(provider_message_id, meta_id) from public.contact_send_reservations, lateral (select meta->>'providerMessageId' as meta_id from public.business_events where meta->>'attemptId' = '${concurrentHistory}' limit 1) as history where attempt_id = '${concurrentHistory}'`), true);
      const historyId = psql(`select coalesce(meta->>'providerMessageId', '') from public.business_events where meta->>'attemptId' = '${concurrentHistory}'`);
      const reservedId = psql(`select coalesce(provider_message_id, '') from public.contact_send_reservations where attempt_id = '${concurrentHistory}'`);
      if (historyId && reservedId) assert.equal(historyId, reservedId);
      assert.notEqual(`${historyId}|${reservedId}`, "gmail-e|gmail-f");
    } finally {
      historySession.close();
      reconcileSession.close();
    }
    const reverseHistory = openSession();
    const reverseReconcile = openSession();
    try {
      const [reconcileOutcome, historyOutcome] = await Promise.all([
        settle(reverseReconcile.query(`begin; set role service_role; select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"concurrent-reconcile@example.com","attempt_id":"${concurrentReconcile}","provider_message_id":"gmail-g","provider_thread_id":"thread-gmail-g"}'::jsonb)::text; commit`)),
        settle(reverseHistory.query(`begin; set role service_role; select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-h", concurrentReconcile, "concurrent-reconcile@example.com")})->>'id'; commit`)),
      ]);
      assert.equal([historyOutcome, reconcileOutcome].filter((item) => item.ok).length >= 1, true);
      const historyId = psql(`select coalesce(meta->>'providerMessageId', '') from public.business_events where meta->>'attemptId' = '${concurrentReconcile}'`);
      const reservedId = psql(`select coalesce(provider_message_id, '') from public.contact_send_reservations where attempt_id = '${concurrentReconcile}'`);
      if (historyId && reservedId) assert.equal(historyId, reservedId);
      assert.notEqual(`${historyId}|${reservedId}`, "gmail-h|gmail-g");
    } finally {
      reverseHistory.close();
      reverseReconcile.close();
    }
    assert.equal(gmailCalls, 0);
  });

  it("stores a validated claim strategy and reports a later score failure without hiding the claim", async () => {
    const target = "48484848-4848-4848-8848-484848484848";
    psql(`insert into public.business_targets (id, name, source, source_id) values ('${target}', 'North Shop', 'places', 'src-claim')`);
    assert.equal(psql(`select count(*) from public.business_pipeline where target_id = '${target}'`), "0");
    state.targets.push({ id: target, source: "places", source_id: "src-claim", name: "North Shop" });
    const routeState = (globalThis as typeof globalThis & { __productionRoute: { failScore: boolean; targets: Array<Record<string, unknown>>; readPipeline?: (filters: Array<[string, unknown]>) => Promise<{ data: Record<string, unknown> | null; error: null }> } }).__productionRoute;
    routeState.targets = state.targets;
    routeState.failScore = true;
    routeState.readPipeline = (filters) => {
      const targetId = String(filters.find(([column]) => column === "target_id")?.[1] || target);
      const score = psql(`select score::text from public.business_pipeline where user_id = '${USER_A}' and target_id = '${targetId}' and status = 'CLAIMED' order by updated_at desc limit 1`);
      const why = psql(`select why::text from public.business_pipeline where user_id = '${USER_A}' and target_id = '${targetId}' and status = 'CLAIMED' order by updated_at desc limit 1`);
      const strategy = psql(`select contact_strategy from public.business_pipeline where user_id = '${USER_A}' and target_id = '${targetId}' and status = 'CLAIMED' order by updated_at desc limit 1`);
      const whySqlNull = psql(`select why is null from public.business_pipeline where user_id = '${USER_A}' and target_id = '${targetId}' and status = 'CLAIMED' order by updated_at desc limit 1`);
      const whyJsonNull = psql(`select why = 'null'::jsonb from public.business_pipeline where user_id = '${USER_A}' and target_id = '${targetId}' and status = 'CLAIMED' order by updated_at desc limit 1`);
      return Promise.resolve({
        data: {
          status: "CLAIMED",
          score: score === "" ? null : Number(score),
          why: why === "" ? null : JSON.parse(why),
          contact_strategy: strategy,
          why_is_sql_null: whySqlNull === "t",
          why_is_json_null: whyJsonNull === "t",
        },
        error: null,
      });
    };
    const { callLocalBusiness } = await import("./contactReleaseLocalCall");
    (globalThis as typeof globalThis & { __contactReleaseRpc?: (name: string, args: Record<string, unknown>) => Promise<unknown> }).__contactReleaseRpc = (name, args) => callLocalBusiness(name, args);
    const { POST } = await import("../../app/api/business/pipeline/claim/route");
    const response = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-claim", name: "North Shop" }, contactStrategy: "email the buyer", score: 4, why: ["because"] }),
    }));
    const body = await response.json();
    assert.equal(response.status, 500, JSON.stringify(body));
    assert.equal(body.scoreSaved, false);
    assert.equal(body.saved.claim, true);
    assert.equal(Object.hasOwn(body.saved, "score"), true);
    assert.equal(body.saved.score, null);
    assert.equal(body.saved.scoreKind, "sql-null");
    assert.equal(Object.hasOwn(body.saved, "why"), true);
    assert.equal(body.saved.why, null);
    assert.equal(body.saved.whyKind, "sql-null");
    assert.equal(typeof body.saved.contactStrategy, "string");
    assert.equal(body.saved.contactStrategy.length > 0, true);
    const fixtureColumns = psql(`select column_name || '|' || is_nullable || '|' || coalesce(column_default, '') from information_schema.columns where table_schema = 'public' and table_name = 'business_pipeline' and column_name in ('score', 'why') order by column_name`);
    assert.equal(fixtureColumns, "score|YES|\nwhy|YES|");
    assert.equal(psql(`select contact_strategy from public.business_pipeline where user_id = '${USER_A}' and target_id = '${target}' and status = 'CLAIMED' order by updated_at desc limit 1`), body.saved.contactStrategy);
    assert.equal(psql(`select score is null from public.business_pipeline where user_id = '${USER_A}' and target_id = '${target}' and status = 'CLAIMED' order by updated_at desc limit 1`), "t");
    psql(`update public.business_pipeline set why = 'null'::jsonb where user_id = '${USER_A}' and target_id = '${target}'`);
    const jsonNull = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-claim", name: "North Shop" }, contactStrategy: "email the buyer", score: 4, why: ["because"] }),
    }));
    const jsonNullBody = await jsonNull.json();
    assert.equal(jsonNull.status, 500, JSON.stringify(jsonNullBody));
    assert.equal(jsonNullBody.saved.why, null);
    assert.equal(jsonNullBody.saved.whyKind, "json-null");
    assert.equal(psql(`select why = 'null'::jsonb from public.business_pipeline where user_id = '${USER_A}' and target_id = '${target}'`), "t");
    const beforeRepeat = psql(`select count(*) from public.business_pipeline where user_id = '${USER_A}' and target_id = '${target}'`);
    asRole("release_definer", `insert into public.business_suppressions (target_id, type, reason, suppressed_at, suppressed_until) values ('${target}', 'hard', 'explicit_stop', timestamptz '2024-01-01', null)`);
    const repeated = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-claim", name: "North Shop" }, contactStrategy: "email the buyer", score: 4, why: ["because"] }),
    }));
    const repeatedBody = await repeated.json();
    assert.equal(repeated.status, 409, JSON.stringify(repeatedBody));
    assert.equal(repeatedBody.error, "Target is suppressed and cannot be claimed");
    assert.equal(psql(`select count(*) from public.business_pipeline where user_id = '${USER_A}' and target_id = '${target}'`), beforeRepeat);
    assert.equal(psql(`select reason from public.business_suppressions where target_id = '${target}'`), "explicit_stop");
    assert.equal(psql(`select score is null from public.business_pipeline where user_id = '${USER_A}' and target_id = '${target}' and status = 'CLAIMED'`), "t");

    const compared = "49494949-4949-4949-8949-494949494949";
    seedCompany(compared, USER_A, "14141414-1414-4414-8414-141414141414", false, "email the buyer");
    psql(`
      update public.business_pipeline set score = 0 where score is null;
      update public.business_pipeline set why = '[]'::jsonb where why is null;
      alter table public.business_pipeline alter column score set default 0;
      alter table public.business_pipeline alter column why set default '[]'::jsonb;
      alter table public.business_pipeline alter column score set not null;
      alter table public.business_pipeline alter column why set not null;
    `);
    const comparedColumns = psql(`select column_name || '|' || is_nullable || '|' || column_default from information_schema.columns where table_schema = 'public' and table_name = 'business_pipeline' and column_name in ('score', 'why') order by column_name`);
    assert.equal(comparedColumns, "score|NO|0\nwhy|NO|'[]'::jsonb");
    state.targets.push({ id: compared, source: "places", source_id: "src-default", name: "Default Shop" });
    routeState.targets = state.targets;
    const comparedResponse = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-default", name: "Default Shop" }, contactStrategy: "email the buyer", score: 9, why: ["later"] }),
    }));
    const comparedBody = await comparedResponse.json();
    assert.equal(comparedResponse.status, 500, JSON.stringify(comparedBody));
    assert.equal(comparedBody.scoreSaved, false);
    assert.equal(comparedBody.saved.score, 0);
    assert.equal(comparedBody.saved.scoreKind, "value");
    assert.deepEqual(comparedBody.saved.why, []);
    assert.equal(comparedBody.saved.whyKind, "value");
    assert.equal(psql(`select score::text from public.business_pipeline where user_id = '${USER_A}' and target_id = '${compared}' order by updated_at desc limit 1`), "0");
    assert.equal(psql(`select why::text from public.business_pipeline where user_id = '${USER_A}' and target_id = '${compared}' order by updated_at desc limit 1`), "[]");
    const rowsBefore = psql(`select count(*) from public.business_pipeline where target_id = '${compared}'`);
    const again = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-default", name: "Default Shop" }, contactStrategy: "email the buyer", score: 9, why: ["later"] }),
    }));
    const againBody = await again.json();
    assert.equal(again.status, 500, JSON.stringify(againBody));
    assert.equal(againBody.saved.claimMode, "existing");
    assert.equal(psql(`select count(*) from public.business_pipeline where target_id = '${compared}'`), rowsBefore);
    assert.equal(psql(`select count(*) from public.business_claims where target_id = '${compared}'`), "1");
    assert.equal(psql(`select reason from public.business_suppressions where target_id = '${target}'`), "explicit_stop");

    (globalThis as typeof globalThis & { __contactReleaseRpc?: (name: string, args: Record<string, unknown>) => Promise<unknown> }).__contactReleaseRpc = async (name, args) => {
      if (name === "business_claim_read") return { found: true, status: "CLAIMED" };
      return callLocalBusiness(name, args);
    };
    const partial = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-default", name: "Default Shop" }, contactStrategy: "email the buyer", score: 9, why: ["later"] }),
    }));
    const partialBody = await partial.json();
    assert.equal(partial.status, 500, JSON.stringify(partialBody));
    assert.equal(partialBody.saved.claim, true);
    assert.equal(partialBody.saved.status, "CLAIMED");
    assert.equal(Object.hasOwn(partialBody.saved, "score"), false);
    assert.equal(Object.hasOwn(partialBody.saved, "why"), false);
    assert.equal(Object.hasOwn(partialBody.saved, "contactStrategy"), false);
    assert.equal(partialBody.saved.scoreKind, "unread");
    assert.equal(partialBody.saved.whyKind, "unread");

    (globalThis as typeof globalThis & { __contactReleaseRpc?: (name: string, args: Record<string, unknown>) => Promise<unknown> }).__contactReleaseRpc = async (name, args) => {
      if (name === "business_claim_read") return { found: false };
      return callLocalBusiness(name, args);
    };
    const unread = await POST(new Request("https://autoaffi.test/api/business/pipeline/claim", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ target: { source: "places", sourceId: "src-default", name: "Default Shop" }, contactStrategy: "email the buyer", score: 9, why: ["later"] }),
    }));
    const unreadBody = await unread.json();
    assert.equal(unread.status, 500, JSON.stringify(unreadBody));
    assert.equal(unreadBody.saved.claim, true);
    assert.equal(Object.hasOwn(unreadBody.saved, "status"), false);
    assert.equal(Object.hasOwn(unreadBody.saved, "contactStrategy"), false);
    assert.equal(unreadBody.saved.statusKind, "unread");

  });

  it("does not report a removed claim when the suppression response omits that confirmation", async () => {
    const target = "51515151-5151-4151-8151-515151515151";
    state.targets.push({ id: target, source: "places", source_id: "src-suppress", name: "Suppress Shop" });
    const routeState = (globalThis as typeof globalThis & { __productionRoute: { targets: Array<Record<string, unknown>> } }).__productionRoute;
    routeState.targets = state.targets;
    const receiptId = "51515151-5151-4151-8151-515151515152";
    const receipt = { ok: true, ownerId: USER_A, targetId: target, receiptId };
    let triedApply = false;
    (globalThis as typeof globalThis & { __contactReleaseRpc?: (name: string, args: Record<string, unknown>) => Promise<unknown> }).__contactReleaseRpc = async (name) => {
      if (name === "business_stop_receive") return { ...receipt, state: "received", applyReady: true };
      triedApply = name === "business_stop_apply";
      return { ...receipt, state: "applied", preserved: false, status: "SUPPRESSED", type: "hard", suppressedUntil: null };
    };
    const { POST } = await import("../../app/api/business/suppress/route");
    const response = await POST(new Request("https://autoaffi.test/api/business/suppress", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ targetId: target, type: "hard", reason: "stop" }),
    }));
    const body = await response.json();
    assert.equal(triedApply, true);
    assert.equal(response.status, 503);
    assert.equal(body.ok, false);
    assert.notEqual(body.claimRemoved, true, JSON.stringify(body));
    assert.equal(body.claimRemoved ?? null, null);
  });

  it("keeps the stop when a stopped card changes source id, source type, or email", async () => {
    const source = "61616161-6161-4161-8161-616161616161";
    const item = "62626262-6262-4262-8262-626262626262";
    const qrItem = "63636363-6363-4363-8363-636363636363";
    const recipient = "identity-stop@example.com";
    psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', '${recipient}', 'identity-token', 'hoodie')`);
    const leadId = psql("select id::text from public.qr_leads where source_token = 'identity-token'");
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, notes, status, do_not_contact) values ('${item}', '${USER_A}', 'business-finder', '${source}', null, 'before', 'stop_contact', true)`);
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact) values ('${qrItem}', '${USER_A}', 'qr-leads', '${leadId}', '${recipient}', 'new', false)`);
    const recorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"${recipient}","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"identity-token","source_record_id":"${leadId}"}'::jsonb)::text`));
    assert.equal(recorded.recorded, true);
    asRole("release_definer", `insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by) values ('${USER_A}', 'business-finder', '${source}', 'email', '${recipient}', 'server')`);
    const before = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.equal(before.reason, "STOP_HAS_PRIORITY");
    const ownerUpdate = (statement: string) => run(`begin; select set_config('request.jwt.claim.sub', '${USER_A}', true); set local role authenticated; ${statement}; commit;`);
    const moved = ownerUpdate(`update public.contact_manager_items set source_record_id = 'moved-source' where id = '${item}'`);
    assert.equal(moved.status, 0, moved.stderr);
    assert.equal(psql(`select source_record_id from public.contact_manager_items where id = '${item}'`), "moved-source");
    assert.equal(psql(`select do_not_contact::text || ',' || status from public.contact_manager_items where id = '${item}'`), "true,stop_contact");
    const afterSource = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, true)::text`));
    assert.equal(afterSource.reason, "STOP_HAS_PRIORITY");
    assert.equal(afterSource.send, undefined);
    const claimed = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, true)::text`));
    assert.equal(claimed.reason, "STOP_HAS_PRIORITY");
    assert.equal(psql(`select count(*) from public.contact_send_reservations where user_id = '${USER_A}' and recipient_identity = '${recipient}' and state = 'delivering'`), "0");
    ownerUpdate(`update public.contact_manager_items set source_type = 'qr-leads' where id = '${item}'`);
    ownerUpdate(`update public.contact_manager_items set email = 'changed-identity@example.com' where id = '${item}'`);
    const company = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"first_outreach","source_type":"business-finder","source_record_id":"${source}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.equal(company.reason, "STOP_HAS_PRIORITY");
    const qrAgain = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.equal(qrAgain.reason, "STOP_HAS_PRIORITY");
    ownerUpdate(`update public.contact_manager_items set notes = 'after' where id = '${item}'`);
    assert.equal(psql(`select notes from public.contact_manager_items where id = '${item}'`), "after");
    const other = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_B}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.notEqual(other.reason, "STOP_HAS_PRIORITY");
    const otherKeep = run(`begin; select set_config('request.jwt.claim.sub', '${USER_B}', true); set local role authenticated; select public.contact_release_keep_recipient_stop('${USER_A}', '${recipient}', 'business-finder', '${source}'); commit;`);
    assert.notEqual(otherKeep.status, 0);
    assert.match(otherKeep.stderr, /OWNER_MISMATCH|permission denied/);

    const older = "64646464-6464-4464-8464-646464646464";
    const olderSource = "65656565-6565-4565-8565-656565656565";
    const olderRecipient = "older-stop@example.com";
    psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', '${olderRecipient}', 'older-token', 'hoodie')`);
    const olderLead = psql("select id::text from public.qr_leads where source_token = 'older-token'");
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact) values ('${older}', '${USER_A}', 'business-finder', '${olderSource}', null, 'stop_contact', false)`);
    const olderRecorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"${olderRecipient}","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"older-token","source_record_id":"${olderLead}"}'::jsonb)::text`));
    assert.equal(olderRecorded.recorded, true);
    const olderMoved = ownerUpdate(`update public.contact_manager_items set source_record_id = 'older-moved' where id = '${older}'`);
    assert.equal(olderMoved.status, 0, olderMoved.stderr);
    assert.equal(psql(`select source_record_id from public.contact_manager_items where id = '${older}'`), "older-moved");
    asRole("release_definer", `insert into public.contact_address_bindings (user_id, source_type, source_record_id, channel, recipient_identity, confirmed_by) values ('${USER_A}', 'business-finder', '${olderSource}', 'email', '${olderRecipient}', 'server')`);
    const olderQr = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${olderLead}","recipient":"${olderRecipient}"}'::jsonb, true)::text`));
    assert.equal(olderQr.reason, "STOP_HAS_PRIORITY");

    const routeState = (globalThis as typeof globalThis & { __productionRoute: { items: Array<Record<string, unknown>> } }).__productionRoute;
    routeState.items = [{
      id: qrItem,
      user_id: USER_A,
      source_type: "qr-leads",
      source_record_id: leadId,
      email: recipient,
      status: "new",
      do_not_contact: false,
      do_not_contact_reason: null,
      is_archived: false,
    }];
    const { callLocalContactRelease } = await import("./contactReleaseLocalCall");
    (globalThis as typeof globalThis & { __contactReleaseRpc?: (name: string, args: Record<string, unknown>) => Promise<unknown> }).__contactReleaseRpc = (name, args) => callLocalContactRelease(name, args);
    const { POST: sendCompany } = await import("../../app/api/business/email/send/route");
    const companySend = await sendCompany(new Request("https://autoaffi.test/api/business/email/send", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ to: recipient, subject: "Hello", text: "Hello", pipelineId: source }),
    }));
    const companyBody = await companySend.json();
    assert.equal(companyBody.error, "STOP_HAS_PRIORITY", JSON.stringify(companyBody));
    const { POST: sendQr } = await import("../../app/api/contact-manager/send-email/route");
    const qrSend = await sendQr(new Request("https://autoaffi.test/api/contact-manager/send-email", {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json", "x-autoaffi-user-id": USER_A },
      body: JSON.stringify({ contactId: qrItem, message: "Thanks for the question." }),
    }));
    const qrBody = await qrSend.json();
    assert.equal(qrBody.error, "STOP_HAS_PRIORITY", JSON.stringify(qrBody));
    assert.equal(gmailCalls, 0);
  });

  it("never drops or replaces a known Gmail id or thread id", () => {
    const target = "66666666-6666-4666-8666-666666666661";
    const pipeline = "66666666-6666-4666-8666-666666666662";
    seedCompany(target, USER_A, pipeline, false);
    const start = (attempt: string, recipient: string, message: string, thread: string) => {
      asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', '${recipient}', '${recipient}', 'business-finder', '${pipeline}', 'delivering', '${attempt}', '${target}', '${INBOX}')`);
      assert.equal(asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', '{"attemptId":"${attempt}","inboxId":"${INBOX}","providerMessageId":"${message}","providerThreadId":"${thread}","pipelineId":"${pipeline}","recipient":"${recipient}"}'::jsonb)->>'saved'`), "true");
      assert.equal(psql(`select state || ',' || coalesce(provider_message_id, '') || ',' || coalesce(provider_thread_id, '') from public.contact_send_reservations where attempt_id = '${attempt}'`), `delivering,${message},${thread}`);
    };
    const kept = (attempt: string, message: string, thread: string) => {
      assert.equal(psql(`select coalesce(provider_message_id, '') || ',' || coalesce(provider_thread_id, '') from public.contact_send_reservations where attempt_id = '${attempt}'`), `${message},${thread}`);
      assert.equal(psql(`select (meta->>'providerMessageId') || ',' || (meta->>'providerThreadId') from public.business_events where meta->>'attemptId' = '${attempt}'`), `${message},${thread}`);
    };

    const same = "66666666-6666-4666-8666-666666666663";
    start(same, "same-receipt@example.com", "gmail-keep-same", "thread-keep-same");
    const sameFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"same-receipt@example.com","attempt_id":"${same}","state":"sent","provider_message_id":"gmail-keep-same","provider_thread_id":"thread-keep-same"}'::jsonb)::text`));
    assert.equal(sameFinish.finished, true);
    kept(same, "gmail-keep-same", "thread-keep-same");

    const otherId = "66666666-6666-4666-8666-666666666664";
    start(otherId, "other-id@example.com", "gmail-other", "thread-other");
    const otherFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"other-id@example.com","attempt_id":"${otherId}","state":"sent","provider_message_id":"gmail-other-b","provider_thread_id":"thread-other"}'::jsonb)::text`));
    assert.equal(otherFinish.finished, false);
    kept(otherId, "gmail-other", "thread-other");

    const otherThread = "66666666-6666-4666-8666-666666666665";
    start(otherThread, "other-thread@example.com", "gmail-thread", "thread-t1");
    const threadFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"other-thread@example.com","attempt_id":"${otherThread}","state":"sent","provider_message_id":"gmail-thread","provider_thread_id":"thread-t2"}'::jsonb)::text`));
    assert.equal(threadFinish.finished, false);
    kept(otherThread, "gmail-thread", "thread-t1");
    const threadReconcile = JSON.parse(asRole("service_role", `select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"other-thread@example.com","attempt_id":"${otherThread}","provider_message_id":"gmail-thread","provider_thread_id":"thread-t2"}'::jsonb)::text`));
    assert.equal(threadReconcile.finished, false);
    kept(otherThread, "gmail-thread", "thread-t1");

    const emptyIds = "66666666-6666-4666-8666-666666666666";
    start(emptyIds, "empty-ids@example.com", "gmail-empty", "thread-empty");
    const emptyFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"empty-ids@example.com","attempt_id":"${emptyIds}","state":"sent","provider_message_id":"","provider_thread_id":""}'::jsonb)::text`));
    assert.equal(emptyFinish.finished, false);
    kept(emptyIds, "gmail-empty", "thread-empty");
    assert.equal(psql(`select state from public.contact_send_reservations where attempt_id = '${emptyIds}'`), "delivering");

    const unclear = "66666666-6666-4666-8666-666666666667";
    start(unclear, "unclear-late@example.com", "gmail-unclear", "thread-unclear");
    const unclearFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"unclear-late@example.com","attempt_id":"${unclear}","state":"unclear"}'::jsonb)::text`));
    assert.equal(unclearFinish.finished, false);
    kept(unclear, "gmail-unclear", "thread-unclear");
    assert.equal(psql(`select state from public.contact_send_reservations where attempt_id = '${unclear}'`), "delivering");

    const missingThread = "66666666-6666-4666-8666-666666666668";
    start(missingThread, "missing-thread@example.com", "gmail-missing", "thread-missing");
    const preserved = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"missing-thread@example.com","attempt_id":"${missingThread}","state":"sent","provider_message_id":"gmail-missing"}'::jsonb)::text`));
    assert.equal(preserved.finished, true);
    kept(missingThread, "gmail-missing", "thread-missing");

    const noThread = "66666666-6666-4666-8666-666666666669";
    asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', 'no-thread@example.com', 'no-thread@example.com', 'business-finder', '${pipeline}', 'delivering', '${noThread}', '${target}', '${INBOX}')`);
    assert.equal(asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', '{"attemptId":"${noThread}","inboxId":"${INBOX}","providerMessageId":"gmail-none","pipelineId":"${pipeline}","recipient":"no-thread@example.com"}'::jsonb)->>'saved'`), "true");
    const noThreadFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"no-thread@example.com","attempt_id":"${noThread}","state":"sent","provider_message_id":"gmail-none"}'::jsonb)::text`));
    assert.equal(noThreadFinish.finished, true);
    assert.equal(psql(`select provider_message_id || ',' || coalesce(provider_thread_id, '') from public.contact_send_reservations where attempt_id = '${noThread}'`), "gmail-none,");

    const fresh = "66666666-6666-4666-8666-666666666670";
    asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', 'fresh-sent@example.com', 'fresh-sent@example.com', 'business-finder', '${pipeline}', 'delivering', '${fresh}', '${target}', '${INBOX}')`);
    const freshFinish = JSON.parse(asRole("service_role", `select public.contact_release_finish('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"fresh-sent@example.com","attempt_id":"${fresh}","state":"sent"}'::jsonb)::text`));
    assert.equal(freshFinish.finished, false);
    assert.equal(psql(`select state || ',' || coalesce(provider_message_id, '') from public.contact_send_reservations where attempt_id = '${fresh}'`), "delivering,");
    assert.equal(gmailCalls, 0);
  });

  it("orders history and reconcile with a held lock and reads both stored ids", async () => {
    const target = "67676767-6767-4767-8767-676767676767";
    const pipeline = "68686868-6868-4868-8868-686868686868";
    seedCompany(target, USER_A, pipeline, false);
    const meta = (message: string, attemptId: string, recipient: string) => `'{"attemptId":"${attemptId}","inboxId":"${INBOX}","providerMessageId":"${message}","providerThreadId":"thread-${message}","pipelineId":"${pipeline}","recipient":"${recipient}"}'::jsonb`;
    const reserve = (attempt: string, recipient: string) => asRole("release_definer", `insert into public.contact_send_reservations (user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state, attempt_id, delivery_target_id, delivery_inbox_id) values ('${USER_A}', 'email', 'first_outreach', '${recipient}', '${recipient}', 'business-finder', '${pipeline}', 'delivering', '${attempt}', '${target}', '${INBOX}')`);

    const historyFirst = "69696969-6969-4969-8969-696969696961";
    reserve(historyFirst, "lock-history@example.com");
    const holder = openSession();
    const waiter = openSession();
    try {
      await holder.query("begin");
      await holder.query("set role release_definer");
      await holder.query(`select 1 from public.contact_send_reservations where attempt_id = '${historyFirst}' for update`);
      let finished = false;
      const pending = waiter.query(`begin; set role service_role; select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"lock-history@example.com","attempt_id":"${historyFirst}","provider_message_id":"gmail-held-b","provider_thread_id":"thread-gmail-held-b"}'::jsonb)::text; commit`).then((value) => {
        finished = true;
        return value;
      });
      let waiting = false;
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (psql("select count(*) from pg_locks where granted = false") !== "0") {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(waiting, true);
      assert.equal(finished, false);
      await holder.query("set role service_role");
      await holder.query(`select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-held-a", historyFirst, "lock-history@example.com")})->>'saved'`);
      await holder.query("commit");
      const waited = sessionJson(await pending);
      assert.equal(waited.finished, false);
      assert.equal(waited.reason, "DELIVERY_UNRESOLVED");
    } finally {
      holder.close();
      waiter.close();
    }
    assert.equal(psql(`select (meta->>'providerMessageId') || ',' || (meta->>'providerThreadId') from public.business_events where meta->>'attemptId' = '${historyFirst}'`), "gmail-held-a,thread-gmail-held-a");
    assert.equal(psql(`select provider_message_id || ',' || provider_thread_id from public.contact_send_reservations where attempt_id = '${historyFirst}'`), "gmail-held-a,thread-gmail-held-a");
    assert.equal(psql(`select count(*) from public.business_events where meta->>'attemptId' = '${historyFirst}'`), "1");

    const reconcileFirst = "69696969-6969-4969-8969-696969696962";
    reserve(reconcileFirst, "lock-reconcile@example.com");
    const first = openSession();
    const second = openSession();
    try {
      await first.query("begin");
      await first.query("set role release_definer");
      await first.query(`select 1 from public.contact_send_reservations where attempt_id = '${reconcileFirst}' for update`);
      let finished = false;
      const pending = second.query(`begin; set role service_role; select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-held-d", reconcileFirst, "lock-reconcile@example.com")})->>'saved'; commit`).then((value) => {
        finished = true;
        return value;
      }, (error: Error) => {
        finished = true;
        return error.message;
      });
      let waiting = false;
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (psql("select count(*) from pg_locks where granted = false") !== "0") {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(waiting, true);
      assert.equal(finished, false);
      await first.query("set role service_role");
      const reconciled = sessionJson(await first.query(`select public.contact_release_reconcile_receipt('{"actor_id":"${USER_A}","action":"first_outreach","right_key":"lock-reconcile@example.com","attempt_id":"${reconcileFirst}","provider_message_id":"gmail-held-c","provider_thread_id":"thread-gmail-held-c"}'::jsonb)::text`));
      assert.equal(reconciled.finished, true);
      await first.query("commit");
      const waited = await pending;
      assert.match(String(waited), /RECEIPT_CONFLICT/);
    } finally {
      first.close();
      second.close();
    }
    assert.equal(psql(`select count(*) from public.business_events where meta->>'attemptId' = '${reconcileFirst}'`), "0");
    assert.equal(psql(`select provider_message_id || ',' || provider_thread_id || ',' || state from public.contact_send_reservations where attempt_id = '${reconcileFirst}'`), "gmail-held-c,thread-gmail-held-c,sent");
    assert.equal(asRole("service_role", `select public.business_event_write('${USER_A}', '${target}', 'sent', 'email', ${meta("gmail-held-c", reconcileFirst, "lock-reconcile@example.com")})->>'saved'`), "true");
    assert.equal(psql(`select count(*) from public.business_events where meta->>'attemptId' = '${reconcileFirst}'`), "1");
    assert.equal(psql(`select (meta->>'providerMessageId') || ',' || (meta->>'providerThreadId') from public.business_events where meta->>'attemptId' = '${reconcileFirst}'`), "gmail-held-c,thread-gmail-held-c");
    assert.equal(gmailCalls, 0);
  });

  it("counts a stopped QR reply as closed in the overview and ignores an unrelated card", async () => {
    const recipient = "counted-stop@example.com";
    psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', '${recipient}', 'count-token', 'hoodie')`);
    const leadId = psql("select id::text from public.qr_leads where source_token = 'count-token'");
    const recorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"${recipient}","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"count-token","source_record_id":"${leadId}"}'::jsonb)::text`));
    assert.equal(recorded.recorded, true);
    const qrItem = "71717171-7171-4171-8171-717171717171";
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact, is_archived) values ('${qrItem}', '${USER_A}', 'qr-leads', '${leadId}', null, 'stop_contact', false, false)`);
    const decision = JSON.parse(asRole("service_role", `select public.contact_release_decide('{"actor_id":"${USER_A}","channel":"email","action":"explicit_request_one_reply","source_type":"qr-leads","source_record_id":"${leadId}","recipient":"${recipient}"}'::jsonb, false)::text`));
    assert.equal(decision.reason, "STOP_HAS_PRIORITY");
    assert.equal(asRole("service_role", `select public.contact_release_verified_count('{"actor_id":"${USER_A}"}'::jsonb)->>'count'`), "0");
    const routeState = (globalThis as typeof globalThis & { __productionRoute: { items: Array<Record<string, unknown>>; upserts: Array<{ payload: Array<Record<string, unknown>> }> } }).__productionRoute;
    routeState.items = [{ user_id: USER_A, source_type: "qr-leads", is_archived: false }];
    const { callLocalContactRelease } = await import("./contactReleaseLocalCall");
    (globalThis as typeof globalThis & { __contactReleaseRpc?: (name: string, args: Record<string, unknown>) => Promise<unknown> }).__contactReleaseRpc = (name, args) => callLocalContactRelease(name, args);
    const { GET: readBrief } = await import("../../app/api/contact-manager/daily-brief/route");
    const viewed = await readBrief(new Request("https://autoaffi.test/api/contact-manager/daily-brief", {
      headers: { host: "localhost:3000", "x-autoaffi-user-id": USER_A },
    }));
    const viewedBody = await viewed.json();
    assert.equal(viewedBody.brief.meta.verifiedOpenReplies, 0, JSON.stringify(viewedBody));
    const { GET: cronBrief } = await import("../../app/api/cron/contact-manager/daily-brief/route");
    const cron = await cronBrief(new Request("https://autoaffi.test/api/cron/contact-manager/daily-brief", {
      headers: { authorization: "Bearer local-cron-secret" },
    }));
    assert.equal(cron.status, 200);
    const cronPayload = routeState.upserts.at(-1)?.payload?.find((row) => row.user_id === USER_A);
    assert.equal((cronPayload?.meta as { verifiedOpenReplies?: number } | undefined)?.verifiedOpenReplies, 0);
    asRole("service_role", `delete from public.contact_manager_items where id = '${qrItem}'`);
    assert.equal(asRole("service_role", `select public.contact_release_verified_count('{"actor_id":"${USER_A}"}'::jsonb)->>'count'`), "0");
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact, is_archived) values ('72727272-7272-4272-8272-727272727272', '${USER_A}', 'business-finder', '${leadId}', 'other-card@example.com', 'new', false, true)`);
    psql(`insert into public.qr_leads (asset_id, user_id, email, source_token, source_type) values ('${ASSET}', '${USER_A}', 'open-reply@example.com', 'open-token', 'hoodie')`);
    const openLead = psql("select id::text from public.qr_leads where source_token = 'open-token'");
    const openRecorded = JSON.parse(asRole("service_role", `select public.contact_release_record_request('{"actor_id":"${USER_A}","recipient":"open-reply@example.com","reply_intent":"one_reply_from_link_owner","owner_kind":"qr_asset","source_token":"open-token","source_record_id":"${openLead}"}'::jsonb)::text`));
    assert.equal(openRecorded.recorded, true);
    psql(`insert into public.contact_manager_items (id, user_id, source_type, source_record_id, email, status, do_not_contact, is_archived) values ('73737373-7373-4373-8373-737373737373', '${USER_B}', 'qr-leads', '${openLead}', 'open-reply@example.com', 'stop_contact', true, true)`);
    assert.equal(asRole("service_role", `select public.contact_release_verified_count('{"actor_id":"${USER_A}"}'::jsonb)->>'count'`), "1");
    assert.equal(gmailCalls, 0);
  });

  it("writes an empty suggestion object over a previous text and lets the API return null", async () => {
    const routeState = (globalThis as typeof globalThis & { __productionRoute: { items: Array<Record<string, unknown>>; upserts: Array<{ payload: Array<Record<string, unknown>> }> } }).__productionRoute;
    routeState.items = [{ user_id: USER_A, source_type: "qr-leads", is_archived: false }];
    const { GET } = await import("../../app/api/cron/contact-manager/daily-brief/route");
    const response = await GET(new Request("https://autoaffi.test/api/cron/contact-manager/daily-brief", {
      headers: { authorization: "Bearer local-cron-secret" },
    }));
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    const payload = routeState.upserts.at(-1)?.payload?.[0];
    assert.deepEqual(payload?.message_suggestions, {});
    psql(`update public.contact_manager_daily_briefs set message_suggestions = '{"firstContact":"old text"}'::jsonb where user_id = '${USER_A}'`);
    psql(`insert into public.contact_manager_daily_briefs (user_id, brief_date, message_suggestions) values ('${USER_A}', current_date, '{}'::jsonb) on conflict (user_id, brief_date) do update set message_suggestions = excluded.message_suggestions`);
    assert.equal(psql(`select message_suggestions::text from public.contact_manager_daily_briefs where user_id = '${USER_A}'`), "{}");
    const { GET: readBrief } = await import("../../app/api/contact-manager/daily-brief/route");
    const viewed = await readBrief(new Request("https://autoaffi.test/api/contact-manager/daily-brief", {
      headers: { host: "localhost:3000", "x-autoaffi-user-id": USER_A },
    }));
    const viewedBody = await viewed.json();
    assert.equal(viewedBody.brief.message_suggestions, null);
    assert.equal(psql(`select message_suggestions::text from public.contact_manager_daily_briefs where user_id = '${USER_A}'`), "{}");
  });
});
