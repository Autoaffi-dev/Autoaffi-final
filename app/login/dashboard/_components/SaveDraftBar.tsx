"use client";

import { useEffect, useRef, useState } from "react";
import {
  draftSnapshotKey,
  shouldAcceptDraftResponse,
  shouldAdvanceSavedVersion,
  shouldApplyReloadResponse,
  type DraftEditIdentity,
} from "@/lib/dashboard/draftSaveState";
import { editorSessionAllowsWrite, workspaceAccountState } from "@/lib/dashboard/editorSession";
import {
  clearOwnedUnsavedWork,
  conflictSaveVersion,
  listOwnedUnsavedWork,
  ownedUnsavedStorageKey,
  readOwnedUnsavedWork,
  readOwnedUnsavedWorkForDraft,
  readSessionUserId,
  rememberUnsavedOwner,
  shouldClearStaleUnsavedWork,
  shouldPersistUnsavedWork,
  unresolvedVersionConflictBlocksSave,
  writeOwnedUnsavedWork,
} from "@/lib/dashboard/unsavedWork";

function newDraftKey(channel: "posts" | "reels") {
  return `draft-${channel}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function newEditSessionId() {
  return `edit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function storage() {
  return {
    read: (key: string) => sessionStorage.getItem(key),
    write: (key: string, value: string) => sessionStorage.setItem(key, value),
    remove: (key: string) => sessionStorage.removeItem(key),
  };
}

type PendingCopyAttempt = {
  userId: string;
  channel: "posts" | "reels";
  originDraftId: string;
  copyDraftId?: string | null;
  identifiedConflict?: boolean;
  copyKey: string;
  hook: string;
  caption: string;
  body: string;
  offerId: string | null;
  snapshot: string;
};

function pendingCopyStorageKey(userId: string, channel: "posts" | "reels", originDraftId: string) {
  return `autoaffi-pending-copy:${userId}:${channel}:${originDraftId}`;
}

function pendingCopyDraftKey(userId: string, channel: "posts" | "reels", copyDraftId: string) {
  return `autoaffi-pending-copy:${userId}:${channel}:copy:${copyDraftId}`;
}

function parsePendingCopy(raw: string | null, userId: string, channel: "posts" | "reels"): PendingCopyAttempt | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PendingCopyAttempt;
    if (parsed.userId !== userId || parsed.channel !== channel || !parsed.copyKey || !parsed.originDraftId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function pendingBelongsToDraft(attempt: PendingCopyAttempt, draftId: string | null) {
  if (!draftId) return false;
  return attempt.originDraftId === draftId || attempt.copyDraftId === draftId;
}

function readPendingCopy(userId: string | null, channel: "posts" | "reels", draftId: string | null): PendingCopyAttempt | null {
  if (!userId || !draftId) return null;
  const direct = parsePendingCopy(sessionStorage.getItem(pendingCopyStorageKey(userId, channel, draftId)), userId, channel);
  if (direct && pendingBelongsToDraft(direct, draftId)) return direct;
  const byCopy = parsePendingCopy(sessionStorage.getItem(pendingCopyDraftKey(userId, channel, draftId)), userId, channel);
  if (byCopy && pendingBelongsToDraft(byCopy, draftId)) return byCopy;
  return null;
}

function writePendingCopy(attempt: PendingCopyAttempt) {
  const raw = JSON.stringify(attempt);
  sessionStorage.setItem(pendingCopyStorageKey(attempt.userId, attempt.channel, attempt.originDraftId), raw);
  if (attempt.copyDraftId) {
    sessionStorage.setItem(pendingCopyDraftKey(attempt.userId, attempt.channel, attempt.copyDraftId), raw);
  }
}

function clearPendingCopy(userId: string | null, channel: "posts" | "reels", draftId: string | null, copyKey?: string | null) {
  if (!userId || !draftId) return;
  const attempt = readPendingCopy(userId, channel, draftId);
  if (!attempt || !pendingBelongsToDraft(attempt, draftId)) return;
  if (copyKey && attempt.copyKey !== copyKey) return;
  sessionStorage.removeItem(pendingCopyStorageKey(userId, channel, attempt.originDraftId));
  if (attempt.copyDraftId) sessionStorage.removeItem(pendingCopyDraftKey(userId, channel, attempt.copyDraftId));
}

function copyContentMatches(draft: { hook?: string; caption?: string; body?: string; offer_id?: string | null } | null | undefined, attempt: PendingCopyAttempt) {
  if (!draft) return false;
  return (
    String(draft.hook || "") === attempt.hook &&
    String(draft.caption || "") === attempt.caption &&
    String(draft.body || "") === attempt.body &&
    (draft.offer_id || null) === (attempt.offerId || null)
  );
}

export default function SaveDraftBar(props: {
  hook: string;
  caption: string;
  body: string;
  offerId: string | null;
  offerSaveBlocked?: boolean;
  offerSaveMessage?: string;
  channel: "posts" | "reels";
  draftId?: string | null;
  clientDraftKey?: string | null;
  expectedVersion?: number | null;
  savedServerVersion?: number | null;
  versionConflict?: boolean;
  confirmedHook?: string;
  confirmedCaption?: string;
  confirmedBody?: string;
  confirmedOfferId?: string | null;
  editSessionId?: string;
  customerEdited?: boolean;
  customerChoseHook?: boolean;
  onSaved?: (draft: { id: string; client_draft_key: string; version: number }) => void;
  onDraftIdentity?: (draft: { id: string; client_draft_key: string; version: number }) => void;
  onNewDraft?: () => void;
  onReloadDraft?: (draft: { id: string; client_draft_key: string; version: number; hook: string; caption: string; body: string; offer_id: string | null }) => void;
  onReloadStart?: () => void;
  onReplaceConfirmed?: () => void;
  onConflictVersion?: (version: number) => void;
  onCopyConflict?: (draft: { id: string; client_draft_key: string; version: number }) => void;
}) {
  const [message, setMessage] = useState("");
  const [savedHref, setSavedHref] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [existing, setExisting] = useState(Boolean(props.draftId));
  const [version, setVersion] = useState<number | null>(props.expectedVersion ?? null);
  const [userId, setUserId] = useState<string | null>(null);
  const [accountLocked, setAccountLocked] = useState(false);
  const [identifiedCopyConflict, setIdentifiedCopyConflict] = useState(false);
  const userIdRef = useRef<string | null>(null);
  const editorUserIdRef = useRef<string | null>(null);
  const saveSeq = useRef(0);
  const reloadSeq = useRef(0);
  const sessionCheckSeq = useRef(0);
  const saveLock = useRef(false);
  const pendingCopyKey = useRef<string | null>(null);
  const pendingCopySnapshot = useRef("");
  const accountLockedRef = useRef(false);
  accountLockedRef.current = accountLocked;
  const editorAlive = useRef(true);
  const conflictReload = useRef<{
    userId: string;
    channel: "posts" | "reels";
    editSessionId: string;
    draftId: string;
    clientDraftKey: string;
  } | null>(null);
  const pendingReconcile = useRef<{
    userId: string;
    channel: "posts" | "reels";
    editSessionId: string;
    draftId: string;
    clientDraftKey: string;
    requestSeq: number;
    version: number;
    snapshot: string;
    hook: string;
    caption: string;
    body: string;
    offerId: string | null;
  } | null>(null);
  const reconcileSeq = useRef(0);
  const [needsReconcile, setNeedsReconcile] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const [localKey, setLocalKey] = useState(() => props.clientDraftKey || newDraftKey(props.channel));
  const [localSession, setLocalSession] = useState(() => props.editSessionId || newEditSessionId());
  const draftKey = props.clientDraftKey || localKey;
  const editSessionId = props.editSessionId || localSession;
  const savedSnapshot = useRef("");
  const userEditedSinceLoad = useRef(false);
  const identityRef = useRef<DraftEditIdentity>({
    userId: null,
    channel: props.channel,
    clientDraftKey: draftKey,
    draftId: props.draftId || null,
    editSessionId,
  });
  const conflictOpen = Boolean(props.versionConflict || conflict);
  const saveBlockedByConflict = unresolvedVersionConflictBlocksSave({
    localVersion: props.expectedVersion ?? version,
    savedVersion: props.savedServerVersion ?? null,
    conflictOpen,
  });

  async function confirmEditorSession() {
    const request = sessionCheckSeq.current + 1;
    sessionCheckSeq.current = request;
    const sessionUserId = await readSessionUserId();
    if (request !== sessionCheckSeq.current) {
      return accountLockedRef.current ? null : editorUserIdRef.current;
    }
    if (!editorUserIdRef.current && sessionUserId) {
      editorUserIdRef.current = sessionUserId;
      userIdRef.current = sessionUserId;
      setUserId(sessionUserId);
      rememberUnsavedOwner(sessionUserId, (key, value) => sessionStorage.setItem(key, value), (key) => sessionStorage.getItem(key));
      return sessionUserId;
    }
    if (workspaceAccountState({ editorUserId: editorUserIdRef.current, sessionUserId }) !== "ready") {
      reloadSeq.current += 1;
      saveSeq.current += 1;
      setAccountLocked(true);
      setMessage("This editor belongs to the account that opened it. Log in as that account to save.");
      return null;
    }
    setAccountLocked(false);
    return sessionUserId;
  }

  useEffect(() => {
    editorAlive.current = true;
    void confirmEditorSession();
    const onFocus = () => {
      void confirmEditorSession();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      editorAlive.current = false;
      reloadSeq.current += 1;
      saveSeq.current += 1;
      sessionCheckSeq.current += 1;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  useEffect(() => {
    setExisting(Boolean(props.draftId));
    setVersion(props.expectedVersion ?? null);
  }, [props.draftId, props.expectedVersion]);

  useEffect(() => {
    setConflict(false);
  }, [props.draftId, props.clientDraftKey, props.editSessionId]);

  useEffect(() => {
    const pending = pendingReconcile.current;
    if (!pending) return;
    const liveKey = props.clientDraftKey || localKey;
    const liveSession = props.editSessionId || localSession;
    if (pending.channel !== props.channel || pending.editSessionId !== liveSession || pending.clientDraftKey !== liveKey) {
      pendingReconcile.current = null;
      reconcileSeq.current += 1;
      setNeedsReconcile(false);
    }
    const held = conflictReload.current;
    if (held && (held.channel !== props.channel || held.editSessionId !== liveSession || held.clientDraftKey !== liveKey)) {
      conflictReload.current = null;
    }
  }, [props.draftId, props.clientDraftKey, props.editSessionId, props.channel, localKey, localSession]);

  useEffect(() => {
    const stored = readPendingCopy(userId, props.channel, props.draftId || null);
    pendingCopyKey.current = stored && !stored.identifiedConflict ? stored.copyKey : null;
    pendingCopySnapshot.current = stored && !stored.identifiedConflict ? stored.snapshot : "";
    setIdentifiedCopyConflict(Boolean(stored?.identifiedConflict));
  }, [props.editSessionId, props.draftId, props.channel, userId]);

  useEffect(() => {
    if (props.clientDraftKey) setLocalKey(props.clientDraftKey);
  }, [props.clientDraftKey]);

  useEffect(() => {
    if (props.editSessionId) setLocalSession(props.editSessionId);
  }, [props.editSessionId]);

  useEffect(() => {
    identityRef.current = {
      userId,
      channel: props.channel,
      clientDraftKey: draftKey,
      draftId: props.draftId || null,
      editSessionId,
    };
  }, [userId, props.channel, draftKey, props.draftId, editSessionId]);

  useEffect(() => {
    if (props.draftId) {
      savedSnapshot.current = draftSnapshotKey({
        hook: props.confirmedHook ?? "",
        caption: props.confirmedCaption ?? "",
        body: props.confirmedBody ?? "",
        offerId: props.confirmedOfferId ?? null,
      });
    } else if (!props.customerEdited && !props.customerChoseHook) {
      savedSnapshot.current = "";
    }
    userEditedSinceLoad.current = false;
  }, [props.draftId, props.clientDraftKey, props.editSessionId, props.confirmedHook, props.confirmedCaption, props.confirmedBody, props.confirmedOfferId]);

  useEffect(() => {
    if (!userId || accountLocked) return;
    const snapshot = draftSnapshotKey(props);
    const persist = shouldPersistUnsavedWork({
      hook: props.hook,
      caption: props.caption,
      body: props.body,
      customerEdited: Boolean(props.customerEdited),
      customerChoseHook: Boolean(props.customerChoseHook),
      savedSnapshot: savedSnapshot.current,
      currentSnapshot: snapshot,
    });
    const payload = {
      userId,
      channel: props.channel,
      hook: props.hook,
      caption: props.caption,
      body: props.body,
      offerId: props.offerId,
      clientDraftKey: draftKey,
      draftId: props.draftId || null,
      version,
    };
    if (savedSnapshot.current && snapshot !== savedSnapshot.current) userEditedSinceLoad.current = true;
    if (persist) writeOwnedUnsavedWork({ work: payload, write: storage().write, read: storage().read });
    const stored = readOwnedUnsavedWorkForDraft({
      userId,
      channel: props.channel,
      draftId: props.draftId || null,
      clientDraftKey: draftKey,
      read: storage().read,
    });
    if (
      stored &&
      shouldClearStaleUnsavedWork({
        savedSnapshot: savedSnapshot.current,
        currentSnapshot: snapshot,
        storedSnapshot: draftSnapshotKey(stored),
        storedDraftId: stored.draftId,
        openDraftId: props.draftId || null,
        storedClientDraftKey: stored.clientDraftKey,
        openClientDraftKey: draftKey,
        userEditedBackToSaved: userEditedSinceLoad.current,
      })
    ) {
      clearOwnedUnsavedWork({
        userId,
        channel: props.channel,
        draftId: props.draftId || null,
        clientDraftKey: draftKey,
        read: storage().read,
        remove: storage().remove,
        write: storage().write,
      });
    }
    if (savedSnapshot.current && snapshot !== savedSnapshot.current) {
      setMessage((current) => (current.startsWith("Your earlier version is saved") ? current : ""));
      setSavedHref("");
    }
  }, [userId, accountLocked, props.hook, props.caption, props.body, props.offerId, props.channel, props.draftId, props.customerEdited, props.customerChoseHook, draftKey, version]);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!userId || accountLocked) return;
      const copies = listOwnedUnsavedWork({ userId, channel: props.channel, read: (item) => sessionStorage.getItem(item) });
      if (!copies.length && !sessionStorage.getItem(ownedUnsavedStorageKey(userId, props.channel))) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [props.channel, userId, accountLocked]);

  function currentIdentity(): DraftEditIdentity {
    return {
      userId: editorUserIdRef.current,
      channel: latest.current.channel,
      clientDraftKey: latest.current.clientDraftKey || localKey,
      draftId: latest.current.draftId || null,
      editSessionId: latest.current.editSessionId || localSession,
    };
  }

  function writeLocalIdentity(saved: { id: string; clientDraftKey: string; version: number }, requestClientDraftKey: string) {
    const owner = editorUserIdRef.current;
    if (!owner) return;
    const current = readOwnedUnsavedWorkForDraft({
      userId: owner,
      channel: props.channel,
      draftId: latest.current.draftId || saved.id,
      clientDraftKey: requestClientDraftKey,
      read: storage().read,
    }) || {
      userId: owner,
      channel: props.channel,
      hook: latest.current.hook,
      caption: latest.current.caption,
      body: latest.current.body,
      offerId: latest.current.offerId,
      clientDraftKey: requestClientDraftKey,
      draftId: latest.current.draftId || null,
      version,
      legacyUnknown: false,
    };
    const next = {
      ...current,
      clientDraftKey: current.clientDraftKey && current.clientDraftKey !== requestClientDraftKey && current.clientDraftKey !== saved.clientDraftKey
        ? current.clientDraftKey
        : saved.clientDraftKey,
      draftId: current.clientDraftKey && current.clientDraftKey !== requestClientDraftKey && current.clientDraftKey !== saved.clientDraftKey
        ? current.draftId
        : saved.id,
      version: current.clientDraftKey && current.clientDraftKey !== requestClientDraftKey && current.clientDraftKey !== saved.clientDraftKey
        ? current.version
        : saved.version,
    };
    writeOwnedUnsavedWork({ work: next, write: storage().write, read: storage().read });
  }

  async function copyText() {
    const text = [props.hook, props.caption, props.body].filter((part) => part.trim()).join("\n\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Your text is still here and has been copied.");
    } catch {
      setMessage("Copy failed. Your text is still here.");
    }
  }

  function startNewDraft() {
    if (accountLocked) return;
    const unsaved = userId
      ? listOwnedUnsavedWork({ userId, channel: props.channel, read: (key) => sessionStorage.getItem(key) }).length > 0
      : false;
    if (unsaved && !window.confirm("You have unsaved text. Start a new draft and leave the current text?")) return;
    if (userId) {
      clearOwnedUnsavedWork({
        userId,
        channel: props.channel,
        draftId: props.draftId || null,
        clientDraftKey: draftKey,
        read: storage().read,
        remove: storage().remove,
        write: storage().write,
      });
    }
    savedSnapshot.current = "";
    setExisting(false);
    setVersion(null);
    setConflict(false);
    setMessage("");
    setSavedHref("");
    setLocalKey(newDraftKey(props.channel));
    setLocalSession(newEditSessionId());
    saveSeq.current += 1;
    reconcileSeq.current += 1;
    pendingReconcile.current = null;
    conflictReload.current = null;
    setNeedsReconcile(false);
    props.onNewDraft?.();
  }

  function pendingBelongsToCurrent(pending: NonNullable<typeof pendingReconcile.current>) {
    const live = currentIdentity();
    if (!live.userId || pending.userId !== live.userId) return false;
    if (pending.channel !== live.channel || pending.editSessionId !== live.editSessionId) return false;
    if (pending.clientDraftKey !== live.clientDraftKey) return false;
    if (live.draftId && live.draftId !== pending.draftId) return false;
    return true;
  }

  function conflictReloadBelongs() {
    const held = conflictReload.current;
    if (!held) return false;
    const live = currentIdentity();
    if (!live.userId || held.userId !== live.userId) return false;
    if (held.channel !== live.channel || held.editSessionId !== live.editSessionId) return false;
    if (held.clientDraftKey !== live.clientDraftKey) return false;
    if (live.draftId && live.draftId !== held.draftId) return false;
    return true;
  }

  function reloadDraftId() {
    if (props.draftId) return props.draftId;
    const pending = pendingReconcile.current;
    if (pending && pendingBelongsToCurrent(pending)) return pending.draftId;
    if (conflictReloadBelongs() && conflictReload.current) return conflictReload.current.draftId;
    return "";
  }

  function reloadIdentityCurrent(requestSeq: number, requestIdentity: DraftEditIdentity, requestDraftId: string, requestSaveSeq: number, requestVersion: number | null) {
    const liveIdentity = currentIdentity();
    const liveVersion = latest.current.expectedVersion ?? version;
    const liveDraftId = liveIdentity.draftId || reloadDraftId();
    const requestBoundId = requestIdentity.draftId || requestDraftId;
    return editorAlive.current
      && !accountLockedRef.current
      && requestSeq === reloadSeq.current
      && requestSaveSeq === saveSeq.current
      && liveVersion === requestVersion
      && liveDraftId === requestDraftId
      && requestBoundId === requestDraftId
      && liveIdentity.userId === requestIdentity.userId
      && liveIdentity.channel === requestIdentity.channel
      && liveIdentity.clientDraftKey === requestIdentity.clientDraftKey
      && liveIdentity.editSessionId === requestIdentity.editSessionId
      && shouldAdvanceSavedVersion({
        requestSeq: requestSaveSeq,
        latestSeq: saveSeq.current,
        requestIdentity,
        currentIdentity: liveIdentity,
      });
  }

  function restorePendingCheck() {
    const pending = pendingReconcile.current;
    if (pending && pendingBelongsToCurrent(pending)) {
      setNeedsReconcile(true);
      setConflict(true);
      return;
    }
    if (conflictReloadBelongs()) setConflict(true);
  }

  function reloadStillCurrent(requestSeq: number, requestIdentity: DraftEditIdentity, requestSnapshot: string, requestDraftId: string, requestSaveSeq: number, requestVersion: number | null) {
    return reloadIdentityCurrent(requestSeq, requestIdentity, requestDraftId, requestSaveSeq, requestVersion)
      && draftSnapshotKey(latest.current) === requestSnapshot;
  }

  async function reloadSavedDraft() {
    const requestDraftId = reloadDraftId();
    if (!requestDraftId) return;
    const requestSeq = reloadSeq.current + 1;
    reloadSeq.current = requestSeq;
    reconcileSeq.current += 1;
    const requestIdentity = currentIdentity();
    const requestSnapshot = draftSnapshotKey(latest.current);
    const requestSaveSeq = saveSeq.current;
    const requestVersion = props.expectedVersion ?? version;
    const requestKey = requestIdentity.clientDraftKey;
    props.onReloadStart?.();
    const sessionUserId = await confirmEditorSession();
    if (!editorAlive.current || requestSeq !== reloadSeq.current) return;
    if (!sessionUserId || sessionUserId !== requestIdentity.userId) {
      restorePendingCheck();
      return;
    }
    if (!reloadIdentityCurrent(requestSeq, requestIdentity, requestDraftId, requestSaveSeq, requestVersion)) return;
    if (!reloadStillCurrent(requestSeq, requestIdentity, requestSnapshot, requestDraftId, requestSaveSeq, requestVersion)) {
      setMessage("Your newer text is still here. The saved draft was not loaded over it.");
      restorePendingCheck();
      return;
    }
    let payload: { drafts?: Array<Record<string, unknown>> } | null = null;
    try {
      const res = await fetch(`/api/dashboard/content-drafts?id=${encodeURIComponent(requestDraftId)}`, { cache: "no-store" });
      payload = await res.json().catch(() => null);
      if (!res.ok) payload = null;
    } catch {
      if (!reloadIdentityCurrent(requestSeq, requestIdentity, requestDraftId, requestSaveSeq, requestVersion)) return;
      if (!reloadStillCurrent(requestSeq, requestIdentity, requestSnapshot, requestDraftId, requestSaveSeq, requestVersion)) {
        setMessage("Your newer text is still here. The saved draft was not loaded over it.");
        restorePendingCheck();
        return;
      }
      setMessage("This draft could not be read. Your text is still here. You can try again.");
      restorePendingCheck();
      return;
    }
    const liveSession = await readSessionUserId();
    if (!editorAlive.current || !liveSession || liveSession !== requestIdentity.userId) {
      restorePendingCheck();
      return;
    }
    if (!reloadIdentityCurrent(requestSeq, requestIdentity, requestDraftId, requestSaveSeq, requestVersion)) return;
    if (!reloadStillCurrent(requestSeq, requestIdentity, requestSnapshot, requestDraftId, requestSaveSeq, requestVersion)) {
      setMessage("Your newer text is still here. The saved draft was not loaded over it.");
      restorePendingCheck();
      return;
    }
    const draft = Array.isArray(payload?.drafts) ? payload.drafts[0] : null;
    const draftKeyOnServer = String(draft?.client_draft_key || "");
    const draftChannel = String(draft?.channel || "");
    if (
      !draft
      || String(draft.id || "") !== requestDraftId
      || (draftKeyOnServer && draftKeyOnServer !== requestKey)
      || (draftChannel && draftChannel !== props.channel)
    ) {
      setMessage("This draft could not be read. Your text is still here. You can try again.");
      restorePendingCheck();
      return;
    }
    const loaded = {
      id: String(draft.id),
      client_draft_key: draftKeyOnServer || requestKey,
      version: typeof draft.version === "number" ? draft.version : 1,
      hook: String(draft.hook || ""),
      caption: String(draft.caption || ""),
      body: String(draft.body || ""),
      offer_id: (draft.offer_id as string | null) || null,
    };
    const loadedSnapshot = draftSnapshotKey({
      hook: loaded.hook,
      caption: loaded.caption,
      body: loaded.body,
      offerId: loaded.offer_id,
    });
    props.onReloadDraft?.(loaded);
    setExisting(true);
    setVersion(loaded.version);
    setConflict(false);
    pendingReconcile.current = null;
    conflictReload.current = null;
    setNeedsReconcile(false);
    savedSnapshot.current = loadedSnapshot;
    window.dispatchEvent(new Event("autoaffi-drafts-changed"));
    if (liveSession) {
      writeLocalIdentity(
        { id: loaded.id, clientDraftKey: loaded.client_draft_key, version: loaded.version },
        requestKey
      );
      clearOwnedUnsavedWork({
        userId: liveSession,
        channel: props.channel,
        draftId: loaded.id,
        clientDraftKey: loaded.client_draft_key,
        expectedSnapshot: requestSnapshot,
        snapshotOf: (work) => draftSnapshotKey(work),
        read: storage().read,
        remove: storage().remove,
        write: storage().write,
      });
    }
    setMessage("The saved draft is open again.");
  }

  async function save(asCopy = false, replaceConfirmed = false) {
    if (saving || saveLock.current || accountLocked) return;
    saveLock.current = true;
    try {
      await saveUnlocked(asCopy, replaceConfirmed);
    } finally {
      saveLock.current = false;
    }
  }

  async function reconcileSavedDraft() {
    const pending = pendingReconcile.current;
    if (!pending || accountLocked) return false;
    if (!pendingBelongsToCurrent(pending)) return false;
    const request = reconcileSeq.current + 1;
    reconcileSeq.current = request;
    const sessionUserId = await confirmEditorSession();
    if (!editorAlive.current || request !== reconcileSeq.current || !pendingBelongsToCurrent(pending)) return false;
    if (!sessionUserId) {
      setMessage("The draft may already be saved, but the account could not be confirmed. Your text is still here. Check the saved draft before saving again.");
      return false;
    }
    if (sessionUserId !== pending.userId) {
      reloadSeq.current += 1;
      saveSeq.current += 1;
      setAccountLocked(true);
      setMessage("This editor belongs to the account that opened it. Log in as that account to save.");
      return false;
    }
    let draft: Record<string, unknown> | null = null;
    try {
      const res = await fetch(`/api/dashboard/content-drafts?id=${encodeURIComponent(pending.draftId)}`, { cache: "no-store" });
      const payload = await res.json().catch(() => null);
      draft = Array.isArray(payload?.drafts) ? payload.drafts[0] : null;
      if (!res.ok) draft = null;
    } catch {
      draft = null;
    }
    const liveSession = await readSessionUserId();
    if (!editorAlive.current || request !== reconcileSeq.current || !pendingBelongsToCurrent(pending)) return false;
    if (!liveSession) {
      setMessage("The draft may already be saved, but the account could not be confirmed. Your text is still here. Check the saved draft before saving again.");
      return false;
    }
    if (liveSession !== pending.userId) {
      reloadSeq.current += 1;
      saveSeq.current += 1;
      setAccountLocked(true);
      setMessage("This editor belongs to the account that opened it. Log in as that account to save.");
      return false;
    }
    if (!draft || String(draft.id || "") !== pending.draftId) {
      setMessage("The saved draft could not be checked. Your text is still here. Check the saved draft before saving again.");
      return false;
    }
    const serverVersion = typeof draft.version === "number" ? draft.version : null;
    const sameSavedContent =
      String(draft.hook || "") === pending.hook &&
      String(draft.caption || "") === pending.caption &&
      String(draft.body || "") === pending.body &&
      ((draft.offer_id as string | null) || null) === pending.offerId;
    const currentSnapshot = draftSnapshotKey(latest.current);
    const showingSavedContent = currentSnapshot === pending.snapshot;
    if (serverVersion === pending.version && sameSavedContent) {
      pendingReconcile.current = null;
      setNeedsReconcile(false);
      setExisting(true);
      setVersion(serverVersion);
      setConflict(false);
      const savedDraft = {
        id: pending.draftId,
        client_draft_key: String(draft.client_draft_key || pending.clientDraftKey),
        version: serverVersion,
      };
      window.dispatchEvent(new Event("autoaffi-drafts-changed"));
      writeLocalIdentity(
        { id: savedDraft.id, clientDraftKey: savedDraft.client_draft_key, version: savedDraft.version },
        pending.clientDraftKey
      );
      savedSnapshot.current = pending.snapshot;
      if (!showingSavedContent) {
        props.onDraftIdentity?.(savedDraft);
        if (sessionUserId) {
          writeOwnedUnsavedWork({
            work: {
              userId: sessionUserId,
              channel: props.channel,
              hook: latest.current.hook,
              caption: latest.current.caption,
              body: latest.current.body,
              offerId: latest.current.offerId,
              clientDraftKey: savedDraft.client_draft_key,
              draftId: savedDraft.id,
              version: serverVersion,
            },
            write: storage().write,
            read: storage().read,
          });
        }
        setMessage("Your earlier version is saved. Save your latest changes.");
        return true;
      }
      props.onSaved?.(savedDraft);
      savedSnapshot.current = pending.snapshot;
      if (sessionUserId) {
        clearOwnedUnsavedWork({
          userId: sessionUserId,
          channel: props.channel,
          draftId: savedDraft.id,
          clientDraftKey: savedDraft.client_draft_key,
          expectedSnapshot: pending.snapshot,
          snapshotOf: (work) => draftSnapshotKey(work),
          read: storage().read,
          remove: storage().remove,
          write: storage().write,
        });
      }
      setMessage("Saved to My drafts");
      return true;
    }
    if (typeof serverVersion === "number" && serverVersion !== pending.version) {
      conflictReload.current = {
        userId: pending.userId,
        channel: pending.channel,
        editSessionId: pending.editSessionId,
        draftId: pending.draftId,
        clientDraftKey: pending.clientDraftKey,
      };
      pendingReconcile.current = null;
      setNeedsReconcile(false);
      setConflict(true);
      props.onConflictVersion?.(serverVersion);
      setMessage("This draft changed in another tab. Your text is still here. Reload the saved draft or save a separate copy.");
      return false;
    }
    pendingReconcile.current = null;
    setNeedsReconcile(false);
    setMessage("The earlier save was not found. Your text is still here. You can save again.");
    return false;
  }

  async function saveUnlocked(asCopy = false, replaceConfirmed = false) {
    if (saving || accountLocked) return;
    if (pendingReconcile.current && !asCopy) {
      if (pendingBelongsToCurrent(pendingReconcile.current)) {
        await reconcileSavedDraft();
        return;
      }
      pendingReconcile.current = null;
      setNeedsReconcile(false);
    }
    reconcileSeq.current += 1;
    if (!asCopy && saveBlockedByConflict && !replaceConfirmed) {
      setConflict(true);
      setMessage("The saved draft is newer. Reload it, save a separate copy, or confirm a replacement. Your local text is still here.");
      return;
    }
    const sessionUserId = await confirmEditorSession();
    if (!sessionUserId) return;
    if (props.offerSaveBlocked) {
      setMessage(props.offerSaveMessage || "The product choice is not ready to save. Your text is still here.");
      return;
    }
    const customerText = Boolean(props.hook.trim() || props.caption.trim() || props.body.trim());
    if (!customerText || (!props.customerEdited && !props.customerChoseHook && !props.draftId && !props.caption.trim() && !props.body.trim())) {
      setMessage("Write or choose your own text before saving. The unused suggestion was not saved.");
      return;
    }
    const requestSeq = saveSeq.current + 1;
    saveSeq.current = requestSeq;
    const storedCopy = asCopy ? readPendingCopy(sessionUserId, props.channel, props.draftId || null) : null;
    const resumeUnclearCopy = Boolean(storedCopy && !storedCopy.identifiedConflict);
    const copyAttempt: PendingCopyAttempt | null = asCopy
      ? resumeUnclearCopy && storedCopy
        ? storedCopy
        : {
            userId: sessionUserId,
            channel: props.channel,
            originDraftId: props.draftId || "",
            copyKey: newDraftKey(props.channel),
            hook: props.hook,
            caption: props.caption,
            body: props.body,
            offerId: props.offerId,
            snapshot: draftSnapshotKey(props),
          }
      : null;
    if (asCopy && storedCopy?.identifiedConflict) {
      clearPendingCopy(sessionUserId, props.channel, props.draftId || null, storedCopy.copyKey);
      setIdentifiedCopyConflict(false);
    }
    if (copyAttempt && props.draftId) writePendingCopy(copyAttempt);
    const requestSnapshot = copyAttempt ? copyAttempt.snapshot : draftSnapshotKey(props);
    const requestKey = copyAttempt ? copyAttempt.copyKey : draftKey;
    if (copyAttempt) {
      pendingCopyKey.current = copyAttempt.copyKey;
      pendingCopySnapshot.current = copyAttempt.snapshot;
    }
    const requestHook = copyAttempt ? copyAttempt.hook : props.hook;
    const requestCaption = copyAttempt ? copyAttempt.caption : props.caption;
    const requestBody = copyAttempt ? copyAttempt.body : props.body;
    const requestOfferId = copyAttempt ? copyAttempt.offerId : props.offerId;
    const requestIdentity: DraftEditIdentity = {
      userId: editorUserIdRef.current,
      channel: props.channel,
      clientDraftKey: requestKey,
      draftId: asCopy ? null : props.draftId || null,
      editSessionId,
    };
    const requestVersion = asCopy
      ? null
      : replaceConfirmed
        ? conflictSaveVersion({
            localVersion: existing ? version : null,
            savedVersion: props.savedServerVersion ?? null,
            replaceConfirmed: true,
          })
        : existing
          ? version
          : null;
    setSaving(true);
    setMessage("");
    setSavedHref("");
    if (!replaceConfirmed && !asCopy && !conflictOpen) setConflict(false);
    try {
      const res = await fetch("/api/dashboard/content-drafts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          editorUserId: editorUserIdRef.current,
          clientDraftKey: requestKey,
          channel: props.channel,
          hook: requestHook,
          caption: requestCaption,
          body: requestBody,
          offerId: requestOfferId,
          expectedVersion: requestVersion,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!editorAlive.current || accountLockedRef.current) return;
      const liveSession = await readSessionUserId();
      if (!editorAlive.current || accountLockedRef.current) return;
      if (!liveSession || liveSession !== requestIdentity.userId) {
        if (liveSession && liveSession !== requestIdentity.userId) {
          reloadSeq.current += 1;
          saveSeq.current += 1;
          setAccountLocked(true);
          setMessage("This editor belongs to the account that opened it. Log in as that account to save.");
          return;
        }
        if (res.ok && payload?.saved === true && payload?.draft?.id && !asCopy) {
          const liveIdentity = currentIdentity();
          const stillThisEdit =
            liveIdentity.userId === requestIdentity.userId &&
            liveIdentity.channel === requestIdentity.channel &&
            liveIdentity.editSessionId === requestIdentity.editSessionId &&
            liveIdentity.clientDraftKey === requestIdentity.clientDraftKey &&
            (!liveIdentity.draftId || liveIdentity.draftId === String(payload.draft.id) || liveIdentity.draftId === requestIdentity.draftId);
          if (!stillThisEdit || requestSeq !== saveSeq.current) return;
          pendingReconcile.current = {
            userId: String(requestIdentity.userId || ""),
            channel: requestIdentity.channel,
            editSessionId: requestIdentity.editSessionId,
            draftId: String(payload.draft.id),
            clientDraftKey: String(payload.draft.client_draft_key || requestKey),
            requestSeq,
            version: typeof payload.draft.version === "number" ? payload.draft.version : 1,
            snapshot: requestSnapshot,
            hook: requestHook,
            caption: requestCaption,
            body: requestBody,
            offerId: requestOfferId,
          };
          setNeedsReconcile(true);
          setConflict(true);
          setMessage("The draft may already be saved, but the account could not be confirmed. Your text is still here. Check the saved draft before saving again.");
          return;
        }
        setMessage("The account could not be confirmed. Your text is still here.");
        return;
      }
      const currentSnapshot = draftSnapshotKey(latest.current);
      const liveIdentity = currentIdentity();
      const sameDraft = shouldAdvanceSavedVersion({
        requestSeq,
        latestSeq: saveSeq.current,
        requestIdentity: asCopy ? { ...requestIdentity, clientDraftKey: liveIdentity.clientDraftKey, draftId: liveIdentity.draftId } : requestIdentity,
        currentIdentity: liveIdentity,
      });
      if (!sameDraft && !asCopy) {
        return;
      }
      if (asCopy && liveIdentity.editSessionId !== requestIdentity.editSessionId) {
        return;
      }
      if (payload?.error === "EDITOR_SESSION_MISMATCH") {
        setAccountLocked(true);
        setMessage("This editor belongs to the account that opened it. Nothing was saved.");
        return;
      }
      if (payload?.draft?.client_draft_key && payload.draft.client_draft_key !== requestKey) {
        setMessage("The save reply belonged to another draft. Your text is still here.");
        return;
      }
      if (res.status === 401) {
        setMessage("Log in to save this draft. Your text is still here.");
        return;
      }
      if (res.status === 409 && asCopy && payload?.draft?.id && payload.draft.client_draft_key === requestKey) {
        const savedDraft = {
          id: String(payload.draft.id),
          client_draft_key: String(payload.draft.client_draft_key),
          version: typeof payload.draft.version === "number" ? payload.draft.version : 1,
        };
        const firstAttempt = copyAttempt || readPendingCopy(sessionUserId, props.channel, props.draftId || null);
        if (!firstAttempt || !copyContentMatches(payload.draft, firstAttempt)) {
          if (firstAttempt) writePendingCopy({ ...firstAttempt, copyDraftId: savedDraft.id, identifiedConflict: true });
          setIdentifiedCopyConflict(true);
          setConflict(true);
          props.onConflictVersion?.(savedDraft.version);
          props.onCopyConflict?.(savedDraft);
          setMessage("The separate copy changed after it was saved. Your text is still here. Save this text as a new separate copy, reload the saved copy, or confirm a replacement. The newer copy was not replaced.");
          return;
        }
        pendingCopyKey.current = null;
        clearPendingCopy(sessionUserId, props.channel, props.draftId || null);
        setConflict(false);
        setExisting(true);
        setVersion(savedDraft.version);
        setLocalKey(savedDraft.client_draft_key);
        props.onSaved?.(savedDraft);
        if (userId && currentSnapshot !== firstAttempt.snapshot) {
          writeOwnedUnsavedWork({
            work: {
              userId,
              channel: props.channel,
              hook: latest.current.hook,
              caption: latest.current.caption,
              body: latest.current.body,
              offerId: latest.current.offerId,
              clientDraftKey: savedDraft.client_draft_key,
              draftId: savedDraft.id,
              version: savedDraft.version,
            },
            write: storage().write,
            read: storage().read,
          });
          setMessage("The separate copy is saved. Your newer text is still here and is not saved yet.");
          return;
        }
        setMessage("The separate copy is saved. This editor now follows that copy.");
        return;
      }
      if (res.status === 409) {
        setConflict(true);
        let serverVersion = typeof payload?.draft?.version === "number" ? payload.draft.version : null;
        if (serverVersion === null && latest.current.draftId) {
          const current = await fetch(`/api/dashboard/content-drafts?id=${encodeURIComponent(latest.current.draftId)}`, { cache: "no-store" });
          const currentBody = await current.json().catch(() => null);
          const draft = Array.isArray(currentBody?.drafts) ? currentBody.drafts[0] : currentBody?.draft;
          if (typeof draft?.version === "number") serverVersion = draft.version;
        }
        if (typeof serverVersion === "number") latest.current.onConflictVersion?.(serverVersion);
        setMessage("This draft changed in another tab. Your text is still here. Reload the saved draft or save a separate copy.");
        return;
      }
      if (!res.ok || payload?.saved !== true || !payload?.draft?.id) {
        if (replaceConfirmed || asCopy) setConflict(true);
        setMessage(asCopy ? "The copy result is unclear. Your text is still here. You can try the same copy again." : "We couldn’t save your draft. Your text is still here.");
        return;
      }
      const nextVersion = typeof payload.draft.version === "number" ? payload.draft.version : version;
      const savedDraft = {
        id: String(payload.draft.id),
        client_draft_key: String(payload.draft.client_draft_key || requestKey),
        version: typeof nextVersion === "number" ? nextVersion : 1,
      };
      const fullyAccepted = shouldAcceptDraftResponse({
        requestSeq,
        latestSeq: saveSeq.current,
        requestSnapshot,
        currentSnapshot,
        requestIdentity: asCopy ? { ...requestIdentity, clientDraftKey: liveIdentity.clientDraftKey } : requestIdentity,
        currentIdentity: liveIdentity,
      });
      if (asCopy && copyAttempt && !copyContentMatches(payload.draft, copyAttempt)) {
        writePendingCopy({ ...copyAttempt, copyDraftId: savedDraft.id, identifiedConflict: true });
        setIdentifiedCopyConflict(true);
        setConflict(true);
        props.onConflictVersion?.(savedDraft.version);
        props.onCopyConflict?.(savedDraft);
        setMessage("The separate copy changed after it was saved. Your text is still here. Save this text as a new separate copy, reload the saved copy, or confirm a replacement. The newer copy was not replaced.");
        return;
      }
      setExisting(true);
      setVersion(typeof nextVersion === "number" ? nextVersion : version);
      setConflict(false);
      if (asCopy) {
        setLocalKey(savedDraft.client_draft_key);
        pendingCopyKey.current = null;
        pendingCopySnapshot.current = "";
        clearPendingCopy(sessionUserId, props.channel, props.draftId || null, copyAttempt?.copyKey);
      }
      if (!asCopy) clearPendingCopy(sessionUserId, props.channel, props.draftId || null);
      props.onSaved?.(savedDraft);
      window.dispatchEvent(new Event("autoaffi-drafts-changed"));
      if (!asCopy) {
        writeLocalIdentity(
          { id: savedDraft.id, clientDraftKey: savedDraft.client_draft_key, version: savedDraft.version },
          requestKey
        );
      }
      if (!fullyAccepted && !asCopy) {
        setMessage("Your newer text is still here and is not saved yet.");
        return;
      }
      if (asCopy && userId) {
        clearOwnedUnsavedWork({
          userId,
          channel: props.channel,
          draftId: props.draftId || null,
          clientDraftKey: draftKey,
          read: storage().read,
          remove: storage().remove,
          write: storage().write,
        });
      }
      if (asCopy && currentSnapshot !== requestSnapshot) {
        if (userId) {
          writeOwnedUnsavedWork({
            work: {
              userId,
              channel: props.channel,
              hook: latest.current.hook,
              caption: latest.current.caption,
              body: latest.current.body,
              offerId: latest.current.offerId,
              clientDraftKey: savedDraft.client_draft_key,
              draftId: savedDraft.id,
              version: savedDraft.version,
            },
            write: storage().write,
            read: storage().read,
          });
        }
        setMessage("The separate copy is saved. Your newer text is still here and is not saved yet.");
        return;
      }
      savedSnapshot.current = requestSnapshot;
      if (userId) {
        clearOwnedUnsavedWork({
          userId,
          channel: props.channel,
          draftId: savedDraft.id,
          clientDraftKey: savedDraft.client_draft_key,
          expectedSnapshot: asCopy ? undefined : requestSnapshot,
          snapshotOf: (work) => draftSnapshotKey(work),
          read: storage().read,
          remove: storage().remove,
          write: storage().write,
        });
        if (asCopy) {
          clearOwnedUnsavedWork({
            userId,
            channel: props.channel,
            draftId: props.draftId || null,
            clientDraftKey: draftKey,
            read: storage().read,
            remove: storage().remove,
            write: storage().write,
          });
        }
      }
      const href = `/login/dashboard/content-optimizer/${props.channel === "reels" ? "reels" : "posts"}?draft=${encodeURIComponent(payload.draft.id)}`;
      setSavedHref(href);
      setMessage(
        asCopy
          ? "The separate copy is saved. This editor now follows that copy."
          : payload?.draft?.offer_state === "missing"
            ? "Saved to My drafts. The offer is no longer available. Any kept link belongs only to that same offer and is not shown as verified."
            : "Saved to My drafts"
      );
    } catch {
      const liveIdentity = currentIdentity();
      if (asCopy) {
        if (liveIdentity.editSessionId !== requestIdentity.editSessionId) return;
      } else if (!shouldAdvanceSavedVersion({
        requestSeq,
        latestSeq: saveSeq.current,
        requestIdentity,
        currentIdentity: liveIdentity,
      })) {
        return;
      }
      if (replaceConfirmed || asCopy) setConflict(true);
      setMessage(asCopy ? "The copy result is unclear. Your text is still here. You can try the same copy again." : "We couldn’t save your draft. Your text is still here.");
    } finally {
      setSaving(false);
    }
  }

  function replaceSavedVersion() {
    if (accountLocked || saving) return;
    const confirmed = window.confirm("Replace the newer saved version with this local text? The other saved edit will be overwritten.");
    if (!confirmed) return;
    reloadSeq.current += 1;
    saveSeq.current += 1;
    void save(false, true);
  }

  const help =
    props.channel === "reels"
      ? "Save your script and product for later. This won’t create a video."
      : "Save your work in My drafts and finish it later. Nothing will be published.";

  return (
    <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950/50 p-3">
      <p className="mb-3 text-xs leading-5 text-slate-300">{help}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || accountLocked || (saveBlockedByConflict && !needsReconcile)}
          className="rounded-full bg-yellow-400 px-4 py-2 text-sm font-semibold text-slate-900 disabled:opacity-60"
        >
          {saving ? "Saving…" : existing ? "Save changes" : "Save for later"}
        </button>
        <button
          type="button"
          onClick={startNewDraft}
          disabled={accountLocked}
          className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200 disabled:opacity-60"
        >
          New draft
        </button>
        <a
          href="#my-drafts"
          className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200"
        >
          My drafts
        </a>
      </div>
      {message ? <p className="mt-2 text-xs text-slate-300">{message}</p> : null}
      {conflictOpen ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={accountLocked} onClick={() => void reloadSavedDraft()} className="text-xs font-semibold text-yellow-300 disabled:opacity-60">
            Reload saved draft
          </button>
          <button type="button" disabled={accountLocked} onClick={() => void save(true)} className="text-xs font-semibold text-yellow-300 disabled:opacity-60">
            {identifiedCopyConflict ? "Save this text as a new separate copy" : "Save as a separate copy"}
          </button>
          <button type="button" disabled={accountLocked || saving} onClick={replaceSavedVersion} className="text-xs font-semibold text-yellow-300 disabled:opacity-60">
            Replace the newer saved version
          </button>
          {needsReconcile ? (
            <button type="button" disabled={accountLocked || saving} onClick={() => void reconcileSavedDraft()} className="text-xs font-semibold text-yellow-300 disabled:opacity-60">
              Check saved draft
            </button>
          ) : null}
        </div>
      ) : null}
      {savedHref ? (
        <a href={savedHref} className="mt-2 inline-block text-xs font-semibold text-yellow-300">
          Open this saved draft
        </a>
      ) : null}
      {message.startsWith("We couldn’t") || message.startsWith("Log in") || message.startsWith("This draft") || message.startsWith("This editor") || message.startsWith("Copy failed") || message.startsWith("The saved draft is newer") || message.startsWith("The draft may already") || message.startsWith("The account could not") || message.startsWith("The saved draft could not") || message.startsWith("The earlier save") ? (
        <button type="button" disabled={accountLocked} onClick={() => void copyText()} className="mt-2 block text-xs font-semibold text-yellow-300 disabled:opacity-60">
          Copy text
        </button>
      ) : null}
    </div>
  );
}
