import type { EntitlementPlan } from "./paidPlan";
import { effectivePlan as higherPlan } from "./testAccess";

export type PaidCardPlan = "basic" | "pro" | "elite";

export type EntitlementErrorReason = "auth" | "config" | "read" | "invalid";

export type EntitlementView =
  | { status: "loading" }
  | { status: "error"; reason: EntitlementErrorReason }
  | {
      status: "ready";
      paidPlan: EntitlementPlan;
      testPlan: EntitlementPlan;
      effectivePlan: EntitlementPlan;
      testExpiresAt: string | null;
    };

const PLANS = new Set(["none", "basic", "pro", "elite"]);
const PAID: readonly PaidCardPlan[] = ["basic", "pro", "elite"];

function readPlan(value: unknown): EntitlementPlan | null {
  return value === "none" || value === "basic" || value === "pro" || value === "elite" ? value : null;
}

function errorReason(status: number, body: unknown): EntitlementErrorReason {
  const code =
    body && typeof body === "object" && !Array.isArray(body) && "error" in body
      ? String((body as { error?: unknown }).error || "")
      : "";
  if (status === 401 || code === "UNAUTHORIZED") return "auth";
  if (code === "ENTITLEMENT_CONFIG") return "config";
  if (code === "ENTITLEMENT_READ_FAILED") return "read";
  return "invalid";
}

export function entitlementViewFromResponse(status: number, body: unknown): EntitlementView {
  if (status !== 200) return { status: "error", reason: errorReason(status, body) };
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: "error", reason: "invalid" };
  const record = body as { plan?: unknown; paidPlan?: unknown; testPlan?: unknown; effectivePlan?: unknown; testExpiresAt?: unknown };
  if ("plan" in record || !PLANS.has(String(record.paidPlan))) return { status: "error", reason: "invalid" };
  const paidPlan = readPlan(record.paidPlan);
  const testPlan = readPlan(record.testPlan);
  const featurePlan = readPlan(record.effectivePlan);
  if (!paidPlan || !testPlan || !featurePlan || higherPlan(paidPlan, testPlan) !== featurePlan) {
    return { status: "error", reason: "invalid" };
  }
  if (testPlan === "none") {
    if (record.testExpiresAt != null) return { status: "error", reason: "invalid" };
    return { status: "ready", paidPlan, testPlan, effectivePlan: featurePlan, testExpiresAt: null };
  }
  if (record.testExpiresAt == null) {
    return { status: "ready", paidPlan, testPlan, effectivePlan: featurePlan, testExpiresAt: null };
  }
  if (typeof record.testExpiresAt !== "string" || !Number.isFinite(Date.parse(record.testExpiresAt))) {
    return { status: "error", reason: "invalid" };
  }
  return { status: "ready", paidPlan, testPlan, effectivePlan: featurePlan, testExpiresAt: record.testExpiresAt };
}

export function effectiveCardPlan(view: EntitlementView): PaidCardPlan | null {
  if (view.status !== "ready") return null;
  return view.effectivePlan === "none" ? null : view.effectivePlan;
}

export function paidStatusLabel(plan: EntitlementPlan): string {
  if (plan === "basic") return "Basic";
  if (plan === "pro") return "Pro";
  if (plan === "elite") return "Elite";
  return "No paid plan";
}

export function testStatusLabel(plan: EntitlementPlan): string | null {
  if (plan === "basic") return "Basic test";
  if (plan === "pro") return "Pro test";
  if (plan === "elite") return "Elite test";
  return null;
}

export function entitlementLabel(view: EntitlementView): string {
  if (view.status === "loading") return "Loading";
  if (view.status === "error") {
    if (view.reason === "auth") return "Sign in to see your account.";
    if (view.reason === "config") return "Account access is not available right now.";
    if (view.reason === "read") return "We could not check your account access. Paid features stay locked.";
    return "We could not read the account response. Paid features stay locked.";
  }
  const test = testStatusLabel(view.testPlan);
  if (view.paidPlan === "none" && !test) return "No paid access";
  if (!test) return paidStatusLabel(view.paidPlan);
  if (view.paidPlan === "none") return `No paid plan · ${test}`;
  return `Paid ${paidStatusLabel(view.paidPlan)} · ${test}`;
}

export function cardForceLocked(view: EntitlementView, openWithoutPlan: boolean): boolean {
  if (openWithoutPlan) return false;
  return effectiveCardPlan(view) === null;
}

export function isPaidPlan(value: string): value is PaidCardPlan {
  return (PAID as readonly string[]).includes(value);
}

/** Current plan follows the verified paid plan. Test access never selects it. */
export function isCurrentPaidPlan(view: EntitlementView, planName: string): boolean {
  if (view.status !== "ready" || view.paidPlan === "none") return false;
  const paidName = view.paidPlan === "basic" ? "Basic" : view.paidPlan === "pro" ? "Pro" : "Elite";
  return planName === paidName;
}
