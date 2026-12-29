export function draftListRequest(input: {
  channel: "posts" | "reels";
  limit?: number;
  offset?: number;
}): string {
  const limit = input.limit ?? 50;
  const offset = input.offset ?? 0;
  return `/api/dashboard/content-drafts?channel=${input.channel}&limit=${limit}&offset=${offset}`;
}

export function shouldApplyDraftListResponse(input: {
  requestUserId: string | null;
  currentUserId: string | null;
  requestChannel: "posts" | "reels";
  currentChannel: "posts" | "reels";
  requestGeneration: number;
  currentGeneration: number;
  requestOffset: number;
  currentOffset: number;
}): boolean {
  return (
    Boolean(input.requestUserId) &&
    input.requestUserId === input.currentUserId &&
    input.requestChannel === input.currentChannel &&
    input.requestGeneration === input.currentGeneration &&
    input.requestOffset === input.currentOffset
  );
}

export function nextDraftListOffset(input: {
  currentOffset: number;
  pageSize: number;
  pageOk: boolean;
}): number {
  if (!input.pageOk) return input.currentOffset;
  return input.currentOffset + input.pageSize;
}
