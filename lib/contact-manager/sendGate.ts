import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/server";

// An operator pause wins even when the database is unavailable. Re-read the
// shared state on each boundary, including the last hop to the provider.
export async function sendingPaused(): Promise<boolean> {
  if (process.env.CONTACT_SEND_MODE !== "ready") return true;
  try {
    const { data, error } = await getSupabaseAdmin().rpc("contact_transition_send_ready");
    return Boolean(error) || data !== true || process.env.CONTACT_SEND_MODE !== "ready";
  } catch {
    return true;
  }
}

export function pausedResponse() {
  return NextResponse.json(
    { ok: false, error: "SENDING_PAUSED", message: "Email sending is paused. Do not send again." },
    { status: 503 }
  );
}
