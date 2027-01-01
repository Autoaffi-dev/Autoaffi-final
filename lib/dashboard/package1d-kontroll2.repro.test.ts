import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { draftSnapshotKey, shouldAcceptSaveResponse } from "./draftSaveState";

const root = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

async function loadOptional(rel: string) {
  try {
    return await import(pathToFileURL(path.join(root, rel)).href);
  } catch {
    return null;
  }
}

const twin = {
  hook: "Twin hook",
  caption: "Twin caption",
  body: "Twin body",
  offerId: "11111111-1111-4111-8111-111111111111",
};

describe("package 1d kontroll 2 A1 draft identity", () => {
  it("rejects a late save reply from twin A after twin B is open, even with identical text", async () => {
    const snapshot = draftSnapshotKey(twin);
    const currentAccept = shouldAcceptSaveResponse({
      requestSeq: 1,
      latestSeq: 1,
      requestSnapshot: snapshot,
      currentSnapshot: snapshot,
    });
    const state = await loadOptional("lib/dashboard/draftSaveState.ts");
    assert.equal(typeof state?.shouldAcceptDraftResponse, "function", "save replies must be bound to draft identity");
    const accepted = state.shouldAcceptDraftResponse({
      requestSeq: 1,
      latestSeq: 1,
      requestSnapshot: snapshot,
      currentSnapshot: snapshot,
      requestIdentity: {
        userId: "user-a",
        channel: "posts",
        clientDraftKey: "twin-a",
        draftId: "draft-a",
        editSessionId: "session-a",
      },
      currentIdentity: {
        userId: "user-a",
        channel: "posts",
        clientDraftKey: "twin-b",
        draftId: "draft-b",
        editSessionId: "session-b",
      },
    });
    assert.equal(currentAccept, true);
    assert.equal(accepted, false);
  });

  it("rejects a late error reply after New draft or an account change", async () => {
    const snapshot = draftSnapshotKey(twin);
    const state = await loadOptional("lib/dashboard/draftSaveState.ts");
    assert.equal(typeof state?.shouldAcceptDraftResponse, "function");
    assert.equal(
      state.shouldAcceptDraftResponse({
        requestSeq: 1,
        latestSeq: 1,
        requestSnapshot: snapshot,
        currentSnapshot: snapshot,
        requestIdentity: {
          userId: "user-a",
          channel: "posts",
          clientDraftKey: "twin-a",
          draftId: "draft-a",
          editSessionId: "session-a",
        },
        currentIdentity: {
          userId: "user-a",
          channel: "posts",
          clientDraftKey: "draft-posts-new",
          draftId: null,
          editSessionId: "session-new",
        },
      }),
      false
    );
    assert.equal(
      state.shouldAcceptDraftResponse({
        requestSeq: 1,
        latestSeq: 1,
        requestSnapshot: snapshot,
        currentSnapshot: snapshot,
        requestIdentity: {
          userId: "user-a",
          channel: "reels",
          clientDraftKey: "twin-a",
          draftId: "draft-a",
          editSessionId: "session-a",
        },
        currentIdentity: {
          userId: "user-b",
          channel: "reels",
          clientDraftKey: "twin-a",
          draftId: "draft-a",
          editSessionId: "session-b",
        },
      }),
      false
    );
  });

  it("binds both editors to the open draft identity before applying a load or save", () => {
    for (const rel of [
      "app/login/dashboard/_components/SaveDraftBar.tsx",
      "app/login/dashboard/content-optimizer/posts/page.tsx",
      "app/login/dashboard/content-optimizer/reels/page.tsx",
    ]) {
      const source = read(rel);
      assert.match(source, /editSessionId/);
    }
    assert.match(read("app/login/dashboard/_components/SaveDraftBar.tsx"), /shouldAcceptDraftResponse/);
    assert.match(read("app/login/dashboard/content-optimizer/posts/page.tsx"), /draftLoadSeq/);
    assert.match(read("app/login/dashboard/content-optimizer/reels/page.tsx"), /draftLoadSeq/);
  });
});

describe("package 1d kontroll 2 A2 offer identity", () => {
  it("keeps an explicit no-offer choice when the vault list refreshes", async () => {
    const drafts = await loadOptional("lib/dashboard/contentDrafts.ts");
    assert.equal(typeof drafts?.nextOfferSelection, "function");
    assert.equal(
      drafts.nextOfferSelection({
        currentId: null,
        explicitNone: true,
        items: [
          { id: "offer-x", is_primary: true },
          { id: "offer-y", is_primary: false },
        ],
      }),
      null
    );
    assert.equal(
      drafts.nextOfferSelection({
        currentId: "offer-y",
        explicitNone: false,
        items: [
          { id: "offer-x", is_primary: true },
          { id: "offer-y", is_primary: false },
        ],
      }),
      "offer-y"
    );
  });

  it("keeps a historic link only for the same missing offer identity", async () => {
    const drafts = await loadOptional("lib/dashboard/contentDrafts.ts");
    assert.equal(typeof drafts?.resolveHistoricOfferLink, "function");
    assert.equal(
      drafts.resolveHistoricOfferLink({
        nextOfferId: "22222222-2222-4222-8222-222222222222",
        nextOfferState: "missing",
        existingOfferId: "11111111-1111-4111-8111-111111111111",
        existingOfferLink: "/go/offer/11111111-1111-4111-8111-111111111111",
      }),
      null
    );
    assert.equal(
      drafts.resolveHistoricOfferLink({
        nextOfferId: "11111111-1111-4111-8111-111111111111",
        nextOfferState: "missing",
        existingOfferId: "11111111-1111-4111-8111-111111111111",
        existingOfferLink: "/go/offer/11111111-1111-4111-8111-111111111111",
      }),
      "/go/offer/11111111-1111-4111-8111-111111111111"
    );
  });

  it("rejects a malformed offer id before a database read", async () => {
    const drafts = await loadOptional("lib/dashboard/contentDrafts.ts");
    assert.equal(typeof drafts?.isOfferUuid, "function");
    assert.equal(drafts.isOfferUuid("not-a-uuid"), false);
    assert.equal(drafts.isOfferUuid("11111111-1111-4111-8111-111111111111"), true);
    assert.match(read("app/api/dashboard/content-drafts/route.ts"), /INVALID_OFFER_ID/);
    assert.match(read("app/api/dashboard/content-drafts/route.ts"), /isOfferUuid/);
  });

  it("looks up the saved reel offer on Continue editing and keeps CJ blocked", () => {
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    const continueBlock = reels.slice(reels.indexOf("onContinue"));
    assert.match(continueBlock, /offer_id/);
    assert.match(continueBlock, /applyReelOffer|products\/list|lookupOwnedOffer/);
    assert.match(reels, /lookupOwnedOffer/);
    assert.match(read("app/login/dashboard/content-optimizer/posts/page.tsx"), /explicitNone|offerChoiceLocked|noOffer/);
    assert.match(read("app/api/affiliate/products/list/route.ts"), /searchParams\.get\("id"\)/);
  });
});

describe("package 1d kontroll 2 A3 unsaved work", () => {
  it("scopes local unsaved work to the signed-in account and channel", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.ownedUnsavedStorageKey, "function");
    assert.equal(unsaved.ownedUnsavedStorageKey("user-a", "posts"), "autoaffi_unsaved_work_user-a_posts");
    assert.notEqual(unsaved.ownedUnsavedStorageKey("user-a", "posts"), unsaved.ownedUnsavedStorageKey("user-b", "posts"));
    const store = new Map<string, string>([
      ["autoaffi_unsaved_work_posts", JSON.stringify({ channel: "posts", hook: "Account A secret", body: "A body" })],
      [unsaved.ownedUnsavedStorageKey("user-a", "posts"), JSON.stringify({
        userId: "user-a",
        channel: "posts",
        hook: "Owned A",
        caption: "",
        body: "Owned body",
        clientDraftKey: "k-a",
        draftId: null,
        version: null,
      })],
    ]);
    const asB = unsaved.readOwnedUnsavedWork({
      userId: "user-b",
      channel: "posts",
      read: (key: string) => store.get(key) ?? null,
    });
    assert.equal(asB, null);
    const asA = unsaved.readOwnedUnsavedWork({
      userId: "user-a",
      channel: "posts",
      read: (key: string) => store.get(key) ?? null,
    });
    assert.equal(asA?.hook, "Owned A");
    assert.equal(asA?.legacyUnknown, false);
  });

  it("does not treat an untouched default template as unsaved customer work", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.isUntouchedTemplate, "function");
    assert.equal(
      unsaved.isUntouchedTemplate({
        hook: "A practical tip about your niche",
        caption: "",
        body: "",
        customerEdited: false,
        customerChoseHook: false,
      }),
      true
    );
    assert.equal(
      unsaved.shouldPersistUnsavedWork({
        hook: "A practical tip about your niche",
        caption: "",
        body: "",
        customerEdited: false,
        customerChoseHook: false,
        savedSnapshot: "",
      }),
      false
    );
    assert.equal(
      unsaved.shouldPersistUnsavedWork({
        hook: "My short intro",
        caption: "",
        body: "",
        customerEdited: true,
        customerChoseHook: false,
        savedSnapshot: "",
      }),
      true
    );
  });

  it("reads owned local work before SaveDraftBar can clear storage", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /ownedUnsavedStorageKey|readOwnedUnsavedWork/);
    assert.match(read("app/login/dashboard/_components/NextStepCard.tsx"), /ownedUnsavedStorageKey|readOwnedUnsavedWork|userId/);
    assert.match(read("app/login/dashboard/content-optimizer/posts/page.tsx"), /readOwnedUnsavedWork/);
    assert.match(read("app/login/dashboard/content-optimizer/reels/page.tsx"), /readOwnedUnsavedWork/);
    assert.doesNotMatch(bar, /sessionStorage\.(setItem|removeItem|getItem)\(`\$\{UNSAVED_PREFIX\}/);
  });
});

describe("package 1d kontroll 2 A4 save during edit", () => {
  it("advances the saved version when the same draft is still open and later text stays unsaved", async () => {
    const requestSnapshot = draftSnapshotKey({ ...twin, body: "Original" });
    const currentSnapshot = draftSnapshotKey({ ...twin, body: "Typed during save" });
    assert.equal(
      shouldAcceptSaveResponse({
        requestSeq: 1,
        latestSeq: 1,
        requestSnapshot,
        currentSnapshot,
      }),
      false
    );
    const state = await loadOptional("lib/dashboard/draftSaveState.ts");
    assert.equal(typeof state?.shouldAdvanceSavedVersion, "function");
    const identity = {
      userId: "user-a",
      channel: "posts" as const,
      clientDraftKey: "draft-a",
      draftId: "id-a",
      editSessionId: "session-a",
    };
    assert.equal(
      state.shouldAdvanceSavedVersion({
        requestSeq: 1,
        latestSeq: 1,
        requestIdentity: identity,
        currentIdentity: identity,
      }),
      true
    );
  });

  it("keeps later Settings field edits when a save reply arrives", () => {
    const fields = read("app/login/dashboard/_components/BrandProfileFields.tsx");
    assert.match(fields, /nicheDirty|dirtyNiche|fieldDirty/);
    assert.match(fields, /audienceDirty|dirtyAudience|fieldDirty/);
    assert.doesNotMatch(fields, /setNiche\(savedNiche\);\s*setAudience\(savedAudience\);/);
  });
});

describe("package 1d kontroll 2 A5 drafts list", () => {
  it("asks the server for one channel before the page limit", async () => {
    const query = await loadOptional("lib/dashboard/draftListQuery.ts");
    assert.equal(typeof query?.draftListRequest, "function");
    assert.equal(
      query.draftListRequest({ channel: "posts", limit: 50, offset: 0 }),
      "/api/dashboard/content-drafts?channel=posts&limit=50&offset=0"
    );
    const route = read("app/api/dashboard/content-drafts/route.ts");
    assert.match(route, /searchParams\.get\("channel"\)/);
    assert.match(route, /order\("id"/);
    const list = read("app/login/dashboard/_components/MyDraftsList.tsx");
    assert.match(list, /channel=\$\{props\.channel\}|channel: props\.channel|draftListRequest/);
    assert.match(list, /Load more|offset/);
  });
});
