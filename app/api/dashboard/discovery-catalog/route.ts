import { NextResponse } from "next/server";
import { requireProDashboard } from "@/lib/billing/requireProDashboard";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadProductionCatalog } from "@/lib/catalog/loadProductionCatalog";
import { visibleCatalogItems, type CatalogKind } from "@/lib/catalog/discoveryCatalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

export async function GET(req: Request) {
  const plan = await requireProDashboard(req);
  if (!plan.ok) return plan.response;

  const url = new URL(req.url);
  const surface = url.searchParams.get("surface") === "suggestions" ? "suggestions" : "viral";
  const kinds: CatalogKind[] = surface === "suggestions" ? ["group", "page"] : ["viral_idea"];

  const brand = await supabaseAdmin
    .from("user_brand_profile")
    .select("niche, audience")
    .eq("user_id", plan.userId)
    .maybeSingle();

  if (brand.error) {
    return NextResponse.json({ ok: false, error: "PROFILE_READ_FAILED", items: [] }, { status: 503, headers: NO_STORE });
  }

  const hidden = await supabaseAdmin
    .from("discovery_catalog_hidden")
    .select("item_id")
    .eq("user_id", plan.userId);

  if (hidden.error) {
    return NextResponse.json({ ok: false, error: "HIDDEN_READ_FAILED", items: [] }, { status: 503, headers: NO_STORE });
  }

  const niche = (brand.data?.niche as string | null) ?? null;
  const audience = (brand.data?.audience as string | null) ?? null;
  const hiddenIds = (hidden.data ?? []).map((row) => String(row.item_id));
  const items = visibleCatalogItems(loadProductionCatalog(), {
    niche,
    audience,
    hiddenIds,
    nowIso: new Date().toISOString(),
    kind: kinds,
  }).map((item) => ({
    ...item,
    label: item.kind === "viral_idea" ? "Reviewed content idea" : item.kind === "group" ? "Group to request" : "Page to follow",
  }));

  return NextResponse.json({
    ok: true,
    userId: plan.userId,
    niche,
    audience,
    items,
    emptyReason: items.length === 0 ? "No verified current items." : null,
    launchRequirement: "A reviewed production catalog is still required before customer suggestions can appear.",
  }, { headers: NO_STORE });
}

export async function POST(req: Request) {
  const plan = await requireProDashboard(req);
  if (!plan.ok) return plan.response;
  const body = (await req.json().catch(() => ({}))) as { itemId?: string; action?: string; editorUserId?: string };
  const itemId = typeof body?.itemId === "string" ? body.itemId.trim() : "";
  const editorUserId = typeof body?.editorUserId === "string" ? body.editorUserId.trim() : "";
  if (!itemId || body.action !== "hide") {
    return NextResponse.json({ ok: false, error: "INVALID_ACTION" }, { status: 400, headers: NO_STORE });
  }
  if (!editorUserId || editorUserId !== plan.userId) {
    return NextResponse.json({ ok: false, error: "EDITOR_SESSION_MISMATCH" }, { status: 409, headers: NO_STORE });
  }

  const brand = await supabaseAdmin
    .from("user_brand_profile")
    .select("niche, audience")
    .eq("user_id", plan.userId)
    .maybeSingle();
  if (brand.error) {
    return NextResponse.json({ ok: false, error: "PROFILE_READ_FAILED" }, { status: 503, headers: NO_STORE });
  }

  const hidden = await supabaseAdmin
    .from("discovery_catalog_hidden")
    .select("item_id")
    .eq("user_id", plan.userId);
  if (hidden.error) {
    return NextResponse.json({ ok: false, error: "HIDDEN_READ_FAILED" }, { status: 503, headers: NO_STORE });
  }

  const hiddenIds = (hidden.data ?? []).map((row) => String(row.item_id));
  const alreadyHidden = hiddenIds.includes(itemId);
  const catalog = loadProductionCatalog();
  const allowed = visibleCatalogItems(catalog, {
    niche: (brand.data?.niche as string | null) ?? null,
    audience: (brand.data?.audience as string | null) ?? null,
    hiddenIds: alreadyHidden ? hiddenIds.filter((id) => id !== itemId) : hiddenIds,
    nowIso: new Date().toISOString(),
  }).some((item) => item.id === itemId);
  if (!allowed) {
    return NextResponse.json({ ok: false, error: "ITEM_UNAVAILABLE" }, { status: 404, headers: NO_STORE });
  }
  if (alreadyHidden) {
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  const saved = await supabaseAdmin
    .from("discovery_catalog_hidden")
    .upsert({ user_id: plan.userId, item_id: itemId }, { onConflict: "user_id,item_id" });

  if (saved.error) {
    return NextResponse.json({ ok: false, error: "HIDE_STORAGE_UNAVAILABLE" }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
