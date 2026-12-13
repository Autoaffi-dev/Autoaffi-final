export const REFRESH_LOCK_PREFIX = "autoaffi:refresh-lock:";
export const REFRESH_LOCK_TTL_MS = 15 * 60 * 1000;

export type LockRow = {
  id?: string;
  external_id: string;
  claim_status: string;
  claimed_at: string;
};

export function refreshLockExternalId(scope: string): string {
  return `${REFRESH_LOCK_PREFIX}${scope}`;
}

export function decideRefreshLock(input: {
  existing: LockRow | null;
  nowMs: number;
  ttlMs: number;
}): "insert" | "busy" | "takeover" {
  if (!input.existing) return "insert";
  if (input.existing.claim_status !== "claimed") return "takeover";
  const claimedAt = new Date(input.existing.claimed_at).getTime();
  if (!Number.isFinite(claimedAt) || input.nowMs - claimedAt >= input.ttlMs) return "takeover";
  return "busy";
}

type LockClient = {
  from(table: string): any;
};

async function defaultClient(): Promise<LockClient> {
  const mod = await import("@/lib/supabaseAdmin");
  return mod.supabaseAdmin;
}

export async function acquireRefreshLock(
  scope: string,
  client?: LockClient
): Promise<{ state: "acquired" | "busy" | "unavailable"; externalId: string }> {
  const db = client || (await defaultClient());
  const externalId = refreshLockExternalId(scope);
  const now = new Date().toISOString();
  try {
    const existingResult = await db
      .from("lead_refresh_locks")
      .select("scope,status,claimed_at")
      .eq("scope", externalId)
      .maybeSingle();
    if (existingResult?.error) return { state: "unavailable", externalId };

    const stored = existingResult?.data as
      | { scope?: string; status?: string; claimed_at?: string }
      | null;
    const decision = decideRefreshLock({
      existing: stored
        ? {
            external_id: String(stored.scope || ""),
            claim_status: String(stored.status || ""),
            claimed_at: String(stored.claimed_at || ""),
          }
        : null,
      nowMs: Date.now(),
      ttlMs: REFRESH_LOCK_TTL_MS,
    });
    if (decision === "busy") return { state: "busy", externalId };

    if (decision === "takeover") {
      const updated = await db
        .from("lead_refresh_locks")
        .update({ status: "claimed", claimed_at: now, updated_at: now })
        .eq("scope", externalId);
      if (updated?.error) return { state: "unavailable", externalId };
      return { state: "acquired", externalId };
    }

    const inserted = await db.from("lead_refresh_locks").insert({
      scope: externalId,
      status: "claimed",
      claimed_at: now,
      updated_at: now,
    });
    if (inserted?.error) {
      if (inserted.error.code === "23505") return { state: "busy", externalId };
      return { state: "unavailable", externalId };
    }
    return { state: "acquired", externalId };
  } catch {
    return { state: "unavailable", externalId };
  }
}

export async function releaseRefreshLock(externalId: string, client?: LockClient): Promise<void> {
  const db = client || (await defaultClient());
  try {
    await db
      .from("lead_refresh_locks")
      .update({
        status: "released",
        updated_at: new Date().toISOString(),
      })
      .eq("scope", externalId);
  } catch {
    // A missed release expires through the lock TTL. The scan result is unchanged.
  }
}
