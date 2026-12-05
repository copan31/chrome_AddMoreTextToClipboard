"use strict";

// Shared by the service worker, the offscreen document, and the node tests.
// The separator is always a line feed. Manifest V2 used a carriage return on
// macOS, and those appended lines collapsed into one.

function newLine() {
  return "\n";
}

function buildAppendedText(current, addition, withNewLine) {
  const base = typeof current === "string" ? current : "";
  const extra = typeof addition === "string" ? addition : "";
  if (withNewLine) {
    return base + newLine() + extra;
  }
  return base + extra;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    newLine,
    buildAppendedText
  };
}
