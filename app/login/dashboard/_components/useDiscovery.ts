"use client";

import { useEffect, useRef, useState } from "react";
import { DiscoveryAccessError, DiscoveryConflictError, readDiscovery, updateDiscovery, type DiscoveryFeed, type DiscoveryAction } from "@/lib/catalog/discoveryClient";

type LiveAccount = { ok: true; id: string | null } | { ok: false };

async function readLiveAccount(): Promise<LiveAccount> {
  try {
    const res = await fetch("/api/auth/session", { cache: "no-store" });
    if (res.status === 401) return { ok: true, id: null };
    if (!res.ok) return { ok: false };
    const body = await res.json().catch(() => null);
    if (!body || typeof body !== "object") return { ok: false };
    const id = (body as { user?: { id?: unknown } }).user?.id;
    return { ok: true, id: typeof id === "string" && id.trim() ? id.trim() : null };
  } catch {
    return { ok: false };
  }
}

export function useDiscovery<S extends "suggestions" | "viral">(surface: S) {
  const [feed, setFeed] = useState<DiscoveryFeed<S> | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [shielded, setShielded] = useState(true);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [accountEpoch, setAccountEpoch] = useState(0);
  const lock = useRef(false);
  const lockGen = useRef(0);
  const seq = useRef(0);
  const readGen = useRef(0);
  const bound = useRef<string | null>(null);
  const ready = useRef(false);
  const hidden = useRef(new Set<string>());
  const hiddenAccount = useRef<string | null>(null);

  function hiddenFor(account: string) {
    if (hiddenAccount.current !== account) {
      hidden.current = new Set();
      hiddenAccount.current = account;
    }
    return hidden.current;
  }

  function rememberHide(account: string, itemId: string) {
    if (hiddenAccount.current !== account) return;
    hidden.current.add(itemId);
  }

  function clearProtected(nextError: string) {
    hidden.current = new Set();
    hiddenAccount.current = null;
    bound.current = null;
    ready.current = false;
    setAccountId(null);
    setFeed(null);
    setNotice("");
    setError(nextError);
    setBusy(false);
    setShielded(false);
    lock.current = false;
    lockGen.current += 1;
    setAccountEpoch((value) => value + 1);
  }

  function keepForRetry(message: string) {
    setFeed(null);
    setNotice("");
    setError(message);
    setBusy(false);
    setShielded(true);
    lock.current = false;
  }

  async function loadForSession(sessionUserId: string, request: number) {
    const read = ++readGen.current;
    hiddenFor(sessionUserId);
    try {
      const result = await readDiscovery(surface, new AbortController().signal);
      const live = await readLiveAccount();
      if (request !== seq.current || read !== readGen.current) return;
      if (!live.ok) {
        keepForRetry("Could not verify this account. Try again.");
        return;
      }
      if (live.id !== sessionUserId || result.userId !== sessionUserId) {
        clearProtected(live.id ? "" : "Log in to continue.");
        if (live.id) void verify("start");
        return;
      }
      const items = result.items.filter((item) => !(hiddenAccount.current === sessionUserId && hidden.current.has(item.id)));
      bound.current = sessionUserId;
      ready.current = true;
      setAccountId(sessionUserId);
      setFeed({ ...result, items });
      setError("");
      setShielded(false);
      setBusy(false);
      lock.current = false;
    } catch (e) {
      if (request !== seq.current || read !== readGen.current) return;
      if (e instanceof DiscoveryAccessError) {
        clearProtected(e.message);
        return;
      }
      keepForRetry("Could not load this list. Try again.");
    }
  }

  async function verify(reason: "start" | "focus") {
    const request = ++seq.current;
    readGen.current += 1;
    lockGen.current += 1;
    lock.current = true;
    setShielded(true);
    setBusy(true);
    setNotice("");
    const live = await readLiveAccount();
    if (request !== seq.current) return;
    if (!live.ok) {
      keepForRetry("Could not verify this account. Try again.");
      setShielded(true);
      return;
    }
    if (!live.id) {
      clearProtected("Log in to continue.");
      return;
    }
    if (bound.current && bound.current !== live.id) {
      clearProtected("");
      await loadForSession(live.id, request);
      return;
    }
    await loadForSession(live.id, request);
  }

  useEffect(() => {
    void verify("start");
    const onFocus = () => { void verify("focus"); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      seq.current += 1;
      readGen.current += 1;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [surface]);

  async function recheckAfterConflict(request: number, actionId: number, requestAccount: string) {
    const live = await readLiveAccount();
    if (actionId !== lockGen.current || request !== seq.current) return;
    if (!live.ok) {
      keepForRetry("Could not verify this account. Try again.");
      return;
    }
    if (live.id !== requestAccount) {
      clearProtected(live.id ? "" : "Log in to continue.");
      if (live.id) void verify("start");
      return;
    }
    setError("Could not confirm your choice. Try again.");
  }

  async function act(itemId: string, action: DiscoveryAction) {
    if (shielded || !feed || !bound.current || lock.current) return;
    const request = seq.current;
    const requestAccount = bound.current;
    const actionId = ++lockGen.current;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const live = await readLiveAccount();
      if (actionId !== lockGen.current || request !== seq.current) return;
      if (!live.ok) {
        keepForRetry("Could not verify this account. Try again.");
        return;
      }
      if (live.id !== requestAccount || feed.userId !== requestAccount) {
        clearProtected(live.id ? "" : "Log in to continue.");
        if (live.id) void verify("start");
        return;
      }
      await updateDiscovery(feed.source, itemId, action, requestAccount);
      const after = await readLiveAccount();
      const current = actionId === lockGen.current && request === seq.current;
      if (!current) {
        if (after.ok && after.id === requestAccount && bound.current === requestAccount && action !== "save") {
          rememberHide(requestAccount, itemId);
          setFeed((feedNow) => feedNow && feedNow.userId === requestAccount
            ? { ...feedNow, items: feedNow.items.filter((item) => item.id !== itemId) }
            : feedNow);
        }
        return;
      }
      if (!after.ok) {
        keepForRetry("Could not verify this account. Try again.");
        return;
      }
      if (after.id !== requestAccount) {
        clearProtected(after.id ? "" : "Log in to continue.");
        if (after.id) void verify("start");
        return;
      }
      if (bound.current && bound.current !== requestAccount) return;
      if (action !== "save") {
        rememberHide(requestAccount, itemId);
        setFeed((feedNow) => feedNow && feedNow.userId === requestAccount
          ? { ...feedNow, items: feedNow.items.filter((item) => item.id !== itemId) }
          : feedNow);
      }
      if (action === "hide") setNotice("Hidden for this account.");
      if (action === "save") setNotice("Saved in the local pilot. No external action was taken.");
      if (action === "report") setNotice("Report recorded in the local pilot.");
    } catch (e) {
      if (actionId !== lockGen.current || request !== seq.current) return;
      if (e instanceof DiscoveryConflictError) {
        await recheckAfterConflict(request, actionId, requestAccount);
        return;
      }
      if (e instanceof DiscoveryAccessError) clearProtected(e.message);
      else await recheckAfterConflict(request, actionId, requestAccount);
    } finally {
      if (actionId === lockGen.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  return { feed, error, busy, shielded: shielded || busy, act, notice, setNotice, accountId, accountEpoch };
}
