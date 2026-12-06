# AddMoreTextToClipboard

Append the current selection to the clipboard. This is the Manifest V3 build (2.0.1) for current Chrome. Manifest V2 extensions no longer run, and the previous listing was removed from the Chrome Web Store.

## 概要

選択中のテキストを、クリップボードを置き換えずに追記する Chrome 拡張機能です。

- **Alt+C**（Windows / Linux）または **Control+C**（Mac）— 選択テキストをクリップボードへ追記
- **Alt+Shift+C**（Windows / Linux）または **Control+Shift+C**（Mac）— 改行（`\n`）してから追記
- 選択範囲の右クリック — **Append** / **Append with newline**
- ショートカットを押したときに何も選択されていない場合は、クリップボードのテキストを消去し、通知「Clear text in clipboard!」を表示します
- ショートカットは `chrome://extensions/shortcuts` で変更できます

改行は常に `\n` です。旧版は macOS で `\r` を使っていたため、追記した行が 1 行に潰れていました。

## What it does

- **Alt+C** (Windows/Linux) or **Control+C** (Mac) appends the selection.
- **Alt+Shift+C** (Windows/Linux) or **Control+Shift+C** (Mac) appends the selection after a newline (`\n`).
- The context menu on a selection has **Append** and **Append with newline**.
- A shortcut with nothing selected clears the clipboard text and shows the notification "Clear text in clipboard!".

The shortcut also reads the selection inside a text field and inside the focused frame. On a page the extension cannot access (for example `chrome://`), the clipboard is left unchanged and a notification says the selection could not be read.

Windows and Linux use **Alt+C** and **Alt+Shift+C**. Mac uses **Control+C** and **Control+Shift+C**. In the manifest, Chrome calls the Mac Control key `MacCtrl` (the real Control key, not Command). Suggested shortcuts are applied only when they are free. You can change them at `chrome://extensions/shortcuts`.

The sibling Firefox add-on is [firefox_AddMoreTextToClipboard](https://github.com/copan31/firefox_AddMoreTextToClipboard). Commands, menu labels, and the clear-on-empty shortcut match that add-on. Newlines here are always `\n`. The Firefox add-on still writes a carriage return on macOS.

Original extension by kppk05.

## Install unpacked

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this directory (the folder that contains `manifest.json`).

Chrome 116 or newer is required.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Read the selection on the tab where you pressed the shortcut or used the menu. |
| `scripting` | Run that selection reader once, in that tab only. |
| `contextMenus` | Show **Append** and **Append with newline** on a selection. |
| `notifications` | Tell you when a shortcut cleared the clipboard, or when the page could not be read. |
| `clipboardRead` | Read the current clipboard text so the selection can be appended. |
| `clipboardWrite` | Write the appended text, or clear the clipboard. |
| `offscreen` | Read and write the clipboard from an offscreen document. A service worker cannot read the clipboard. |

There are no host permissions. A content script is not injected into every site. Selected text and clipboard contents stay on the device. See [PRIVACY.md](PRIVACY.md).

## How clipboard access works

The Manifest V2 background page created a textarea and called `document.execCommand`. A service worker has no document, so that path cannot run.

The service worker opens one offscreen document (reason `CLIPBOARD`). That document reads and writes with `navigator.clipboard`, then falls back to a copy or paste command in the same document if the async API rejects. Read and write stay in one place so the append is a single read-modify-write, including on Chrome versions before 157 (157 can write from the service worker, but still cannot read there).

Clearing does not call `writeText("")`. Chrome accepts that call and leaves the previous text in place. The offscreen document clears by handling the `copy` event and setting an empty payload, which is what the Manifest V2 background page did.

`chrome.runtime.getURL` is used for the offscreen page and the notification icon. `chrome.extension.getURL` is not part of Manifest V3.

## Build a Chrome Web Store zip

From the repository root:

```bash
./scripts/package-store.sh
```

This writes `dist/append-text-to-clipboard-<version>.zip`. `manifest.json` is at the root of the zip. Upload that file in the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole). Do not zip the parent folder (a zip whose top entry is a directory is rejected).

An optional argument sets the output path:

```bash
./scripts/package-store.sh /tmp/append-text-to-clipboard.zip
```

The package contains `manifest.json`, `LICENSE`, the service worker, the offscreen document, the shared library, and the icons. Tests, this README, and `.git` are omitted. The script refuses to pack a manifest that declares content scripts or host permissions.

### Store listing checklist

- Single purpose: append selected text to the clipboard.
- Privacy policy URL: publish `PRIVACY.md`, or link to it from the GitHub repository.
- Permission justifications: use the table above.
- Screenshots: the context menu on a selection, and the clipboard after appending with a shortcut.
- The 128px icon is `icons/icon-appendtexttoclipboard-128.png`.

## Development checks

```bash
node --test tests/*.test.js
CHROME_BIN=/path/to/chrome node tests/chrome-load.js
```

The first command checks the manifest, the newline helper, selection reading, and the store zip. The second loads the unpacked extension and appends text through the offscreen document (headless, then a virtual display if the clipboard or the service worker is unavailable).

Branded Google Chrome ignores `--load-extension`. Point `CHROME_BIN` at [Chrome for Testing](https://developer.chrome.com/blog/chrome-for-testing) or Chromium. `google-chrome` is used when `CHROME_BIN` is unset.
