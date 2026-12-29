import { readDashboardPlan } from "./dashboardPlan";

export async function requireProDashboard(request: Request) {
  const plan = await readDashboardPlan(request);
  if (!plan.ok) return plan;
  if (plan.effectivePlan !== "pro" && plan.effectivePlan !== "elite") {
    return {
      ok: false as const,
      response: new Response(JSON.stringify({ error: "PLAN_REQUIRED", required: "pro" }), {
        status: 403,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" },
      }),
    };
  }
  return plan;
}
