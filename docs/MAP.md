# Where things are

Look up the part you need. `docs/THEORY-OF-EVERYTHING.md` explains each one in plain words (written for 0.2).

- `src/overlay/overlay.ts`: capture overlay.
  - Paints at most once per frame.
  - Hovering inside one window redraws only the magnifier.
- `src/edit/editor.ts`, `src/edit/photo.ts`: Edit.
  - Photo edits render at fixed preview sizes, with a cache.
  - Panning and selections don't redo the edits.
- `src/draw/draw.ts`: Draw. Each item is its own `<g>`, rewritten only when its markup changes.
- `src/story/`: Story and video export.
- `src/tutorial/tutorial.ts`: Tutorial Studio.
- `src/core/match.ts`: whether two texts are the same secret; hiding, scrubbing and the last check all ask it.
- `src/core/compare.ts`: lining two pictures up, changed areas, changed values. `src/incident/compare.ts`: its screen.
- `src/core/incident.ts`: the incident record, hiding, the package and its check. `src/incident/`: the page and the review.
  - `repeats.ts`: Seen before (look-alikes, errors that came back); its rules are in `src/core/find.ts`.
  - Incidents are kept beside the collection in `Incidents.scene`.
- `src/studio/workspace.ts`: switching between Edit, Draw and Story on one picture.
- `src/core/`: shared engines (export, PDF text, private-info finder, looks, zip, OCR).
- `src-tauri/src/library/`: the screenshots folder.
  - Collections and items.
  - Evidence history chain.
  - Recycle bin.
  - Kept edits (`.edits/`).
- `src/agent/answers.ts`: what AI apps are told; `make.ts`: the marks and stories they write as lines; `wait.ts`: finds the text one waits for; `src-tauri/src/agent.rs`: the hidden page it runs in, and its gate.
  - `tests/mcp/run.py` asks the real program as an AI app would.
- `src-tauri/src/door.rs`: what AI apps may ask and how it is done, behind AppDoor (`vendor/appdoor`); `--mcp` is its relay.
- `src-tauri/src/screen.rs`: an AI app's one picture of the screen, and what it draws there; `since.rs`: what changed since it last asked.
- `src-tauri/src/mcp.rs`: Draw's AI tools (the client); `src/core/mcp.ts`: forms.
- `src-tauri/src/pins.rs`, `src/pin`: pins; `platform/*/live.rs`: live pins; `desk.rs`, `src/desk`: Desk and its key.
- `src-tauri/src/livedraw.rs`, `src/livedraw`: Live Draw. One clear window per monitor (`livedraw.ts`), its toolbar (`bar.ts`) and the X of
  an AI app's guides (`guides.ts`) are windows of their own; the state is kept in Rust. `ink.ts`: adding, erasing, undo, fading.
  `livedraw::guide` is what an AI app's pointing goes through.
- `src/core/areas.ts`: several areas as one picture; `src/core/table.ts`: a table on the clipboard.
- `src/ask`: the Ask page. `pictures.ts`: which pictures a question gets, and what SceneBrick answers itself; `howto.ts`: how-tos;
  the engine and the screen are MindBot's (`vendor/mindbot`, copied as `vendor/README.md` says).
- `tests/ui/mock.js` stands in for the Rust side in the UI suite. When a command is added in Rust, add it there too.
- `src-tauri/src/platform`: everything that differs per system, behind the list in `mod.rs`; `win/`, `lin/`. `src/core/os.ts` is that for the pages.
