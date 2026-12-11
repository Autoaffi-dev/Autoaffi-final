import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { nextSpeechStep, type SpeechChunkEvent, type SpeechQueueStep } from "./speechQueue.ts";
import { welcomeAfterReload, welcomeSpokenAfterPlayback } from "./welcomeSpeech.ts";

const root = path.resolve(import.meta.dirname, "../..");

function read(rel: string) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function play(events: SpeechChunkEvent[]): SpeechQueueStep {
  let completedByOnend = 0;
  let outcome: SpeechQueueStep = "failed";
  for (const event of events) {
    outcome = nextSpeechStep({
      chunkCount: events.length,
      completedByOnend,
      event,
    });
    if (outcome !== "next") return outcome;
    completedByOnend += 1;
  }
  return outcome;
}

function welcomeSaved(outcome: SpeechQueueStep) {
  return welcomeSpokenAfterPlayback({
    alreadySpoken: false,
    gate: "playing",
    completedFully: outcome === "done",
  });
}

describe("welcome speech parts", () => {
  it("does not finish when the first part ends and the next part errors", () => {
    const outcome = play(["onend", "onerror"]);
    assert.equal(outcome, "failed");
    assert.equal(welcomeSaved(outcome), false);
    const reloaded = welcomeAfterReload(false);
    assert.equal(reloaded.autoplay, true);
    assert.equal(reloaded.canTap, true);
  });

  it("does not finish when speak throws after the first part ends", () => {
    const outcome = play(["onend", "speak-threw"]);
    assert.equal(outcome, "failed");
    assert.equal(welcomeSaved(outcome), false);
    assert.equal(welcomeAfterReload(false).canTap, true);
  });

  it("finishes only when every part receives onend", () => {
    assert.equal(play(["onend", "onend"]), "done");
    assert.equal(welcomeSaved("done"), true);
    assert.equal(welcomeAfterReload(true).autoplay, false);
  });

  it("wires the dashboard so a skipped part cannot save the finished welcome", () => {
    const speech = read("app/login/dashboard/_components/AISpeech.tsx");
    const page = read("app/login/dashboard/page.tsx");
    const onerror = speech.slice(speech.indexOf("utter.onerror"), speech.indexOf("synth.speak(utter)"));
    const thrown = speech.slice(speech.indexOf('event: "speak-threw"'), speech.indexOf("speakNext();"));

    assert.match(speech, /nextSpeechStep/);
    assert.match(speech, /event: "onend"/);
    assert.match(onerror, /event: "onerror"/);
    assert.match(onerror, /failRun\(\)/);
    assert.doesNotMatch(onerror, /onDoneRef/);
    assert.match(thrown, /event: "speak-threw"/);
    assert.match(thrown, /failRun\(\)/);
    assert.doesNotMatch(thrown, /onDoneRef/);
    assert.match(speech, /if \(step === "done"\) \{\s*finishRun\(\);/);
    assert.match(page, /handleSpeechFinished\(completedFully\)/);
    assert.doesNotMatch(page, /completedFully: true/);
  });
});
