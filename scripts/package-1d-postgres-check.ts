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
  psql("create extension if not exists pgcrypto; create schema if not exists auth;");
  psql(`
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  run(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", "db/review/package-1d-drafts-profile-catalog.sql"]);
  psql(`
    create role customer_a login;
    create role customer_b login;
    grant usage on schema public, auth to customer_a, customer_b;
    grant select on public.user_content_drafts, public.discovery_catalog_hidden to customer_a, customer_b;
    grant execute on function auth.uid() to customer_a, customer_b;
  `);

  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";
  psql(`
    insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state)
    values ('${userA}', 'lunch', 'posts', 'Lunch', 'Caption', 'Body', 'none');
    insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state)
    values ('${userA}', 'dinner', 'posts', 'Dinner', 'Caption', 'Body', 'none');
  `);

  const countA = psql(`select count(*) from user_content_drafts where user_id = '${userA}'`).trim();
  const retry = psql(`
    insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state)
    values ('${userA}', 'lunch', 'posts', 'Lunch', 'Caption', 'Body', 'none')
    on conflict (user_id, client_draft_key) do nothing;
    select count(*) from user_content_drafts where user_id = '${userA}' and client_draft_key = 'lunch';
  `).trim().split("\n").pop();

  const conflict = spawnSync(`${bin}/psql`, ["-h", socketDir, "-p", port, "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-c", `
    update user_content_drafts set hook = 'Tab two', version = version + 1
    where user_id = '${userA}' and client_draft_key = 'lunch' and version = 0;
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

  if (countA !== "2" || retry !== "1" || lunchHook !== "Lunch" || seenByA !== "2" || seenByB !== "0" || denied.status === 0) {
    throw new Error(`unexpected draft proof ${countA} ${retry} ${lunchHook} ${seenByA} ${seenByB} ${denied.status} ${denied.stderr}`);
  }
  console.log(JSON.stringify({ ok: true, dataDir, countA, retry, lunchHook, seenByA, seenByB, deniedWrite: true }));
} finally {
  spawnSync(`${bin}/pg_ctl`, ["-D", dataDir, "stop"], { encoding: "utf8" });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(socketDir, { recursive: true, force: true });
}
