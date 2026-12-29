export type BrandProfile = {
  user_id: string;
  niche: string | null;
  audience: string | null;
  outcome: string | null;
  locale: string | null;
  tone: string | null;
  updated_at: string | null;
};

const TONES = new Set(["friendly", "direct", "premium"]);

function hasOwn(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function readNullableText(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function applyBrandProfilePatch(
  existing: BrandProfile | null,
  userId: string,
  body: Record<string, unknown>,
  nowIso: string
): { ok: true; profile: BrandProfile } | { ok: false; error: string } {
  const base: BrandProfile = existing ?? {
    user_id: userId,
    niche: null,
    audience: null,
    outcome: null,
    locale: "en",
    tone: "friendly",
    updated_at: null,
  };

  if (base.user_id !== userId) return { ok: false, error: "OWNER_MISMATCH" };

  const next: BrandProfile = { ...base, user_id: userId };

  if (hasOwn(body, "niche")) next.niche = readNullableText(body.niche);
  if (hasOwn(body, "audience")) next.audience = readNullableText(body.audience);
  if (hasOwn(body, "outcome")) next.outcome = readNullableText(body.outcome);
  if (hasOwn(body, "locale")) {
    const locale = readNullableText(body.locale);
    next.locale = locale || "en";
  }
  if (hasOwn(body, "tone")) {
    const tone = readNullableText(body.tone) || "friendly";
    if (!TONES.has(tone)) return { ok: false, error: "INVALID_TONE" };
    next.tone = tone;
  }

  next.updated_at = nowIso;
  return { ok: true, profile: next };
}
