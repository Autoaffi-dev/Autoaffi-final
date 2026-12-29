import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

describe("package 1d kontroll 7 mounted behavior", () => {
  it("keeps a browser behavior script that checks account, product, conflict, and copy outcomes", () => {
    const script = path.join(root, "scripts/package-1d-kontroll7-behavior.py");
    assert.equal(fs.existsSync(script), true);
    const source = fs.readFileSync(script, "utf8");
    assert.match(source, /warriorplus/);
    assert.match(source, /external_id": "ext7"/);
    assert.match(source, /Save as a separate copy/);
    assert.match(source, /Replace the newer saved version/);
    assert.match(source, /390/);
    assert.match(source, /1440/);
  });

  it("runs the mounted checks when a local server is named", { skip: !process.env.AUTOAFFI_KONTROLL7_BEHAVIOR_BASE }, () => {
    const result = spawnSync("python3", [path.join(root, "scripts/package-1d-kontroll7-behavior.py")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      timeout: 240000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
