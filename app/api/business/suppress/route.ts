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

    // Two transactions. A failed or lost apply response never loses a committed
    // request. Repeating the request returns the same receipt for this owner.
    let receiptId: string | null = null;
    if (type === "hard") {
      const { data, error } = await supabase.rpc("business_stop_receive", {
        p_owner: userId, p_target: targetId, p_reason: reason,
      });
      if (error?.message === "TARGET_NOT_CONFIRMED") {
        return NextResponse.json({ ok: false, error: "Target not found" }, { status: 404 });
      }
      if (error || data?.ok !== true || data.error != null || data.ownerId !== userId || data.targetId !== targetId ||
          typeof data.receiptId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.receiptId) ||
          typeof data.applyReady !== "boolean" || !["received", "unresolved"].includes(data.state) ||
          (data.state === "unresolved" && data.applyReady)) {
        return NextResponse.json({ ok: false, error: "STOP_NOT_CONFIRMED" }, { status: 503 });
      }
      receiptId = data.receiptId;
      if (!data.applyReady) {
        return NextResponse.json({
          ok: false, state: data.state, receiptId, received: true, applied: false,
          message: "Stop request received. The stop has not yet been confirmed.",
        }, { status: 202 });
      }
    }

    const { data: applied, error: applyError } = type === "hard"
      ? await supabase.rpc("business_stop_apply", { p_owner: userId, p_target: targetId, p_receipt: receiptId })
      : await supabase.rpc("business_suppress_apply", {
          p_owner: userId, p_target: targetId, p_type: type, p_reason: reason, p_until: suppressedUntil,
        });
    if (type === "hard" && (applyError || applied?.ok !== true || applied.error != null || applied.state !== "applied" ||
        applied.receiptId !== receiptId || applied.ownerId !== userId || applied.targetId !== targetId ||
        applied.type !== "hard" || applied.status !== "SUPPRESSED" || applied.suppressedUntil !== null ||
        typeof applied.claimRemoved !== "boolean" || typeof applied.preserved !== "boolean")) {
      return NextResponse.json({ ok: false, error: "STOP_NOT_CONFIRMED" }, { status: 503 });
    }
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
      ...(type === "hard" ? { state: "applied", received: true, applied: true, receiptId } : {}),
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