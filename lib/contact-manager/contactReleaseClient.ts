import { getSupabaseAdmin } from "@/lib/supabase/server";

/**
 * Parameterized release calls. Production uses the existing server client.
 * A missing function or an uncertain payload stays closed. Tests install the
 * same call shape against the guarded local database.
 */
export type ContactReleaseCaller = (
  functionName: string,
  args: Record<string, unknown>
) => Promise<unknown>;

const RELEASE_FUNCTIONS = new Set([
  "contact_release_decide",
  "contact_release_claim_batch",
  "contact_release_handoff",
  "contact_release_finish",
  "contact_release_record_request",
  "contact_release_forget_request",
  "contact_release_confirmed_recipient",
  "contact_release_record_stop",
  "contact_release_verified_count",
  "contact_release_resolve_stranded",
  "contact_release_read_request",
  "contact_release_reconcile_receipt",
]);

let testCaller: ContactReleaseCaller | null = null;

export function setContactReleaseCallerForTests(caller: ContactReleaseCaller | null) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("CONTACT_RELEASE_TEST_CALLER_BLOCKED");
  }
  testCaller = caller;
}

export function contactReleaseCallerActive(): boolean {
  if (testCaller) return true;
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

export async function callContactRelease(
  functionName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown> | null> {
  if (!RELEASE_FUNCTIONS.has(functionName)) return null;
  try {
    const raw = testCaller
      ? await testCaller(functionName, args)
      : await callServerFunction(functionName, args);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return raw as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function callServerFunction(functionName: string, args: Record<string, unknown>) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc(functionName, args);
  if (error) return null;
  return data;
}
