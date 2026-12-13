export function canonicalExternalPart(input: string): string {
  return String(input || "")
    .replace(/^at:\/\//i, "")
    .replace(/^https?:\/\//i, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .slice(0, 180);
}

export function canonicalSignalExternalId(input: {
  source: "youtube" | "bluesky";
  uri?: string | null;
  videoId?: string | null;
  commentId?: string | null;
}): string {
  if (input.source === "bluesky") {
    return `bluesky_${canonicalExternalPart(input.uri || "")}`;
  }
  return `youtube_${input.videoId || ""}_${input.commentId || ""}`;
}

export const ENGINE_SOURCES = ["youtube", "bluesky"] as const;
export type EngineSource = (typeof ENGINE_SOURCES)[number];

export const OUTCOME_KINDS = [
  "prepared_reply",
  "sent_reply",
  "received_reply",
  "click",
  "verified_conversion",
] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

export type SpeakerRole = "asking" | "advising" | "other";
export type SourceState = "unknown" | "ok" | "empty" | "unavailable";
export type Freshness = "new_today" | "recent" | "old";

export type OfferRef = {
  id: string;
  title: string;
};

export type RawConversation = {
  id: string;
  source: string;
  sourceType?: string;
  externalId: string;
  quote: string;
  url: string | null;
  publishedAt: string | null;
  authorId: string | null;
  authorName: string | null;
  fixture?: boolean;
};

export type Opportunity = {
  id: string;
  source: string;
  sourceType: string;
  externalId: string;
  quote: string;
  url: string | null;
  publishedAt: string | null;
  authorId: string | null;
  authorName: string | null;
  role: SpeakerRole;
  roleLabel: string;
  offerId: string | null;
  offerTitle: string | null;
  why: string;
  action: string;
  priority: number;
  temperature: "hot" | "warm" | "cold";
  freshness: Freshness;
  draft: string;
  fixture: boolean;
};

export type SourceReport = {
  source: EngineSource | string;
  state: SourceState;
  message: string;
  fetchedAt: string | null;
};

const ASKING =
  /\b(need help|need advice|any advice|please help|looking for advice|could use some help|how do i|how can i|what should i|which platform|what platform|recommend a|recommend an|anyone know a good|any recommendations|where can i|i need|i'm looking|i am looking|i'm trying|i am trying)\b/i;

const ADVISING =
  /\b(i see folks|i see people|folks doing|people are using|people use|i recommend|i highly recommend|great alternative|is a great alternative|here are some|you could have|you should|recommendations reflect|today's recommendations|was shared to me|sharing this)\b/i;

const PERSONAL_ASK =
  /\b(we have been looking|we're looking|we are looking|i am looking|i'm looking|i need help|need help|how do i|what should i|my newsletter|my website|my blog|my audience)\b/i;

const FIRST_PERSON = /\b(i|i'm|i’ve|i've|my|we|our)\b/i;

const QUOTED_TO_ADVISE =
  /\b(question i get asked|i get asked|people ask me|someone asked me|i asked (our|my|the) community|here'?s what (you|they) said|the (number one|most common|biggest|first) question)\b/i;

export function stockholmDayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function speakerRole(text: string): SpeakerRole {
  const cleaned = String(text || "");
  if (QUOTED_TO_ADVISE.test(cleaned)) return "advising";
  const advising = ADVISING.test(cleaned) && !PERSONAL_ASK.test(cleaned);
  const asking = ASKING.test(cleaned);
  if (advising && !asking) return "advising";
  if (asking && !advising) return "asking";
  if (asking && advising) return PERSONAL_ASK.test(cleaned) ? "asking" : "advising";
  return "other";
}

export function matchOffer(quote: string, offers: OfferRef[]): OfferRef | null {
  const words = new Set(
    quote
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 3)
  );
  let best: { offer: OfferRef; score: number } | null = null;
  for (const offer of offers) {
    const titleWords = offer.title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 3);
    const score = titleWords.reduce((sum, word) => sum + (words.has(word) ? 1 : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { offer, score };
  }
  return best?.offer ?? null;
}

export function personalEvidence(corpus: string[], topic: string): boolean {
  const topicWords = topic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);
  if (!topicWords.length) return false;
  return corpus.some((entry) => {
    const text = String(entry || "");
    if (!FIRST_PERSON.test(text)) return false;
    const lower = text.toLowerCase();
    return topicWords.some((word) => lower.includes(word));
  });
}

export function draftReply(input: {
  quote: string;
  offerTitle: string | null;
  evidence: boolean;
}): string {
  const quote = input.quote.replace(/\s+/g, " ").trim().slice(0, 180);
  const offer = input.offerTitle
    ? ` ${input.offerTitle} matches the question, so it is worth mentioning.`
    : "";
  const experience = input.evidence ? " I have used this approach myself." : "";
  return `I saw your question: “${quote}”. A useful next step is to answer the question first and name one concrete option.${offer}${experience}`;
}

export function contactIdentity(input: {
  platform: string | null;
  authorId: string | null;
}): { platform: string; authorId: string } | null {
  const platform = String(input.platform || "").trim().toLowerCase();
  const authorId = String(input.authorId || "").trim().toLowerCase();
  if (!platform || !authorId) return null;
  return { platform, authorId };
}

export function findReusableContact<
  T extends { id?: string; meta?: Record<string, unknown> | null },
>(
  contacts: T[],
  identity: { platform: string; authorId: string }
): T | null {
  return (
    contacts.find((contact) => {
      const meta = contact.meta || {};
      return (
        String(meta.identity_platform || "").toLowerCase() === identity.platform &&
        String(meta.identity_author_id || "").toLowerCase() === identity.authorId
      );
    }) ?? null
  );
}

export function searchQueriesFromOffers(offers: OfferRef[]): string[] {
  return offers
    .map((offer) => offer.title.trim())
    .filter((title) => title.length > 2)
    .slice(0, 2);
}

function ageDays(publishedAt: string | null, now: Date): number | null {
  if (!publishedAt) return null;
  const time = new Date(publishedAt).getTime();
  if (!Number.isFinite(time)) return null;
  return (now.getTime() - time) / 86_400_000;
}

export function freshnessOf(publishedAt: string | null, now: Date): Freshness {
  const age = ageDays(publishedAt, now);
  if (age != null && age > 90) return "old";
  if (publishedAt && stockholmDayKey(new Date(publishedAt)) === stockholmDayKey(now)) {
    return "new_today";
  }
  return "recent";
}

export function buildOpportunity(input: {
  raw: RawConversation;
  offers: OfferRef[];
  evidenceCorpus?: string[];
  now: Date;
}): Opportunity | null {
  const role = speakerRole(input.raw.quote);
  if (role === "other") return null;
  const offer = matchOffer(input.raw.quote, input.offers);
  const evidence = personalEvidence(input.evidenceCorpus || [], offer?.title || input.raw.quote);
  let priority = role === "asking" ? 58 : 22;
  if (role === "asking" && offer) priority = 86;
  const freshness = freshnessOf(input.raw.publishedAt, input.now);
  if (freshness === "old") priority = Math.max(1, priority - 20);
  const roleLabel =
    role === "asking"
      ? "They are asking for a recommendation"
      : "They quote a question while giving advice";
  const why =
    role === "asking"
      ? offer
        ? `This person asks for a recommendation, and the wording matches your saved offer “${offer.title}”.`
        : "This person asks for a recommendation. None of your saved offers match the wording."
      : "This person is quoting the same kind of question in order to give advice, so they are not asking for a recommendation.";
  return {
    id: input.raw.id,
    source: input.raw.source,
    sourceType: input.raw.sourceType || input.raw.source,
    externalId: input.raw.externalId,
    quote: input.raw.quote,
    url: input.raw.url,
    publishedAt: input.raw.publishedAt,
    authorId: input.raw.authorId,
    authorName: input.raw.authorName,
    role,
    roleLabel,
    offerId: offer?.id ?? null,
    offerTitle: offer?.title ?? null,
    why,
    action: role === "asking" ? "Prepare a helpful reply" : "Read it, and do not treat it as a request",
    priority,
    temperature: priority >= 70 ? "hot" : priority >= 40 ? "warm" : "cold",
    freshness,
    draft: draftReply({
      quote: input.raw.quote,
      offerTitle: offer?.title ?? null,
      evidence,
    }),
    fixture: input.raw.fixture === true,
  };
}

export function dedupeOpportunities(items: Opportunity[]): Opportunity[] {
  const seen = new Set<string>();
  const result: Opportunity[] = [];
  const sorted = [...items].sort((a, b) => b.priority - a.priority);
  for (const item of sorted) {
    const key = `${item.source}:${item.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

export function summarizeOpportunities(items: Opportunity[], now: Date) {
  const today = stockholmDayKey(now);
  return {
    hot: items.filter((item) => item.temperature === "hot").length,
    warm: items.filter((item) => item.temperature === "warm").length,
    newToday: items.filter(
      (item) => item.publishedAt && stockholmDayKey(new Date(item.publishedAt)) === today
    ).length,
  };
}

export function mergeSourceResults(input: {
  youtube: { state: SourceState; message: string; items: RawConversation[] };
  bluesky: { state: SourceState; message: string; items: RawConversation[] };
  fetchedAt: string;
}): { reports: SourceReport[]; items: RawConversation[] } {
  return {
    reports: [
      {
        source: "youtube",
        state: input.youtube.state,
        message: input.youtube.message,
        fetchedAt: input.fetchedAt,
      },
      {
        source: "bluesky",
        state: input.bluesky.state,
        message: input.bluesky.message,
        fetchedAt: input.fetchedAt,
      },
    ],
    items: [...input.youtube.items, ...input.bluesky.items],
  };
}

export function comparisonLabel(input: {
  trackedConversions: number;
  baselineConversions: number;
  trackedAttempts: number;
  baselineAttempts: number;
}): string | null {
  if (input.trackedAttempts < 5 || input.baselineAttempts < 5) return null;
  if (input.baselineConversions < 1 || input.trackedConversions < 1) return null;
  const trackedRate = input.trackedConversions / input.trackedAttempts;
  const baselineRate = input.baselineConversions / input.baselineAttempts;
  if (!(baselineRate > 0) || !(trackedRate > baselineRate)) return null;
  const ratio = trackedRate / baselineRate;
  if (!Number.isFinite(ratio)) return null;
  return `${ratio.toFixed(1)} times better`;
}

export function clickDescription(input: { personId: string | null; count: number }): string {
  if (!input.personId) {
    return `${input.count} anonymous click${input.count === 1 ? "" : "s"} on this offer`;
  }
  return `This person clicked ${input.count} time${input.count === 1 ? "" : "s"}`;
}

export function appendOutcome<T extends { kind: OutcomeKind }>(
  events: T[],
  kind: OutcomeKind
): T[] {
  if (kind === "sent_reply" && !events.some((event) => event.kind === "prepared_reply")) {
    return events;
  }
  if (events.some((event) => event.kind === kind)) return events;
  return [...events, { kind } as T];
}
