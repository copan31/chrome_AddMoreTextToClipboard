"use strict";

// Manifest V3 service worker.
// Reads and writes go through the offscreen document: a service worker has no
// DOM and cannot read the clipboard. The selection is collected only after a
// shortcut or a context-menu click (activeTab + scripting), not by a
// content script on every site.

importScripts(
  chrome.runtime.getURL("lib/clipboard-text.js"),
  chrome.runtime.getURL("lib/read-selection.js")
);

const OFFSCREEN_DOCUMENT = "offscreen/offscreen.html";
const NOTIFICATION_ICON = "icons/icon-appendtexttoclipboard-64.png";
const MENU_APPEND = "contextMenu_appendtexttoclipboard";
const MENU_APPEND_WITH_LINE = "contextMenu_appendtexttoclipboard_withline";

let creatingOffscreen = null;
let menuSetup = null;
let clipboardQueue = Promise.resolve();

chrome.runtime.onInstalled.addListener(() => {
  ensureContextMenus().catch((error) => {
    console.error("Append Text To Clipboard: context menu setup failed", error);
  });
});

chrome.contextMenus.onClicked.addListener(onContextMenuClick);
chrome.commands.onCommand.addListener(onCommand);

function onContextMenuClick(info, tab) {
  let withNewLine;
  switch (info.menuItemId) {
    case MENU_APPEND:
      withNewLine = false;
      break;
    case MENU_APPEND_WITH_LINE:
      withNewLine = true;
      break;
    default:
      return;
  }
  enqueueClipboard(() => appendFromContextMenu(info, tab, withNewLine)).catch(reportClipboardError);
}

function onCommand(command) {
  let withNewLine;
  switch (command) {
    case "toggle-Append":
      withNewLine = false;
      break;
    case "toggle-Append-With-New-Line":
      withNewLine = true;
      break;
    default:
      return;
  }
  enqueueClipboard(() => appendFromActiveTab(withNewLine)).catch(reportClipboardError);
}

// Overlapping shortcuts must not read the clipboard before an earlier write finishes.
function enqueueClipboard(task) {
  const run = clipboardQueue.then(task, task);
  clipboardQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function ensureContextMenus() {
  if (menuSetup) {
    return menuSetup;
  }
  menuSetup = setupContextMenus().finally(() => {
    menuSetup = null;
  });
  return menuSetup;
}

async function setupContextMenus() {
  await chrome.contextMenus.removeAll();
  await chrome.contextMenus.create({
    id: MENU_APPEND,
    title: "Append",
    contexts: ["selection"]
  });
  await chrome.contextMenus.create({
    id: MENU_APPEND_WITH_LINE,
    title: "Append with newline",
    contexts: ["selection"]
  });
}

async function appendFromActiveTab(withNewLine) {
  const tabs = await chrome.tabs.query({ currentWindow: true, active: true });
  const tab = tabs && tabs[0];
  if (!tab || !Number.isInteger(tab.id) || tab.id < 0) {
    notify("Could not read the selection on this page.");
    return;
  }
  const selected = await readSelectionFromTab(tab.id);
  if (selected == null) {
    notify("Could not read the selection on this page.");
    return;
  }
  if (!selected) {
    await clearClipboard();
    return;
  }
  await appendText(selected, withNewLine);
}

async function appendFromContextMenu(info, tab, withNewLine) {
  let selected = "";
  if (tab && Number.isInteger(tab.id) && tab.id >= 0) {
    const frameId = Number.isInteger(info.frameId) ? info.frameId : undefined;
    const fromPage = await readSelectionFromTab(tab.id, frameId);
    if (typeof fromPage === "string") {
      selected = fromPage;
    }
  }
  // selectionText drops line breaks. Use it only when the page selection is empty
  // (some fields clear the DOM selection when the menu opens).
  if (!selected && typeof info.selectionText === "string") {
    selected = info.selectionText;
  }
  if (!selected) {
    return;
  }
  await appendText(selected, withNewLine);
}

async function readSelectionFromTab(tabId, frameId) {
  try {
    if (Number.isInteger(frameId)) {
      const results = await injectSelectionReader({ tabId, frameIds: [frameId] });
      const first = results && results[0] && results[0].result;
      if (!first || typeof first.text !== "string") {
        return "";
      }
      return first.text;
    }

    let results;
    try {
      results = await injectSelectionReader({ tabId, allFrames: true });
    } catch (allFramesError) {
      results = await injectSelectionReader({ tabId });
    }
    return chooseFrameSelection(results);
  } catch (error) {
    console.error("Append Text To Clipboard: could not read the selection", error);
    return null;
  }
}

function injectSelectionReader(target) {
  return chrome.scripting.executeScript({
    target,
    func: readPageSelection
  });
}

async function appendText(selectedText, withNewLine) {
  await clipboardRequest({
    type: "append",
    text: selectedText,
    withNewLine: !!withNewLine
  });
}

async function clearClipboard() {
  await clipboardRequest({ type: "clear" });
  notify("Clear text in clipboard!");
}

async function clipboardRequest(message) {
  const response = await sendToOffscreen(Object.assign({ target: "offscreen" }, message));
  if (!response || response.ok !== true) {
    const detail = response && response.error ? response.error : "Clipboard request failed";
    throw new Error(detail);
  }
  return response;
}

async function sendToOffscreen(message) {
  await ensureOffscreenDocument();
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    try {
      await chrome.offscreen.closeDocument();
    } catch (closeError) {
      // The document was already gone.
    }
    await ensureOffscreenDocument();
    return await chrome.runtime.sendMessage(message);
  }
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT);
  if (creatingOffscreen) {
    await creatingOffscreen;
  }
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl]
  });
  if (existing.length > 0) {
    return;
  }
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT,
    reasons: ["CLIPBOARD"],
    justification: "Read the current clipboard text and write the appended or cleared text back."
  });
  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

function notify(message) {
  try {
    const created = chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL(NOTIFICATION_ICON),
      title: "Append Text To Clipboard",
      message
    });
    if (created && typeof created.catch === "function") {
      created.catch((error) => {
        console.error("Append Text To Clipboard: notification failed", error);
      });
    }
  } catch (error) {
    console.error("Append Text To Clipboard: notification failed", error);
  }
}

function reportClipboardError(error) {
  console.error("Append Text To Clipboard:", error);
  notify("Could not update the clipboard.");
}
