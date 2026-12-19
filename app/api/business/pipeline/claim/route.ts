import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireUserId } from "@/lib/supabase/server";
import { scoreTarget } from "@/lib/business/scoring";
import { recommendContactStrategy } from "@/lib/business/contactStrategy";
import type { NormalizedBusinessTarget } from "@/lib/business/types";

export const runtime = "nodejs";

type ClaimTargetInput = {
  source: "places" | "registry";
  sourceId: string;
  name: string;
  website?: string | null;
  domain?: string | null;
  phone?: string | null;
  country?: string | null;
  city?: string | null;
  category?: string | null;
  rating?: number | null;
  sizeHint?: "SMALL" | "MID" | "LARGE" | null;
};

type ClaimBody = {
  target?: ClaimTargetInput;
  score?: number | null;
  why?: unknown;
  contactStrategy?: string | null;
  status?: "HOT" | "WARM" | "COLD" | null;

  // fallback stöd för platt body från nuvarande UI
  source?: "places" | "registry";
  sourceId?: string;
  name?: string;
  website?: string | null;
  domain?: string | null;
  phone?: string | null;
  country?: string | null;
  city?: string | null;
  category?: string | null;
  rating?: number | null;
  sizeHint?: "SMALL" | "MID" | "LARGE" | null;
};

function storedKind(
  row: { score?: number | null; why?: unknown; scoreIsSqlNull?: boolean; whyIsSqlNull?: boolean; whyIsJsonNull?: boolean } | null,
  field: "score" | "why"
): "sql-null" | "json-null" | "value" | "unread" {
  if (!row) return "unread";
  if (field === "score") {
    if (row.scoreIsSqlNull === true) return "sql-null";
    if (row.scoreIsSqlNull === false) return "value";
    if (!("score" in row)) return "unread";
    return row.score == null ? "sql-null" : "value";
  }
  if (row.whyIsSqlNull === true) return "sql-null";
  if (row.whyIsJsonNull === true) return "json-null";
  if (row.whyIsSqlNull === false && row.whyIsJsonNull === false) return "value";
  if (!("why" in row)) return "unread";
  return row.why == null ? "sql-null" : "value";
}

function getAdminClient() {
  const url =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceRole =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";

  if (!url) {
    throw new Error("Missing SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL");
  }
  if (!serviceRole) {
    throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  }

  return createClient(url, serviceRole, {
    auth: { persistSession: false },
  });
}

function isValidTarget(target: any): target is ClaimTargetInput {
  if (!target || typeof target !== "object") return false;
  if (target.source !== "places" && target.source !== "registry") return false;
  if (!target.sourceId || typeof target.sourceId !== "string") return false;
  if (!target.name || typeof target.name !== "string") return false;
  return true;
}

function normalizeScore(input: unknown): number {
  const n = Number(input ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.round(n));
}

function normalizeWhy(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean)
    .slice(0, 10);
}

function normalizeContactStrategy(input: unknown): string {
  const value = typeof input === "string" ? input.trim() : "";
  return value || "safe_contact";
}

function toOptionalString(value: string | null | undefined): string | undefined {
  return value ?? undefined;
}

function toOptionalNumber(value: number | null | undefined): number | undefined {
  return value ?? undefined;
}

function toOptionalSizeHint(
  value: "SMALL" | "MID" | "LARGE" | null | undefined
): "SMALL" | "MID" | "LARGE" | undefined {
  return value ?? undefined;
}

function toNormalizedTarget(target: ClaimTargetInput): NormalizedBusinessTarget {
  return {
    source: target.source,
    sourceId: target.sourceId,
    name: target.name,
    website: toOptionalString(target.website),
    domain: toOptionalString(target.domain),
    phone: toOptionalString(target.phone),
    country: toOptionalString(target.country),
    city: toOptionalString(target.city),
    category: toOptionalString(target.category),
    rating: toOptionalNumber(target.rating),
    sizeHint: toOptionalSizeHint(target.sizeHint),
  };
}

function extractTargetFromBody(body: ClaimBody): ClaimTargetInput | undefined {
  if (body?.target && isValidTarget(body.target)) {
    return body.target;
  }

  const flatTarget: ClaimTargetInput = {
    source: body.source as "places" | "registry",
    sourceId: typeof body.sourceId === "string" ? body.sourceId : "",
    name: typeof body.name === "string" ? body.name : "",
    website: body.website ?? null,
    domain: body.domain ?? null,
    phone: body.phone ?? null,
    country: body.country ?? null,
    city: body.city ?? null,
    category: body.category ?? null,
    rating: body.rating ?? null,
    sizeHint: body.sizeHint ?? null,
  };

  if (isValidTarget(flatTarget)) {
    return flatTarget;
  }

  return undefined;
}

export async function POST(req: Request) {
  try {
    const userId = await requireUserId(req);

    const body = (await req.json()) as ClaimBody;
    const target = extractTargetFromBody(body);

    if (!isValidTarget(target)) {
      return NextResponse.json(
        { ok: false, error: "Missing or invalid required target fields" },
        { status: 400 }
      );
    }

    const normalizedTarget = toNormalizedTarget(target);
    const scored = scoreTarget(normalizedTarget);
    const derivedContactStrategy = recommendContactStrategy(normalizedTarget, scored.status);

    const fallbackScore = normalizeScore(body?.score);
    const fallbackWhy = normalizeWhy(body?.why);
    const fallbackContactStrategy = normalizeContactStrategy(body?.contactStrategy);

    const finalScore = scored.score > 0 ? scored.score : fallbackScore;
    const finalWhy = scored.why?.length ? scored.why : fallbackWhy;
    const finalContactStrategy =
      derivedContactStrategy || fallbackContactStrategy || "safe_contact";

    const supabase = getAdminClient();
    const nowIso = new Date().toISOString();

    const { data: existingTarget, error: existingTargetError } = await supabase
      .from("business_targets")
      .select("id, source, source_id, name")
      .eq("source", target.source)
      .eq("source_id", target.sourceId)
      .maybeSingle();

    if (existingTargetError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Failed to check existing target",
          details: existingTargetError.message,
        },
        { status: 500 }
      );
    }

    let targetId: string | null = existingTarget?.id ?? null;

    if (!targetId) {
      const insertPayload = {
        source: target.source,
        source_id: target.sourceId,
        name: target.name,
        country: target.country ?? null,
        city: target.city ?? null,
        category: target.category ?? null,
        website: target.website ?? null,
        phone: target.phone ?? null,
        rating: target.rating ?? null,
        domain: target.domain ?? null,
        size_hint: target.sizeHint ?? null,
        updated_at: nowIso,
      };

      const { data: insertedTarget, error: insertTargetError } = await supabase
        .from("business_targets")
        .insert(insertPayload)
        .select("id")
        .single();

      if (insertTargetError) {
        return NextResponse.json(
          {
            ok: false,
            error: "Failed to create target",
            details: insertTargetError.message,
          },
          { status: 500 }
        );
      }

      targetId = insertedTarget.id;
    } else {
      const { error: updateTargetError } = await supabase
        .from("business_targets")
        .update({
          name: target.name,
          country: target.country ?? null,
          city: target.city ?? null,
          category: target.category ?? null,
          website: target.website ?? null,
          phone: target.phone ?? null,
          rating: target.rating ?? null,
          domain: target.domain ?? null,
          size_hint: target.sizeHint ?? null,
          updated_at: nowIso,
        })
        .eq("id", targetId);

      if (updateTargetError) {
        return NextResponse.json(
          {
            ok: false,
            error: "Failed to update target metadata",
            details: updateTargetError.message,
          },
          { status: 500 }
        );
      }
    }

    if (!targetId) {
      return NextResponse.json(
        { ok: false, error: "Could not resolve target id" },
        { status: 500 }
      );
    }

    const { data: claimWrite, error: claimWriteError } = await supabase.rpc("business_claim_finish", {
      p_owner: userId,
      p_target: targetId,
      p_strategy: finalContactStrategy,
    });
    const claimRow = claimWrite as { ok?: boolean; error?: string; claimMode?: string } | null;
    if (claimWriteError || !claimRow || claimRow.ok !== true) {
      const reason = claimRow?.error || claimWriteError?.message || "Failed to create claim";
      const suppressed = reason === "TARGET_SUPPRESSED";
      const taken = reason === "CLAIMED_BY_OTHER";
      return NextResponse.json(
        {
          ok: false,
          error: suppressed
            ? "Target is suppressed and cannot be claimed"
            : taken
              ? "Target is already claimed by another user"
              : reason,
          availability: taken ? "claimed" : undefined,
          targetId,
        },
        { status: suppressed || taken ? 409 : 500 }
      );
    }
    const claimMode = claimRow.claimMode === "existing" ? "existing" : "created";

    const { error: scoreError } = await supabase
      .from("business_pipeline")
      .update({
        score: finalScore,
        why: finalWhy,
        contact_strategy: finalContactStrategy,
        updated_at: nowIso,
      })
      .eq("user_id", userId)
      .eq("target_id", targetId);
    if (scoreError) {
      const { data: stored, error: readError } = await supabase.rpc("business_claim_read", {
        p_owner: userId,
        p_target: targetId,
      });
      const storedRow = !readError && stored && typeof stored === "object" ? stored as {
        found?: boolean;
        status?: string | null;
        score?: number | null;
        why?: unknown;
        contactStrategy?: string | null;
        scoreIsSqlNull?: boolean;
        whyIsSqlNull?: boolean;
        whyIsJsonNull?: boolean;
      } : null;
      const read = storedRow?.found === true ? storedRow : null;
      const scoreKind = storedKind(read, "score");
      const whyKind = storedKind(read, "why");
      return NextResponse.json(
        {
          ok: false,
          error: "Failed to update pipeline row",
          details: scoreError.message,
          scoreSaved: false,
          saved: {
            claim: true,
            targetId,
            claimMode,
            rpcStatus: "CLAIMED",
            statusKind: read && "status" in read ? "value" : "unread",
            ...(read && "status" in read ? { status: read.status ?? null } : {}),
            ...(read && "contactStrategy" in read ? { contactStrategy: read.contactStrategy ?? null } : {}),
            ...(read && scoreKind !== "unread" ? { score: read.score ?? null } : {}),
            ...(read && whyKind !== "unread" ? { why: read.why ?? null } : {}),
            scoreKind,
            whyKind,
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      mode: "live",
      claim: {
        targetId,
        status: "CLAIMED",
        claimMode,
      },
      pipeline: {
        status: "CLAIMED",
        score: finalScore,
        why: finalWhy,
        contactStrategy: finalContactStrategy,
        leadStatus: scored.status,
      },
      target: {
        id: targetId,
        source: target.source,
        sourceId: target.sourceId,
        name: target.name,
        website: target.website ?? null,
        country: target.country ?? null,
        city: target.city ?? null,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid request",
        details: err?.message ?? null,
      },
      { status: 400 }
    );
  }
}