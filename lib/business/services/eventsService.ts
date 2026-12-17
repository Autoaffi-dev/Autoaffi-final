import type { EventType } from "../db/eventsRepo";
import { getSupabaseAdmin } from "@/lib/supabase/server";

/**
 * One database function locks the company, writes the event, and updates the
 * pipeline. A Gmail receipt that was already accepted is retried only as a
 * database write by the send route.
 */
export async function recordBusinessEvent(input: {
  userId: string;
  targetId: string;
  eventType: EventType;
  channel?: string | null;
  meta?: Record<string, unknown> | null;
}): Promise<{ saved: boolean; duplicate: boolean }> {
  const { data, error } = await getSupabaseAdmin().rpc("business_event_write", {
    p_owner: input.userId,
    p_target: input.targetId,
    p_kind: input.eventType,
    p_channel: input.channel ?? null,
    p_meta: input.meta ?? {},
  });
  const row = data as { saved?: unknown; duplicate?: unknown; id?: unknown } | null;
  const saved = !error
    && row?.saved === true
    && typeof row.duplicate === "boolean"
    && typeof row.id === "string"
    && row.id.trim().length > 0;
  if (!saved) throw new Error("BUSINESS_EVENT_NOT_SAVED");
  return { saved: true, duplicate: row.duplicate === true };
}
