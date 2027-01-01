"use client";

import { useDiscovery } from "../_components/useDiscovery";
import { motion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";

export default function SmartSuggestionsPage() {
  const { feed, error, busy, shielded, act, notice } = useDiscovery("suggestions");
  const item = feed?.items[0];
  const pilot = feed?.source === "pilot";

  return (
    <main className="min-h-screen bg-gradient-to-b from-white to-slate-50 px-6 py-10 md:px-12">
      <div className="mx-auto flex max-w-5xl flex-col gap-8">
        <motion.header initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="space-y-3">
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight">Smart Suggestions</h1>
          <p className="max-w-2xl text-sm md:text-base text-slate-600">
            One card at a time. A group is a place you can ask to join. A page is a place you can follow. Autoaffi does
            not join, follow or contact anyone for you.
          </p>
        </motion.header>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader>
            <CardTitle className="text-base md:text-lg">Smart strategy tip</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-slate-700">
            <p>Choose how to take part.</p>
            <ul className="list-disc pl-5 space-y-1 text-xs md:text-sm">
              <li>Leave one helpful comment (no links).</li>
              <li>Save or like 1–2 posts you genuinely find useful.</li>
              <li>Connect or follow only if it fits your brand.</li>
            </ul>
          </CardContent>
        </Card>

        {!shielded && feed?.note && <p className="text-sm text-slate-700">{feed.note}</p>}

        <section className="space-y-4">
          <h2 className="text-base md:text-lg font-semibold text-slate-900">Suggested groups and pages</h2>
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="pt-6 text-sm text-slate-600 space-y-3">
              {shielded && !error && <p>Loading suggestions…</p>}
              {error && <p role="alert">{error}</p>}
              {!shielded && notice && <p role="status">{notice}</p>}
              {!shielded && feed && !item && <p>{pilot ? "No verified group suggestions yet." : "No verified suggestions yet."}</p>}
              {!shielded && item ? (
                <article className="rounded-xl border border-slate-200 p-3">
                  <p className="font-semibold text-slate-900">{item.title}</p>
                  <p>{item.label}. Region: {item.region || "unknown"}. Language: {item.language || "unknown"}.</p>
                  <p>Freshness: {item.verifiedAt || "unknown"}.</p>
                  <p>{item.why}</p>
                  <p>Rules: {item.rules || "unknown"}</p>
                  <a href={item.sourceUrl} className="text-amber-700 font-semibold" target="_blank" rel="noreferrer">Open source</a>
                  {pilot && <button type="button" disabled={busy} className="ml-3 text-sm font-semibold text-slate-800" onClick={() => void act(item.id, "save")}>Save</button>}
                  <button type="button" disabled={busy} className="ml-3 text-sm font-semibold text-slate-800" onClick={() => void act(item.id, "hide")}>Hide for this account</button>
                  {pilot && <button type="button" disabled={busy} className="ml-3 text-sm font-semibold text-slate-800" onClick={() => void act(item.id, "report")}>Report</button>}
                </article>
              ) : null}
            </CardContent>
          </Card>
        </section>

        <p className="text-xs text-slate-500 mt-6">
          <Link href="/login/dashboard/lead-detection" className="text-amber-600 font-semibold hover:text-amber-700 transition-colors">
            View Lead Detection status ↗
          </Link>
        </p>
      </div>
    </main>
  );
}
