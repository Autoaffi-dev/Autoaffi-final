export type OfferLookupStatus = "pending" | "found" | "missing" | "read_error" | "cj_blocked" | "none" | "unauthorized";

export function offerIdForSave(input: {
  intendedOfferId: string | null;
  loadedOfferId: string | null;
  lookupStatus: OfferLookupStatus;
}): { ok: true; offerId: string | null } | { ok: false; reason: "pending" | "read_error" } {
  if (input.lookupStatus === "pending") return { ok: false, reason: "pending" };
  if (input.lookupStatus === "read_error" || input.lookupStatus === "unauthorized") {
    return { ok: false, reason: "read_error" };
  }
  if (input.lookupStatus === "none" || !input.intendedOfferId) {
    return { ok: true, offerId: null };
  }
  if (input.lookupStatus === "found") {
    return { ok: true, offerId: input.loadedOfferId || input.intendedOfferId };
  }
  if (input.lookupStatus === "missing" || input.lookupStatus === "cj_blocked") {
    return { ok: true, offerId: input.intendedOfferId };
  }
  return { ok: true, offerId: input.intendedOfferId };
}
