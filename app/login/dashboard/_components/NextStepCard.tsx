"use client";

import { useEffect, useState } from "react";
import type { NextStep } from "@/lib/dashboard/nextStep";
import { listOwnedUnsavedWork, readSessionUserId } from "@/lib/dashboard/unsavedWork";

function restorableUnsaved(userId: string): { channel: "posts" | "reels" } | null {
  for (const channel of ["posts", "reels"] as const) {
    const copies = listOwnedUnsavedWork({
      userId,
      channel,
      read: (key) => sessionStorage.getItem(key),
    });
    const unsaved = copies.find((item) => !item.legacyUnknown && (item.hook || item.caption || item.body));
    if (unsaved) return { channel };
  }
  return null;
}

export default function NextStepCard() {
  const [step, setStep] = useState<NextStep | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let generation = 0;
    let startedAs: string | null = null;
    const load = async () => {
      const request = generation + 1;
      generation = request;
      const userId = await readSessionUserId();
      if (request !== generation) return;
      if (!userId) {
        startedAs = null;
        setStep(null);
        setError("Log in to see the next step for this account.");
        return;
      }
      if (!startedAs) startedAs = userId;
      if (startedAs !== userId) {
        startedAs = userId;
        setStep(null);
        setError("");
      }
      const unsaved = restorableUnsaved(userId);
      const query = unsaved ? `unsaved=1&channel=${unsaved.channel}` : "unsaved=0";
      try {
        const res = await fetch(`/api/dashboard/next-step?${query}`, { cache: "no-store" });
        const body = await res.json().catch(() => null);
        const liveUserId = await readSessionUserId();
        if (request !== generation) return;
        if (liveUserId !== userId) {
          setStep(null);
          setError(liveUserId ? "This next step belongs to the account that opened the page." : "Log in to see the next step for this account.");
          return;
        }
        if (!res.ok || !body?.step) {
          setStep(null);
          setError("The next step could not be read. Your saved work is unchanged.");
          return;
        }
        setError("");
        setStep(body.step as NextStep);
      } catch {
        const liveUserId = await readSessionUserId();
        if (request !== generation) return;
        setStep(null);
        setError(liveUserId && liveUserId !== userId
          ? "This next step belongs to the account that opened the page."
          : "The next step could not be read. Your saved work is unchanged.");
      }
    };
    void load();
    const onFocus = () => {
      void load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      generation += 1;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  return (
    <section className="mb-6 rounded-2xl border border-yellow-400/30 bg-slate-900/80 p-5" aria-labelledby="next-step-title">
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-yellow-300">Next step</p>
      <h2 id="next-step-title" className="mt-2 text-lg font-semibold text-white">
        {step?.title || (error ? "Next step unavailable" : "Reading your next step")}
      </h2>
      <p className="mt-2 text-sm leading-6 text-slate-300">{step?.reason || error || "This uses saved offers and drafts only. It does not generate new content."}</p>
      {step?.why ? <p className="mt-2 text-xs leading-5 text-slate-400">{step.why}</p> : null}
      {step?.socialOptional ? (
        <p className="mt-2 text-xs text-slate-400">Connecting a social account is optional for a draft that uses your own link.</p>
      ) : null}
      {step && !step.why.includes("topic saved") ? (
        <p className="mt-2 text-xs text-slate-400">
          <a href="/login/dashboard/settings" className="font-semibold text-yellow-300">Personalize suggestions</a>
          {" "}or continue with general guidance.
        </p>
      ) : null}
      {step ? (
        <a
          href={step.href}
          className="mt-4 inline-flex rounded-full bg-yellow-400 px-4 py-2 text-sm font-semibold text-slate-900"
        >
          {step.title}
        </a>
      ) : null}
    </section>
  );
}
