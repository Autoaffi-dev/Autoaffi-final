import { callContactRelease, contactReleaseCallerActive } from "@/lib/contact-manager/contactReleaseClient";

/**
 * Release decisions go through parameterized database functions.
 * An absent function or an unreadable answer stays closed and does not send.
 */

export type ReleaseDecision = {
  available: boolean;
  ok: boolean;
  suggest: boolean;
  send: boolean;
  claimed: boolean;
  reason: string;
  rule: string | null;
  action: string | null;
  rightKey: string | null;
};

export type ReleaseSubject = {
  actorId: string;
  action: "explicit_request_one_reply" | "first_outreach";
  sourceType: "qr-leads" | "business-finder";
  sourceRecordId: string;
  recipient: string;
};

export function contactReleaseConfigured(): boolean {
  return contactReleaseCallerActive();
}

export async function contactReleasePreview(subject: ReleaseSubject): Promise<ReleaseDecision> {
  return decide(subject, false);
}

export async function contactReleaseClaim(subject: ReleaseSubject): Promise<ReleaseDecision> {
  return decide(subject, true);
}

export async function contactReleaseClaimBatch(input: {
  actorId: string;
  recipients: Array<{ recipient: string; sourceRecordId: string }>;
}): Promise<ReleaseDecision> {
  if (!contactReleaseCallerActive()) return closed("RESERVATION_UNAVAILABLE");
  const row = await callContactRelease("contact_release_claim_batch", {
    payload: {
      actor_id: input.actorId,
      recipients: input.recipients.map((item) => ({
        recipient: item.recipient,
        source_record_id: item.sourceRecordId,
      })),
    },
  });
  if (!row) return closed("RESERVATION_UNAVAILABLE");
  return decisionFrom(row, true);
}

export async function contactReleaseHandoff(input: {
  actorId: string;
  action: string;
  rightKey: string;
  sourceRecordId: string;
  recipient: string;
  inboxId?: string | null;
}): Promise<{ proceed: boolean; reason: string; attemptId: string | null }> {
  if (!contactReleaseCallerActive()) return { proceed: false, reason: "RESERVATION_UNAVAILABLE", attemptId: null };
  const row = await callContactRelease("contact_release_handoff", {
    payload: {
      actor_id: input.actorId,
      action: input.action,
      right_key: input.rightKey,
      source_record_id: input.sourceRecordId,
      recipient: input.recipient,
      inbox_id: input.inboxId || "",
    },
  });
  const attemptId = text(row?.attempt_id);
  if (!row || row.ok !== true || row.proceed !== true || !attemptId) {
    return { proceed: false, reason: text(row?.reason) || "DELIVERY_UNRESOLVED", attemptId: null };
  }
  return { proceed: true, reason: "", attemptId };
}

export async function contactReleaseFinish(input: {
  actorId: string;
  action: string;
  rightKey: string;
  state: "sent" | "unclear" | "stopped";
  attemptId: string;
  providerMessageId?: string | null;
  providerThreadId?: string | null;
}): Promise<{ finished: boolean }> {
  if (!contactReleaseCallerActive()) return { finished: false };
  const row = await callContactRelease("contact_release_finish", {
    payload: {
      actor_id: input.actorId,
      action: input.action,
      right_key: input.rightKey,
      state: input.state,
      attempt_id: input.attemptId,
      provider_message_id: input.providerMessageId || "",
      provider_thread_id: input.providerThreadId || "",
    },
  });
  if (!row || row.ok !== true || row.finished !== true || row.state !== input.state) return { finished: false };
  return { finished: true };
}

export async function contactReleaseReconcileReceipt(input: {
  actorId: string;
  action: string;
  rightKey: string;
  attemptId: string;
  providerMessageId: string;
  providerThreadId?: string | null;
}): Promise<{ finished: boolean }> {
  if (!contactReleaseCallerActive()) return { finished: false };
  const row = await callContactRelease("contact_release_reconcile_receipt", {
    payload: {
      actor_id: input.actorId,
      action: input.action,
      right_key: input.rightKey,
      attempt_id: input.attemptId,
      provider_message_id: input.providerMessageId,
      provider_thread_id: input.providerThreadId || "",
    },
  });
  return { finished: row?.ok === true && row.finished === true && row.state === "sent" };
}

export async function contactReleaseReadRequest(input: {
  actorId: string;
  recipient: string;
  sourceToken: string;
  sourceRecordId: string;
}): Promise<{ recorded: boolean }> {
  if (!contactReleaseCallerActive()) return { recorded: false };
  const row = await callContactRelease("contact_release_read_request", {
    payload: {
      actor_id: input.actorId,
      recipient: input.recipient,
      source_token: input.sourceToken,
      source_record_id: input.sourceRecordId,
    },
  });
  return { recorded: row?.recorded === true && row.reconciled === true };
}

export async function contactReleaseRecordRequest(input: {
  actorId: string;
  recipient: string;
  sourceToken: string;
  sourceRecordId: string;
  replyIntent: string;
  ownerKind: string;
}): Promise<{ recorded: boolean; reason: string }> {
  if (!contactReleaseCallerActive()) return { recorded: false, reason: "RESERVATION_UNAVAILABLE" };
  const row = await callContactRelease("contact_release_record_request", {
    payload: {
      actor_id: input.actorId,
      recipient: input.recipient,
      source_token: input.sourceToken,
      source_record_id: input.sourceRecordId,
      reply_intent: input.replyIntent,
      owner_kind: input.ownerKind,
    },
  });
  if (!row) return { recorded: false, reason: "RESERVATION_UNAVAILABLE" };
  return { recorded: row.recorded === true, reason: text(row.reason) };
}

export async function contactReleaseForgetRequest(input: {
  actorId: string;
  sourceRecordId: string;
}): Promise<void> {
  if (!contactReleaseCallerActive()) return;
  await callContactRelease("contact_release_forget_request", {
    payload: {
      actor_id: input.actorId,
      source_record_id: input.sourceRecordId,
    },
  });
}

export async function contactReleaseConfirmedRecipient(input: {
  actorId: string;
  sourceType: string;
  sourceRecordId: string;
}): Promise<string | null> {
  if (!contactReleaseCallerActive()) return null;
  const row = await callContactRelease("contact_release_confirmed_recipient", {
    payload: {
      actor_id: input.actorId,
      source_type: input.sourceType,
      source_record_id: input.sourceRecordId,
    },
  });
  if (!row || row.ok !== true) return null;
  return text(row.recipient) || null;
}

export async function contactReleaseRecordStop(input: {
  actorId: string;
  recipient: string;
  sourceType: string;
  sourceRecordId: string;
}): Promise<void> {
  if (!contactReleaseCallerActive()) return;
  await callContactRelease("contact_release_record_stop", {
    payload: {
      actor_id: input.actorId,
      recipient: input.recipient,
      source_type: input.sourceType,
      source_record_id: input.sourceRecordId,
    },
  });
}

export async function contactReleaseVerifiedCount(actorId: string): Promise<number | null> {
  if (!contactReleaseCallerActive()) return null;
  const row = await callContactRelease("contact_release_verified_count", {
    payload: { actor_id: actorId },
  });
  if (!row || row.ok !== true || !Number.isInteger(row.count) || Number(row.count) < 0) return null;
  return Number(row.count);
}

function closed(reason: string): ReleaseDecision {
  return {
    available: false,
    ok: false,
    suggest: false,
    send: false,
    claimed: false,
    reason,
    rule: null,
    action: null,
    rightKey: null,
  };
}

async function decide(subject: ReleaseSubject, persist: boolean): Promise<ReleaseDecision> {
  if (!contactReleaseCallerActive()) return closed("RESERVATION_UNAVAILABLE");
  const row = await callContactRelease("contact_release_decide", {
    payload: {
      actor_id: subject.actorId,
      channel: "email",
      action: subject.action,
      source_type: subject.sourceType,
      source_record_id: subject.sourceRecordId,
      recipient: subject.recipient,
    },
    persist,
  });
  if (!row) return closed("RESERVATION_UNAVAILABLE");
  return decisionFrom(row, persist);
}

function decisionFrom(row: Record<string, unknown>, persist: boolean): ReleaseDecision {
  const statedOk = row.ok === true;
  const claimed = row.claimed === true;
  const explicitSend = row.send !== false;
  const contradictory = persist && statedOk !== claimed;
  const ok = statedOk && explicitSend && !contradictory;
  return {
    available: true,
    ok,
    suggest: !persist && ok && row.suggest === true,
    send: ok && (!persist || claimed),
    claimed: ok && claimed,
    reason: text(row.reason) || (contradictory || !explicitSend ? "DELIVERY_UNRESOLVED" : ""),
    rule: text(row.rule) || null,
    action: text(row.action) || null,
    rightKey: text(row.right_key) || null,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
