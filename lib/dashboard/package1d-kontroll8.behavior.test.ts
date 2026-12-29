import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 8 mounted behavior", () => {
  it("keeps draft switching and copy recovery tied to the current edit", () => {
    const posts = fs.readFileSync(path.join(root, "app/login/dashboard/content-optimizer/posts/page.tsx"), "utf8");
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8");
    assert.match(posts, /clearActiveSearchChoice/);
    assert.match(posts, /selectedVaultOfferId \|\| selectedSearchSavedOffer\?\.id/);
    assert.match(bar, /autoaffi-pending-copy:/);
    assert.match(bar, /copyContentMatches/);
    assert.match(bar, /The separate copy changed after it was saved/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll8-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll8_env_marker/);
    assert.match(source, /ABORT/);
    assert.match(source, /Outside control/);
    assert.doesNotMatch(source, /kontroll3-sock/);
    assert.doesNotMatch(source, /55463/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL8_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll8-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 300000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
