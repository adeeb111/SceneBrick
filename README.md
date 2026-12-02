<p align="center"><img src="assets/logo-1024.png" width="96" alt="SceneBrick"></p>

<h1 align="center">SceneBrick</h1>
<p align="center"><b>Capture. Create. Animate.</b><br>A one-key screenshot tool outside, a full visual workstation inside. Offline, no admin needed.</p>

<p align="center"><a href="https://github.com/adeeb111/SceneBrick/releases/latest"><b>Download for Windows</b></a> · <a href="https://adeeb111.github.io/SceneBrick/">Website</a></p>

![Home](site/img/home-light.webp)

## What it does

| | |
|---|---|
| **Capture** | Print Screen: drag a region, click a window or take the whole screen. Arrows, boxes, steps, text, highlight, black-out. Copy, save, pin on screen or send to Edit. |
| **Scrolling capture** | Long pages joined into one picture. |
| **Screen video** | Reel (9:16), square or wide. No sound. MP4 straight to Videos. |
| **Collect** | Every capture in a collection as cards. Search the text inside pictures. Compare, stitch, send to phone. |
| **Evidence mode** | Originals never change, SHA-256 recorded, history kept, never cleaned up. |
| **Edit** | Layers, masks, selections, clone and heal, straighten, adjust, AI cut-out (on this PC). |
| **Draw** | Diagrams with device icons, link types, network kit, Mermaid and CLI paste, hand-drawn looks. |
| **Story** | Screenshots into scenes with camera moves and marks. MP4, GIF, storyboard, web page, subtitles. |
| **Export** | Word, PDF, PowerPoint, Markdown, long strips, contact sheets, framed pictures. Metadata always stripped. |
| **Automate** | Recipes over a whole collection: black out private info, shrink, number, frame, export. |

![Capture](site/img/capture.webp)

## Promises

- **Offline.** No network code, no telemetry, no account. Nothing uploads.
- **No admin.** Per-user install. The hotkey is a normal Windows hotkey, not a keyboard hook.
- **Light.** Only the tray runs between captures.
- **Private.** Black-outs are burned into the pixels before anything is written.
- **Keyboard.** The basics work without a mouse: Tab, arrows, Enter, Esc.

## Install

1. Download `SceneBrick_0.1.0_x64-setup.exe` from [Releases](https://github.com/adeeb111/SceneBrick/releases/latest).
2. Run it. No admin prompt.
3. Press **Print Screen**.

Needs Windows 10 or 11 with WebView2 (already there on most PCs).

## Build from source

```powershell
git clone https://github.com/adeeb111/SceneBrick.git
cd SceneBrick
npm ci
npm run typecheck
npm test
npx tauri build
```

The installer lands in `src-tauri\target\release\bundle\nsis\`. Needs Node 22 and Rust (stable).

## Project layout

```
src/              the app (TypeScript): overlay, pin, studio pages, edit, draw, story
src/core/         shared engines: marks, export, OCR, drawing model
src-tauri/src/    the Rust side: capture, library, tray, hotkey, video files
site/             the website
tests/            unit tests and UI tests
```

## License

Apache-2.0. See [LICENSE](LICENSE) and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
