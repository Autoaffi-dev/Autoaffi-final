import {
  contactSourceMayBeViewed,
  contactStopIsActive,
  emailsMatch,
  isServerContactPurpose,
  type ContactActionDecision,
  type ContactStopState,
  type ServerContactPurpose,
} from "./contactRelease";

/**
 * One allowed reply is reserved before Gmail, for both Contact Manager and
 * Business Finder, on the same key. The durable table is not created here.
 */
export const CONTACT_SEND_RESERVATION_SCHEMA = `
-- Authoritative definition: db/review/contact-release.sql
-- source_record_id is traceability and is not part of the primary key.
primary key (user_id, channel, action, right_key)
`.trim();

export type SendReservationState = "reserved" | "sent" | "unclear" | "stopped";

export type SendReservationClaim =
  | { claimed: true; state: "reserved" }
  | { claimed: false; state: SendReservationState; recipientEmail: string };

export interface ContactSendLedger {
  claim(key: string, recipientEmail: string): Promise<SendReservationClaim>;
  mark(key: string, state: Exclude<SendReservationState, "reserved">): Promise<void>;
}

export type ReservedDelivery<T> =
  | { delivered: true; result: T }
  | { delivered: false; reason: string; message: string };

export type DeliveryReread = {
  email: string | null;
  stop: ContactStopState;
  ownerId: string;
  sourceType: string;
  sourceRecordId: string;
};

/** No database ledger is connected. A missing ledger never sends. */
export function durableContactSendLedger(): ContactSendLedger | null {
  return null;
}

export function contactSendReservationKey(input: {
  ownerId: string;
  action: string;
  rightKey: string;
}): string {
  return [input.ownerId.trim(), "email", input.action.trim(), input.rightKey.trim().toLowerCase()].join("\n");
}

export class MemoryContactSendLedger implements ContactSendLedger {
  private readonly rows = new Map<string, { recipientEmail: string; state: SendReservationState }>();
  private tail: Promise<void> = Promise.resolve();

  private exclusive<T>(work: () => T): Promise<T> {
    const run = this.tail.then(() => work());
    this.tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  claim(key: string, recipientEmail: string): Promise<SendReservationClaim> {
    return this.exclusive(() => {
      const existing = this.rows.get(key);
      if (existing) {
        return { claimed: false, state: existing.state, recipientEmail: existing.recipientEmail };
      }
      this.rows.set(key, { recipientEmail, state: "reserved" });
      return { claimed: true, state: "reserved" };
    });
  }

  mark(key: string, state: Exclude<SendReservationState, "reserved">): Promise<void> {
    return this.exclusive(() => {
      const existing = this.rows.get(key);
      if (!existing) return;
      existing.state = state;
    });
  }
}

function denied(reason: string, message: string): ReservedDelivery<never> {
  return { delivered: false, reason, message };
}

export async function deliverOneReservedReply<T>(input: {
  ledger: ContactSendLedger | null;
  decision: ContactActionDecision;
  purpose: ServerContactPurpose | null;
  ownerId: string;
  sourceType: string;
  sourceRecordId: string;
  recipientEmail: string;
  reread: () => Promise<DeliveryReread>;
  deliver: () => Promise<T>;
}): Promise<ReservedDelivery<T>> {
  if (!contactSourceMayBeViewed(input.sourceType)) {
    return denied("CONTACT_NOT_AVAILABLE", "This contact is not available.");
  }
  if (!input.decision.send || !isServerContactPurpose(input.purpose)) {
    return denied(
      input.decision.reason,
      input.decision.message || "A reply cannot be sent until the server has stored a verified purpose."
    );
  }
  if (input.purpose.ownerId !== input.ownerId.trim() || input.purpose.source !== input.sourceType) {
    return denied("OWNER_MISMATCH", "The stored purpose belongs to another owner or source.");
  }
  const recipient = input.recipientEmail.trim().toLowerCase();
  if (!recipient) return denied("RECIPIENT_MISSING", "The stored request has no recipient address.");
  if (!input.ledger) {
    return denied("RESERVATION_UNAVAILABLE", "One reply cannot be reserved until the send ledger exists.");
  }

  const rightKey = input.purpose.kind === "first_outreach" ? recipient : input.purpose.recipientId.trim();
  const key = contactSendReservationKey({
    ownerId: input.ownerId,
    action: input.purpose.kind,
    rightKey,
  });
  const claim = await input.ledger.claim(key, recipient);
  if (!claim.claimed) {
    if (!emailsMatch(claim.recipientEmail, recipient)) {
      return denied("RECIPIENT_CHANGED", "The recipient changed, so nothing was sent.");
    }
    if (claim.state === "sent") return denied("ONE_REPLY_ALREADY_USED", "One server-verified reply has already been used.");
    if (claim.state === "stopped") return denied("STOP_HAS_PRIORITY", "This contact is stopped.");
    return denied("DELIVERY_UNRESOLVED", "An earlier send is still unresolved. Wait until that outcome is known.");
  }

  const current = await input.reread();
  if (current.ownerId !== input.ownerId.trim() || current.sourceType !== input.sourceType) {
    await input.ledger.mark(key, "unclear");
    return denied("OWNER_MISMATCH", "The contact no longer matches the reserved request.");
  }
  if (contactStopIsActive(current.stop)) {
    await input.ledger.mark(key, "stopped");
    return denied("STOP_HAS_PRIORITY", "This contact was stopped before delivery.");
  }
  if (!emailsMatch(current.email, recipient)) {
    await input.ledger.mark(key, "unclear");
    return denied("RECIPIENT_CHANGED", "The recipient changed before delivery, so nothing was sent.");
  }

  try {
    const result = await input.deliver();
    await input.ledger.mark(key, "sent");
    return { delivered: true, result };
  } catch {
    await input.ledger.mark(key, "unclear");
    return denied("DELIVERY_UNCLEAR", "Delivery did not complete. A new attempt waits until the outcome is known.");
  }
}
