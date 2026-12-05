"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readPageSelection, chooseFrameSelection } = require("../lib/read-selection.js");

function withDom(dom, fn) {
  const previousWindow = global.window;
  const previousDocument = global.document;
  global.window = dom.window;
  global.document = dom.document;
  try {
    return fn();
  } finally {
    if (previousWindow === undefined) {
      delete global.window;
    } else {
      global.window = previousWindow;
    }
    if (previousDocument === undefined) {
      delete global.document;
    } else {
      global.document = previousDocument;
    }
  }
}

test("reads window.getSelection", () => {
  const result = withDom({
    window: {
      getSelection() {
        return { toString() { return "page text"; } };
      }
    },
    document: {
      activeElement: null,
      hasFocus() { return true; }
    }
  }, () => readPageSelection());
  assert.deepEqual(result, { text: "page text", focused: true });
});

test("reads a text control when the window selection is empty", () => {
  const result = withDom({
    window: {
      getSelection() {
        return { toString() { return ""; } };
      }
    },
    document: {
      activeElement: {
        value: "abcdef",
        selectionStart: 1,
        selectionEnd: 4
      },
      hasFocus() { return true; }
    }
  }, () => readPageSelection());
  assert.equal(result.text, "bcd");
});

test("ignores the active element when it is not a text control", () => {
  const result = withDom({
    window: {
      getSelection() {
        return null;
      }
    },
    document: {
      activeElement: { value: "no selection range" },
      hasFocus() { return false; }
    }
  }, () => readPageSelection());
  assert.deepEqual(result, { text: "", focused: false });
});

test("survives a page that throws while reading the selection", () => {
  const result = withDom({
    window: {
      getSelection() {
        throw new Error("blocked");
      }
    },
    document: {
      get activeElement() {
        throw new Error("blocked");
      },
      hasFocus() {
        throw new Error("blocked");
      }
    }
  }, () => readPageSelection());
  assert.deepEqual(result, { text: "", focused: false });
});

test("injected function does not close over extension APIs", () => {
  const source = readPageSelection.toString();
  assert.equal(source.includes("chrome"), false);
  assert.equal(source.includes("buildAppendedText"), false);
});

test("focused empty selection wins over text in another frame", () => {
  assert.equal(chooseFrameSelection([
    { result: { text: "iframe", focused: false } },
    { result: { text: "", focused: true } }
  ]), "");
});

test("uses the focused frame's selection", () => {
  assert.equal(chooseFrameSelection([
    { result: { text: "other", focused: false } },
    { result: { text: "chosen", focused: true } }
  ]), "chosen");
});

test("falls back to the first non-empty selection when no frame is focused", () => {
  assert.equal(chooseFrameSelection([
    { result: { text: "", focused: false } },
    { result: { text: "first", focused: false } },
    { result: { text: "second", focused: false } }
  ]), "first");
});

test("ignores malformed frame results", () => {
  assert.equal(chooseFrameSelection(null), "");
  assert.equal(chooseFrameSelection([
    null,
    {},
    { result: null },
    { result: { text: 1, focused: true } }
  ]), "");
});
