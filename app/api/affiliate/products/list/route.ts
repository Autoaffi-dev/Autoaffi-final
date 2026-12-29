import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { toCustomerSavedOffer } from "@/lib/affiliate/cj/customerOffer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonNoStore(body: any, init?: ResponseInit) {
  return NextResponse.json(body, {
    ...init,
    headers: { "cache-control": "no-store", ...(init?.headers ?? {}) },
  });
}

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions as any);
    const userId = (session as any)?.user?.id as string | undefined;

    if (!userId) {
      return jsonNoStore({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(req.url);

    if (url.searchParams.get("total") === "1") {
      const { count, error: countError } = await supabaseAdmin
        .from("user_offers")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId);
      if (countError || typeof count !== "number") {
        throw new Error(countError?.message || "Failed to count offers");
      }
      return jsonNoStore({ ok: true, count });
    }

    const offerId = (url.searchParams.get("id") || "").trim() || null;
    if (offerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(offerId)) {
      return jsonNoStore({ ok: false, error: "INVALID_OFFER_ID" }, { status: 400 });
    }

    const limit = Math.max(
      1,
      Math.min(Number(url.searchParams.get("limit") || 200), 500)
    );

    const source = (url.searchParams.get("source") || "").trim() || null;
    const q = (url.searchParams.get("q") || "").trim() || null;

    let qb = supabaseAdmin
      .from("user_offers")
      .select(
        [
          "id",
          "user_id",
          "source",
          "external_id",
          "title",
          "description",
          "category",
          "niche",
          "merchant_name",
          "merchant_id",
          "product_url",
          "image_url",
          "price",
          "currency",
          "commission",
          "epc",
          "geo_scope",
          "quality_score",
          "winner_tier",
          "is_active",
          "is_approved",
          "canonical_url",
          "canonical_hash",
          "saved_from_context",
          "saved_query",
          "subid",
          "affiliate_link",
          "is_primary",
          "is_pinned",
          "pin_rank",
          "created_at",
          "updated_at",
          "last_used_at",
        ].join(",")
      )
      .eq("user_id", userId)
      .order("is_pinned", { ascending: false })
      .order("pin_rank", { ascending: true, nullsFirst: false })
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(limit);

    if (offerId) qb = qb.eq("id", offerId);
    if (source) qb = qb.eq("source", source);

    if (q) {
      const like = `%${q}%`;
      qb = qb.or(
        [
          `title.ilike.${like}`,
          `description.ilike.${like}`,
          `category.ilike.${like}`,
          `niche.ilike.${like}`,
          `merchant_name.ilike.${like}`,
          `source.ilike.${like}`,
        ].join(",")
      );
    }

    const { data, error } = await qb;
    if (error) throw new Error(error.message);

    const items = (Array.isArray(data) ? data : []).map((row) =>
      toCustomerSavedOffer(row as { id?: string | null; source?: string | null })
    );

    return jsonNoStore({
      ok: true,
      count: items.length,
      items,
    });
  } catch (err: any) {
    console.error("[offers/list] error:", err);
    return jsonNoStore(
      { ok: false, error: err?.message ?? "Failed to list offers" },
      { status: 500 }
    );
  }
}