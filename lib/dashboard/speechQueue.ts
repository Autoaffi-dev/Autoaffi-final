export type SpeechChunkEvent = "onend" | "onerror" | "speak-threw";
export type SpeechQueueStep = "next" | "done" | "failed";

/**
 * A greeting is done only after every part receives onend.
 * onerror and a thrown speak() fail the run instead of skipping ahead.
 */
export function nextSpeechStep(input: {
  chunkCount: number;
  completedByOnend: number;
  event: SpeechChunkEvent;
}): SpeechQueueStep {
  if (input.chunkCount < 1) return "failed";
  if (input.event !== "onend") return "failed";
  const completed = input.completedByOnend + 1;
  if (completed >= input.chunkCount) return "done";
  return "next";
}
