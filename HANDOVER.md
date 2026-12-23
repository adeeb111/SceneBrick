# Handover: what is true now
Last rewritten 23 December 2026. The only handover and the only list of what is next. Rewrite it at the end of your session.
- Live release: **1.0.0** (6 December 2026), signed, on `main` and the website. The version files say 1.1.0.
- **Everything goes in 1.1** (Adeeb, 23 December), Live Draw and the tools for AI apps too. It comes out **twice**: as the signed setup on GitHub, and as an MSIX in the **Microsoft Store**. The PC session tests, he does the last check and signs.
- **The build to test:** the newest CI run started by hand ("Build the Windows installer") has both: `SceneBrick-setup` (unsigned) and `SceneBrick-store` (.msix, not signed: Microsoft signs it).
- **After the test:** fixes in one build; merge dev-1.0 into `main`, tag `v1.1.0` (from his PC: a cloud session may push no tags), CI makes the draft, its notes are written, he runs `scripts/finish-release.ps1 v1.1.0 -Publish`; then `site/` goes to `gh-pages` (keep its CNAME). `scenebrick.com/privacy.html` must be up **before** the Store submission.
- **Store** (`store/`, made like AdeeboMeter's): `pack.ps1` builds, `try.ps1` tries it, `listing/en.md` has every field, checked against Store Policies 7.19. **Adeeb:** reserve the name SceneBrick in Partner Center and compare its identity with `Package.appxmanifest` (the Name there, `AdeebKhan.SceneBrick`, is a guess after AdeeboMeter's). What a Store copy does differently is in `packaged.rs`: it can't change Windows' Print Screen setting (opens the page), a startup task, an alias for AI apps. **Never run on Windows.**
- **Licences:** `node scripts/licences.mjs` writes `public/licences.txt` (Settings > Licences); a test fails when it is old. No GPL in anything shipped.

## Test on Adeeb's PC: one build, 24 December
**His PC is off limits until he says it is free.** Unsigned copy: `tauri build --no-bundle --config` with identifier `...scenebrick.test`, its `settings.json` written first with `root` in its own
LOCALAPPDATA folder; delete both its folders after, then start the real SceneBrick once (they share the taskbar menu, autostart and Print Screen settings). Another screenshot program holds (Shift+)Print Screen there: use Ctrl+Shift+X. Fixed in the cloud, **none of it seen on Windows yet**; try each (the steps: `docs/WINDOWS-CHECKS.md`):
| What | Expect |
| --- | --- |
| Recording | the Stop bar is at the top of Studio, free of Windows' sharing bar; the MP4 has its length and skips around; Save opens in the screenshots folder |
| Pins | open exactly where they were captured, to the pixel (others: by the mouse); with click-through on, two buttons stay in the corner and the X works |
| Compare, active against inactive window | a title bar that only went grey is one or a few cards, "only fainter or darker"; a title with another number is a plain change; no "up: up → down" |
| Memory | open Studio, use it, close it, wait 30 s: near a fresh start (346 MB there, was 485). The browser underneath is started anew (`fresh_soon`) |
| Print Screen again right after Esc, 20 times | no small faint copy of the screen (the overlay's fading out is turned off; a likely cause, not proven) |
| Desk into Paint | **by hand**: the simulated mouse may have been the reason; nothing was changed |
| Scrolling capture (doc.rust-lang.org, Vec; a long table whose row lights up under the mouse) | the side menu once (small ones too, since 23 December), no text missing; is the first code block still there twice? Quick drags on the capture screen: the size asked for |
| Live Draw | everything: it never ran on Windows. Its pen in the tray beside the bird (not in the 23 December build). In mouse mode typing goes to the program in front at once; two monitors: Undo takes one drawing; Print Screen, then Save as while drawing; Esc works elsewhere after; the toolbar stays on top; white board, thickness. **Freeze, then Save: no hang and no toolbar in the picture** (fixed on Linux: raising the toolbar went round in circles there, `just_raised`) |
| AI apps' new tools | `wait_for_text`: a card, the note with Stop stays up and is in no picture; `mark_picture` and `make_story`: a card each, the copy covered, the story opens from Collect; a yes for each picture, and the card is not in it; an area beside "password:" comes back covered; a drawing goes the moment a card opens, and never lies under the toolbar |
| Unsaved work | edit a picture, end SceneBrick in Task Manager, start it: the work is offered and **opens** (until 23 December it never did) |
| Keys | F5 does nothing in Live Draw, on the capture screen and in Studio; the first Esc and the first Enter work on the capture screen, also after a cancelled capture, after the 3-second one and after Studio's Region button; the last region is there after a restart |
| After a capture | the "saved" note and "Capture in 1" are never in the next picture; the text's weight and place are the same while typing and in the saved picture (capture and Edit) |
| Files | Settings > Change folder opens the folder window; an incident's "Show in folder"; a PDF with arrows, Czech and Japanese; replace a picture in Explorer: Collect shows the new one, Edit asks before saving over it; an Evidence collection called `com1.log` keeps its pictures |
| Pins and Quit | a pin with the accent border; Quit warns while pins are open |
| Reading text | how long it takes: dark or dim parts are read twice now; memory after 70 captures |
| The new logo, a bird (`assets/logo.svg`, 23 December) | in the tray, on the dark taskbar, in the setup window; the beak is orange so that it shows on black |
| New packages (23 December) | all of the app's own are the newest, the screen library too (xcap 0.11): **capture on each monitor**, tray, hotkeys, a file dialog, Share, the setup window; time Print Screen again (was 50-95 ms) |
| Not checked before either | Compare and Incident on real screenshots (small fonts, dark mode, long tables), 150%, after sleep, Desk into Teams or Outlook, a table into Excel, setup, `scripts/test-build.ps1` (signed) |
Measured there on 22 December: key to capture screen 50-95 ms (was 200); 45 captures 363 MB RAM (was 521). Can't be changed: Windows' own window picker names the page ("tauri.localhost") and shows its sharing bar.

## Next
| # | What | State |
| --- | --- | --- |
| 1 | The test above and the Store part of `docs/WINDOWS-CHECKS.md`, then 1.1 | **PC session** |
| 2 | The rest of P0: 30 warm and 5 first captures, 200 capture and cancel rounds with memory before and after, mixed scaling, a monitor unplugged, locked screen, upgrade and going back | after 1 |
| 3 | Left out on purpose: reading text by itself after each capture, redaction profiles, the display scale of a scrolling capture; in Live Draw: showing keys and clicks (needs a keyboard hook), a live magnifier (it works on a frozen screen), drawings that follow a window | ask him |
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
- Open: a side menu repeats in a scrolling capture when a whole screen is paged and none of its words are in the part both show; a finished capture is encoded and decoded twice (about 85 ms at 4K, after the screen is free again); AppDoor keeps up to 180 MB of pictures AI apps sent (MindBot's repo); a password labelled in one picture and alone in the next is covered there only in Incident and for AI apps; a renamed picture is missing in the stories that show it; a WebM recording has no length; hiding private text can still miss a word (207 of 216 found in hard test pictures, 182 before; where a place can't be read the pages say so); the live website is still the old one. The redesign is in `site/` (`index.html`, `style.css`, `site.js`, clips of the real pages in `v/`, a part "For humans and agents" with answers the real program gave and how to connect, plumage `img/p-*.webp`, film `img/launch.mp4`, font Mona Sans under OFL); Adeeb decided (23 December): publish it to gh-pages together with the 1.1 release, not before; keep the CNAME there.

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
