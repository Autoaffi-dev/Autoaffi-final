import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 9 mounted behavior", () => {
  it("resets the Posts product choice on reload and isolates copy attempts", () => {
    const posts = fs.readFileSync(path.join(root, "app/login/dashboard/content-optimizer/posts/page.tsx"), "utf8");
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8");
    assert.match(posts, /onReloadStart/);
    assert.match(posts, /clearActiveSearchChoice/);
    assert.match(bar, /identifiedConflict/);
    assert.match(bar, /Save this text as a new separate copy/);
    assert.match(bar, /pendingCopyDraftKey/);
    assert.doesNotMatch(bar, /pendingCopyOpenKey/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll9-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll9_env_marker/);
    assert.match(source, /ABORT/);
    assert.match(source, /grant_cases/);
    assert.match(source, /prior-unrelated-local1/);
    assert.match(source, /kontroll3-sock/);
    assert.match(source, /did not abort/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL9_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll9-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 420000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
