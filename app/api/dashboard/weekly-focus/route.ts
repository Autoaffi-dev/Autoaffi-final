import { NextResponse } from "next/server";

import { readDashboardPlan } from "@/lib/billing/dashboardPlan";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { stockholmWeekKey } from "@/lib/dashboard/stockholmTime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

function getWeekKeyStockholm() {
  return stockholmWeekKey(new Date());
}

export async function GET(req: Request) {
  const entitlement = await readDashboardPlan(req);
  if (!entitlement.ok) return entitlement.response;
  const url = new URL(req.url);
  const creatorMode = String(url.searchParams.get("creatorMode") ?? "beginner");
  if (entitlement.effectivePlan === "none") {
    return NextResponse.json({ plan: "none", item: null }, { headers: NO_STORE });
  }
  const plan = entitlement.effectivePlan;
  const weekKey = getWeekKeyStockholm();

  const { data, error } = await supabaseAdmin
    .from("dashboard_weekly_focus_cache")
    .select("week_key, title, actions, add_ons, guardrails, win_condition")
    .eq("week_key", weekKey)
    .eq("creator_mode", creatorMode)
    .eq("plan", plan)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({
    plan,
    item: data
      ? {
          weekKey: data.week_key,
          title: data.title,
          actions: data.actions ?? [],
          addOns: data.add_ons ?? [],
          guardrails: data.guardrails ?? [],
          win: data.win_condition,
        }
      : null,
  }, { headers: NO_STORE });
}
