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
