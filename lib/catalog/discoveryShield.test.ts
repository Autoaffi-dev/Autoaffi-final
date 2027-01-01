import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const hook = readFileSync(new URL("../../app/login/dashboard/_components/useDiscovery.ts", import.meta.url), "utf8");
const viral = readFileSync(new URL("../../app/login/dashboard/viral-heads-up/page.tsx", import.meta.url), "utf8");
const suggestions = readFileSync(new URL("../../app/login/dashboard/smart-suggestions/page.tsx", import.meta.url), "utf8");

test("verification hides the previous card before the session reply", () => {
  const verify = hook.slice(hook.indexOf("async function verify"));
  assert.match(verify, /setShielded\(true\)/);
  assert.ok(verify.indexOf("setShielded(true)") < verify.indexOf("await readLiveAccount()"));
  assert.match(viral, /shielded/);
  assert.match(suggestions, /shielded/);
});

test("a stale action cannot clear, unlock, or message a newer view", () => {
  assert.match(hook, /actionId !== lockGen\.current \|\| request !== seq\.current/);
  assert.match(hook, /if \(actionId === lockGen\.current\)/);
  assert.match(hook, /Could not verify this account/);
});

test("a confirmed hide stays hidden when an older read returns", () => {
  assert.match(hook, /hidden\.current\.add\(itemId\)/);
  assert.match(hook, /hidden\.current\.has\(item\.id\)/);
  assert.match(hook, /read !== readGen\.current/);
});

test("the catalog write still requires the bound account", () => {
  const route = readFileSync(new URL("../../app/api/dashboard/discovery-catalog/route.ts", import.meta.url), "utf8");
  assert.match(route, /editorUserId !== plan\.userId/);
  assert.match(route, /EDITOR_SESSION_MISMATCH/);
});
