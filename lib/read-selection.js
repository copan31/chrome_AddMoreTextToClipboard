"use strict";

// Injected into the tab that the user invoked. Must stay self-contained:
// chrome.scripting.executeScript serializes this function alone.

function readPageSelection() {
  let selected = "";
  try {
    if (typeof window.getSelection === "function") {
      const selection = window.getSelection();
      if (selection) {
        selected = selection.toString();
      }
    }
  } catch (error) {
    selected = "";
  }

  if (!selected) {
    try {
      const el = document.activeElement;
      if (
        el &&
        typeof el.value === "string" &&
        typeof el.selectionStart === "number" &&
        typeof el.selectionEnd === "number"
      ) {
        selected = el.value.substring(el.selectionStart, el.selectionEnd);
      }
    } catch (error) {
      selected = "";
    }
  }

  let focused = false;
  try {
    focused = document.hasFocus();
  } catch (error) {
    focused = false;
  }

  return {
    text: typeof selected === "string" ? selected : "",
    focused: !!focused
  };
}

// Prefer the focused frame so a shortcut does not append a stale selection
// from another frame, and does not clear the clipboard when the focus has text.
function chooseFrameSelection(results) {
  if (!Array.isArray(results)) {
    return "";
  }
  let focusedText = null;
  let anyText = "";
  for (const entry of results) {
    const result = entry && entry.result;
    if (!result || typeof result.text !== "string") {
      continue;
    }
    if (result.focused && focusedText === null) {
      focusedText = result.text;
    }
    if (!anyText && result.text) {
      anyText = result.text;
    }
  }
  if (focusedText !== null) {
    return focusedText;
  }
  return anyText;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    readPageSelection,
    chooseFrameSelection
  };
}
