export function editorSessionAllowsWrite(input: {
  editorUserId: string | null;
  sessionUserId: string | null;
}): boolean {
  return Boolean(input.editorUserId && input.sessionUserId && input.editorUserId === input.sessionUserId);
}

export function workspaceAccountState(input: {
  editorUserId: string | null;
  sessionUserId: string | null;
}): "ready" | "locked" | "signed_out" {
  if (!input.sessionUserId) return "signed_out";
  if (!input.editorUserId || input.editorUserId !== input.sessionUserId) return "locked";
  return "ready";
}

export function sessionCheckIsCurrent(request: number, latest: number): boolean {
  return request === latest;
}

export function requestStillOwned(input: {
  requestAccount: string | null;
  liveAccount: string | null;
  requestSeq: number;
  latestSeq: number;
  requestDraftSeq?: number;
  latestDraftSeq?: number;
}): boolean {
  if (input.requestSeq !== input.latestSeq) return false;
  if (!input.requestAccount || input.requestAccount !== input.liveAccount) return false;
  if (
    typeof input.requestDraftSeq === "number" &&
    typeof input.latestDraftSeq === "number" &&
    input.requestDraftSeq !== input.latestDraftSeq
  ) {
    return false;
  }
  return true;
}
