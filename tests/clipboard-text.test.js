"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { newLine, buildAppendedText } = require("../lib/clipboard-text.js");

test("newLine is a line feed on every platform", () => {
  assert.equal(newLine(), "\n");
  assert.equal(newLine().includes("\r"), false);
});

test("append joins text without a separator", () => {
  assert.equal(buildAppendedText("hello", "world", false), "helloworld");
  assert.equal(buildAppendedText("", "world", false), "world");
});

test("append with a newline inserts a line feed and keeps existing breaks", () => {
  assert.equal(buildAppendedText("hello", "world", true), "hello\nworld");
  assert.equal(buildAppendedText("", "world", true), "\nworld");
  assert.equal(buildAppendedText("a\r\nb", "c", true), "a\r\nb\nc");
  assert.equal(buildAppendedText("あ", "い", true), "あ\nい");
});

test("non-strings are treated as empty clipboard or empty selection", () => {
  assert.equal(buildAppendedText(null, "a", false), "a");
  assert.equal(buildAppendedText("a", undefined, true), "a\n");
});

test("clipboard helper source does not branch on platform or carriage return", () => {
  const source = fs.readFileSync(path.join(__dirname, "../lib/clipboard-text.js"), "utf8");
  assert.match(source, /return "\\n"/);
  assert.equal(source.includes("\\r"), false);
  assert.equal(source.includes("navigator.platform"), false);
});
