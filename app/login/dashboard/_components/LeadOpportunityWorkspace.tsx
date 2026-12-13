"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type SourceReport = {
  source: string;
  state: "unknown" | "ok" | "empty" | "unavailable";
  message: string;
  fetchedAt: string | null;
};

type Opportunity = {
  id: string;
  source: string;
  quote: string;
  url: string | null;
  publishedAt: string | null;
  roleLabel: string;
  offerTitle: string | null;
  why: string;
  action: string;
  priority: number;
  temperature: "hot" | "warm" | "cold";
  freshness: "new_today" | "recent" | "old";
  draft: string;
  fixture: boolean;
};

type Engaged = {
  id: string;
  kind: string;
  source: string;
  title: string;
  detail: string;
  url: string | null;
  at: string | null;
  leadId: string | null;
};

type Workspace = {
  ok: boolean;
  error?: string;
  summary?: { hot: number; warm: number; newToday: number };
  lastFetchedAt?: string | null;
  sources?: SourceReport[];
  ownChannel?: SourceReport;
  opportunities?: Opportunity[];
  engaged?: Engaged[];
  clicks?: Array<{ offerId: string; title: string; count: number; description: string }>;
  outcomes?: Record<string, number>;
  conversions?: { state: string; verified: number };
  replies?: { state: string; count: number };
  clicksState?: string;
  comparison?: string | null;
};

function formatWhen(value: string | null | undefined) {
  if (!value) return "Not fetched yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not fetched yet";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function LeadOpportunityWorkspace({ mode }: { mode: "compact" | "full" }) {
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [tab, setTab] = useState<"opportunities" | "engaged">("opportunities");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");

  async function load() {
    const response = await fetch("/api/dashboard/lead-opportunities", { cache: "no-store" });
    const body = (await response.json().catch(() => null)) as Workspace | null;
    if (!response.ok || !body?.ok) {
      setError(body?.error || "Opportunities could not be loaded.");
      return;
    }
    setError("");
    setData(body);
    setDrafts((current) => {
      const next = { ...current };
      for (const item of body.opportunities || []) {
        if (next[item.id] == null) next[item.id] = item.draft;
      }
      return next;
    });
  }

  useEffect(() => {
    load().catch(() => setError("Opportunities could not be loaded."));
  }, []);

  async function refresh() {
    setPending(true);
    setNotice("");
    try {
      const response = await fetch("/api/dashboard/lead-opportunities", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "refresh" }),
      });
      const body = (await response.json().catch(() => null)) as Workspace | null;
      if (response.status === 409) {
        setNotice("A refresh is already running. Showing the latest saved result.");
        return;
      }
      if (!response.ok || !body?.ok) {
        setError(body?.error || "Refresh failed.");
        return;
      }
      setData(body);
      setNotice(`Last fetched ${formatWhen(body.lastFetchedAt)} (Europe/Stockholm).`);
    } finally {
      setPending(false);
    }
  }

  async function saveDraft(item: Opportunity) {
    setNotice("");
    const response = await fetch("/api/dashboard/lead-opportunities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "prepare", signalId: item.id, draft: drafts[item.id] || item.draft }),
    });
    const body = (await response.json().catch(() => null)) as Workspace | null;
    if (!response.ok || !body?.ok) {
      setNotice(body?.error || "The draft could not be saved.");
      return;
    }
    setData(body);
    setNotice("Draft saved. It is not published.");
  }

  async function confirmSent(item: Opportunity) {
    setNotice("");
    const response = await fetch("/api/dashboard/lead-opportunities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "confirm-sent", signalId: item.id, confirmed: true }),
    });
    const body = (await response.json().catch(() => null)) as Workspace | null;
    if (!response.ok || !body?.ok) {
      setNotice(body?.error || "The sent reply was not recorded.");
      return;
    }
    setData(body);
    setNotice("Recorded as a reply you confirmed sending. Autoaffi did not publish it.");
  }

  async function saveContact(leadId: string) {
    setNotice("");
    const sourceId = leadId.startsWith("qr-leads:") ? "qr-leads" : "social-lead-engine";
    const response = await fetch("/api/leads-hub/send-to-contact-manager", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceId, leadId }),
    });
    const body = await response.json().catch(() => null);
    setNotice(response.ok ? "Saved in Contact Manager." : body?.error || "Contact could not be saved.");
  }

  async function syncReplies() {
    setNotice("");
    const response = await fetch("/api/business/email/sync-replies", { method: "POST" });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      setNotice(body?.error || "Inbox replies could not be checked.");
      return;
    }
    await load();
    setNotice(`Inbox checked. ${body?.newReplyEvents || 0} new replies.`);
  }

  const summary = data?.summary;
  const top = data?.opportunities?.[0];

  return (
    <section id="opportunities" className="mx-auto max-w-6xl px-4 py-6">
      <div className="rounded-3xl border border-yellow-400/20 bg-slate-950 p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-yellow-300">Lead Opportunity Engine</p>
            <h2 className="mt-1 text-2xl font-bold text-white">Find a conversation that matches your offer</h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">
              Hot, Warm and New today come from real YouTube and Bluesky conversations. A saved offer is used for the match.
            </p>
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={pending}
            className="rounded-full bg-yellow-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-60"
          >
            {pending ? "Refreshing..." : "Refresh opportunities"}
          </button>
        </div>

        <p className="mt-3 text-sm text-slate-300">Last fetched: {formatWhen(data?.lastFetchedAt)} (Europe/Stockholm)</p>
        {notice ? <p className="mt-2 text-sm text-emerald-200">{notice}</p> : null}
        {error ? <p className="mt-2 text-sm text-red-200">{error}</p> : null}

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Stat label="Hot" value={summary?.hot ?? 0} />
          <Stat label="Warm" value={summary?.warm ?? 0} />
          <Stat label="New today" value={summary?.newToday ?? 0} />
        </div>

        <div className="mt-4 space-y-1 text-sm text-slate-300">
          {(data?.sources || []).map((source) => (
            <p key={source.source}>
              {source.source}: {source.message}
            </p>
          ))}
          {data?.ownChannel ? <p>Your YouTube channel: {data.ownChannel.message}</p> : null}
        </div>

        {mode === "compact" && top ? (
          <article className="mt-4 rounded-2xl border border-white/10 p-4">
            <p className="text-sm text-white">“{top.quote}”</p>
            <p className="mt-2 text-sm text-slate-300">{top.why}</p>
            <Link href="/login/dashboard/leads-hub#opportunities" className="mt-3 inline-block text-sm font-semibold text-yellow-300">
              Open the full workspace
            </Link>
          </article>
        ) : null}

        {mode === "compact" && data && !top ? (
          <p className="mt-4 text-sm text-slate-300">No matching conversations in the latest result.</p>
        ) : null}

        {mode === "full" ? (
          <div className="mt-5">
            <div className="flex gap-2">
              <TabButton active={tab === "opportunities"} onClick={() => setTab("opportunities")}>
                Opportunities
              </TabButton>
              <TabButton active={tab === "engaged"} onClick={() => setTab("engaged")}>
                Engaged with you
              </TabButton>
            </div>

            {tab === "opportunities" ? (
              <div className="mt-4 space-y-4">
                {(data?.opportunities || []).map((item) => (
                  <article key={item.id} className="rounded-2xl border border-white/10 p-4">
                    {item.fixture ? <p className="text-xs uppercase tracking-wide text-amber-200">Test data</p> : null}
                    <div className="flex flex-wrap gap-2 text-xs text-slate-300">
                      <span>{item.source}</span>
                      <span>Priority {item.priority}</span>
                      <span>{item.temperature}</span>
                      <span>{item.freshness === "old" ? "Older than 90 days" : item.freshness === "new_today" ? "New today" : "Recent"}</span>
                    </div>
                    <p className="mt-2 text-white">“{item.quote}”</p>
                    <p className="mt-2 text-sm text-slate-200">{item.roleLabel}</p>
                    <p className="mt-1 text-sm text-slate-300">{item.why}</p>
                    <p className="mt-1 text-sm text-slate-300">
                      {item.offerTitle ? `Matching offer: ${item.offerTitle}` : "No saved offer matches this wording."}
                    </p>
                    <p className="mt-1 text-sm text-slate-400">{formatWhen(item.publishedAt)}</p>
                    <p className="mt-1 text-sm text-slate-300">Recommended action: {item.action}</p>
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-semibold text-yellow-300">
                        View conversation
                      </a>
                    ) : null}
                    <label className="mt-3 block text-sm text-slate-300">
                      Editable reply
                      <textarea
                        value={drafts[item.id] ?? item.draft}
                        onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                        className="mt-1 min-h-28 w-full rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white"
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" onClick={() => saveDraft(item)} className="rounded-full bg-yellow-400 px-3 py-1.5 text-sm font-semibold text-slate-950">
                        Prepare reply
                      </button>
                      <button type="button" onClick={() => confirmSent(item)} className="rounded-full border border-white/20 px-3 py-1.5 text-sm text-white">
                        I published this reply
                      </button>
                    </div>
                  </article>
                ))}
                {!data?.opportunities?.length ? <p className="text-sm text-slate-300">No matching conversations in the latest result.</p> : null}
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <button type="button" onClick={syncReplies} className="rounded-full border border-white/20 px-3 py-1.5 text-sm text-white">
                  Check inbox replies
                </button>
                <p className="text-sm text-slate-300">Your YouTube channel: {data?.ownChannel?.message}</p>
                {(data?.engaged || []).map((item) => (
                  <article key={`${item.kind}-${item.id}`} className="rounded-2xl border border-white/10 p-4">
                    <p className="text-xs uppercase tracking-wide text-slate-400">{item.kind}</p>
                    <p className="mt-1 text-white">{item.title}</p>
                    <p className="mt-1 text-sm text-slate-300">{item.detail}</p>
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm text-yellow-300">
                        View conversation
                      </a>
                    ) : null}
                    {item.leadId ? (
                      <button type="button" onClick={() => saveContact(item.leadId!)} className="mt-3 block rounded-full bg-yellow-400 px-3 py-1.5 text-sm font-semibold text-slate-950">
                        Save in Contact Manager
                      </button>
                    ) : null}
                  </article>
                ))}
                <div>
                  <h3 className="text-sm font-semibold text-white">Offer clicks</h3>
                  {data?.clicksState === "unavailable" ? <p className="text-sm text-red-200">Clicks could not be loaded.</p> : null}
                  {(data?.clicks || []).map((click) => (
                    <p key={click.offerId} className="text-sm text-slate-300">
                      {click.title}: {click.description}
                    </p>
                  ))}
                  {!data?.clicks?.length && data?.clicksState === "ok" ? (
                    <p className="text-sm text-slate-300">No offer clicks yet.</p>
                  ) : null}
                </div>
              </div>
            )}

            <div className="mt-6 rounded-2xl border border-white/10 p-4 text-sm text-slate-300">
              <h3 className="font-semibold text-white">Outcomes</h3>
              <p>Prepared replies: {data?.outcomes?.prepared_reply ?? 0}</p>
              <p>Replies you confirmed sending: {data?.outcomes?.sent_reply ?? 0}</p>
              <p>
                Replies received: {data?.replies?.state === "unavailable" ? "Could not be loaded" : data?.outcomes?.received_reply ?? 0}
              </p>
              <p>Clicks: {data?.clicksState === "unavailable" ? "Could not be loaded" : data?.outcomes?.click ?? 0}</p>
              <p>
                Verified affiliate conversions:{" "}
                {data?.conversions?.state === "unavailable" ? "Could not be loaded" : data?.conversions?.verified ?? 0}
              </p>
              {data?.comparison ? <p>{data.comparison}</p> : <p>No comparison is shown until tracked outcomes have a real baseline.</p>}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-white/10 px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-slate-400">{label}</p>
      <p className="text-2xl font-bold text-white">{value}</p>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-sm ${active ? "bg-yellow-400 text-slate-950" : "border border-white/15 text-white"}`}
    >
      {children}
    </button>
  );
}
