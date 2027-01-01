import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

async function loadOptional(rel: string) {
  try {
    return await import(pathToFileURL(path.join(root, rel)).href);
  } catch {
    return null;
  }
}

function memoryStore(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    read: (key: string) => store.get(key) ?? null,
    write: (key: string, value: string) => {
      store.set(key, value);
    },
    remove: (key: string) => {
      store.delete(key);
    },
  };
}

describe("package 1d kontroll 5 version conflict", () => {
  it("keeps the local base version and blocks save while the conflict is unresolved", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.unresolvedVersionConflictBlocksSave, "function");
    assert.equal(unsaved.unresolvedVersionConflictBlocksSave({ localVersion: 1, savedVersion: 2, conflictOpen: true }), true);
    assert.equal(unsaved.conflictSaveVersion({ localVersion: 1, savedVersion: 2, replaceConfirmed: false }), 1);
    assert.equal(unsaved.conflictSaveVersion({ localVersion: 1, savedVersion: 2, replaceConfirmed: true }), 2);
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /saveBlockedByConflict/);
    assert.match(bar, /Replace the newer saved version/);
    assert.match(bar, /Save as a separate copy/);
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    assert.match(posts, /setOpenDraftVersion\(unsaved\.version\)/);
    assert.match(reels, /setOpenDraftVersion\(unsaved\.version\)/);
    assert.match(posts, /applyDraftOffer\(unsaved\.offerId/);
    assert.match(reels, /applyReelOffer\(unsaved\.offerId/);
    assert.doesNotMatch(posts, /Saving will check the newer saved version/);
    assert.doesNotMatch(reels, /Saving will check the newer saved version/);
    assert.match(reels, /Reload the saved draft/);
  });

  it("does not auto-select the first vault offer while a saved draft is open", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    assert.match(posts, /openDraftIdRef\.current \|\| explicitNoneRef\.current/);
  });
});

describe("package 1d kontroll 5 separate local copies", () => {
  it("keeps two draft copies and clears only the saved draft", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.writeOwnedUnsavedWork, "function");
    const memory = memoryStore();
    unsaved.writeOwnedUnsavedWork({
      work: {
        userId: "user-a",
        channel: "posts",
        hook: "First local",
        caption: "",
        body: "First",
        offerId: null,
        clientDraftKey: "k-first",
        draftId: "draft-first",
        version: 1,
      },
      write: memory.write,
      read: memory.read,
    });
    unsaved.writeOwnedUnsavedWork({
      work: {
        userId: "user-a",
        channel: "posts",
        hook: "Second local",
        caption: "",
        body: "Second",
        offerId: null,
        clientDraftKey: "k-second",
        draftId: "draft-second",
        version: 1,
      },
      write: memory.write,
      read: memory.read,
    });
    assert.equal(unsaved.readOwnedUnsavedWorkForDraft({
      userId: "user-a",
      channel: "posts",
      draftId: "draft-first",
      read: memory.read,
    })?.hook, "First local");
    assert.equal(unsaved.listOwnedUnsavedWork({ userId: "user-a", channel: "posts", read: memory.read }).length, 2);
    unsaved.clearOwnedUnsavedWork({
      userId: "user-a",
      channel: "posts",
      draftId: "draft-second",
      clientDraftKey: "k-second",
      read: memory.read,
      remove: memory.remove,
      write: memory.write,
    });
    assert.equal(unsaved.readOwnedUnsavedWorkForDraft({
      userId: "user-a",
      channel: "posts",
      draftId: "draft-first",
      read: memory.read,
    })?.hook, "First local");
    assert.equal(unsaved.readOwnedUnsavedWorkForDraft({
      userId: "user-a",
      channel: "posts",
      draftId: "draft-second",
      read: memory.read,
    }), null);
    assert.equal(unsaved.readOwnedUnsavedWorkForDraft({
      userId: "user-b",
      channel: "posts",
      draftId: "draft-first",
      read: memory.read,
    }), null);
  });

  it("does not clear a newer local copy when an older save finishes", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    const memory = memoryStore();
    unsaved.writeOwnedUnsavedWork({
      work: {
        userId: "user-a",
        channel: "posts",
        hook: "Newer text",
        caption: "",
        body: "Newer",
        offerId: null,
        clientDraftKey: "k-open",
        draftId: null,
        version: null,
      },
      write: memory.write,
      read: memory.read,
    });
    const cleared = unsaved.clearOwnedUnsavedWork({
      userId: "user-a",
      channel: "posts",
      draftId: null,
      clientDraftKey: "k-open",
      expectedSnapshot: "Older\u0001\u0001Older\u0001",
      snapshotOf: (work: { hook: string; caption: string; body: string; offerId: string | null }) =>
        [work.hook, work.caption, work.body, work.offerId || ""].join("\u0001"),
      read: memory.read,
      remove: memory.remove,
      write: memory.write,
    });
    assert.equal(cleared, false);
    assert.equal(unsaved.readOwnedUnsavedWorkForDraft({
      userId: "user-a",
      channel: "posts",
      clientDraftKey: "k-open",
      read: memory.read,
    })?.hook, "Newer text");
  });

  it("compares restored local text with the last confirmed server snapshot", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /confirmedHook/);
    assert.match(bar, /confirmedBody/);
    assert.doesNotMatch(bar, /if \(props\.draftId\) savedSnapshot\.current = draftSnapshotKey\(props\)/);
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    assert.match(posts, /confirmedHook=\{confirmedDraft\.hook\}/);
    assert.match(reels, /confirmedBody=\{confirmedDraft\.body\}/);
  });
});

describe("package 1d kontroll 5 account view", () => {
  it("clears shared idea and next step when the account is unknown or changes", () => {
    const idea = read("app/login/dashboard/_components/SharedIdeaNote.tsx");
    const next = read("app/login/dashboard/_components/NextStepCard.tsx");
    assert.match(idea, /readSessionUserId/);
    assert.match(idea, /setIdea\(null\)/);
    assert.match(idea, /liveUserId !== userId/);
    assert.match(next, /if \(!userId\)/);
    assert.match(next, /setStep\(null\)/);
    assert.match(next, /liveUserId !== userId/);
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    assert.match(posts, /setKeywords\(""\)/);
    assert.match(posts, /setSelectedProductId\(null\)/);
  });
});

describe("package 1d kontroll 5 product choice", () => {
  it("invalidates a pending search choice when the vault, new draft, or account changes", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const vaultClick = posts.slice(posts.indexOf("selectedVaultOfferId === offer.id") , posts.indexOf("offer.title || \"Untitled offer\""));
    assert.match(vaultClick, /productChoiceSeq\.current \+= 1/);
    const newDraft = posts.slice(posts.indexOf("onNewDraft"));
    assert.match(newDraft, /setSelectedProductId\(null\)/);
    assert.match(posts, /selectedProductId === product\.id && clickKey && confirmedChoiceRef\.current === clickKey/);
  });

  it("restores kept unsaved text and clears only the discarded idea copy", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const keep = posts.slice(posts.indexOf("Keep the unsaved text") - 1600, posts.indexOf("Keep the unsaved text"));
    assert.match(keep, /setCustomHook\(unsaved\.hook/);
    assert.match(keep, /setOpenDraftVersion/);
    const openIdea = posts.slice(posts.indexOf("Open the new idea") - 2400, posts.indexOf("Open the new idea"));
    assert.match(openIdea, /clearOwnedUnsavedWork/);
    assert.match(openIdea, /expectedSnapshot/);
    assert.doesNotMatch(posts, /sessionStorage\.removeItem\(`autoaffi_unsaved_work_\$\{userId\}_posts`\)/);
  });
});
