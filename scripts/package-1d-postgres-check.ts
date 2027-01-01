import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const bin = "/usr/lib/postgresql/17/bin";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "autoaffi-1d-pg-"));
const socketDir = fs.mkdtempSync(path.join(os.tmpdir(), "autoaffi-1d-sock-"));
const port = String(56000 + Math.floor(Math.random() * 1000));
const logFile = path.join(dataDir, "postgres.log");

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

function psql(sql: string, user = "autoaffi") {
  return run(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", user, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql]);
}

run(`${bin}/initdb`, ["-D", dataDir, "--auth=trust", "--username=autoaffi"]);
run(`${bin}/pg_ctl`, ["-D", dataDir, "-o", `-p ${port} -k ${socketDir} -c listen_addresses=''`, "-l", logFile, "start"]);

try {
  psql("create schema auth;");
  psql(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  run(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", "db/review/package-1d-drafts-profile-catalog.sql"]);
  psql(`
    create role customer_a login;
    create role customer_b login;
    grant usage on schema public, auth to customer_a, customer_b;
    grant authenticated to customer_a, customer_b;
    grant execute on function auth.uid() to customer_a, customer_b;
  `);

  const permissions = psql(`
    select t, r, priv, has_table_privilege(r, 'public.' || t, priv)
    from unnest(array['user_content_drafts', 'discovery_catalog_hidden']) as t
    cross join unnest(array['anon', 'authenticated', 'service_role']) as r
    cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) as priv;
  `).trim().split(/\r?\n/);
  if (permissions.length !== 48) throw new Error("Missing privilege checks");
  for (const row of permissions) {
    const [, role, privilege, allowed] = row.split("|");
    const expected = (role === "authenticated" && privilege === "SELECT") ||
      (role === "service_role" && ["SELECT", "INSERT", "UPDATE"].includes(privilege));
    if (allowed !== (expected ? "t" : "f")) throw new Error("Unexpected grant: " + row);
  }

  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";
  psql(`
    set role service_role;
    insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state)
    values ('${userA}', 'lunch', 'posts', 'Lunch', 'Caption', 'Body', 'none');
    set role service_role;
    insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state)
    values ('${userA}', 'dinner', 'posts', 'Dinner', 'Caption', 'Body', 'none');
  `);

  psql(`
    set role service_role;
    update user_content_drafts set version = version + 1
      where user_id = '${userA}' and client_draft_key = 'lunch' and version = 1;
    insert into discovery_catalog_hidden (user_id, item_id)
      values ('${userA}', 'first'), ('${userB}', 'second');
    insert into discovery_catalog_hidden (user_id, item_id) values ('${userA}', 'first')
      on conflict (user_id, item_id) do update set item_id = excluded.item_id;
  `);
  for (const [role, id, expected] of [["customer_a", userA, "first"], ["customer_b", userB, "second"]]) {
    const visible = psql(`
      select set_config('request.jwt.claim.sub', '${id}', false);
      select string_agg(item_id, ',') from discovery_catalog_hidden;
    `, role).trim().split("\n").pop();
    if (visible !== expected) throw new Error("Hidden rows are not scoped to the owner");
  }
  if (psql(`select version from user_content_drafts where user_id = '${userA}' and client_draft_key = 'lunch'`).trim() !== "2") {
    throw new Error("Server update failed");
  }
  const countA = psql(`select count(*) from user_content_drafts where user_id = '${userA}'`).trim();
  const retry = psql(`
    set role service_role;
    insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state)
    values ('${userA}', 'lunch', 'posts', 'Lunch', 'Caption', 'Body', 'none')
    on conflict (user_id, client_draft_key) do nothing;
    select count(*) from user_content_drafts where user_id = '${userA}' and client_draft_key = 'lunch';
  `).trim().split("\n").pop();

  const conflict = spawnSync(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-c", `
    set role service_role;
    update user_content_drafts set hook = 'Tab two', version = version + 1
    where user_id = '${userA}' and client_draft_key = 'lunch' and version = 1;
    select hook from user_content_drafts where user_id = '${userA}' and client_draft_key = 'lunch';
  `], { encoding: "utf8" });
  const lunchHook = conflict.stdout.trim().split("\n").pop();

  const seenByA = run(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "customer_a", "-d", "postgres", "-tA", "-c", `
    select set_config('request.jwt.claim.sub', '${userA}', false);
    select count(*) from user_content_drafts;
  `]).trim().split("\n").pop();
  const seenByB = run(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "customer_b", "-d", "postgres", "-tA", "-c", `
    select set_config('request.jwt.claim.sub', '${userB}', false);
    select count(*) from user_content_drafts;
  `]).trim().split("\n").pop();
  const denied = spawnSync(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "customer_a", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `
    select set_config('request.jwt.claim.sub', '${userA}', false);
    update user_content_drafts set offer_state = 'attached', version = 9 where user_id = '${userA}';
  `], { encoding: "utf8" });

  if (countA !== "2" || retry !== "1" || lunchHook !== "Lunch" || seenByA !== "2" || seenByB !== "0" || denied.status !== 1 || !denied.stderr.includes("permission denied")) {
    throw new Error(`unexpected draft proof ${countA} ${retry} ${lunchHook} ${seenByA} ${seenByB} ${denied.status} ${denied.stderr}`);
  }
  console.log(JSON.stringify({ ok: true, privileges: permissions.length, hiddenOwners: 2, countA, retry, lunchHook, seenByA, seenByB, deniedWrite: true }));
} finally {
  spawnSync(`${bin}/pg_ctl`, ["-D", dataDir, "stop"], { encoding: "utf8" });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(socketDir, { recursive: true, force: true });
}
