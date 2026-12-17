import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  applySendResult,
  applySendSelection,
  defaultQuotedGreeting,
  interpretContactSend,
  overlayContact,
  questionFromVerifiedLead,
  readCustomerDecision,
  recipientDraft,
  replyMayBeSent,
  textPreparedToCopy,
} from "./contactCustomerView";
import {
  buildContactSuggestion,
  contactStopIsActive,
  emailsMatch,
  evaluateContactAction,
  readStoredContactPurpose,
  runContactDelivery,
  shapeContactManagerUpdate,
  STORED_PURPOSE_REQUIREMENTS,
} from "./contactRelease";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function qrPurpose(ownerId = OWNER) {
  return {
    recordedBy: "server" as const,
    source: "qr-leads" as const,
    kind: "explicit_request_one_reply" as const,
    ownerId,
    recipientId: "qr-1",
  };
}

function businessPurpose(ownerId = OWNER) {
  return {
    recordedBy: "server" as const,
    source: "business-finder" as const,
    kind: "first_outreach" as const,
    ownerId,
    recipientId: "biz-1",
  };
}

describe("contact release decisions", () => {
  it("treats each stop marker as active and keeps an empty reason from erasing it", () => {
    assert.equal(contactStopIsActive({ do_not_contact: true }), true);
    assert.equal(contactStopIsActive({ status: "stop_contact" }), true);
    assert.equal(contactStopIsActive({ do_not_contact_reason: "  please stop  " }), true);
    assert.equal(contactStopIsActive({ do_not_contact_reason: "   " }), false);

    const kept = shapeContactManagerUpdate({
      sourceType: "qr-leads",
      existing: { do_not_contact: true, status: "new", do_not_contact_reason: "Asked to stop" },
      requestedStatus: "won",
      requestedReason: "   ",
      hasFollowUpFields: false,
      fields: { status: "won", do_not_contact: false, do_not_contact_reason: null },
    });
    assert.equal(kept.action, "write");
    if (kept.action === "write") {
      assert.equal(kept.fields.do_not_contact, true);
      assert.equal(kept.fields.do_not_contact_reason, "Asked to stop");
    }
  });

  it("lets a stop win over follow-up planning and still saves a hidden stop", () => {
    const planned = shapeContactManagerUpdate({
      sourceType: "business-finder",
      existing: { status: "stop_contact", do_not_contact_reason: "Stop" },
      requestedStatus: "follow_up",
      requestedReason: undefined,
      hasFollowUpFields: true,
      fields: { status: "follow_up", next_follow_up_at: "2030-01-01" },
    });
    assert.deepEqual(planned, { action: "reject", error: "STOP_HAS_PRIORITY", status: 409 });

    const hidden = shapeContactManagerUpdate({
      sourceType: "social-lead-engine",
      existing: { status: "new" },
      requestedStatus: undefined,
      requestedReason: "Stop",
      requestedStop: true,
      hasFollowUpFields: true,
      fields: { next_step: "Pitch", next_follow_up_at: "2030-01-01" },
    });
    assert.equal(hidden.action, "write");
    if (hidden.action === "write") {
      assert.equal(hidden.hidden, true);
      assert.equal(hidden.fields.do_not_contact, true);
      assert.equal(hidden.fields.next_follow_up_at, null);
      assert.equal(hidden.fields.next_step, null);
      assert.equal(hidden.fields.suggested_opener, null);
    }
  });

  it("blocks every current row and allows one simulated reply for each source", async () => {
    assert.equal(readStoredContactPurpose({ source_type: "qr-leads", request_purpose: "explicit_request_one_reply" }), null);
    assert.equal(STORED_PURPOSE_REQUIREMENTS["qr-leads"].field, "request_purpose");
    assert.equal(STORED_PURPOSE_REQUIREMENTS["business-finder"].field, "permitted_action");

    const current = evaluateContactAction({
      sourceType: "qr-leads",
      ownerId: OWNER,
      actorId: OWNER,
      stop: {},
      purpose: readStoredContactPurpose({}),
      priorServerSends: 0,
    });
    assert.equal(current.suggest, false);
    assert.equal(current.send, false);
    assert.equal(current.reason, "PURPOSE_NOT_VERIFIED");

    let deliveries = 0;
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

      const decision = evaluateContactAction({
        sourceType: purpose.source,
        ownerId: OWNER,
        actorId: OWNER,
        stop: {},
        purpose,
        priorServerSends: 0,
      });
      const sent = await runContactDelivery({
        decision,
        deliver: async () => {
          deliveries += 1;
          return { id: "gmail-double" };
        },
      });
      assert.equal(sent.delivered, true);

      const repeat = evaluateContactAction({
        sourceType: purpose.source,
        ownerId: OWNER,
        actorId: OWNER,
        stop: {},
        purpose,
        priorServerSends: 1,
      });
      assert.equal(repeat.reason, "ONE_REPLY_ALREADY_USED");
      const blocked = await runContactDelivery({
        decision: repeat,
        deliver: async () => {
          deliveries += 1;
          return { id: "should-not-send" };
        },
      });
      assert.equal(blocked.delivered, false);
    }
    assert.equal(deliveries, 2);

    const otherOwner = buildContactSuggestion({
      sourceType: "qr-leads",
      ownerId: OWNER,
      actorId: OTHER,
      stop: {},
      purpose: qrPurpose(),
      priorServerSends: 0,
    });
    assert.equal(otherOwner.allowed, false);

    const clientPurpose = buildContactSuggestion({
      sourceType: "qr-leads",
      ownerId: OWNER,
      actorId: OWNER,
      stop: {},
      purpose: { recordedBy: "client", source: "qr-leads", kind: "explicit_request_one_reply", ownerId: OWNER, recipientId: "qr-1" },
      priorServerSends: 0,
    });
    assert.equal(clientPurpose.allowed, false);

    assert.equal(emailsMatch("Ada@Example.com", "ada@example.com"), true);
    assert.equal(emailsMatch("ada@example.com", "other@example.com"), false);
    const changed = evaluateContactAction({
      sourceType: "qr-leads",
      ownerId: OWNER,
      actorId: OWNER,
      stop: {},
      purpose: qrPurpose(),
      priorServerSends: 0,
    });
    assert.equal(changed.send, true);
    assert.equal(emailsMatch("ada@example.com", "changed@example.com"), false);
  });
});

describe("customer contact view", () => {
  it("keeps a private note out of the question, the editor, and the copied reply", () => {
    const lead = {
      id: "101",
      user_id: OWNER,
      email: "Ada@Example.com",
      message: "When do you open?",
    };
    const contact = {
      user_id: OWNER,
      source_type: "qr-leads",
      source_record_id: "101",
      email: "ada@example.com",
      name: "Ada",
      notes: "PRIVATE_TEST_17",
      description: "PRIVATE_TEST_17 composed",
      meta: { message: "PRIVATE_TEST_17", text: "loose", original_message: "PRIVATE_TEST_17", guidance: "Send one reply" },
      contact_view: true,
      contact_suggest: true,
      contact_send: true,
    };
    const question = questionFromVerifiedLead(contact, lead);
    const decision = readCustomerDecision({ ...contact, question });
    assert.equal(question, "When do you open?");
    assert.equal(decision.question, "When do you open?");
    assert.equal(decision.question?.includes("PRIVATE_TEST_17"), false);
    assert.equal(recipientDraft({ ...contact, question }), "");
    assert.equal(questionFromVerifiedLead({ ...contact, email: "other@example.com" }, lead), null);
    assert.equal(questionFromVerifiedLead(contact, { ...lead, user_id: OTHER }), null);
    assert.equal(questionFromVerifiedLead(contact, null), null);
    assert.equal(questionFromVerifiedLead({ ...contact, source_type: "business-finder" }, lead), null);
    assert.equal(replyMayBeSent("", { name: "Ada", question }), false);
    assert.equal(replyMayBeSent(defaultQuotedGreeting("Ada", question), { name: "Ada", question }), false);
    assert.equal(replyMayBeSent("We open at nine.", { name: "Ada", question }), true);
    assert.equal(textPreparedToCopy("PRIVATE_TEST_17", "PRIVATE_TEST_17", question, "Ada"), "");
    assert.equal(textPreparedToCopy("We open at nine.", "PRIVATE_TEST_17", question, "Ada"), "We open at nine.");
    const overlaid = overlayContact(
      { name: "Ada", email: "ada@example.com", notes: "PRIVATE_TEST_17", source_type: "qr-leads", contact_send: true },
      { id: "1", status: "stop_contact" }
    );
    assert.equal(overlaid.notes, "PRIVATE_TEST_17");
    assert.equal(overlaid.contact_send, false);
  });

  it("describes each Gmail outcome without asking for another send", () => {
    const receipt = { ok: true, delivery: "sent", providerMessageId: "gmail-double" };
    assert.equal(
      interpretContactSend({ ...receipt, recordSaved: false, historySaved: true, finishSaved: true }).message,
      "Gmail accepted the message. The contact record was not updated."
    );
    const missingHistory = interpretContactSend({ ...receipt, recordSaved: true, historySaved: false, finishSaved: true });
    assert.equal(missingHistory.message, "Gmail accepted the message. The history was not saved.");
    assert.equal(missingHistory.complete, false);
    assert.equal(missingHistory.showContacted, true);
    assert.equal(
      interpretContactSend({ ...receipt, finishSaved: false }).message,
      "Gmail accepted the message. The status needs to be checked."
    );
    const blocked = interpretContactSend({ error: "BUSINESS_SUPPRESSED" });
    assert.equal(blocked.message, "Outreach to this company is blocked. Nothing was sent.");
    assert.equal(blocked.showContacted, false);
    assert.equal(blocked.closeSend, true);
    const logged = interpretContactSend({ ...receipt, recordSaved: true, historySaved: true, finishSaved: true });
    assert.equal(logged.complete, true);
    assert.equal(applySendResult({ sentId: "a", selectedId: "a", outcome: blocked }).activeTab, null);
    assert.equal(applySendResult({ sentId: "a", selectedId: "a", outcome: logged }).activeTab, "contacted");
    const finder = fs.readFileSync(path.join(process.cwd(), "app/login/dashboard/business-finder/page.tsx"), "utf8");
    assert.match(finder, /The history was not saved/);
    assert.match(finder, /Outreach to this company is blocked/);
    assert.match(finder, /finished && logged/);
    assert.match(finder, /closeTrackedSend\(key, decision\.message, decision\.success\)/);
    assert.match(finder, /trackedSendClosed/);
    assert.equal(finder.includes("Wait a moment before sending again"), false);
    assert.equal(finder.includes('message.includes("Do not send again")'), false);
    assert.equal(finder.includes('message.includes("Nothing was sent")'), false);
    assert.equal(finder.includes('message.includes("The outcome is unknown")'), false);
    assert.match(interpretContactSend({ delivery: "unclear" }).message, /unknown/i);
    assert.match(interpretContactSend({ error: "STOP_HAS_PRIORITY" }).message, /off/i);
    assert.equal(interpretContactSend({ error: "ONE_REPLY_ALREADY_USED" }).closeSend, true);
    const switched = applySendSelection({
      sentId: "a",
      selectedId: "b",
      sentNotes: "PRIVATE_TEST_17",
      selectedNotes: "Other note",
    });
    assert.equal(switched.replaceEditor, false);
    assert.equal(switched.editorNotes, "Other note");
    assert.equal(switched.sentNotes, "PRIVATE_TEST_17");
    assert.equal(switched.closeSentContact, true);
    const required = interpretContactSend({ error: "MESSAGE_REQUIRED" });
    assert.equal(required.closeSend, false);
    assert.equal(required.clearDraft, false);
    assert.match(required.message, /Write the reply before sending/);
    assert.match(required.message, /Nothing was sent/);
    const notReply = interpretContactSend({ error: "MESSAGE_NOT_A_REPLY" });
    assert.equal(notReply.closeSend, false);
    assert.equal(notReply.clearDraft, false);
    assert.match(notReply.message, /private notes were not sent/);
    const moved = applySendResult({
      sentId: "a",
      selectedId: "b",
      outcome: { closeSend: true, message: "Gmail accepted the message." },
    });
    assert.equal(moved.updateSelection, false);
    assert.equal(moved.activeTab, null);
    assert.equal(moved.statusText, null);
    assert.equal(moved.clearUpdating, false);
    const kept = applySendResult({
      sentId: "a",
      selectedId: "a",
      outcome: required,
    });
    assert.equal(kept.activeTab, null);
    assert.equal(kept.statusText, required.message);
    const sendHandler = fs.readFileSync(path.join(process.cwd(), "app/login/dashboard/_components/ContactManager.tsx"), "utf8");
    const handler = sendHandler.slice(sendHandler.indexOf("async function handleSendEmail"), sendHandler.indexOf("async function handleFollowUp"));
    assert.match(handler, /if \(result\.activeTab\) setActiveTab\(result\.activeTab\)/);
    assert.equal(handler.includes('setActiveTab("contacted")'), false);
  });
});
