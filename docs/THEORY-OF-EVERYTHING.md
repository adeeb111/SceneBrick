# SceneBrick — The Theory of Everything

*How every part of SceneBrick works, in plain words. Version 0.2.0.*

---

## 1. The idea in one breath

Most screenshots are taken to show something to someone: a step, a bug, a setting, a proof.
SceneBrick makes that one key: press **Print Screen**, drag, mark it up, done. When one picture isn't enough, the same
pictures open in a full workstation that edits them, draws over them, turns them into step-by-step guides and videos,
and keeps them safe as evidence.

It lives in two places:

- **Outside: the tray.** Two icons and the hotkeys. The bird or Print Screen takes a screenshot, the pen starts Live Draw. Nothing else runs.
- **Inside: Studio.** A window you open by right-clicking either icon. Home, Collect, Edit, Draw, Story, Tutorial,
  Automate, Settings and the Recycle bin. It is made when you open it and destroyed when you close it.

Everything else in this document is detail behind those two.

---

## 2. Promises the whole design follows

| Promise | What it means in the code |
|---|---|
| **Offline** | There is no network code anywhere: no update check, no telemetry, no account, no server. The page's security policy only lets it talk to the app itself (`connect-src 'self' ipc:` in `tauri.conf.json`). OCR models, the cut-out model and fonts ship inside the app. Setup never goes online either. |
| **No admin** | Per-user install (`installMode: currentUser`). The hotkey is Windows' own `RegisterHotKey` (through Tauri's global shortcut), never a keyboard hook. "Start with Windows" and "Edit with SceneBrick" are per-user registry entries (HKCU). |
| **Penny app** | Only the tray runs between captures. Capture overlays, pins, the scrolling-capture window and Studio are made on demand and destroyed on close, and their memory goes with them. |
| **Evidence** | In an Evidence collection an original is never changed. Its SHA-256 is recorded. A chained history (`.history.jsonl`) logs every change. Evidence pictures are never cleaned up automatically. |
| **Redaction is burned in** | Black-out and blur are drawn into the pixels before any file is written. Nothing under them survives in the saved file. |
| **Paths** | Every file the app reads or writes is checked to stay inside the screenshots folder (`library/mod.rs`: `inside`, `item_path`, `sub_dir`). Files outside it are read only when the person picked them in the app's own dialog. |
| **Numbers never reused** | Capture numbers (ss1, ss2 …) are never given out twice in a collection, even after a delete, a damaged list file or a restore. "ss3" in a report always means the same picture. |
| **Restrained UI** | Short text, line icons, one accent colour (teal by default; blue, green, amber, rose or graphite in Settings). No extra animation. No company, product or competitor names (`tests/names.test.ts` checks). |

---

## 3. The big picture

```
   ┌──────────── always running (the penny part) ────────────┐
   │  tray.rs    bird: capture · pen: Live Draw              │
   │  hotkey.rs  Print Screen (and Ctrl+Shift+X if needed)   │
   └──────────────────────────┬──────────────────────────────┘
                              │ capture::start
                              ▼
   ┌──────────────── capture.rs ─────────────────────────────┐
   │ grab every monitor at once (frozen frames in memory)    │
   │ one borderless overlay window per monitor, own pixels   │
   └──────────────────────────┬──────────────────────────────┘
                              │ src/overlay: drag, mark up,
                              │ black out, then the finished PNG
                              ▼
   ┌──────── capture_finish → deliver ───────────────────────┐
   │ copy · save · save as · tray · pin · edit · scroll      │
   └──────┬───────────────────────────┬──────────────────────┘
          │ save                      │ pin
          ▼                           ▼
   ┌──── library/ ─────────────┐   src/pin: a picture above
   │ screenshots folder        │   every window
   │  <collection>/ssN.png     │
   │  .scenebrick.json list    │
   │  .history.jsonl (Evidence)│
   └──────┬────────────────────┘
          │ read and write, every path checked
          ▼
   ┌──────────────── Studio (made on demand) ────────────────┐
   │ Home · Collect · Edit · Draw · Story · Tutorial ·       │
   │ Automate · Settings · Recycle bin                       │
   │ Edit | Draw | Story share one picture (workspace.ts)    │
   └──────────────────────────┬──────────────────────────────┘
                              │ uses
                              ▼
   ┌──────────────── src/core: shared engines ───────────────┐
   │ marks · export · pdftext · private · OCR · look engine  │
   │ draw model, Mermaid, network kit · zip · qr · cut-out   │
   └─────────────────────────────────────────────────────────┘
```

The rule that keeps it light: **only the tray and the hotkey always run.** Every window is a guest: it is made for one
job and destroyed after it.

There is one web page (`index.html`) and three kinds of window. `src/main.ts` looks at `?view=` and loads only that
window's code: the overlay must not wait for Studio's code to load.

---

## 4. The life of SceneBrick

1. **Start** (`main.rs`). Windows starts `SceneBrick.exe`: from the Start menu, from "Edit with SceneBrick" on a
   picture, or at sign-in with `--tray` when "Start with Windows" is on.
   - Only one copy runs. A second start hands its files to the first one (single-instance plugin) and exits.
   - The two tray icons are built and the hotkey registered.
   - Housekeeping runs on its own thread: the Recycle bin drops what is older than 30 days (never Evidence), the
     optional auto clean-up moves old unnamed captures to the bin, half-written `.tmp` files older than an hour are
     removed, stale recordings and the last Share copies are cleared.
   - Opened by hand, Studio shows. Started with Windows, it stays in the tray.
2. **Capture.** Print Screen or a tray click calls `capture::start`. Every monitor is grabbed at once, then one overlay
   opens per monitor. Each overlay shows itself only after it has drawn its frozen picture (`capture_ready`), so there
   is no blank flash. A watchdog closes overlays that never showed after 6 seconds, so the hotkey can't stay busy.
3. **Finish.** The overlay sends the finished PNG back with what to do (`capture_finish`). When the last overlay
   closes, the frozen frames are dropped and the hotkey is free again.
4. **Studio on demand.** A right-click on the tray (or "Edit" in the overlay) makes the Studio window. Closing it
   destroys it, and its WebView processes end. With "Keep Studio ready" on, closing only hides it, and the page lets go
   of any picture with nothing unsaved so the hidden window stays small.
5. **Exit.** Only Studio's **Quit** ends the app (`quit_app`). Closing Studio or an overlay never does: the run loop
   prevents an exit with no code.

---

## 5. The parts, one by one

Each part follows the same pattern: **what it is · how it works · why it's there.**

### 5.1 The Rust side (`src-tauri/src`)

#### `main.rs` — the front door
- **What:** builds the Tauri app, its plugins (single instance, global shortcut, dialog) and the list of commands the
  page may call.
- **How:** window events do the clean-up. When a window is destroyed, `capture::window_gone` frees its picture,
  `scroll::gone` stops a scrolling capture, and `clip::studio_gone` keeps a recording that was running when Studio
  closed.
- **Why:** one place that decides what runs at start and what a closed window must give back.

#### `tray.rs` — the only thing always running
- Two icons. The bird's left-click takes a region capture, the pen's starts Live Draw. Right-click on either opens Studio.
- Their tooltips say which key does the same.
- Live Draw loads, unseen, while the mouse rests on the pen, and goes again without a click (`livedraw::near`).
- `quit_app` is the only way out. `set_steps` turns Steps mode on and off. `repeat_last` takes the last region again.

#### `hotkey.rs` — Print Screen without a hook
- Registers the chosen key with Windows' `RegisterHotKey`. Nothing watches the keyboard.
- If the key is taken, it falls back to **Ctrl+Shift+X** and says so.
- Windows 11 can hand Print Screen to its own capture tool even when registering worked. When that Windows setting is
  on (or never set), Ctrl+Shift+X is kept as well, and Settings explains why (`hotkey_note`).

#### `settings.rs` — your choices
- One small `settings.json` in the app's config folder: the folder, the active collection, Steps mode, auto clean-up,
  hotkey, job (which icons Draw shows first), default mode, theme, accent, OCR language, Automate recipes, saved Looks,
  Keep Studio ready, Start with Windows.
- Changes go through one lock and are written to a temporary file that is then renamed in, so two saves never undo
  each other and a crash never leaves half a file. An unreadable file is kept beside it (`settings.json.bad-<time>`)
  before anything writes over it.
- The page may not change the folder, the active collection or Steps through `set_settings`: other commands own those.

#### `capture.rs` — taking the picture
- **Grab:** every monitor at once, in its own pixels, so mixed scales stay sharp. The list of windows (front to back)
  goes with each frame, so the overlay can snap to a window.
- **Overlays:** one borderless, always-on-top window per monitor, placed at that monitor's exact position and size.
- **Deliver:** copy, save (into the active collection and onto the clipboard), save as, add to tray, pin, edit.
- **Repeat last region:** grabs only that region (a full 4K grab is 33 MB), on its own thread, straight into the
  active collection.
- **Pins:** a picture above every window, its bytes held only while the pin is open.

#### `scroll.rs` — scrolling capture and stitching
- After you pick a region, it grabs that region about every 0.6 s while **you** scroll. Nothing is sent to other apps:
  no fake mouse or keys.
- The small Done window is kept out of the screenshots by Windows itself (content protection).
- It stops at 300 MB of frames, 200 frames or 5 minutes. Done stitches the frames where their rows overlap (a sticky
  header is kept once), up to 16,000 pixels tall. Cancel or closing the window drops the frames at once.
- The same stitcher joins pictures picked in Collect (at most 1.5 GB of opened pictures).

#### `clip.rs` — screen video files
- The page records with WebView2 and sends one-second pieces. Each piece goes straight to a file in the app's cache
  folder, so a long take never sits in memory (32 GB at most).
- At the end you pick where it goes. Cancel keeps it in `Videos\SceneBrick`. If Studio closes mid-recording, the take
  is closed and kept there too.

#### `share.rs` — Send to phone and bringing pictures in
- **Out:** Windows' own Share panel (nearby sharing, the phone app, mail). What is shared is a fresh pixel-only PNG copy
  made in the app's own cache folder (`share/`), never the file itself, so a photo's place and date never leave with
  it. The copies are cleared on the next share and at start. SceneBrick itself never listens or uploads.
- **In:** "Add pictures" and files dropped from Explorer. Each is fully decoded once (a damaged file is turned away),
  checked against the limits (200 MB file, 16,000 pixels a side, 120 million pixels) and saved as PNG as the next
  number. The original stays where it was. A dropped file arrives as bytes, never as a path.

#### `studio.rs` — the Studio window and files from outside
- Opens Studio (or brings it forward) and sends it to a page: `collect`, `edit/<collection>/<file>`, `draw` …
- **Files outside the folder:** only paths the person chose (start files, a second launch, the app's Open dialog) may be
  read, and only files that were read may be saved over (`allowed`). A page can't make SceneBrick touch any other file.
- `save_file` saves an edited picture back where it came from. A picture in a collection goes through the collection's
  rules. One in a collection folder outside the current screenshots folder is saved beside it as
  "name (edited).png", so an Evidence original elsewhere is never overwritten.
- `system_font` serves a short, fixed list of Windows fonts for PDFs (read from the Fonts folder, nothing downloaded).

#### `extra.rs` — small things around the app
- **Recovery:** Edit, Draw and Story write unsaved work every half minute to the app's data folder (`recovery/`).
- **Start with Windows:** one HKCU Run entry with `--tray`. Off by default.
- **Open in the sibling PDF app** (PDFBrick, when it is installed for this user): a temporary copy, removed after a day.
- **Default apps:** opens Windows' own page, where the person can choose SceneBrick as the picture editor.

#### `library/` — the screenshots folder

| File | What it holds |
|---|---|
| `mod.rs` | Shared parts: item and collection types, picture limits and decoding, safe names, path checks, the list file (`.scenebrick.json`), atomic writes, the history writer, dates. |
| `items.rs` | The commands: list, read, thumbnails, new collection, rename, caption, reorder, replace (save an edit), save under a name, drawings' `.scene` files, history, **Verify** (`verify_dir`, `check_chain`), kept edits (`.edits/`). |
| `history.rs` | Replays the Evidence history: which file holds which original now, following renames, deletes and restores; which SHA-256 each must have; the highest number ever used. |
| `recycle.rs` | The Recycle bin (`.recycle/`), restore, delete for good, start-up housekeeping, auto clean-up. |
| `folder.rs` | Where the folder is, opening it in Explorer, changing it (only from the app's dialog), and warning when it looks cloud-synced. |

Key rules in the library:

- **One change at a time.** A single lock, so a capture landing while Automate or Studio saves can't drop either one.
- **Atomic writes.** A temporary file, then a rename. A crash or a full disk never leaves half a picture or list.
- **A damaged list is never written over.** It is kept as `.scenebrick.json.bad-<time>` and the last good copy
  (`.bak`) is used, so an Evidence collection never quietly turns into a plain one.
- **Pictures dropped into the folder by hand** show up too, with number 0 (not made here).
- **Links are never followed.** A `.thumbs`, `.edits` or `.recycle` that is a symbolic link or junction is refused.
- **Safe names.** No separators, no leading dot, no Windows device names (CON, NUL, COM1 …), at most 80 characters.
  "ss7" can't be used as a name: it always means capture 7.

### 5.2 The front end (`src`)

#### `src/main.ts` and `src/api.ts`
- `main.ts` picks the window: overlay, pin, scrolling capture or Studio, and loads only that code.
- `api.ts` holds every call to the Rust side in one place.

#### `src/overlay` — the capture overlay
- The frozen screen of one monitor. Drag a region or click a window. A magnifier follows the mouse.
- Marks: arrow, box, numbered step, text, highlight, black-out, pen, magnify, measure. Colour pick with C.
- Keys: Enter adds to the tray, Ctrl+C copies, Ctrl+S saves as, Esc cancels, Ctrl+Z undoes a mark, L takes the last
  region again.
- It paints at most once per screen refresh. Hovering inside one window redraws only the magnifier.
- A region that comes out nearly all black warns "This looks black": the window may block screenshots.
- `scroll.ts` is the small Done/Cancel window of a scrolling capture (Enter is Done, Esc Cancel).

#### `src/pin` — pinned pictures
- Drag to move, scroll to resize, Ctrl+scroll to fade, double-click or Esc to close.

#### `src/studio` — the Studio shell and its pages
- `studio.ts`: a narrow icon bar and one page at a time. Pages load their code only when first opened. Home shows the
  tiles (capture modes, Tutorial, CLI to picture, open a project, restore unsaved work).
- `collect.ts`: the folder as instant-photo cards, numbered and dated. Click selects, double-click opens, drag
  reorders. Search the text inside pictures, compare, stitch, send to phone, Evidence on/off, Verify. Thumbnails load
  when a card scrolls into view and are freed when the page changes; 2,000 pictures open in about 2 s.
- `recycle.ts`: deleted pictures wait 30 days; Evidence ones wait until deleted by hand.
- `settings.ts`: a few plain questions. Every change saves at once.
- `exporter.ts`: the Export dialog. Pick a format and a template, then save.
- `clip.ts`: screen video. Pick a screen or window and a frame (free, reel 9:16, square, wide), count down, record,
  pause, stop. No sound. MP4 where WebView2 can, otherwise WebM. Windows shows its own sharing border.
- `drop.ts`: pictures dropped from Explorer, added as the next numbers.
- `tools.ts`: CLI output to a clean picture, opening a `.scenebrick` project, restoring unsaved work.
- `workspace.ts`: one picture open in **Edit, Draw and Story at once**. Switching keeps each side's tools, zoom, undo
  and work. The sides not shown are parked, not closed. Saving from Edit or Draw saves both together.

#### `src/edit` — Edit
- A simple picture editor that grows: the basic paint tools up front; "More" opens layers, the Bézier pen, masks,
  selections, clone and heal, straighten, perspective and the AI cut-out (on this PC).
- **Photo edits** (`photo.ts`, `adjust.ts`): an edit list (Auto, Tune, Curves, Brush, Frame) applied over the picture,
  never into it. Previews render at fixed sizes with a cache; full size only on Save. Looks can be saved and reused.
- **Re-edit after save:** the picture before the photo edits and the edit list are kept in `.edits/`, filed under the
  saved picture's SHA-256. Opening it again brings the edits back. Never when Draw shapes are on top: the kept
  picture would be the one under them.
- **Restyle text:** text marks can be retyped and restyled after they are placed.
- **Undo** (`history.ts`): each step keeps one layer, or the list of layers by reference, or the whole picture (crop,
  turn, resize). At most 40 steps and **600 MB**; oldest first. Adding a layer stores no pixel copies.
- In an Evidence collection, the first save makes an edited copy; later saves update that copy. The original is never
  touched.

#### `src/draw` — Draw
- Boxes, flowchart shapes, device icons for your job (everyday, network, developer packs), connectors with link
  types, text, pen and highlighter, pictures, tables, network kit pieces, Mermaid flowchart and CLI pastes, SVG import,
  and hand-drawn Looks (pencil, whiteboard, blueprint, chalkboard, notebook, marker).
- **Shapes stay shapes:** a drawing saves its own `.scene` file beside the picture, so it reopens as editable shapes.
- Redraw is narrow: each item is its own SVG group, rewritten only when its markup changes. 3,000 shapes drag at under
  0.2 s a frame.
- **Undo** keeps whole pages as text: at most **60 steps and about 150 million characters of page text**.
- Text boxes: Enter adds a line, Ctrl+Enter is OK. Tab and Esc leave the drawing.

#### `src/story` — Story
- Screenshots, drawings or text cards become scenes. Each scene has a camera that moves from one view to another
  (zoom and pan with easing), marks that draw themselves in turn, a caption typed in like a reel, and the click ring.
- Output: MP4 (H.264 through WebView2's own encoder, WebCodecs), WebM where H.264 is missing, GIF, a storyboard, a web
  page and subtitles (SRT). An optional voiceover from a sound file the person picks.
- Only the full pictures for the scenes around the one shown are kept (4); small pictures are drawn two at a time,
  each from a full picture freed straight after. It fits 800×600 and 200% zoom.

#### `src/tutorial` — Tutorial Studio
- A collection's screenshots become numbered steps to review.
- **Suggest titles:** the words on the line under each recorded click become "Click …". Titles never take text from a
  private line, and titles typed already stay.
- Finds pictures that did not change. Private info can be blacked out in every exported copy. The click can get a
  zoomed callout.
- One click to **PDF, a document (.docx), video, web page or Markdown**.
- The originals are never changed: titles and notes are saved as captions; everything else is applied only to the
  exported copies.

#### `src/automate` — Automate
- Recipes that run the same steps over a whole collection: black out private info, shrink, number, frame, then a new
  collection or one document, PDF, slides or zip file.

#### `src/core` — the shared engines (the future shared core)
This folder becomes a shared core repo when the sibling PDF app moves onto it, so nothing here knows about Studio.

| File | What it does |
|---|---|
| `marks.ts` | Arrows, boxes, numbered steps, text, highlighter, redaction and pen, in picture pixels. The same code draws in the overlay and when the picture is flattened. Redaction is pixelated and then covered, inside the pixels. |
| `export.ts` | A collection into one file: a document (.docx), a PDF, a Markdown folder (zipped), a long strip or a contact sheet. Every picture is redrawn through a canvas, so no metadata leaves. |
| `extras.ts` | Presentation frames, slides (.pptx), the Evidence manifest, before/after comparison, tables from a picture, palette and contrast, plain-background removal. |
| `pdftext.ts` | Text for PDFs in any script the PC has a font for. The built-in PDF fonts only know Western letters; for more, Windows' own fonts are embedded (only the letters used), each run in the first font that has it. Chinese, Japanese and Korean fonts are large, so they are read only when the text has those letters. Without the fonts, unknown letters become "?". |
| `private.ts` | Finds private things in a picture's text: IPv4, IPv6, MAC, emails, phones, card numbers (checked), tokens and keys, serial numbers, IBANs, and the value after "password", "PIN", "secret", "token", "key" labels, also when the value sits on the line under its label. Only suggestions: the person reviews them. |
| `ocr.ts`, `ocr-langs.ts` | Reading text out of a picture, offline, in 20 languages shipped with the app. Loads on first use; one worker serves a run of pictures and shuts down 15 seconds after the last. |
| `qr.ts` | Finds QR codes (they can carry a Wi-Fi password or a login link) so they can be blacked out. |
| `cutout.ts` | AI background removal on this PC: a small model shipped inside, loaded the first time someone asks. The result is a new layer marked as edited. |
| `look/engine.ts` | The photo edit engine: Tune, Curves, Brush, Frame and Auto over ImageData. Runs the same in Edit, on Save and in Automate. |
| `perspective.ts` | Four corners of a slanted page become a straight rectangle. |
| `sanitize.ts` | Rich text pasted into text boxes is cleaned to a small safe set: no scripts, events or remote images. |
| `zip.ts` | Zips one file per turn, so a big export keeps the page responsive and never holds every picture twice. |
| `draw/model.ts`, `display.ts`, `geometry.ts` | The drawing page model, its turn into simple primitives (drawn as SVG on screen and as vector PDF), right-angle routing and smoothing. |
| `draw/mermaid.ts` | Mermaid flowcharts (`graph TD`, `flowchart LR`) into movable boxes and links. Limits: 500 boxes, 2,000 links, 2,000 characters a line, so crafted text can't freeze the page. Other diagram kinds are reported, not guessed. |
| `draw/looks.ts`, `linktypes.ts`, `netkit*.ts`, `device-sets.ts`, `glyphs.ts` | Hand-drawn looks, link types, network kit pieces, which icon packs a job sees, and the line icons. |

---

## 6. What leaves your PC (and what never does)

**Nothing leaves by itself.** SceneBrick has no server, no account, no update check, no telemetry and no network code.
The page's security policy allows connections only to the app itself.

Things only *you* send, and how:

| You do | What happens |
|---|---|
| **Send to phone / Share** | Windows' own Share panel opens with pixel-only PNG copies made locally in the app's cache folder. No place, date or camera notes. SceneBrick itself sends nothing; the app you pick does. |
| **Export** | A file is written where you choose. Pictures are redrawn, so metadata from the originals never goes with them. |
| **Copy** | The picture goes on the clipboard. |
| **Open in the sibling PDF app** | A temporary PDF is handed to that app on this PC. |

**The installer** never downloads anything and doesn't carry WebView2 (`webviewInstallMode` is `skip`). Windows 11 has it
and most Windows 10 PCs do; on one without it, SceneBrick says to get it from Microsoft. Before 1.1 the installer carried
it, which made the file about 330 MB.

**One warning, not a block:** if the screenshots folder looks cloud-synced, SceneBrick says so once, because every
screenshot would then upload through the sync app. The person decides.

---

## 7. Evidence in detail

An Evidence collection is for pictures that must hold up later: an incident, a dispute, a test record.

1. **Protected originals.** Every picture brought in as an original (taken, added from the PC, imported, joined) is
   marked protected. Saving an edit never writes over it: the first save makes an edited copy, later saves update the
   copy. This holds even after the collection is switched back to Creative, and whatever the list file says.
2. **SHA-256.** Each picture's SHA-256 is recorded when it arrives. For a file from the PC, the hash of the file as it
   was there is kept too (`before`).
3. **A chained history.** `.history.jsonl` gets one JSON line per change: `at`, `action`, `file`, `sha256`, `before`
   and `prev`. `prev` is the SHA-256 of the line before, so changing or removing a line breaks the chain. The line is
   written (and synced to disk) before the change counts: if the line can't be written, the change is undone and an
   error shown. Renames, restores and deletes for good are logged too.
4. **Verify replays the history** (`library/history.rs` `replay`, `items.rs` `verify_dir`). The list file is plain
   JSON anyone can edit, so it is not trusted. Verify follows the history through renames, deletes and restores and
   checks that every file the history recorded is there with the SHA-256 it last recorded. An original never takes a
   new hash, even if a line says it changed. It reports:
   - pictures **changed** or **missing**;
   - originals in the list the history never recorded (**unrecorded**: their hash is only the list's word);
   - the first **broken** line of the chain, and **unreadable** lines;
   - an Evidence collection with no history at all as broken at line 1;
   - lines without `prev` after the chain started.
5. **The fingerprint.** Verify shows the SHA-256 of the history's last line, with a Copy button for all 64 characters.
   A chain alone can be rebuilt by someone with the folder. Keep the fingerprint somewhere else (email it to yourself):
   a different fingerprint later means the history was rewritten.
6. **Numbers never reused.** The next number is past every number in the list, in the Recycle bin and in the history,
   so even a damaged list can't hand out "ss3" again.
7. **Never cleaned up automatically.** The Recycle bin's 30 days and the auto clean-up skip Evidence pictures. They go
   only when deleted for good by hand, which asks first and is logged.
8. **Redaction is burned in before writing.** A black-out is part of the pixels before the file exists.

**What it can't prove:** who took a picture or when. The history shows that it was changed, not who wrote it.

---

## 8. Privacy helpers

- **Private-info finding** (`core/private.ts`). After OCR reads a picture, the finder suggests what to cover: network
  addresses, emails, phones, card numbers, tokens and keys, serial numbers, IBANs, `DB_PASSWORD=` style lines, and
  values after password, PIN or key labels, hidden in full. QR codes are found too. The person reviews every
  suggestion.
- **Covers are burned in.** Black-out pixelates and then covers. One Blur in Edit makes text unreadable. Both are drawn into
  the pixels before any file is written. Copies of a selection include every layer and cover.
- **Draw covers are never kept over an uncovered picture.** Draw shapes are a layer on top, so a box over a password
  is not a cover by itself. When a drawing is saved on a picture, the drawing becomes part of the picture. Kept edits
  (`.edits/`) are never written when shapes are on top, and the recovery copy has the covers drawn in. Ctrl+S in Draw
  on a picture saves the picture, not a separate drawing with the uncovered picture under it.
- **Tutorial titles** never take text from a private line.
- **Metadata never leaves.** Exports are redrawn; Share sends pixel-only copies.
- **Use black-out, not Draw boxes, to hide things.** The README says so too.

---

## 9. Staying light: the budget

| What | The budget |
|---|---|
| Between captures | Only the tray and the hotkey. No timer, no polling. |
| A capture | Frozen frames for each monitor, dropped as soon as the last overlay closes. |
| Studio | Made on open, destroyed on close (its WebView processes end). "Keep Studio ready" trades memory for speed and is off by default. |
| Edit undo | At most 40 steps and 600 MB. Layer steps are cheap: the layer list is kept by reference. A single step over the budget is not kept. |
| Draw undo | At most 60 steps and about 150 million characters of page text. |
| Story | Keeps the full pictures for 4 scenes around the one shown; thumbnails are drawn two at a time and freed. |
| Thumbnails | 480-pixel JPEGs made on first use in `.thumbs/`. Collect, Tutorial and the Recycle bin load them as cards scroll into view and free them when the page changes. |
| Scrolling capture | 300 MB of frames at most; freed on Done or Cancel. |
| Screen video | Written to disk each second; never held in memory. |
| OCR | Loads on first use; the worker shuts down 15 s after the last picture. |
| AI cut-out | The model loads only when asked. |
| Pictures | 16,000 pixels a side and 120 million pixels at most; bigger or damaged files are refused before they freeze the app. |

---

## 10. Honest limits

- **Print Screen and the OS screenshot tool.** With Windows' "Use the Print screen key to open screen capture" on (the
  Windows 11 default), Windows can take the key. Ctrl+Shift+X is then kept as well, and Settings says why.
- **Protected windows capture black** (DRM video, some banking and work apps). The overlay warns "This looks black".
- **Screen video has no sound.**
- **Evidence shows a change, not an author.** It cannot prove who took a picture or when.
- **Still to check by hand** (list in `docs/WINDOWS-CHECKS.md`):
  - two monitors at different scales;
  - protected windows;
  - scrolling capture in a browser;
  - Send to phone end to end;
  - the Start with Windows sign-in;
  - an install on a PC without internet;
  - closing Studio while recording (the take should land in `Videos\SceneBrick`).

---

## 11. Files SceneBrick writes

**The screenshots folder** (default `Pictures\SceneBrick`, changeable in Settings):

```
Pictures\SceneBrick\
  2026-12-02\                 a collection (today's date by default, or a name you give)
    ss1.png  ss2.png …        captures, numbered, never reused
    Login page.png            a picture you named (the file is renamed to match)
    Network.png  Network.scene  a drawing and its editable shapes
    .scenebrick.json          the list: labels, order, captions, SHA-256, OCR text, flags
    .scenebrick.json.bak      the last good list
    .history.jsonl            Evidence collections: the chained history
    .thumbs\ssN.png.jpg       480-pixel thumbnails, made on first use
    .edits\<sha256>.json/.png kept photo edits, so they can be changed after saving
  .recycle\
    index.json                the Recycle bin's list
    <id> …                    deleted pictures (30 days; Evidence until you delete them)
```

Damaged files are never written over: they are kept as `<name>.bad-<time>`, one copy per content.

**Outside the folder** (Tauri's per-user app folders, named `io.github.adeeb111.scenebrick`):

| Where | What |
|---|---|
| `%APPDATA%\io.github.adeeb111.scenebrick\settings.json` | Settings. |
| `%APPDATA%\io.github.adeeb111.scenebrick\recovery\` | Unsaved Edit, Draw and Story work, every half minute; cleared after a save. |
| `%LOCALAPPDATA%\io.github.adeeb111.scenebrick\recordings\` | The take being recorded; old ones cleared at start. |
| `%LOCALAPPDATA%\io.github.adeeb111.scenebrick\share\` | Pixel-only copies for the Share panel; cleared each share and at start. |
| `Videos\SceneBrick\` | Recordings when no place was picked. |
| `%TEMP%\SceneBrick <time>.pdf` | PDFs handed to the sibling PDF app; removed after a day. |
| `HKCU\…\Run` | Start with Windows, only when turned on. |
| `HKCU\Software\Classes\…` | "Edit with SceneBrick", Open with, `.scenebrick` projects (set by the installer, per user). |

Exports go only where you choose.

---

## 12. Build, test, release

**Checks** (also in `docs/WINDOWS-CHECKS.md`):

```powershell
npm run typecheck
npm test
npm run check:comments
npm run test:ui
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
```

- `npm test` runs the unit tests (vitest) for the shared engines: marks, export, PDF text, private-info finding,
  tutorial titles, Story, Draw, history and the names check.
- `npm run check:comments` refuses a `//` comment after code on the same line.
- `npm run test:ui` builds the app and runs `tests/ui/run.py`: the real pages in Chromium on a `vite preview` server
  (port 4173), with `tests/ui/mock.js` standing in for the Rust side. `window.__delay = { lib_replace: 600 }` makes a
  command slow, to test double clicks and timing. One group only: `python tests/ui/run.py photo`. When a command is
  added in Rust, it is added to the mock too.
- `cargo test` covers the library (Evidence, Verify, names, limits, the Recycle bin), settings and the hotkey rule.
- Coverage: `COVERAGE=1` for the UI suite, then `npm run coverage:ui`.

**CI** (`.github/workflows/ci.yml`) runs on every push to `dev-1.0` and `main`: typecheck, unit tests, comments, the UI
suite, `npm audit`, an SBOM, `cargo test` and `cargo audit` on Linux, and Windows clippy.

**Build:** `npx tauri build` makes the per-user NSIS setup under `src-tauri\target\release\bundle\nsis\`.

**Release:** bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push a
tag such as `v1.1.0`. CI builds the installer and makes a draft release. `scripts/finish-release.ps1` on Adeeb's PC then
signs it, uploads it and, with `-Publish`, makes it public.
Work happens on `dev-1.0`; `main` is never pushed by hand.

---

## 13. What 0.2 added

Everything below is on `dev-1.0` since `v0.1.0`.

### 13.1 Tutorial Studio
A collection becomes numbered steps: suggested titles from the click, unchanged pictures found, private info hidden
in every exported copy, a zoomed callout on the click. PDF, document, video, web page and Markdown.

### 13.2 Evidence hardening
Protected originals that stay protected whatever the list says; a chained history with `prev`; Verify driven by the
history; the fingerprint; numbers never reused even after a damaged list; renames, restores and deletes for good
logged; pictures with no recorded SHA-256 listed.

### 13.3 Edit
Photo edits (Auto, Tune, Curves, Brush, Frame) and saved Looks; restyle text; re-edit after save through `.edits/`;
Edit, Draw and Story on one picture.

### 13.4 Draw
Drawings reopen as shapes (`.scene` beside the picture); flowchart shapes; Draw for everyone with icon packs by job;
Mermaid limits; faster redraw.

### 13.5 PDFs in more scripts
Chinese, Japanese and Korean text in PDFs, with Windows' own fonts embedded (only the letters used); Windows 11's
font collections read directly.

### 13.6 Installs without internet
Setup never goes online (`webviewInstallMode` is `skip`). WebView2 has to be on the PC: Windows 11 has it.

### 13.7 Review and test passes (2026-12-02)
- **Review fixes:** Send to phone shares pixel-only copies; pictures from outside fully checked, with a 120 million
  pixel cap; the folder can only be picked in the app's dialog.
- **Windows checks:** Print Screen fallback, Windows fonts, EXIF turn for phone photos, Studio lifecycle and leaks, a
  simpler capture bar, pictures dropped anywhere.
- **First-use QA:** private-info labels, Evidence safety prompts, Draw covers burned in, Draw text boxes.
- **Bug hunt:** an Evidence original opened from outside the folder is saved beside it; recordings kept when Studio
  closes; list files that could point outside the folder; settings saved at the same time; black-outs in scrolling
  capture; stale pages.
- **Senior-tester pass:** Verify from the history; hostile input (names, numbers, Mermaid, linked subfolders); timing
  (double clicks run once); keyboard and small screens; control characters in exports; scale (3,000 shapes, 2,000
  pictures, Story and thumbnails freed).
- **Tests at the last pass:** 38 Rust tests, 82 unit tests, 232 UI checks plus 18 in the `hunt` group, Windows clippy clean.
