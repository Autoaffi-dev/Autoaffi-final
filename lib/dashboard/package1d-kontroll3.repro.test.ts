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

describe("package 1d kontroll 3 account binding", () => {
  it("stops a save when the open editor and the current session belong to different accounts", async () => {
    const session = await loadOptional("lib/dashboard/editorSession.ts");
    assert.equal(typeof session?.editorSessionAllowsWrite, "function", "editor writes must stay bound to the account that opened the editor");
    assert.equal(session.editorSessionAllowsWrite({ editorUserId: "user-a", sessionUserId: "user-a" }), true);
    assert.equal(session.editorSessionAllowsWrite({ editorUserId: "user-a", sessionUserId: "user-b" }), false);
    assert.equal(session.editorSessionAllowsWrite({ editorUserId: "user-a", sessionUserId: null }), false);
    assert.equal(session.editorSessionAllowsWrite({ editorUserId: null, sessionUserId: "user-b" }), false);
  });

  it("checks the editor account on the server without letting the client choose the owner", () => {
    const route = read("app/api/dashboard/content-drafts/route.ts");
    assert.match(route, /editorUserId/);
    assert.match(route, /EDITOR_SESSION_MISMATCH|EDITOR_ACCOUNT_MISMATCH/);
    assert.match(route, /user_id: userId/);
    assert.doesNotMatch(route, /user_id: body\.editorUserId|user_id: body\.userId/);
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /editorSessionAllowsWrite|readSessionUserId/);
    assert.match(bar, /editorUserId/);
  });

  it("offers legacy restore only when ownership can be proven", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.readLegacyUnsavedWork, "function");
    const store = new Map<string, string>();
    store.set("autoaffi_unsaved_work_posts", JSON.stringify({
      channel: "posts",
      hook: "Ownerless older text",
      caption: "",
      body: "Ownerless older text",
    }));
    assert.equal(
      unsaved.readLegacyUnsavedWork({
        userId: "user-b",
        channel: "posts",
        read: (key: string) => store.get(key) ?? null,
      }),
      null
    );
    store.set("autoaffi_unsaved_owner", "user-a");
    store.set("autoaffi_unsaved_work_posts", JSON.stringify({
      userId: "user-a",
      channel: "posts",
      hook: "A older text",
      caption: "",
      body: "A older text",
    }));
    assert.equal(
      unsaved.readLegacyUnsavedWork({
        userId: "user-b",
        channel: "posts",
        read: (key: string) => store.get(key) ?? null,
      }),
      null
    );
    assert.equal(
      unsaved.readLegacyUnsavedWork({
        userId: "user-a",
        channel: "posts",
        read: (key: string) => store.get(key) ?? null,
      })?.body,
      "A older text"
    );
  });
});

describe("package 1d kontroll 3 offer identity", () => {
  it("keeps the intended product while a lookup is pending or a text field changes", async () => {
    const offers = await loadOptional("lib/dashboard/offerSaveState.ts");
    assert.equal(typeof offers?.offerIdForSave, "function");
    assert.deepEqual(
      offers.offerIdForSave({
        intendedOfferId: "offer-4",
        loadedOfferId: "offer-2",
        lookupStatus: "pending",
      }),
      { ok: false, reason: "pending" }
    );
    assert.deepEqual(
      offers.offerIdForSave({
        intendedOfferId: "offer-9",
        loadedOfferId: "offer-9",
        lookupStatus: "found",
      }),
      { ok: true, offerId: "offer-9" }
    );
    assert.deepEqual(
      offers.offerIdForSave({
        intendedOfferId: "offer-13",
        loadedOfferId: null,
        lookupStatus: "read_error",
      }),
      { ok: false, reason: "read_error" }
    );
    assert.deepEqual(
      offers.offerIdForSave({
        intendedOfferId: null,
        loadedOfferId: null,
        lookupStatus: "none",
      }),
      { ok: true, offerId: null }
    );
  });

  it("does not drop a correct product reply just because the customer typed", () => {
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    assert.doesNotMatch(reels, /seq !== draftLoadSeq\.current \|\| editorTouchedRef\.current\) return;\n\s+if \(lookup\.status === "found"\)/);
    assert.doesNotMatch(posts, /seq !== draftLoadSeq\.current \|\| editorTouchedRef\.current\) return;\n\s+if \(lookup\.status === "found"\)/);
    assert.match(reels, /offerIdForSave|intendedOfferId|offerLookupStatus/);
    assert.match(posts, /offerIdForSave|intendedOfferId|offerLookupStatus/);
  });

  it("lets a confirmed Posts search choice replace an earlier no-product choice", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    assert.match(posts, /setSelectedSearchSavedOffer\(json\.saved\);[\s\S]{0,180}setExplicitNone\(false\)|setExplicitNone\(false\);[\s\S]{0,180}setSelectedSearchSavedOffer\(json\.saved\)/);
    assert.match(posts, /offerId=\{explicitNone \? null : selectedVaultOfferId \|\| selectedSearchSavedOffer\?\.id \|\| null\}/);
  });
});

describe("package 1d kontroll 3 save continue restore", () => {
  it("advances local draft id and version for the same in-progress draft", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.advanceOwnedUnsavedIdentity, "function");
    const next = unsaved.advanceOwnedUnsavedIdentity({
      current: {
        userId: "user-a",
        channel: "posts",
        hook: "Second plus more",
        caption: "",
        body: "Second plus more",
        offerId: null,
        clientDraftKey: "draft-second",
        draftId: null,
        version: null,
        legacyUnknown: false,
      },
      saved: { id: "draft-id-1", clientDraftKey: "draft-second", version: 1 },
      requestClientDraftKey: "draft-second",
    });
    assert.equal(next.draftId, "draft-id-1");
    assert.equal(next.version, 1);
    assert.equal(next.body, "Second plus more");
  });

  it("keeps newer text when a delayed reload reply arrives", async () => {
    const state = await loadOptional("lib/dashboard/draftSaveState.ts");
    assert.equal(typeof state?.shouldApplyReloadResponse, "function");
    assert.equal(
      state.shouldApplyReloadResponse({
        requestSeq: 1,
        latestSeq: 1,
        requestSnapshot: "saved",
        currentSnapshot: "typed after reload click",
        sameIdentity: true,
      }),
      false
    );
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /shouldApplyReloadResponse/);
  });

  it("clears only the stale local copy after the customer returns to the saved text", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.shouldClearStaleUnsavedWork, "function");
    assert.equal(
      unsaved.shouldClearStaleUnsavedWork({
        savedSnapshot: "saved-text",
        currentSnapshot: "saved-text",
        storedSnapshot: "unwanted change",
      }),
      true
    );
    assert.equal(
      unsaved.shouldClearStaleUnsavedWork({
        savedSnapshot: "saved-text",
        currentSnapshot: "newer text",
        storedSnapshot: "newer text",
      }),
      false
    );
  });

  it("sends only the cleared Settings field", () => {
    const fields = read("app/login/dashboard/_components/BrandProfileFields.tsx");
    assert.match(fields, /clear === "audience"/);
    assert.doesNotMatch(fields, /if \(clear === "audience" \|\| requestAudience !== saved\.current\.audience\) payload\.audience/);
    assert.match(fields, /payload\.audience = null/);
    assert.match(fields, /payload\.niche = null/);
    assert.match(fields, /clear === "none" && requestNiche !== saved\.current\.niche/);
    assert.match(fields, /clear === "none" && requestAudience !== saved\.current\.audience/);
  });
});

describe("package 1d kontroll 3 drafts list order", () => {
  it("ignores a stale page after the list reloads", async () => {
    const query = await loadOptional("lib/dashboard/draftListQuery.ts");
    assert.equal(typeof query?.shouldApplyDraftListResponse, "function");
    assert.equal(
      query.shouldApplyDraftListResponse({
        requestUserId: "user-a",
        currentUserId: "user-a",
        requestChannel: "posts",
        currentChannel: "posts",
        requestGeneration: 1,
        currentGeneration: 2,
        requestOffset: 50,
        currentOffset: 0,
      }),
      false
    );
    const list = read("app/login/dashboard/_components/MyDraftsList.tsx");
    assert.match(list, /shouldApplyDraftListResponse|listGeneration|reloadToken/);
  });
});

describe("package 1d kontroll 3 storage conflict", () => {
  it("does not call a denied insert a version conflict when no row exists", async () => {
    const drafts = await loadOptional("lib/dashboard/contentDrafts.ts");
    assert.equal(typeof drafts?.classifyDraftInsertFailure, "function");
    assert.equal(
      drafts.classifyDraftInsertFailure({
        insertFailed: true,
        racedDraft: null,
        sameRetry: false,
      }),
      "storage"
    );
    assert.equal(
      drafts.classifyDraftInsertFailure({
        insertFailed: true,
        racedDraft: { id: "row" },
        sameRetry: false,
      }),
      "conflict"
    );
    const route = read("app/api/dashboard/content-drafts/route.ts");
    assert.match(route, /classifyDraftInsertFailure|DRAFT_STORAGE_UNAVAILABLE/);
  });
});
