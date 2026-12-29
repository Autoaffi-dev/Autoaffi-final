"use client";

import { useEffect, useRef, useState } from "react";
import { draftListTitle } from "@/lib/dashboard/draftSaveState";
import { draftListRequest, nextDraftListOffset, shouldApplyDraftListResponse } from "@/lib/dashboard/draftListQuery";
import { listOwnedUnsavedWork, readSessionUserId } from "@/lib/dashboard/unsavedWork";

type DraftRow = {
  id: string;
  channel: "posts" | "reels";
  hook: string;
  caption: string;
  body: string;
  updated_at: string;
  client_draft_key: string;
  offer_id: string | null;
  version?: number;
  offer_state?: string;
};

export default function MyDraftsList(props: {
  channel: "posts" | "reels";
  onContinue: (draft: DraftRow) => void;
}) {
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [message, setMessage] = useState("Reading My drafts.");
  const [reloadToken, setReloadToken] = useState(0);
  const [loadedOffset, setLoadedOffset] = useState(0);
  const [requestOffset, setRequestOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const generation = useRef(0);
  const sessionCheckSeq = useRef(0);
  const userIdRef = useRef<string | null>(null);
  const requestOffsetRef = useRef(0);
  requestOffsetRef.current = requestOffset;

  useEffect(() => {
    const applySession = (id: string | null, request: number) => {
      if (request !== sessionCheckSeq.current) return;
      if (userIdRef.current && id !== userIdRef.current) {
        generation.current += 1;
        setDrafts([]);
        setHasMore(false);
        setLoadedOffset(0);
        setRequestOffset(0);
        setMessage("My drafts belongs to the account that opened this page.");
      }
      userIdRef.current = id;
      setUserId(id);
    };
    const initial = sessionCheckSeq.current + 1;
    sessionCheckSeq.current = initial;
    void readSessionUserId().then((id) => applySession(id, initial));
    const onFocus = () => {
      const request = sessionCheckSeq.current + 1;
      sessionCheckSeq.current = request;
      void readSessionUserId().then((id) => applySession(id, request));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    const refresh = () => {
      generation.current += 1;
      setLoadedOffset(0);
      setRequestOffset(0);
      setReloadToken((value) => value + 1);
    };
    window.addEventListener("autoaffi-drafts-changed", refresh);
    return () => window.removeEventListener("autoaffi-drafts-changed", refresh);
  }, []);

  useEffect(() => {
    const requestGeneration = generation.current;
    const pageOffset = requestOffset;
    const requestUserId = userIdRef.current;
    const requestChannel = props.channel;
    setLoadingMore(pageOffset > 0);
    fetch(draftListRequest({ channel: props.channel, limit: 50, offset: pageOffset }), { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!shouldApplyDraftListResponse({
          requestUserId,
          currentUserId: userIdRef.current,
          requestChannel,
          currentChannel: props.channel,
          requestGeneration,
          currentGeneration: generation.current,
          requestOffset: pageOffset,
          currentOffset: requestOffsetRef.current,
        })) {
          return;
        }
        if (res.status === 401) {
          setMessage("Log in to open My drafts.");
          setDrafts([]);
          setHasMore(false);
          return;
        }
        if (!res.ok || !Array.isArray(body?.drafts)) {
          setMessage(body?.error === "DRAFT_STORAGE_UNAVAILABLE"
            ? "My drafts is not available yet. Nothing already written has been removed."
            : "My drafts could not be read.");
          if (pageOffset === 0) setDrafts([]);
          setHasMore(pageOffset > 0 || loadedOffset > 0);
          return;
        }
        const rows = body.drafts as DraftRow[];
        setDrafts((current) => (pageOffset === 0 ? rows : [...current, ...rows]));
        const total = typeof body.count === "number" ? body.count : pageOffset + rows.length;
        setLoadedOffset(pageOffset);
        setHasMore(nextDraftListOffset({ currentOffset: pageOffset, pageSize: rows.length, pageOk: true }) < total);
        setMessage(pageOffset === 0 && rows.length === 0 ? "No saved drafts yet." : "");
      })
      .catch(() => {
        if (requestGeneration !== generation.current) return;
        setMessage("My drafts could not be read.");
        if (pageOffset === 0) setDrafts([]);
        setHasMore(pageOffset > 0 || loadedOffset > 0);
      })
      .finally(() => setLoadingMore(false));
  }, [props.channel, reloadToken, requestOffset, userId]);

  function continueEditing(draft: DraftRow) {
    const unsaved = userId
      ? listOwnedUnsavedWork({ userId, channel: props.channel, read: (key) => sessionStorage.getItem(key) }).length > 0
      : false;
    if (unsaved && !window.confirm("You have unsaved text. Open this draft and leave the current text?")) {
      return;
    }
    props.onContinue(draft);
  }

  return (
    <section id="my-drafts" className="mt-4 rounded-xl border border-slate-700 bg-slate-950/50 p-3">
      <h2 className="text-sm font-semibold text-yellow-300">My drafts</h2>
      <p className="mt-1 text-xs text-slate-400">Saved work for this account. Opening a draft does not publish it.</p>
      {message ? <p className="mt-2 text-xs text-slate-300">{message}</p> : null}
      <ul className="mt-3 space-y-2">
        {drafts.map((draft) => (
          <li key={draft.id} className="rounded-lg border border-slate-800 p-3">
            <p className="text-sm text-slate-100">{draftListTitle(draft)}</p>
            <p className="mt-1 text-xs text-slate-400">
              {draft.channel === "reels" ? "Reel script" : "Post"} · {new Date(draft.updated_at).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" })}
            </p>
            <button
              type="button"
              onClick={() => continueEditing(draft)}
              className="mt-2 text-xs font-semibold text-yellow-300"
            >
              Continue editing
            </button>
          </li>
        ))}
      </ul>
      {hasMore ? (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => {
            if (loadingMore) return;
            const failed = requestOffset !== loadedOffset;
            setRequestOffset(failed ? requestOffset : nextDraftListOffset({ currentOffset: loadedOffset, pageSize: 50, pageOk: true }));
            if (failed) setReloadToken((value) => value + 1);
          }}
          className="mt-3 text-xs font-semibold text-yellow-300 disabled:opacity-60"
        >
          Load more
        </button>
      ) : null}
    </section>
  );
}
