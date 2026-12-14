import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  readWelcomeFinished,
  settleWelcomeTimeline,
  WELCOME_STALL_MS,
  welcomeAfterReload,
  welcomeSpokenAfterPlayback,
  withWelcomeFinished,
  type WelcomeGate,
  type WelcomeTimelineEvent,
} from "./welcomeSpeech.ts";

const page = fs.readFileSync(
  path.resolve(import.meta.dirname, "../../app/login/dashboard/page.tsx"),
  "utf8"
);

function remember(alreadySpoken: boolean, gate: WelcomeGate, completedFully: boolean) {
  return welcomeSpokenAfterPlayback({ alreadySpoken, gate, completedFully });
}

describe("welcome greeting playback memory", () => {
  it("stays unspoken after a silent attempt, then plays from a tap after reload", () => {
    let spoken = remember(false, "requested", false);
    assert.equal(spoken, false);

    const reloaded = welcomeAfterReload(spoken);
    assert.equal(reloaded.autoplay, true);
    assert.equal(reloaded.canTap, true);

    spoken = remember(spoken, "requested", false);
    assert.equal(spoken, false);
    assert.equal(welcomeAfterReload(spoken).canTap, true);

    spoken = remember(spoken, "playing", true);
    assert.equal(spoken, true);
  });

  it("lets an interrupted greeting play again after reload", () => {
    const spoken = remember(false, "playing", false);
    assert.equal(spoken, false);
    const reloaded = welcomeAfterReload(spoken);
    assert.equal(reloaded.autoplay, true);
    assert.equal(reloaded.canTap, true);
  });

  it("treats the previous attempt flag as unheard so reload can play from a tap", () => {
    const legacy = { "stage::welcome": true };
    assert.equal(readWelcomeFinished(legacy), false);
    const reloaded = welcomeAfterReload(readWelcomeFinished(legacy));
    assert.equal(reloaded.autoplay, true);
    assert.equal(reloaded.canTap, true);

    const finished = withWelcomeFinished({});
    assert.equal(readWelcomeFinished(finished), true);
    assert.equal(welcomeAfterReload(true).autoplay, false);
  });

  it("does not automatically repeat a greeting that finished", () => {
    const spoken = remember(false, "playing", true);
    assert.equal(spoken, true);
    const reloaded = welcomeAfterReload(spoken);
    assert.equal(reloaded.autoplay, false);
    assert.equal(reloaded.canTap, false);
    assert.equal(remember(true, "requested", false), true);
  });

  it("stores welcome only from the finished playback path in the dashboard", () => {
    const finish = page.slice(page.indexOf("function handleSpeechFinished"), page.indexOf("function handleSpeechFailed"));
    const intro = page.slice(page.indexOf("Stage intro speech"), page.indexOf("FINAL 3-STEP INTRO"));

    const flow = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../app/login/dashboard/_components/OnboardingFlow.tsx"),
      "utf8"
    );
    const overlay = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../app/login/dashboard/_components/OnboardingOverlay.tsx"),
      "utf8"
    );
    const growth = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../app/login/dashboard/_components/GrowthPlan.tsx"),
      "utf8"
    );

    assert.match(finish, /welcomeSpokenAfterPlayback/);
    assert.match(finish, /withWelcomeFinished/);
    assert.doesNotMatch(page, /markSpoken\("welcome"\)/);
    const welcomeAttempt = intro.slice(
      intro.lastIndexOf('if (tourStage === "welcome")'),
      intro.indexOf("markSpoken(tourStage)")
    );
    assert.match(intro, /welcomeAfterReload\(hasWelcomeFinished\(\)\)/);
    assert.match(welcomeAttempt, /return;/);
    assert.doesNotMatch(welcomeAttempt, /markSpoken/);
    assert.match(intro, /markSpoken\(tourStage\)/);
    assert.match(flow, /function handleWelcomeContinue\(\) \{\s*setTourStage\("persona"\);/);
    assert.match(overlay, /Skip tour/);
    assert.match(overlay, /Tap to hear the welcome/);
    assert.match(growth, /Continue Tour/);
  });
});

function play(events: WelcomeTimelineEvent[], until: number, chunkCount = events.filter((event) => event.signal === "end").length || 1) {
  return settleWelcomeTimeline({ chunkCount, events, until, stallMs: WELCOME_STALL_MS });
}

describe("welcome stall timer", () => {
  it("finishes a greeting that keeps speaking past 20 seconds", () => {
    const result = play(
      [
        { at: 0, signal: "start" },
        { at: 12_000, signal: "end" },
        { at: 12_035, signal: "start" },
        { at: 25_000, signal: "end" },
      ],
      25_000,
      2
    );
    assert.equal(result.finished, true);
    assert.equal(result.stalled, false);
    assert.equal(result.interrupted, false);
    assert.equal(result.failed, false);
    assert.equal(result.gate, "done");
    assert.equal(result.nextLineReleased, true);
    const midway = play(
      [
        { at: 0, signal: "start" },
        { at: 12_000, signal: "end" },
        { at: 12_035, signal: "start" },
      ],
      20_000,
      2
    );
    assert.equal(midway.finished, false);
    assert.equal(midway.stalled, false);
    assert.equal(midway.nextLineReleased, false);
    assert.equal(welcomeAfterReload(result.finished).autoplay, false);
  });

  it("does not finish interrupted speech and can play it again", () => {
    const result = play(
      [
        { at: 0, signal: "start" },
        { at: 4_000, signal: "interrupted" },
      ],
      4_000
    );
    assert.equal(result.finished, false);
    assert.equal(result.interrupted, true);
    assert.equal(result.stalled, false);
    assert.equal(result.nextLineReleased, false);
    assert.equal(welcomeAfterReload(result.finished).autoplay, true);
    assert.equal(welcomeAfterReload(result.finished).canTap, true);
  });

  it("does not finish failed speech and leaves a tap retry", () => {
    const result = play(
      [
        { at: 0, signal: "start" },
        { at: 500, signal: "fail" },
      ],
      500
    );
    assert.equal(result.finished, false);
    assert.equal(result.failed, true);
    assert.equal(result.gate, "missed");
    assert.equal(result.nextLineReleased, true);
    assert.equal(welcomeAfterReload(false).canTap, true);
  });

  it("remembers a greeting only after every part ends", () => {
    const result = play(
      [
        { at: 0, signal: "start" },
        { at: 1_000, signal: "end" },
      ],
      1_000,
      1
    );
    assert.equal(result.finished, true);
    assert.equal(result.gate, "done");
    assert.equal(welcomeAfterReload(true).autoplay, false);
    assert.equal(welcomeAfterReload(true).canTap, false);
  });

  it("recovers when speech stays quiet for 20 seconds", () => {
    const result = play([{ at: 0, signal: "start" }], WELCOME_STALL_MS, 2);
    assert.equal(result.stalled, true);
    assert.equal(result.finished, false);
    assert.equal(result.gate, "missed");
    assert.equal(result.nextLineReleased, true);
    assert.equal(welcomeAfterReload(false).autoplay, true);
  });

  it("resets the dashboard stall watch on a later chunk instead of closing the greeting", () => {
    const started = page.slice(page.indexOf("function handleSpeechStarted"), page.indexOf("function handleSpeechFinished"));
    assert.match(started, /WELCOME_STALL_MS/);
    assert.match(started, /welcomeGateRef.current !== "playing"/);
    assert.match(started, /markWelcomeMissed\(\)/);
    assert.doesNotMatch(started, /welcomeGateRef.current = "done"/);
    assert.match(page, /window.setTimeout\(markWelcomeMissed, 1500\)/);
  });
});
