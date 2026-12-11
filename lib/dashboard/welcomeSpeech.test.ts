import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  readWelcomeFinished,
  welcomeAfterReload,
  welcomeSpokenAfterPlayback,
  withWelcomeFinished,
  type WelcomeGate,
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
