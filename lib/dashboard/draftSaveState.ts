export type DraftSaveSnapshot = {
  hook: string;
  caption: string;
  body: string;
  offerId: string | null;
};

export type DraftEditIdentity = {
  userId: string | null;
  channel: "posts" | "reels";
  clientDraftKey: string;
  draftId: string | null;
  editSessionId: string;
};

export function draftSnapshotKey(input: DraftSaveSnapshot): string {
  return [input.hook, input.caption, input.body, input.offerId || ""].join("\u0001");
}

export function draftIdentityKey(input: DraftEditIdentity): string {
  return [input.userId || "", input.channel, input.clientDraftKey, input.draftId || "", input.editSessionId].join("\u0001");
}

export function sameDraftIdentity(left: DraftEditIdentity, right: DraftEditIdentity): boolean {
  return draftIdentityKey(left) === draftIdentityKey(right);
}

export function shouldAcceptSaveResponse(input: {
  requestSeq: number;
  latestSeq: number;
  requestSnapshot: string;
  currentSnapshot: string;
}): boolean {
  return input.requestSeq === input.latestSeq && input.requestSnapshot === input.currentSnapshot;
}

export function shouldAcceptDraftResponse(input: {
  requestSeq: number;
  latestSeq: number;
  requestSnapshot: string;
  currentSnapshot: string;
  requestIdentity: DraftEditIdentity;
  currentIdentity: DraftEditIdentity;
}): boolean {
  return (
    shouldAcceptSaveResponse(input) &&
    sameDraftIdentity(input.requestIdentity, input.currentIdentity)
  );
}

export function shouldAdvanceSavedVersion(input: {
  requestSeq: number;
  latestSeq: number;
  requestIdentity: DraftEditIdentity;
  currentIdentity: DraftEditIdentity;
}): boolean {
  return input.requestSeq === input.latestSeq && sameDraftIdentity(input.requestIdentity, input.currentIdentity);
}

export function shouldApplyReloadResponse(input: {
  requestSeq: number;
  latestSeq: number;
  requestSnapshot: string;
  currentSnapshot: string;
  sameIdentity: boolean;
}): boolean {
  return input.sameIdentity && input.requestSeq === input.latestSeq && input.requestSnapshot === input.currentSnapshot;
}

export function draftListTitle(input: { hook: string; caption: string; body: string }): string {
  const line = [input.hook, input.caption, input.body]
    .map((value) => value.trim().split("\n")[0] || "")
    .find((value) => value.length > 0);
  if (!line) return "Untitled draft";
  return line.length > 72 ? `${line.slice(0, 69)}...` : line;
}
