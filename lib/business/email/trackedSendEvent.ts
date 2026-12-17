export function trackedSendEvent(input: {
  targetId: string;
  companyName?: string | null;
  recipient: string;
  subject: string;
  text: string;
  templateMode: string;
  senderName?: string | null;
  senderRole?: string | null;
  senderInstagram?: string | null;
  senderTikTok?: string | null;
  senderYouTube?: string | null;
  senderFacebook?: string | null;
  send: {
    ok?: boolean;
    error?: string | null;
    provider?: string | null;
    inbox?: { email?: string | null } | null;
    sent?: {
      to?: string | null;
      providerMessageId?: string | null;
      providerThreadId?: string | null;
      at?: string | null;
    } | null;
  } | null;
}): Record<string, unknown> | null {
  const send = input.send;
  const accepted = Array.isArray((send as { deliveries?: unknown[] } | null)?.deliveries)
    ? ((send as { deliveries: Array<{ state?: string; providerMessageId?: string | null; providerThreadId?: string | null; to?: string | null }> }).deliveries)
    : null;
  if (accepted) {
    const sent = accepted.filter((item) => item.state === "sent" && item.providerMessageId);
    if (sent.length !== 1 || send?.error === "sent") return null;
    return receiptEvent(input, {
      to: sent[0].to || input.recipient,
      providerMessageId: String(sent[0].providerMessageId),
      providerThreadId: sent[0].providerThreadId ?? null,
    });
  }
  if (!send?.ok || send.error === "sent" || !send.sent?.providerMessageId) return null;
  return receiptEvent(input, {
    to: send.sent.to || input.recipient,
    providerMessageId: send.sent.providerMessageId,
    providerThreadId: send.sent.providerThreadId ?? null,
    sentAt: send.sent.at ?? null,
  });
}

function receiptEvent(input: {
  targetId: string;
  companyName?: string | null;
  recipient: string;
  subject: string;
  text: string;
  templateMode: string;
  senderName?: string | null;
  senderRole?: string | null;
  senderInstagram?: string | null;
  senderTikTok?: string | null;
  senderYouTube?: string | null;
  senderFacebook?: string | null;
  send: { provider?: string | null; inbox?: { email?: string | null } | null } | null;
}, sent: { to: string; providerMessageId: string; providerThreadId: string | null; sentAt?: string | null }): Record<string, unknown> {
  return {
    targetId: input.targetId,
    eventType: "sent",
    channel: "email",
    meta: {
      to: sent.to,
      subject: input.subject,
      body: input.text,
      companyName: input.companyName || null,
      source: "business_finder",
      templateMode: input.templateMode,
      senderName: input.senderName || null,
      senderRole: input.senderRole || null,
      senderInstagram: input.senderInstagram || null,
      senderTikTok: input.senderTikTok || null,
      senderYouTube: input.senderYouTube || null,
      senderFacebook: input.senderFacebook || null,
      provider: input.send?.provider ?? "gmail",
      connectedInboxEmail: input.send?.inbox?.email ?? null,
      providerMessageId: sent.providerMessageId,
      providerThreadId: sent.providerThreadId,
      sentAt: sent.sentAt ?? null,
    },
  };
}
