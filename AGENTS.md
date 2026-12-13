# Working on SceneBrick

SceneBrick: Capture. Create. Animate. A one-click screenshot tool outside, a full visual workstation inside.
Tauri 2 (Rust) + TypeScript + Vite, the same stack as PDFBrick. Apache-2.0. Windows first.

## Hard rules
- **Offline.** No network code anywhere. No telemetry. Nothing uploads.
  MCP (`mcp.rs`) talks over a program's stdin and stdout only, and both ways are off by default.
- **No admin.** Per-user install; the hotkey uses RegisterHotKey (Tauri global-shortcut), never a keyboard hook.
- **Penny app.** Between captures only the tray and the capture overlays run: the overlays stay loaded and hidden so
  Print Screen is instant (Adeeb's call for 1.1). Pins and Studio are made on demand and destroyed on close.
- **Evidence.** Evidence collections never change an original, record SHA-256, and are never cleaned up automatically.
  Redaction is burned into pixels before any file is written.
- **Paths.** Every file the app reads or writes is checked to stay inside the screenshots folder (`library.rs`).
- **Numbers.** Capture numbers (ss1, ss2 …) are never reused in a collection.
- **UI.** Short text, icons, the restrained palette (one accent: teal by default, changeable in Settings). No extra animation.
- **No company, product or competitor names** in the code, the app or the website. `tests/names.test.ts` checks.

## Layout
- `src-tauri/src`: `capture.rs` (monitors, overlays, finish, pins), `library.rs` (folder, collections, Recycle bin),
  `tray.rs`, `hotkey.rs`, `studio.rs`, `settings.rs`, `mcp.rs` (AI apps use SceneBrick with `--mcp`; Draw's AI tools).
- `setup/`: SceneBrick's own setup window (plain Win32). `npm run setup:pack` appends the installer `tauri build` made.
- `src/overlay`: the capture overlay. `src/pin`: pinned pictures. `src/studio`: Studio pages.
- `src/core`: shared engines (marks, export; TopoDraw, OCR and the object model arrive here). This folder becomes the
  `brick-core` repo when PDFBrick moves onto it.

## Comments
Never `//` after code on the same line: write `/* note */`. `npm run check:comments` checks it.

## Before committing
`npm run typecheck`, `npm test`, `npm run check:comments`, and in `src-tauri`: `cargo test`.
Commit as `git -c user.name=Adeeb -c user.email=48024041+adeeb111@users.noreply.github.com commit`. Work on `dev-1.0`; never push `main`.
