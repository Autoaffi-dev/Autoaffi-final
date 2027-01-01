"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useDiscovery } from "../_components/useDiscovery";

export default function ViralHeadsUpPage() {
  const { feed, error, act, busy, shielded, notice, setNotice, accountId, accountEpoch } = useDiscovery("viral");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [offerId, setOfferId] = useState<string | null>(null);

  useEffect(() => {
    setDrafts({});
    setOfferId(null);
  }, [accountEpoch]);

  useEffect(() => {
    if (!accountId || shielded) return;
    const requestAccount = accountId;
    let cancelled = false;
    fetch("/api/dashboard/next-step", { cache: "no-store" })
      .then((res) => res.json())
      .then((body) => {
        if (cancelled || requestAccount !== accountId) return;
        if (typeof body?.idea?.offerId === "string" && body.idea.offerId) {
          setOfferId(body.idea.offerId);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [accountId, accountEpoch, shielded]);

  async function copyComment(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Comment copied. You decide whether to post it.");
    } catch {
      setNotice("Copy failed. The comment text is still here.");
    }
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-slate-50">
      <div className="mx-auto max-w-5xl px-4 py-10 md:py-16">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} className="mb-10">
          <h1 className="text-3xl font-extrabold text-yellow-300 mb-3">Viral Heads-Up</h1>
          <p className="text-slate-400 text-sm max-w-2xl">
            No live source is connected. Reviewed ideas can help you start a conversation. They do not measure growth in views or comments.
          </p>
        </motion.div>

        <section className="mb-12">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            {shielded && !error && <p>Loading…</p>}
            {error && <p role="alert">{error}</p>}
            {!shielded && feed?.note && <p>{feed.note}</p>}
            {!shielded && notice && <p role="status">{notice}</p>}
            {!shielded && feed && feed.items.length === 0 && <p>No verified trends yet.</p>}
            <div className="mt-4 space-y-4">
              {!shielded && feed?.items.map((item) => {
                const idea = "kind" in item;
                const text = drafts[item.id] ?? (idea ? "" : item.commentDraft);
                return (
                  <article key={item.id} className="rounded-xl border border-slate-700 p-4">
                    <p className="text-xs uppercase tracking-[0.16em] text-yellow-300">{idea ? "Reviewed content idea" : item.signal.label}</p>
                    <h2 className="mt-1 text-base font-semibold">{item.title}</h2>
                    <p className="mt-2 text-sm text-slate-300">{item.why}</p>
                    <p className="mt-2 text-sm text-slate-200">{idea ? item.angle : item.signal.detail}</p>
                    <p className="mt-2 text-xs text-slate-400">
                      Source: {item.sourceName}. Published: {item.publishedAt || "date missing"}. Niche: {item.niche}. Audience: {item.audience || "unknown"}.
                      {!idea && <>Comments: {item.commentsOpen === null ? "unknown" : item.commentsOpen ? "open" : "closed"}.</>}
                    </p>
                    {!idea && <ul className="mt-2 text-xs text-slate-400">
                      {item.observations.map((row) => (
                        <li key={row.observedAt}>
                          {row.observedAt}: {row.viewCount === null ? "count missing" : row.viewCount}
                          {row.corrected ? " (corrected)" : ""}
                        </li>
                      ))}
                    </ul>}
                    <a href={item.sourceUrl} className="mt-2 inline-block text-xs text-yellow-300" rel="noreferrer" target="_blank">
                      {idea ? "Open source" : "Open original"}
                    </a>
                    <label className="mt-3 block text-xs text-slate-300">
                      Editable comment
                      <textarea
                        value={text}
                        onChange={(e) => {
                          const value = e.currentTarget.value;
                          setDrafts((current) => ({ ...current, [item.id]: value }));
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap gap-3">
                      <button type="button" className="text-sm font-semibold text-yellow-300" disabled={!text.trim()} onClick={() => void copyComment(text)}>Copy comment</button>
                      {idea ? (
                        <button type="button" disabled={busy} className="text-sm font-semibold text-slate-300" onClick={() => void act(item.id, "hide")}>Hide for this account</button>
                      ) : (
                        <>
                          <button type="button" disabled={busy} className="text-sm font-semibold text-yellow-300" onClick={() => void act(item.id, "save")}>Save tip</button>
                          <button type="button" disabled={busy} className="text-sm font-semibold text-slate-300" onClick={() => void act(item.id, "decline")}>Decline</button>
                        </>
                      )}
                    </div>
                    <div>
                      <Link
                        href={`/login/dashboard/content-optimizer/posts?idea=${encodeURIComponent(idea ? item.angle || item.why : item.why)}${offerId ? `&offer=${encodeURIComponent(offerId)}` : ""}`}
                        className="mt-3 inline-block text-sm font-semibold text-yellow-300"
                      >
                        Open editable draft
                      </Link>
                    </div>
                  </article>
                );
              })}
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
