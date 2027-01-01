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

describe("package 1d kontroll 4 account workspace", () => {
  it("locks the open workspace when the session account changes or signs out", async () => {
    const session = await loadOptional("lib/dashboard/editorSession.ts");
    assert.equal(typeof session?.workspaceAccountState, "function");
    assert.equal(session.workspaceAccountState({ editorUserId: "user-a", sessionUserId: "user-a" }), "ready");
    assert.equal(session.workspaceAccountState({ editorUserId: "user-a", sessionUserId: "user-b" }), "locked");
    assert.equal(session.workspaceAccountState({ editorUserId: "user-a", sessionUserId: null }), "signed_out");
  });

  it("rejects a Settings save when editorUserId does not match the trusted session", () => {
    const route = read("app/api/profile-connect/brand/save/route.ts");
    assert.match(route, /editorUserId/);
    assert.match(route, /EDITOR_SESSION_MISMATCH/);
    assert.doesNotMatch(route, /user_id: body\.editorUserId|user_id: body\.userId/);
    const fields = read("app/login/dashboard/_components/BrandProfileFields.tsx");
    assert.match(fields, /workspaceAccountState|accountLocked|signed_out/);
  });

  it("hides the previous account workspace and blocks New draft while locked", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /accountLocked/);
    assert.match(bar, /startNewDraft/);
    assert.match(read("app/login/dashboard/content-optimizer/posts/page.tsx"), /workspaceAccountState|accountLocked/);
    assert.match(read("app/login/dashboard/content-optimizer/reels/page.tsx"), /workspaceAccountState|accountLocked/);
  });
});

describe("package 1d kontroll 4 saved draft reload", () => {
  it("does not clear a newer local edit just because the reopened server text matches the saved snapshot", async () => {
    const unsaved = await loadOptional("lib/dashboard/unsavedWork.ts");
    assert.equal(typeof unsaved?.shouldClearStaleUnsavedWork, "function");
    assert.equal(
      unsaved.shouldClearStaleUnsavedWork({
        savedSnapshot: "server-body",
        currentSnapshot: "server-body",
        storedSnapshot: "local-edit",
        storedDraftId: "draft-1",
        openDraftId: "draft-1",
        storedClientDraftKey: "key-1",
        openClientDraftKey: "key-1",
        userEditedBackToSaved: false,
      }),
      false
    );
    assert.equal(
      unsaved.shouldClearStaleUnsavedWork({
        savedSnapshot: "server-body",
        currentSnapshot: "server-body",
        storedSnapshot: "local-edit",
        storedDraftId: "draft-1",
        openDraftId: "draft-1",
        storedClientDraftKey: "key-1",
        openClientDraftKey: "key-1",
        userEditedBackToSaved: true,
      }),
      true
    );
  });

  it("reads owned local work even when a saved draft link is opened", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    assert.match(posts, /draftId[\s\S]{0,400}readOwnedUnsavedWork|readOwnedUnsavedWork[\s\S]{0,400}draftId/);
    assert.doesNotMatch(posts, /if \(!draftId && userId && !editorTouchedRef\.current\)/);
    assert.doesNotMatch(reels, /if \(!draftId && userId && !editorTouchedRef\.current\)/);
  });
});

describe("package 1d kontroll 4 posts idea and product", () => {
  it("starts a new draft identity when the customer opens a new idea", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const openIdea = posts.slice(posts.indexOf("Open the new idea") - 1400, posts.indexOf("Open the new idea") + 40);
    assert.match(openIdea, /setOpenDraftId\(null\)/);
    assert.match(openIdea, /setOpenDraftVersion\(null\)/);
    assert.match(openIdea, /bumpEditSession|setEditSessionId/);
    assert.doesNotMatch(posts, /key\.endsWith\("_posts"\)/);
  });

  it("ignores a late product selection after the open draft changes", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    assert.match(posts, /offerSelectSeq|selectionSeq|productChoiceSeq/);
    assert.match(posts, /draftLoadSeq/);
  });

  it("keeps an already saved product choice ready and clears a previous read error on New draft", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    assert.match(posts, /lastSyncedProductKey === syncKey/);
    assert.match(posts, /setOfferLookupStatus\("found"\)|setOfferLookupStatus\("none"\)/);
    const newDraft = posts.slice(posts.indexOf("onNewDraft"));
    assert.match(newDraft, /setOfferLookupStatus\("none"\)/);
  });
});

describe("package 1d kontroll 4 drafts pagination", () => {
  it("retries the same failed page instead of skipping ahead", async () => {
    const query = await loadOptional("lib/dashboard/draftListQuery.ts");
    assert.equal(typeof query?.nextDraftListOffset, "function");
    assert.equal(query.nextDraftListOffset({ currentOffset: 50, pageSize: 50, pageOk: false }), 50);
    assert.equal(query.nextDraftListOffset({ currentOffset: 50, pageSize: 50, pageOk: true }), 100);
    const list = read("app/login/dashboard/_components/MyDraftsList.tsx");
    assert.match(list, /nextDraftListOffset|retryOffset|failedOffset/);
  });
});
