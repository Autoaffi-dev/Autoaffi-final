import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("package 1d kontroll 7 account switch", () => {
  it("clears Reels link, files, funnel, and copy until the current choice is confirmed", () => {
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    assert.match(reels, /setSelectedProductResolvedLink\(""\)/);
    assert.match(reels, /setLastSyncedProductKey\(""\)/);
    assert.match(reels, /setImageFiles\(\[\]\)/);
    assert.match(reels, /setVideoFiles\(\[\]\)/);
    assert.match(reels, /setFunnelUrl\(""\)/);
    assert.match(reels, /loadSavedFunnelsForAccount/);
    assert.match(reels, /confirmedReelChoiceRef/);
    assert.match(reels, /liveBefore !== editorUserIdRef\.current/);
  });
});

describe("package 1d kontroll 7 product choice", () => {
  it("lets one pending choice own the click, retry, and search button", () => {
    const posts = read("app/login/dashboard/content-optimizer/posts/page.tsx");
    const reels = read("app/login/dashboard/content-optimizer/reels/page.tsx");
    const panels = read("components/reels/OfferPanels.tsx");
    assert.match(posts, /pendingChoiceKeyRef\.current === clickKey/);
    assert.match(posts, /confirmedChoiceRef\.current === clickKey/);
    assert.match(posts, /productSearchSeq/);
    assert.match(posts, /syncSelectedProductToOfferCenter\(selectedProduct\)/);
    assert.match(reels, /pendingReelChoiceRef\.current === syncKey/);
    assert.match(reels, /setOfferLookupStatus\("pending"\)/);
    assert.doesNotMatch(panels, /setSelectedProduct\(p\);\n                    generateAffiliateLinkForProduct/);
  });
});

describe("package 1d kontroll 7 conflict and copy", () => {
  it("clears the local conflict after a confirmed save and reuses one copy key", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx").replace(/\r\n/g, "\n");
    assert.match(bar, /setConflict\(false\);\n      if \(asCopy\)/);
    assert.match(bar, /pendingCopyKey/);
    assert.match(bar, /The copy result is unclear/);
    assert.match(bar, /if \(replaceConfirmed \|\| asCopy\) setConflict\(true\)/);
    assert.doesNotMatch(bar, /if \(!replaceConfirmed\) setConflict\(false\)/);
  });
});
