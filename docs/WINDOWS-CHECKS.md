# Checks by hand on Windows

A list to pick from: check the part you changed, all of it only before a release. Nobody has to tick it here.

## Never checked by hand yet

- Two monitors at different scales; protected windows; scrolling capture in a browser
- Send to phone end to end; Start with Windows at sign-in; an install on a PC without internet
- Closing Studio while recording (the take should land in Videos\SceneBrick)
- The instant capture of 1.1: picture at the key press, the freeze screen, a drag started on it

## Tools (no admin)

| Tool | How |
| --- | --- |
| Git, Node 22 | user installs (`winget install --scope user …` or the zip builds) |
| Rust stable, MSVC | `rustup` per-user installer; MSVC build tools are needed by Tauri |
| Python 3.11+ | user install from python.org (tick "Add to PATH") |
| Playwright, Pillow | `python -m pip install --user -r tests/ui/requirements.txt` then `python -m playwright install chromium` |

## Automatic checks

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

## Run the real app

```powershell
npm run tauri dev
```

Check each item by hand. Note anything that fails with the steps to reproduce it.

**The tray**
- Two icons: the bird takes a screenshot, the pen starts Live Draw (in mouse mode it gives the pen back). Right-click on
  either opens Studio. Their tips name the keys; both stay sharp on a light and a dark taskbar and go away with Quit.
- The pen is quick: rest the mouse on it, click, draw. Time it, and Ctrl+Shift+D too (that one loads after the key). Moving
  away without a click ends its WebView processes; passing over it starts none; a double-click still leaves the pen.

**Capture**
- Print Screen opens the overlay on every monitor, at once, with no blank flash.
- With two monitors at different scales (100% and 150%), the region you drag is the region you get.
- The magnifier follows the mouse smoothly. Moving inside one window should not stutter on a 4K screen.
- Esc, right-click and Enter (tray) work; Ctrl+C copies; Ctrl+S saves as.
- L takes the last region again.
- A protected window (a DRM video, for example) warns "This looks black".
- Scrolling capture joins the pictures. Stopping it frees the memory (watch Task Manager).

**Idle cost**
- With only the tray running, CPU is 0% and memory stays flat for 10 minutes.
- After closing Studio, its WebView process exits.
- With "Keep Studio ready" on, note the memory of the SceneBrick processes after 10 minutes idle (Task Manager,
      Details tab, Memory column). Report the number; it goes in the README if it is reasonable.

**Studio**
- Edit, Draw and Story switch on the same picture without losing work.
- Save, close, reopen: the edits list comes back, and Draw shows the shapes as shapes.
- Zooming in Edit with Auto on stays smooth (preview sizes are fixed steps, so it re-renders only between steps).
- Tutorial Studio:
  - Suggest titles never puts a password or token in a title.
  - Export to PDF, Word, video, web page and Markdown all open in their apps.
- A PDF with Chinese (打开设置), Japanese (設定を開く) and Korean (설정 열기) captions shows the real letters, not "?".
- Send to phone: the shared file is a copy from the app's own temporary folder. Add a JPEG with GPS data first;
      the shared copy must have no GPS (right-click the copy, Properties, Details).
- Add a damaged picture (a PNG cut short with any editor): it is turned away with a message.
- Verify shows a fingerprint; Copy puts all 64 characters on the clipboard.
- In an Evidence collection, Verify reports the history chain as intact.
  - Edit `.history.jsonl` by hand: Verify reports the changed line.
  - Undo your change afterwards.

**New since 0.2 (capture bar, Quick view, Batch, Windows entries)**
- Capture: tools down the right of the selection, actions along the bottom; the last tool comes back next time;
      double-click inside copies; Ctrl+Shift+C copies the text.
- Settings shows capture speed and Quick view speed; both under 200 ms usually.
- Double-click a picture in Explorer: Quick view opens (Studio does not); ← → go through the folder; T copies the
      text; E opens Edit; Delete asks, then the file is in the Windows Recycle Bin and can be restored.
- Settings > Pictures open in > Edit: a double-click opens Edit instead.
- Settings > Default apps button opens SceneBrick's own page (Windows 11).
- Right-click a picture: Quick view, Edit with SceneBrick, Add to SceneBrick (select 10: one note "10 added"),
      Batch with SceneBrick (all selected pictures in Batch's list).
- Send to > SceneBrick Batch with several pictures.
- Taskbar icon right-click: Capture a region / window / screen, Open Studio. Pin SceneBrick to the taskbar and
      check the list is on the pinned icon too (the app id is set in main.rs and on the list).
- Drag a card's grip from Collect into Outlook or a folder: a PNG arrives; drag a picture out of Quick view.
      A plain click on the grip or the picture starts no drag; dropping a card's picture back on Studio adds nothing.
- Quick view on a picture inside the screenshots folder: Delete says to delete it in Studio (nothing is removed).
- Batch > Pick a folder inside the screenshots folder: refused with a message.
- Print Screen, on a PC where Windows' capture tool has the key: the first start asks once. "Use Print Screen" makes
      the key open SceneBrick (check whether it works at once or only after signing out and in; Ctrl+Shift+X must keep
      working until the next start). Settings > "Give it back to Windows" restores it; so does uninstalling. Check an
      update (installing a new version over the old) does NOT give the key back.
- With Studio closed, Enter on a capture shows the note in the corner for 5 s; Edit on it opens the picture.
- Batch: 1,000 pictures to a folder, memory stays flat (Task Manager); Stop works; nothing is overwritten.
- AI apps (MCP): with Settings > "Let AI apps use SceneBrick?" on No, an AI app running `scenebrick.exe --mcp` lists no
      tools. On "Yes, look and draft" and with a collection ticked: search, compare, look at a picture, draft an incident.
      On "Yes, and add pictures and use the screen": adding one shows AppDoor's card (SceneBrick's name, icon and teal); Don't allow, Esc and a
      minute's wait each add nothing. SceneBrick quit: the AI app is told to open it, and works again once it is open.
      capture_screen: a card each time, the card is not in the picture, one monitor at 150% and the second one; a place from
      on_screen shown with show_on_screen lands where it should. While something is drawn, make the AI app ask for another
      yes: the drawing is gone before Allow can be pressed. clear_screen and the time running out take it away too.
      read_table on a table; mark_picture and make_story: a card each, the copy has private details covered, the story opens from Collect.
      wait_for_text on a console: a card, then a note with Stop until the text comes; Stop ends it; capture_screen meanwhile shows no note.
      Evidence never shows. `ai-access.json` can't be read as text. Memory of the tray before and after.
- Live pin: part of a browser with a download, of a console, of a window on the other monitor, at 100% and 150%. It moves, resizes
      and fades; double-click and Esc close it; it closes with its window; the title bar alone is refused.
      Ctrl+scroll shows what is under it. An old program that Windows scales up, at 150%: the right part is shown.
- Pins: fade shows what is under it; clicks go through, and Desk turns that off; two that move together, one on each monitor;
      after Win+M and Win+D they are where they were.
- Desk: Shift+Print Screen opens and closes it; a picture dragged into Teams, Outlook and a folder; "Pin what I copied" with text
      and with a picture. A table copied into Excel: 1/1/2 stays 1/1/2. Memory of the tray with Desk closed again.
- Live Draw: Ctrl+Shift+D opens it, draws, and goes to the mouse: clicks and typing reach the program in front, which keeps
      the keyboard. The toolbar stays above the drawing after a click on it, on two monitors and at 100% and 150%, drags and shrinks.
      Print Screen while drawing: drawings in the picture, no toolbar, the capture screen on top, the toolbar back after.
      Freeze, magnifier, Capture, countdown, light in mouse mode. An AI app's guides: no click or focus taken, Esc hides them once
      and then belongs to the program again. The page's process ended in Task Manager: every window goes. Closed: memory as before.
- Ask: a question answered with its picture, two pictures compared, Memory; Studio's memory with Ask open and after leaving it.
- AI tools in Draw: add a tool program in Settings (SceneBrick's own `"…\scenebrick.exe" --mcp` works as one),
      Draw's spark button lists its tools, a run brings pictures and text in, and no tool program is left running.

**Install (no admin)**
- On a PC without internet, setup installs. On a PC without WebView2 (some Windows 10), SceneBrick says it needs it and ends; once it is there, SceneBrick opens.
- `npm run tauri build` then `npm run setup:pack` makes `SceneBrick-<version>-setup.exe` under
      `src-tauri\target\release\bundle\setup`: SceneBrick's own setup window (`setup/`) with the installer inside.
- Running it as a normal user asks for no admin; Install, then Open SceneBrick; it starts from the Start menu.
- Running a newer one over the old: the page says Update, SceneBrick closes and comes back, Print Screen stays taken.
- "Start with Windows" puts it in the tray at sign-in.

**The Microsoft Store package** (`store/`; the CI artifact `SceneBrick-store`)
- `store\try.ps1 SceneBrick-1.1.0-x64.msix` (Developer Mode on, the installed SceneBrick quit) installs it: name, icon and tile in Start, the taskbar, Settings.
- Capture, save, Studio, the tray and the hotkeys as in setup's copy. Pictures land in the same screenshots folder.
- Print Screen: SceneBrick says to turn Windows' setting off and opens Windows' page; after signing out and in the key opens SceneBrick. It never says it changed the setting itself.
- "Start with Windows": Yes shows SceneBrick in Windows' Startup apps, and after signing in only the tray is there. Switched off in Windows: Yes says where to turn it on.
- Right-click a picture: Open with SceneBrick, and Edit, Add and Batch (Windows may show these only when SceneBrick is the default app for pictures). A `.scenebrick` file opens it.
- Taskbar right-click: Region, Window, Screen and Studio each work.
- Drag a picture into a folder and into a mail, and Share: the file arrives (a Store copy's own folder is elsewhere, `packaged.rs`).
- Settings shows the MCP command with `...\WindowsApps\scenebrick.exe`; an AI app started with it connects.
- Settings > Licences opens. `store\try.ps1 -Remove` takes it away, the pictures stay.
- Windows App Certification Kit on the .msix: passes. Read any warning before uploading.
