import { NextResponse } from "next/server";
import { requireProDashboard } from "@/lib/billing/requireProDashboard";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { visibleCatalogItems } from "@/lib/catalog/discoveryCatalog";
import { loadPilotOriginals, loadPilotSuggestions, localPilotEnabled, pilotHiddenIds, pilotMark, pilotSavedIds } from "@/lib/catalog/localPilot";
import { assessViralOriginal, factualCommentDraft } from "@/lib/dashboard/viralObservations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

export async function GET(req: Request) {
  if (!localPilotEnabled()) {
    return NextResponse.json({ ok: false, error: "PILOT_CLOSED" }, { status: 404, headers: NO_STORE });
  }
  const plan = await requireProDashboard(req);
  if (!plan.ok) return plan.response;

  const url = new URL(req.url);
  const surface = url.searchParams.get("surface") === "suggestions" ? "suggestions" : "viral";
  const nowIso = url.searchParams.get("now") || new Date().toISOString();

  const brand = await supabaseAdmin
    .from("user_brand_profile")
    .select("niche, audience")
    .eq("user_id", plan.userId)
    .maybeSingle();
  if (brand.error) {
    return NextResponse.json({ ok: false, error: "PROFILE_READ_FAILED" }, { status: 503, headers: NO_STORE });
  }

  const niche = (brand.data?.niche as string | null) ?? null;
  const audience = (brand.data?.audience as string | null) ?? null;
  const hiddenIds = pilotHiddenIds(plan.userId);

  if (surface === "viral") {
    const items = loadPilotOriginals()
      .filter((item) => !hiddenIds.includes(item.id))
      .filter((item) => !niche || item.niche.trim().toLowerCase() === niche.trim().toLowerCase())
      .filter((item) => !audience || !item.audience || item.audience.trim().toLowerCase() === audience.trim().toLowerCase())
      .map((item) => ({
        ...item,
        signal: assessViralOriginal(item),
        commentDraft: factualCommentDraft(item),
      }));
    return NextResponse.json({
      ok: true,
      pilot: true,
      userId: plan.userId,
      niche,
      audience,
      items,
      emptyReason: items.length === 0 ? "No synthetic originals match this account." : null,
      sourceNote: "Local synthetic pilot. No live source is connected.",
    }, { headers: NO_STORE });
  }

  const items = visibleCatalogItems(loadPilotSuggestions(), {
    niche,
    audience,
    hiddenIds,
    nowIso,
    kind: ["group", "page"],
  }).slice(0, 1);

  return NextResponse.json({
    ok: true,
    pilot: true,
    userId: plan.userId,
    niche,
    audience,
    items: items.map((item) => ({
      ...item,
      label: item.kind === "group" ? "Group to request" : "Page to follow",
      saved: pilotSavedIds(plan.userId).includes(item.id),
    })),
    emptyReason: items.length === 0 ? "No synthetic suggestion matches this account today." : null,
    sourceNote: "Local synthetic pilot. No live source is connected.",
  }, { headers: NO_STORE });
}

export async function POST(req: Request) {
  if (!localPilotEnabled()) {
    return NextResponse.json({ ok: false, error: "PILOT_CLOSED" }, { status: 404, headers: NO_STORE });
  }
  const plan = await requireProDashboard(req);
  if (!plan.ok) return plan.response;
  const body = (await req.json().catch(() => ({}))) as { itemId?: string; action?: string; editorUserId?: string };
  const itemId = String(body.itemId || "").trim();
  const editorUserId = typeof body.editorUserId === "string" ? body.editorUserId.trim() : "";
  if (!itemId || (body.action !== "hide" && body.action !== "save" && body.action !== "report" && body.action !== "decline")) {
    return NextResponse.json({ ok: false, error: "INVALID_ACTION" }, { status: 400, headers: NO_STORE });
  }
  if (!editorUserId || editorUserId !== plan.userId) {
    return NextResponse.json({ ok: false, error: "EDITOR_SESSION_MISMATCH" }, { status: 409, headers: NO_STORE });
  }
  if (body.action !== "decline") pilotMark(plan.userId, itemId, body.action);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
