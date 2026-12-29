"use client";

import { useEffect, useState } from "react";
import { readSessionUserId } from "@/lib/dashboard/unsavedWork";

type Idea = {
  postAngle: string;
  reelAngle: string;
  linkPath: string | null;
  reelLinkPath?: string | null;
  general: boolean;
  nicheLabel: string;
  audienceLabel?: string;
};

export default function SharedIdeaNote({ surface }: { surface: "posts" | "reels" }) {
  const [idea, setIdea] = useState<Idea | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);

  useEffect(() => {
    let generation = 0;
    const load = async () => {
      const request = generation + 1;
      generation = request;
      setIdea(null);
      setOwnerId(null);
      const userId = await readSessionUserId();
      if (request !== generation) return;
      if (!userId) return;
      try {
        const res = await fetch("/api/dashboard/next-step", { cache: "no-store" });
        const body = await res.json().catch(() => null);
        const liveUserId = await readSessionUserId();
        if (request !== generation || liveUserId !== userId) return;
        if (body?.idea) {
          setIdea(body.idea as Idea);
          setOwnerId(userId);
        }
      } catch {
        if (request !== generation) return;
        setIdea(null);
        setOwnerId(null);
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

  if (!idea || !ownerId) return null;

  return (
    <section className="mb-6 rounded-2xl border border-slate-700 bg-slate-900/70 p-4 text-sm text-slate-200">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-yellow-300">Today&apos;s shared idea</p>
      <p className="mt-2">{surface === "reels" ? idea.reelAngle : idea.postAngle}</p>
      <p className="mt-2 text-xs text-slate-400">
        {idea.general ? "General advice. No niche is saved on this account." : `Niche: ${idea.nicheLabel}.`}
        {idea.audienceLabel ? ` Audience: ${idea.audienceLabel}.` : ""}
        {surface === "reels"
          ? idea.reelLinkPath
            ? ` Same offer link: ${idea.reelLinkPath}.`
            : " Save an offer that Reels can use before attaching a link."
          : idea.linkPath
            ? ` Same offer link: ${idea.linkPath}.`
            : " Save an offer before attaching a link."}
        {surface === "reels" ? " CJ offers stay out of Reels." : ""}
      </p>
    </section>
  );
}
