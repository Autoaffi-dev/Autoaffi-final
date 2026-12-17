import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildContactSuggestion, evaluateContactAction, readStoredContactPurpose } from "./contactRelease";
import {
  CONTACT_SEND_RESERVATION_SCHEMA,
  MemoryContactSendLedger,
  deliverOneReservedReply,
  durableContactSendLedger,
} from "./contactSendReservation";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function qrPurpose(recipientId = "qr-1", ownerId = OWNER) {
  return {
    recordedBy: "server" as const,
    source: "qr-leads" as const,
    kind: "explicit_request_one_reply" as const,
    ownerId,
    recipientId,
  };
}

function businessPurpose(recipientId = "biz-1", ownerId = OWNER) {
  return {
    recordedBy: "server" as const,
    source: "business-finder" as const,
    kind: "first_outreach" as const,
    ownerId,
    recipientId,
  };
}

function decisionFor(purpose: ReturnType<typeof qrPurpose> | ReturnType<typeof businessPurpose>, priorServerSends = 0) {
  return evaluateContactAction({
    sourceType: purpose.source,
    ownerId: purpose.ownerId,
    actorId: purpose.ownerId,
    stop: {},
    purpose,
    priorServerSends,
  });
}

describe("reserved one-reply delivery", () => {
  it("gives one suggestion and one Gmail double for a proven request and recipient", async () => {
    assert.equal(readStoredContactPurpose({ source_type: "qr-leads" }), null);
    assert.match(CONTACT_SEND_RESERVATION_SCHEMA, /primary key \(user_id, channel, action, right_key\)/);
    assert.equal(CONTACT_SEND_RESERVATION_SCHEMA.includes("source_record_id, purpose_kind"), false);
    assert.equal(durableContactSendLedger(), null);

    for (const purpose of [qrPurpose(), businessPurpose()]) {
      const suggestion = buildContactSuggestion({
        sourceType: purpose.source,
        ownerId: OWNER,
        actorId: OWNER,
        stop: {},
        purpose,
        priorServerSends: 0,
      });
      assert.equal(suggestion.allowed, true);
      if (suggestion.allowed) assert.match(suggestion.text, /one/i);

      let calls = 0;
      const sent = await deliverOneReservedReply({
        ledger: new MemoryContactSendLedger(),
        decision: decisionFor(purpose),
        purpose,
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
        recipientEmail: "Ada@Example.com",
        reread: async () => ({
          email: "ada@example.com",
          stop: {},
          ownerId: OWNER,
          sourceType: purpose.source,
          sourceRecordId: purpose.recipientId,
        }),
        deliver: async () => {
          calls += 1;
          return { id: "gmail-double" };
        },
      });
      assert.equal(sent.delivered, true);
      assert.equal(calls, 1);
    }
  });

  it("lets exactly one of two concurrent calls reach the Gmail double", async () => {
    const ledger = new MemoryContactSendLedger();
    const purpose = qrPurpose();
    let calls = 0;
    const send = () =>
      deliverOneReservedReply({
        ledger,
        decision: decisionFor(purpose),
        purpose,
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
        recipientEmail: "ada@example.com",
        reread: async () => ({
          email: "ada@example.com",
          stop: {},
          ownerId: OWNER,
          sourceType: purpose.source,
          sourceRecordId: purpose.recipientId,
        }),
        deliver: async () => {
          calls += 1;
          await new Promise((resolve) => setTimeout(resolve, 15));
          return { id: "gmail-double" };
        },
      });

    const [first, second] = await Promise.all([send(), send()]);
    const delivered = [first, second].filter((result) => result.delivered);
    assert.equal(calls, 1);
    assert.equal(delivered.length, 1);
    assert.equal([first, second].some((result) => !result.delivered), true);
  });

  it("does not deliver again after a send, a changed address, or a new stop", async () => {
    const ledger = new MemoryContactSendLedger();
    const purpose = businessPurpose();
    let calls = 0;
    const base = {
      ledger,
      decision: decisionFor(purpose),
      purpose,
      ownerId: OWNER,
      sourceType: purpose.source,
      sourceRecordId: purpose.recipientId,
      recipientEmail: "shop@example.com",
    };
    const sent = await deliverOneReservedReply({
      ...base,
      reread: async () => ({
        email: "shop@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        return { id: "gmail-double" };
      },
    });
    assert.equal(sent.delivered, true);

    const again = await deliverOneReservedReply({
      ...base,
      reread: async () => ({
        email: "shop@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(again.delivered, false);
    if (!again.delivered) assert.equal(again.reason, "ONE_REPLY_ALREADY_USED");

    const changedLedger = new MemoryContactSendLedger();
    const changed = await deliverOneReservedReply({
      ...base,
      ledger: changedLedger,
      reread: async () => ({
        email: "other@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(changed.delivered, false);
    if (!changed.delivered) assert.equal(changed.reason, "RECIPIENT_CHANGED");
    const changedRetry = await deliverOneReservedReply({
      ...base,
      ledger: changedLedger,
      recipientEmail: "shop@example.com",
      reread: async () => ({
        email: "shop@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(changedRetry.delivered, false);
    if (!changedRetry.delivered) assert.equal(changedRetry.reason, "DELIVERY_UNRESOLVED");

    const stopped = await deliverOneReservedReply({
      ...base,
      ledger: new MemoryContactSendLedger(),
      reread: async () => ({
        email: "shop@example.com",
        stop: { do_not_contact: true, do_not_contact_reason: "Stop" },
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(stopped.delivered, false);
    if (!stopped.delivered) assert.equal(stopped.reason, "STOP_HAS_PRIORITY");
    assert.equal(calls, 1);
  });

  it("does not resend or share data after an unclear delivery, another owner, a new id, or a hidden source", async () => {
    const purpose = qrPurpose();
    const ledger = new MemoryContactSendLedger();
    let calls = 0;
    const unclear = await deliverOneReservedReply({
      ledger,
      decision: decisionFor(purpose),
      purpose,
      ownerId: OWNER,
      sourceType: purpose.source,
      sourceRecordId: purpose.recipientId,
      recipientEmail: "ada@example.com",
      reread: async () => ({
        email: "ada@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        throw new Error("timeout talking to mailbox ada@example.com");
      },
    });
    assert.equal(unclear.delivered, false);
    if (!unclear.delivered) {
      assert.equal(unclear.reason, "DELIVERY_UNCLEAR");
      assert.equal(unclear.message.includes("ada@example.com"), false);
    }
    const retry = await deliverOneReservedReply({
      ledger,
      decision: decisionFor(purpose),
      purpose,
      ownerId: OWNER,
      sourceType: purpose.source,
      sourceRecordId: purpose.recipientId,
      recipientEmail: "ada@example.com",
      reread: async () => ({
        email: "ada@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: purpose.source,
        sourceRecordId: purpose.recipientId,
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(retry.delivered, false);
    if (!retry.delivered) assert.equal(retry.reason, "DELIVERY_UNRESOLVED");

    const otherOwner = await deliverOneReservedReply({
      ledger: new MemoryContactSendLedger(),
      decision: evaluateContactAction({
        sourceType: "qr-leads",
        ownerId: OWNER,
        actorId: OTHER,
        stop: {},
        purpose: qrPurpose(),
        priorServerSends: 0,
      }),
      purpose: qrPurpose(),
      ownerId: OTHER,
      sourceType: "qr-leads",
      sourceRecordId: "qr-1",
      recipientEmail: "ada@example.com",
      reread: async () => ({
        email: "ada@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: "qr-leads",
        sourceRecordId: "qr-1",
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(otherOwner.delivered, false);
    if (!otherOwner.delivered) assert.equal(JSON.stringify(otherOwner).includes("ada@example.com"), false);

    const sameRequest = new MemoryContactSendLedger();
    let repeatedSourceCalls = 0;
    const firstSource = await deliverOneReservedReply({
      ledger: sameRequest,
      decision: decisionFor(qrPurpose("request-1")),
      purpose: qrPurpose("request-1"),
      ownerId: OWNER,
      sourceType: "qr-leads",
      sourceRecordId: "qr-1",
      recipientEmail: "ada@example.com",
      reread: async () => ({
        email: "ada@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: "qr-leads",
        sourceRecordId: "qr-1",
      }),
      deliver: async () => {
        repeatedSourceCalls += 1;
        return { id: "once" };
      },
    });
    const newId = await deliverOneReservedReply({
      ledger: sameRequest,
      decision: decisionFor(qrPurpose("request-1")),
      purpose: qrPurpose("request-1"),
      ownerId: OWNER,
      sourceType: "qr-leads",
      sourceRecordId: "qr-2",
      recipientEmail: "ada@example.com",
      reread: async () => ({
        email: "ada@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: "qr-leads",
        sourceRecordId: "qr-2",
      }),
      deliver: async () => {
        repeatedSourceCalls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(firstSource.delivered, true);
    assert.equal(newId.delivered, false);
    if (!newId.delivered) assert.equal(newId.reason, "ONE_REPLY_ALREADY_USED");
    assert.equal(repeatedSourceCalls, 1);

    const hidden = await deliverOneReservedReply({
      ledger: new MemoryContactSendLedger(),
      decision: evaluateContactAction({
        sourceType: "social-lead-engine",
        ownerId: OWNER,
        actorId: OWNER,
        stop: {},
        purpose: null,
        priorServerSends: 0,
      }),
      purpose: null,
      ownerId: OWNER,
      sourceType: "social-lead-engine",
      sourceRecordId: "social-1",
      recipientEmail: "hidden@example.com",
      reread: async () => ({
        email: "hidden@example.com",
        stop: {},
        ownerId: OWNER,
        sourceType: "social-lead-engine",
        sourceRecordId: "social-1",
      }),
      deliver: async () => {
        calls += 1;
        return { id: "should-not-send" };
      },
    });
    assert.equal(hidden.delivered, false);
    if (!hidden.delivered) {
      assert.equal(hidden.reason, "CONTACT_NOT_AVAILABLE");
      assert.equal(JSON.stringify(hidden).includes("hidden@example.com"), false);
    }
    assert.equal(calls, 1);
  });
});
