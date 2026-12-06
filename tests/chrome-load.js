"use strict";

// Load the unpacked extension in Chrome and append text through the offscreen document.
// Headless is tried first. If that cannot load the extension or the clipboard,
// the same check runs under xvfb.

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const CHROME = process.env.CHROME_BIN || "google-chrome";

const EXPRESSION = `(async () => {
  const manifest = chrome.runtime.getManifest();
  const iconUrl = chrome.runtime.getURL("icons/icon-appendtexttoclipboard-64.png");
  const commands = await chrome.commands.getAll();
  const notificationId = await chrome.notifications.create({
    type: "basic",
    iconUrl,
    title: "AddMoreTextToClipboard",
    message: "Clear Clipboard!"
  });
  if (typeof ensureContextMenus === "function") {
    await ensureContextMenus();
  }
  let clearMenu = false;
  try {
    await chrome.contextMenus.update("contextMenu_appendtexttoclipboard_clear", {
      title: "Clear clipboard",
      contexts: ["page", "editable", "selection"]
    });
    clearMenu = true;
  } catch (error) {
    clearMenu = false;
  }
  const offscreenUrl = chrome.runtime.getURL("offscreen/offscreen.html");
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl]
  });
  if (existing.length === 0) {
    await chrome.offscreen.createDocument({
      url: "offscreen/offscreen.html",
      reasons: ["CLIPBOARD"],
      justification: "Verify clipboard append in the offscreen document."
    });
  }
  async function clip(message) {
    let lastError = new Error("clipboard request was not sent");
    for (let attempt = 0; attempt < 3; attempt++) {
      let timer = null;
      try {
        const response = await Promise.race([
          chrome.runtime.sendMessage(Object.assign({ target: "offscreen" }, message)),
          new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error(message.type + " timed out")), 4000);
          })
        ]);
        if (response && response.ok) {
          return response;
        }
        lastError = new Error(response && response.error ? response.error : "clipboard request failed");
      } catch (error) {
        lastError = error;
      } finally {
        clearTimeout(timer);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw lastError;
  }
  try {
    await clip({ type: "clear" });
    await clip({ type: "append", text: "attc-foo", withNewLine: false });
    const first = await clip({ type: "read" });
    await clip({ type: "append", text: "attc-bar", withNewLine: true });
    const second = await clip({ type: "read" });
    await clip({ type: "clear" });
    const cleared = await clip({ type: "read" });
    return {
      id: chrome.runtime.id,
      version: manifest.version,
      manifestVersion: manifest.manifest_version,
      permissions: manifest.permissions,
      hasContentScripts: Object.prototype.hasOwnProperty.call(manifest, "content_scripts"),
      hasHostPermissions: Object.prototype.hasOwnProperty.call(manifest, "host_permissions"),
      iconUrl,
      notificationId,
      clearMenu,
      actionTitle: manifest.action && manifest.action.default_title,
      newline: buildAppendedText("a", "b", true),
      commands: commands.map((command) => ({
        name: command.name,
        description: command.description,
        shortcut: command.shortcut || ""
      })),
      first: first.text,
      second: second.text,
      cleared: cleared.text,
      globals: {
        buildAppendedText: typeof buildAppendedText,
        readPageSelection: typeof readPageSelection,
        ensureContextMenus: typeof ensureContextMenus
      }
    };
  } finally {
    try {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "clear" });
    } catch (error) {
      // The attempt already failed or the document is closing.
    }
  }
})()`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: pathname, timeout: 2000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("devtools timeout")));
    req.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServiceWorker(port, child) {
  const deadline = Date.now() + 20000;
  let last = [];
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error("Chrome exited early with code " + child.exitCode);
    }
    if (stderrHasExtensionBlock(child.stderrText || "")) {
      throw new Error("This Chrome build ignores --load-extension. Set CHROME_BIN to Chrome for Testing or Chromium.");
    }
    try {
      const list = await getJson(port, "/json/list");
      last = list;
      const sw = list.find((target) =>
        target.type === "service_worker" &&
        typeof target.url === "string" &&
        target.url.includes("background-appendtexttoclipboard.js") &&
        target.webSocketDebuggerUrl
      );
      if (sw) {
        return sw;
      }
    } catch (error) {
      // Chrome is still starting.
    }
    await sleep(200);
  }
  const summary = last.map((target) => target.type + " " + target.url).join("\n");
  throw new Error("Service worker target not found.\n" + summary);
}

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error("CDP evaluate timed out"));
    }, 20000);
    ws.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("DevTools websocket failed"));
    });
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          expression,
          awaitPromise: true,
          returnByValue: true
        }
      }));
    });
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) {
        return;
      }
      clearTimeout(timeout);
      ws.close();
      if (message.error) {
        reject(new Error(JSON.stringify(message.error)));
        return;
      }
      const result = message.result;
      if (result.exceptionDetails) {
        const details = result.exceptionDetails;
        const text = details.exception && details.exception.description
          ? details.exception.description
          : JSON.stringify(details);
        reject(new Error(text));
        return;
      }
      resolve(result.result && result.result.value);
    });
  });
}

function stderrHasExtensionBlock(stderr) {
  return stderr.includes("load-extension is not allowed") ||
    stderr.includes("disable-extensions-except is not allowed");
}

function relevantLog(stderr) {
  return stderr
    .split("\n")
    .filter((line) => /error|fail|extension|manifest|worker|clipboard/i.test(line))
    .slice(-30)
    .join("\n");
}

async function launchAndCheck(mode) {
  const port = await freePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "append-text-chrome-"));
  const chromeArgs = [
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-background-timer-throttling",
    "--enable-extensions",
    "--disable-features=DisableLoadExtensionCommandLineSwitch",
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${userDataDir}`,
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    "about:blank"
  ];
  if (mode === "headless") {
    chromeArgs.unshift("--headless=new");
  }

  const command = mode === "xvfb" ? "xvfb-run" : CHROME;
  const args = mode === "xvfb" ? ["-a", CHROME, ...chromeArgs] : chromeArgs;
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    detached: true
  });
  let stderr = "";
  child.stderrText = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
    if (stderr.length > 200000) {
      stderr = stderr.slice(-200000);
    }
    child.stderrText = stderr;
  });
  child.stdout.on("data", () => {});

  try {
    const sw = await waitForServiceWorker(port, child);
    const result = await evaluate(sw.webSocketDebuggerUrl, EXPRESSION);
    return result;
  } catch (error) {
    error.message += "\n" + relevantLog(stderr);
    throw error;
  } finally {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (killError) {
      child.kill("SIGKILL");
    }
    await sleep(300);
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

function assertResult(result) {
  const failures = [];
  function check(condition, message) {
    if (!condition) {
      failures.push(message);
    }
  }
  check(result && result.manifestVersion === 3, "manifest_version");
  check(result && result.version === "2.0.2", "version " + (result && result.version));
  check(result.hasContentScripts === false, "content_scripts present");
  check(result.hasHostPermissions === false, "host_permissions present");
  check(result.newline === "a\nb", "newline " + JSON.stringify(result.newline));
  check(typeof result.iconUrl === "string" && result.iconUrl.startsWith("chrome-extension://"), "getURL");
  check(result.iconUrl.endsWith("/icons/icon-appendtexttoclipboard-64.png"), "icon path " + result.iconUrl);
  check(typeof result.notificationId === "string" && result.notificationId.length > 0, "notification was not created");
  const permissions = new Set(result.permissions);
  for (const name of [
    "activeTab",
    "scripting",
    "contextMenus",
    "notifications",
    "offscreen",
    "clipboardRead",
    "clipboardWrite"
  ]) {
    check(permissions.has(name), "missing permission " + name);
  }
  check(permissions.size === 7, "unexpected permissions " + (result.permissions || []).join(","));
  const names = new Set((result.commands || []).map((command) => command.name));
  check(names.has("toggle-Append"), "missing toggle-Append");
  check(names.has("toggle-Append-With-New-Line"), "missing newline command");
  const shortcutOf = (name) => {
    const command = (result.commands || []).find((item) => item.name === name);
    return command ? command.shortcut : "";
  };
  check(shortcutOf("toggle-Append") === "Alt+C", "fresh profile shortcut toggle-Append " + shortcutOf("toggle-Append"));
  check(shortcutOf("toggle-Append-With-New-Line") === "Alt+N", "fresh profile shortcut toggle-Append-With-New-Line " + shortcutOf("toggle-Append-With-New-Line"));
  check(result.clearMenu === true, "Clear clipboard menu was not created");
  check(result.actionTitle === "AddMoreTextToClipboard", "action title " + result.actionTitle);
  check(result.globals.buildAppendedText === "function", "buildAppendedText was not loaded");
  check(result.globals.readPageSelection === "function", "readPageSelection was not loaded");
  check(result.globals.ensureContextMenus === "function", "ensureContextMenus was not loaded");
  check(result.first === "attc-foo", "clipboard after append " + JSON.stringify(result.first));
  check(result.second === "attc-foo\nattc-bar", "clipboard after newline append " + JSON.stringify(result.second));
  check(!String(result.second).includes("\r"), "appended text contains a carriage return");
  check(result.cleared === "", "clipboard after clear " + JSON.stringify(result.cleared));
  if (failures.length) {
    throw new Error(failures.join("\n") + "\n" + JSON.stringify(result, null, 2));
  }
}

async function main() {
  const modes = ["headless", "xvfb"];
  let lastError = null;
  for (const mode of modes) {
    try {
      const result = await launchAndCheck(mode);
      assertResult(result);
      console.log("Chrome load OK (" + mode + ")");
      console.log(JSON.stringify({
        id: result.id,
        version: result.version,
        commands: result.commands,
        clearMenu: result.clearMenu,
        actionTitle: result.actionTitle,
        first: result.first,
        second: result.second,
        cleared: result.cleared
      }, null, 2));
      return;
    } catch (error) {
      lastError = error;
      console.error("Attempt failed (" + mode + "):\n" + error.message);
    }
  }
  throw lastError;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
