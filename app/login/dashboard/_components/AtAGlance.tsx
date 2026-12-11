"use client";

import Link from "next/link";
import StatBlock from "./StatBlock";

export type CountRead = {
  status: "loading" | "ready" | "error";
  count: number;
};

export type AtAGlanceProps = {
  socials: CountRead;
  offers: CountRead;
  nextAction: { href: string; label: string } | null;
  nextNote?: string | null;
};

function countLabel(read: CountRead, noun: string) {
  if (read.status === "loading") return "Reading";
  if (read.status === "error") return "Could not be read";
  return `${read.count} ${noun}`;
}

export default function AtAGlance({ socials, offers, nextAction, nextNote }: AtAGlanceProps) {
  return (
    <div className="mb-8 rounded-2xl border border-slate-700/60 bg-slate-900/70 p-5 shadow-[0_18px_40px_rgba(0,0,0,0.7)]">
      <h3 className="mb-4 text-xs uppercase tracking-[0.22em] text-yellow-300">
        At a Glance
      </h3>

      <div className="grid gap-4 md:grid-cols-2">
        <StatBlock
          label="Socials Connected"
          value={socials.status === "ready" ? socials.count : "–"}
          icon="🔵"
          color="text-blue-300"
        />

        <StatBlock
          label="Offers Saved"
          value={offers.status === "ready" ? offers.count : "–"}
          icon="🟠"
          color="text-orange-300"
        />
      </div>

      <p className="mt-3 text-[12px] text-slate-400">{countLabel(socials, "connected")}</p>
      <p className="text-[12px] text-slate-400">{countLabel(offers, "saved")}</p>

      {nextAction ? (
        <Link
          href={nextAction.href}
          className="mt-4 inline-flex rounded-full bg-yellow-400 px-4 py-2 text-sm font-semibold text-slate-900 hover:brightness-110"
        >
          {nextAction.label}
        </Link>
      ) : nextNote ? (
        <p className="mt-4 text-[12px] text-slate-300">{nextNote}</p>
      ) : null}
    </div>
  );
}
