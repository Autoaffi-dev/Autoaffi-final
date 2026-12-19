import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireUserId } from "@/lib/auth/server";

export const runtime = "nodejs";

type SuppressionType = "hard" | "cooldown";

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

function isValidSuppressionType(type: any): type is SuppressionType {
  return type === "hard" || type === "cooldown";
}

export async function POST(req: Request) {
  try {
    const userId = await requireUserId(req);

    const body = await req.json();
    const targetId = body?.targetId;
    const type = body?.type;
    const reason = typeof body?.reason === "string" ? body.reason.trim() : null;
    const suppressedUntil =
      typeof body?.suppressedUntil === "string" && body.suppressedUntil.trim()
        ? body.suppressedUntil.trim()
        : null;

    if (!targetId || typeof targetId !== "string") {
      return NextResponse.json(
        { ok: false, error: "Missing required field: targetId" },
        { status: 400 }
      );
    }

    if (!isValidSuppressionType(type)) {
      return NextResponse.json(
        { ok: false, error: "Invalid or missing required field: type" },
        { status: 400 }
      );
    }

    if (type === "cooldown" && !suppressedUntil) {
      return NextResponse.json(
        {
          ok: false,
          error: "suppressedUntil is required when type = cooldown",
        },
        { status: 400 }
      );
    }

    if (type === "cooldown") {
      const untilMs = Date.parse(suppressedUntil || "");
      if (!Number.isFinite(untilMs)) {
        return NextResponse.json(
          { ok: false, error: "suppressedUntil is invalid" },
          { status: 400 }
        );
      }
      if (untilMs <= Date.now()) {
        return NextResponse.json(
          { ok: false, error: "suppressedUntil must be in the future" },
          { status: 400 }
        );
      }
    }

    const supabase = getAdminClient();
    const nowIso = new Date().toISOString();

    // 1) Verify target exists
    const { data: targetRow, error: targetError } = await supabase
      .from("business_targets")
      .select("id, name, source, source_id")
      .eq("id", targetId)
      .maybeSingle();

    if (targetError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Failed to check target",
          details: targetError.message,
        },
        { status: 500 }
      );
    }

    if (!targetRow) {
      return NextResponse.json(
        { ok: false, error: "Target not found" },
        { status: 404 }
      );
    }

    const { data: applied, error: applyError } = await supabase.rpc("business_suppress_apply", {
      p_owner: userId,
      p_target: targetId,
      p_type: type,
      p_reason: reason,
      p_until: type === "cooldown" ? suppressedUntil : null,
    });
    const appliedRow = applied as {
      ok?: boolean;
      status?: string;
      error?: string;
      preserved?: boolean;
      type?: string;
      reason?: string | null;
      suppressedAt?: string | null;
      suppressedUntil?: string | null;
      claimRemoved?: boolean;
      requestedReason?: string | null;
    } | null;
    if (appliedRow?.error === "PERMANENT_STOP_KEPT") {
      return NextResponse.json(
        { ok: false, error: "PERMANENT_STOP_KEPT", pipelineStatus: "SUPPRESSED" },
        { status: 409 }
      );
    }
    if (applyError || appliedRow?.ok !== true) {
      return NextResponse.json(
        {
          ok: false,
          error: "Failed to create suppression row",
          details: applyError?.message ?? "SUPPRESSION_NOT_SAVED",
        },
        { status: 500 }
      );
    }
    const claimRemoved = typeof appliedRow.claimRemoved === "boolean" ? appliedRow.claimRemoved : null;
    const storedType = appliedRow.type === undefined ? null : appliedRow.type;
    const storedReason = appliedRow.reason === undefined ? null : appliedRow.reason;
    const pipelineStatus = appliedRow.status === undefined ? null : appliedRow.status;

    return NextResponse.json({
      ok: claimRemoved !== null && storedType !== null && pipelineStatus !== null,
      mode: "live",
      preserved: appliedRow.preserved === true,
      suppression: {
        targetId,
        type: storedType,
        reason: storedReason,
        suppressedAt: appliedRow.suppressedAt === undefined ? null : appliedRow.suppressedAt,
        suppressedUntil: appliedRow.suppressedUntil === undefined ? null : appliedRow.suppressedUntil,
        requestedReason: appliedRow.requestedReason === undefined ? null : appliedRow.requestedReason,
      },
      claimRemoved,
      pipelineStatus,
      target: {
        id: targetRow.id,
        name: targetRow.name,
        source: targetRow.source,
        sourceId: targetRow.source_id,
      },
    });
  } catch (err: any) {
    const msg = err?.message ?? null;
    if (msg === "UNAUTHORIZED") {
      return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
    }
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid request",
        details: msg,
      },
      { status: 400 }
    );
  }
}