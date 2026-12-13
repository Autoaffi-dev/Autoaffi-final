import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appendOutcome,
  buildOpportunity,
  clickDescription,
  comparisonLabel,
  contactIdentity,
  canonicalSignalExternalId,
  dedupeOpportunities,
  draftReply,
  findReusableContact,
  mergeSourceResults,
  personalEvidence,
  searchQueriesFromOffers,
  speakerRole,
  summarizeOpportunities,
  type RawConversation,
} from "./opportunityEngine.ts";

const now = new Date("2026-12-13T10:00:00.000Z");
const offers = [{ id: "offer-1", title: "Newsletter growth toolkit" }];

function raw(overrides: Partial<RawConversation>): RawConversation {
  return {
    id: "fixture-ask",
    source: "bluesky",
    sourceType: "bluesky_search_post",
    externalId: "at://fixture/ask",
    quote: "How do I grow my newsletter? Any recommendations?",
    url: "https://bsky.app/profile/fixture.example/post/ask",
    publishedAt: "2026-12-13T08:00:00.000Z",
    authorId: "did:plc:fixture",
    authorName: "fixture-author",
    fixture: true,
    ...overrides,
  };
}

describe("lead opportunity engine", () => {
  it("prioritises a real question that matches a saved offer over advice that quotes the question", () => {
    const asking = buildOpportunity({ raw: raw({}), offers, now });
    const advising = buildOpportunity({
      raw: raw({
        id: "fixture-advice",
        externalId: "at://fixture/advice",
        quote: "I see people talking about newsletters. I recommend writing every week. Today's recommendations are simple.",
        authorId: "did:plc:advisor",
      }),
      offers,
      now,
    });
    assert.ok(asking);
    assert.ok(advising);
    assert.equal(asking.fixture, true);
    assert.equal(asking.role, "asking");
    assert.equal(advising.role, "advising");
    assert.equal(asking.offerTitle, "Newsletter growth toolkit");
    assert.ok(asking.priority > advising.priority);
    assert.match(asking.why, /asks for a recommendation/);
    assert.match(advising.why, /give advice/);
    assert.equal(asking.temperature, "hot");
    const quoted = buildOpportunity({
      raw: raw({
        id: "fixture-quoted",
        externalId: "at://fixture/quoted",
        quote:
          'The number one question I get asked is "how do I grow my newsletter?" so I asked our community and here is what you said.',
      }),
      offers,
      now,
    });
    assert.equal(quoted?.role, "advising");
    assert.ok(asking.priority > (quoted?.priority || 0));
  });

  it("keeps a successful empty search distinct from an unavailable source and an old hit", () => {
    const merged = mergeSourceResults({
      youtube: { state: "unavailable", message: "YouTube search returned 403.", items: [] },
      bluesky: { state: "empty", message: "Search succeeded. No matching conversations.", items: [] },
      fetchedAt: now.toISOString(),
    });
    assert.equal(merged.items.length, 0);
    assert.equal(merged.reports[0].state, "unavailable");
    assert.equal(merged.reports[1].state, "empty");

    const old = buildOpportunity({
      raw: raw({ publishedAt: "2026-01-01T00:00:00.000Z", externalId: "old" }),
      offers,
      now,
    });
    assert.equal(old?.freshness, "old");
    const summary = summarizeOpportunities([old!], now);
    assert.equal(summary.newToday, 0);
  });

  it("preserves hits from the source that worked", () => {
    const merged = mergeSourceResults({
      youtube: { state: "unavailable", message: "YouTube could not be reached.", items: [] },
      bluesky: { state: "ok", message: "Fetched.", items: [raw({})] },
      fetchedAt: now.toISOString(),
    });
    assert.equal(merged.items.length, 1);
    assert.equal(merged.items[0].source, "bluesky");
  });

  it("does not claim personal experience without evidence, and keeps outcomes apart", () => {
    const draft = draftReply({ quote: "How do I grow my newsletter?", offerTitle: "Newsletter growth toolkit", evidence: false });
    assert.doesNotMatch(draft, /myself/);
    assert.match(draft, /Newsletter growth toolkit/);
    assert.equal(personalEvidence(["A general tip about posting."], "Newsletter growth toolkit"), false);
    assert.equal(personalEvidence(["I use the newsletter growth toolkit with my list."], "Newsletter growth toolkit"), true);

    const prepared = appendOutcome([], "prepared_reply");
    const sentTooSoon = appendOutcome([], "sent_reply");
    const sent = appendOutcome(prepared, "sent_reply");
    assert.deepEqual(sentTooSoon, []);
    assert.deepEqual(sent.map((event) => event.kind), ["prepared_reply", "sent_reply"]);
    assert.equal(comparisonLabel({ trackedConversions: 1, baselineConversions: 0, trackedAttempts: 5, baselineAttempts: 5 }), null);
    assert.equal(
      comparisonLabel({ trackedConversions: 8, baselineConversions: 2, trackedAttempts: 10, baselineAttempts: 10 }),
      "4.0 times better"
    );
  });

  it("reuses a contact only when platform and author id both match", () => {
    const youtube = contactIdentity({ platform: "YouTube", authorId: "channel-1" });
    const bluesky = contactIdentity({ platform: "bluesky", authorId: "channel-1" });
    assert.ok(youtube);
    assert.notEqual(youtube.platform, bluesky?.platform);
    const contacts = [{ id: "c1", meta: { identity_platform: "youtube", identity_author_id: "channel-1" } }];
    assert.equal(findReusableContact(contacts, youtube)?.id, "c1");
    assert.equal(findReusableContact(contacts, bluesky!), null);
  });

  it("describes anonymous clicks at offer level and dedupes the same conversation", () => {
    assert.match(clickDescription({ personId: null, count: 2 }), /anonymous/);
    assert.match(clickDescription({ personId: "person-1", count: 2 }), /This person clicked 2/);
    const first = buildOpportunity({ raw: raw({}), offers, now })!;
    const duplicate = buildOpportunity({ raw: raw({ id: "other-row" }), offers, now })!;
    assert.equal(dedupeOpportunities([first, duplicate]).length, 1);
    assert.deepEqual(searchQueriesFromOffers(offers), ["Newsletter growth toolkit"]);
    assert.equal(
      canonicalSignalExternalId({
        source: "bluesky",
        uri: "at://did:plc:abc/app.bsky.feed.post/xyz",
      }),
      "bluesky_did_plc_abc_app_bsky_feed_post_xyz"
    );
    assert.equal(
      canonicalSignalExternalId({
        source: "youtube",
        videoId: "video1",
        commentId: "comment1",
      }),
      "youtube_video1_comment1"
    );
    assert.equal(speakerRole("How do I start?"), "asking");
    assert.equal(speakerRole("Erotic ecology (?) and a party this week."), "other");
  });
});
