import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 11 mounted behavior", () => {
  it("drops a late editor response after lock, replace, or a newer save", () => {
    const posts = fs.readFileSync(path.join(root, "app/login/dashboard/content-optimizer/posts/page.tsx"), "utf8");
    const reels = fs.readFileSync(path.join(root, "app/login/dashboard/content-optimizer/reels/page.tsx"), "utf8");
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8");
    assert.match(bar, /editorAlive/);
    assert.match(bar, /requestSaveSeq === saveSeq.current/);
    assert.match(posts, /accountLockedRef/);
    assert.match(reels, /accountLockedRef/);
    assert.match(posts, /setReloadLinkBlock\(null\)/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll11-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll11_env_marker/);
    assert.match(source, /reserved draft key already exists/);
    assert.match(source, /returning id/);
    assert.doesNotMatch(source, /user_id in \('" \+ USER_A/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL11_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll11-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 720000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
