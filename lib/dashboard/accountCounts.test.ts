import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countConnectedSocialAccounts } from "./accountCounts.ts";

describe("connected social account count", () => {
  it("counts one connected account per known platform and ignores the rest", () => {
    const count = countConnectedSocialAccounts([
      { platform: "tiktok", status: "connected" },
      { platform: "TikTok", status: "connected" },
      { platform: "instagram", status: "disconnected" },
      { platform: "youtube", status: "connected" },
      { platform: "x", status: "connected" },
      { platform: "facebook", status: "expired" },
    ]);
    assert.equal(count, 2);
  });

  it("returns zero for an empty successful read", () => {
    assert.equal(countConnectedSocialAccounts([]), 0);
  });
});
