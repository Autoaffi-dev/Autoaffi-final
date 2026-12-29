export type DraftOfferState = "none" | "attached" | "missing";

export type ContentDraft = {
  id: string;
  user_id: string;
  client_draft_key: string;
  channel: "posts" | "reels";
  hook: string;
  caption: string;
  body: string;
  offer_id: string | null;
  offer_link: string | null;
  offer_state: DraftOfferState;
  version: number;
  updated_at: string;
};

export type DraftWrite = {
  userId: string;
  clientDraftKey: string;
  channel: "posts" | "reels";
  hook: string;
  caption: string;
  body: string;
  offerId: string | null;
  offerLink: string | null;
  offerOwned: boolean;
  offerSource: string | null;
};

const OFFER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isOfferUuid(value: string | null | undefined): boolean {
  return Boolean(value && OFFER_UUID.test(value));
}

export function draftTextPresent(input: { hook: string; caption: string; body: string }): boolean {
  return Boolean(input.hook.trim() || input.caption.trim() || input.body.trim());
}

export function nextOfferSelection(input: {
  currentId: string | null;
  explicitNone: boolean;
  items: Array<{ id: string; is_primary?: boolean | null }>;
}): string | null {
  if (input.explicitNone) return null;
  if (input.currentId) return input.currentId;
  const primary = input.items.find((item) => item.is_primary);
  if (primary?.id) return primary.id;
  return input.items[0]?.id || null;
}

export function resolveHistoricOfferLink(input: {
  nextOfferId: string | null;
  nextOfferState: DraftOfferState;
  existingOfferId: string | null;
  existingOfferLink: string | null;
}): string | null {
  if (input.nextOfferState !== "missing") return null;
  if (!input.nextOfferId || input.nextOfferId !== input.existingOfferId) return null;
  return input.existingOfferLink;
}

export function historicOfferLink(link: string | null, offerState: DraftOfferState): string | null {
  if (offerState === "attached") return link;
  return null;
}

export function prepareDraftWrite(
  input: DraftWrite
): { ok: true; offerState: DraftOfferState; offerId: string | null; offerLink: string | null } | { ok: false; error: string } {
  if (!input.userId) return { ok: false, error: "UNAUTHORIZED" };
  if (!input.clientDraftKey.trim()) return { ok: false, error: "MISSING_DRAFT_KEY" };
  if (!draftTextPresent(input)) return { ok: false, error: "EMPTY_DRAFT" };
  if (input.channel === "reels" && String(input.offerSource || "").toLowerCase() === "cj") {
    return { ok: false, error: "CJ_NOT_ALLOWED_IN_REELS" };
  }
  if (!input.offerId) {
    return { ok: true, offerState: "none", offerId: null, offerLink: null };
  }
  if (!input.offerOwned) {
    return { ok: true, offerState: "missing", offerId: input.offerId, offerLink: input.offerLink };
  }
  return {
    ok: true,
    offerState: "attached",
    offerId: input.offerId,
    offerLink: input.offerLink,
  };
}

export function sameDraftRetry(existing: ContentDraft | null, input: DraftWrite): boolean {
  if (!existing) return false;
  const prepared = prepareDraftWrite(input);
  if (!prepared.ok) return false;
  return (
    existing.user_id === input.userId &&
    existing.client_draft_key === input.clientDraftKey &&
    existing.channel === input.channel &&
    existing.hook === input.hook &&
    existing.caption === input.caption &&
    existing.body === input.body &&
    existing.offer_id === prepared.offerId &&
    existing.offer_state === prepared.offerState &&
    existing.offer_link === (prepared.offerState === "missing" ? existing.offer_link : prepared.offerLink)
  );
}

export function classifyDraftInsertFailure(input: {
  insertFailed: boolean;
  racedDraft: { id?: string } | null;
  sameRetry: boolean;
}): "saved" | "conflict" | "storage" {
  if (!input.insertFailed) return "saved";
  if (input.sameRetry) return "saved";
  if (input.racedDraft?.id) return "conflict";
  return "storage";
}

export function draftWriteConflict(
  existing: ContentDraft | null,
  input: { userId: string; channel: "posts" | "reels"; expectedVersion: number | null }
): string | null {
  if (!existing) return input.expectedVersion && input.expectedVersion > 0 ? "DRAFT_VERSION_CONFLICT" : null;
  if (existing.user_id !== input.userId) return "DRAFT_OWNER_MISMATCH";
  if (existing.channel !== input.channel) return "DRAFT_CHANNEL_MISMATCH";
  if (input.expectedVersion === null || existing.version !== input.expectedVersion) return "DRAFT_VERSION_CONFLICT";
  return null;
}
