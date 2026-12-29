import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { countActiveRecurringPlatforms, postsPublishedRead, verifiedStartSteps } from "./glanceMetrics.ts";

describe("at a glance counts", () => {
  it("counts activated recurring platforms and rejects a malformed read", () => {
    assert.equal(
      countActiveRecurringPlatforms({
        autoaffi: { active: true },
        clickfunnels: { active: false },
        systeme: { active: true },
      }),
      2
    );
    assert.equal(countActiveRecurringPlatforms({}), 0);
    assert.equal(countActiveRecurringPlatforms(null), null);
    assert.equal(countActiveRecurringPlatforms([{ active: true }]), null);
  });

  it("keeps published posts unavailable instead of showing zero", () => {
    assert.deepEqual(postsPublishedRead(), { status: "unavailable" });
  });

  it("counts verified social and offer reads and completes the third step only from a saved draft", () => {
    assert.deepEqual(
      verifiedStartSteps({ status: "ready", count: 2 }, { status: "ready", count: 1 }),
      { status: "ready", count: 2 }
    );
    assert.deepEqual(
      verifiedStartSteps({ status: "ready", count: 2 }, { status: "ready", count: 1 }, { status: "ready", count: 1 }),
      { status: "ready", count: 3 }
    );
    assert.deepEqual(
      verifiedStartSteps({ status: "ready", count: 2 }, { status: "ready", count: 1 }, { status: "unavailable" }),
      { status: "ready", count: 2 }
    );
    assert.deepEqual(
      verifiedStartSteps({ status: "ready", count: 0 }, { status: "ready", count: 4 }),
      { status: "ready", count: 1 }
    );
    assert.deepEqual(
      verifiedStartSteps({ status: "loading" }, { status: "ready", count: 1 }),
      { status: "loading" }
    );
    assert.deepEqual(
      verifiedStartSteps({ status: "error" }, { status: "ready", count: 1 }),
      { status: "error" }
    );
  });
});

describe("saved offer count", () => {
  it("counts only the signed-in user's offers and leaves the list response alone", () => {
    const route = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../app/api/affiliate/products/list/route.ts"),
      "utf8"
    );
    const countBranch = route.slice(route.indexOf('get("total") === "1"'), route.indexOf("const limit"));
    const listQuery = route.slice(route.indexOf("const limit"), route.indexOf("const { data, error }"));
    assert.match(route, /if \(!userId\)/);
    assert.match(route, /status: 401/);
    assert.match(countBranch, /\.eq\("user_id", userId\)/);
    assert.match(countBranch, /head: true/);
    assert.doesNotMatch(countBranch, /searchParams\.get\("user/);
    assert.match(listQuery, /\.eq\("user_id", userId\)/);
    assert.match(route, /count: items\.length/);
    assert.match(route, /items,/);
  });
});
