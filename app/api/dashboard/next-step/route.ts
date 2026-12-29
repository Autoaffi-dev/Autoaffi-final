import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { decideNextStep, buildDailyIdea } from "@/lib/dashboard/nextStep";
import { stockholmDayKey } from "@/lib/dashboard/stockholmTime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

export async function GET(req: Request) {
  try {
    const userId = await requireUserId(req);
    const url = new URL(req.url);
    const unsavedWork = url.searchParams.get("unsaved") === "1";
    const unsavedChannel = url.searchParams.get("channel") === "reels" ? "reels" as const : "posts" as const;

    const offers = await supabaseAdmin
      .from("user_offers")
      .select("id, title, source", { count: "exact" })
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(8);

    const brand = await supabaseAdmin
      .from("user_brand_profile")
      .select("niche, audience")
      .eq("user_id", userId)
      .maybeSingle();

    const drafts = await supabaseAdmin
      .from("user_content_drafts")
      .select("id, hook, caption, body, channel", { count: "exact" })
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(1);

    const readsFailed = Boolean(offers.error || brand.error || drafts.error);
    const offerCount = offers.error ? null : offers.count ?? 0;
    const draftMissing = Boolean(drafts.error);
    const savedDraftCount = draftMissing ? null : drafts.count ?? 0;
    const latestDraft = draftMissing ? null : drafts.data?.[0] ?? null;
    const latestDraftId = latestDraft?.id ?? null;
    const latestDraftTitle = latestDraft
      ? String(latestDraft.hook || latestDraft.caption || latestDraft.body || "").trim().split("\n")[0] || null
      : null;
    const latestDraftChannel = latestDraft?.channel === "reels" ? "reels" as const : latestDraft ? "posts" as const : null;
    const niche = brand.error ? null : (brand.data?.niche as string | null) ?? null;
    const audience = brand.error ? null : (brand.data?.audience as string | null) ?? null;
    const offerRows = offers.error ? [] : offers.data ?? [];
    const latestOffer = offerRows[0] ?? null;
    const reelOffer = offerRows.find((row) => String(row.source || "").toLowerCase() !== "cj") ?? null;

    const step = decideNextStep({
      unsavedWork,
      offerCount,
      savedDraftCount,
      latestDraftId,
      latestDraftTitle,
      latestDraftChannel: unsavedWork ? unsavedChannel : latestDraftChannel,
      socialCount: null,
      niche,
      audience,
      readsFailed,
    });

    return NextResponse.json({
      ok: !readsFailed,
      step,
      savedDraftCount,
      draftStorage: draftMissing ? "unavailable" : "ready",
      idea: buildDailyIdea({
        niche,
        audience,
        offerTitle: latestOffer?.title ?? null,
        offerId: latestOffer?.id ?? null,
        offerSource: latestOffer?.source ?? null,
        dayKey: stockholmDayKey(),
      }),
      reelOfferId: reelOffer?.id ?? null,
    }, { headers: NO_STORE });
  } catch (err) {
    const unauthorized = err instanceof Error && err.message === "UNAUTHORIZED";
    return NextResponse.json({ ok: false, error: unauthorized ? "UNAUTHORIZED" : "NEXT_STEP_FAILED" }, { status: unauthorized ? 401 : 500, headers: NO_STORE });
  }
}
