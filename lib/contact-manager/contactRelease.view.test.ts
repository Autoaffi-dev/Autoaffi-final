import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/link") {
      return { url: pathToFileURL(path.join(ROOT, "lib/contact-manager/contactViewTestStubs.mjs")).href, shortCircuit: true };
    }
    if (specifier === "next/image") {
      return { url: pathToFileURL(path.join(ROOT, "lib/contact-manager/contactViewImageStub.mjs")).href, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return { url: pathToFileURL(path.join(ROOT, `${specifier.slice(2)}.ts`)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    const source = readFileSync(new URL(url), "utf8");
    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
      fileName: url,
    });
    return { format: "module", source: output.outputText, shortCircuit: true };
  },
});

const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", { url: "http://localhost/" });
const window = dom.window;
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLInputElement: window.HTMLInputElement,
  Node: window.Node,
  Element: window.Element,
  DocumentFragment: window.DocumentFragment,
  MutationObserver: window.MutationObserver,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

type Json = Record<string, unknown>;
type FetchHandler = (url: string, init?: RequestInit) => Promise<{ status?: number; body: Json }> | { status?: number; body: Json };

let handler: FetchHandler = () => ({ status: 200, body: { ok: true } });
let sendStarted = 0;

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const result = await handler(url, init);
  return new Response(JSON.stringify(result.body), {
    status: result.status ?? 200,
    headers: { "content-type": "application/json" },
  });
};

const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const ContactManager = (await import("../../app/login/dashboard/_components/ContactManager.tsx")).default;
const BusinessFinder = (await import("../../app/login/dashboard/business-finder/page.tsx")).default;

function contact(id: string, name: string, notes: string) {
  return {
    id,
    user_id: "11111111-1111-4111-8111-111111111111",
    source_type: "business-finder",
    source_record_id: "33333333-3333-4333-8333-333333333333",
    source_label: "Business Finder",
    name,
    title: name,
    email: `${id}@example.com`,
    temperature: id === "a" ? "hot" : "warm",
    status: "new",
    notes,
    do_not_contact: false,
    do_not_contact_reason: null,
    is_archived: false,
    contact_view: true,
    contact_suggest: true,
    contact_send: true,
    updated_at: "2030-01-01T00:00:00.000Z",
    created_at: "2030-01-01T00:00:00.000Z",
  };
}

function baseFetch(url: string): { status?: number; body: Json } | null {
  if (url.includes("/api/billing/entitlement")) return { body: { ok: true, effectivePlan: "pro" } };
  if (url.includes("/api/business/email/status")) return { body: { ok: true, connected: true, provider: "gmail", email: "owner@example.com" } };
  if (url.includes("/api/contact-manager/daily-brief")) {
    return { body: { ok: true, brief: { id: "brief", user_id: "u", brief_date: "2030-01-01", title: "Today", summary: "Plan", priority_focus: "Hot", plan_items: [] } } };
  }
  if (url.includes("/api/contact-manager/overview")) return { body: { ok: true, items: [contact("a", "Ada Shop", "PRIVATE_A"), contact("b", "Bee Shop", "PRIVATE_B")] } };
  if (url.includes("/api/business/summary")) return { body: { ok: true, summary: { stats: {}, activity: {}, focus: {}, recentPipeline: [] } } };
  if (url.includes("/api/business/pipeline/list")) return { body: { ok: true, items: [] } };
  if (url.includes("/api/business/search")) {
    return {
      body: {
        ok: true,
        results: [{
          target: { source: "places", sourceId: "place-1", name: "North Shop", city: "Stockholm", category: "Cafe" },
          status: "WARM",
          score: 70,
          why: ["Local"],
          contactStrategy: "safe_contact",
          availability: "available",
          email: { status: "FOUND", best: "shop@example.com", found: ["shop@example.com"], guessed: [] },
          contactMethods: { hasWebsite: true, hasPhone: false, hasEmail: true, hasContactUrl: false },
        }],
      },
    };
  }
  if (url.includes("/api/business/outreach-guidance")) return { status: 404, body: { ok: false } };
  if (url.includes("/api/business/pipeline/claim")) return { body: { ok: true } };
  if (url.includes("/api/business/details")) return { body: { ok: true, targetId: "target-1", pipeline: { id: "33333333-3333-4333-8333-333333333333" } } };
  return null;
}

function sentBody(extra: Json): Json {
  return {
    ok: true,
    sent: { to: "shop@example.com", providerMessageId: "gmail-view-1" },
    deliveries: [{ state: "sent", to: "shop@example.com", providerMessageId: "gmail-view-1", finishSaved: true, historySaved: true }],
    finishSaved: true,
    historySaved: true,
    ...extra,
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function waitFor(check: () => void) {
  let last: unknown;
  for (let i = 0; i < 40; i += 1) {
    try {
      check();
      return;
    } catch (error) {
      last = error;
      await settle();
    }
  }
  throw last;
}

function button(label: string) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent?.includes(label)) || null;
}

function activeTab(label: string) {
  const tab = button(label);
  assert.ok(tab, label);
  assert.match(tab.className, /border-yellow-300\/45/);
}

async function mount(node: unknown) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(node as never, node === ContactManager ? { plan: "pro" } : {}));
  });
  await settle();
  return {
    unmount() {
      root.unmount();
      host.remove();
    },
  };
}

async function click(label: string) {
  const target = button(label);
  assert.ok(target, label);
  await act(async () => {
    target.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await settle();
}

function setArea(placeholder: string, value: string) {
  const area = [...document.querySelectorAll("textarea")].find((item) => item.getAttribute("placeholder") === placeholder);
  assert.ok(area, placeholder);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(area, value);
  area.dispatchEvent(new window.Event("input", { bubbles: true }));
  return area;
}

describe("mounted Contact Manager", () => {
  async function openManager(send: Json | (() => Promise<Json>)) {
    sendStarted = 0;
    handler = (url) => {
      const base = baseFetch(url);
      if (base) return base;
      if (url.includes("/api/contact-manager/send-email")) {
        sendStarted += 1;
        if (typeof send === "function") return send().then((body) => ({ body }));
        return { status: send.ok === false ? 403 : 200, body: send };
      }
      return { status: 404, body: { ok: false, error: url } };
    };
    const root = await mount(ContactManager);
    await waitFor(() => assert.ok(button("Ada Shop")));
    await waitFor(() => assert.ok(button("Send via Gmail")));
    return root;
  }

  it("shows a green confirmation and moves to Contacted when history is saved", async () => {
    const root = await openManager(sentBody({ recordSaved: true, historySaved: true, finishSaved: true, delivery: "sent" }));
    await click("Send via Gmail");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /Gmail accepted the message\./);
      assert.equal((document.body.textContent || "").includes("The history was not saved"), false);
      activeTab("Contacted");
      const banner = [...document.querySelectorAll("section")].find((item) => item.textContent?.includes("Gmail accepted the message."));
      assert.match(banner?.className || "", /emerald/);
    });
    root.unmount();
  });

  it("says history is missing and keeps the confirmation off the green mark", async () => {
    const root = await openManager(sentBody({ recordSaved: true, historySaved: false, finishSaved: true, delivery: "sent", deliveries: [{ state: "sent", to: "a@example.com", providerMessageId: "gmail-view-1", finishSaved: true, historySaved: false }] }));
    await click("Send via Gmail");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The history was not saved/);
      activeTab("Contacted");
      const banner = [...document.querySelectorAll("section")].find((item) => item.textContent?.includes("The history was not saved"));
      assert.match(banner?.className || "", /red-400/);
      assert.equal((document.body.textContent || "").includes("Outreach logged"), false);
    });
    root.unmount();
  });

  it("keeps the current tab when the final status was not saved", async () => {
    const root = await openManager(sentBody({ recordSaved: true, historySaved: true, finishSaved: false, delivery: "sent" }));
    await click("Send via Gmail");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The status needs to be checked/);
      activeTab("New leads");
      const banner = [...document.querySelectorAll("section")].find((item) => item.textContent?.includes("The status needs to be checked"));
      assert.match(banner?.className || "", /red-400/);
    });
    root.unmount();
  });

  it("keeps the tab and says nothing was sent when the company is blocked", async () => {
    const root = await openManager({ ok: false, error: "BUSINESS_SUPPRESSED" });
    await click("Send via Gmail");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /Outreach to this company is blocked\. Nothing was sent/);
      activeTab("New leads");
      assert.equal(button("Send via Gmail"), null);
      const banner = [...document.querySelectorAll("section")].find((item) => item.textContent?.includes("Nothing was sent"));
      assert.match(banner?.className || "", /red-400/);
    });
    root.unmount();
  });

  it("keeps the tab when delivery is unclear", async () => {
    const root = await openManager({ ok: false, error: "DELIVERY_UNCLEAR", delivery: "unclear" });
    await click("Send via Gmail");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The outcome is unknown\. Do not send again/);
      activeTab("New leads");
      const banner = [...document.querySelectorAll("section")].find((item) => item.textContent?.includes("The outcome is unknown"));
      assert.match(banner?.className || "", /red-400/);
    });
    root.unmount();
  });

  it("protects contact B when contact A finishes late", async () => {
    let release: (value: Json) => void = () => {};
    const root = await openManager(() => new Promise((resolve) => {
      release = resolve;
    }));
    await act(async () => {
      setArea("Add private notes about this lead...", "PRIVATE_A edited");
    });
    await click("Send via Gmail");
    await waitFor(() => assert.equal(sendStarted, 1));
    await click("Bee Shop");
    await waitFor(() => {
      const notes = document.querySelector("textarea[placeholder='Add private notes about this lead...']") as HTMLTextAreaElement;
      assert.equal(notes.value, "PRIVATE_B");
      activeTab("New leads");
      assert.ok(button("Send via Gmail"));
    });
    await act(async () => {
      release(sentBody({ recordSaved: true, historySaved: true, finishSaved: true, delivery: "sent", sent: { to: "a@example.com", providerMessageId: "gmail-view-1" } }));
    });
    await settle();
    const notes = document.querySelector("textarea[placeholder='Add private notes about this lead...']") as HTMLTextAreaElement;
    assert.equal(notes.value, "PRIVATE_B");
    activeTab("New leads");
    assert.equal((document.body.textContent || "").includes("Gmail accepted the message."), false);
    assert.ok(button("Send via Gmail"));
    root.unmount();
  });

  it("keeps the typed draft editable after a validation refusal", async () => {
    const root = await openManager({ ok: false, error: "MESSAGE_NOT_A_REPLY" });
    await act(async () => {
      setArea("Write or edit your message...", "Hello Ada,");
    });
    await click("Send via Gmail");
    await waitFor(() => {
      const draft = document.querySelector("textarea[placeholder='Write or edit your message...']") as HTMLTextAreaElement;
      assert.equal(draft.value, "Hello Ada,");
      assert.match(document.body.textContent || "", /Write the reply before sending\. Nothing was sent/);
      activeTab("New leads");
      assert.ok(button("Send via Gmail"));
      const banner = [...document.querySelectorAll("section")].find((item) => item.textContent?.includes("Nothing was sent"));
      assert.match(banner?.className || "", /red-400/);
    });
    root.unmount();
  });
});

describe("mounted Business Finder", () => {
  async function openSend(send: (url: string) => { status?: number; body: Json } | null) {
    handler = (url) => send(url) || baseFetch(url) || { status: 404, body: { ok: false, error: url } };
    const root = await mount(BusinessFinder);
    await waitFor(() => assert.ok(button("Search")));
    const search = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("Search") && item.textContent?.includes("companies"));
    assert.ok(search);
    await act(async () => {
      search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => assert.ok(button("North Shop")));
    await click("North Shop");
    await waitFor(() => assert.ok(button("Send tracked message")));
    return root;
  }

  function banner(text: string) {
    const nodes = [...document.querySelectorAll("div")].filter((item) => item.textContent?.includes(text));
    return nodes.sort((left, right) => (left.textContent?.length || 0) - (right.textContent?.length || 0))[0] || null;
  }

  it("shows the green logged mark only when history and the final write are saved", async () => {
    const root = await openSend((url) => url.includes("/api/business/email/send") ? { body: sentBody({}) } : null);
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /Outreach logged/);
      assert.match(document.body.textContent || "", /Autoaffi saved it in your history/);
      const mark = banner("Outreach logged");
      assert.match(mark?.className || "", /emerald/);
      assert.match(banner("saved it in your history")?.className || "", /emerald/);
    });
    root.unmount();
  });

  it("says history is missing without the green logged mark", async () => {
    const body = sentBody({
      historySaved: false,
      deliveries: [{ state: "sent", to: "shop@example.com", providerMessageId: "gmail-view-1", finishSaved: true, historySaved: false }],
    });
    const root = await openSend((url) => url.includes("/api/business/email/send") ? { body } : null);
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The history was not saved/);
      assert.equal((document.body.textContent || "").includes("Outreach logged"), false);
      assert.match(banner("The history was not saved")?.className || "", /amber/);
    });
    root.unmount();
  });

  it("says the status needs to be checked when the final write is missing", async () => {
    const body = sentBody({
      finishSaved: false,
      deliveries: [{ state: "sent", to: "shop@example.com", providerMessageId: "gmail-view-1", finishSaved: false, historySaved: true }],
    });
    const root = await openSend((url) => url.includes("/api/business/email/send") ? { body } : null);
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The status needs to be checked/);
      assert.equal((document.body.textContent || "").includes("Outreach logged"), false);
      assert.match(banner("The status needs to be checked")?.className || "", /amber/);
    });
    root.unmount();
  });

  it("says nothing was sent when the claim is blocked", async () => {
    const root = await openSend((url) => {
      if (url.includes("/api/business/pipeline/claim")) return { status: 409, body: { ok: false, error: "Target is suppressed and cannot be claimed" } };
      if (url.includes("/api/business/email/send")) return { body: sentBody({}) };
      return null;
    });
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /Outreach to this company is blocked\. Nothing was sent/);
      assert.equal((document.body.textContent || "").includes("Outreach logged"), false);
      assert.match(banner("Nothing was sent")?.className || "", /amber/);
      assert.ok(button("Send tracked message"));
    });
    root.unmount();
  });

  it("says the outcome is unknown when delivery is unclear", async () => {
    const root = await openSend((url) => url.includes("/api/business/email/send")
      ? { status: 409, body: { ok: false, error: "DELIVERY_UNCLEAR", deliveries: [{ state: "unclear", to: "shop@example.com" }] } }
      : null);
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The outcome is unknown\. Do not send again/);
      assert.equal((document.body.textContent || "").includes("Outreach logged"), false);
      assert.match(banner("The outcome is unknown")?.className || "", /amber/);
    });
    root.unmount();
  });
});
