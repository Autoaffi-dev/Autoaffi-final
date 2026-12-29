import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { sameDraftRetry } from "./contentDrafts";
import { decideNextStep, buildDailyIdea } from "./nextStep";
import { stockholmWeekKey } from "./stockholmTime";
import { buildIsolatedAwinLink } from "../affiliate/awinIsolatedAdapter";
import { aliexpressSharedTrackingCannotAttribute, recordCjCommissionRows } from "../affiliate/isolatedSaleMatch";
import { ledgerTotalsByKind, reconcileLedger } from "../engines/payments/mega-engine-2-reconcile";
import { summarizeUserCost } from "../engines/mega-engine-3-cost";
import { assessSalon, privateDemoAnswer, SYNTHETIC_SALONS } from "../business-agent/pilot";
import { assessViralOriginal } from "./viralObservations";
import { localPilotEnabled } from "../catalog/localPilot";

const root = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("package 1d next reproducing checks", () => {
  it("does not treat a retry as identical when channel or offer state differs", () => {
    const existing = {
      id: "d1",
      user_id: "user-a",
      client_draft_key: "k1",
      channel: "posts" as const,
      hook: "Lunch",
      caption: "",
      body: "Body",
      offer_id: "offer-1",
      offer_link: "/go/offer/offer-1",
      offer_state: "attached" as const,
      version: 1,
      updated_at: "2026-12-23T00:00:00.000Z",
    };
    assert.equal(
      sameDraftRetry(existing, {
        userId: "user-a",
        clientDraftKey: "k1",
        channel: "reels",
        hook: "Lunch",
        caption: "",
        body: "Body",
        offerId: "offer-1",
        offerLink: "/go/offer/offer-1",
        offerOwned: true,
        offerSource: "own",
      }),
      false
    );
  });

  it("opens the saved draft in the editor for its own channel", () => {
    const step = decideNextStep({
      unsavedWork: false,
      offerCount: 1,
      savedDraftCount: 1,
      latestDraftId: "draft-reel",
      latestDraftTitle: "Reel lunch",
      latestDraftChannel: "reels",
      socialCount: 0,
      niche: "home workouts",
      audience: "busy parents",
    });
    assert.match(step.href, /content-optimizer\/reels\?draft=draft-reel/);
  });

  it("changes the daily idea when only the audience changes", () => {
    const parents = buildDailyIdea({
      niche: "home workouts",
      audience: "busy parents",
      offerTitle: "Band kit",
      offerId: "offer-1",
      offerSource: "own",
      dayKey: "2026-12-23",
    });
    const lifters = buildDailyIdea({
      niche: "home workouts",
      audience: "experienced lifters",
      offerTitle: "Band kit",
      offerId: "offer-1",
      offerSource: "own",
      dayKey: "2026-12-23",
    });
    assert.notEqual(parents.postAngle, lifters.postAngle);
    assert.match(parents.postAngle, /busy parents/);
    assert.match(lifters.postAngle, /experienced lifters/);
  });

  it("keeps a CJ offer out of the reel idea", () => {
    const idea = buildDailyIdea({
      niche: "home workouts",
      audience: "busy parents",
      offerTitle: "CJ product",
      offerId: "offer-cj",
      offerSource: "cj",
      dayKey: "2026-12-23",
    });
    assert.equal(idea.reelOfferId, null);
    assert.equal(idea.reelLinkPath, null);
  });

  it("uses the ISO week-year on 1 January 2027", () => {
    assert.equal(stockholmWeekKey(new Date("2027-01-01T12:00:00.000Z")), "2026-W53");
    assert.match(read("app/api/cron/dashboard-refresh/route.ts"), /stockholmWeekKey/);
  });

  it("gives a new draft its own key and does not reuse one session key", () => {
    const bar = read("app/login/dashboard/_components/SaveDraftBar.tsx");
    assert.match(bar, /New draft/);
    assert.doesNotMatch(bar, /autoaffi_client_draft_key_/);
    assert.match(bar, /expectedVersion/);
    assert.match(read("app/api/dashboard/content-drafts/route.ts"), /expectedVersion/);
  });

  it("keeps only the top Next step card", () => {
    assert.doesNotMatch(read("app/login/dashboard/_components/WeeklyFocus.tsx"), /NextStepCard/);
    assert.match(read("app/login/dashboard/page.tsx"), /<NextStepCard/);
  });

  it("does not show hidden suggestions when the hidden-id read fails", () => {
    const route = read("app/api/dashboard/discovery-catalog/route.ts");
    assert.match(route, /HIDDEN_READ_FAILED/);
    assert.doesNotMatch(route, /hidden\.error \? \[\]/);
  });

  it("filters QR leads by asset before the page limit", () => {
    const route = read("app/api/etsy/qr/lead/route.ts");
    assert.match(route, /asset_id/);
    assert.match(route, /searchParams\.get\("asset_id"\)/);
  });

  it("rejects partial returns that exceed the remaining sale and mixed currencies", () => {
    const rows = reconcileLedger([
      { eventId: "sale", userId: "user-a", kind: "own-link", amount: 100, currency: "USD", direction: "credit", eventType: "sale" },
      { eventId: "ret-1", userId: "user-a", kind: "own-link", amount: 60, currency: "USD", direction: "debit", eventType: "partial-return", relatedEventId: "sale" },
      { eventId: "ret-2", userId: "user-a", kind: "own-link", amount: 60, currency: "USD", direction: "debit", eventType: "partial-return", relatedEventId: "sale" },
      { eventId: "ret-b", userId: "user-b", kind: "own-link", amount: 10, currency: "USD", direction: "debit", eventType: "refund", relatedEventId: "sale" },
      { eventId: "eur", userId: "user-a", kind: "own-link", amount: 100, currency: "EUR", direction: "credit", eventType: "sale" },
    ]);
    assert.equal(rows[2].status, "conflict");
    assert.equal(rows[3].status, "conflict");
    const totals = ledgerTotalsByKind(rows);
    assert.equal(totals["own-link"], 40);
  });

  it("requires a verified Awin publisher and approved advertiser", () => {
    const loose = buildIsolatedAwinLink({
      advertiserId: "2",
      publisherId: "1",
      destinationUrl: "https://other.invalid/product",
      clickref: "ref-1",
    });
    assert.equal(loose.ok, false);
  });

  it("treats a changed CJ amount on the same commission id as a conflict", () => {
    const offers = [{ userId: "user-a", offerId: "offer-cj", subid: "sid-cj", network: "cj" as const }];
    const rows = recordCjCommissionRows([
      { orderId: "order-1", commissionId: "comm-1", kind: "sale", sid: "sid-cj", amount: 10 },
      { orderId: "order-1", commissionId: "comm-1", kind: "sale", sid: "sid-cj", amount: 12 },
      { orderId: "order-1", commissionId: "comm-2", kind: "correction", sid: "sid-cj", amount: -2 },
    ], offers);
    assert.equal(rows[1].status, "conflict");
    assert.equal(rows[2].status, "matched");
  });

  it("does not attribute a shared AliExpress tracking id even for one user", () => {
    assert.equal(aliexpressSharedTrackingCannotAttribute("shared", ["user-a"]), true);
  });

  it("does not add cost lines that use different units", () => {
    const cost = summarizeUserCost("user-a", [
      { id: "g1", userId: "user-a", kind: "generation", certainty: "measured", amount: 2, unit: "usd" },
      { id: "g2", userId: "user-a", kind: "generation", certainty: "measured", amount: 3, unit: "sek" },
    ]);
    assert.equal(cost.totalKnown, 2);
    assert.equal(cost.unknownCount, 1);
  });

  it("does not sell website and agent from a booking defect alone", () => {
    const salonB = SYNTHETIC_SALONS.find((salon) => salon.id === "salon-b");
    assert.ok(salonB);
    assert.equal(assessSalon(salonB, "2026-12-23T00:00:00.000Z").outcome, "manual-or-decline");
    const foreign = privateDemoAnswer("salon-a", "hours", { hours: "Salon B fixture hours: 09-17." }, "salon-b");
    assert.equal(foreign.handoff, true);
    assert.equal(foreign.answer.includes("Salon B"), false);
  });

  it("keeps the production catalog empty and rejects example hosts in production reads", () => {
    const production = JSON.parse(read("data/catalog/production.json")) as { items: unknown[] };
    assert.equal(production.items.length, 0);
    assert.match(read("lib/catalog/loadProductionCatalog.ts"), /example\.com/);
  });

  it("labels one observation as no trend and three as acceleration", () => {
    const one = assessViralOriginal({
      id: "one",
      title: "One",
      sourceName: "Synthetic",
      sourceUrl: "https://example.com/one",
      publishedAt: "2026-12-22T08:00:00.000Z",
      niche: "home workouts",
      audience: "busy parents",
      why: "One routine.",
      commentsOpen: true,
      deleted: false,
      observations: [{ observedAt: "2026-12-23T08:00:00.000Z", viewCount: 10 }],
    });
    const three = assessViralOriginal({
      id: "three",
      title: "Three",
      sourceName: "Synthetic",
      sourceUrl: "https://example.com/three",
      publishedAt: "2026-12-20T08:00:00.000Z",
      niche: "hair",
      audience: "salon owners",
      why: "One reminder.",
      commentsOpen: false,
      deleted: false,
      observations: [
        { observedAt: "2026-12-21T08:00:00.000Z", viewCount: 50 },
        { observedAt: "2026-12-22T08:00:00.000Z", viewCount: 70 },
        { observedAt: "2026-12-23T08:00:00.000Z", viewCount: 130 },
      ],
    });
    assert.equal(one.label, "no trend");
    assert.equal(three.label, "supported acceleration");
    assert.equal(localPilotEnabled(), process.env.AUTOAFFI_LOCAL_PILOT === "1" && process.env.NODE_ENV !== "production");
  });
});
