import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Test-only caller. It accepts the same function name and argument object as
 * supabase.rpc. The connection is a temporary socket, the fixed test role,
 * and /usr/bin/psql. Production routes do not import this file.
 */
const RELEASE_USER = "contact_release_test";
const RELEASE_DATABASE = "contact_release_test";
const RELEASE_DIR = `${path.sep}contact-release-pg-`;
const ALLOWED = new Set([
  "contact_release_decide",
  "contact_release_claim_batch",
  "contact_release_handoff",
  "contact_release_finish",
  "contact_release_record_request",
  "contact_release_forget_request",
  "contact_release_confirmed_recipient",
  "contact_release_record_stop",
  "contact_release_verified_count",
  "contact_release_resolve_stranded",
  "contact_release_read_request",
  "contact_release_reconcile_receipt",
]);

export function localContactReleaseTarget(): { host: string; port: string } | null {
  const host = process.env.CONTACT_RELEASE_PGHOST?.trim() || "";
  const port = process.env.CONTACT_RELEASE_PGPORT?.trim() || "";
  const user = process.env.CONTACT_RELEASE_PGUSER?.trim() || "";
  const database = process.env.CONTACT_RELEASE_PGDATABASE?.trim() || "";
  if (user !== RELEASE_USER || database !== RELEASE_DATABASE) return null;
  if (!/^\d+$/.test(port)) return null;
  const portNumber = Number(port);
  if (portNumber < 1024 || portNumber > 65535) return null;
  if (!path.isAbsolute(host) || !host.includes(RELEASE_DIR)) return null;
  const root = fs.realpathSync.native(os.tmpdir());
  let resolved = "";
  try {
    resolved = fs.realpathSync.native(host);
  } catch {
    return null;
  }
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return null;
  return { host: resolved, port };
}

export async function callLocalContactRelease(
  functionName: string,
  args: Record<string, unknown>
): Promise<unknown> {
  if (!ALLOWED.has(functionName)) throw new Error("CONTACT_RELEASE_SQL_FAILED");
  const target = localContactReleaseTarget();
  if (!target) throw new Error("CONTACT_RELEASE_SQL_FAILED");
  const payload = args.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("CONTACT_RELEASE_SQL_FAILED");
  }
  const quoted = dollarQuote(JSON.stringify(payload));
  const statement =
    functionName === "contact_release_decide"
      ? `select public.contact_release_decide(${quoted}::jsonb, ${args.persist === true ? "true" : "false"});`
      : `select public.${functionName}(${quoted}::jsonb);`;
  const stdout = await runPsql(target, statement);
  return JSON.parse(stdout) as unknown;
}

function runPsql(target: { host: string; port: string }, statement: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "/usr/bin/psql",
      ["-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", statement],
      {
        env: {
          PATH: process.env.PATH || "",
          NODE_ENV: process.env.NODE_ENV,
          PGHOST: target.host,
          PGPORT: target.port,
          PGUSER: RELEASE_USER,
          PGDATABASE: RELEASE_DATABASE,
        },
      }
    );
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", () => {
      // SQL text can include a recipient. Leave it out of the response and the log.
    });
    child.on("error", () => reject(new Error("CONTACT_RELEASE_SQL_FAILED")));
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error("CONTACT_RELEASE_SQL_FAILED"));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function dollarQuote(value: string): string {
  let tag = "release";
  while (value.includes(`$${tag}$`)) tag += "x";
  return `$${tag}$${value}$${tag}$`;
}
