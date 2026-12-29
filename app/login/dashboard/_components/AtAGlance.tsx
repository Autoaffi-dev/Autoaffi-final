"use client";

import Link from "next/link";
import type { GlanceRead } from "@/lib/dashboard/glanceMetrics";

export type AtAGlanceProps = {
  socials: GlanceRead;
  offers: GlanceRead;
  recurring: GlanceRead;
  recurringLabel: string;
  posts: GlanceRead;
  steps: GlanceRead;
};

const destinations = {
  socials: "/login/dashboard/social-accounts",
  offers: "/login/dashboard/affiliate",
  recurring: "/login/dashboard/recurring-income-platforms",
  posts: "/login/dashboard/content-optimizer/posts",
  steps: "#start-steps-anchor",
};

function displayValue(read: GlanceRead) {
  if (read.status === "loading") return null;
  if (read.status === "unavailable") return "Unavailable";
  if (read.status === "error") return "Could not be read";
  return String(read.count);
}

function Metric({
  label,
  read,
  href,
  note,
}: {
  label: string;
  read: GlanceRead;
  href: string;
  note: string;
}) {
  const value = displayValue(read);
  return (
    <Link
      href={href}
      className="flex min-w-0 flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow transition hover:border-yellow-400/40"
    >
      <p className="text-[11px] uppercase tracking-wide text-slate-400">{label}</p>
      {read.status === "loading" ? (
        <span className="mt-3 block h-7 w-16 animate-pulse rounded bg-slate-700" aria-label="Loading" />
      ) : (
        <p className="mt-2 text-xl font-bold text-slate-100">{value}</p>
      )}
      <p className="mt-2 text-[11px] leading-snug text-slate-500">{note}</p>
    </Link>
  );
}

export default function AtAGlance({
  socials,
  offers,
  recurring,
  recurringLabel,
  posts,
  steps,
}: AtAGlanceProps) {
  return (
    <div className="mb-8 rounded-2xl border border-slate-700/60 bg-slate-900/70 p-5 shadow-[0_18px_40px_rgba(0,0,0,0.7)]">
      <h3 className="mb-4 text-xs uppercase tracking-[0.22em] text-yellow-300">At a Glance</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Metric
          label="Socials Connected"
          read={socials}
          href={destinations.socials}
          note={socials.status === "ready" && socials.count === 0 ? "Confirmed none connected" : "Unique connected platforms"}
        />
        <Metric
          label="Offers Saved"
          read={offers}
          href={destinations.offers}
          note={offers.status === "ready" && offers.count === 0 ? "Confirmed none saved" : "Saved offers on your account"}
        />
        <Metric
          label={recurringLabel}
          read={recurring}
          href={destinations.recurring}
          note="Activated platforms, not individual offers"
        />
        <Metric
          label="Posts Published"
          read={posts}
          href={destinations.posts}
          note="Published posts stay unknown because no publish record is connected yet"
        />
        <Metric
          label="Steps Completed"
          read={steps}
          href={destinations.steps}
          note="From saved offers, connected accounts, and a saved draft"
        />
      </div>
    </div>
  );
}
