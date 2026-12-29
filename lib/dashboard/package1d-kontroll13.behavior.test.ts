import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 13 mounted behavior", () => {
  it("binds an uncertain save to the edit that started it", () => {
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8");
    assert.match(bar, /editSessionId: requestIdentity.editSessionId/);
    assert.match(bar, /pendingBelongsToCurrent/);
    assert.match(bar, /Your earlier version is saved. Save your latest changes./);
    assert.match(bar, /reconcileSeq/);
    assert.match(bar, /Check saved draft/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll13-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll13_env_marker/);
    assert.match(source, /Changed other/);
    assert.match(source, /Your earlier version is saved/);
    assert.doesNotMatch(source, /user_id in \('" \+ USER_A/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL13_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll13-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 1200000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
