/**
 * Test code only. This file is not a traffic route and it is not part of
 * fc612429. The rollback test builds the decision facts itself and calls
 * the old handlers only when those facts say the send is open. A missing
 * reservation with both stop flags false is not a protected send path.
 */

export type LegacyReservationState = "reserved" | "delivering" | "unclear" | "stopped" | "sent";

export type LegacySendFacts = {
  reservationState: string | null;
  businessSuppressed: boolean;
  contactStopped: boolean;
};

export type LegacySendClosure = {
  closed: true;
  reason: string;
  stoppedBefore: "legacy-handler";
};

const CLOSED_STATES = new Set<LegacyReservationState>(["reserved", "delivering", "unclear", "stopped", "sent"]);

export function legacySendDecision(facts: LegacySendFacts): LegacySendClosure | { closed: false } {
  if (facts.contactStopped) {
    return { closed: true, reason: "CONTACT_MARKED_DO_NOT_CONTACT", stoppedBefore: "legacy-handler" };
  }
  if (facts.businessSuppressed) {
    return { closed: true, reason: "BUSINESS_SUPPRESSED", stoppedBefore: "legacy-handler" };
  }
  if (facts.reservationState && CLOSED_STATES.has(facts.reservationState as LegacyReservationState)) {
    return {
      closed: true,
      reason: `RESERVATION_${facts.reservationState.toUpperCase()}`,
      stoppedBefore: "legacy-handler",
    };
  }
  return { closed: false };
}

export async function receiveLegacySend<T>(
  decision: LegacySendClosure | { closed: false },
  handler: () => Promise<T>
): Promise<{ blocked: LegacySendClosure; result?: undefined } | { blocked: null; result: T }> {
  if (decision.closed) return { blocked: decision };
  return { blocked: null, result: await handler() };
}
