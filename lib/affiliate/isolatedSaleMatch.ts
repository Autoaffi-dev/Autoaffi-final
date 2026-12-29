export type SavedOfferRef = {
  userId: string;
  offerId: string;
  subid: string;
  network: "warriorplus" | "cj" | "aliexpress" | "awin";
};

export type SimulatedSale = {
  eventId: string;
  network: SavedOfferRef["network"];
  subid: string | null;
  amount: number;
  currency: string;
  kind: "sale" | "rebill" | "refund";
};

export type MatchResult =
  | { status: "matched"; userId: string; offerId: string; eventId: string }
  | { status: "unmatched"; eventId: string; reason: string }
  | { status: "duplicate"; eventId: string };

/** The caller owns seenEventIds. This function reads the set and does not add to it. */
export function matchSimulatedSale(
  sale: SimulatedSale,
  offers: SavedOfferRef[],
  seenEventIds: Set<string>
): MatchResult {
  if (seenEventIds.has(sale.eventId)) return { status: "duplicate", eventId: sale.eventId };
  if (!sale.subid) return { status: "unmatched", eventId: sale.eventId, reason: "UNKNOWN_REFERENCE" };

  const hits = offers.filter((offer) => offer.network === sale.network && offer.subid === sale.subid);
  if (hits.length !== 1) {
    return { status: "unmatched", eventId: sale.eventId, reason: hits.length === 0 ? "UNKNOWN_REFERENCE" : "AMBIGUOUS_REFERENCE" };
  }
  return { status: "matched", userId: hits[0].userId, offerId: hits[0].offerId, eventId: sale.eventId };
}

/** The simulated run owns the set. Call this after a match or a recorded miss that should not be retried as new. */
export function rememberSimulatedSale(seenEventIds: Set<string>, eventId: string): void {
  seenEventIds.add(eventId);
}

export function aliexpressSharedTrackingCannotAttribute(trackingId: string, userIds: string[]): boolean {
  void userIds;
  return Boolean(trackingId);
}

export function aliexpressSidMayAttribute(input: {
  sid: string | null;
  approvedSid: string | null;
  subPartnerId: string | null;
  expectedSubPartnerId: string | null;
}): boolean {
  return Boolean(
    input.sid &&
      input.approvedSid &&
      input.sid === input.approvedSid &&
      input.subPartnerId &&
      input.expectedSubPartnerId &&
      input.subPartnerId === input.expectedSubPartnerId
  );
}

export type CjCommissionRow = {
  orderId: string;
  commissionId: string;
  kind: "sale" | "correction" | "renewal";
  sid: string | null;
  amount: number;
};

export function recordCjCommissionRows(
  rows: CjCommissionRow[],
  offers: SavedOfferRef[]
): Array<{ commissionId: string; orderId: string; status: "matched" | "unmatched" | "duplicate" | "conflict"; reason: string }> {
  const seen = new Map<string, CjCommissionRow>();
  return rows.map((row) => {
    const previous = seen.get(row.commissionId);
    if (previous) {
      const same =
        previous.orderId === row.orderId &&
        previous.amount === row.amount &&
        previous.kind === row.kind &&
        previous.sid === row.sid;
      return {
        commissionId: row.commissionId,
        orderId: row.orderId,
        status: same ? "duplicate" : "conflict",
        reason: same ? "SAME_COMMISSION_ID" : "COMMISSION_ID_CONFLICT",
      };
    }
    seen.set(row.commissionId, row);
    if (row.kind === "renewal" && !row.sid) {
      return { commissionId: row.commissionId, orderId: row.orderId, status: "unmatched", reason: "RENEWAL_REFERENCE_MISSING" };
    }
    const match = matchSimulatedSale(
      { eventId: row.commissionId, network: "cj", subid: row.sid, amount: row.amount, currency: "USD", kind: row.kind === "renewal" ? "rebill" : "sale" },
      offers,
      new Set()
    );
    if (match.status === "matched") {
      return { commissionId: row.commissionId, orderId: row.orderId, status: "matched", reason: row.kind === "correction" ? "CORRECTION_KEPT" : "FIRST_SEEN" };
    }
    return { commissionId: row.commissionId, orderId: row.orderId, status: "unmatched", reason: match.status === "unmatched" ? match.reason : "UNKNOWN_REFERENCE" };
  });
}
