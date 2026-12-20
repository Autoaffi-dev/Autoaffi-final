import { getSupabaseAdmin } from "@/lib/supabase/server";

type CooldownRunResultItem = {
  targetId: string;
  userId: string;
  action: "cooldown_applied" | "skipped";
  reason: string;
};

type CooldownRunResult = {
  scanned: number;
  applied: number;
  skipped: number;
  items: CooldownRunResultItem[];
};

type ClaimedRow = {
  target_id: string;
  claimed_by: string;
  last_activity_at: string | null;
};

function daysAgoIso(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

function addDaysIso(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export async function runCooldownMaintenance(input?: {
  inactiveDays?: number;
  cooldownDays?: number;
  limit?: number;
}): Promise<CooldownRunResult> {
  const supabase = getSupabaseAdmin();

  // ✅ viktigt: tillåt 0 i testläge
  const inactiveDays = Math.max(0, Number(input?.inactiveDays ?? 45));
  const cooldownDays = Math.max(1, Number(input?.cooldownDays ?? 90));
  const limit = Math.min(500, Math.max(1, Number(input?.limit ?? 100)));

  const inactiveBeforeIso = daysAgoIso(inactiveDays);
  const suppressedUntilIso = addDaysIso(cooldownDays);

  // 1) Find old claims that look inactive
  const { data: claimRows, error: claimsError } = await supabase
    .from("business_claims")
    .select("target_id, claimed_by, last_activity_at")
    .lte("last_activity_at", inactiveBeforeIso)
    .limit(limit);

  if (claimsError) {
    throw new Error(`Failed to load old claims: ${claimsError.message}`);
  }

  const claims = (claimRows ?? []) as ClaimedRow[];

  const result: CooldownRunResult = {
    scanned: claims.length,
    applied: 0,
    skipped: 0,
    items: [],
  };

  for (const claim of claims) {
    const targetId = claim.target_id;
    const userId = claim.claimed_by;

    if (!targetId || !userId) {
      result.skipped += 1;
      result.items.push({
        targetId: targetId ?? "",
        userId: userId ?? "",
        action: "skipped",
        reason: "missing_target_or_user",
      });
      continue;
    }

    // The scan is only a candidate list. The database rechecks inactivity,
    // owner, reply, win and suppression under the target and claim locks.
    const { data, error } = await supabase.rpc("business_cooldown_if_idle", {
      p_target: targetId,
      p_owner: userId,
      p_activity: claim.last_activity_at,
      p_cutoff: inactiveBeforeIso,
      p_until: suppressedUntilIso,
    });
    if (error || data?.ok !== true || typeof data.applied !== "boolean" ||
        typeof data.reason !== "string" || (data.applied && data.reason !== "inactive_no_reply")) {
      throw new Error("Cooldown could not be confirmed.");
    }
    if (data.applied) result.applied += 1;
    result.items.push({
      targetId,
      userId,
      action: data.applied ? "cooldown_applied" : "skipped",
      reason: data.reason,
    });
  }

  result.skipped = result.items.filter((x) => x.action === "skipped").length;
  return result;
}