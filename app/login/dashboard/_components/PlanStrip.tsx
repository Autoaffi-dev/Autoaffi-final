"use client";

import { useState } from "react";
import { entitlementLabel, paidStatusLabel, testStatusLabel, type EntitlementView } from "@/lib/billing/entitlementView";

export interface PlanStripProps {
  view: EntitlementView;
  beginnerHoursLeft: number | null;
}

export default function PlanStrip({ view, beginnerHoursLeft }: PlanStripProps) {
  const [billingMessage, setBillingMessage] = useState("");
  const label = entitlementLabel(view);
  const paying = view.status === "ready" && view.paidPlan !== "none";
  const showUpgrade = view.status === "ready" && paying && view.paidPlan !== "elite" && view.effectivePlan !== "elite";

  async function openBilling() {
    setBillingMessage("");
    try {
      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = (await response.json().catch(() => null)) as { url?: string } | null;
      if (response.ok && body?.url) {
        window.location.assign(body.url);
        return;
      }
      setBillingMessage("Billing could not be opened.");
    } catch {
      setBillingMessage("Billing could not be opened.");
    }
  }

  return (
    <section className="border-b border-emerald-400/20 bg-slate-950/70">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between">
        {/* LEFT */}
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
            Your plan
          </p>

          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-100">
            <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              {view.status === "ready" ? paidStatusLabel(view.paidPlan) : view.status === "loading" ? "Loading" : "Access unavailable"}
            </span>
            {view.status === "ready" && testStatusLabel(view.testPlan) ? (
              <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200">
                {testStatusLabel(view.testPlan)}
              </span>
            ) : null}

            {showUpgrade && (
              <span className="text-[11px] text-slate-400">
                Upgrade to unlock Elite Engines & advanced automation.
              </span>
            )}
          </div>

          {view.status === "error" || (view.status === "ready" && view.paidPlan === "none" && !testStatusLabel(view.testPlan)) ? (
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-slate-300">{label}</p>
          ) : null}

          {beginnerHoursLeft !== null && beginnerHoursLeft > 0 && (
            <p className="mt-1 text-[11px] text-emerald-300/80">
              Beginner boost active for ~{beginnerHoursLeft}h — extra guidance is on.
            </p>
          )}
        </div>

        {/* RIGHT */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => void openBilling()}
            className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-slate-200 hover:border-emerald-400 hover:text-emerald-200"
          >
            View billing
          </button>
          {billingMessage ? <span className="text-slate-400">{billingMessage}</span> : null}

          {showUpgrade && (
            <a
              href="/login/dashboard/pricing"
              className="rounded-full bg-emerald-500 px-3 py-1 font-semibold text-black hover:bg-emerald-400"
            >
              See Elite benefits
            </a>
          )}
        </div>
      </div>
    </section>
  );
}