"use client";

import { useEffect, useRef, useState } from "react";
import { workspaceAccountState } from "@/lib/dashboard/editorSession";

export default function BrandProfileFields() {
  const [niche, setNiche] = useState("");
  const [audience, setAudience] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [accountLocked, setAccountLocked] = useState(false);
  const saved = useRef({ niche: "", audience: "" });
  const edited = useRef(false);
  const nicheDirty = useRef(false);
  const audienceDirty = useRef(false);
  const readSeq = useRef(0);
  const editorUserId = useRef<string | null>(null);
  const latest = useRef({ niche: "", audience: "" });
  latest.current = { niche, audience };

  useEffect(() => {
    const seq = readSeq.current + 1;
    readSeq.current = seq;
    const readSession = () => fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => res.json())
      .then((body) => {
        const id = typeof body?.user?.id === "string" ? body.user.id : null;
        if (!editorUserId.current && id) editorUserId.current = id;
        const state = workspaceAccountState({ editorUserId: editorUserId.current, sessionUserId: id });
        setAccountLocked(state !== "ready");
        if (state !== "ready") setMessage("These preferences belong to the account that opened this page. Nothing was saved.");
      })
      .catch(() => undefined);
    void readSession();
    window.addEventListener("focus", readSession);
    fetch("/api/profile-connect/brand/get", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (seq !== readSeq.current) return;
        const sessionUserId = await fetch("/api/auth/session", { cache: "no-store" }).then((sessionRes) => sessionRes.json()).then((sessionBody) => typeof sessionBody?.user?.id === "string" ? sessionBody.user.id : null).catch(() => null);
        if (workspaceAccountState({ editorUserId: editorUserId.current, sessionUserId }) !== "ready") {
          setAccountLocked(true);
          setMessage("These preferences belong to the account that opened this page. Nothing was saved.");
          return;
        }
        if (res.status === 401) {
          setMessage("Log in to read these preferences.");
          return;
        }
        if (!res.ok) {
          setMessage("These preferences could not be read. Nothing is treated as empty.");
          return;
        }
        const nextNiche = body?.brand_profile?.niche || "";
        const nextAudience = body?.brand_profile?.audience || "";
        if (!nicheDirty.current) setNiche(nextNiche);
        if (!audienceDirty.current) setAudience(nextAudience);
        saved.current = { niche: nextNiche, audience: nextAudience };
        setUpdatedAt(body?.brand_profile?.updated_at || null);
        setLoaded(true);
      })
      .catch(() => setMessage("These preferences could not be read. Nothing is treated as empty."));
    return () => window.removeEventListener("focus", readSession);
  }, []);

  async function save(clear: "none" | "niche" | "audience" = "none") {
    if (saving) return;
    setSaving(true);
    setMessage("");
    const sessionBody = await fetch("/api/auth/session", { cache: "no-store" }).then((res) => res.json()).catch(() => null);
    const sessionUserId = typeof sessionBody?.user?.id === "string" ? sessionBody.user.id : null;
    if (workspaceAccountState({ editorUserId: editorUserId.current, sessionUserId }) !== "ready") {
      setAccountLocked(true);
      setSaving(false);
      setMessage("These preferences belong to the account that opened this page. Nothing was saved.");
      return;
    }
    const payload: Record<string, unknown> = { expectedUpdatedAt: updatedAt, editorUserId: editorUserId.current };
    const requestNiche = clear === "niche" ? "" : latest.current.niche;
    const requestAudience = clear === "audience" ? "" : latest.current.audience;
    if (clear === "niche") payload.niche = null;
    else if (clear === "none" && requestNiche !== saved.current.niche) payload.niche = requestNiche;
    if (clear === "audience") payload.audience = null;
    else if (clear === "none" && requestAudience !== saved.current.audience) payload.audience = requestAudience;
    if (clear === "niche") {
      nicheDirty.current = true;
      setNiche("");
    }
    if (clear === "audience") {
      audienceDirty.current = true;
      setAudience("");
    }
    try {
      const res = await fetch("/api/profile-connect/brand/save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (res.status === 401) {
        setMessage("Log in to save these preferences. Nothing was saved.");
        return;
      }
      if (body?.error === "EDITOR_SESSION_MISMATCH") {
        setAccountLocked(true);
        setMessage("These preferences belong to the account that opened this page. Nothing was saved.");
        return;
      }
      if (res.status === 409) {
        setUpdatedAt(body?.brand_profile?.updated_at || updatedAt);
        setMessage("This profile changed in another session. Your answers are still here. Save again to keep them.");
        return;
      }
      if (!res.ok || !body?.ok) {
        setMessage("We couldn’t save these preferences. Your answers are still here.");
        return;
      }
      const savedNiche = body.brand_profile?.niche || "";
      const savedAudience = body.brand_profile?.audience || "";
      saved.current = { niche: savedNiche, audience: savedAudience };
      setUpdatedAt(body.brand_profile?.updated_at || null);
      if (clear === "audience") {
        setAudience(savedAudience);
        audienceDirty.current = false;
        if (latest.current.niche !== savedNiche) {
          setNiche(latest.current.niche);
          nicheDirty.current = true;
        }
      } else if (clear === "niche") {
        setNiche(savedNiche);
        nicheDirty.current = false;
        if (latest.current.audience !== savedAudience) {
          setAudience(latest.current.audience);
          audienceDirty.current = true;
        }
      } else {
        if (!nicheDirty.current || latest.current.niche === requestNiche) {
          setNiche(savedNiche);
          nicheDirty.current = latest.current.niche !== savedNiche && latest.current.niche !== requestNiche;
        }
        if (!audienceDirty.current || latest.current.audience === requestAudience) {
          setAudience(savedAudience);
          audienceDirty.current = latest.current.audience !== savedAudience && latest.current.audience !== requestAudience;
        }
      }
      if (latest.current.niche !== requestNiche) {
        setNiche(latest.current.niche);
        nicheDirty.current = true;
      }
      if (latest.current.audience !== requestAudience) {
        setAudience(latest.current.audience);
        audienceDirty.current = true;
      }
      edited.current = nicheDirty.current || audienceDirty.current;
      setMessage(edited.current ? "Preferences saved. Your newer answers are still here." : "Preferences saved.");
    } catch {
      setMessage("We couldn’t save these preferences. Your answers are still here.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-3xl border border-yellow-400/20 bg-slate-900/70 p-5">
      <h2 className="text-xl font-semibold text-white">Content preferences</h2>
      <p className="mt-2 text-sm text-slate-300">
        Autoaffi uses your main topic and audience to suggest content ideas and to match Viral Heads-Up and Smart Suggestions.
        You can change either answer anytime. Saving does not rewrite drafts, change an offer, or send anything.
      </p>
      {!loaded && !message ? <p className="mt-2 text-xs text-slate-400">Reading saved preferences.</p> : null}
      <label className="mt-4 block text-sm text-slate-200">
        What do you create content about? (optional)
        <input
          value={accountLocked ? "" : niche}
          disabled={accountLocked}
          onChange={(e) => {
            if (accountLocked) return;
            edited.current = true;
            nicheDirty.current = true;
            setNiche(e.target.value);
          }}
          placeholder="For example, home workouts"
          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
        />
      </label>
      <p className="mt-1 text-xs text-slate-400">Your main topic is sometimes called your niche. For example, home workouts.</p>
      <label className="mt-3 block text-sm text-slate-200">
        Who do you want to reach? (optional)
        <input
          value={accountLocked ? "" : audience}
          disabled={accountLocked}
          onChange={(e) => {
            if (accountLocked) return;
            edited.current = true;
            audienceDirty.current = true;
            setAudience(e.target.value);
          }}
          placeholder="Busy parents who want to exercise at home."
          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
        />
      </label>
      <details className="mt-4 rounded-xl border border-slate-700 p-3">
        <summary className="cursor-pointer text-sm font-semibold text-yellow-300">See an example</summary>
        <p className="mt-2 text-xs leading-5 text-slate-300">
          Illustrative example, not a recommendation calculated from this account.
          A general line such as “Workout tips” can become “Three 10-minute workouts for busy parents”
          when the topic is home workouts. A garden topic can become “One winter watering check for balcony plants”.
        </p>
      </details>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={saving || accountLocked} onClick={() => void save("none")} className="rounded-full bg-yellow-400 px-4 py-2 text-sm font-semibold text-slate-900 disabled:opacity-60">
          Save preferences
        </button>
        <button type="button" disabled={saving || accountLocked} onClick={() => void save("niche")} className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200">
          Clear topic
        </button>
        <button type="button" disabled={saving || accountLocked} onClick={() => void save("audience")} className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200">
          Clear audience
        </button>
      </div>
      {message ? <p className="mt-2 text-xs text-slate-300">{message}</p> : null}
    </section>
  );
}
