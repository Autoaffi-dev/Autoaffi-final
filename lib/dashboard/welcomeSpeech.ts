export type WelcomeGate = "idle" | "requested" | "playing" | "missed" | "done";

/** Written only after the full greeting ends. The older stage::welcome flag is an attempt, not a finish. */
export const WELCOME_FINISHED_KEY = "stage::welcome-finished";

export function readWelcomeFinished(map: Record<string, boolean> | null | undefined): boolean {
  return !!map?.[WELCOME_FINISHED_KEY];
}

export function withWelcomeFinished(map: Record<string, boolean>): Record<string, boolean> {
  return { ...map, [WELCOME_FINISHED_KEY]: true };
}

/**
 * Welcome is stored as spoken only when the full greeting finishes while it is playing.
 * A silent attempt never reaches playing. An interrupted attempt leaves completedFully false.
 */
export function welcomeSpokenAfterPlayback(input: {
  alreadySpoken: boolean;
  gate: WelcomeGate;
  completedFully: boolean;
}): boolean {
  if (input.alreadySpoken) return true;
  return input.gate === "playing" && input.completedFully;
}

/**
 * While the welcome box is still showing, a finished greeting does not start again.
 * A silent or interrupted attempt can autoplay once more and can be started with a tap.
 */
export function welcomeAfterReload(welcomeSpoken: boolean): { autoplay: boolean; canTap: boolean } {
  if (welcomeSpoken) return { autoplay: false, canTap: false };
  return { autoplay: true, canTap: true };
}

/** Quiet time that means speech has stalled. A greeting may run longer when chunks keep starting. */
export const WELCOME_STALL_MS = 20_000;

export type WelcomeSpeechSignal = "start" | "end" | "fail" | "interrupted";

export type WelcomeTimelineEvent = {
  at: number;
  signal: WelcomeSpeechSignal;
};

export type WelcomeTimelineResult = {
  finished: boolean;
  stalled: boolean;
  failed: boolean;
  interrupted: boolean;
  gate: WelcomeGate;
  /** The next onboarding line starts only after the greeting finishes or speech has stopped. */
  nextLineReleased: boolean;
};

/**
 * Chunk starts refresh the stall clock. Twenty seconds of silence recovers a stuck greeting.
 * A later chunk start keeps a long greeting playing, and silence, failure, or interruption does not finish it.
 */
export function settleWelcomeTimeline(input: {
  chunkCount: number;
  events: WelcomeTimelineEvent[];
  until: number;
  stallMs?: number;
}): WelcomeTimelineResult {
  const stallMs = input.stallMs ?? WELCOME_STALL_MS;
  let gate: WelcomeGate = "requested";
  let progressAt: number | null = null;
  let ends = 0;
  let finished = false;
  let stalled = false;
  let failed = false;
  let interrupted = false;
  let nextLineReleased = false;

  function recoverStall() {
    stalled = true;
    gate = "missed";
    nextLineReleased = true;
  }

  function stalledAt(at: number) {
    return gate === "playing" && progressAt !== null && at - progressAt >= stallMs;
  }

  const events = [...input.events].sort((a, b) => a.at - b.at);
  for (const event of events) {
    if (stalledAt(event.at)) {
      recoverStall();
      break;
    }
    if (gate === "done" || gate === "missed") break;

    if (event.signal === "start") {
      if (gate === "requested" || gate === "playing") {
        gate = "playing";
        progressAt = event.at;
      }
      continue;
    }

    if (event.signal === "end") {
      if (gate !== "playing") continue;
      ends += 1;
      progressAt = event.at;
      if (ends >= input.chunkCount) {
        finished = true;
        gate = "done";
        nextLineReleased = true;
      }
      continue;
    }

    if (event.signal === "fail") {
      if (gate === "requested" || gate === "playing") {
        failed = true;
        gate = "missed";
        nextLineReleased = true;
      }
      continue;
    }

    if (gate === "playing") {
      interrupted = true;
    }
  }

  if (!finished && !failed && !stalled && stalledAt(input.until)) recoverStall();

  return { finished, stalled, failed, interrupted, gate, nextLineReleased };
}
