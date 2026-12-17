/**
 * What the customer may see. The server decision is separate from the
 * message the recipient would receive. Missing rights stay closed.
 */

export type CustomerContactDecision = {
  view: boolean;
  suggest: boolean;
  send: boolean;
  guidance: string | null;
  question: string | null;
};

export function readCustomerDecision(item: {
  contact_view?: unknown;
  contact_suggest?: unknown;
  contact_send?: unknown;
  guidance?: unknown;
  server_suggestion?: unknown;
  question?: unknown;
  source_type?: unknown;
  meta?: unknown;
  notes?: unknown;
  description?: unknown;
  do_not_contact?: unknown;
  status?: unknown;
  do_not_contact_reason?: unknown;
  is_archived?: unknown;
}): CustomerContactDecision {
  const stopped =
    item.do_not_contact === true ||
    String(item.status || "").trim().toLowerCase() === "stop_contact" ||
    String(item.do_not_contact_reason || "").trim().length > 0 ||
    item.is_archived === true;
  const suggest = item.contact_suggest === true && !stopped;
  const send = item.contact_send === true && !stopped;
  const guidance =
    typeof item.guidance === "string" && item.guidance.trim()
      ? item.guidance.trim()
      : typeof item.server_suggestion === "string" && item.server_suggestion.trim()
        ? item.server_suggestion.trim()
        : null;
  return {
    view: item.contact_view === true,
    suggest,
    send,
    guidance: suggest ? guidance : null,
    question: verifiedQuestionOnly(item.question),
  };
}

export function recipientDraft(item: {
  contact_suggest?: unknown;
  contact_send?: unknown;
  source_type?: unknown;
  name?: unknown;
  question?: unknown;
  meta?: unknown;
  notes?: unknown;
  description?: unknown;
  do_not_contact?: unknown;
  status?: unknown;
  do_not_contact_reason?: unknown;
  is_archived?: unknown;
}): string {
  return "";
}

export function nextStepForDecision(item: {
  contact_send?: unknown;
  source_type?: unknown;
  do_not_contact?: unknown;
  status?: unknown;
  do_not_contact_reason?: unknown;
  is_archived?: unknown;
}): string {
  const decision = readCustomerDecision(item);
  if (!decision.send) return "Review the saved contact. No message is suggested.";
  if (item.source_type === "qr-leads") return "Answer the question in one reply.";
  if (item.source_type === "business-finder") return "Review one first message before sending.";
  return "Review the saved contact. No message is suggested.";
}

export function overlayContact<T extends Record<string, unknown>>(previous: T, returned: object | null): T {
  const incoming = returned ? (returned as Record<string, unknown>) : null;
  const next: Record<string, unknown> = { ...previous };
  if (!incoming) {
    next.contact_suggest = false;
    next.contact_send = false;
    next.guidance = null;
    next.server_suggestion = null;
    return next as T;
  }
  for (const [key, value] of Object.entries(incoming)) {
    if (value !== undefined && key !== "activities") next[key] = value;
  }
  if (incoming.contact_send !== true) next.contact_send = false;
  if (incoming.contact_suggest !== true) next.contact_suggest = false;
  for (const key of ["name", "email", "notes", "source_type", "source_record_id", "title"] as const) {
    if (next[key] == null && previous[key] != null) next[key] = previous[key];
  }
  return next as T;
}

function verifiedQuestionOnly(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text || null;
}

export function questionFromVerifiedLead(
  contact: { user_id?: unknown; source_type?: unknown; source_record_id?: unknown; email?: unknown },
  lead: { id?: unknown; user_id?: unknown; email?: unknown; message?: unknown } | null
): string | null {
  if (contact.source_type !== "qr-leads" || !lead) return null;
  if (String(lead.user_id || "") !== String(contact.user_id || "")) return null;
  if (String(lead.id || "") !== String(contact.source_record_id || "")) return null;
  const leadEmail = String(lead.email || "").trim().toLowerCase();
  const contactEmail = String(contact.email || "").trim().toLowerCase();
  if (!leadEmail || leadEmail !== contactEmail) return null;
  return verifiedQuestionOnly(lead.message);
}

export function defaultQuotedGreeting(name: unknown, question: unknown): string {
  const who = String(name || "").trim() || "there";
  const asked = verifiedQuestionOnly(question);
  if (!asked) return `Hi ${who},\n\n`;
  return `Hi ${who},\n\nYou asked: ${asked}\n\n`;
}

export function replyMayBeSent(message: unknown, context: { name?: unknown; question?: unknown }): boolean {
  const text = String(message || "").trim();
  if (!text) return false;
  return text !== defaultQuotedGreeting(context.name, context.question).trim();
}

export function textPreparedToCopy(
  message: unknown,
  notes: unknown,
  question: unknown,
  name: unknown
): string {
  const text = String(message || "");
  if (!replyMayBeSent(text, { name, question })) return "";
  if (String(notes || "").trim() && text.trim() === String(notes).trim()) return "";
  return text;
}

export function interpretContactSend(input: {
  ok?: boolean;
  delivery?: string | null;
  providerMessageId?: string | null;
  recordSaved?: boolean;
  historySaved?: boolean;
  finishSaved?: boolean;
  error?: string | null;
}) {
  const error = String(input.error || "");
  const closed = { closeSend: true, clearDraft: true, showContacted: false, complete: false };
  const editable = { closeSend: false, clearDraft: false, showContacted: false, complete: false };
  const unknown = { ...closed, message: "The outcome is unknown. Do not send again." };
  const receipt = typeof input.providerMessageId === "string" && input.providerMessageId.trim().length > 0;

  if (input.delivery === "sent" && input.ok === true && !error && receipt) {
    const accepted = { ...closed, showContacted: input.recordSaved === true && input.finishSaved !== false };
    if (input.finishSaved === false) {
      return { ...closed, message: "Gmail accepted the message. The status needs to be checked." };
    }
    if (input.recordSaved === false) {
      return { ...closed, message: "Gmail accepted the message. The contact record was not updated." };
    }
    if (input.historySaved === false) {
      return { ...accepted, message: "Gmail accepted the message. The history was not saved." };
    }
    if (input.recordSaved !== true || input.historySaved !== true || input.finishSaved !== true) {
      return { ...closed, message: "Gmail accepted the message. The status needs to be checked." };
    }
    return { ...accepted, complete: true, message: "Gmail accepted the message." };
  }
  if (error === "BUSINESS_SUPPRESSED") {
    return { ...closed, message: "Outreach to this company is blocked. Nothing was sent." };
  }
  if (error === "STOP_HAS_PRIORITY" || error === "ONE_REPLY_ALREADY_USED") {
    return { ...closed, message: "Sending and contact prompts are off." };
  }
  if (error === "MESSAGE_REQUIRED") {
    return { ...editable, message: "Write the reply before sending. Nothing was sent." };
  }
  if (error === "MESSAGE_NOT_A_REPLY") {
    return { ...editable, message: "Write the reply before sending. Nothing was sent. The saved question and private notes were not sent." };
  }
  if (receipt || input.delivery || input.ok === true) return unknown;
  return unknown;
}

export function applySendResult(input: {
  sentId: string;
  selectedId: string | null;
  outcome: { closeSend: boolean; showContacted?: boolean; message: string };
}): {
  updateSelection: boolean;
  activeTab: "contacted" | null;
  statusText: string | null;
  clearUpdating: boolean;
} {
  const stillSelected = input.selectedId === input.sentId;
  return {
    updateSelection: stillSelected,
    activeTab: stillSelected && input.outcome.showContacted === true ? "contacted" : null,
    statusText: stillSelected ? input.outcome.message : null,
    clearUpdating: stillSelected,
  };
}

export function applySendSelection(input: {
  sentId: string;
  selectedId: string | null;
  sentNotes: string | null;
  selectedNotes: string | null;
}): { replaceEditor: boolean; editorNotes: string | null; sentNotes: string | null; closeSentContact: boolean } {
  const same = input.selectedId === input.sentId;
  return {
    replaceEditor: same,
    editorNotes: same ? input.sentNotes : input.selectedNotes,
    sentNotes: input.sentNotes,
    closeSentContact: true,
  };
}
