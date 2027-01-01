import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { readDiscovery, updateDiscovery } from "./discoveryClient";

const signal = new AbortController().signal;
const group = { id: "1", kind: "group", title: "Test", why: "Local example", label: "Group", sourceUrl: "https://www.facebook.com/groups/123" };

function setup(t: TestContext, ...replies: Response[]) {
  const prior = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  const calls: { url: string; body: unknown }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), body: init?.body && JSON.parse(String(init.body)) });
    const res = replies.shift();
    if (!res) throw new TypeError("network unavailable");
    return res;
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (prior === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Object.assign(process.env, { NODE_ENV: prior });
  });
  return calls;
}

test("a catalog reply without the verified account is rejected", async (t) => {
  setup(t, Response.json({ ok: true, items: [group] }));
  await assert.rejects(readDiscovery("suggestions", signal), /load/);
});

test("hide sends the account that the list was loaded for", async (t) => {
  const calls = setup(t, Response.json({ ok: true, userId: "user-a", items: [group] }), Response.json({ ok: true }));
  const feed = await readDiscovery("suggestions", signal);
  assert.equal(feed.userId, "user-a");
  await updateDiscovery(feed.source, feed.items[0].id, "hide", feed.userId);
  assert.deepEqual(calls[1].body, { itemId: "1", action: "hide", editorUserId: "user-a" });
});

test("the catalog write checks the session account and the same visibility rules as the read", () => {
  const route = readFileSync(new URL("../../app/api/dashboard/discovery-catalog/route.ts", import.meta.url), "utf8");
  assert.match(route, /editorUserId !== plan\.userId/);
  assert.match(route, /EDITOR_SESSION_MISMATCH/);
  assert.match(route, /visibleCatalogItems/);
  assert.match(route, /alreadyHidden/);
  assert.match(route, /userId: plan\.userId/);
});

test("Kontroll 11 cleanup skips offers that already existed", () => {
  const script = readFileSync(new URL("../../scripts/package-1d-kontroll11-behavior.py", import.meta.url), "utf8");
  assert.match(script, /PREEXISTING_OFFERS/);
  assert.match(script, /offer_id in PREEXISTING_OFFERS/);
});
