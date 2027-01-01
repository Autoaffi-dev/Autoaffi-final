import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
const root = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

async function loadSession() {
  return import(pathToFileURL(path.join(root, "lib/dashboard/editorSession.ts")).href);
}

describe("package 1d kontroll 6 account switch", () => {
  it("lets only the latest session check control the lock", async () => {
    const session = await loadSession();
    assert.equal(session.sessionCheckIsCurrent(1, 2), false);
    assert.equal(session.sessionCheckIsCurrent(2, 2), true);
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx").replace(/\r\n/g, "\n");
    const drafts = read("app/login/dashboard/_components/MyDraftsList.tsx");
    assert.match(posts, /sessionCheckSeq/);
    assert.match(reels, /sessionCheckSeq/);
    assert.match(bar, /sessionCheckSeq/);
    assert.match(drafts, /sessionCheckSeq/);
    assert.match(posts, /if \(request !== sessionCheckSeq\.current\) return;/);
    assert.match(reels, /if \(request !== sessionCheckSeq\.current\) return;/);
  });

  it("discards a late search, vault list, or select after the account or edit changes", async () => {
    const session = await loadSession();
    assert.equal(session.requestStillOwned({
      requestAccount: "user-a",
      liveAccount: "user-b",
      requestSeq: 1,
      latestSeq: 1,
    }), false);
    assert.equal(session.requestStillOwned({
      requestAccount: "user-a",
      liveAccount: "user-a",
      requestSeq: 1,
      latestSeq: 2,
      requestDraftSeq: 4,
      latestDraftSeq: 4,
    }), false);
    assert.equal(session.requestStillOwned({
      requestAccount: "user-a",
      liveAccount: "user-a",
      requestSeq: 3,
      latestSeq: 3,
      requestDraftSeq: 4,
      latestDraftSeq: 5,
    }), false);
    assert.equal(session.requestStillOwned({
      requestAccount: "user-b",
      liveAccount: "user-b",
      requestSeq: 3,
      latestSeq: 3,
      requestDraftSeq: 5,
      latestDraftSeq: 5,
    }), true);
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    const select = read("app/api/offers/select/route.ts");
    assert.match(posts, /searchSeq !== productSearchSeq\.current/);
    assert.match(posts, /vaultSeq !== vaultLoadSeq\.current/);
    assert.match(posts, /liveAccount !== editorUserIdRef\.current/);
    assert.match(posts, /setManualLink\(""\)/);
    assert.match(reels, /searchSeq !== productSearchSeq\.current/);
    assert.match(reels, /liveAccount !== editorUserIdRef\.current/);
    assert.match(select, /EDITOR_SESSION_MISMATCH/);
    assert.match(select, /requireUserId\(req\)/);
    assert.doesNotMatch(select, /userId = editorUserId/);
  });

  it("clears the current next-step view when the same request sees a changed account", () => {
    const next = read("app/login/dashboard/_components/NextStepCard.tsx");
    assert.match(next, /if \(request !== generation\) return;/);
    assert.match(next, /if \(liveUserId !== userId\)/);
    assert.match(next, /setStep\(null\)/);
    assert.doesNotMatch(next, /if \(request !== generation \|\| liveUserId !== userId\) return;/);
  });
});

describe("package 1d kontroll 6 product identity", () => {
  it("does not let a search suggestion replace a saved draft product", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    assert.match(posts, /topResultStrong && !openDraftIdRef\.current/);
    assert.match(posts, /selectedProductId === product\.id && clickKey && confirmedChoiceRef\.current === clickKey/);
    assert.match(reels, /openDraftIdRef\.current \|\| intendedOfferIdRef\.current/);
    assert.match(reels, /productSearchSeq/);
  });
});

describe("package 1d kontroll 6 save conflict", () => {
  it("keeps the local version until the server confirms a replacement", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx").replace(/\r\n/g, "\n");
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    const route = read("app/api/dashboard/content-drafts/route.ts");
    assert.match(bar, /onConflictVersion/);
    assert.match(bar, /payload\?\.draft\?\.version/);
    assert.match(bar, /content-drafts\?id=/);
    assert.doesNotMatch(bar, /props\.onReplaceConfirmed\?\.\(\)/);
    assert.match(posts, /onConflictVersion/);
    assert.match(reels, /onConflictVersion/);
    assert.doesNotMatch(posts, /setOpenDraftVersion\(savedServerVersion\)/);
    assert.doesNotMatch(reels, /setOpenDraftVersion\(savedServerVersion\)/);
    assert.match(route, /DRAFT_VERSION_CONFLICT", draft:/);
    assert.match(bar, /setConflict\(false\);\n  \}, \[props\.draftId, props\.clientDraftKey, props\.editSessionId\]/);
  });
});

describe("package 1d kontroll 6 separate copy", () => {
  it("moves continued editing to the copy and clears a fully saved local row", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx").replace(/\r\n/g, "\n");
    assert.match(bar, /if \(asCopy && userId\)/);
    assert.match(bar, /draftId: savedDraft\.id/);
    assert.match(bar, /The separate copy is saved\. Your newer text is still here/);
    assert.match(bar, /clearOwnedUnsavedWork\(\{\n          userId,\n          channel: props\.channel,\n          draftId: props\.draftId \|\| null/);
  });
});
