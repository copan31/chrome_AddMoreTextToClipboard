"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

test("store zip keeps manifest.json at the archive root", () => {
  execFileSync(path.join(root, "scripts/package-store.sh"), [], {
    cwd: root,
    stdio: "pipe"
  });
  const version = require(path.join(root, "manifest.json")).version;
  const zipPath = path.join(root, "dist", `append-text-to-clipboard-${version}.zip`);
  const listing = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" });
  const names = listing.split("\n").map((line) => line.trim()).filter(Boolean);

  assert.ok(names.includes("manifest.json"));
  assert.ok(names.includes("LICENSE"));
  assert.ok(names.includes("background-scripts/background-appendtexttoclipboard.js"));
  assert.ok(names.includes("offscreen/offscreen.html"));
  assert.ok(names.includes("offscreen/offscreen.js"));
  assert.ok(names.includes("lib/clipboard-text.js"));
  assert.ok(names.includes("lib/read-selection.js"));
  assert.ok(names.includes("icons/icon-appendtexttoclipboard-32.png"));
  assert.ok(names.includes("icons/icon-appendtexttoclipboard-64.png"));
  assert.ok(names.includes("icons/icon-appendtexttoclipboard-128.png"));

  for (const name of names) {
    assert.equal(name.includes(".."), false, name);
    assert.equal(name.startsWith("tests/") || name === "tests", false, name);
    assert.equal(name.startsWith(".git"), false, name);
    assert.equal(name.startsWith("README"), false, name);
    assert.equal(name.includes("content-scripts"), false, name);
  }

  const packed = JSON.parse(execFileSync("unzip", ["-p", zipPath, "manifest.json"], { encoding: "utf8" }));
  assert.equal(packed.manifest_version, 3);
  assert.equal(packed.version, version);
  assert.equal(Object.prototype.hasOwnProperty.call(packed, "content_scripts"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(packed, "host_permissions"), false);
});
