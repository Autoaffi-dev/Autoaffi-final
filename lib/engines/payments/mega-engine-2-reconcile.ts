export type LedgerKind = "own-link" | "central-commission" | "autoaffi-subscription";
export type LedgerEventType = "sale" | "renewal" | "partial-return" | "refund";

export type LedgerEvent = {
  eventId: string;
  userId: string | null;
  kind: LedgerKind;
  amount: number;
  currency: string;
  direction: "credit" | "debit";
  relatedEventId?: string | null;
  eventType?: LedgerEventType;
  reportKey?: string | null;
};

export type ReconcileRow = {
  eventId: string;
  status: "accepted" | "duplicate" | "conflict" | "unmatched" | "held";
  reason: string;
  userId: string | null;
  amount: number;
  currency: string;
  kind: LedgerKind;
  direction: "credit" | "debit";
};

function validAmount(amount: number): boolean {
  return Number.isFinite(amount) && amount >= 0 && Math.round(amount * 100) === amount * 100;
}

export function reconcileLedger(events: LedgerEvent[]): ReconcileRow[] {
  const seen = new Map<string, LedgerEvent>();
  const fingerprints = new Map<string, string>();
  const returned = new Map<string, number>();
  const rows: ReconcileRow[] = [];

  for (const event of events) {
    const previous = seen.get(event.eventId);
    if (!event.userId) {
      rows.push({ ...pick(event), status: "unmatched", reason: "UNKNOWN_ID" });
      continue;
    }
    if (!validAmount(event.amount) || !/^[A-Z]{3}$/.test(event.currency)) {
      rows.push({ ...pick(event), status: "conflict", reason: "INVALID_AMOUNT" });
      continue;
    }
    if (previous) {
      const same =
        previous.userId === event.userId &&
        previous.amount === event.amount &&
        previous.currency === event.currency &&
        previous.kind === event.kind &&
        previous.direction === event.direction &&
        (previous.eventType || "sale") === (event.eventType || "sale") &&
        (previous.relatedEventId || null) === (event.relatedEventId || null);
      rows.push({
        ...pick(event),
        status: same ? "duplicate" : "conflict",
        reason: same ? "IDENTICAL_DUPLICATE" : "CONFLICTING_DUPLICATE",
      });
      continue;
    }

    const fingerprint = event.reportKey
      ? [
          event.userId,
          event.kind,
          event.reportKey,
          event.amount,
          event.currency,
          event.direction,
          event.eventType || "sale",
        ].join("|")
      : null;
    if (fingerprint) {
      const reportedAs = fingerprints.get(fingerprint);
      if (reportedAs && reportedAs !== event.eventId) {
        rows.push({ ...pick(event), status: "duplicate", reason: "DOUBLE_REPORT" });
        continue;
      }
    }

    if (event.relatedEventId) {
      const related = seen.get(event.relatedEventId);
      if (!related) {
        rows.push({ ...pick(event), status: "held", reason: "REVERSE_ORDER" });
        continue;
      }
      if (related.userId !== event.userId) {
        rows.push({ ...pick(event), status: "conflict", reason: "OTHER_ACCOUNT" });
        continue;
      }
      if (related.kind !== event.kind) {
        rows.push({ ...pick(event), status: "conflict", reason: "OTHER_KIND" });
        continue;
      }
      if (related.currency !== event.currency) {
        rows.push({ ...pick(event), status: "conflict", reason: "OTHER_CURRENCY" });
        continue;
      }
      const relatedType = related.eventType || "sale";
      if (relatedType === "partial-return" || relatedType === "refund") {
        rows.push({ ...pick(event), status: "held", reason: "RETURN_AGAINST_RETURN" });
        continue;
      }
      if (event.direction !== "debit" && (event.eventType === "partial-return" || event.eventType === "refund")) {
        rows.push({ ...pick(event), status: "conflict", reason: "RETURN_DIRECTION" });
        continue;
      }
      if (event.eventType === "partial-return" || event.eventType === "refund") {
        const already = returned.get(related.eventId) || 0;
        if (already + event.amount > related.amount) {
          rows.push({ ...pick(event), status: "conflict", reason: "RETURN_EXCEEDS_SALE" });
          continue;
        }
        returned.set(related.eventId, already + event.amount);
      }
    }

    seen.set(event.eventId, event);
    if (fingerprint) fingerprints.set(fingerprint, event.eventId);
    rows.push({
      ...pick(event),
      status: "accepted",
      reason: event.eventType === "renewal" ? "RENEWAL" : "FIRST_SEEN",
    });
  }

  return rows;
}

export function ledgerTotalsByKind(rows: ReconcileRow[]): Record<LedgerKind, number> {
  const totals: Record<LedgerKind, number> = {
    "own-link": 0,
    "central-commission": 0,
    "autoaffi-subscription": 0,
  };
  const currencies = new Map<LedgerKind, string>();
  for (const row of rows) {
    if (row.status !== "accepted") continue;
    const previous = currencies.get(row.kind);
    if (previous && previous !== row.currency) continue;
    currencies.set(row.kind, row.currency);
    totals[row.kind] += row.direction === "debit" ? -row.amount : row.amount;
  }
  return totals;
}

export function ledgerTotalsGrouped(rows: ReconcileRow[]): Array<{
  userId: string;
  currency: string;
  kind: LedgerKind;
  amount: number;
}> {
  const grouped = new Map<string, { userId: string; currency: string; kind: LedgerKind; amount: number }>();
  for (const row of rows) {
    if (row.status !== "accepted" || !row.userId) continue;
    const key = `${row.userId}|${row.currency}|${row.kind}`;
    const current = grouped.get(key) || { userId: row.userId, currency: row.currency, kind: row.kind, amount: 0 };
    current.amount += row.direction === "debit" ? -row.amount : row.amount;
    grouped.set(key, current);
  }
  return [...grouped.values()];
}

function pick(event: LedgerEvent) {
  return {
    eventId: event.eventId,
    userId: event.userId,
    amount: event.amount,
    currency: event.currency,
    kind: event.kind,
    direction: event.direction,
  };
}

export function heldAmount(rows: ReconcileRow[]): number | null {
  const open = rows.filter((row) => row.status === "unmatched" || row.status === "conflict" || row.status === "held");
  if (open.some((row) => !Number.isFinite(row.amount))) return null;
  const currencies = new Set(open.map((row) => row.currency));
  if (currencies.size > 1) return null;
  return open.reduce((sum, row) => sum + row.amount, 0);
}
