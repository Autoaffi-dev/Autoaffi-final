import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { applyBrandProfilePatch } from "./brandProfilePatch";
import { prepareDraftWrite, sameDraftRetry } from "./contentDrafts";
import { decideNextStep, buildDailyIdea } from "./nextStep";
import { stockholmDayKey, stockholmWeekKey } from "./stockholmTime";
import { ideaLabel, visibleCatalogItems, type CatalogItem } from "../catalog/discoveryCatalog";
import { buildIsolatedAwinLink } from "../affiliate/awinIsolatedAdapter";
import { aliexpressSharedTrackingCannotAttribute, matchSimulatedSale, recordCjCommissionRows } from "../affiliate/isolatedSaleMatch";
import { draftListTitle, shouldAcceptSaveResponse } from "./draftSaveState";
import { ledgerTotalsByKind, reconcileLedger } from "../engines/payments/mega-engine-2-reconcile";
import { summarizeUserCost } from "../engines/mega-engine-3-cost";
import { assessSalon, privateDemoAnswer, SYNTHETIC_SALONS } from "../business-agent/pilot";

const root = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("package 1d customer path", () => {
  it("keeps unsaved work ahead of a new offer suggestion", () => {
    const step = decideNextStep({
      unsavedWork: true,
      offerCount: 0,
      savedDraftCount: 0,
      latestDraftId: null,
      socialCount: 0,
      niche: null,
    });
    assert.equal(step.id, "continue-unsaved");
    assert.equal(step.socialOptional, true);
  });

  it("does not require a social account to start a draft", () => {
    const step = decideNextStep({
      unsavedWork: false,
      offerCount: 1,
      savedDraftCount: 0,
      latestDraftId: null,
      socialCount: 0,
      niche: "hair",
    });
    assert.equal(step.id, "create-draft");
    assert.equal(step.socialOptional, true);
    const saved = decideNextStep({
      unsavedWork: false,
      offerCount: 1,
      savedDraftCount: 1,
      latestDraftId: "draft-9",
      latestDraftTitle: "Lunch hook",
      socialCount: 0,
      niche: "hair",
    });
    assert.equal(saved.title, "Continue your draft");
    assert.match(saved.reason, /Lunch hook/);
    assert.equal(shouldAcceptSaveResponse({ requestSeq: 1, latestSeq: 2, requestSnapshot: "a", currentSnapshot: "a" }), false);
    assert.equal(draftListTitle({ hook: "Lunch hook", caption: "", body: "Body" }), "Lunch hook");
  });

  it("shares one offer link between the post and the 15-second reel idea", () => {
    const idea = buildDailyIdea({
      niche: "hair",
      offerTitle: "Booking kit",
      offerId: "offer-1",
      dayKey: "2026-12-22",
    });
    assert.equal(idea.linkPath, "/go/offer/offer-1");
    assert.match(idea.reelAngle, /15-second/);
    assert.equal(idea.general, false);
  });

  it("keeps omitted brand fields and clears an explicit niche", () => {
    const existing = {
      user_id: "user-a",
      niche: "hair",
      audience: "salons",
      outcome: "bookings",
      locale: "sv",
      tone: "direct",
      updated_at: "2026-12-01T00:00:00.000Z",
    };
    const kept = applyBrandProfilePatch(existing, "user-a", { niche: "garden" }, "2026-12-22T00:00:00.000Z");
    assert.equal(kept.ok, true);
    if (kept.ok) {
      assert.equal(kept.profile.audience, "salons");
      assert.equal(kept.profile.outcome, "bookings");
      assert.equal(kept.profile.tone, "direct");
      assert.equal(kept.profile.niche, "garden");
    }
    const cleared = applyBrandProfilePatch(existing, "user-a", { niche: null }, "2026-12-22T00:00:00.000Z");
    assert.equal(cleared.ok && cleared.profile.niche, null);
    const foreign = applyBrandProfilePatch(existing, "user-b", { niche: "hair" }, "2026-12-22T00:00:00.000Z");
    assert.equal(foreign.ok, false);
    const created = applyBrandProfilePatch(null, "user-a", { niche: "hair" }, "2026-12-22T00:00:00.000Z");
    assert.equal(created.ok && created.profile.locale, "en");
    const audienceOnly = applyBrandProfilePatch(existing, "user-a", { audience: "studios" }, "2026-12-22T01:00:00.000Z");
    const nicheOnly = applyBrandProfilePatch(existing, "user-a", { niche: "garden" }, "2026-12-22T01:00:00.000Z");
    assert.equal(audienceOnly.ok && audienceOnly.profile.niche, "hair");
    assert.equal(nicheOnly.ok && nicheOnly.profile.audience, "salons");
  });

  it("keeps two niches apart across several Stockholm days", () => {
    const hair = buildDailyIdea({ niche: "hair", offerTitle: "Booking kit", offerId: "offer-1", dayKey: "2026-12-22" });
    const garden = buildDailyIdea({ niche: "garden", offerTitle: "Watering kit", offerId: "offer-2", dayKey: "2026-12-23" });
    assert.match(hair.postAngle, /hair/);
    assert.match(garden.reelAngle, /garden/);
    assert.notEqual(hair.dayKey, garden.dayKey);
    assert.equal(hair.linkPath, "/go/offer/offer-1");
    assert.equal(garden.linkPath, "/go/offer/offer-2");
  });

  it("blocks CJ reels and treats a missing offer as missing without dropping the id", () => {
    const blocked = prepareDraftWrite({
      userId: "user-a",
      clientDraftKey: "k1",
      channel: "reels",
      hook: "Hook",
      caption: "",
      body: "Body",
      offerId: "offer-cj",
      offerLink: "/go/offer/offer-cj",
      offerOwned: true,
      offerSource: "cj",
    });
    assert.equal(blocked.ok, false);
    const missing = prepareDraftWrite({
      userId: "user-a",
      clientDraftKey: "k1",
      channel: "posts",
      hook: "Hook",
      caption: "",
      body: "Body",
      offerId: "gone",
      offerLink: "/go/offer/gone",
      offerOwned: false,
      offerSource: null,
    });
    assert.equal(missing.ok && missing.offerState, "missing");
    assert.equal(
      sameDraftRetry(
        {
          id: "d1",
          user_id: "user-a",
          client_draft_key: "k1",
          channel: "posts",
          hook: "Hook",
          caption: "",
          body: "Body",
          offer_id: "gone",
          offer_link: "/go/offer/gone",
          offer_state: "missing",
          version: 1,
          updated_at: "2026-12-22T00:00:00.000Z",
        },
        {
          userId: "user-a",
          clientDraftKey: "k1",
          channel: "posts",
          hook: "Hook",
          caption: "",
          body: "Body",
          offerId: "gone",
          offerLink: "/go/offer/gone",
          offerOwned: false,
          offerSource: null,
        }
      ),
      true
    );
  });

  it("uses Stockholm calendar days around midnight, new year and summer time", () => {
    assert.equal(stockholmDayKey(new Date("2026-12-31T23:30:00.000Z")), "2027-01-01");
    assert.equal(stockholmDayKey(new Date("2026-06-15T22:30:00.000Z")), "2026-06-16");
    assert.equal(stockholmWeekKey(new Date("2026-01-01T00:30:00.000Z")), "2026-W01");
    assert.equal(stockholmWeekKey(new Date("2025-12-31T22:30:00.000Z")), "2026-W01");
  });
});

describe("package 1d catalog", () => {
  const synthetic = JSON.parse(read("data/catalog/synthetic-example.json")) as { items: CatalogItem[] };
  const production = JSON.parse(read("data/catalog/production.json")) as { source: string; items: CatalogItem[] };

  it("keeps the production catalog empty and separates synthetic rows", () => {
    assert.equal(production.source, "production");
    assert.equal(production.items.length, 0);
    assert.equal(read("lib/catalog/loadProductionCatalog.ts").includes("synthetic-example"), false);
  });

  it("filters two niches, hides expired and draft rows, and labels ideas without growth claims", () => {
    const nowIso = "2026-12-22T12:00:00.000Z";
    const hair = visibleCatalogItems(synthetic.items, { niche: "hair", hiddenIds: [], nowIso, kind: "viral_idea" });
    const garden = visibleCatalogItems(synthetic.items, { niche: "garden", hiddenIds: [], nowIso, kind: "viral_idea" });
    const none = visibleCatalogItems(synthetic.items, { niche: "bakery", hiddenIds: [], nowIso });
    assert.deepEqual(hair.map((item) => item.id), ["syn-hair-idea"]);
    assert.deepEqual(garden.map((item) => item.id), ["syn-garden-idea"]);
    assert.equal(none.length, 0);
    assert.equal(ideaLabel(hair[0]), "aktuell idé");
    const hidden = visibleCatalogItems(synthetic.items, { niche: "hair", hiddenIds: ["syn-hair-group"], nowIso, kind: "group" });
    assert.equal(hidden.length, 0);
    const otherAccount = visibleCatalogItems(synthetic.items, { niche: "hair", hiddenIds: [], nowIso, kind: "group" });
    assert.deepEqual(otherAccount.map((item) => item.id), ["syn-hair-group"]);
    assert.equal(visibleCatalogItems(synthetic.items, { niche: "hair", hiddenIds: [], nowIso }).some((item) => item.id === "syn-expired"), false);
    assert.equal(visibleCatalogItems(synthetic.items, { niche: "hair", hiddenIds: [], nowIso }).some((item) => item.id === "syn-draft"), false);
    const blocked = visibleCatalogItems([
      { ...synthetic.items[0], id: "bad-link", sourceUrl: "https://evil.example/idea" },
      { ...synthetic.items[0], id: "dup-a" },
      { ...synthetic.items[0], id: "dup-b" },
    ], { niche: "hair", hiddenIds: [], nowIso, kind: "viral_idea" });
    assert.deepEqual(blocked.map((item) => item.id), ["dup-a"]);
  });
});

describe("package 1d networks and engines", () => {
  it("closes placeholder Awin and CJ routes and keeps the isolated adapter strict", () => {
    assert.match(read("app/api/affiliate/awin/route.js"), /AWIN_PLACEHOLDER_CLOSED/);
    assert.match(read("app/api/affiliate/cj/route.js"), /CJ_PLACEHOLDER_CLOSED/);
    assert.doesNotMatch(read("app/api/affiliate/awin/route.js"), /XXX/);
    const conflict = buildIsolatedAwinLink({
      advertiserId: "123",
      publisherId: "456",
      destinationUrl: "https://example.com/product",
      clickref: "server-ref",
      existingClickref: "other-ref",
      expectedPublisherId: "456",
      approvedAdvertiserIds: ["123"],
    });
    assert.equal(conflict.ok, false);
    const built = buildIsolatedAwinLink({
      advertiserId: "123",
      publisherId: "456",
      destinationUrl: "https://example.com/product",
      clickref: "server-ref",
      expectedPublisherId: "456",
      approvedAdvertiserIds: ["123"],
    });
    assert.equal(built.ok, true);
    if (built.ok) {
      assert.match(built.affiliateLink, /awinmid=123/);
      assert.match(built.affiliateLink, /clickref=server-ref/);
      assert.notEqual(built.affiliateLink, "https://example.com/product");
    }
    const insecure = buildIsolatedAwinLink({
      advertiserId: "123",
      publisherId: "456",
      destinationUrl: "http://example.com/product",
      clickref: "server-ref",
      expectedPublisherId: "456",
      approvedAdvertiserIds: ["123"],
    });
    assert.equal(insecure.ok, false);
    const wrongAccount = buildIsolatedAwinLink({
      advertiserId: "123",
      publisherId: "456",
      destinationUrl: "https://example.com/product",
      clickref: "server-ref",
      expectedPublisherId: "3168916",
    });
    assert.equal(wrongAccount.ok, false);
    const wrongAdvertiser = buildIsolatedAwinLink({
      advertiserId: "999",
      publisherId: "3168916",
      destinationUrl: "https://example.com/product",
      clickref: "server-ref",
      expectedPublisherId: "3168916",
      approvedAdvertiserIds: ["123"],
    });
    assert.equal(wrongAdvertiser.ok, false);
  });

  it("matches a simulated sale, rejects a duplicate and leaves an unknown reference unmatched", () => {
    const offers = [{ userId: "user-a", offerId: "offer-1", subid: "sid-a", network: "warriorplus" as const }];
    const seen = new Set<string>();
    const sale = { eventId: "e1", network: "warriorplus" as const, subid: "sid-a", amount: 10, currency: "USD", kind: "sale" as const };
    assert.equal(matchSimulatedSale(sale, offers, seen).status, "matched");
    seen.add("e1");
    assert.equal(matchSimulatedSale(sale, offers, seen).status, "duplicate");
    assert.equal(matchSimulatedSale({ ...sale, eventId: "e2", subid: "missing" }, offers, seen).status, "unmatched");
    assert.equal(matchSimulatedSale({ ...sale, eventId: "e3", kind: "rebill" }, offers, seen).status, "matched");
    assert.equal(aliexpressSharedTrackingCannotAttribute("shared", ["user-a", "user-b"]), true);
    assert.equal(aliexpressSharedTrackingCannotAttribute("shared", ["user-a"]), true);
    const cjOffers = [{ userId: "user-a", offerId: "offer-cj", subid: "sid-cj", network: "cj" as const }];
    const correctionFirst = recordCjCommissionRows([
      { orderId: "order-1", commissionId: "comm-2", kind: "correction", sid: "sid-cj", amount: -2 },
      { orderId: "order-1", commissionId: "comm-1", kind: "sale", sid: "sid-cj", amount: 10 },
      { orderId: "order-1", commissionId: "comm-1", kind: "sale", sid: "sid-cj", amount: 10 },
      { orderId: "order-2", commissionId: "comm-3", kind: "renewal", sid: null, amount: 10 },
    ], cjOffers);
    assert.equal(correctionFirst[0].status, "matched");
    assert.equal(correctionFirst[1].status, "matched");
    assert.equal(correctionFirst[2].status, "duplicate");
    assert.equal(correctionFirst[3].status, "unmatched");
    assert.equal(correctionFirst[3].reason, "RENEWAL_REFERENCE_MISSING");
  });

  it("reconciles two customers and does not treat unknown cost as zero", () => {
    const rows = reconcileLedger([
      { eventId: "a", userId: "user-a", kind: "own-link", amount: 10, currency: "USD", direction: "credit" },
      { eventId: "a", userId: "user-a", kind: "own-link", amount: 10, currency: "USD", direction: "credit" },
      { eventId: "b", userId: "user-b", kind: "central-commission", amount: 4, currency: "EUR", direction: "credit" },
      { eventId: "c", userId: null, kind: "autoaffi-subscription", amount: 19, currency: "USD", direction: "credit" },
      { eventId: "b", userId: "user-b", kind: "central-commission", amount: 5, currency: "EUR", direction: "credit" },
    ]);
    assert.equal(rows[1].status, "duplicate");
    assert.equal(rows[3].status, "unmatched");
    assert.equal(rows[4].status, "conflict");
    const extra = reconcileLedger([
      { eventId: "sale-1", userId: "user-a", kind: "own-link", amount: 20, currency: "USD", direction: "credit", eventType: "sale" },
      { eventId: "ret-early", userId: "user-a", kind: "own-link", amount: 5, currency: "USD", direction: "debit", eventType: "partial-return", relatedEventId: "sale-2" },
      { eventId: "sale-2", userId: "user-a", kind: "own-link", amount: 20, currency: "USD", direction: "credit", eventType: "sale" },
      { eventId: "ret-1", userId: "user-a", kind: "own-link", amount: 5, currency: "USD", direction: "debit", eventType: "partial-return", relatedEventId: "sale-1" },
      { eventId: "fx-1", userId: "user-a", kind: "own-link", amount: 5, currency: "EUR", direction: "debit", eventType: "refund", relatedEventId: "sale-1" },
      { eventId: "ren-1", userId: "user-b", kind: "autoaffi-subscription", amount: 19, currency: "USD", direction: "credit", eventType: "renewal", reportKey: "sub-b-dec" },
      { eventId: "ren-2", userId: "user-b", kind: "autoaffi-subscription", amount: 19, currency: "USD", direction: "credit", eventType: "renewal", reportKey: "sub-b-dec" },
    ]);
    assert.equal(extra[1].status, "held");
    assert.equal(extra[1].reason, "REVERSE_ORDER");
    assert.equal(extra[3].status, "accepted");
    assert.equal(extra[4].reason, "OTHER_CURRENCY");
    assert.equal(extra[5].reason, "RENEWAL");
    assert.equal(extra[6].reason, "DOUBLE_REPORT");
    const totals = ledgerTotalsByKind(extra);
    assert.equal(totals["own-link"], 35);
    assert.equal(totals["autoaffi-subscription"], 19);
    assert.equal(totals["central-commission"], 0);
    const cost = summarizeUserCost("user-a", [
      { id: "g1", userId: "user-a", kind: "generation", certainty: "measured", amount: 2, unit: "usd" },
      { id: "g1", userId: "user-a", kind: "generation", certainty: "measured", amount: 2, unit: "usd" },
      { id: "r1", userId: "user-a", kind: "rendering", certainty: "unknown", amount: null, unit: "usd" },
      { id: "s1", userId: "user-b", kind: "storage", certainty: "assumed", amount: 9, unit: "usd" },
    ]);
    assert.equal(cost.measured, 2);
    assert.equal(cost.unknownCount, 1);
    assert.equal(cost.unknownTreatedAsZero, false);
    assert.equal(cost.totalKnown, 2);
  });

  it("keeps WarriorPlus session ownership and hop parameters in the confirmed adapter tests", () => {
    const route = read("app/api/affiliate/warriorplus/link/route.ts");
    assert.match(route, /requireUserId/);
    assert.match(route, /void body\?\.userId/);
    assert.match(read("lib/auth/privateBetaProductTruth.contract.test.ts"), /hop_sid/);
  });
});

describe("package 1d business agent pilot", () => {
  it("returns three outcomes and keeps two salons apart", () => {
    const results = SYNTHETIC_SALONS.map((salon) => assessSalon(salon, "2026-12-22T00:00:00.000Z"));
    assert.deepEqual(results.map((row) => row.outcome), ["agent-only", "manual-or-decline", "website-and-agent", "manual-or-decline"]);
    assert.match(results[3].uncertainty, /not proof/);
    const a = privateDemoAnswer("salon-a", "hours", { hours: "Salon A fixture hours: 10-18." });
    const b = privateDemoAnswer("salon-b", "hours", { hours: "Salon B fixture hours: 09-17." });
    assert.equal(a.answer.includes("Salon A"), true);
    assert.equal(b.answer.includes("Salon B"), true);
    assert.equal(privateDemoAnswer("salon-a", "parking", { hours: "Salon A fixture hours: 10-18." }).handoff, true);
  });
});

describe("package 1d visible fixes and gates", () => {
  it("removes the AI Coach track call and hardcoded user id", () => {
    const page = read("app/login/dashboard/ai-coach/page.tsx");
    assert.doesNotMatch(page, /AUTOAFFI-USER-ID-GENERATED-HERE/);
    assert.doesNotMatch(page, /\/api\/ai-coach\/track/);
    assert.match(page, /Copy full blueprint/);
  });

  it("protects pushes and catalog reads with the pro gate", () => {
    for (const rel of [
      "app/api/autoaffi-pushes/route.ts",
      "app/api/autoaffi-pushes/[id]/route.ts",
      "app/api/autoaffi-pushes/generate-unique/route.ts",
      "app/api/autoaffi-pushes/regenerate-day/route.ts",
      "app/api/dashboard/discovery-catalog/route.ts",
    ]) {
      assert.match(read(rel), /requireProDashboard/);
    }
  });

  it("fixes the listed customer-facing defects", () => {
    assert.match(read("app/login/dashboard/business-finder/page.tsx"), /\/login\/dashboard\/leads-hub/);
    assert.doesNotMatch(read("app/login/dashboard/recurring-autoaffi/page.tsx"), /\[https:\/\/www\.etsy\.com/);
    assert.doesNotMatch(read("app/lead/[token]/LeadCaptureClient.tsx"), /Mode: \{mode\}/);
    assert.doesNotMatch(read("app/api/dashboard/lead-engine/route.ts"), /debugUserId/);
    assert.match(read("app/login/dashboard/contact/_components/QrLeadsWidget.tsx"), /\/api\/etsy\/qr\/lead\?/);
    assert.doesNotMatch(read("app/login/dashboard/contact/_components/QrLeadsWidget.tsx"), /x-autoaffi-user-id/);
    assert.doesNotMatch(read("app/login/dashboard/pricing/page.tsx"), /MLGS/);
    assert.doesNotMatch(read("app/login/dashboard/contact/page.tsx"), /25th/);
    assert.match(read("app/login/dashboard/payouts/page.tsx"), /Payout tracking is not active/);
    assert.match(read("app/login/dashboard/_components/SaveDraftBar.tsx"), /Save for later/);
    assert.match(read("app/login/dashboard/_components/SaveDraftBar.tsx"), /latest\.current/);
    assert.match(read("app/login/dashboard/_components/MyDraftsList.tsx"), /autoaffi-drafts-changed/);
    assert.match(read("app/login/dashboard/_components/BrandProfileFields.tsx"), /What do you create content about/);
    assert.doesNotMatch(read("app/login/dashboard/pricing/page.tsx"), /customer binding/);
    assert.match(read("app/login/dashboard/pricing/page.tsx"), /\$9 \/ month/);
    assert.match(read("app/login/dashboard/content-optimizer/posts/page.tsx"), /editorTouchedRef/);
    assert.match(read("app/login/dashboard/viral-heads-up/page.tsx"), /offer=/);
    assert.doesNotMatch(read("app/login/dashboard/smart-suggestions/page.tsx"), /Verified people/);
    assert.match(read("db/review/package-1d-drafts-profile-catalog.sql"), /user_content_drafts/);
    assert.equal(fs.existsSync(path.join(root, "supabase/migrations/package-1d-drafts-profile-catalog.sql")), false);
  });
});
