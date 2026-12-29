import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

import { requireUserId } from "@/lib/auth/server";
import { applyBrandProfilePatch, type BrandProfile } from "@/lib/dashboard/brandProfilePatch";

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: Request) {
  try {
    const userId = await requireUserId(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    void body.userId;
    const editorUserId = typeof body.editorUserId === "string" ? body.editorUserId.trim() : "";
    if (!editorUserId || editorUserId !== userId) {
      return NextResponse.json(
        { ok: false, error: "EDITOR_SESSION_MISMATCH" },
        { status: 409 }
      );
    }

    const existingRes = await supabase
      .from("user_brand_profile")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    if (existingRes.error) {
      return NextResponse.json(
        { ok: false, error: "BRAND_PROFILE_UNAVAILABLE" },
        { status: 503 }
      );
    }

    const existing = (existingRes.data as BrandProfile | null) ?? null;
    const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : null;
    if (expected && existing?.updated_at && expected !== existing.updated_at) {
      return NextResponse.json(
        { ok: false, error: "BRAND_PROFILE_CONFLICT", brand_profile: existing },
        { status: 409 }
      );
    }
    if (!expected && existing?.updated_at) {
      return NextResponse.json(
        { ok: false, error: "BRAND_PROFILE_CONFLICT", brand_profile: existing },
        { status: 409 }
      );
    }

    const patched = applyBrandProfilePatch(existing, userId, body, new Date().toISOString());
    if (!patched.ok) {
      return NextResponse.json({ ok: false, error: patched.error }, { status: 400 });
    }

    if (!existing) {
      const inserted = await supabase
        .from("user_brand_profile")
        .insert(patched.profile)
        .select("*")
        .single();
      if (inserted.error || !inserted.data) {
        const raced = await supabase.from("user_brand_profile").select("*").eq("user_id", userId).maybeSingle();
        return NextResponse.json(
          { ok: false, error: "BRAND_PROFILE_CONFLICT", brand_profile: raced.data },
          { status: 409 }
        );
      }
      return NextResponse.json({ ok: true, brand_profile: inserted.data });
    }

    const updated = await supabase
      .from("user_brand_profile")
      .update(patched.profile)
      .eq("user_id", userId)
      .eq("updated_at", existing.updated_at)
      .select("*")
      .maybeSingle();

    if (updated.error) {
      return NextResponse.json(
        { ok: false, error: "BRAND_PROFILE_UNAVAILABLE" },
        { status: 503 }
      );
    }
    if (!updated.data) {
      const current = await supabase.from("user_brand_profile").select("*").eq("user_id", userId).maybeSingle();
      return NextResponse.json(
        { ok: false, error: "BRAND_PROFILE_CONFLICT", brand_profile: current.data },
        { status: 409 }
      );
    }

    return NextResponse.json({ ok: true, brand_profile: updated.data });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "";
    const unauthorized = message === "UNAUTHORIZED";
    return NextResponse.json(
      { ok: false, error: unauthorized ? "UNAUTHORIZED" : "BRAND_PROFILE_SAVE_FAILED" },
      { status: unauthorized ? 401 : 500 }
    );
  }
}
