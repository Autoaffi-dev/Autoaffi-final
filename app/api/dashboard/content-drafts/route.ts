import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { classifyDraftInsertFailure, draftWriteConflict, isOfferUuid, prepareDraftWrite, resolveHistoricOfferLink, sameDraftRetry, type ContentDraft } from "@/lib/dashboard/contentDrafts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

function missingTable(message: string | undefined) {
  return /user_content_drafts|schema cache|does not exist/i.test(message || "");
}

export async function GET(req: Request) {
  try {
    const userId = await requireUserId(req);
    const url = new URL(req.url);
    const draftId = url.searchParams.get("id");
    const channelRaw = url.searchParams.get("channel");
    const channel = channelRaw === "posts" || channelRaw === "reels" ? channelRaw : null;
    const limitRaw = Number(url.searchParams.get("limit") || "50");
    const offsetRaw = Number(url.searchParams.get("offset") || "0");
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;

    let query = supabaseAdmin
      .from("user_content_drafts")
      .select("*", { count: "exact" })
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false });

    if (channel) query = query.eq("channel", channel);
    if (draftId) query = query.eq("id", draftId);
    else query = query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;
    if (error) {
      return NextResponse.json(
        { ok: false, error: missingTable(error.message) ? "DRAFT_STORAGE_UNAVAILABLE" : "DRAFT_READ_FAILED" },
        { status: missingTable(error.message) ? 503 : 500, headers: NO_STORE }
      );
    }

    return NextResponse.json({ ok: true, drafts: data ?? [], count: count ?? (data ?? []).length }, { headers: NO_STORE });
  } catch (err) {
    const unauthorized = err instanceof Error && err.message === "UNAUTHORIZED";
    return NextResponse.json({ ok: false, error: unauthorized ? "UNAUTHORIZED" : "DRAFT_READ_FAILED" }, { status: unauthorized ? 401 : 500, headers: NO_STORE });
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireUserId(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    void body.userId;
    void body.offerLink;
    const editorUserId = typeof body.editorUserId === "string" ? body.editorUserId.trim() : "";
    if (!editorUserId || editorUserId !== userId) {
      return NextResponse.json({ ok: false, saved: false, error: "EDITOR_SESSION_MISMATCH" }, { status: 409, headers: NO_STORE });
    }

    const offerId = typeof body.offerId === "string" && body.offerId.trim() ? body.offerId.trim() : null;
    let offerOwned = false;
    let offerSource: string | null = null;
    let offerLink: string | null = null;

    if (offerId && !isOfferUuid(offerId)) {
      return NextResponse.json({ ok: false, saved: false, error: "INVALID_OFFER_ID" }, { status: 400, headers: NO_STORE });
    }

    if (offerId) {
      const offer = await supabaseAdmin
        .from("user_offers")
        .select("id, user_id, source, affiliate_link")
        .eq("id", offerId)
        .eq("user_id", userId)
        .maybeSingle();
      if (offer.error) {
        return NextResponse.json({ ok: false, error: "OFFER_READ_FAILED" }, { status: 500, headers: NO_STORE });
      }
      offerOwned = Boolean(offer.data);
      offerSource = offer.data?.source ?? null;
      if (offerOwned) offerLink = `/go/offer/${offerId}`;
    }

    const write = {
      userId,
      clientDraftKey: String(body.clientDraftKey || ""),
      channel: body.channel === "reels" ? "reels" as const : "posts" as const,
      hook: String(body.hook || ""),
      caption: String(body.caption || ""),
      body: String(body.body || ""),
      offerId,
      offerLink,
      offerOwned,
      offerSource,
    };
    const expectedVersion = typeof body.expectedVersion === "number" ? body.expectedVersion : null;

    const prepared = prepareDraftWrite(write);
    if (!prepared.ok) {
      return NextResponse.json({ ok: false, error: prepared.error }, { status: 400, headers: NO_STORE });
    }

    const existingRes = await supabaseAdmin
      .from("user_content_drafts")
      .select("*")
      .eq("user_id", userId)
      .eq("client_draft_key", write.clientDraftKey)
      .maybeSingle();

    if (existingRes.error) {
      return NextResponse.json(
        { ok: false, error: missingTable(existingRes.error.message) ? "DRAFT_STORAGE_UNAVAILABLE" : "DRAFT_READ_FAILED", saved: false },
        { status: 503, headers: NO_STORE }
      );
    }

    const existing = (existingRes.data as ContentDraft | null) ?? null;
    if (sameDraftRetry(existing, write)) {
      return NextResponse.json({ ok: true, saved: true, draft: existing, duplicate: true }, { headers: NO_STORE });
    }

    const conflict = draftWriteConflict(existing, { userId, channel: write.channel, expectedVersion });
    if (conflict) {
      return NextResponse.json({ ok: false, saved: false, error: conflict, draft: existing }, { status: 409, headers: NO_STORE });
    }

    const row = {
      user_id: userId,
      client_draft_key: write.clientDraftKey,
      channel: write.channel,
      hook: write.hook,
      caption: write.caption,
      body: write.body,
      offer_id: prepared.offerId,
      offer_link: prepared.offerState === "missing"
        ? resolveHistoricOfferLink({
            nextOfferId: prepared.offerId,
            nextOfferState: prepared.offerState,
            existingOfferId: existing?.offer_id ?? null,
            existingOfferLink: existing?.offer_link ?? null,
          })
        : prepared.offerLink,
      offer_state: prepared.offerState,
      version: existing ? existing.version + 1 : 1,
      updated_at: new Date().toISOString(),
    };

    if (!existing) {
      const inserted = await supabaseAdmin.from("user_content_drafts").insert(row).select("*").single();
      if (inserted.error) {
        const raced = await supabaseAdmin
          .from("user_content_drafts")
          .select("*")
          .eq("user_id", userId)
          .eq("client_draft_key", write.clientDraftKey)
          .maybeSingle();
        const racedDraft = (raced.data as ContentDraft | null) ?? null;
        const classified = classifyDraftInsertFailure({
          insertFailed: true,
          racedDraft,
          sameRetry: sameDraftRetry(racedDraft, write),
        });
        if (classified === "saved" && racedDraft) {
          return NextResponse.json({ ok: true, saved: true, draft: racedDraft, duplicate: true }, { headers: NO_STORE });
        }
        if (classified === "storage") {
          return NextResponse.json(
            { ok: false, saved: false, error: "DRAFT_STORAGE_UNAVAILABLE" },
            { status: 503, headers: NO_STORE }
          );
        }
        return NextResponse.json(
          { ok: false, saved: false, error: "DRAFT_VERSION_CONFLICT", draft: racedDraft },
          { status: 409, headers: NO_STORE }
        );
      }
      return NextResponse.json({ ok: true, saved: true, draft: inserted.data }, { headers: NO_STORE });
    }

    const updated = await supabaseAdmin
      .from("user_content_drafts")
      .update(row)
      .eq("user_id", userId)
      .eq("id", existing.id)
      .eq("channel", write.channel)
      .eq("version", existing.version)
      .select("*")
      .maybeSingle();

    if (updated.error) {
      return NextResponse.json(
        { ok: false, saved: false, error: "DRAFT_STORAGE_UNAVAILABLE" },
        { status: 503, headers: NO_STORE }
      );
    }
    if (!updated.data) {
      const current = await supabaseAdmin
        .from("user_content_drafts")
        .select("*")
        .eq("user_id", userId)
        .eq("id", existing.id)
        .eq("channel", write.channel)
        .maybeSingle();
      return NextResponse.json(
        { ok: false, saved: false, error: "DRAFT_VERSION_CONFLICT", draft: current.data ?? existing },
        { status: 409, headers: NO_STORE }
      );
    }

    return NextResponse.json({ ok: true, saved: true, draft: updated.data }, { headers: NO_STORE });
  } catch (err) {
    const unauthorized = err instanceof Error && err.message === "UNAUTHORIZED";
    return NextResponse.json({ ok: false, saved: false, error: unauthorized ? "UNAUTHORIZED" : "DRAFT_SAVE_FAILED" }, { status: unauthorized ? 401 : 500, headers: NO_STORE });
  }
}
