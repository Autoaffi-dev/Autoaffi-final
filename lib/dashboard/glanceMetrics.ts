export type GlanceRead =
  | { status: "loading" }
  | { status: "ready"; count: number }
  | { status: "unavailable" }
  | { status: "error" };

export function countActiveRecurringPlatforms(platforms: unknown): number | null {
  if (!platforms || typeof platforms !== "object" || Array.isArray(platforms)) return null;
  let count = 0;
  for (const value of Object.values(platforms as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if ((value as { active?: unknown }).active === true) count += 1;
  }
  return count;
}

/** Published posts have no reliable ledger yet. Never invent a zero. */
export function postsPublishedRead(): GlanceRead {
  return { status: "unavailable" };
}
