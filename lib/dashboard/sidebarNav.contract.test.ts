import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("grouped dashboard sidebar", () => {
  it("keeps the approved groups, billing, and existing destinations", () => {
    const source = readFileSync("components/Sidebar.tsx", "utf8");
    for (const label of ["Today", "Opportunities", "Account", "Also available"]) {
      assert.match(source, new RegExp(`label: "${label}"`));
    }
    for (const href of [
      "/login/dashboard",
      "/login/dashboard/affiliate",
      "/login/dashboard/content-optimizer/posts",
      "/login/dashboard/content-optimizer/reels",
      "/login/dashboard/leads-hub",
      "/login/dashboard/contact-manager",
      "/login/dashboard/social-accounts",
      "/login/dashboard/campaigns",
      "/login/dashboard/settings",
      "/login/dashboard/smart-suggestions",
      "/login/dashboard/lead-detection",
      "/login/dashboard/payments-integrations",
      "/login/dashboard/payouts",
    ]) {
      assert.match(source, new RegExp(href.replaceAll("/", "\\/")));
    }
    assert.match(source, />\s*Billing\s*</);
    assert.match(source, /md:sticky/);
    assert.match(source, /aria-label="Close menu"/);
    assert.doesNotMatch(source, /LeadOpportunity/);
  });
});
