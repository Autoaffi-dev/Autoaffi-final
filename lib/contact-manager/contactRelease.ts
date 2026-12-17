/**
 * Contact Manager release decisions.
 * lead_signals policy stays in lib/leads/externalCollectionPolicy.ts.
 * Do not call socialLeadMayBecomeContact with contact_manager_items rows.
 *
 * A contact_manager_items row is not proof of a reply right.
 * readStoredContactPurpose therefore stays null. The release database in
 * db/review/contact-release.sql is the proof, and only for rows the server
 * writes after this change. Old rows are not backfilled.
 */

export const VIEWABLE_CONTACT_SOURCES = ["qr-leads", "business-finder"] as const;

export type ViewableContactSource = (typeof VIEWABLE_CONTACT_SOURCES)[number];

export const PURPOSE_NOT_VERIFIED = "PURPOSE_NOT_VERIFIED";
export const PURPOSE_NOT_VERIFIED_MESSAGE =
  "A reply cannot be suggested or sent until the server has stored a verified purpose for this request.";
export const STOP_HAS_PRIORITY = "STOP_HAS_PRIORITY";
export const CONTACT_NOT_AVAILABLE = "CONTACT_NOT_AVAILABLE";
export const ONE_REPLY_ALREADY_USED = "ONE_REPLY_ALREADY_USED";
export const RECIPIENT_CHANGED = "RECIPIENT_CHANGED";
export const ONE_REPLY_INTENT = "one_reply_from_link_owner";
export const FIRST_OUTREACH_PERMISSION = "FIRST_OUTREACH_PERMISSION";
export const FIRST_OUTREACH_PERMISSION_MESSAGE =
  "A confirmed address does not grant a first email. The product has no server event that writes first_outreach separately from that address. contact_strategy, a scraped address, a chosen address, and a client flag are not that event.";

/**
 * Minimum server fields required before either flow can send again.
 * Nothing already stored counts as retroactive permission.
 */
export const STORED_PURPOSE_REQUIREMENTS = {
  "qr-leads": {
    table: "qr_leads",
    field: "request_purpose",
    value: "explicit_request_one_reply",
    writer: "app/api/etsy/qr/lead/route.ts",
  },
  "business-finder": {
    table: "business_pipeline",
    field: "permitted_action",
    value: "first_outreach",
    writer: "a future server writer that is not contact_strategy and not the client",
  },
  sendLedger: {
    table: "contact_manager_activity_log",
    field: "activity_type",
    value: "email_sent",
  },
} as const;

export type ServerContactPurpose =
  | {
      recordedBy: "server";
      source: "qr-leads";
      kind: "explicit_request_one_reply";
      ownerId: string;
      recipientId: string;
    }
  | {
      recordedBy: "server";
      source: "business-finder";
      kind: "first_outreach";
      ownerId: string;
      recipientId: string;
    };

export type ContactStopState = {
  do_not_contact?: boolean | null;
  status?: string | null;
  do_not_contact_reason?: string | null;
};

export type ContactActionDecision = {
  view: boolean;
  registerStop: boolean;
  suggest: boolean;
  send: boolean;
  reason: string;
  message: string;
};

export function trimmedReason(value: unknown): string {
  return String(value ?? "").trim();
}

export function contactSourceMayBeViewed(sourceType: unknown): sourceType is ViewableContactSource {
  return sourceType === "qr-leads" || sourceType === "business-finder";
}

export function contactStopIsActive(row: ContactStopState): boolean {
  if (row.do_not_contact === true) return true;
  if (String(row.status || "").trim().toLowerCase() === "stop_contact") return true;
  return trimmedReason(row.do_not_contact_reason).length > 0;
}

export function readStoredContactPurpose(_row: unknown): ServerContactPurpose | null {
  return null;
}

export function isServerContactPurpose(value: unknown): value is ServerContactPurpose {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (row.recordedBy !== "server") return false;
  if (typeof row.ownerId !== "string" || row.ownerId.trim().length === 0) return false;
  if (typeof row.recipientId !== "string" || row.recipientId.trim().length === 0) return false;
  if (row.source === "qr-leads" && row.kind === "explicit_request_one_reply") return true;
  if (row.source === "business-finder" && row.kind === "first_outreach") return true;
  return false;
}

export function evaluateContactAction(input: {
  sourceType: unknown;
  ownerId: string;
  actorId: string;
  stop: ContactStopState;
  purpose: unknown;
  priorServerSends: number;
  archived?: boolean;
}): ContactActionDecision {
  const owner = input.ownerId.trim();
  const actor = input.actorId.trim();
  const viewable = contactSourceMayBeViewed(input.sourceType);
  const owned = owner.length > 0 && owner === actor;
  const stop = contactStopIsActive(input.stop);
  const purpose = isServerContactPurpose(input.purpose) ? input.purpose : null;
  const purposeMatches =
    purpose !== null && purpose.ownerId === owner && purpose.source === input.sourceType;
  const sendsAreKnown = Number.isInteger(input.priorServerSends) && input.priorServerSends >= 0;
  const oneReplyLeft = sendsAreKnown && input.priorServerSends === 0;

  let reason = "ALLOWED";
  if (!owned) reason = "OWNER_MISMATCH";
  else if (!viewable) reason = CONTACT_NOT_AVAILABLE;
  else if (input.archived) reason = "CONTACT_ARCHIVED";
  else if (stop) reason = STOP_HAS_PRIORITY;
  else if (!purposeMatches) reason = PURPOSE_NOT_VERIFIED;
  else if (!sendsAreKnown) reason = "SEND_COUNT_UNCERTAIN";
  else if (!oneReplyLeft) reason = ONE_REPLY_ALREADY_USED;

  const contactAllowed = reason === "ALLOWED";
  return {
    view: owned && viewable,
    registerStop: owned,
    suggest: contactAllowed,
    send: contactAllowed,
    reason,
    message:
      reason === PURPOSE_NOT_VERIFIED
        ? PURPOSE_NOT_VERIFIED_MESSAGE
        : reason === STOP_HAS_PRIORITY
          ? "This contact is stopped. A sales status or a new import does not remove the stop."
          : reason === ONE_REPLY_ALREADY_USED
            ? "One server-verified reply has already been used for this request."
            : reason === CONTACT_NOT_AVAILABLE
              ? "This contact is not available."
              : reason,
  };
}

export function buildContactSuggestion(input: {
  sourceType: unknown;
  ownerId: string;
  actorId: string;
  stop: ContactStopState;
  purpose: unknown;
  priorServerSends: number;
  archived?: boolean;
}): { allowed: true; text: string } | { allowed: false; reason: string; message: string } {
  const decision = evaluateContactAction(input);
  if (!decision.suggest || !isServerContactPurpose(input.purpose)) {
    return { allowed: false, reason: decision.reason, message: decision.message };
  }
  if (input.purpose.kind === "explicit_request_one_reply") {
    return {
      allowed: true,
      text: "Send one reply to the request this person submitted. Do not add a later marketing follow-up.",
    };
  }
  return {
    allowed: true,
    text: "Send one first message that was separately permitted. Do not turn it into a follow-up.",
  };
}

export function administrativeContactFields(row: ContactStopState & { next_follow_up_at?: string | null }) {
  const stop = contactStopIsActive(row);
  return {
    next_step: null,
    suggested_opener: null,
    next_follow_up_at: stop ? null : row.next_follow_up_at || null,
    do_not_contact: stop,
    do_not_contact_reason: trimmedReason(row.do_not_contact_reason) || null,
  };
}

export function neutralDailyBrief(userId: string, briefDate: string) {
  return {
    userId,
    briefDate,
    title: "Today’s Contact Manager Plan",
    summary: "The verified contact count is unavailable.",
    priorityFocus: "Administrative contacts can be reviewed. No outreach is suggested.",
    manualLeadTask: "No manual prospecting is requested.",
    warning: "Suggestions and email stay off until the server stores a verified purpose.",
    successTask: "A sales status does not remove a contact stop.",
    hotLeadIds: [] as string[],
    warmLeadIds: [] as string[],
    followUpLeadIds: [] as string[],
    noAnswerLeadIds: [] as string[],
    successfulLeadIds: [] as string[],
    planItems: [
      {
        type: "no_contact_action",
        title: "No outreach is queued",
        description: "Stopped, social, unknown, and unverified contacts are not contact actions.",
        priority: "low" as const,
      },
    ],
    messageSuggestions: null,
    meta: {
      generatedBy: "contact_release",
      version: "1c",
      contactActions: "blocked",
      activeLeadCount: null as number | null,
      verifiedOpenReplies: null as number | null,
      basis: "missing" as "missing" | "verified",
    },
  };
}

export type ContactUpdateShape =
  | { action: "reject"; error: string; status: number }
  | { action: "write"; fields: Record<string, unknown>; hidden: boolean };

export function shapeContactManagerUpdate(input: {
  sourceType: unknown;
  existing: ContactStopState;
  requestedStatus?: string | null;
  requestedReason: unknown;
  requestedStop?: boolean;
  hasFollowUpFields: boolean;
  fields: Record<string, unknown>;
}): ContactUpdateShape {
  const requestedReason =
    input.requestedReason === undefined ? undefined : trimmedReason(input.requestedReason);
  const registering =
    input.requestedStatus === "stop_contact" ||
    input.requestedStop === true ||
    Boolean(requestedReason);
  const viewable = contactSourceMayBeViewed(input.sourceType);
  const alreadyStopped = contactStopIsActive(input.existing);

  if (!viewable && !registering) {
    return { action: "reject", error: CONTACT_NOT_AVAILABLE, status: 403 };
  }

  if (alreadyStopped && input.hasFollowUpFields && !registering) {
    return { action: "reject", error: STOP_HAS_PRIORITY, status: 409 };
  }

  const fields: Record<string, unknown> = { ...input.fields };
  delete fields.do_not_contact;
  if (fields.do_not_contact_reason == null) delete fields.do_not_contact_reason;

  const existingReason = trimmedReason(input.existing.do_not_contact_reason);

  if (registering || alreadyStopped) {
    fields.do_not_contact = true;
    fields.do_not_contact_reason =
      registering && requestedReason
        ? requestedReason
        : existingReason || (registering ? "Lead requested no further contact." : existingReason);
    if (registering) {
      fields.status = "stop_contact";
      fields.next_follow_up_at = null;
      fields.next_step = null;
      fields.suggested_opener = null;
    }
    if (!fields.do_not_contact_reason) delete fields.do_not_contact_reason;
    return { action: "write", fields, hidden: !viewable };
  }

  if (requestedReason) {
    fields.do_not_contact = true;
    fields.do_not_contact_reason = requestedReason;
  }

  return { action: "write", fields, hidden: false };
}

export function emailsMatch(left: unknown, right: unknown): boolean {
  return String(left ?? "").trim().toLowerCase() === String(right ?? "").trim().toLowerCase();
}

export async function runContactDelivery<T>(input: {
  decision: ContactActionDecision;
  deliver: () => Promise<T>;
}): Promise<{ delivered: false; reason: string; message: string } | { delivered: true; result: T }> {
  if (!input.decision.send) {
    return { delivered: false, reason: input.decision.reason, message: input.decision.message };
  }
  return { delivered: true, result: await input.deliver() };
}
