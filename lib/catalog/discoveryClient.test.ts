import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { readDiscovery, updateDiscovery } from "./discoveryClient";

const signal = new AbortController().signal;
const catalog = "/api/dashboard/discovery-catalog";
const pilot = "/api/dashboard/discovery-pilot";
const group = { id: "1", kind: "group", title: "Test", why: "Local example", label: "Group", sourceUrl: "https://www.facebook.com/groups/123" };
const idea = { ...group, kind: "viral_idea", angle: "Question", observations: 3, growthClaim: true };

function setup(t: TestContext, production: boolean, ...replies: Response[]) {
  const prior = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: production ? "production" : "test" });
  const calls: { url: string; method: string; body: unknown }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method || "GET", body: init?.body && JSON.parse(String(init.body)) });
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

test("production reads and hides in the same catalog without calling the pilot", async (t) => {
  const calls = setup(t, true, Response.json({ ok: true, userId: "user-a", items: [group] }), Response.json({ ok: true }));
  const feed = await readDiscovery("suggestions", signal);
  await updateDiscovery(feed.source, feed.items[0].id, "hide", feed.userId);
  assert.deepEqual(calls, [
    { url: catalog + "?surface=suggestions", method: "GET", body: undefined },
    { url: catalog, method: "POST", body: { itemId: "1", action: "hide", editorUserId: "user-a" } },
  ]);
});

test("production retains editorial ideas with numeric counts and only offers hide", async (t) => {
  const calls = setup(t, true, Response.json({ ok: true, userId: "user-a", items: [idea] }));
  const feed = await readDiscovery("viral", signal);
  assert.deepEqual(feed.items, [idea]);
  for (const action of ["save","report","decline"] as const) {
    await assert.rejects(updateDiscovery(feed.source, idea.id, action, feed.userId), /unavailable/);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, catalog + "?surface=viral");
});

test("closed local pilot falls back on 404 and uses the resulting production source", async (t) => {
  const calls = setup(t, false, new Response(null, { status: 404 }), Response.json({ ok: true, userId: "user-a", items: [idea] }), Response.json({ ok: true }));
  const feed = await readDiscovery("viral", signal);
  await updateDiscovery(feed.source, idea.id, "hide", feed.userId);
  assert.deepEqual(calls.map(c => c.url), [pilot + "?surface=viral", catalog + "?surface=viral", catalog]);
});

test("active pilot keeps its observations and local actions separate", async (t) => {
  const row = { id: "demo", title: "Demo", why: "", sourceUrl: "https://example.com/pilot", observations: [],
    signal: { label: "stats missing", detail: "No counts" }, commentDraft: "" };
  const calls = setup(t, false, Response.json({ ok: true, pilot: true, userId: "user-a", items: [row] }), Response.json({ ok: true }));
  const feed = await readDiscovery("viral", signal);
  assert.deepEqual(feed.items, [row]);
  await updateDiscovery(feed.source, row.id, "save", feed.userId);
  assert.deepEqual(calls.map(c => c.url), [pilot + "?surface=viral", pilot]);
});

for (const status of [401, 403, 503]) {
  test("pilot error " + status + " does not cause a fallback or false empty state", async (t) => {
    const calls = setup(t, false, Response.json({ ok: false, items: [] }, { status }));
    await assert.rejects(readDiscovery("suggestions", signal), status === 401 ? /Log in/ : status === 403 ? /Pro/ : /load/);
    assert.equal(calls.length, 1);
  });
}

test("a valid empty catalog is distinct from hidden-read failure, a pilot leak or a malformed row", async (t) => {
  setup(t, true, Response.json({ ok: true, userId: "user-a", items: [] }),
    Response.json({ ok: false, error: "HIDDEN_READ_FAILED", items: [] }, { status: 503 }),
    Response.json({ ok: true, pilot: true, userId: "user-a", items: [] }),
    Response.json({ ok: true, userId: "user-a", items: [{ ...idea, sourceUrl: "https://example.com/fixture" }] }),
    Response.json({ ok: true, items: [group] }));
  assert.deepEqual((await readDiscovery("viral", signal)).items, []);
  for (let i = 0; i < 4; i++) await assert.rejects(readDiscovery("viral", signal), /load/);
});

test("hide fails on denied access, storage errors, malformed replies and network loss", async (t) => {
  setup(t, true, new Response(null, { status: 403 }), new Response(null, { status: 503 }),
    Response.json({ ok: false }), new Response("bad json"));
  for (let i = 0; i < 5; i++) await assert.rejects(updateDiscovery("catalog", group.id, "hide", "user-a"));
  await assert.rejects(updateDiscovery("catalog", group.id, "hide", ""), /confirm/);
});
