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

  it("says the company was reserved when the score was not saved", async () => {
    let claims = 0;
    let sends = 0;
    const root = await openSend((url) => {
      if (url.includes("/api/business/pipeline/claim")) {
        claims += 1;
        return {
          status: 500,
          body: {
            ok: false,
            error: "Failed to update pipeline row",
            details: "SIMULATED_SCORE_WRITE_FAILURE",
            scoreSaved: false,
            saved: { claim: true, scoreSaved: false },
          },
        };
      }
      if (url.includes("/api/business/email/send")) {
        sends += 1;
        return { body: sentBody({}) };
      }
      return null;
    });
    try {
      await click("Send tracked message");
      await waitFor(() => {
        assert.match(document.body.textContent || "", /The company was reserved\. The score could not be saved\. No email was sent\./);
        assert.equal((document.body.textContent || "").includes("SIMULATED_SCORE_WRITE_FAILURE"), false);
        assert.equal(sendControl().disabled, true);
      });
      await click("Send tracked message");
      assert.equal(claims, 1);
      assert.equal(sends, 0);
    } finally {
      root.unmount();
    }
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

  function company(sourceId: string, name: string, email: string) {
    return {
      target: { source: "places", sourceId, name, city: "Stockholm", category: "Cafe" },
      status: "WARM",
      score: 70,
      why: ["Local"],
      contactStrategy: "safe_contact",
      availability: "available",
      email: { status: "FOUND", best: email, found: [email], guessed: [] },
      contactMethods: { hasWebsite: true, hasPhone: false, hasEmail: true, hasContactUrl: false },
    };
  }

  function trackedSend(email: string, extra: Json = {}): Json {
    return {
      ok: true,
      sent: { to: email, providerMessageId: "gmail-view-1" },
      deliveries: [{ state: "sent", to: email, providerMessageId: "gmail-view-1", finishSaved: true, historySaved: true }],
      finishSaved: true,
      historySaved: true,
      ...extra,
    };
  }

  function sendControl() {
    const found = button("Send tracked message");
    assert.ok(found);
    return found as HTMLButtonElement;
  }

  async function replaceField(current: string, value: string) {
    const field = [...document.querySelectorAll("input, textarea")].find((item) => (item as HTMLInputElement).value === current) as HTMLInputElement | HTMLTextAreaElement | undefined;
    assert.ok(field, current);
    const prototype = field instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    await act(async () => {
      setter?.call(field, value);
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  }

  it("closes the send button after a receipt, a block, or an unknown outcome", async () => {
    const cases: Array<{
      name: string;
      text: RegExp;
      claim?: boolean;
      reply: (email: string) => { status?: number; body: Json };
    }> = [
      {
        name: "receipt",
        text: /Autoaffi saved it in your history/,
        reply: (email) => ({ body: trackedSend(email) }),
      },
      {
        name: "history",
        text: /The history was not saved\. Do not send again/,
        reply: (email) => ({
          body: trackedSend(email, {
            historySaved: false,
            deliveries: [{ state: "sent", to: email, providerMessageId: "gmail-view-1", finishSaved: true, historySaved: false }],
          }),
        }),
      },
      {
        name: "finish",
        text: /The status needs to be checked\. Do not send again/,
        reply: (email) => ({
          body: trackedSend(email, {
            finishSaved: false,
            deliveries: [{ state: "sent", to: email, providerMessageId: "gmail-view-1", finishSaved: false, historySaved: true }],
          }),
        }),
      },
      {
        name: "claim-block",
        text: /Outreach to this company is blocked\. Nothing was sent/,
        reply: () => ({ status: 409, body: { ok: false, error: "Target is suppressed and cannot be claimed" } }),
        claim: true,
      },
      {
        name: "send-block",
        text: /Outreach to this company is blocked\. Nothing was sent/,
        reply: () => ({ status: 403, body: { ok: false, error: "BUSINESS_SUPPRESSED", deliveries: [{ state: "BUSINESS_SUPPRESSED", to: "shop@example.com" }] } }),
      },
      {
        name: "unknown",
        text: /The outcome is unknown\. Do not send again/,
        reply: () => ({ status: 409, body: { ok: false, error: "DELIVERY_UNCLEAR", deliveries: [{ state: "unclear", to: "shop@example.com" }] } }),
      },
    ];
    for (const item of cases) {
      let sends = 0;
      let claims = 0;
      const root = await openSend((url) => {
        if (url.includes("/api/business/pipeline/claim")) {
          claims += 1;
          if ("claim" in item && item.claim) return item.reply("shop@example.com");
        }
        if (url.includes("/api/business/email/send")) {
          sends += 1;
          return item.reply("shop@example.com");
        }
        return null;
      });
      await click("Send tracked message");
      await waitFor(() => {
        assert.match(document.body.textContent || "", item.text, item.name);
        assert.equal(sendControl().disabled, true, item.name);
      });
      const seenSends = sends;
      const seenClaims = claims;
      await click("Send tracked message");
      assert.equal(sends, seenSends, item.name);
      assert.equal(claims, seenClaims, item.name);
      const text = document.body.textContent || "";
      assert.equal(text.includes("Wait a moment before sending again"), false, item.name);
      assert.equal(text.includes("Please try again"), false, item.name);
      root.unmount();
    }
  });

  it("keeps another company open and restores the closed company on reselection", async () => {
    let sends = 0;
    const sentTo: string[] = [];
    handler = (url, init) => {
      if (url.includes("/api/business/search")) {
        return { body: { ok: true, results: [company("place-1", "North Shop", "shop@example.com"), company("place-2", "South Shop", "south@example.com")] } };
      }
      if (url.includes("/api/business/email/send")) {
        sends += 1;
        const payload = JSON.parse(String(init?.body || "{}")) as { to?: string };
        const email = String(payload.to || "");
        sentTo.push(email);
        if (email === "shop@example.com") {
          return { status: 409, body: { ok: false, error: "DELIVERY_UNRESOLVED" } };
        }
        return { body: trackedSend(email) };
      }
      return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
    };
    const root = await mount(BusinessFinder);
    await waitFor(() => assert.ok(button("Search")));
    const search = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("Search") && item.textContent?.includes("companies"));
    assert.ok(search);
    await act(async () => {
      search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => assert.ok(button("North Shop")));
    await click("North Shop");
    await waitFor(() => assert.equal(sendControl().disabled, false));
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The outcome is unknown\. Do not send again/);
      assert.equal(sendControl().disabled, true);
    });
    assert.deepEqual(sentTo, ["shop@example.com"]);
    await click("Send tracked message");
    assert.equal(sends, 1);

    await click("South Shop");
    await waitFor(() => {
      assert.equal(sendControl().disabled, false);
      assert.equal((document.body.textContent || "").includes("Do not send again"), false);
      assert.equal((document.body.textContent || "").includes("Wait a moment before sending again"), false);
    });
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /Autoaffi saved it in your history/);
      assert.equal(sendControl().disabled, true);
    });
    assert.deepEqual(sentTo, ["shop@example.com", "south@example.com"]);

    await click("North Shop");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /The outcome is unknown\. Do not send again/);
      assert.equal(sendControl().disabled, true);
      assert.equal((document.body.textContent || "").includes("Wait a moment before sending again"), false);
    });
    await click("Send tracked message");
    assert.equal(sends, 2);
    assert.deepEqual(sentTo, ["shop@example.com", "south@example.com"]);
    root.unmount();
  });

  it("leaves a subject validation error editable", async () => {
    let sends = 0;
    const root = await openSend((url) => {
      if (url.includes("/api/business/email/send")) {
        sends += 1;
        return { body: trackedSend("shop@example.com") };
      }
      return null;
    });
    const subject = [...document.querySelectorAll("input")].find((item) => item.value.includes("North Shop")) as HTMLInputElement | undefined;
    const message = document.querySelector("textarea") as HTMLTextAreaElement | null;
    assert.ok(subject);
    assert.ok(message);
    const subjectText = subject.value;
    await replaceField(subjectText, "   ");
    await click("Send tracked message");
    await waitFor(() => assert.match(document.body.textContent || "", /Please add a subject before sending/));
    assert.equal(sendControl().disabled, false);
    assert.equal(subject.disabled, false);
    assert.equal(message.disabled, false);
    assert.equal(sends, 0);
    await replaceField("   ", "A real subject");
    await click("Send tracked message");
    await waitFor(() => {
      assert.match(document.body.textContent || "", /Autoaffi saved it in your history/);
      assert.equal(sendControl().disabled, true);
    });
    assert.equal(sends, 1);
    root.unmount();
  });

  it("closes structured stop, reply, and network outcomes without another claim or send", async () => {
    const cases = [
      {
        name: "stop",
        text: /This company is stopped\. Do not send again/,
        reply: () => ({ status: 403, body: { ok: false, error: "STOP_HAS_PRIORITY" } }),
      },
      {
        name: "one-reply",
        text: /already sent to this company\. Do not send again/,
        reply: () => ({ status: 403, body: { ok: false, error: "ONE_REPLY_ALREADY_USED" } }),
      },
      {
        name: "network",
        text: /The outcome is unknown\. Do not send again/,
        reply: () => {
          throw new TypeError("Failed to fetch");
        },
      },
      {
        name: "server-exception",
        text: /The outcome is unknown\. Do not send again/,
        reply: () => ({ status: 500, body: { ok: false, error: "PIPELINE_LOOKUP_FAILED" } }),
      },
      {
        name: "gateway",
        text: /The outcome is unknown\. Do not send again/,
        reply: () => ({ status: 502, body: { ok: false, error: "BAD_GATEWAY" } }),
      },
    ];
    for (const item of cases) {
      let sends = 0;
      let claims = 0;
      const root = await openSend((url) => {
        if (url.includes("/api/business/pipeline/claim")) {
          claims += 1;
          return null;
        }
        if (url.includes("/api/business/email/send")) {
          sends += 1;
          return item.reply();
        }
        return null;
      });
      await click("Send tracked message");
      await waitFor(() => {
        assert.match(document.body.textContent || "", item.text, item.name);
        assert.equal(sendControl().disabled, true, item.name);
      });
      const seenSends = sends;
      const seenClaims = claims;
      await click("Send tracked message");
      assert.equal(sends, seenSends, item.name);
      assert.equal(claims, seenClaims, item.name);
      const text = document.body.textContent || "";
      assert.equal(text.includes("Please try again"), false, item.name);
      assert.equal(text.includes("Wait a moment before sending again"), false, item.name);
      root.unmount();
    }
  });

  async function searchTwoCompanies() {
    await waitFor(() => assert.ok(button("Search")));
    const search = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("Search") && item.textContent?.includes("companies"));
    assert.ok(search);
    await act(async () => {
      search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => assert.ok(button("North Shop")));
    await waitFor(() => assert.ok(button("South Shop")));
  }

  it("keeps company B clear while company A's send is still in flight", async () => {
    const outcomes = [
      {
        name: "confirmation",
        body: { status: 200, body: trackedSend("shop@example.com") },
        text: /Autoaffi saved it in your history/,
      },
      {
        name: "stop",
        body: { status: 403, body: { ok: false, error: "STOP_HAS_PRIORITY" } },
        text: /This company is stopped\. Do not send again/,
      },
    ];
    for (const outcome of outcomes) {
      let release: (value: { status?: number; body: Json }) => void = () => {};
      const gate = new Promise<{ status?: number; body: Json }>((resolve) => {
        release = resolve;
      });
      let sends = 0;
      let claims = 0;
      handler = (url) => {
        if (url.includes("/api/business/search")) {
          return { body: { ok: true, results: [company("place-1", "North Shop", "shop@example.com"), company("place-2", "South Shop", "south@example.com")] } };
        }
        if (url.includes("/api/business/pipeline/claim")) {
          claims += 1;
          return baseFetch(url) || { body: { ok: true } };
        }
        if (url.includes("/api/business/email/send")) {
          sends += 1;
          return gate;
        }
        return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
      };
      const root = await mount(BusinessFinder);
      await searchTwoCompanies();
      await click("North Shop");
      await waitFor(() => assert.equal(sendControl().disabled, false));
      await click("Send tracked message");
      await waitFor(() => {
        assert.equal(sends, 1, outcome.name);
        assert.match(document.body.textContent || "", /Processing/, outcome.name);
      });
      await click("South Shop");
      await waitFor(() => {
        const text = document.body.textContent || "";
        assert.equal(text.includes("Processing"), false, outcome.name);
        assert.equal(text.includes("Outreach logged"), false, outcome.name);
        assert.equal(text.includes("Do not send again"), false, outcome.name);
        assert.equal(text.includes("saved it in your history"), false, outcome.name);
        assert.match(text, /Another send is still in progress/, outcome.name);
        assert.equal(sendControl().disabled, true, outcome.name);
      });
      const seenSends = sends;
      const seenClaims = claims;
      await click("Send tracked message");
      assert.equal(sends, seenSends, outcome.name);
      assert.equal(claims, seenClaims, outcome.name);
      await act(async () => {
        release(outcome.body);
      });
      await waitFor(() => {
        const text = document.body.textContent || "";
        assert.equal(text.includes("Processing"), false, outcome.name);
        assert.equal(text.includes("Outreach logged"), false, outcome.name);
        assert.equal(text.includes("Do not send again"), false, outcome.name);
        assert.equal(text.includes("saved it in your history"), false, outcome.name);
        assert.equal(text.includes("Another send is still in progress"), false, outcome.name);
        assert.equal(sendControl().disabled, false, outcome.name);
      });
      await click("Send tracked message");
      await waitFor(() => assert.equal(sends, seenSends + 1, outcome.name));
      await click("North Shop");
      await waitFor(() => {
        assert.match(document.body.textContent || "", outcome.text, outcome.name);
        assert.equal(sendControl().disabled, true, outcome.name);
      });
      assert.equal(sends, seenSends + 1, outcome.name);
      root.unmount();
    }
  });

  function guidanceBody(cue: string): Json {
    return {
      ok: true,
      mode: "live",
      guidance: { found: true, summary: { personalizationPlaceholder: cue } },
    };
  }

  function holdGuidance() {
    const queue: Array<{ sourceId: string; release: (value: { status?: number; body: Json }) => void }> = [];
    return {
      queue,
      take(url: string, init?: RequestInit) {
        if (!url.includes("/api/business/outreach-guidance")) return null;
        const payload = JSON.parse(String(init?.body || "{}")) as { sourceId?: string };
        let release: (value: { status?: number; body: Json }) => void = () => {};
        const promise = new Promise<{ status?: number; body: Json }>((resolve) => {
          release = resolve;
        });
        queue.push({ sourceId: String(payload.sourceId || ""), release });
        return promise;
      },
    };
  }

  async function setOwnEmail(checked: boolean) {
    const input = [...document.querySelectorAll("input[type='checkbox']")].find((item) => item.parentElement?.textContent?.includes("I will write my own email")) as HTMLInputElement | undefined;
    assert.ok(input);
    if (input.checked !== checked) {
      await act(async () => {
        input.click();
      });
    }
    assert.equal(input.checked, checked);
  }

  function subjectInput() {
    const label = [...document.querySelectorAll("label")].find((item) => item.textContent?.trim() === "Subject");
    const input = label?.parentElement?.querySelector("input") as HTMLInputElement | null;
    assert.ok(input);
    return input;
  }

  function fieldValue(current: string) {
    const field = [...document.querySelectorAll("input, textarea")].find((item) => (item as HTMLInputElement).value === current) as HTMLInputElement | HTMLTextAreaElement | undefined;
    assert.ok(field, current);
    return field;
  }

  it("keeps the selected company's own draft when an older suggestion arrives", async () => {
    const cases = [
      {
        name: "success",
        reply: { status: 200, body: guidanceBody("the Company A oven") },
        leaked: "Quick idea for someone on the Company A team",
      },
      {
        name: "fallback",
        reply: { status: 500, body: { ok: false, error: "GUIDANCE_FAILED" } },
        leaked: "Quick idea for someone at Company A",
      },
    ];
    for (const item of cases) {
      const guidance = holdGuidance();
      const sent: Json[] = [];
      handler = (url, init) => {
        const held = guidance.take(url, init);
        if (held) return held;
        if (url.includes("/api/business/search")) {
          return {
            body: {
              ok: true,
              results: [
                company("company-a", "Company A", "ada@example.test"),
                company("company-b", "Company B", "other@example.test"),
              ],
            },
          };
        }
        if (url.includes("/api/business/email/send")) {
          sent.push(JSON.parse(String(init?.body || "{}")) as Json);
          const to = String((sent[sent.length - 1] as { to?: string }).to || "");
          return { body: trackedSend(to) };
        }
        return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
      };
      const root = await mount(BusinessFinder);
      await waitFor(() => assert.ok(button("Search")));
      const search = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Search") && entry.textContent?.includes("companies"));
      assert.ok(search);
      await act(async () => {
        search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => assert.ok(button("Company A")));
      await waitFor(() => assert.ok(button("Company B")));
      await click("Company A");
      await waitFor(() => assert.equal(guidance.queue.length, 1, item.name));
      await click("Company B");
      await waitFor(() => assert.equal(guidance.queue.length, 2, item.name));
      await act(async () => {
        guidance.queue[1].release({ status: 200, body: guidanceBody("the Company B counter") });
      });
      await waitFor(() => assert.ok(fieldValue("Quick idea for someone on the Company B team")));
      await setOwnEmail(true);
      await replaceField("Quick idea for someone on the Company B team", "B owns this subject");
      const body = document.querySelector("textarea") as HTMLTextAreaElement | null;
      assert.ok(body);
      await replaceField(body.value, "B owns this message.");
      await act(async () => {
        guidance.queue[0].release(item.reply);
      });
      await waitFor(() => {
        assert.equal(fieldValue("B owns this subject").value, "B owns this subject", item.name);
        assert.equal((document.querySelector("textarea") as HTMLTextAreaElement).value, "B owns this message.", item.name);
        assert.equal((document.body.textContent || "").includes(item.leaked), false, item.name);
      });
      await click("Send tracked message");
      await waitFor(() => assert.equal(sent.length, 1, item.name));
      assert.equal(sent[0].to, "other@example.test", item.name);
      assert.equal(sent[0].subject, "B owns this subject", item.name);
      assert.equal(sent[0].text, "B owns this message.", item.name);
      root.unmount();
    }
  });

  it("keeps an own draft when the same company's suggestion arrives late", async () => {
    const cases = [
      { name: "success", reply: { status: 200, body: guidanceBody("the late oven") } },
      { name: "fallback", reply: { status: 500, body: { ok: false, error: "GUIDANCE_FAILED" } } },
    ];
    for (const item of cases) {
      const guidance = holdGuidance();
      handler = (url, init) => guidance.take(url, init) || (url.includes("/api/business/search")
        ? { body: { ok: true, results: [company("company-a", "Company A", "ada@example.test")] } }
        : baseFetch(url) || { status: 404, body: { ok: false, error: url } });
      const root = await mount(BusinessFinder);
      await waitFor(() => assert.ok(button("Search")));
      const search = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Search") && entry.textContent?.includes("companies"));
      assert.ok(search);
      await act(async () => {
        search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => assert.ok(button("Company A")));
      await click("Company A");
      await waitFor(() => assert.match(document.body.textContent || "", /Loading suggested angle/));
      await setOwnEmail(true);
      const subject = subjectInput();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setter?.call(subject, "Own subject for Company A");
        subject.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      const area = document.querySelector("textarea") as HTMLTextAreaElement | null;
      assert.ok(area);
      const areaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
      await act(async () => {
        areaSetter?.call(area, "Own message for Company A.");
        area.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      await act(async () => {
        guidance.queue[0].release(item.reply);
      });
      await waitFor(() => {
        assert.equal(subject.value, "Own subject for Company A", item.name);
        assert.equal(area.value, "Own message for Company A.", item.name);
        assert.equal((document.body.textContent || "").includes("Loading suggested angle"), false, item.name);
      });
      root.unmount();
    }
  });

  it("applies only the latest suggestion when the first company response arrives last", async () => {
    const guidance = holdGuidance();
    handler = (url, init) => {
      const held = guidance.take(url, init);
      if (held) return held;
      if (url.includes("/api/business/search")) {
        return {
          body: {
            ok: true,
            results: [
              company("company-a", "Company A", "ada@example.test"),
              company("company-b", "Company B", "other@example.test"),
            ],
          },
        };
      }
      return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
    };
    const root = await mount(BusinessFinder);
    await waitFor(() => assert.ok(button("Search")));
    const search = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Search") && entry.textContent?.includes("companies"));
    assert.ok(search);
    await act(async () => {
      search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => assert.ok(button("Company A")));
    await click("Company A");
    await click("Company B");
    await waitFor(() => assert.match(document.body.textContent || "", /Loading suggested angle/));
    await click("Company A");
    await waitFor(() => assert.equal(guidance.queue.length, 3));
    await act(async () => {
      guidance.queue[0].release({ status: 200, body: guidanceBody("STALE_A") });
    });
    await waitFor(() => assert.match(document.body.textContent || "", /Loading suggested angle/));
    await act(async () => {
      guidance.queue[2].release({ status: 200, body: guidanceBody("LATEST_A") });
    });
    await waitFor(() => assert.match((document.querySelector("textarea") as HTMLTextAreaElement).value, /LATEST_A/));
    await act(async () => {
      guidance.queue[1].release({ status: 500, body: { ok: false, error: "GUIDANCE_FAILED" } });
    });
    await waitFor(() => {
      const text = (document.querySelector("textarea") as HTMLTextAreaElement).value;
      assert.match(text, /LATEST_A/);
      assert.equal(text.includes("STALE_A"), false);
      assert.equal(text.includes("Company B"), false);
      assert.equal((document.body.textContent || "").includes("Loading suggested angle"), false);
      assert.equal(fieldValue("Quick idea for someone on the Company A team").value, "Quick idea for someone on the Company A team");
    });
    root.unmount();
  });

  it("drops a suggestion that returns after a new search or a reset", async () => {
    const guidance = holdGuidance();
    const results = {
      body: {
        ok: true,
        results: [
          company("place-1", "North Shop", "shop@example.com"),
          company("place-2", "South Shop", "south@example.com"),
        ],
      },
    };
    handler = (url, init) => guidance.take(url, init)
      || (url.includes("/api/business/search") ? results : baseFetch(url) || { status: 404, body: { ok: false, error: url } });
    const root = await mount(BusinessFinder);
    await searchTwoCompanies();
    await click("South Shop");
    await waitFor(() => assert.equal(guidance.queue.length, 1));
    await act(async () => {
      guidance.queue[0].release({ status: 200, body: guidanceBody("the south counter") });
    });
    await waitFor(() => assert.ok(button("Refresh search")));
    await click("North Shop");
    await waitFor(() => assert.equal(guidance.queue.length, 2));
    await click("Refresh search");
    const search = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("Search") && item.textContent?.includes("companies"));
    assert.ok(search);
    await act(async () => {
      search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => assert.ok(button("South Shop")));
    await click("South Shop");
    await waitFor(() => assert.equal(guidance.queue.length, 3));
    await act(async () => {
      guidance.queue[1].release({ status: 200, body: guidanceBody("STALE_AFTER_RESET") });
    });
    await settle();
    await settle();
    const resetText = (document.querySelector("textarea") as HTMLTextAreaElement | null)?.value || "";
    assert.equal(resetText.includes("STALE_AFTER_RESET"), false);
    assert.match(document.body.textContent || "", /Loading suggested angle/);
    await act(async () => {
      search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => assert.ok(button("South Shop")));
    await click("South Shop");
    await waitFor(() => assert.equal(guidance.queue.length, 4));
    await act(async () => {
      guidance.queue[2].release({ status: 200, body: guidanceBody("STALE_AFTER_SEARCH") });
    });
    await settle();
    await settle();
    const searchText = (document.querySelector("textarea") as HTMLTextAreaElement | null)?.value || "";
    assert.equal(searchText.includes("STALE_AFTER_SEARCH"), false);
    await act(async () => {
      guidance.queue[3].release({ status: 200, body: guidanceBody("FRESH_SEARCH") });
    });
    await waitFor(() => assert.match((document.querySelector("textarea") as HTMLTextAreaElement).value, /FRESH_SEARCH/));
    root.unmount();
  });

  it("ends suggestion loading when a new search fails", async () => {
    const failures = [
      { name: "http", reply: () => ({ status: 500, body: { ok: false, error: "SEARCH_FAILED" } }) },
      { name: "network", reply: () => { throw new TypeError("Failed to fetch"); } },
    ];
    for (const item of failures) {
      const guidance = holdGuidance();
      let searches = 0;
      handler = (url, init) => {
        const held = guidance.take(url, init);
        if (held) return held;
        if (url.includes("/api/business/search")) {
          searches += 1;
          if (searches === 1) {
            return { body: { ok: true, results: [company("place-1", "North Shop", "shop@example.com"), company("place-2", "South Shop", "south@example.com")] } };
          }
          return item.reply();
        }
        return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
      };
      const root = await mount(BusinessFinder);
      await searchTwoCompanies();
      await click("North Shop");
      await waitFor(() => {
        assert.equal(guidance.queue.length, 1, item.name);
        assert.match(document.body.textContent || "", /Loading suggested angle/, item.name);
        assert.equal(subjectInput().disabled, true, item.name);
      });
      const search = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Search") && entry.textContent?.includes("companies"));
      assert.ok(search, item.name);
      await act(async () => {
        search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => {
        assert.equal((document.body.textContent || "").includes("Loading suggested angle"), false, item.name);
        assert.equal(subjectInput().disabled, false, item.name);
        assert.equal((document.querySelector("textarea") as HTMLTextAreaElement).disabled, false, item.name);
      });
      await act(async () => {
        guidance.queue[0].release({ status: 200, body: guidanceBody("STALE_AFTER_FAILED_SEARCH") });
      });
      await settle();
      await settle();
      const values = [...document.querySelectorAll("input, textarea")].map((entry) => (entry as HTMLInputElement).value);
      assert.equal(values.some((value) => value.includes("STALE_AFTER_FAILED_SEARCH")), false, item.name);
      assert.equal(subjectInput().disabled, false, item.name);
      root.unmount();
    }
  });

  it("keeps an own draft when a search fails while its suggestion is still loading", async () => {
    const failures = [
      { name: "http", reply: () => ({ status: 500, body: { ok: false, error: "SEARCH_FAILED" } }) },
      { name: "network", reply: () => { throw new TypeError("Failed to fetch"); } },
    ];
    for (const item of failures) {
      const guidance = holdGuidance();
      let searches = 0;
      handler = (url, init) => {
        const held = guidance.take(url, init);
        if (held) return held;
        if (url.includes("/api/business/search")) {
          searches += 1;
          if (searches === 1) return { body: { ok: true, results: [company("place-1", "North Shop", "shop@example.com")] } };
          return item.reply();
        }
        return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
      };
      const root = await mount(BusinessFinder);
      await waitFor(() => assert.ok(button("Search")));
      const search = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Search") && entry.textContent?.includes("companies"));
      assert.ok(search);
      await act(async () => {
        search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => assert.ok(button("North Shop")));
      await click("North Shop");
      await waitFor(() => assert.match(document.body.textContent || "", /Loading suggested angle/));
      await setOwnEmail(true);
      await replaceField(subjectInput().value, "Own subject during search");
      const area = document.querySelector("textarea") as HTMLTextAreaElement;
      await replaceField(area.value, "Own message during search.");
      await act(async () => {
        search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => assert.equal((document.body.textContent || "").includes("Loading suggested angle"), false, item.name));
      await act(async () => {
        guidance.queue[0].release({ status: 500, body: { ok: false, error: "GUIDANCE_FAILED" } });
      });
      await settle();
      await settle();
      assert.equal(subjectInput().value, "Own subject during search", item.name);
      assert.equal((document.querySelector("textarea") as HTMLTextAreaElement).value, "Own message during search.", item.name);
      assert.equal(subjectInput().disabled, false, item.name);
      root.unmount();
    }
  });

  it("lets a newer suggestion continue when an older one and a failed search finish later", async () => {
    const failures = [
      { name: "http", reply: { status: 500, body: { ok: false, error: "SEARCH_FAILED" } } },
      { name: "network", reply: null },
    ];
    for (const item of failures) {
      const guidance = holdGuidance();
      let searches = 0;
      let releaseSearch: (value: { status?: number; body: Json }) => void = () => {};
      let rejectSearch: (error: unknown) => void = () => {};
      handler = (url, init) => {
        const held = guidance.take(url, init);
        if (held) return held;
        if (url.includes("/api/business/search")) {
          searches += 1;
          if (searches === 1) {
            return { body: { ok: true, results: [company("place-1", "North Shop", "shop@example.com"), company("place-2", "South Shop", "south@example.com")] } };
          }
          return new Promise<{ status?: number; body: Json }>((resolve, reject) => {
            releaseSearch = resolve;
            rejectSearch = reject;
          });
        }
        return baseFetch(url) || { status: 404, body: { ok: false, error: url } };
      };
      const root = await mount(BusinessFinder);
      await searchTwoCompanies();
      await click("North Shop");
      await waitFor(() => assert.equal(guidance.queue.length, 1, item.name));
      const search = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Search") && entry.textContent?.includes("companies"));
      assert.ok(search);
      await act(async () => {
        search.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => assert.match(document.body.textContent || "", /Searching/, item.name));
      await click("South Shop");
      await waitFor(() => {
        assert.equal(guidance.queue.length, 2, item.name);
        assert.match(document.body.textContent || "", /Loading suggested angle/, item.name);
      });
      await act(async () => {
        guidance.queue[0].release({ status: 200, body: guidanceBody("STALE_NORTH") });
      });
      await settle();
      await settle();
      assert.match(document.body.textContent || "", /Loading suggested angle/, item.name);
      assert.equal(((document.querySelector("textarea") as HTMLTextAreaElement | null)?.value || "").includes("STALE_NORTH"), false, item.name);
      await act(async () => {
        if (item.reply) releaseSearch(item.reply);
        else rejectSearch(new TypeError("Failed to fetch"));
      });
      await settle();
      await settle();
      assert.match(document.body.textContent || "", /Loading suggested angle/, item.name);
      assert.equal(subjectInput().value.includes("North Shop"), false, item.name);
      await act(async () => {
        guidance.queue[1].release({ status: 200, body: guidanceBody("FRESH_SOUTH") });
      });
      await waitFor(() => {
        assert.equal((document.body.textContent || "").includes("Loading suggested angle"), false, item.name);
        assert.match((document.querySelector("textarea") as HTMLTextAreaElement).value, /FRESH_SOUTH/, item.name);
        assert.equal(subjectInput().disabled, false, item.name);
      });
      root.unmount();
    }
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
