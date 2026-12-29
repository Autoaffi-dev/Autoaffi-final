import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 14 mounted behavior", () => {
  it("protects an accepted reload from an older saved-draft check", () => {
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8");
    assert.match(bar, /function reloadDraftId/);
    assert.match(bar, /reconcileSeq\.current \+= 1;/);
    assert.match(bar, /The saved draft is open again/);
    assert.match(bar, /restorePendingCheck/);
    const reels = fs.readFileSync(path.join(root, "app/login/dashboard/content-optimizer/reels/page.tsx"), "utf8");
    assert.match(reels, /onReloadDraft=\{\(draft\) => \{[\s\S]*bumpEditSession\(\);/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll14-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll14_env_marker/);
    assert.match(source, /Newer remote/);
    assert.match(source, /Text after load/);
    assert.doesNotMatch(source, /user_id in \('" \+ USER_A/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll14-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 1200000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
