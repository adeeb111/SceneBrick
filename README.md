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
| **Collect** | Every capture in a collection as cards. Search the text inside pictures. Compare, stitch, send to phone (pixel-only copies). |
| **Evidence mode** | Originals never change, SHA-256 recorded, a chained history, never cleaned up. **Verify** replays the history and shows a fingerprint to keep. |
| **Edit** | Layers, masks, selections, clone and heal, straighten, photo edits and Looks, AI cut-out (on this PC). Restyle text; change the edits after saving. |
| **Draw** | Diagrams with device icons, link types, network kit, Mermaid and CLI paste, hand-drawn looks. Drawings reopen as shapes. |
| **Story** | Screenshots into scenes with camera moves and marks. MP4, GIF, storyboard, web page, subtitles. Edit, Draw and Story work on one picture. |
| **Tutorial Studio** | A collection becomes numbered steps: titles from the click, private text hidden, zoom on the click. PDF, document (.docx), Markdown, web page, video. |
| **Export** | Documents (.docx), PDF, slides (.pptx), Markdown, long strips, contact sheets, framed pictures. PDFs show Chinese, Japanese, Korean and other scripts with Windows' own fonts. Metadata always stripped. |
| **Automate** | Recipes over a whole collection: black out private info, shrink, number, frame, export. |
| **Ask** | Ask what is on your screenshots, which ones you have, what changed between two, or how to do something. Each answer shows its picture. On your PC, with no AI model.
| **AI apps (MCP)** | Off until you turn it on. An AI app on your PC sees only the collections you tick: it can search, compare, read tables, see what changed and draft incidents, and asks you before it adds a picture or a caption, makes a marked copy or a story, takes a picture of your screen, watches a part of it for a text or points something out on it (`scenebrick.exe --mcp`). Evidence stays hidden. Draw can use tool programs you add to make pictures and diagrams.

![Capture](site/img/capture.webp)

## Promises

- **Offline.** No network code, no telemetry, no account. Nothing uploads. AI apps and AI tools (MCP) talk to SceneBrick
  through a program's own input and output on your PC, never the network; a tool you add may go online itself.
- **No admin.** Per-user install. The hotkey is a normal Windows hotkey, not a keyboard hook.
- **Light.** Only the tray runs between captures: one icon for a screenshot, one for Live Draw.
- **Private.** Black-outs are burned into the pixels before anything is written. Exports and Send to phone carry pixels
  only, never a picture's notes (date, place, camera).
- **Keyboard.** The basics work without a mouse: Tab, arrows, Enter, Esc.

## Install

1. Download `SceneBrick-<version>-setup.exe` from [Releases](https://github.com/adeeb111/SceneBrick/releases/latest).
2. Run it and click **Install**. No admin prompt. To update, run a newer one: your pictures and settings stay.
   It is code-signed (Open Source Developer MdAhasanul Adeeb Khan); its SHA-256 is in the release notes.
3. Press **Print Screen**. If SceneBrick asks to take the key from Windows' own tool, it works after you sign out and in
   once; Ctrl+Shift+X works until then.

Needs Windows 10 or 11 with Microsoft's WebView2 Runtime. Windows 11 has it, and so do most Windows 10 PCs. If yours
doesn't, SceneBrick says so when it opens: get it from Microsoft, then open SceneBrick again. Neither the setup nor the
app ever goes online.

## How it works

Every part, in plain words: [The Theory of Everything](docs/THEORY-OF-EVERYTHING.md)
([PDF](docs/SceneBrick-Theory-of-Everything.pdf)).

## Good to know

- **Evidence history** is a chain: each line carries the SHA-256 of the line before, so a changed or removed line shows
  in Verify. Someone with the folder could still rewrite every file and the whole chain. Copy the fingerprint Verify
  shows and keep it outside the PC (email it to yourself): a different fingerprint later means the history was rebuilt.
  None of this proves who took a picture or when.
- **Re-editing later.** Edit keeps the picture as it was before your edits (black-outs and paint already in it) in a
  hidden `.edits` folder in the collection, so you can change the edits after saving. It is deleted with the picture.
  Don't use Draw boxes to hide things: use black-out or paint, which are burned in.
- **Limits.** Pictures up to 16,000 pixels a side and 120 million pixels. Damaged files are turned away when added.

## Build from source

```powershell
git clone https://github.com/adeeb111/SceneBrick.git
cd SceneBrick
npm ci
npm run typecheck
npm test
npx tauri build
npm run setup:pack
```

The setup lands in `src-tauri\target\release\bundle\setup\`: SceneBrick's own setup window (`setup/`) with the
installer from `bundle\nsis\` inside it, run silently. Needs Node 22 and Rust (stable).

## Project layout

```
src/              the app (TypeScript): overlay, pin, studio pages, edit, draw, story, tutorial, automate
src/core/         shared engines: marks, export, PDF text, private-info finder, OCR, drawing model
src-tauri/src/    the Rust side: capture, library, tray, hotkey, video files
site/             the website
store/            the Microsoft Store package and its listing
licences/         licence texts that packages leave out
tests/            unit tests and UI tests
docs/             how it works (Theory of Everything, Markdown and PDF)
scripts/          small build and check scripts
```

## License

Apache-2.0. See [LICENSE](LICENSE), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and the [privacy policy](https://scenebrick.com/privacy.html).
