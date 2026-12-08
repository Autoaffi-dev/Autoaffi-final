import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

function read(rel: string) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

const viralRel = "app/login/dashboard/viral-heads-up/page.tsx";
const suggestionsRel = "app/login/dashboard/smart-suggestions/page.tsx";

describe("dashboard empty trend and suggestion states", () => {
  it("shows the empty Viral Heads-Up state and no invented trends", () => {
    const page = read(viralRel);

    assert.match(page, /No verified trends yet\./);
    assert.doesNotMatch(page, /AI Side Hustles/);
    assert.doesNotMatch(page, /Work from home hacks/);
    assert.doesNotMatch(page, /Automation for creators/);
    assert.doesNotMatch(page, /Affiliate success stories/);
    assert.doesNotMatch(page, /\+(?:38|27|44|21)%/);
    assert.doesNotMatch(page, /Autoaffi scans/);
    assert.doesNotMatch(page, /notify you automatically/);
    assert.match(page, /href="\/login\/dashboard\/smart-suggestions"/);
    assert.doesNotMatch(page, /href="\/login\/dashboard\/network"/);
  });

  it("shows empty Smart Suggestions and no invented profiles or groups", () => {
    const page = read(suggestionsRel);

    assert.match(page, /No verified group suggestions yet\./);
    assert.match(page, /No verified suggestions yet\./);
    assert.doesNotMatch(page, /Affiliate Growth Circle/);
    assert.doesNotMatch(page, /@affiliatejourney/);
    assert.doesNotMatch(page, /@sidehustlehub/);
    assert.doesNotMatch(page, /5\.2K members/);
    assert.doesNotMatch(page, /mock data/i);
    assert.doesNotMatch(page, /analyzes your niche/);
    assert.doesNotMatch(page, /5–10 suggested profiles/);
    assert.doesNotMatch(page, /type="checkbox"/);
    assert.match(page, /href="\/login\/dashboard\/lead-detection"/);
  });
});
