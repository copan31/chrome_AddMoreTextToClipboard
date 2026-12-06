"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function walkJs(dir, found) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJs(full, found);
    } else if (entry.name.endsWith(".js")) {
      found.push(full);
    }
  }
  return found;
}

function pngSize(relativePath) {
  const buf = fs.readFileSync(path.join(root, relativePath));
  assert.equal(buf.toString("ascii", 12, 16), "IHDR", relativePath);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test("manifest is a Manifest V3 extension with a narrow permission set", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "AddMoreTextToClipboard");
  assert.equal(manifest.version, "2.0.2");
  assert.equal(manifest.description, "Append selected text to clipboard.");
  assert.equal(manifest.minimum_chrome_version, "116");
  assert.equal(manifest.background.service_worker, "background-scripts/background-appendtexttoclipboard.js");
  assert.equal(manifest.background.persistent, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(manifest, "content_scripts"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(manifest, "host_permissions"), false);
  assert.deepEqual(manifest.permissions, [
    "activeTab",
    "scripting",
    "contextMenus",
    "notifications",
    "offscreen",
    "clipboardRead",
    "clipboardWrite"
  ]);
  assert.equal(manifest.commands["toggle-Append"].suggested_key.default, "Alt+C");
  assert.equal(manifest.commands["toggle-Append"].suggested_key.mac, "MacCtrl+C");
  assert.equal(manifest.commands["toggle-Append-With-New-Line"].suggested_key.default, "Alt+Shift+C");
  assert.equal(manifest.commands["toggle-Append-With-New-Line"].suggested_key.mac, "MacCtrl+Shift+C");
  assert.equal(manifest.commands["toggle-Append"].description, "Append text");
  assert.equal(manifest.commands["toggle-Append-With-New-Line"].description, "Append text with new line");
  assert.equal(manifest.action.default_title, "AddMoreTextToClipboard");
  assert.deepEqual(manifest.action.default_icon, {
    "32": "icons/icon-appendtexttoclipboard-32.png",
    "64": "icons/icon-appendtexttoclipboard-64.png",
    "128": "icons/icon-appendtexttoclipboard-128.png"
  });

  for (const [size, file] of Object.entries(manifest.icons)) {
    const actual = pngSize(file);
    assert.equal(actual.width, Number(size), file);
    assert.equal(actual.height, Number(size), file);
  }
});

test("service worker avoids Manifest V2 clipboard and extension APIs", () => {
  const source = read("background-scripts/background-appendtexttoclipboard.js");
  assert.match(source, /chrome\.runtime\.getURL\(/);
  assert.match(source, /chrome\.runtime\.onInstalled\.addListener/);
  assert.match(source, /chrome\.contextMenus\.onClicked\.addListener/);
  assert.match(source, /chrome\.commands\.onCommand\.addListener/);
  assert.match(source, /chrome\.scripting\.executeScript/);
  assert.match(source, /chrome\.offscreen\.createDocument/);
  assert.match(source, /reasons:\s*\["CLIPBOARD"\]/);
  assert.match(source, /Clear Clipboard!/);
  assert.match(source, /title: EXTENSION_NAME/);
  assert.match(source, /Shortcut not assigned:/);
  assert.match(source, /chrome\.commands\.getAll/);
  assert.match(source, /reason === "install"/);
  assert.match(source, /reason === "update"/);
  assert.match(source, /title: "Clear clipboard"/);
  assert.match(source, /chrome\.action\.setBadgeText/);
  assert.match(source, /chrome\.action\.setBadgeBackgroundColor/);
  assert.equal(source.includes("chrome.extension"), false);
  assert.equal(source.includes("browser."), false);
  assert.equal(source.includes("execCommand"), false);
  assert.equal(source.includes("document."), false);
  assert.equal(source.includes("chrome.tabs.executeScript"), false);
  assert.equal(source.includes("navigator.platform"), false);
  assert.equal(source.includes("\\r"), false);
});

test("offscreen document is the clipboard implementation", () => {
  const html = read("offscreen/offscreen.html");
  const source = read("offscreen/offscreen.js");
  assert.match(html, /src="\.\.\/lib\/clipboard-text\.js"/);
  assert.match(html, /src="offscreen\.js"/);
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/.test(html), false);
  assert.equal(/https?:\/\//.test(html), false);
  assert.match(source, /navigator\.clipboard\.readText/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /execCommand\("paste"\)/);
  assert.match(source, /execCommand\("copy"\)/);
  assert.equal(source.includes("chrome.extension"), false);
});

test("production scripts parse and do not call chrome.extension", () => {
  const files = walkJs(root, []).filter((file) => !file.includes(`${path.sep}tests${path.sep}`));
  assert.ok(files.length >= 4);
  for (const file of files) {
    execFileSync(process.execPath, ["--check", file], { cwd: root });
    const source = fs.readFileSync(file, "utf8");
    assert.equal(source.includes("chrome.extension"), false, file);
    assert.equal(/https?:\/\//.test(source), false, file);
  }
  assert.equal(fs.existsSync(path.join(root, "content-scripts")), false);
});
