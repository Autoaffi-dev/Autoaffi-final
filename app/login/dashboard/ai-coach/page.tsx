"use client";

import { useEffect, useState } from "react";
import { BEAST_BLUEPRINT } from "../data/ai-blueprint";
import NextStepCard from "../_components/NextStepCard";

export default function AutoaffiAICoachPage() {
  const [copied, setCopied] = useState(false);
  const [nextNote, setNextNote] = useState("");

  useEffect(() => {
    fetch("/api/dashboard/next-step", { cache: "no-store" })
      .then((res) => res.json())
      .then((body) => {
        if (body?.step?.title) {
          const niche = body?.idea?.general ? "General advice." : `Niche: ${body.idea.nicheLabel}.`;
          const offer = body?.idea?.offerTitle ? ` Offer: ${body.idea.offerTitle}.` : "";
          setNextNote(`${body.step.title}. ${niche}${offer}`);
        }
      })
      .catch(() => undefined);
  }, []);

  async function handleCopy() {
    await navigator.clipboard.writeText(BEAST_BLUEPRINT);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-slate-50 px-4 py-10">
      <div className="mx-auto max-w-3xl space-y-8">
        <header>
          <h1 className="text-3xl font-extrabold tracking-tight">
            <span className="bg-gradient-to-r from-yellow-400 via-amber-300 to-yellow-500 bg-clip-text text-transparent">
              Autoaffi AI Coach
            </span>
          </h1>
          <p className="mt-3 text-slate-400 text-sm leading-relaxed">
            Autoaffi’s number one priority is your success.
            That’s why we’ve created a powerful Autoaffi Blueprint for use inside ChatGPT.
            When you paste your blueprint into ChatGPT, it becomes your personal Autoaffi AI Coach —
            guiding, challenging and pushing you every day toward real results.
          </p>
          <p className="mt-4 font-semibold text-emerald-400 text-sm leading-relaxed">
            To activate your coach, you must paste your full blueprint into ChatGPT —
            and you must open ChatGPT every day and continue in the SAME chat.
          </p>
        </header>

        <NextStepCard />
        {nextNote ? <p className="text-sm text-slate-300">{nextNote}</p> : null}

        <section className="space-y-3 text-sm text-slate-300">
          <h2 className="font-semibold text-yellow-300 uppercase tracking-wider">How it works</h2>
          <ol className="list-decimal pl-5 space-y-1">
            <li>Autoaffi generates a personal blueprint for you</li>
            <li>You paste the entire blueprint into ChatGPT</li>
            <li>ChatGPT understands that you are an Autoaffi user</li>
            <li>You receive daily guidance, feedback and pressure to execute</li>
            <li>The free version of ChatGPT works — no upgrade needed</li>
          </ol>
          <p className="mt-3 text-slate-400">
            The next step above uses saved niche and offer data when those exist. Daily advice in the app is separate from email delivery.
          </p>
        </section>

        <section className="rounded-2xl border border-yellow-500/40 bg-slate-900/80 p-4 shadow-xl">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-yellow-300">
            Your Autoaffi Blueprint
          </p>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="mt-1 w-full rounded-lg bg-yellow-400 px-4 py-2 text-sm font-semibold text-slate-900 hover:brightness-110 transition"
          >
            {copied ? "✓ Blueprint copied — paste into ChatGPT" : "Copy full blueprint"}
          </button>
        </section>
      </div>
    </main>
  );
}
