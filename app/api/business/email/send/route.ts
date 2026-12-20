import { Buffer } from "buffer";
import { pausedResponse, sendingPaused } from "@/lib/contact-manager/sendGate";
import { NextResponse } from "next/server";
import {
  encryptInboxToken,
  encryptInboxTokenNullable,
  revealStoredInboxTokens,
} from "@/lib/inboxTokenCrypto";
import {
  FIRST_OUTREACH_PERMISSION,
  FIRST_OUTREACH_PERMISSION_MESSAGE,
} from "@/lib/contact-manager/contactRelease";
import {
  contactReleaseClaimBatch,
  contactReleaseConfigured,
  contactReleaseFinish,
  contactReleaseHandoff,
  contactReleaseReconcileReceipt,
  contactReleasePreview,
} from "@/lib/contact-manager/contactReleaseGateway";
import { recordBusinessEvent } from "@/lib/business/services/eventsService";
import { getSupabaseAdmin, requireUserId } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SendBody = {
  to?: string | string[] | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  replyTo?: string | null;
  pipelineId?: string | null;
  pipelineIds?: string[] | null;
};

type InboxRow = {
  id: string;
  user_id: string;
  provider: string;
  email: string | null;
  display_name: string | null;
  status: string | null;
  is_active: boolean | null;
  send_enabled: boolean | null;
  connected_at: string | null;
};

type TokenRow = {
  id: string;
  inbox_id: string;
  user_id: string;
  provider: string;
  access_token: string;
  refresh_token: string | null;
  token_type: string | null;
  scope: string | null;
  expires_at: string | null;
  is_active: boolean | null;
  metadata: Record<string, any> | null;
};

type GoogleRefreshResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
};

type GmailSendResponse = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
};

function mustGetEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing env: ${name}`);
  }
  return value;
}

function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function rememberAcceptedReceipt(input: {
  userId: string;
  pipelineId: string;
  recipient: string;
  inboxId: string;
  inboxEmail: string | null;
  attemptId: string | null;
  providerMessageId: string;
  providerThreadId: string | null;
}): Promise<boolean> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("business_pipeline")
      .select("target_id")
      .eq("id", input.pipelineId)
      .eq("user_id", input.userId)
      .maybeSingle();
    const targetId = !error && data && typeof (data as { target_id?: unknown }).target_id === "string"
      ? (data as { target_id: string }).target_id
      : "";
    if (!targetId) return false;
    const meta = {
      providerMessageId: input.providerMessageId,
      providerThreadId: input.providerThreadId,
      attemptId: input.attemptId,
      pipelineId: input.pipelineId,
      recipient: input.recipient,
      inboxId: input.inboxId,
      inboxEmail: input.inboxEmail,
      source: "business_finder",
    };
    const writeReceipt = () => recordBusinessEvent({
      userId: input.userId,
      targetId,
      eventType: "sent",
      channel: "email",
      meta,
    });
    try {
      const first = await writeReceipt();
      if (first.saved) return true;
    } catch {
      // The message was already accepted. Only the history write may be repeated.
    }
    try {
      const second = await writeReceipt();
      return second.saved;
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

function groupOutcome(deliveries: Array<{ state: string }>): string {
  const blocked = deliveries.find((item) => item.state !== "sent");
  if (!blocked || blocked.state === "sent") return "DELIVERY_UNRESOLVED";
  if (blocked.state === "unclear") return "DELIVERY_UNCLEAR";
  return blocked.state;
}

function pipelineIdsForRecipients(body: SendBody, count: number): string[] | null {
  const listed = Array.isArray(body.pipelineIds) ? body.pipelineIds.map((item) => String(item || "").trim()) : [];
  if (listed.length > 0) {
    if (listed.length !== count || listed.some((item) => item.length === 0)) return null;
    return listed;
  }
  const single = String(body.pipelineId || "").trim();
  if (count === 1 && single) return [single];
  return null;
}

function originalRecipientEntries(input: unknown): string[] {
  if (Array.isArray(input)) return input.map((item) => String(item ?? ""));
  if (typeof input === "string") return input.split(",");
  return [];
}

function recipientsAreComplete(entries: string[]): string[] | null {
  if (entries.length === 0) return null;
  const normalized = entries.map((item) => normalizeEmail(item));
  if (normalized.some((item) => !isValidEmail(item))) return null;
  return normalized;
}

function encodeHeader(value: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  return `=?UTF-8?B?${Buffer.from(trimmed, "utf8").toString("base64")}?=`;
}

function toBase64Url(value: string) {
  return Buffer.from(value, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function buildRawMime(input: {
  fromEmail: string;
  fromName?: string | null;
  to: string[];
  subject: string;
  text?: string | null;
  html?: string | null;
  replyTo?: string | null;
}) {
  const lines: string[] = [];
  const encodedSubject = encodeHeader(input.subject);
  const fromName = String(input.fromName ?? "").trim();
  const fromHeader = fromName
    ? `${encodeHeader(fromName)} <${input.fromEmail}>`
    : input.fromEmail;

  lines.push(`From: ${fromHeader}`);
  lines.push(`To: ${input.to.join(", ")}`);
  lines.push(`Subject: ${encodedSubject}`);
  lines.push(`MIME-Version: 1.0`);

  if (input.replyTo?.trim()) {
    lines.push(`Reply-To: ${input.replyTo.trim()}`);
  }

  const text = String(input.text ?? "").replace(/\r\n/g, "\n");
  const html = String(input.html ?? "").trim();

  if (html) {
    const boundary = `autoaffi_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    lines.push("");
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: text/plain; charset="UTF-8"`);
    lines.push(`Content-Transfer-Encoding: 8bit`);
    lines.push("");
    lines.push(text || " ");
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: text/html; charset="UTF-8"`);
    lines.push(`Content-Transfer-Encoding: 8bit`);
    lines.push("");
    lines.push(html);
    lines.push(`--${boundary}--`);
  } else {
    lines.push(`Content-Type: text/plain; charset="UTF-8"`);
    lines.push(`Content-Transfer-Encoding: 8bit`);
    lines.push("");
    lines.push(text || " ");
  }

  return lines.join("\r\n");
}

function isExpired(expiresAt: string | null | undefined) {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt).getTime();
  if (!Number.isFinite(ts)) return false;

  // refresh a bit early
  return ts <= Date.now() + 60_000;
}

async function getActiveInboxForUser(userId: string): Promise<InboxRow> {
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("user_connected_inboxes")
    .select(
      "id,user_id,provider,email,display_name,status,is_active,send_enabled,connected_at"
    )
    .eq("user_id", userId)
    .eq("is_active", true)
    .eq("status", "connected")
    .eq("send_enabled", true)
    .order("connected_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`INBOX_LOOKUP_FAILED: ${error.message}`);
  }

  if (!data?.id) {
    throw new Error("NO_ACTIVE_CONNECTED_INBOX");
  }

  return data as InboxRow;
}

async function getActiveTokenForInbox(inboxId: string, userId: string): Promise<TokenRow> {
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("user_connected_inbox_tokens")
    .select(
      "id,inbox_id,user_id,provider,access_token,refresh_token,token_type,scope,expires_at,is_active,metadata"
    )
    .eq("inbox_id", inboxId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`TOKEN_LOOKUP_FAILED: ${error.message}`);
  }

  if (!data?.id || !data.access_token) {
    throw new Error("NO_ACTIVE_PROVIDER_TOKEN");
  }

  return revealStoredInboxTokens(data as TokenRow);
}

async function refreshGoogleAccessToken(tokenRow: TokenRow): Promise<{
  accessToken: string;
  expiresAt: string | null;
  scope: string | null;
  tokenType: string;
}> {
  if (!tokenRow.refresh_token) {
    throw new Error("MISSING_REFRESH_TOKEN");
  }

  const clientId = mustGetEnv("GOOGLE_CLIENT_ID");
  const clientSecret = mustGetEnv("GOOGLE_CLIENT_SECRET");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokenRow.refresh_token,
      grant_type: "refresh_token",
    }).toString(),
  });

  const json = (await res.json()) as GoogleRefreshResponse;

  if (!res.ok || !json.access_token) {
    throw new Error(
      `TOKEN_REFRESH_FAILED: ${json.error_description || json.error || `HTTP_${res.status}`}`
    );
  }

  const expiresAt =
    typeof json.expires_in === "number" && Number.isFinite(json.expires_in)
      ? new Date(Date.now() + json.expires_in * 1000).toISOString()
      : null;

  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  const { error } = await supabase
    .from("user_connected_inbox_tokens")
    .update({
      access_token: encryptInboxToken(json.access_token),
      ...(json.refresh_token
        ? { refresh_token: encryptInboxTokenNullable(json.refresh_token) }
        : {}),
      token_type: json.token_type ?? "Bearer",
      scope: json.scope ?? tokenRow.scope ?? null,
      expires_at: expiresAt,
      last_refreshed_at: nowIso,
      last_error: null,
    })
    .eq("id", tokenRow.id);

  if (error) {
    throw new Error(`TOKEN_REFRESH_SAVE_FAILED: ${error.message}`);
  }

  return {
    accessToken: json.access_token,
    expiresAt,
    scope: json.scope ?? tokenRow.scope ?? null,
    tokenType: json.token_type ?? "Bearer",
  };
}

async function sendViaGmail(input: {
  accessToken: string;
  rawMime: string;
}): Promise<GmailSendResponse> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      raw: toBase64Url(input.rawMime),
    }),
  });

  const json = (await res.json().catch(() => null)) as GmailSendResponse | null;

  if (!res.ok) {
    const details =
      typeof json === "object" && json !== null ? JSON.stringify(json) : `HTTP_${res.status}`;
    throw new Error(`GMAIL_SEND_FAILED: ${details}`);
  }

  if (!json || typeof json.id !== "string" || json.id.trim().length === 0) {
    throw new Error("GMAIL_RECEIPT_UNREADABLE");
  }

  return json;
}

export async function POST(req: Request) {
  try {
    const userId = await requireUserId(req);
    if (await sendingPaused()) return pausedResponse();
    const body = (await req.json().catch(() => ({}))) as SendBody;

    const originalRecipients = originalRecipientEntries(body?.to);
    const to = recipientsAreComplete(originalRecipients);
    const subject = String(body?.subject ?? "").trim();
    const text = String(body?.text ?? "").trim();
    const html = String(body?.html ?? "").trim();
    const replyTo = String(body?.replyTo ?? "").trim();

    if (!to) {
      return NextResponse.json(
        {
          ok: false,
          error: "ADDRESS_NOT_CONFIRMED",
          message: "Every address in the original list has to be valid before any recipient is reserved.",
        },
        { status: 403 }
      );
    }

    if (!subject) {
      return NextResponse.json(
        {
          ok: false,
          error: "SUBJECT_REQUIRED",
        },
        { status: 400 }
      );
    }

    if (!text && !html) {
      return NextResponse.json(
        {
          ok: false,
          error: "BODY_REQUIRED",
        },
        { status: 400 }
      );
    }

    if (replyTo && !isValidEmail(replyTo)) {
      return NextResponse.json(
        {
          ok: false,
          error: "INVALID_REPLY_TO",
        },
        { status: 400 }
      );
    }

    if (!contactReleaseConfigured()) {
      return NextResponse.json(
        {
          ok: false,
          error: "RESERVATION_UNAVAILABLE",
          message: "A first email cannot be sent until the contact release database is present.",
        },
        { status: 403 }
      );
    }

    const pipelineIds = pipelineIdsForRecipients(body, to.length);
    if (!pipelineIds) {
      return NextResponse.json(
        {
          ok: false,
          error: "ADDRESS_NOT_CONFIRMED",
          message: "Each recipient needs its own pipeline id. A target id is not a pipeline id.",
        },
        { status: 403 }
      );
    }
    const recipients = to.map((recipient, index) => ({
      recipient,
      sourceRecordId: pipelineIds[index],
    }));
    if (recipients.some((item) => !item.sourceRecordId)) {
      return NextResponse.json(
        {
          ok: false,
          error: "ADDRESS_NOT_CONFIRMED",
          message: "Each recipient needs a server-confirmed address for one pipeline.",
        },
        { status: 403 }
      );
    }

    for (const item of recipients) {
      const preview = await contactReleasePreview({
        actorId: userId,
        action: "first_outreach",
        sourceType: "business-finder",
        sourceRecordId: item.sourceRecordId,
        recipient: item.recipient,
      });
      if (!preview.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: preview.reason || "PURPOSE_NOT_VERIFIED",
            rule: preview.rule,
            message:
              preview.rule === FIRST_OUTREACH_PERMISSION
                ? FIRST_OUTREACH_PERMISSION_MESSAGE
                : preview.reason,
          },
          { status: 403 }
        );
      }
    }

    const inbox = await getActiveInboxForUser(userId);

    if (inbox.provider !== "gmail") {
      return NextResponse.json(
        {
          ok: false,
          error: "PROVIDER_NOT_SUPPORTED_YET",
          details: "Only Gmail sending is active right now.",
        },
        { status: 400 }
      );
    }

    if (!inbox.email || !isValidEmail(inbox.email)) {
      return NextResponse.json(
        {
          ok: false,
          error: "CONNECTED_INBOX_EMAIL_INVALID",
        },
        { status: 400 }
      );
    }

    const tokenRow = await getActiveTokenForInbox(inbox.id, userId);

    let accessToken = tokenRow.access_token;

    if (isExpired(tokenRow.expires_at)) {
      const refreshed = await refreshGoogleAccessToken(tokenRow);
      accessToken = refreshed.accessToken;
    }

    if (await sendingPaused()) return pausedResponse();
    const claim = await contactReleaseClaimBatch({ actorId: userId, recipients });
    if (!claim.available) {
      return NextResponse.json(
        {
          ok: false,
          error: "RESERVATION_UNAVAILABLE",
          message: "A first email cannot be sent until the contact release database is present.",
        },
        { status: 403 }
      );
    }
    if (!claim.claimed) {
      return NextResponse.json(
        {
          ok: false,
          error: claim.reason || "DELIVERY_UNRESOLVED",
          rule: claim.rule,
          message:
            claim.rule === FIRST_OUTREACH_PERMISSION
              ? FIRST_OUTREACH_PERMISSION_MESSAGE
              : claim.reason,
        },
        { status: 403 }
      );
    }

    const deliveries: Array<{ to: string; state: string; finishSaved: boolean; historySaved: boolean; providerMessageId: string | null; providerThreadId: string | null }> = [];
    let paused = false;
    for (const item of recipients) {
      // Preserve any earlier recipients' receipts when a batch is interrupted.
      if (paused || await sendingPaused()) {
        paused = true;
        deliveries.push({ to: item.recipient, state: "SENDING_PAUSED", finishSaved: false, historySaved: false, providerMessageId: null, providerThreadId: null });
        continue;
      }
      const handoff = await contactReleaseHandoff({
        actorId: userId,
        action: "first_outreach",
        rightKey: item.recipient,
        sourceRecordId: item.sourceRecordId,
        recipient: item.recipient,
        inboxId: inbox.id,
      });
      if (!handoff.proceed) {
        deliveries.push({ to: item.recipient, state: handoff.reason || "blocked", finishSaved: false, historySaved: false, providerMessageId: null, providerThreadId: null });
        continue;
      }
      const rawMime = buildRawMime({
        fromEmail: inbox.email,
        fromName: inbox.display_name,
        to: [item.recipient],
        subject,
        text,
        html,
        replyTo: replyTo || undefined,
      });
      if (await sendingPaused()) {
        // Leave the known attempt closed. Never retry a handoff during the switch.
        paused = true;
        deliveries.push({ to: item.recipient, state: "SENDING_PAUSED", finishSaved: false, historySaved: false, providerMessageId: null, providerThreadId: null });
        continue;
      }
      let receipt: GmailSendResponse | null = null;
      try {
        receipt = await sendViaGmail({ accessToken, rawMime });
      } catch {
        receipt = null;
      }
      let finished = { finished: false };
      if (handoff.attemptId) {
        finished = await contactReleaseFinish({
          actorId: userId,
          action: "first_outreach",
          rightKey: item.recipient,
          state: receipt?.id ? "sent" : "unclear",
          attemptId: handoff.attemptId,
          providerMessageId: receipt?.id ?? null,
          providerThreadId: receipt?.threadId ?? null,
        });
        if (receipt?.id && !finished.finished) {
          finished = await contactReleaseReconcileReceipt({
            actorId: userId,
            action: "first_outreach",
            rightKey: item.recipient,
            attemptId: handoff.attemptId,
            providerMessageId: receipt.id,
            providerThreadId: receipt.threadId ?? null,
          });
        }
      }
      const historySaved = receipt?.id
        ? await rememberAcceptedReceipt({
            userId,
            pipelineId: item.sourceRecordId,
            recipient: item.recipient,
            inboxId: inbox.id,
            inboxEmail: inbox.email,
            attemptId: handoff.attemptId,
            providerMessageId: receipt.id,
            providerThreadId: receipt.threadId ?? null,
          })
        : false;
      deliveries.push({
        to: item.recipient,
        state: receipt?.id ? "sent" : "unclear",
        finishSaved: Boolean(receipt?.id && finished.finished),
        historySaved,
        providerMessageId: receipt?.id ?? null,
        providerThreadId: receipt?.threadId ?? null,
      });
    }

    const sentDeliveries = deliveries.filter((item) => item.state === "sent");
    const nowIso = new Date().toISOString();
    if (sentDeliveries.length > 0) {
      try {
        const supabase = getSupabaseAdmin();
        await supabase
          .from("user_connected_inboxes")
          .update({ last_send_at: nowIso, last_error: null })
          .eq("id", inbox.id);
        await supabase
          .from("user_connected_inbox_tokens")
          .update({ last_used_at: nowIso, last_error: null })
          .eq("id", tokenRow.id);
      } catch {
        // A known Gmail receipt stays in the response when a later inbox stamp fails.
      }
    }

    const allSent = sentDeliveries.length === recipients.length && deliveries.every((item) => item.finishSaved);
    const acceptedButUnsaved = deliveries.some((item) => item.providerMessageId && !item.finishSaved);
    const historyMissing = sentDeliveries.some((item) => !item.historySaved);
    return NextResponse.json(
      {
        ok: allSent,
        finishSaved: deliveries.every((item) => item.finishSaved),
        historySaved: sentDeliveries.length > 0 && !historyMissing,
        error: allSent ? undefined : groupOutcome(deliveries),
        mode: "live",
        provider: "gmail",
        inbox: {
          id: inbox.id,
          email: inbox.email,
        },
        deliveries,
        sent: sentDeliveries[0]
          ? {
              to: sentDeliveries[0].to,
              subject,
              providerMessageId: sentDeliveries[0].providerMessageId,
              providerThreadId: sentDeliveries[0].providerThreadId,
              at: nowIso,
            }
          : null,
        message: paused
          ? "Email sending is paused. Check individual results and do not send again."
          : allSent
          ? historyMissing
            ? "Gmail accepted the message. The history was not saved."
            : "Each accepted recipient was sent separately."
          : acceptedButUnsaved
            ? "Gmail accepted the message. The status needs to be checked."
            : deliveries.some((item) => item.state === "unclear")
              ? "The outcome is unknown. Do not send again."
              : "Some recipients stayed blocked. Do not send the group again.",
      },
      { status: paused ? 503 : allSent || acceptedButUnsaved ? 200 : 403 }
    );
  } catch (err: any) {
    const msg = err?.message ?? "Unknown error";
    const status =
      msg === "UNAUTHORIZED"
        ? 401
        : msg.includes("NO_ACTIVE_CONNECTED_INBOX") ||
          msg.includes("NO_ACTIVE_PROVIDER_TOKEN")
        ? 400
        : 500;

    return NextResponse.json(
      {
        ok: false,
        error: msg,
      },
      { status }
    );
  }
}