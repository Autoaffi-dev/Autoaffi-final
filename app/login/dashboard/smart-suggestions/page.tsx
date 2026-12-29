"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";

type Item = {
  id: string;
  kind: "group" | "page";
  title: string;
  sourceUrl: string;
  language: string;
  region: string | null;
  verifiedAt: string | null;
  why: string;
  rules: string | null;
  label: string;
};

export default function SmartSuggestionsPage() {
  const [item, setItem] = useState<Item | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  function load() {
    fetch("/api/dashboard/discovery-pilot?surface=suggestions", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 404) {
          const catalog = await fetch("/api/dashboard/discovery-catalog?surface=suggestions", { cache: "no-store" });
          const body = await catalog.json().catch(() => null);
          if (catalog.status === 401) {
            setMessage("Log in to read suggestions.");
            setItem(null);
            return;
          }
          if (catalog.status === 403) {
            setMessage("Smart Suggestions requires Pro.");
            setItem(null);
            return;
          }
          if (!catalog.ok || !Array.isArray(body?.items)) {
            setMessage(body?.error === "HIDDEN_READ_FAILED" ? "Hidden suggestions could not be read. Nothing hidden is shown again." : "Suggestions could not be read.");
            setItem(null);
            return;
          }
          setItem((body.items[0] as Item) || null);
          setMessage(body.items.length === 0 ? "No verified group suggestions yet." : "");
          return;
        }
        const body = await res.json().catch(() => null);
        if (res.status === 401) {
          setMessage("Log in to read suggestions.");
          setItem(null);
          return;
        }
        if (res.status === 403) {
          setMessage("Smart Suggestions requires Pro.");
          setItem(null);
          return;
        }
        if (!res.ok || !Array.isArray(body?.items)) {
          setMessage("Suggestions could not be read.");
          setItem(null);
          return;
        }
        setItem((body.items[0] as Item) || null);
        setMessage(body.items.length === 0 ? "No verified group suggestions yet." : body.sourceNote || "");
      })
      .catch(() => setMessage("Suggestions could not be read."))
      .finally(() => setLoaded(true));
  }

  useEffect(() => {
    load();
  }, []);

  async function act(action: "hide" | "save" | "report") {
    if (!item) return;
    const res = await fetch("/api/dashboard/discovery-pilot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemId: item.id, action }),
    });
    if (!res.ok) {
      setMessage("This suggestion was not updated.");
      return;
    }
    if (action === "save") {
      setMessage("Saved for this account. Nothing was joined or followed.");
      return;
    }
    setItem(null);
    setMessage(action === "hide" ? "Hidden for this account." : "Reported for this account. Nothing was sent.");
  }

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
            <p>When a verified suggestion is listed, choose by hand. Until then:</p>
            <ul className="list-disc pl-5 space-y-1 text-xs md:text-sm">
              <li>Leave one helpful comment (no links).</li>
              <li>Save or like 1–2 posts you genuinely find useful.</li>
              <li>Connect or follow only if it fits your brand.</li>
            </ul>
          </CardContent>
        </Card>

        {message ? <p className="text-sm text-slate-700">{message}</p> : null}

        <section className="space-y-4">
          <h2 className="text-base md:text-lg font-semibold text-slate-900">Today&apos;s suggestion</h2>
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="pt-6 text-sm text-slate-600 space-y-3">
              {loaded && !item ? <p>No verified group suggestions yet.</p> : null}
              {loaded && !item ? <p>No verified suggestions yet.</p> : null}
              {item ? (
                <article className="rounded-xl border border-slate-200 p-3">
                  <p className="font-semibold text-slate-900">{item.title}</p>
                  <p>{item.label}. Region: {item.region || "unknown"}. Language: {item.language || "unknown"}.</p>
                  <p>Freshness: {item.verifiedAt || "unknown"}.</p>
                  <p>{item.why}</p>
                  <p>Rules: {item.rules || "unknown"}</p>
                  <a href={item.sourceUrl} className="text-amber-700 font-semibold" target="_blank" rel="noreferrer">Open source</a>
                  <button type="button" className="ml-3 text-sm font-semibold text-slate-800" onClick={() => void act("save")}>Save</button>
                  <button type="button" className="ml-3 text-sm font-semibold text-slate-800" onClick={() => void act("hide")}>Hide for this account</button>
                  <button type="button" className="ml-3 text-sm font-semibold text-slate-800" onClick={() => void act("report")}>Report</button>
                </article>
              ) : null}
            </CardContent>
          </Card>
        </section>

        <p className="text-xs text-slate-500 mt-6">
          Looking for people <strong>outside</strong> your current network who
          already show interest in affiliate marketing or making money online?{" "}
          <Link href="/login/dashboard/lead-detection" className="text-amber-600 font-semibold hover:text-amber-700 transition-colors">
            Try Lead Detection ↗
          </Link>
        </p>
      </div>
    </main>
  );
}
