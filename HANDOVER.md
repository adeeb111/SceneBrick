Last rewritten 23 December 2026, after the PC test. The only handover and the only list of what is next. Rewrite it at the end of your session.
- Live release: **1.1.0** (23 December 2026). The new website is live too (24 December), with the bird at the top (`site/bird.js`). `site/` on `dev-1.0` is its source, `main` is older; nothing copies it to `gh-pages` by itself (keep the CNAME there). **Every release:** put the new version in the 3 download links of `site/index.html`; they start the setup file itself.
- **Everything goes in 1.1** (Adeeb, 23 December), Live Draw and the tools for AI apps too. It comes out **twice**: as the signed setup on GitHub, and as an MSIX in the **Microsoft Store**. The PC session tests, he does the last check and signs.
- **The build to test:** the newest CI run started by hand ("Build the Windows installer") has both: `SceneBrick-setup` (unsigned) and `SceneBrick-store` (.msix, not signed: Microsoft signs it).
- **After the test:** fixes in one build; merge dev-1.0 into `main`, tag `v1.1.0` (from his PC: a cloud session may push no tags), CI makes the draft, its notes are written, he runs `scripts/finish-release.ps1 v1.1.0 -Publish`; then `site/` goes to `gh-pages` (keep its CNAME). `scenebrick.com/privacy.html` must be up **before** the Store submission.
- **Store** (`store/`, made like AdeeboMeter's): `pack.ps1` builds, `try.ps1` tries it, `listing/en.md` has every field, checked against Store Policies 7.19. **Adeeb:** reserve the name SceneBrick in Partner Center and compare its identity with `Package.appxmanifest` (the Name there, `AdeebKhan.SceneBrick`, is a guess after AdeeboMeter's). What a Store copy does differently is in `packaged.rs`: it can't change Windows' Print Screen setting (opens the page), a startup task, an alias for AI apps. **Never run on Windows.**
- **For MindBot's repo** (from the AI review, 23 December): AppDoor keeps up to 180 MB of pictures sent in; an oversized message drops the session; a DNS lookup sits in `policy.rs:382`.
- **Licences:** `node scripts/licences.mjs` writes `public/licences.txt` (Settings > Licences); a test fails when it is old. No GPL in anything shipped.

## Tested on Adeeb's PC, 23 December (1.1.0 setup from CI, 01f734a, installed over 1.0)
One monitor, 1920x1080 at 125%. Another screenshot program held Print Screen: Ctrl+Shift+X was used. Test pictures: collection `test-23-dec`.
- **Passed:** setup over the old copy, the bird in the tray (back in the tray after Close, new logo in setup, Studio and taskbar); recording (Stop bar at the top, 46 s MP4, Save in the
  folder); pins to the pixel, accent border, click-through X; unsaved work offered and opens; first Esc and Enter; quick drags the size asked; scrolling capture
  on the Vec page (side menu and first code block once); Live Draw Freeze then Save (no hang, no toolbar); Change folder; Esc then the key 20 times: no faint copy.
- **Numbers:** key to capture screen about 107 ms (75-151; 22 Dec: 50-95, the new code doesn't explain it: compare `ov.grab` and `ov.speed` in Settings).
  Fresh idle 53 MB RAM. Studio closed 30 s: 476 MB, 60 s: 406 MB (aim 346). After 8 captures: 585-617 MB.
- **Installed now:** dev-1.0 built with `tauri build --no-bundle` over the installed exe (the CI exe is `scenebrick-1.1.0-ci.exe.bak` beside it). Seen there:
  the capture screen has the keys (Esc then the key 0 of 20 stuck, was 2 of 10: WebView2 `MoveFocus`, `keys_to_page`); Ctrl+Shift+D and the tray pen (0.5 s);
  key to capture screen 96 ms; Studio closed 61 MB at 60 s; 70 captures 208 MB, 70 MB 30 s later; `--mcp` says "turned off" until Settings says so.
- **Fixed after the test, in that build, not seen on Windows:** a whole-screen picture for AI apps saved with its passwords (`screen::take` looks over it
  too); "Keep in the Recycle bin" ticked with a black-out; a double finish of one capture; Undo after a crash over newer work; a restored picture sharing a
  number; COM0, COM¹, CONIN$ names; memory after the viewer, Desk, pins and Live Draw (`fresh_soon`) and in Tutorial; Draw's AI tool lines capped at 64 MB;
  scrolling capture by the monitor's place; Studio's last note left in the next capture started from Studio; Enter on the first card; plain page-load errors;
  the export note through the whole check; the picker's focus; Screen video errors said; "Capture in -2"; the side bar scrolls at 1024x600.
- **Fixed after that, seen on Windows:** the taskbar stays while Live Draw is open (its windows are one pixel short: a window that covers all of the monitor is full screen to Windows); no laser dot in a Live Draw save (`away`); Compare: text that only got fainter is no text card (`dimmed`). A capture's result is said by the note in the corner, never in a picture, also while Studio shows (`note::told`; Studio
  still says a scrolling capture's warnings); a table with drawn lines was cut after its first row (the reader takes lines for "|", `noRules`); Quit
  named no pins (Studio wasn't allowed `pins_list`: `tests/capabilities.test.ts` now checks every page's calls); the door tests no longer clash.
- **Passed, 23 December afternoon:** PDF with Czech and Japanese (the text reads back, Yu Gothic embedded); a picture replaced while open in Edit (warns,
  Collect shows the new one); Evidence `com1.log` (made as `com1_.log`); Incident on real shots with Compare; Save as while drawing; white board. Reading
  the text of a wide area (54 words): 3.2 s each time.
- **Not reached:** AI apps' tools with AI apps on (his setting), two monitors, 150%, sleep, Teams or Outlook, signed build, MSIX; Ask's Memory "Remember" and a 3000-character question got no answer in the test page.
## Ideas from the testers, his call
Welcome card promises Print Screen before "Use it here" and signing out; Export has no plain PNG choice; Edit/Draw/Story are both side bar and editor tabs; Tutorial has no title or way back; Home lights Live Draw, not Region; the saved note names no folder; Draw's undo is two steps for a named box and never greys; a missing drawing opens blank without a word; story text scenes are cut to 3 lines; `make_story` covers only the first scene's picture.

## Next
| # | What | State |
| --- | --- | --- |
| 1 | The Live Draw key, then "Not reached" above and the Store part of `docs/WINDOWS-CHECKS.md`, then 1.1 | **PC session** |
| 2 | The rest of P0: 30 warm and 5 first captures, 200 capture and cancel rounds with memory before and after, mixed scaling, a monitor unplugged, locked screen, upgrade and going back | after 1 |
| 3 | Left out on purpose: reading text by itself after each capture, redaction profiles, the display scale of a scrolling capture; in Live Draw: showing keys and clicks (needs a keyboard hook), a live magnifier (it works on a frozen screen), drawings that follow a window | ask him |
| 5 | **Engine for the Pi** (`pi/`, branch `pi`, 30 December): films with sound, story, Draw and finding text, for MindBuddy; no window. `npm run pi` makes `pi/dist`, `pi/README.md` says how it is called. In MindBuddy it is the service `buddy-film`, on that repo's branch `film`, not merged; no page there calls it yet. Not run on a real Pi 5. Still misses some words on painted backgrounds | he tries it |
| 4 | SceneBrick Watch (recording in the background) is parked until he brings it up. Then: the PC monitor link, P4 guides that share a step, P3 rules, P6 short replay last | after |

## New on dev-1.0, not released
- **Compare**, **Incident**, **Review and share** (a zip with an offline report, a PDF, pictures and fingerprints; "Check a package" finds changes),
  **Details** in the viewer, narrowing by program and date, **Seen before**. Project files carry incidents and details. Private text is matched in one
  place (`src/core/match.ts`); text hidden in a picture is hidden in the notes too.
- **MindBot's SDK** (Adeeb, 21 December: wire it and build on it). Copies in `vendor/`, commit 9614ea6.
  - **AI apps** go through **AppDoor** (`door.rs`): the sealed switch (No; look and draft; also add pictures, each with a yes), its card, limits
    (30 calls a minute, 1 MB a message, so pictures sent in are at most about 650 KB) and record (kept until SceneBrick quits). SceneBrick has to be
    running. Its own rules stay: only ticked collections, never Evidence, private details taken out by the hidden page (`agent.rs`, `src/agent`).
    Agents on other PCs: off, not offered.
  - **Ask** (`src/ask`): SceneBrick answers which, how many, errors that came back and what changed; MindBot the rest, from at most 40 likely
    pictures. It can't change anything, keeps no chat, runs only while its page is open. Memory keeps what the person tells it.
  - New for AI apps (`screen.rs`, `since.rs`): long lists in parts, what changed since a mark, one picture of the screen, pointing at things on it.
    `read_table`, `mark_picture` (a copy, private details burned in), `make_story` (tutorial or demo, `src/agent/make.ts`). `wait_for_text` (`screen::wait`): one area, 4 minutes at most, a yes each, a note with Stop all the while (closed: it ends), nothing saved. Not built: agents on other PCs.
    Rules: private details of an area are looked for on the whole screen and burned into the saved picture (`screen::cover`); answers go when
    sharing or hiding changes (`forget_answers`); what is told by number isn't taken by its name. After an update "add" falls back to "look".
  - Tested with the real program on Linux (`tests/mcp/run.py`, 75) and in a browser (`run.py ask`, 13). Not on Windows. About 10 MB in the installed app.
  - For MindBot's own repo: pictures in AppDoor's answers and the patched signature library (done here: a new copy needs the three changes in `vendor/README.md` again); Enter doesn't send in `mindbot/ui` (done in `ask.ts`).
- **Daily use**: after a capture, several areas, copy as a table, read a QR code, pin the text, live pin. **Pins** (`pins.rs`), **live pins** (`live.rs`:
  Windows draws part of another window, nothing is captured), **Desk** (`desk.rs`, `src/desk`, Shift+Print Screen). Live pin and Desk seen on Windows.
- **Rules to keep**: a black-out holds in every area that shows the place (`hiddenIn`); nothing moves while text is read; AI apps search the
  cleaned text, never the original (`plain`), and get no answer from a collection unticked meanwhile; Ask hides passwords in its own lists.

## The check of 21 to 23 December
- **Seven rounds of testers who had never seen it** (23 December): what they found is fixed, except what is under Open. All checks pass in the cloud.
- Verify compares a changed original with the list too when its history line is gone; a small picture carries its picture's time and is made again when that differs; `lib_replace` gets the SHA-256 the file was opened with (`x-was`) and refuses one changed since.
- New rules in the code: a first save asks Rust for its name (`new_label`), so it never lands on another file; captions off means none are handed on; a project carries stories, the tutorial's settings and clicks, and says what could not be read; Stitch refuses instead of leaving the end out.
- Rules from the reviews: private words leave titles, notes and names only after **every** picture was read (`core/blackout.ts`); a cover stays on what it hides through a frame, a look and an SVG; Evidence is never turned off by a capture; only a drawing owns a `.scene` (`owns_scene`); work found after a crash is put aside (`story-old1`) so new work can't replace it.
- Marks stay movable after saving (`movable` in `core/marks.ts`, kept in `.edits` with the picture without them): not pen strokes, nothing under a black-out, never in Evidence or a capture of several areas. Saving over puts the picture before into the Recycle bin (`x-keep`), unless something was blacked out. Unsaved work is kept about 3 seconds after a change.
- Batch blacks out **first**, whatever the order of the steps; Studio waits for what is being typed before it closes (`written`) and asks while an export runs (`job`); a picture edited after a part was covered by hand is hidden from AI apps until it is looked over in Review and share; clean-up takes only captures nobody touched.
- Scrolling capture: rows that are there once in both grabs say how far the page went (`went`); a menu that stays put is kept once (`stays`), and when unsure twice: text is never painted over. Compare calls a fade a fade only if every small part of it is (`faded`).
- **Live Draw** (`livedraw.rs`, `src/livedraw`): Ctrl+Shift+D (his choice, changeable) or its own pen in the tray (23 December) draws over the live desktop; the key again gives the mouse back. Nothing runs while it is closed; it loads, unseen, while the mouse rests on the pen (`near`), so that the click is quick. The screen is only taken for Freeze and Capture. AI apps' marks look different, carry their name, go by themselves.
- Clean-up looks through every collection's stories and drafts first (`unused`). A command also belongs in `build.rs` and a `capabilities` file: a test checks it. A list that acts at once has `data-menu`; a delete button is `data-a="del"` or `data-c="delete"` (main.ts stops its double-click).
- Open: a side menu repeats in a scrolling capture when a whole screen is paged and none of its words are in the part both show; a finished capture is encoded and decoded twice (about 85 ms at 4K, after the screen is free again); a password labelled in one picture and alone in the next is covered there only in Incident and for AI apps; a renamed picture is missing in the stories that show it; a WebM recording has no length; hiding private text can still miss a word (207 of 216 found in hard test pictures, 182 before; where a place can't be read the pages say so); the bird was not checked in Safari or on a slow PC. The website is in `site/` (`index.html`, `style.css`, `site.js`, clips of the real pages in `v/`, a part "For humans and agents" with answers the real program gave and how to connect, plumage `img/p-*.webp`, film `img/launch.mp4`, font Mona Sans under OFL).

## Decided, don't ask again
- No clipboard history, no meeting tools, receipts, reminders or translation (21 December). Later, not now: saved searches in Collect, screenshots on a board in Draw, promo graphics. By default only Print Screen keys are taken, and Ctrl+Shift+D for Live Draw (23 December).
- 1.1 is about speed: the capture screen stays loaded, and memory may be a little higher for it.
- SceneBrick is for capture to documentation, it doesn't chase photo editors. Video without sound. Setup no longer carries WebView2 (Adeeb, 23 December: 357 MB was too big): without it SceneBrick says to get it from Microsoft (`webview_missing`). Setup never goes online.
- **Finished, don't check again:** 0.2, the tester rounds of 2 December, the security check of 5 December, Quick view, Batch, AI apps over MCP, signing, setup window.

## Traps that cost time before
- With Windows' own Print Screen tool on, or another screenshot program running, the key goes there. Ctrl+Shift+X then works too.
- Windows clippy runs in Linux too (`rustup target add x86_64-pc-windows-msvc`; `cargo clippy --target ...`): it checks, it can't run the app.
- **Packages: always the newest stable ones**, major versions too (Adeeb, 23 December: many security fixes are never announced). Held back: Tauri 3 (alpha),
  `windows` 0.62 (Tauri's WebView2 part needs it), `vendor/appdoor`'s own (MindBot's repo). Both audits on 23 December: no known holes.
- The release is signed with a code from Adeeb's phone, so GitHub can't finish it: `scripts/finish-release.ps1 v<version> -Publish` on his PC.
