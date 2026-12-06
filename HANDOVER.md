# Handover: run and check SceneBrick on Windows

For Claude Code on Adeeb's Windows PC. Read `AGENTS.md` first: its hard rules (offline, no admin, Evidence never
changes an original, no `//` after code, no company or product names) apply to everything below.

Branch: `dev-1.0`. Never push `main`. Don't tag or release unless Adeeb says so.
Commit as `git -c user.name=Adeeb -c user.email=48024041+adeeb111@users.noreply.github.com commit`.
Put a timeout on anything long. If something can't finish, stop it and report rather than let it run.

## Where things stand

- Version 0.2.0 (released from `dev-1.0`, tag `v0.2.0`). It added:
  - Tutorial Studio
  - Evidence hardening (protected originals, chained history, Verify)
  - Edit: restyle text, re-edit after save
  - Drawings reopen as shapes
  - Chinese, Japanese and Korean text in PDFs
  - Review fixes:
    - Send to phone shares pixel-only copies.
    - Pictures from outside are fully checked, with a 120 million pixel cap.
    - The folder can only be picked in the app's dialog.
    - Verify shows a history fingerprint.
- Last checked in a Linux cloud session:
  - typecheck, 34 unit tests, 144 UI checks, 11 Rust tests, Linux clippy: all pass.
  - UI line coverage is about 55% of app code. Unit tests cover the shared engines on top of that.
- **Checked on Windows 11 (one 1920×1080 monitor at 125%), 2026-12-02:**
  - Section 3 all green, Windows clippy included.
  - Installed per user from the setup .exe with no admin prompt.
  - The overlay opens; a drag is saved at its exact pixel size; Enter and Esc work.
  - With Windows' own Print Screen tool on (the Windows 11 default), Windows can take the key. Ctrl+Shift+X is then
    kept as well, and Settings says why.
  - Scrolling capture in Notepad: the lines join in order, and the memory comes back after Done.
  - Evidence Verify, the fingerprint, a changed history line, and Share's pixel-only copy.
  - Windows fonts in PDFs (Windows 11 keeps Nirmala in one `.ttc`).
  - Closing Studio ends its WebView processes.
- **First-use QA pass, 2026-12-02 (six testers new to the app, headless against the stand-in native side):**
  - All major findings fixed, each with a UI check in `tests/ui/run.py` (212 checks, all pass), plus unit tests for
    private-info finding, tutorial titles and repeats, and Markdown escaping. Rust: 15 tests, Windows clippy clean.
  - Privacy: values after password/PIN/key labels are hidden in full; titles never take text from a private line;
    Draw covers are never kept with an uncovered picture under them (a saved drawing is now part of the picture);
    copies of a selection include every layer and cover; one Blur makes text unreadable.
  - Safety: turning Evidence on, deleting for good and emptying the Recycle bin ask first; Verify lists Evidence
    pictures with no recorded SHA-256; restore keeps the order; a capture number can't be used as a name.
  - Draw text boxes: Enter adds a line, Ctrl+Enter is OK.
- **Bug hunt, 2026-12-02 (four code reviewers):** fixed an Evidence original that could be overwritten when opened
  from outside the current folder (now saved beside it as "name (edited).png"), a recording stuck after Studio closed,
  list files that could point outside the folder, settings saved at the same time, black-outs lost in a scrolling
  capture, stale pages taking over a newer one, and more private-info labels (DB_PASSWORD=, a value under its label,
  IBANs). Rust: 24 tests. Unit: 59. UI: 214.
- **Senior-tester pass, 2026-12-02 (six testers: hostile input, timing, Evidence, keyboard and small screens,
  exported files, scale), headless only:**
  - Evidence: Verify now works from the chained history, not the list file, so a hand-edited list, a cut or
    unreadable history, or lines without `prev` are reported. Originals stay protected whatever the list says;
    numbers are never reused after a damaged list; renames, restores and deletes for good are logged.
  - Hostile input: long or repeated collection names, huge numbers, crafted Mermaid (limits, no freeze), unsafe
    drawing fields, linked subfolders inside the screenshots folder, file names on save.
  - Timing: Ctrl+S in Draw on a picture saves the picture (it used to make a separate drawing with the uncovered
    picture under it); double clicks on Save, Steps, Make editable, Verify, Restore and Play run once; a slow action
    no longer pulls you back to Collect; no stale recovery copy after a save.
  - Keyboard and screens: Tab and Esc leave a drawing; the viewer is a real dialog; high contrast shows colours and
    selections; Story fits 800×600 and 200% zoom; focus stays after Collect actions; toasts are announced.
  - Files: control characters no longer break Draw's SVG/PNG; PDF text wraps fast with Windows fonts.
  - Scale: Draw with 3,000 shapes drags at under 0.2 s a frame; Collect opens 2,000 pictures in about 2 s; adding
    layers no longer stores copies in undo; Story keeps a few full pictures, not all; Tutorial and the Recycle bin
    load and free thumbnails as needed.
  - Rust: 38 tests. UI: new `hunt` group in `tests/ui/run.py`; the mock can slow a command (`window.__delay`).
- **Re-checked on the real app with that build:** drag region exact, Enter and Esc, files dropped from Explorer on
  Story (two scenes) and Edit, scrolling capture in Notepad (joined in order, memory freed).
- **Still to check by hand:** closing Studio while recording (the take should land in Videos\SceneBrick).
- **Decided:** the installer carries WebView2 (`webviewInstallMode` is `offlineInstaller`), so setup never goes online.
  It makes the setup .exe about 330 MB (was about 50 MB).
- **Still to check by hand:** two monitors at different scales, protected windows, scroll capture in a browser,
  Send to phone end to end, the Start with Windows sign-in, and an install on a PC without internet.

## 1. Tools (no admin)

| Tool | How |
| --- | --- |
| Git, Node 22 | user installs (`winget install --scope user …` or the zip builds) |
| Rust stable, MSVC | `rustup` per-user installer; MSVC build tools are needed by Tauri |
| Python 3.11+ | user install from python.org (tick "Add to PATH") |
| Playwright, Pillow | `python -m pip install --user -r tests/ui/requirements.txt` then `python -m playwright install chromium` |

If the MSVC build tools can't be installed without admin on the work PC, run sections 2 and 3 there and do
sections 4 and 5 on a PC where they can be installed. Say which PC each result came from.

## 2. Get the code

```powershell
cd $HOME
git clone https://github.com/adeeb111/SceneBrick.git
cd SceneBrick
git checkout dev-1.0
git pull origin dev-1.0
npm ci
```

## 3. Automatic checks (all must pass)

```powershell
npm run typecheck
npm test
npm run check:comments
npm run test:ui
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
cd ..\setup
cargo test
cargo clippy --all-targets -- -D warnings
cd ..
```

- `npm run test:ui` builds the app, starts a preview server on port 4173 by itself, and runs every UI check in
  Chrome. Chrome comes from `$env:CHROME`, else the installed Chrome, else Playwright's Chromium.
- One section only: `python tests/ui/run.py photo` (sections: home, collect, export, edit, draw, story, overlay,
  automate, settings, more, video, keys, photo, tutorial, hunt, viewer, batch, quick, note).
- Coverage:

  ```powershell
  $env:COVERAGE = 1; python tests/ui/run.py; Remove-Item Env:COVERAGE; npm run coverage:ui
  ```

**Windows clippy has never run.** Fix what it reports, keeping the style rules. CI now also runs it on every push
(`windows-lint` job), so a red CI run usually means this.

## 4. Run the real app

```powershell
npm run tauri dev
```

Check each item by hand. Note anything that fails with the steps to reproduce it.

**Capture**
- [ ] Print Screen opens the overlay on every monitor, at once, with no blank flash.
- [ ] With two monitors at different scales (100% and 150%), the region you drag is the region you get.
- [ ] The magnifier follows the mouse smoothly. Moving inside one window should not stutter on a 4K screen.
- [ ] Esc, right-click and Enter (tray) work; Ctrl+C copies; Ctrl+S saves as.
- [ ] L takes the last region again.
- [ ] A protected window (a DRM video, for example) warns "This looks black".
- [ ] Scrolling capture joins the pictures. Stopping it frees the memory (watch Task Manager).

**Idle cost**
- [ ] With only the tray running, CPU is 0% and memory stays flat for 10 minutes.
- [ ] After closing Studio, its WebView process exits.
- [ ] With "Keep Studio ready" on, note the memory of the SceneBrick processes after 10 minutes idle (Task Manager,
      Details tab, Memory column). Report the number; it goes in the README if it is reasonable.

**Studio**
- [ ] Edit, Draw and Story switch on the same picture without losing work.
- [ ] Save, close, reopen: the edits list comes back, and Draw shows the shapes as shapes.
- [ ] Zooming in Edit with Auto on stays smooth (preview sizes are fixed steps, so it re-renders only between steps).
- [ ] Tutorial Studio:
  - Suggest titles never puts a password or token in a title.
  - Export to PDF, Word, video, web page and Markdown all open in their apps.
- [ ] A PDF with Chinese (打开设置), Japanese (設定を開く) and Korean (설정 열기) captions shows the real letters, not "?".
- [ ] Send to phone: the shared file is a copy from the app's own temporary folder. Add a JPEG with GPS data first;
      the shared copy must have no GPS (right-click the copy, Properties, Details).
- [ ] Add a damaged picture (a PNG cut short with any editor): it is turned away with a message.
- [ ] Verify shows a fingerprint; Copy puts all 64 characters on the clipboard.
- [ ] In an Evidence collection, Verify reports the history chain as intact.
  - Edit `.history.jsonl` by hand: Verify reports the changed line.
  - Undo your change afterwards.

**New since 0.2 (capture bar, Quick view, Batch, Windows entries)**
- [ ] Capture: tools down the right of the selection, actions along the bottom; the last tool comes back next time;
      double-click inside copies; Ctrl+Shift+C copies the text.
- [ ] Settings shows capture speed and Quick view speed; both under 200 ms usually.
- [ ] Double-click a picture in Explorer: Quick view opens (Studio does not); ← → go through the folder; T copies the
      text; E opens Edit; Delete asks, then the file is in the Windows Recycle Bin and can be restored.
- [ ] Settings > Pictures open in > Edit: a double-click opens Edit instead.
- [ ] Settings > Default apps button opens SceneBrick's own page (Windows 11).
- [ ] Right-click a picture: Quick view, Edit with SceneBrick, Add to SceneBrick (select 10: one note "10 added"),
      Batch with SceneBrick (all selected pictures in Batch's list).
- [ ] Send to > SceneBrick Batch with several pictures.
- [ ] Taskbar icon right-click: Capture a region / window / screen, Open Studio. Pin SceneBrick to the taskbar and
      check the list is on the pinned icon too (the app id is set in main.rs and on the list).
- [ ] Drag a card's grip from Collect into Outlook or a folder: a PNG arrives; drag a picture out of Quick view.
      A plain click on the grip or the picture starts no drag; dropping a card's picture back on Studio adds nothing.
- [ ] Quick view on a picture inside the screenshots folder: Delete says to delete it in Studio (nothing is removed).
- [ ] Batch > Pick a folder inside the screenshots folder: refused with a message.
- [ ] Print Screen, on a PC where Windows' capture tool has the key: the first start asks once. "Use Print Screen" makes
      the key open SceneBrick (check whether it works at once or only after signing out and in; Ctrl+Shift+X must keep
      working until the next start). Settings > "Give it back to Windows" restores it; so does uninstalling. Check an
      update (installing a new version over the old) does NOT give the key back.
- [ ] With Studio closed, Enter on a capture shows the note in the corner for 5 s; Edit on it opens the picture.
- [ ] Batch: 1,000 pictures to a folder, memory stays flat (Task Manager); Stop works; nothing is overwritten.
- [ ] AI apps (MCP): with Settings > "Let AI apps use SceneBrick?" on No, an AI app running `scenebrick.exe --mcp`
      gets "not shared" on every tool. On Yes: list, look at, add (not into Evidence) and caption pictures; open_diagram
      opens Draw. Evidence collections never show. The `--mcp` process has no window and ends when its input closes.
- [ ] AI tools in Draw: add a tool program in Settings (SceneBrick's own `"…\scenebrick.exe" --mcp` works as one),
      Draw's spark button lists its tools, a run brings pictures and text in, and no tool program is left running.

**Install (no admin)**
- [ ] On a PC without internet, the installer still installs when WebView2 is already there (Windows 11 always has it).
- [ ] `npm run tauri build` then `npm run setup:pack` makes `SceneBrick-<version>-setup.exe` under
      `src-tauri\target\release\bundle\setup`: SceneBrick's own setup window (`setup/`) with the installer inside.
- [ ] Running it as a normal user asks for no admin; Install, then Open SceneBrick; it starts from the Start menu.
- [ ] Running a newer one over the old: the page says Update, SceneBrick closes and comes back, Print Screen stays taken.
- [ ] "Start with Windows" puts it in the tray at sign-in.

## 5. Fix, commit, push

- Fix only real problems. Keep text short, keep the restrained palette (one accent, teal by default), and add no
  animation.
- Add a test for each bug fixed where one fits: `tests/*.test.ts`, `tests/ui/run.py` or a Rust `#[test]`.
- Run section 3 again, then commit and push:

```powershell
git add -A
git -c user.name=Adeeb -c user.email=48024041+adeeb111@users.noreply.github.com commit -m "Windows checks: <what was fixed>"
git push origin dev-1.0
```

## 6. Release 1.0 (Adeeb said: publish 1.0)

Only once section 3 is green on Windows and the hand checks in section 4 pass (Print Screen takeover, jump list,
Recycle Bin, drag-out and the right-click entries above all). Anything that fails: fix it (section 5) first.

1. Bump the version to 1.0.0 in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`
   (and `src-tauri/Cargo.lock` follows on the next `cargo build`).
2. Commit and push to `dev-1.0`, and wait for CI to pass.
3. A hidden test build first: tag `v1.0.0-beta.1`, install the setup .exe from that draft, run the hand checks once more.
4. Then the public release. CI makes it a draft; it goes public only once it is signed:

```powershell
git tag -a v1.0.0 -m "SceneBrick 1.0"
git push origin v1.0.0
# when CI is done, on Adeeb's PC with the signing app logged in (code from the phone app):
git checkout v1.0.0
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\finish-release.ps1 v1.0.0 -Publish
git checkout dev-1.0
```

`finish-release.ps1` builds the tag here, signing as it goes (`scripts\sign.ps1`: the app, its uninstaller and the
installer), packs and signs our setup, uploads it over CI's file, puts its SHA-256 in the notes, downloads it again to
check, and with `-Publish` makes the release public. Code signing needs the phone code, so CI can't sign.

## Map of the code

- `src/overlay/overlay.ts`: capture overlay.
  - Paints at most once per frame.
  - Hovering inside one window redraws only the magnifier.
- `src/edit/editor.ts`, `src/edit/photo.ts`: Edit.
  - Photo edits render at fixed preview sizes, with a cache.
  - Panning and selections don't redo the edits.
- `src/draw/draw.ts`: Draw. Each item is its own `<g>`, rewritten only when its markup changes.
- `src/story/`: Story and video export.
- `src/tutorial/tutorial.ts`: Tutorial Studio.
- `src/studio/workspace.ts`: switching between Edit, Draw and Story on one picture.
- `src/core/`: shared engines (export, PDF text, private-info finder, looks, zip, OCR).
- `src-tauri/src/library/`: the screenshots folder.
  - Collections and items.
  - Evidence history chain.
  - Recycle bin.
  - Kept edits (`.edits/`).
- `src-tauri/src/mcp.rs`: MCP both ways (server for `--mcp`, client for Draw's AI tools); `src/core/mcp.ts`: forms.
- `tests/ui/mock.js` stands in for the Rust side in the UI suite. When a command is added in Rust, add it there too.
