# Working on SceneBrick

SceneBrick: Capture. Create. Animate. A one-click screenshot tool outside, a full visual workstation inside.
Tauri 2 (Rust) + TypeScript + Vite, the same stack as PDFBrick. Apache-2.0. Windows, Linux, and an engine for the Pi, from one core.

Read this file and `HANDOVER.md`, then start. Nothing else first. Old check reports were deleted on purpose; don't dig them out of git.

## Adeeb's orders come first

1. **Do what he asked, only that.** Anything else you find is one line for him at the end, not a fix.
2. **"Push", "stop" or "finish" means now.** Commit, push, say what fails, stop.
3. **His last message wins** over every file here. Think a decision of his is wrong? Say so once and ask.
4. **Short replies in plain words:** what is better for him, what still fails, what he has to do.

## Don't go round in circles

| Situation | Limit |
| --- | --- |
| Looking around before the first change | about 10 files. No audit, no review of finished work |
| The same thing fails | 2 tries, then stop: what fails, what you tried, 2 ways on. He chooses |
| Full test run | at most 2 in a task. After the second: push, list what fails |
| A test failed before your change | one line in `HANDOVER.md`, go on |
| Anything that can hang | a timeout. Not done by then: end it and say so |
| About 1 hour without something he can see or try | stop and show what there is |
| Helper agents, bug hunts, new reviews | only if he asks |

Fix the cause, not the one case. Say "not checked on Windows" when it wasn't. Never call something working that you didn't see working.

## Hard rules
- **Offline.** No network code anywhere. No telemetry. Nothing uploads.
  MCP talks over a program's stdin and stdout, and AppDoor's pipe (this PC, this user only); both ways are off by default.
- **No admin.** Per-user install; the hotkey uses RegisterHotKey (Tauri global-shortcut), never a keyboard hook.
- **Penny app.** Between captures only the tray and the capture overlays run: the overlays stay loaded and hidden so
  Print Screen is instant (Adeeb's call for 1.1). Pins and Studio are made on demand and destroyed on close.
- **Evidence.** Evidence collections never change an original, record SHA-256, and are never cleaned up automatically.
  Redaction is burned into pixels before any file is written.
- **Paths.** Every file the app reads or writes is checked to stay inside the screenshots folder (`library.rs`).
- **Numbers.** Capture numbers (ss1, ss2 …) are never reused in a collection.
- **UI.** Short text, icons, the restrained palette (one accent: teal by default, changeable in Settings). No extra animation.
- **No company, product or competitor names** in the code, the app or the website. `tests/names.test.ts` checks.

## One core (Adeeb, 30 December)
- One change goes to everyone. Shared code never asks which system it runs on: `tests/platform.test.ts` fails if it does.
- What differs is behind one list, `src-tauri/src/platform/mod.rs`; `platform/win` and `platform/lin` both have all of it, or it does not
  compile. In the pages it is `src/core/os.ts`. The Pi's engine (`pi/`) is made from the same `src/core`.
- After a change in Rust check both: `cargo clippy --all-targets`, and the same with `--target x86_64-pc-windows-msvc`.
- Try it on Linux: `docs/LINUX-CHECKS.md`.

## Layout
- `src-tauri/src`: `capture.rs` (monitors, overlays, finish, pins), `library.rs` (folder, collections, Recycle bin),
  `tray.rs`, `hotkey.rs`, `studio.rs`, `settings.rs`, `platform/` (what differs per system), `door.rs` (AI apps, through AppDoor), `mcp.rs` (Draw's AI tools).
- `src/ask`: Ask, on MindBot. `vendor/`: MindBot and AppDoor, replaced only as a whole (`vendor/README.md`).
- `setup/`: SceneBrick's own setup window (plain Win32). `npm run setup:pack` appends the installer `tauri build` made.
- `src/overlay`: the capture overlay. `src/pin`: pinned pictures. `src/studio`: Studio pages.
- `src/core`: shared engines (marks, export; TopoDraw, OCR and the object model arrive here). This folder becomes the
  `brick-core` repo when PDFBrick moves onto it.

## Comments
Never `//` after code on the same line: write `/* note */`. `npm run check:comments` checks it.

More detail: `docs/MAP.md`. The checks by hand on Windows: `docs/WINDOWS-CHECKS.md`.

## Checks, once, when the change is done

| Changed | Run |
| --- | --- |
| Only text | nothing |
| TypeScript | `npm run typecheck`, `npm test`, `npm run check:comments`, and `python tests/ui/run.py <section>` for the page you changed |
| Rust | in `src-tauri`: `cargo test`; on Windows also `cargo clippy --all-targets -- -D warnings` |

`npm run test:ui` runs every page: once, before a release. A command added in Rust is added to `tests/ui/mock.js` too.

## Git

Work on `dev-1.2` (Windows, Linux and the Pi together; `dev-1.0` is 1.1 for Windows until that is out), author Adeeb. Never push `main`, tag or release unless he says so. He signs releases on his PC (`scripts/finish-release.ps1`).

## Before you end

Rewrite `HANDOVER.md` so that it is true now: replace lines, no diary, under 90 lines. No second handover, plan or report file.
