"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";

type Item = {
  id: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: string | null;
  niche: string;
  audience: string | null;
  why: string;
  commentsOpen: boolean | null;
  commentDraft: string;
  signal: { label: string; detail: string };
  observations: Array<{ observedAt: string; viewCount: number | null; corrected?: boolean }>;
};

export default function ViralHeadsUpPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [offerId, setOfferId] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/dashboard/next-step", { cache: "no-store" })
      .then((res) => res.json())
      .then((body) => {
        if (typeof body?.idea?.offerId === "string" && body.idea.offerId) {
          setOfferId(body.idea.offerId);
        }
      })
      .catch(() => undefined);
    fetch("/api/dashboard/discovery-pilot?surface=viral", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (res.status === 404) {
          setNote("The local pilot is closed. Production suggestions stay empty until a reviewed source is approved.");
          const catalog = await fetch("/api/dashboard/discovery-catalog?surface=viral", { cache: "no-store" });
          const catalogBody = await catalog.json().catch(() => null);
          if (catalog.status === 401) {
            setError("Log in to read verified trends.");
            return;
          }
          if (catalog.status === 403) {
            setError("Viral Heads-Up requires Pro.");
            return;
          }
          if (!catalog.ok || !Array.isArray(catalogBody?.items)) {
            setError("Verified trends could not be read.");
            return;
          }
          setItems([]);
          return;
        }
        if (res.status === 401) {
          setError("Log in to read the local pilot.");
          return;
        }
        if (res.status === 403) {
          setError("Viral Heads-Up requires Pro.");
          return;
        }
        if (!res.ok || !Array.isArray(body?.items)) {
          setError("The local pilot could not be read.");
          return;
        }
        setNote(body.sourceNote || "");
        setItems(body.items as Item[]);
        const next: Record<string, string> = {};
        for (const item of body.items as Item[]) next[item.id] = item.commentDraft;
        setDrafts(next);
      })
      .catch(() => setError("Verified trends could not be read."))
      .finally(() => setLoaded(true));
  }, []);

  async function act(itemId: string, action: "save" | "decline" | "hide") {
    const res = await fetch("/api/dashboard/discovery-pilot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemId, action }),
    });
    if (!res.ok) {
      setError("That choice was not saved. The original is unchanged.");
      return;
    }
    if (action !== "save") setItems((current) => current.filter((item) => item.id !== itemId));
    else setNote("Tip saved for this account. Nothing was posted.");
  }

  async function copyComment(itemId: string) {
    try {
      await navigator.clipboard.writeText(drafts[itemId] || "");
      setNote("Comment copied. Paste it yourself if you want to take part.");
    } catch {
      setNote("Copy failed. The comment text is still here.");
    }
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-slate-50">
      <div className="mx-auto max-w-5xl px-4 py-10 md:py-16">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} className="mb-10">
          <h1 className="text-3xl font-extrabold text-yellow-300 mb-3">Viral Heads-Up</h1>
          <p className="text-slate-400 text-sm max-w-2xl">
            Open the original and take part with your own comment. A post or Reel is secondary. One observation is not a trend. No live source is connected.
          </p>
        </motion.div>

        <section className="mb-12">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            {!loaded ? <p className="text-sm text-slate-100">Reading verified trends.</p> : null}
            {error ? <p className="text-sm text-slate-100">{error}</p> : null}
            {note ? <p className="text-sm text-slate-100">{note}</p> : null}
            {loaded && !error && items.length === 0 ? <p className="text-sm text-slate-100">No verified trends yet.</p> : null}
            <div className="mt-4 space-y-4">
              {items.map((item) => (
                <article key={item.id} className="rounded-xl border border-slate-700 p-4">
                  <p className="text-xs uppercase tracking-[0.16em] text-yellow-300">{item.signal.label}</p>
                  <h2 className="mt-1 text-base font-semibold">{item.title}</h2>
                  <p className="mt-2 text-sm text-slate-300">{item.why}</p>
                  <p className="mt-2 text-sm text-slate-200">{item.signal.detail}</p>
                  <p className="mt-2 text-xs text-slate-400">
                    Source: {item.sourceName}. Published: {item.publishedAt || "date missing"}. Niche: {item.niche}. Audience: {item.audience || "unknown"}.
                    Comments: {item.commentsOpen === null ? "unknown" : item.commentsOpen ? "open" : "closed"}.
                  </p>
                  <ul className="mt-2 text-xs text-slate-400">
                    {item.observations.map((row) => (
                      <li key={row.observedAt}>
                        {row.observedAt}: {row.viewCount === null ? "count missing" : row.viewCount}
                        {row.corrected ? " (corrected)" : ""}
                      </li>
                    ))}
                  </ul>
                  <a href={item.sourceUrl} className="mt-2 inline-block text-xs text-yellow-300" rel="noreferrer" target="_blank">
                    Open original
                  </a>
                  <label className="mt-3 block text-xs text-slate-300">
                    Editable comment
                    <textarea
                      value={drafts[item.id] || ""}
                      onChange={(e) => setDrafts((current) => ({ ...current, [item.id]: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                    />
                  </label>
                  <div className="mt-2 flex flex-wrap gap-3">
                    <button type="button" className="text-sm font-semibold text-yellow-300" onClick={() => void copyComment(item.id)}>Copy comment</button>
                    <button type="button" className="text-sm font-semibold text-yellow-300" onClick={() => void act(item.id, "save")}>Save tip</button>
                    <button type="button" className="text-sm font-semibold text-slate-300" onClick={() => void act(item.id, "decline")}>Decline</button>
                  </div>
                  <div>
                    <Link
                      href={`/login/dashboard/content-optimizer/posts?idea=${encodeURIComponent(item.why)}${offerId ? `&offer=${encodeURIComponent(offerId)}` : ""}`}
                      className="mt-3 inline-block text-sm font-semibold text-yellow-300"
                    >
                      Open editable draft
                    </Link>
                  </div>
                </article>
              ))}
            </div>
            <Link href="/login/dashboard/smart-suggestions" className="mt-3 inline-block text-sm font-semibold text-yellow-300 hover:text-yellow-200">
              Smart Suggestions
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
