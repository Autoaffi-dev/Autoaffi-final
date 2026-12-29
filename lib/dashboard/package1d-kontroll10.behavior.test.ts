import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 10 mounted behavior", () => {
  it("binds reload to the click and keeps the Posts link block on that edit", () => {
    const posts = fs.readFileSync(path.join(root, "app/login/dashboard/content-optimizer/posts/page.tsx"), "utf8");
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8");
    assert.match(bar, /reloadIdentityCurrent/);
    assert.match(bar, /You can try again/);
    assert.match(posts, /reloadLinkBlock/);
    assert.match(posts, /setReloadLinkBlock\(null\)/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll10-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll10_env_marker/);
    assert.match(source, /reserved offer id already exists/);
    assert.match(source, /OLDER after/);
    assert.doesNotMatch(source, /client_draft_key like 'draft-%'/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL10_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll10-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 540000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
