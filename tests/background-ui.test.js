"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const MENU_CLEAR = "contextMenu_appendtexttoclipboard_clear";
const SHORTCUT_NOTE =
  "Shortcut not assigned: Append text with new line. " +
  "Set it at chrome://extensions/shortcuts (another extension may already use it).";

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function settle() {
  for (let i = 0; i < 8; i++) {
    await flush();
  }
}

function loadBackground(commands) {
  const notifications = [];
  const menus = [];
  const badges = [];
  const messages = [];
  const errors = [];
  const timers = [];
  const listeners = { installed: [], menu: [], command: [] };
  const commandList = commands || [
    { name: "toggle-Append", description: "Append text", shortcut: "Alt+C" },
    { name: "toggle-Append-With-New-Line", description: "Append text with new line", shortcut: "" },
    { name: "_execute_action", description: "", shortcut: "" }
  ];

  const chrome = {
    runtime: {
      id: "test",
      getURL(file) {
        return "chrome-extension://test/" + file;
      },
      onInstalled: {
        addListener(fn) {
          listeners.installed.push(fn);
        }
      },
      getContexts: async () => [{ documentUrl: "chrome-extension://test/offscreen/offscreen.html" }],
      sendMessage: async (message) => {
        messages.push(message);
        return { ok: true };
      }
    },
    contextMenus: {
      onClicked: {
        addListener(fn) {
          listeners.menu.push(fn);
        }
      },
      removeAll: async () => {
        menus.length = 0;
      },
      create: async (props) => {
        menus.push(props);
        return props.id;
      }
    },
    commands: {
      onCommand: {
        addListener(fn) {
          listeners.command.push(fn);
        }
      },
      getAll: async () => commandList.map((command) => Object.assign({}, command))
    },
    notifications: {
      create: async (options) => {
        notifications.push(options);
        return "notification-id";
      }
    },
    action: {
      setBadgeBackgroundColor: async (options) => {
        badges.push({ type: "color", color: options.color });
      },
      setBadgeText: async (options) => {
        badges.push({ type: "text", text: options.text });
      }
    },
    offscreen: {
      createDocument: async () => {},
      closeDocument: async () => {}
    },
    tabs: {
      query: async () => [{ id: 1 }]
    },
    scripting: {
      executeScript: async () => [{ result: { text: "selected", focused: true } }]
    }
  };

  const sandbox = {
    chrome,
    console: {
      error(...args) {
        errors.push(args.map(String).join(" "));
      }
    },
    setTimeout(fn, ms) {
      const id = timers.length + 1;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimeout() {},
    Promise,
    importScripts() {}
  };
  const context = vm.createContext(sandbox);
  sandbox.importScripts = function importScripts(...urls) {
    for (const url of urls) {
      const relative = String(url).replace(/^chrome-extension:\/\/test\//, "");
      const code = fs.readFileSync(path.join(root, relative), "utf8");
      vm.runInContext(code, context, { filename: relative });
    }
  };
  vm.runInContext(
    fs.readFileSync(path.join(root, "background-scripts/background-appendtexttoclipboard.js"), "utf8"),
    context,
    { filename: "background-scripts/background-appendtexttoclipboard.js" }
  );

  return { context, chrome, notifications, menus, badges, messages, errors, timers, listeners };
}

function badgeTexts(harness) {
  return harness.badges.filter((entry) => entry.type === "text").map((entry) => entry.text);
}

test("install and update warn only for described commands with an empty shortcut", async () => {
  const harness = loadBackground();
  assert.equal(harness.listeners.installed.length, 1);

  harness.listeners.installed[0]({ reason: "install" });
  await settle();
  assert.deepEqual(harness.notifications.map((item) => item.message), [SHORTCUT_NOTE]);
  assert.equal(harness.notifications[0].title, "AddMoreTextToClipboard");
  assert.equal(harness.notifications[0].type, "basic");

  harness.notifications.length = 0;
  harness.listeners.installed[0]({ reason: "update" });
  await settle();
  assert.deepEqual(harness.notifications.map((item) => item.message), [SHORTCUT_NOTE]);

  harness.notifications.length = 0;
  harness.listeners.installed[0]({ reason: "chrome_update" });
  await settle();
  assert.deepEqual(harness.notifications, []);

  const assigned = loadBackground([
    { name: "toggle-Append", description: "Append text", shortcut: "Alt+C" },
    { name: "toggle-Append-With-New-Line", description: "Append text with new line", shortcut: "Alt+Shift+C" },
    { name: "_execute_action", description: "", shortcut: "" }
  ]);
  assigned.listeners.installed[0]({ reason: "install" });
  await settle();
  assert.deepEqual(assigned.notifications, []);
});

test("Clear clipboard menu clears through the queue and resets the badge", async () => {
  const harness = loadBackground();
  await harness.context.ensureContextMenus();
  const clearItem = harness.menus.find((item) => item.id === MENU_CLEAR);
  assert.equal(clearItem.title, "Clear clipboard");
  assert.equal(Array.from(clearItem.contexts).join(","), "page,editable,selection");

  harness.listeners.menu[0]({ menuItemId: MENU_CLEAR }, null);
  await settle();

  assert.deepEqual(
    harness.messages.map((message) => message.type),
    ["clear"]
  );
  assert.equal(harness.messages[0].target, "offscreen");
  assert.equal(harness.notifications.length, 1);
  assert.equal(harness.notifications[0].title, "AddMoreTextToClipboard");
  assert.equal(harness.notifications[0].message, "Clear Clipboard!");
  assert.equal(harness.badges.some((entry) => entry.type === "color" && entry.color === "#188038"), true);
  assert.deepEqual(badgeTexts(harness), ["CLR"]);
  assert.equal(harness.timers.length, 1);
  assert.equal(harness.timers[0].ms, 2000);

  harness.timers[0].fn();
  await settle();
  assert.deepEqual(badgeTexts(harness), ["CLR", ""]);
});

test("a successful append shows a plus badge and an empty selection still clears", async () => {
  const harness = loadBackground();
  harness.listeners.command[0]("toggle-Append");
  await settle();
  assert.deepEqual(harness.messages.map((message) => message.type), ["append"]);
  assert.equal(harness.messages[0].text, "selected");
  assert.equal(harness.messages[0].withNewLine, false);
  assert.deepEqual(badgeTexts(harness), ["+"]);
  assert.equal(harness.notifications.length, 0);

  harness.chrome.scripting.executeScript = async () => [{ result: { text: "", focused: true } }];
  harness.listeners.command[0]("toggle-Append");
  await settle();
  assert.deepEqual(harness.messages.map((message) => message.type), ["append", "clear"]);
  assert.equal(harness.notifications.length, 1);
  assert.equal(harness.notifications[0].title, "AddMoreTextToClipboard");
  assert.equal(harness.notifications[0].message, "Clear Clipboard!");
  assert.deepEqual(badgeTexts(harness), ["+", "CLR"]);
});

test("notify handles a rejected notifications.create promise", async () => {
  const harness = loadBackground();
  const unhandled = [];
  const onUnhandled = (error) => unhandled.push(error);
  process.on("unhandledRejection", onUnhandled);
  try {
    harness.chrome.notifications.create = () => Promise.reject(new Error("notifications denied"));
    harness.context.notify("Clear Clipboard!");
    await settle();
    assert.deepEqual(unhandled, []);
    assert.equal(harness.errors.some((line) => line.includes("notification failed")), true);
    assert.equal(harness.errors.some((line) => line.includes("notifications denied")), true);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
