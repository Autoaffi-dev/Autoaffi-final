import { NextResponse } from "next/server";
import { requireProDashboard } from "@/lib/billing/requireProDashboard";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadProductionCatalog } from "@/lib/catalog/loadProductionCatalog";
import { ideaLabel, visibleCatalogItems, type CatalogKind } from "@/lib/catalog/discoveryCatalog";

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

  const hidden = await supabaseAdmin
    .from("discovery_catalog_hidden")
    .select("item_id")
    .eq("user_id", plan.userId);

  if (hidden.error) {
    return NextResponse.json({ ok: false, error: "HIDDEN_READ_FAILED", items: [] }, { status: 503, headers: NO_STORE });
  }

  const niche = brand.error ? null : (brand.data?.niche as string | null) ?? null;
  const audience = brand.error ? null : (brand.data?.audience as string | null) ?? null;
  const hiddenIds = (hidden.data ?? []).map((row) => String(row.item_id));
  const items = visibleCatalogItems(loadProductionCatalog(), {
    niche,
    audience,
    hiddenIds,
    nowIso: new Date().toISOString(),
    kind: kinds,
  }).map((item) => ({
    ...item,
    label: item.kind === "viral_idea" ? ideaLabel(item) : item.kind === "group" ? "Group to request" : "Page to follow",
  }));

  return NextResponse.json({
    ok: true,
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
  const body = (await req.json().catch(() => ({}))) as { itemId?: string; action?: string };
  const itemId = String(body.itemId || "").trim();
  if (!itemId || body.action !== "hide") {
    return NextResponse.json({ ok: false, error: "INVALID_ACTION" }, { status: 400, headers: NO_STORE });
  }

  const saved = await supabaseAdmin
    .from("discovery_catalog_hidden")
    .upsert({ user_id: plan.userId, item_id: itemId }, { onConflict: "user_id,item_id" });

  if (saved.error) {
    return NextResponse.json({ ok: false, error: "HIDE_STORAGE_UNAVAILABLE" }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
