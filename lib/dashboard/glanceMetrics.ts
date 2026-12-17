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

/** Steps one and two follow verified reads. Created content is not counted. */
export function verifiedStartSteps(socials: GlanceRead, offers: GlanceRead): GlanceRead {
  if (socials.status === "loading" || offers.status === "loading") return { status: "loading" };
  if (socials.status !== "ready" || offers.status !== "ready") return { status: "error" };
  return {
    status: "ready",
    count: (socials.count > 0 ? 1 : 0) + (offers.count > 0 ? 1 : 0),
  };
}
