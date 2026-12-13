import { NextResponse } from "next/server";
import { tryRequireUserId } from "@/lib/auth/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getValidAccessToken } from "@/lib/socialTokens";
import { collectForOffers, collectOwnYouTubeComments } from "@/lib/leads/collectPublic";
import {
  appendOutcome,
  buildOpportunity,
  clickDescription,
  comparisonLabel,
  dedupeOpportunities,
  searchQueriesFromOffers,
  summarizeOpportunities,
  type OfferRef,
  type Opportunity,
  type OutcomeKind,
  type RawConversation,
  type SourceReport,
} from "@/lib/leads/opportunityEngine";
import { acquireRefreshLock, releaseRefreshLock } from "@/lib/leads/refreshLock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_EXTERNAL_ID = "autoaffi:opportunity-status";
const PUBLIC_TYPES = new Set(["youtube_public_comment", "bluesky_search_post", "youtube_comment", "bluesky"]);

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status });
}

async function loadOffers(userId: string): Promise<OfferRef[]> {
  const { data, error } = await supabaseAdmin
    .from("user_offers")
    .select("id,title")
    .eq("user_id", userId)
    .limit(20);
  if (error) throw new Error(error.message);
  return (data || [])
    .map((row: any) => ({ id: String(row.id), title: String(row.title || "").trim() }))
    .filter((offer: OfferRef) => offer.title);
}

function rowToRaw(row: any): RawConversation {
  return {
    id: String(row.id),
    source: String(row.source_platform || row.source || ""),
    sourceType: String(row.source_type || row.source || ""),
    externalId: String(row.external_id || row.id),
    quote: String(row.source_text || row.snippet || ""),
    url: row.source_url || null,
    publishedAt: row.raw?.publishedAt || row.created_at || null,
    authorId: row.raw?.authorId || row.source_username || null,
    authorName: row.source_username || row.author_hint || null,
    fixture: row.raw?.fixture === true,
  };
}

function withStoredDraft(item: Opportunity, raw: any): Opportunity {
  const draft = raw?.opportunity?.draft;
  if (typeof draft === "string" && draft.trim()) return { ...item, draft };
  return item;
}

async function readWorkspace(userId: string) {
  const now = new Date();
  const [offers, signalsResult, statusResult, clicksResult, qrResult, repliesResult, conversionResult] =
    await Promise.all([
      loadOffers(userId),
      supabaseAdmin
        .from("lead_signals")
        .select(
          "id,user_id,source,source_platform,source_type,external_id,source_url,snippet,source_text,source_username,author_hint,created_at,raw"
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(80),
      supabaseAdmin
        .from("lead_signals")
        .select("raw,updated_at")
        .eq("user_id", userId)
        .eq("external_id", STATUS_EXTERNAL_ID)
        .maybeSingle(),
      supabaseAdmin
        .from("offer_click_events")
        .select("id,offer_id,title,clicked_at")
        .eq("user_id", userId)
        .order("clicked_at", { ascending: false })
        .limit(100),
      supabaseAdmin
        .from("qr_leads")
        .select("id,name,email,message,ts")
        .eq("user_id", userId)
        .order("ts", { ascending: false })
        .limit(20),
      supabaseAdmin
        .from("business_events")
        .select("id,event_type,meta,created_at")
        .eq("user_id", userId)
        .eq("event_type", "reply")
        .order("created_at", { ascending: false })
        .limit(20),
      supabaseAdmin
        .from("affiliate_inbound_events")
        .select("id,event_type,is_test,match_status")
        .eq("matched_owner_id", userId)
        .eq("is_test", false)
        .eq("match_status", "matched")
        .limit(50),
    ]);

  if (signalsResult.error) throw new Error(signalsResult.error.message);

  const rows = (signalsResult.data || []).filter(
    (row: any) => row.external_id !== STATUS_EXTERNAL_ID && row.user_id === userId
  );
  const opportunities = dedupeOpportunities(
    rows
      .filter((row: any) => PUBLIC_TYPES.has(String(row.source_type || row.source || "")))
      .map((row: any) => {
        const built = buildOpportunity({ raw: rowToRaw(row), offers, now });
        return built ? withStoredDraft(built, row.raw) : null;
      })
      .filter(Boolean) as Opportunity[]
  );

  const statusRaw = statusResult.data?.raw || {};
  const reports = (statusRaw.reports || []) as SourceReport[];
  const ownChannel = (statusRaw.ownChannel || {
    source: "youtube-channel",
    state: "unknown",
    message: "Not fetched yet.",
    fetchedAt: null,
  }) as SourceReport;

  const clickGroups = new Map<string, { offerId: string; title: string; count: number }>();
  if (!clicksResult.error) {
    for (const row of clicksResult.data || []) {
      const offerId = String(row.offer_id || "");
      const current = clickGroups.get(offerId) || {
        offerId,
        title: String(row.title || "Offer"),
        count: 0,
      };
      current.count += 1;
      clickGroups.set(offerId, current);
    }
  }

  const clicks = [...clickGroups.values()].map((group) => ({
    ...group,
    description: clickDescription({ personId: null, count: group.count }),
  }));

  const engaged = [
    ...rows
      .filter((row: any) => row.source_type === "youtube_own_comment")
      .map((row: any) => ({
        id: String(row.id),
        kind: "channel_comment",
        source: "youtube",
        platform: "youtube",
        authorId: row.raw?.authorId || row.source_username || null,
        title: row.source_username || "YouTube comment",
        detail: row.source_text || row.snippet || "",
        url: row.source_url || null,
        at: row.raw?.publishedAt || row.created_at || null,
        leadId: String(row.id),
      })),
    ...(!qrResult.error
      ? (qrResult.data || []).map((row: any) => ({
          id: String(row.id),
          kind: "qr_form",
          source: "qr",
          platform: "email",
          authorId: row.email || null,
          title: row.name || row.email || "QR form",
          detail: row.message || "Form submitted",
          url: null,
          at: row.ts || null,
          leadId: `qr-leads:${row.id}`,
        }))
      : []),
    ...(!repliesResult.error
      ? (repliesResult.data || []).map((row: any) => ({
          id: String(row.id),
          kind: "received_reply",
          source: "email",
          platform: "email",
          authorId: row.meta?.fromEmail || null,
          title: row.meta?.fromEmail || "Inbox reply",
          detail: row.meta?.snippet || row.meta?.subject || "Reply received",
          url: null,
          at: row.created_at || null,
          leadId: null,
        }))
      : []),
  ];

  const outcomeCounts = { prepared_reply: 0, sent_reply: 0, received_reply: 0, click: clicks.reduce((sum, item) => sum + item.count, 0), verified_conversion: 0 };
  for (const row of rows) {
    const events = Array.isArray(row.raw?.opportunity?.events) ? row.raw.opportunity.events : [];
    for (const event of events) {
      if (event?.kind && event.kind in outcomeCounts) {
        outcomeCounts[event.kind as OutcomeKind] += 1;
      }
    }
  }
  outcomeCounts.received_reply = repliesResult.error ? 0 : (repliesResult.data || []).length;

  const conversions = conversionResult.error
    ? { state: "unavailable" as const, verified: 0 }
    : {
        state: "ok" as const,
        verified: (conversionResult.data || []).filter((row: any) => row.event_type !== "click").length,
      };
  outcomeCounts.verified_conversion = conversions.verified;

  return {
    ok: true,
    summary: summarizeOpportunities(opportunities, now),
    lastFetchedAt: statusRaw.fetchedAt || statusResult.data?.updated_at || null,
    sources: reports.length
      ? reports
      : [
          { source: "youtube", state: "unknown", message: "Not fetched yet.", fetchedAt: null },
          { source: "bluesky", state: "unknown", message: "Not fetched yet.", fetchedAt: null },
        ],
    ownChannel,
    opportunities,
    engaged,
    clicks,
    outcomes: outcomeCounts,
    conversions,
    replies: repliesResult.error
      ? { state: "unavailable", count: 0 }
      : { state: "ok", count: (repliesResult.data || []).length },
    clicksState: clicksResult.error ? "unavailable" : "ok",
    comparison: comparisonLabel({
      trackedConversions: 0,
      baselineConversions: 0,
      trackedAttempts: 0,
      baselineAttempts: 0,
    }),
  };
}

export async function GET(req: Request) {
  const userId = await tryRequireUserId(req);
  if (!userId) return json({ error: "Unauthorized" }, 401);
  try {
    return json(await readWorkspace(userId));
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Could not load opportunities." }, 500);
  }
}

async function saveSignal(userId: string, item: RawConversation, temperature: string, score: number) {
  const row = {
    user_id: userId,
    source: item.source,
    source_platform: item.source,
    source_type: item.sourceType || item.source,
    external_id: item.externalId,
    source_url: item.url,
    snippet: item.quote,
    source_text: item.quote,
    source_username: item.authorName,
    author_hint: item.authorName,
    score,
    temperature,
    why: [],
    why_matched: [],
    status: "new",
    raw: {
      authorId: item.authorId,
      publishedAt: item.publishedAt,
      fixture: item.fixture === true,
    },
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin.from("lead_signals").upsert(row as any, {
    onConflict: "user_id,external_id",
    ignoreDuplicates: true,
  });
  if (error) throw new Error(error.message);
}

export async function POST(req: Request) {
  const userId = await tryRequireUserId(req);
  if (!userId) return json({ error: "Unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "refresh");

  if (action === "prepare" || action === "confirm-sent") {
    const signalId = String(body?.signalId || "");
    if (!signalId) return json({ error: "Missing signal" }, 400);
    const { data, error } = await supabaseAdmin
      .from("lead_signals")
      .select("id,user_id,raw")
      .eq("id", signalId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return json({ error: "Opportunity not found" }, 404);
    const raw = data.raw || {};
    const opportunity = raw.opportunity || { events: [] };
    const events = (Array.isArray(opportunity.events) ? opportunity.events : []) as Array<{
      kind: OutcomeKind;
      at?: string;
    }>;
    if (action === "prepare") {
      const draft = String(body?.draft || "").trim();
      if (!draft) return json({ error: "Missing draft" }, 400);
      opportunity.draft = draft;
      opportunity.events = appendOutcome(events, "prepared_reply").map((event) => ({
        ...event,
        at: event.kind === "prepared_reply" ? new Date().toISOString() : event.at,
      }));
    } else {
      if (body?.confirmed !== true) return json({ error: "Publishing stays with you" }, 400);
      const next = appendOutcome(events, "sent_reply");
      if (next.length === events.length && !events.some((event: any) => event.kind === "sent_reply")) {
        return json({ error: "Save a draft before confirming that you sent it" }, 400);
      }
      opportunity.events = next.map((event) =>
        event.kind === "sent_reply" ? { ...event, at: new Date().toISOString(), confirmedByUser: true } : event
      );
    }
    const { error: updateError } = await supabaseAdmin
      .from("lead_signals")
      .update({ raw: { ...raw, opportunity }, updated_at: new Date().toISOString() })
      .eq("id", signalId)
      .eq("user_id", userId);
    if (updateError) return json({ error: updateError.message }, 500);
    return json(await readWorkspace(userId));
  }

  const lock = await acquireRefreshLock(`user:${userId}`);
  if (lock.state === "busy") {
    return json({ ok: false, error: "A refresh is already running.", skipped: "already_running" }, 409);
  }
  try {
    const offers = await loadOffers(userId);
    const queries = searchQueriesFromOffers(offers);
    const collected = await collectForOffers({
      queries,
      apiKey: process.env.YOUTUBE_API_KEY || null,
    });
    let ownChannel: SourceReport = {
      source: "youtube-channel",
      state: "unavailable",
      message: "YouTube comments on your channel need a connected YouTube account.",
      fetchedAt: new Date().toISOString(),
    };
    let ownItems: RawConversation[] = [];
    try {
      const token = await getValidAccessToken({ userId, platform: "youtube", provider: "google" });
      const own = await collectOwnYouTubeComments({ accessToken: token.accessToken });
      ownChannel = {
        source: "youtube-channel",
        state: own.state,
        message: own.message,
        fetchedAt: new Date().toISOString(),
      };
      ownItems = own.items;
    } catch (error) {
      ownChannel = {
        source: "youtube-channel",
        state: "unavailable",
        message: error instanceof Error ? error.message : "Your YouTube channel could not be read.",
        fetchedAt: new Date().toISOString(),
      };
    }

    const now = new Date();
    const intentItems = collected.items.filter((item) => buildOpportunity({ raw: item, offers, now }));
    const reports = collected.reports.map((report) => {
      if (report.state !== "ok") return report;
      const kept = intentItems.some((item) => item.source === report.source);
      if (kept) return report;
      return { ...report, state: "empty" as const, message: "Search succeeded. No matching conversations." };
    });
    for (const item of [...intentItems, ...ownItems]) {
      if (item.sourceType === "youtube_own_comment") {
        await saveSignal(userId, item, "warm", 50);
        continue;
      }
      const built = buildOpportunity({ raw: item, offers, now });
      if (!built) continue;
      await saveSignal(userId, item, built.temperature.toUpperCase(), built.priority);
    }

    await supabaseAdmin.from("lead_signals").upsert(
      {
        user_id: userId,
        source: "opportunity_status",
        source_platform: "opportunity_status",
        source_type: "opportunity_status",
        external_id: STATUS_EXTERNAL_ID,
        snippet: "Lead Opportunity Engine status",
        source_text: "Lead Opportunity Engine status",
        status: "new",
        raw: {
          reports,
          ownChannel,
          fetchedAt: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      } as any,
      { onConflict: "user_id,external_id" }
    );

    const workspace = await readWorkspace(userId);
    return json({ ...workspace, lock: lock.state });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Refresh failed." }, 500);
  } finally {
    if (lock.state === "acquired") await releaseRefreshLock(lock.externalId);
  }
}
