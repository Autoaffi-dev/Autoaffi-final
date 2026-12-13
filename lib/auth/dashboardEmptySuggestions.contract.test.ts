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

  it("keeps one Smart Suggestions card and honest dashboard copy", () => {
    const dashboard = read("app/login/dashboard/page.tsx");
    const payments = read("app/login/dashboard/payments-integrations/page.tsx");
    const settings = read("app/login/dashboard/settings/page.tsx");
    const weekly = read("app/login/dashboard/_components/WeeklyFocus.tsx");
    const growth = read("app/login/dashboard/_components/GrowthPlan.tsx");
    const glance = read("app/login/dashboard/_components/AtAGlance.tsx");
    const leads = read("app/login/dashboard/_components/LeadOpportunityWorkspace.tsx");
    const leadCard = read("app/login/dashboard/_components/LeadEngineCard.tsx");
    const login = read("app/login/page.tsx");
    const offerList = read("app/api/affiliate/products/list/route.ts");

    const suggestionLinks = dashboard.match(/href="\/login\/dashboard\/smart-suggestions"/g) ?? [];
    assert.equal(suggestionLinks.length, 1);
    assert.doesNotMatch(dashboard, /Smart Suggestions List/);
    assert.match(dashboard, /Verified people, groups and pages for your niche appear here when they exist\./);
    assert.match(dashboard, /Verified trends for your niche appear here when they exist\./);
    assert.match(dashboard, /Payout tracking is not active/);
    assert.match(dashboard, /Your first 3 steps/);
    assert.match(dashboard, /\/api\/affiliate\/products\/list\?total=1/);
    assert.match(dashboard, /Tap to hear the welcome|onReplayWelcome/);
    assert.match(glance, /Add your first offer|nextAction/);
    assert.match(growth, /Generate your first content/);
    assert.doesNotMatch(growth, /steps completed/);
    assert.match(leads, /Lead Opportunity Engine/);
    assert.match(leadCard, /LeadOpportunityWorkspace/);
    assert.doesNotMatch(leadCard, /Analyze Lead/);
    assert.doesNotMatch(leads, />\s*Scan\s*</);
    assert.match(payments, /Example data/);
    assert.doesNotMatch(payments, /syncs balances daily/);
    assert.doesNotMatch(settings, /Preferences saved/);
    assert.match(settings, /not saved to your account/);
    assert.match(weekly, /Standard focus/);
    assert.match(weekly, /Copy Blueprint/);
    assert.match(login, /Continue with Google/);
    assert.match(login, /callbackUrl: "\/login\/dashboard"/);
    assert.match(login, /#050912/);
    assert.match(login, /#171005/);
    assert.match(login, /loginWave.module.css/);
    const wave = read("app/login/loginWave.module.css");
    assert.match(wave, /autoaffi-gold-current.webp/);
    assert.match(wave, /prefers-reduced-motion: no-preference/);
    assert.match(read("components/Navbar.tsx"), /BrandMark/);
    assert.match(read("components/Navbar.tsx"), /Log Out/);
    assert.match(read("components/Navbar.tsx"), /Open menu/);
    assert.doesNotMatch(read("app/login/dashboard/layout.tsx"), /<Navbar/);
    assert.doesNotMatch(read("components/Sidebar.tsx"), /bg-clip-text text-transparent">\s*Autoaffi/);
    assert.match(read("components/Sidebar.tsx"), /Affiliate Offers/);
    assert.match(read("components/Sidebar.tsx"), /smart-suggestions/);
    assert.match(read("components/Sidebar.tsx"), /payouts/);
    assert.doesNotMatch(read("app/login/dashboard/lead-detection/page.tsx"), /John Smith/);
    assert.match(read("app/api/cron/social-lead-refresh/route.ts"), /global_distribution_v5_best_of_day/);
    assert.match(read("app/api/cron/social-lead-refresh/route.ts"), /already_running/);
    assert.match(offerList, /searchParams\.get\("total"\) === "1"/);
    assert.match(offerList, /count: "exact"/);
    assert.match(offerList, /head: true/);
  });
});
