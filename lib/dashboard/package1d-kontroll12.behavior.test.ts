import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 12 mounted behavior", () => {
  it("invalidates an older reload as soon as a replace is confirmed", () => {
    const bar = fs.readFileSync(path.join(root, "app/login/dashboard/_components/SaveDraftBar.tsx"), "utf8").replace(/\r\n/g, "\n");
    assert.match(bar, /editorAlive\.current = true/);
    assert.match(bar, /reloadSeq\.current \+= 1;\n    saveSeq\.current \+= 1;\n    void save\(false, true\)/);
    assert.match(bar, /Check saved draft/);
    assert.match(bar, /could not be confirmed/);
    assert.doesNotMatch(bar, /props\.onReplaceConfirmed\?\.\(\)/);
  });

  it("keeps an isolated behavior script for the disposable database", () => {
    const script = path.join(root, "scripts/package-1d-kontroll12-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /kontroll12_env_marker/);
    assert.match(source, /existing warriorplus ext7 offer must stay untouched/);
    assert.match(source, /to_jsonb\(user_offers\)/);
    assert.match(source, /confirmed_replace_during_held_read/);
    assert.doesNotMatch(source, /user_id in \('" \+ USER_A/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL12_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll12-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 900000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
