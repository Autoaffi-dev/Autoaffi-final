import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/supabase/server";
import { recordBusinessEvent } from "@/lib/business/services/eventsService";

export async function POST(req: Request) {
  try {
    const userId = await requireUserId(req);
    const body = await req.json();

    const targetId = body?.targetId as string | undefined;
    const eventType = body?.eventType as
      | "sent"
      | "reply"
      | "no"
      | "stop"
      | "bounce"
      | undefined;

    if (!targetId || !eventType) {
      return NextResponse.json(
        { ok: false, error: "Missing targetId/eventType" },
        { status: 400 }
      );
    }

    const channel = typeof body?.channel === "string" ? body.channel : "email";
    if (eventType === "sent" && channel === "email") {
      return NextResponse.json(
        { ok: false, error: "RECEIPT_NOT_VERIFIED" },
        { status: 403 }
      );
    }

    const recorded = await recordBusinessEvent({
      userId,
      targetId,
      eventType,
      channel,
      meta: body?.meta ?? null,
    });
    if (!recorded.saved) {
      return NextResponse.json({ ok: false, error: "BUSINESS_EVENT_NOT_SAVED" }, { status: 500 });
    }

    return NextResponse.json({ ok: true, targetId, eventType, duplicate: recorded.duplicate });
  } catch (err: any) {
    const msg = err?.message ?? "Unknown error";
    const status = msg === "UNAUTHORIZED" ? 401 : 400;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}