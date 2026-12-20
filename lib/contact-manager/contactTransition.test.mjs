// Run from the repository root with PostgreSQL 17 tools and PostgREST 16 on PATH.
// node --experimental-strip-types --import ./lib/auth/registerRelativeTs.mjs --test lib/contact-manager/contactTransition.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const owner = randomUUID(), other = randomUUID();
const old = "fc6124295a98b96806218e6be805f07174377c7d";
const roleKey = randomBytes(32).toString("hex");
const cron = randomUUID();
const host = "127.0.0.1";
const password = randomBytes(24).toString("hex");
const root = resolve(import.meta.dirname, "../..");
const fetchLocal = globalThis.fetch;
let rest, dbPort, httpPort, folder;
let intercept, gmailCalls = 0;

registerHooks({
  resolve(name, context, next) {
    const local = (url) => ({ url, shortCircuit: true });
    if (name === "@/lib/auth/server") {
      return local("data:text/javascript,export async function requireUserId(req){return req.headers.get('x-test-user')}");
    }
    if (name === "legacy:suppress") return local(name);
    if (name === "next/server") return local(pathToFileURL(resolve(root, "node_modules/next/server.js")).href);
    if (name.startsWith("@/")) return local(pathToFileURL(resolve(root, name.slice(2) + ".ts")).href);
    return next(name, context.parentURL === "legacy:suppress" ? { ...context, parentURL: import.meta.url } : context);
  },
  load(url, context, next) {
    if (url !== "legacy:suppress") return next(url, context);
    const source = execFileSync("git", ["show", old + ":app/api/business/suppress/route.ts"], { encoding: "utf8", cwd: root });
    return { shortCircuit: true, format: "module", source: stripTypeScriptTypes(source) };
  },
});

// Never pass inherited PG*, PGRST* or Supabase connection settings to child processes.
const toolEnv = { PATH: process.env.PATH, LC_ALL: "C" };
function run(name, args, input) {
  return execFileSync(name, args, {
    cwd: folder, env: { ...toolEnv, PGPASSWORD: password }, input, encoding: "utf8", stdio: "pipe",
  }).trim();
}
function sql(statement) {
  return run("psql", ["-XqAt", "-h", host, "-p", String(dbPort), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], statement);
}
function draft(name) {
  return sql(readFileSync(resolve(root, "db/review/" + name + ".sql"), "utf8"));
}
async function port() {
  const socket = createServer();
  await new Promise((ok, fail) => socket.once("error", fail).listen(0, host, ok));
  const n = socket.address().port;
  await new Promise((ok) => socket.close(ok));
  return n;
}
function pg(action) {
  run("pg_ctl", ["-D", "data", "-l", "postgres.log", "-w", "-t", "20", "-m", "fast",
    "-o", `-h ${host} -p ${dbPort} -c unix_socket_directories= -c fsync=on -c synchronous_commit=on`, action]);
}
function jwt(role, sub, testCase) {
  const part = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const body = part({ alg: "HS256", typ: "JWT" }) + "." + part({ role, sub, testCase, exp: Math.floor(Date.now()/1000) + 600 });
  return body + "." + createHmac("sha256", roleKey).update(body).digest("base64url");
}
function stopRest() {
  if (rest && rest.exitCode === null) rest.kill();
}
async function startRest() {
  httpPort = await port();
  rest = spawn("postgrest", [], {
    cwd: folder, stdio: "ignore",
    env: { ...toolEnv, PGRST_DB_URI: `postgresql://test_gateway:${password}@${host}:${dbPort}/postgres`,
      PGRST_DB_PRE_REQUEST: "public.local_claim_case", PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_SERVER_HOST: host,
      PGRST_SERVER_PORT: String(httpPort), PGRST_JWT_SECRET: roleKey, PGRST_DB_POOL: "3" },
  });
  const base = `http://${host}:${httpPort}`;
  process.env.SUPABASE_URL = base;
  process.env.NEXT_PUBLIC_SUPABASE_URL = base;
  process.env.SUPABASE_SERVICE_ROLE_KEY = jwt("service_role");
  process.env.CRON_SECRET = cron;
  for (let i = 0; i < 120; i++) {
    if ((await fetchLocal(base + "/").catch(() => null))?.ok) return;
    await sleep(50);
  }
  throw Error("Local PostgREST did not start");
}
async function restart() {
  stopRest();
  pg("restart");
  await startRest();
}
function request(payload, id = owner) {
  return new Request("http://127.0.0.1/test", { method: "POST",
    headers: { "content-type": "application/json", "x-test-user": id, "x-cron-secret": cron },
    body: JSON.stringify(payload) });
}
function api(path, method, sub, body, role = "authenticated", testCase) {
  return fetch(process.env.SUPABASE_URL + "/" + path, { method,
    headers: { Authorization: "Bearer " + jwt(role, sub, testCase), Prefer: "return=representation", "Content-Type": "application/json" },
    body: JSON.stringify(body) });
}
function company(permanent = false) {
  const id = randomUUID();
  sql(`insert into business_targets(id,name) values ('${id}','Demo');
       insert into business_pipeline(id,target_id,user_id,status,contact_strategy)
       values(gen_random_uuid(),'${id}','${owner}','CLAIMED','safe_contact');
       insert into business_claims values ('${id}','${owner}',now()-interval '70 days',now()-interval '65 days');
       ${permanent ? "insert into business_suppressions values ('" + id + "','hard','first_permanent','2024-01-02T03:04:05Z',null);" : ""}`);
  return id;
}
const row = id => sql(`select row_to_json(s) from business_suppressions s where target_id='${id}'`);
const stop = (id, reason = "next") => ({ type: "hard", targetId: id, reason });
const card = randomUUID();
function move(sub, next) {
  return api("contact_manager_items?id=eq." + card, "PATCH", sub, { source_record_id: next });
}
async function setup() {
  folder = mkdtempSync(resolve(tmpdir(), "transition-"));
  dbPort = await port();
  writeFileSync(folder + "/secret", password, { mode: 0o600 });
  run("initdb", ["-D", "data", "-U", "postgres", "--no-sync", "-A", "scram-sha-256", "--pwfile=secret", "--locale=C", "-E", "UTF8"]);
  pg("start");
  draft("contact-release-production-baseline");
  sql(`create role test_gateway login noinherit password '${password}';
    grant service_role, anon, authenticated to test_gateway;
    grant usage on schema auth to authenticated;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
        nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    -- Only synthetic signed tokens can request the extra legacy setting.
    create function public.local_claim_case() returns void language plpgsql as $$
    declare
      claims jsonb := current_setting('request.jwt.claims',true)::jsonb;
    begin
      if claims->>'testCase'='single' then
        perform set_config('request.jwt.claim.sub', claims->>'sub', true);
        perform set_config('request.jwt.claims', (claims-'sub')::text, true);
      elsif claims->>'testCase'='conflict' then
        perform set_config('request.jwt.claim.sub', '${owner}', true);
      end if;
    end $$;
    create table business_wins(target_id uuid references business_targets);
    grant select on business_wins to service_role;
    alter table business_pipeline alter score set not null, alter score set default 0,
      alter why set not null, alter why set default '[]'::jsonb, add unique(user_id,target_id);
    create table contact_manager_activity_log(
      user_id uuid, contact_manager_item_id uuid, activity_type text, title text, description text,
      previous_status text,new_status text,message_snapshot text,notes_snapshot text,next_follow_up_at timestamptz,meta jsonb);
    grant insert,select on contact_manager_activity_log to service_role;
    alter table contact_manager_items add temperature text, add last_touch_at timestamptz,
      add is_lost boolean, add is_won boolean, add updated_at timestamptz, add column meta jsonb, add unique(user_id,source_type,source_record_id);
    create unique index identity_test on contact_manager_items
      (user_id,source_type,(meta->>'identity_platform'),(meta->>'identity_author_id'))
      where coalesce(meta->>'identity_platform','')<>'' and coalesce(meta->>'identity_author_id','')<>'';
    alter table contact_manager_daily_briefs drop constraint contact_manager_daily_briefs_pkey,
      add column id uuid default gen_random_uuid() primary key, add unique(user_id,brief_date);
    ${["hot","warm","follow_up","no_answer","successful"].map(key =>
      "alter table contact_manager_daily_briefs drop column " + key + "_lead_ids, add column " + key + "_lead_ids uuid[] default '{}';").join("\n")}
    -- Reproduce the documented ownership predicates on the nine existing
    -- tables. These names and the updated_at function are local stand-ins.
    alter table business_targets add unique(source,source_id);
    alter table business_claims drop constraint business_claims_target_id_fkey,
      add foreign key(target_id) references business_targets(id) on delete cascade;
    alter table business_suppressions drop constraint business_suppressions_target_id_fkey,
      add foreign key(target_id) references business_targets(id) on delete cascade;
    drop policy business_events_owner_all on business_events;
    drop policy contact_manager_items_owner_update on contact_manager_items;
    drop policy contact_manager_items_owner_select on contact_manager_items;
    do $$
    declare
      relation text;
      predicate text;
    begin
      foreach relation in array array['business_claims','business_events','business_pipeline','contact_manager_items']
      loop
        predicate := case when relation='business_claims' then 'claimed_by' else 'user_id' end || '=auth.uid()';
        execute format('create policy test_read on %I for select to authenticated using (%s)',relation,predicate);
        execute format('create policy test_add on %I for insert to authenticated with check (%s)',relation,predicate);
        execute format('create policy test_update on %I for update to authenticated using (%s) with check (%s)',relation,predicate,predicate);
        execute format('create policy test_delete on %I for delete to authenticated using (%s)',relation,predicate);
      end loop;
    end $$;
    create policy test_read on business_targets for select to authenticated using (true);
    create policy test_read on contact_manager_daily_briefs for select to authenticated using (user_id=auth.uid());
    create policy test_read on qr_leads for select to authenticated using (user_id=auth.uid());
    create policy test_read on user_qr_assets for select to authenticated using (user_id=auth.uid());
    create policy test_add on user_qr_assets for insert to authenticated with check (user_id=auth.uid());
    create function test_updated_at() returns trigger language plpgsql as $$
    begin new.updated_at:=now(); return new; end $$;
    create trigger trg_contact_manager_items_updated_at before update on contact_manager_items
      for each row execute function test_updated_at();
    grant select,insert,update,delete,truncate,references,trigger,maintain
      on business_claims,business_events,business_pipeline,business_suppressions,business_targets,
        contact_manager_daily_briefs,contact_manager_items,qr_leads,user_qr_assets
      to anon,authenticated,service_role;
    insert into contact_manager_items(id,user_id,source_type,source_record_id,email,status)
      values ('${card}','${owner}','business-finder','old','keep@example.test','stop_contact');`);
  assert.equal(sql("select has_table_privilege('service_role','contact_manager_items','maintain')"), "t");
  assert.equal(sql("select count(*) from pg_policies where schemaname='public' and tablename<>'user_connected_inbox_tokens'"), "22");
  assert.equal(sql("select count(*) from pg_index where indexrelid='identity_test'::regclass and indisunique and indisvalid and indpred is not null"), "1");
  console.log(sql("show server_version"), run("postgrest", ["--version"]));
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "gmail.googleapis.com") { gmailCalls++; throw Error("Gmail double"); }
    assert.equal(url.origin, `http://${host}:${httpPort}`);
    url.pathname = url.pathname.replace(/^\/rest\/v1\//, "/");
    const execute = () => fetchLocal(url, init);
    return intercept ? intercept(url, init, execute) : execute();
  };
  await startRest();
}

function teardown() {
  stopRest();
  globalThis.fetch = fetchLocal;
  intercept = undefined;
  if (folder) {
    if (existsSync(folder + "/data/postmaster.pid")) pg("stop");
    rmSync(folder, { recursive: true, force: true });
    folder = undefined;
  }
}

test("isolated 1C transition", { timeout: 120000 }, async t => {
  t.after(teardown);
  await setup();
  const legacy = await import("legacy:suppress");
  const suppress = await import("../../app/api/business/suppress/route.ts");
  const maintenance = await import("../../app/api/business/maintenance/cooldown/route.ts");
  const business = await import("../../app/api/business/email/send/route.ts");
  const contact = await import("../../app/api/contact-manager/send-email/route.ts");
  const done = company(true), missing = company(true), hard = company(true), open = company();
  const initial = row(hard);
  await t.test("legacy completion replaces the cause, interruption removes the row", async () => {
    const changed = await legacy.POST(request(stop(done)));
    assert.equal(changed.status, 200, await changed.text());
    assert.equal(JSON.parse(row(done)).reason, "next");
    intercept = (url, init, invoke) => url.pathname === "/business_suppressions" && init.method === "POST"
      ? Response.json({ message: "simulated loss" }, { status: 500 }) : invoke();
    assert.equal((await legacy.POST(request(stop(missing)))).status, 500);
    intercept = undefined;
    assert.equal(row(missing), "");
  });

  // Run once against the unchanged base with TRANSITION_BASELINE=1 to see the failing assertions.
  const baseline = process.env.TRANSITION_BASELINE === "1";
  if (!baseline) {
    draft("contact-transition-receive");
    sql(`insert into contact_transition.unresolved(target_id) values ('${done}'), ('${missing}')`);
    await restart();
  }
  await t.test("protect before drain, receive durably, check owner and target, reject direct clients", async () => {
    assert.equal((await legacy.POST(request(stop(hard)))).status, 500);
    assert.equal(row(hard), initial);
    assert.equal((await suppress.POST(request(stop(open), other))).status, 404);
    assert.equal((await suppress.POST(request(stop(randomUUID())))).status, 404);
    for (const id of [open, hard, missing, done]) {
      const result = await suppress.POST(request(stop(id)));
      const body = await result.json();
      assert.equal(result.status, 202, JSON.stringify(body));
      assert.equal(body.received, true);
      assert.equal(body.applied, false);
      assert.equal(body.ok, false);
      if ([missing, done].includes(id)) assert.equal(body.state, "unresolved");
    }
    assert.equal(row(open), "");
    assert.equal(sql("select count(*) from contact_transition.receipts"), "4");
    assert.equal((await api("rpc/business_stop_receive", "POST", owner, {
      p_owner: owner, p_target: open, p_reason: "x",
    })).ok, false);
  });
  await restart();
  draft("contact-release-production-draft");
  if (!baseline) {
    draft("contact-transition-owner");
    draft("contact-transition-apply");
  }
  await restart();

  await t.test("both real routes fail closed before work, including missing mode", async () => {
    for (const mode of ["paused", "", "ready"]) {
      process.env.CONTACT_SEND_MODE = mode;
      for (const route of [business, contact]) {
        const response = await route.POST(request({}));
        assert.equal(response.status, 503, await response.text());
      }
    }
    assert.equal(sql("select count(*) from contact_send_reservations"), "0");
    assert.equal(gmailCalls, 0);
  });
  await t.test("PostgREST JSON-only owner can move a stopped card without losing its old stop", async () => {
    const res = await api("contact_manager_items?id=eq." + card, "PATCH", owner, { notes: "kept" });
    assert.equal(res.status, 200, await res.text());
    assert.equal(sql(`select notes from contact_manager_items where id='${card}'`), "kept");
    const wrong = await move(other, "forbidden");
    assert.equal(wrong.status, 200);
    assert.deepEqual(await wrong.json(), []);
    assert.deepEqual(await (await move(undefined, "anonymous")).json(), []);
    assert.equal(sql(`select source_record_id from contact_manager_items where id='${card}'`), "old");
    const changed = await move(owner, "new");
    assert.equal(changed.status, 200, await changed.text());
    assert.equal(sql(`select source_record_id from contact_manager_items where id='${card}'`), "new");
    assert.equal(sql(`select count(*) from contact_recipient_stops where user_id='${owner}'
      and recipient_identity in ('source:business-finder:old','keep@example.test')`), "2");
  });
  const idle = company();
  await t.test("real cooldown endpoint applies atomically", async () => {
    const response = await maintenance.POST(request({}));
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.ok(body.result.items.some(x => x.targetId === idle && x.action === "cooldown_applied"));
    assert.equal(JSON.parse(row(idle)).type, "cooldown");
    assert.equal(sql(`select count(*) from business_claims where target_id='${idle}'`), "0");
    assert.equal(sql(`select status from business_pipeline where target_id='${idle}'`), "COOLDOWN");
  });
  if (baseline) return;
  await verifyTransition(t, { suppress, maintenance, hard, open, initial, missing, done });
});

async function verifyTransition(t, { suppress, maintenance, hard, open, initial, missing, done }) {
  const ready = () => sql("set role service_role; select public.contact_transition_send_ready()");
  const count = id => sql(`select count(*) from business_events where target_id='${id}' and event_type='stop'`);
  const resend = (id) => suppress.POST(request(stop(id, "retry")));
  const path = "contact_manager_items?id=eq." + card;

  await t.test("legacy sub works, conflicting or missing identity cannot persist a stop", async () => {
    const single = await api(path, "PATCH", owner, { source_record_id: "single" }, "authenticated", "single");
    assert.equal(single.status, 200, await single.text());
    assert.equal(sql(`select source_record_id from contact_manager_items where id='${card}'`), "single");
    const denied = await api(path, "PATCH", other, { source_record_id: "wrong" }, "authenticated", "conflict");
    assert.match(await denied.text(), /OWNER_MISMATCH/);
    const keep = { owner, email: "wrong@example.test", source_kind: "business-finder", source_record: "bad" };
    for (const id of [undefined, other]) {
      const bad = await api("rpc/contact_release_keep_recipient_stop", "POST", id, keep);
      assert.match(await bad.text(), /OWNER_MISMATCH/);
    }
    assert.equal(sql(`select source_record_id from contact_manager_items where id='${card}'`), "single");
    assert.equal(sql("select count(*) from contact_recipient_stops where recipient_identity='wrong@example.test'"), "0");
    const serviceMove = await api(path, "PATCH", undefined, { source_record_id: "service" }, "service_role");
    assert.equal(serviceMove.status, 200, await serviceMove.text());
    assert.equal(sql(`select count(*) from contact_recipient_stops where user_id='${owner}'
      and recipient_identity in ('source:business-finder:single','source:business-finder:new','keep@example.test')`), "3");
  });
  await t.test("update-item enforces server identity before service-role writes", async () => {
    const update = await import("../../app/api/contact-manager/update-item/route.ts");
    const id = randomUUID();
    sql(`insert into contact_manager_items(id,user_id,source_type,source_record_id,email,status)
      values ('${id}','${owner}','business-finder','server-card','server@example.test','new')`);
    const body = { id, status: "stop_contact", do_not_contact: true };
    const wrong = await update.POST(request(body, other));
    assert.equal(wrong.status, 404, await wrong.text());
    assert.equal(sql(`select status from contact_manager_items where id='${id}'`), "new");
    const ok = await update.POST(request(body));
    assert.equal(ok.status, 200, await ok.text());
    assert.equal(sql("select user_id from contact_recipient_stops where recipient_identity='server@example.test'"), owner);
    assert.equal(sql(`select status from contact_manager_items where id='${id}'`), "stop_contact");
  });

  await t.test("unresolved inventory stays closed, known requests survive restarts", async () => {
    assert.equal(sql("select count(*) from contact_transition.receipts where applied_result is null"), "4");
    assert.equal(sql("select send_enabled from contact_transition.control"), "f");
    // Simulate an attempted premature reopening in the disposable cluster only.
    sql("update contact_transition.control set send_enabled=true");
    assert.equal(ready(), "f");
    assert.equal((await resend(open)).status, 202);
    sql("update contact_transition.control set inventory_verified=true");
    for (const id of [missing, done]) {
      const result = await resend(id);
      assert.equal(result.status, 202);
      assert.equal((await result.json()).state, "unresolved");
    }
    assert.equal(row(missing), "");
    assert.equal(JSON.parse(row(done)).reason, "next");
    assert.equal(ready(), "f");
    assert.equal(count(missing), "0");
    assert.equal(row(hard), initial);
  });

  await t.test("lost acknowledgement after commit and restart gives one logical stop and one event", async () => {
    for (const id of [hard, open]) {
      const receipt = sql(`select receipt_id from contact_transition.receipts where target_id='${id}'`);
      intercept = async (url, init, invoke) => {
        const response = await invoke();
        if (url.pathname === "/rpc/business_stop_apply" && response.ok) {
          await response.text();
          return Response.json({ message: "lost response" }, { status: 503 });
        }
        return response;
      };
      const failed = await resend(id);
      const error = await failed.json();
      assert.equal(failed.status, 503, JSON.stringify(error));
      assert.equal(error.ok, false);
      assert.notEqual(error.applied, true);
      intercept = undefined;
      assert.equal(count(id), "1");
      const stored = row(id);
      assert.equal(JSON.parse(stored).reason, id === hard ? "first_permanent" : "next");
      if (id === hard) assert.equal(stored, initial);
      await restart();
      const responses = await Promise.all([resend(id), resend(id)]);
      for (const res of responses) {
        const body = await res.json();
        assert.equal(res.status, 200, JSON.stringify(body));
        assert.equal(body.applied, true);
        assert.equal(body.receiptId, receipt);
        assert.equal(body.preserved, id === hard);
      }
      assert.equal(row(id), stored);
      assert.equal(count(id), "1");
      assert.equal(sql(`select count(*) from contact_transition.receipts where target_id='${id}'`), "1");
      assert.equal(sql(`select status from business_pipeline where target_id='${id}'`), "SUPPRESSED");
      assert.equal(sql(`select count(*) from business_claims where target_id='${id}'`), "0");
    }
    assert.equal(ready(), "f");
  });

  await t.test("failed writes, malformed acknowledgements and lost intake cannot report success", async () => {
    const id = company();
    intercept = (url, init, invoke) => url.pathname === "/rpc/business_stop_receive"
      ? Response.json({ state: "received", applyReady: true }) : invoke();
    assert.equal((await resend(id)).status, 503);
    assert.equal(sql(`select count(*) from contact_transition.receipts where target_id='${id}'`), "0");
    intercept = async (url, init, invoke) => {
      const response = await invoke();
      if (url.pathname === "/rpc/business_stop_receive") throw Error("simulated network loss");
      return response;
    };
    assert.equal((await resend(id)).status, 503);
    assert.equal(sql(`select count(*) from contact_transition.receipts where target_id='${id}'`), "1");
    intercept = undefined;
    sql(`create function public.reject_update() returns trigger language plpgsql as $$
        begin raise exception 'test write failure'; end $$;
        create trigger reject_update before update on business_pipeline for each row
        when (old.target_id='${id}') execute function public.reject_update()`);
    assert.equal((await resend(id)).status, 503);
    assert.equal(row(id), "");
    assert.equal(count(id), "0");
    sql("drop trigger reject_update on business_pipeline");
    assert.equal((await resend(id)).status, 200);
    assert.equal(count(id), "1");
  });

  await t.test("compatible receiver stays available on rollback, readiness requires reconciliation", async () => {
    const legacy = await import("legacy:suppress");
    const id = company();
    assert.equal((await legacy.POST(request(stop(id)))).status, 500);
    assert.equal((await resend(id)).status, 200);
    assert.equal(count(id), "1");
    assert.equal(ready(), "f");
    assert.equal(sql("select count(*) from contact_permitted_actions"), "0");
    assert.equal(sql("select count(*) from contact_transition.unresolved"), "2");
    assert.equal(gmailCalls, 0);
  });

  await testStaleClaims(t, maintenance);
}

async function testStaleClaims(t, maintenance) {
  await t.test("new activity, new owner, replies, wins and permanent stops win after scanning", async () => {
    const changed = company(), transferred = company(), replied = company(), won = company();
    const permanent = company(), fresh = company();
    const cooldown = company(), expired = company();
    sql(`set role release_definer;
        insert into business_suppressions values ('${permanent}','hard','permanent',now(),null);
        insert into business_events(user_id,target_id,event_type) values ('${owner}','${replied}','reply');
        reset role;
        insert into business_wins values ('${won}');
        update business_claims set last_activity_at=now() where target_id='${fresh}';
        set role release_definer;
        insert into business_suppressions values
         ('${cooldown}','cooldown','later',now(),now()+interval '1 day'),
         ('${expired}','cooldown','old',now()-interval '10 days',now()-interval '1 day')`);
    const oldRow = row(permanent);
    // Hold target locks until the actual HTTP request is visibly waiting.
    const holder = spawn("psql", ["-XqAt", "-h", host, "-p", String(dbPort), "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1"], { env: { ...toolEnv, PGPASSWORD: password }, stdio: ["pipe", "pipe", "pipe"] });
    try {
      holder.stdin.write(`begin; select id from business_targets where id in ('${changed}','${transferred}') for update;\n`);
      await new Promise((ok, fail) => {
        holder.stdout.once("data", ok);
        holder.once("exit", () => fail(Error("lock holder exited early")));
      });
      const pending = maintenance.POST(request({}));
      for (let i=0; i<100 && sql("select count(*) from pg_locks where not granted")==="0"; i++) await sleep(20);
      assert.notEqual(sql("select count(*) from pg_locks where not granted"), "0");
      holder.stdin.end(`update business_claims set last_activity_at=now() where target_id='${changed}';
        update business_claims set claimed_by='${other}' where target_id='${transferred}'; commit;\n`);
      const response = await pending;
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      const reason = id => body.result.items.find(x => x.targetId === id)?.reason;
      for (const id of [changed, transferred]) {
        assert.equal(reason(id), "claim_changed");
        assert.equal(row(id), "");
        assert.equal(sql(`select status from business_pipeline where target_id='${id}'`), "CLAIMED");
      }
      assert.equal(sql(`select claimed_by from business_claims where target_id='${transferred}'`), other);
      assert.equal(reason(replied), "has_reply");
      assert.equal(reason(won), "already_won");
      assert.equal(reason(cooldown), "already_suppressed");
      assert.equal(reason(permanent), "already_suppressed");
      assert.equal(row(permanent), oldRow);
      assert.equal(reason(fresh), undefined);
      assert.equal(reason(expired), "inactive_no_reply");
      assert.equal(body.result.applied, 1);
      assert.equal(body.result.applied + body.result.skipped, body.result.scanned);
    } finally {
      holder.kill();
    }
  });
}

test("clean control separates switch state, a durable pending stop and send permission",
  { skip: process.env.TRANSITION_BASELINE === "1", timeout: 60000 }, async t => {
    t.after(teardown);
    await setup();
    const id = company();
    draft("contact-transition-receive");
    draft("contact-release-production-draft");
    draft("contact-transition-owner");
    draft("contact-transition-apply");
    await restart();
    const gate = await import("./sendGate.ts");
    process.env.CONTACT_SEND_MODE = "ready";
    assert.equal(await gate.sendingPaused(), true);
    // Simulate operations in a clean, synthetic database. No delivery rights exist.
    sql("update contact_transition.control set inventory_verified=true,send_enabled=true");
    assert.equal(await gate.sendingPaused(), false);
    const intake = await api("rpc/business_stop_receive", "POST", undefined,
      { p_target: id, p_owner: owner, p_reason: "do not contact" }, "service_role");
    const { receiptId } = await intake.json();
    assert.ok(receiptId);
    assert.equal(await gate.sendingPaused(), true);
    await restart();
    assert.equal(await gate.sendingPaused(), true);
    const wrong = await api("rpc/business_stop_apply", "POST", undefined,
      { p_owner: other, p_target: id, p_receipt: receiptId }, "service_role");
    assert.equal(wrong.ok, false);
    assert.equal(row(id), "");
    // A worker can drain the committed request even if the client never returns.
    const drained = sql(`set role service_role;
      select public.business_stop_apply(user_id,target_id,receipt_id)->>'state'
      from contact_transition.receipts where applied_result is null order by received_at,receipt_id`);
    assert.equal(drained, "applied");
    assert.equal(await gate.sendingPaused(), false);
    assert.equal(sql("select count(*) from contact_permitted_actions"), "0");
    assert.equal(sql("select count(*) from contact_verified_requests"), "0");
    const business = await import("../../app/api/business/email/send/route.ts");
    const target = company();
    const pipelineId = sql(`select id from business_pipeline where target_id='${target}'`);
    const blocked = await business.POST(request({ to: "test@example.test", pipelineId, subject: "Demo", text: "Demo" }));
    assert.equal(blocked.status, 403, await blocked.text());
    assert.equal(sql("select count(*) from contact_send_reservations"), "0");
    assert.equal(gmailCalls, 0);
    sql(`insert into contact_transition.unresolved values ('${target}')`);
    assert.equal(await gate.sendingPaused(), true);
    intercept = () => Response.json({ ready: true });
    assert.equal(await gate.sendingPaused(), true);
    intercept = () => { throw Error("local control unavailable"); };
    assert.equal(await gate.sendingPaused(), true);
  });
