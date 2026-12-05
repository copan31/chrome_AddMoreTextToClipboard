"use strict";

// Service workers cannot read the clipboard. This offscreen document can.
// navigator.clipboard is the primary path. A copy/paste command covers Chrome
// versions where the async clipboard API rejects in an unfocused offscreen
// document. writeText("") does not clear the clipboard: an empty payload is
// written from a copy event instead.

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== "offscreen" || sender.id !== chrome.runtime.id) {
    return false;
  }
  handleClipboardMessage(message)
    .then(sendResponse)
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      });
    });
  return true;
});

async function handleClipboardMessage(message) {
  if (message.type === "read") {
    const text = await readClipboardText();
    return { ok: true, text };
  }
  if (message.type === "clear") {
    await writeClipboardText("");
    return { ok: true };
  }
  if (message.type === "append") {
    if (typeof message.text !== "string") {
      return { ok: false, error: "Append text must be a string" };
    }
    const current = await readClipboardText();
    const next = buildAppendedText(current, message.text, !!message.withNewLine);
    await writeClipboardText(next);
    return { ok: true };
  }
  return { ok: false, error: "Unknown clipboard request" };
}

async function readClipboardText() {
  let clipboardError = null;
  if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
    try {
      const text = await navigator.clipboard.readText();
      return typeof text === "string" ? text : "";
    } catch (error) {
      // An empty clipboard has no text/plain item.
      if (error && error.name === "NotFoundError") {
        return "";
      }
      clipboardError = error;
    }
  }
  try {
    return readClipboardWithExecCommand();
  } catch (execError) {
    const first = clipboardError
      ? clipboardError.name + ": " + clipboardError.message
      : "clipboard API unavailable";
    throw new Error("Could not read the clipboard (" + first + "; " + execError.message + ")");
  }
}

async function writeClipboardText(text) {
  const value = typeof text === "string" ? text : "";
  // Chrome resolves writeText("") without changing the clipboard.
  if (value === "") {
    writeClipboardWithCopyEvent("");
    return;
  }
  let clipboardError = null;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch (error) {
      clipboardError = error;
    }
  }
  try {
    writeClipboardWithCopyEvent(value);
  } catch (execError) {
    const first = clipboardError
      ? clipboardError.name + ": " + clipboardError.message
      : "clipboard API unavailable";
    throw new Error("Could not write the clipboard (" + first + "; " + execError.message + ")");
  }
}

function readClipboardWithExecCommand() {
  const textarea = document.createElement("textarea");
  textarea.setAttribute("aria-hidden", "true");
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    const ok = document.execCommand("paste");
    if (!ok) {
      throw new Error("execCommand('paste') returned false");
    }
    return textarea.value;
  } finally {
    textarea.remove();
  }
}

function writeClipboardWithCopyEvent(text) {
  let copied = false;
  const onCopy = (event) => {
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    copied = true;
  };
  document.addEventListener("copy", onCopy, true);
  const textarea = document.createElement("textarea");
  textarea.setAttribute("aria-hidden", "true");
  // An empty control does not fire copy. Select a placeholder; the event overrides it.
  textarea.value = text ? text : " ";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    if (!ok || !copied) {
      throw new Error("execCommand('copy') did not update the clipboard");
    }
  } finally {
    document.removeEventListener("copy", onCopy, true);
    textarea.remove();
  }
}
