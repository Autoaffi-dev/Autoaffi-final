export type UnsavedChannel = "posts" | "reels";

export type OwnedUnsavedWork = {
  userId: string;
  channel: UnsavedChannel;
  hook: string;
  caption: string;
  body: string;
  offerId: string | null;
  clientDraftKey: string | null;
  draftId: string | null;
  version: number | null;
  legacyUnknown: boolean;
};

const LEGACY_PREFIX = "autoaffi_unsaved_work_";

export function ownedUnsavedStorageKey(userId: string, channel: UnsavedChannel): string {
  return `autoaffi_unsaved_work_${userId}_${channel}`;
}

export function unsavedDraftIdentity(input: {
  draftId?: string | null;
  clientDraftKey?: string | null;
}): string {
  const draftId = String(input.draftId || "").trim();
  if (draftId) return draftId;
  const clientDraftKey = String(input.clientDraftKey || "").trim();
  if (clientDraftKey) return clientDraftKey;
  return "open";
}

export function ownedUnsavedDraftStorageKey(userId: string, channel: UnsavedChannel, identity: string): string {
  return `${ownedUnsavedStorageKey(userId, channel)}_${identity}`;
}

export function ownedUnsavedIndexKey(userId: string, channel: UnsavedChannel): string {
  return `autoaffi_unsaved_index_${userId}_${channel}`;
}

export function legacyUnsavedStorageKey(channel: UnsavedChannel): string {
  return `${LEGACY_PREFIX}${channel}`;
}

export function isUntouchedTemplate(input: {
  hook: string;
  caption: string;
  body: string;
  customerEdited: boolean;
  customerChoseHook: boolean;
}): boolean {
  if (input.customerEdited || input.customerChoseHook) return false;
  if (input.caption.trim() || input.body.trim()) return false;
  return true;
}

export function shouldPersistUnsavedWork(input: {
  hook: string;
  caption: string;
  body: string;
  customerEdited: boolean;
  customerChoseHook: boolean;
  savedSnapshot: string;
  currentSnapshot?: string;
}): boolean {
  if (isUntouchedTemplate(input)) return false;
  const hasText = Boolean(input.hook.trim() || input.caption.trim() || input.body.trim());
  if (!hasText) return input.customerEdited;
  if (input.currentSnapshot && input.savedSnapshot && input.currentSnapshot === input.savedSnapshot) return false;
  return true;
}

function parseUnsaved(raw: string | null, channel: UnsavedChannel, userId: string, legacyUnknown: boolean): OwnedUnsavedWork | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OwnedUnsavedWork> & { channel?: string };
    if (parsed.channel && parsed.channel !== channel) return null;
    if (!legacyUnknown && parsed.userId && parsed.userId !== userId) return null;
    const hook = String(parsed.hook || "");
    const caption = String(parsed.caption || "");
    const body = String(parsed.body || "");
    if (!hook && !caption && !body) return null;
    return {
      userId,
      channel,
      hook,
      caption,
      body,
      offerId: parsed.offerId ?? null,
      clientDraftKey: parsed.clientDraftKey ?? null,
      draftId: parsed.draftId ?? null,
      version: typeof parsed.version === "number" ? parsed.version : null,
      legacyUnknown,
    };
  } catch {
    return null;
  }
}

function readIndex(userId: string, channel: UnsavedChannel, read: (key: string) => string | null): string[] {
  const raw = read(ownedUnsavedIndexKey(userId, channel));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item || "")).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function readOwnedUnsavedWork(input: {
  userId: string;
  channel: UnsavedChannel;
  read: (key: string) => string | null;
}): OwnedUnsavedWork | null {
  if (!input.userId) return null;
  const direct = parseUnsaved(input.read(ownedUnsavedStorageKey(input.userId, input.channel)), input.channel, input.userId, false);
  if (direct) return direct;
  return listOwnedUnsavedWork(input)[0] || null;
}

export function listOwnedUnsavedWork(input: {
  userId: string;
  channel: UnsavedChannel;
  read: (key: string) => string | null;
}): OwnedUnsavedWork[] {
  if (!input.userId) return [];
  const found: OwnedUnsavedWork[] = [];
  const seen = new Set<string>();
  const consider = (raw: string | null) => {
    const parsed = parseUnsaved(raw, input.channel, input.userId, false);
    if (!parsed) return;
    const identity = unsavedDraftIdentity(parsed);
    if (seen.has(identity)) return;
    seen.add(identity);
    found.push(parsed);
  };
  consider(input.read(ownedUnsavedStorageKey(input.userId, input.channel)));
  for (const identity of readIndex(input.userId, input.channel, input.read)) {
    consider(input.read(ownedUnsavedDraftStorageKey(input.userId, input.channel, identity)));
  }
  return found;
}

export function readOwnedUnsavedWorkForDraft(input: {
  userId: string;
  channel: UnsavedChannel;
  draftId?: string | null;
  clientDraftKey?: string | null;
  read: (key: string) => string | null;
}): OwnedUnsavedWork | null {
  if (!input.userId) return null;
  const identities = [input.draftId, input.clientDraftKey].map((value) => String(value || "").trim()).filter(Boolean);
  for (const identity of identities) {
    const parsed = parseUnsaved(
      input.read(ownedUnsavedDraftStorageKey(input.userId, input.channel, identity)),
      input.channel,
      input.userId,
      false
    );
    if (parsed) return parsed;
  }
  const channelCopy = parseUnsaved(input.read(ownedUnsavedStorageKey(input.userId, input.channel)), input.channel, input.userId, false);
  if (
    channelCopy &&
    localWorkMatchesOpenDraft({
      storedDraftId: channelCopy.draftId,
      storedClientDraftKey: channelCopy.clientDraftKey,
      openDraftId: input.draftId || null,
      openClientDraftKey: input.clientDraftKey || null,
    })
  ) {
    return channelCopy;
  }
  return listOwnedUnsavedWork(input).find((item) =>
    localWorkMatchesOpenDraft({
      storedDraftId: item.draftId,
      storedClientDraftKey: item.clientDraftKey,
      openDraftId: input.draftId || null,
      openClientDraftKey: input.clientDraftKey || null,
    })
  ) || null;
}

export function writeOwnedUnsavedWork(input: {
  work: Omit<OwnedUnsavedWork, "legacyUnknown">;
  write: (key: string, value: string) => void;
  read: (key: string) => string | null;
}): void {
  const identity = unsavedDraftIdentity(input.work);
  const payload = JSON.stringify({ ...input.work, legacyUnknown: false });
  input.write(ownedUnsavedDraftStorageKey(input.work.userId, input.work.channel, identity), payload);
  const index = readIndex(input.work.userId, input.work.channel, input.read);
  if (!index.includes(identity)) index.push(identity);
  input.write(ownedUnsavedIndexKey(input.work.userId, input.work.channel), JSON.stringify(index));
  input.write(ownedUnsavedStorageKey(input.work.userId, input.work.channel), payload);
}

export function clearOwnedUnsavedWork(input: {
  userId: string;
  channel: UnsavedChannel;
  draftId?: string | null;
  clientDraftKey?: string | null;
  expectedSnapshot?: string | null;
  snapshotOf?: (work: OwnedUnsavedWork) => string;
  read: (key: string) => string | null;
  remove: (key: string) => void;
  write: (key: string, value: string) => void;
}): boolean {
  if (!input.userId) return false;
  const current = readOwnedUnsavedWorkForDraft({
    userId: input.userId,
    channel: input.channel,
    draftId: input.draftId,
    clientDraftKey: input.clientDraftKey,
    read: input.read,
  });
  if (!current) return false;
  if (input.expectedSnapshot && input.snapshotOf && input.snapshotOf(current) !== input.expectedSnapshot) {
    return false;
  }
  const identity = unsavedDraftIdentity(current);
  input.remove(ownedUnsavedDraftStorageKey(input.userId, input.channel, identity));
  if (current.draftId) input.remove(ownedUnsavedDraftStorageKey(input.userId, input.channel, current.draftId));
  if (current.clientDraftKey) input.remove(ownedUnsavedDraftStorageKey(input.userId, input.channel, current.clientDraftKey));
  const remaining = readIndex(input.userId, input.channel, input.read).filter((item) => item !== identity && item !== current.draftId && item !== current.clientDraftKey);
  input.write(ownedUnsavedIndexKey(input.userId, input.channel), JSON.stringify(remaining));
  const channelCopy = parseUnsaved(input.read(ownedUnsavedStorageKey(input.userId, input.channel)), input.channel, input.userId, false);
  if (
    channelCopy &&
    localWorkMatchesOpenDraft({
      storedDraftId: channelCopy.draftId,
      storedClientDraftKey: channelCopy.clientDraftKey,
      openDraftId: current.draftId,
      openClientDraftKey: current.clientDraftKey,
    })
  ) {
    input.remove(ownedUnsavedStorageKey(input.userId, input.channel));
    const next = remaining
      .map((item) => parseUnsaved(input.read(ownedUnsavedDraftStorageKey(input.userId, input.channel, item)), input.channel, input.userId, false))
      .find(Boolean);
    if (next) input.write(ownedUnsavedStorageKey(input.userId, input.channel), JSON.stringify(next));
  }
  return true;
}

export function unresolvedVersionConflictBlocksSave(input: {
  localVersion: number | null;
  savedVersion: number | null;
  conflictOpen: boolean;
}): boolean {
  if (input.conflictOpen) return true;
  return typeof input.localVersion === "number" && typeof input.savedVersion === "number" && input.localVersion < input.savedVersion;
}

export function conflictSaveVersion(input: {
  localVersion: number | null;
  savedVersion: number | null;
  replaceConfirmed: boolean;
}): number | null {
  if (input.replaceConfirmed && typeof input.savedVersion === "number") return input.savedVersion;
  return input.localVersion;
}

export function rememberUnsavedOwner(userId: string, write: (key: string, value: string) => void, read: (key: string) => string | null): string | null {
  const previous = read("autoaffi_unsaved_owner");
  if (!previous) write("autoaffi_unsaved_owner", userId);
  write(`autoaffi_unsaved_owner_${userId}`, userId);
  return previous;
}

export function readLegacyUnsavedWork(input: {
  userId: string;
  channel: UnsavedChannel;
  read: (key: string) => string | null;
}): OwnedUnsavedWork | null {
  if (!input.userId) return null;
  const raw = input.read(legacyUnsavedStorageKey(input.channel));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OwnedUnsavedWork>;
    if (!parsed.userId || parsed.userId !== input.userId) return null;
  } catch {
    return null;
  }
  const previousOwner = input.read("autoaffi_unsaved_owner");
  if (previousOwner && previousOwner !== input.userId) return null;
  return parseUnsaved(raw, input.channel, input.userId, true);
}

export function advanceOwnedUnsavedIdentity(input: {
  current: OwnedUnsavedWork;
  saved: { id: string; clientDraftKey: string; version: number };
  requestClientDraftKey: string;
}): OwnedUnsavedWork {
  if (input.current.clientDraftKey && input.current.clientDraftKey !== input.requestClientDraftKey && input.current.clientDraftKey !== input.saved.clientDraftKey) {
    return input.current;
  }
  return {
    ...input.current,
    clientDraftKey: input.saved.clientDraftKey,
    draftId: input.saved.id,
    version: input.saved.version,
  };
}

export function shouldClearStaleUnsavedWork(input: {
  savedSnapshot: string;
  currentSnapshot: string;
  storedSnapshot: string;
  storedDraftId?: string | null;
  openDraftId?: string | null;
  storedClientDraftKey?: string | null;
  openClientDraftKey?: string | null;
  userEditedBackToSaved?: boolean;
}): boolean {
  if (!input.savedSnapshot || input.currentSnapshot !== input.savedSnapshot || input.storedSnapshot === input.savedSnapshot) {
    return false;
  }
  if (input.storedDraftId || input.openDraftId || input.storedClientDraftKey || input.openClientDraftKey) {
    const sameDraft =
      (!input.storedDraftId || !input.openDraftId || input.storedDraftId === input.openDraftId) &&
      (!input.storedClientDraftKey || !input.openClientDraftKey || input.storedClientDraftKey === input.openClientDraftKey);
    if (!sameDraft) return false;
    return input.userEditedBackToSaved === true;
  }
  return true;
}

export function localWorkMatchesOpenDraft(input: {
  storedDraftId: string | null;
  storedClientDraftKey: string | null;
  openDraftId: string | null;
  openClientDraftKey: string | null;
}): boolean {
  if (input.storedDraftId && input.openDraftId) return input.storedDraftId === input.openDraftId;
  if (input.storedClientDraftKey && input.openClientDraftKey) return input.storedClientDraftKey === input.openClientDraftKey;
  return false;
}

export async function readSessionUserId(): Promise<string | null> {
  try {
    const res = await fetch("/api/auth/session", { cache: "no-store" });
    const body = await res.json().catch(() => null);
    const id = body?.user?.id;
    return typeof id === "string" && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}
