"use client";

import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { entitlementLabel, isCurrentPaidPlan } from "@/lib/billing/entitlementView";
import { useEntitlementView } from "../_components/useEntitlementView";

const PLANS = [
  {
    name: "Basic",
    price: "$9 / month",
    tag: "Good for getting started",
    features: [
      "Hooks Generator",
      "Save your own offer links",
      "Manual posting only",
      "Email support",
    ],
  },
  {
    name: "Pro",
    price: "$19 / month",
    tag: "Most popular",
    features: [
      "Hooks + Captions Generator",
      "Save your own offer links",
      "Viral Heads-Up and Smart Suggestions when a verified catalog exists",
      "Autoaffi Pushes",
      "Email support",
    ],
  },
  {
    name: "Elite",
    price: "$39 / month",
    tag: "Includes Pro tools",
    features: [
      "Hooks + Captions + Content Generator",
      "Save your own offer links",
      "Everything listed for Pro",
      "Priority email support",
    ],
  },
] as const;

export default function DashboardPricingPage() {
  const entitlement = useEntitlementView();
  const testName =
    entitlement.status === "ready" && entitlement.testPlan === "basic"
      ? "Basic test"
      : entitlement.status === "ready" && entitlement.testPlan === "pro"
        ? "Pro test"
        : entitlement.status === "ready" && entitlement.testPlan === "elite"
          ? "Elite test"
          : "";
  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 px-6 py-10 text-slate-50 md:px-12">
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <motion.header
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="space-y-3"
        >
          <h1 className="text-3xl font-extrabold tracking-tight text-yellow-300 md:text-4xl">
            Your plan & upgrades
          </h1>
          <p className="max-w-2xl text-sm text-slate-300 md:text-base">
            See what’s included in your current plan and what you unlock by upgrading.
            Current status: {entitlementLabel(entitlement)}
            {testName ? ` Test access: ${testName}. This is not a paid subscription.` : ""} Purchase is not available on this page.
          </p>
        </motion.header>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="grid gap-6 md:grid-cols-3"
        >
          {PLANS.map((plan) => {
            const isCurrent = isCurrentPaidPlan(entitlement, plan.name);

            return (
              <Card
                key={plan.name}
                className={`flex flex-col border bg-slate-900/80 ${
                  isCurrent
                    ? "border-yellow-400 shadow-lg shadow-yellow-900/30"
                    : "border-slate-700 shadow-sm"
                }`}
              >
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center justify-between text-lg text-white">
                    <span>{plan.name}</span>
                    {isCurrent && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                        Current plan
                      </span>
                    )}
                  </CardTitle>
                  <p className="mt-1 text-sm text-slate-400">{plan.tag}</p>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col justify-between space-y-4">
                  <p className="text-2xl font-extrabold text-yellow-400">
                    {plan.price}
                  </p>
                  <ul className="space-y-2 text-sm text-slate-200">
                    {plan.features.map((f) => (
                      <li key={f} className="flex gap-2">
                        <span className="mt-1 text-yellow-400">✓</span>
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="pt-4">
                    {isCurrent ? (
                      <Button
                        disabled
                        className="w-full cursor-default rounded-full bg-slate-800 text-xs font-semibold text-slate-300"
                      >
                        This is your current plan
                      </Button>
                    ) : (
                      <p className="w-full rounded-full bg-slate-800 px-3 py-2 text-center text-xs font-semibold text-slate-300">
                        Purchase is not available
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </motion.div>
      </div>
    </main>
  );
}
