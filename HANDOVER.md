# Handover: what is true now

Last rewritten 23 December 2026. The only handover and the only list of what is next. Rewrite it at the end of your session.
## In one minute
- Branch `dev-1.0`; the fixes of 23 December are on `dev-1.0-lm3sh1`, not yet on `dev-1.0`. Live release: **1.0.0** (6 December 2026), signed, on `main` and the website.
- **Everything goes in 1.1** (Adeeb, 21 December), the daily-use tools below included. First in it: instant capture.
- Tried on Windows with a test copy (22 December): tray, capture, tools, table, Esc, Collect, Settings. The version files still say 1.0.0.

## Next
| # | What | State |
| --- | --- | --- |
| 1 | A signed test build on Adeeb's PC: `scripts/test-build.ps1` (new, **never run yet**). First note 1.0.0's delay, then Settings, Speed, "Key to picture taken". Also Esc and the key again at once, two monitors, after sleep. **Live pins, see-through and click-through pins, dragging from Desk into Teams or Outlook, a table into Excel** | **Adeeb** |
| 2 | The rest of P0: 30 warm and 5 first captures, 200 capture and cancel rounds with memory before and after, mixed scaling, a monitor unplugged, locked screen, upgrade and going back | after 1 |
| 3 | Try Compare and Incident on real screenshots (small fonts, dark mode, long tables). Built and tested on drawn pictures only | with 1 |
| 4 | Left out of P1 and P2 on purpose: reading text by itself after each capture (it costs CPU; Read all does it), redaction profiles, the display scale of a scrolling capture | ask him |
| 5 | Then: capture by AI apps and the PC monitor link (after 1), P4 guides that share a step, P3 rules, P6 short replay last | after |

## New on dev-1.0, not released
- **Compare**: names the row, column and both values, marks them in both pictures; asks where the text was not read clearly; slider, overlay,
  changes, ignore an area, line up by hand.
- **Incident** (Collect): pictures in order, confirmed changes, notes; a guess at the cause is kept apart.
- **Review and share**: every picture looked over, then a zip with an offline report, a PDF, pictures and fingerprints. Text hidden in a picture is
  hidden in the notes too. "Check a package" finds changed, missing and added files.
- **Details** (Info in the viewer): when it was taken, program and version, scale, incidents. Only captures from now on have them.
- **Collect** narrows by program and date; the viewer outlines the words searched for. **Seen before**: look-alikes, and errors that came back
  with what helped last time. Project files carry incidents and details. Private text is matched in one place (`src/core/match.ts`).
- **MindBot's SDK** (Adeeb, 21 December: wire it and build on it). Copies in `vendor/`, commit 9614ea6.
  - **AI apps** go through **AppDoor** (`door.rs`): the sealed switch (No; look and draft; also add pictures, each with a yes), its card, limits
    (30 calls a minute, 1 MB a message, so pictures sent in are at most about 650 KB) and record (kept until SceneBrick quits). SceneBrick has to be
    running. Its own rules stay: only ticked collections, never Evidence, private details taken out by the hidden page (`agent.rs`, `src/agent`).
    Whoever used AI apps in 1.0.0 turns them on and ticks collections once more. Agents on other PCs: off, not offered.
  - **Ask** (`src/ask`): SceneBrick answers which, how many, errors that came back and what changed; MindBot the rest, from at most 40 likely
    pictures. It can't change anything, keeps no chat, runs only while its page is open. Memory keeps what the person tells it.
  - Tested with the real program on Linux (`tests/mcp/run.py`, 36) and in a browser (`run.py ask`, 13). **Not on Windows: the yes card, the sealed
    switch, memory.** It adds about 10 MB to the installed app.
  - For MindBot's own repo: pictures in AppDoor's answers and the patched signature library (both done here, `vendor/README.md`); Enter doesn't send in `mindbot/ui` (done in `ask.ts`);
    "is port 1/1/2 up?" is sometimes read as a network port.
- **Daily use** (21 December): right after a capture, more than one area (Shift+drag, joined as one picture), copy as a table (1/1/2 stays text in a
  spreadsheet), read a QR code, pin the text, live pin. **Pins** (`pins.rs`): see-through, clicks go through (Desk turns that off), move together, text,
  what was copied. **Live pins** (`live.rs`): Windows draws part of another window (a DWM thumbnail), nothing is captured; it can stop while that window
  is minimized. **Desk** (`desk.rs`, `src/desk`): Shift+Print Screen; newest pictures to drag out, and the pins; gone when closed.
  Tested in a browser (`run.py daily`, 30); Desk, its key and a text pin seen in the real program on Linux. **Live pins have only been compiled.**
- **Rules to keep**: a black-out holds in every area that shows the place (`hiddenIn`); nothing moves while text is read; AI apps search the
  cleaned text, never the original (`plain`), and get no answer from a collection unticked meanwhile; Ask hides passwords in its own lists.

## The check of 21 to 23 December
- New rules in the code: a first save asks Rust for its name (`new_label`), so it never lands on another file; captions off means none are handed on;
  a project carries stories, the tutorial's settings and clicks, and says what could not be read; Stitch refuses instead of leaving the end out.
- Text the reader was unsure of is kept in copies, pins and tables, and the message says which words to check (not for a pin).
- Six more reviews (23 December), about 45 findings fixed. Rules: private words leave titles, notes and names only after **every** picture was read
  (`core/blackout.ts`); a cover stays on what it hides through a frame, a look and an SVG; Evidence is never turned off by a capture; only a drawing
  owns a `.scene` (`owns_scene`); work found after a crash is put aside (`story-old1`) so new work can't replace it.
- Scrolling capture copes with scroll bars, status bars and a caret, and says "scroll back a little" when a grab overlaps nothing. **Try it on real pages.**
- Round 2 (23 December, six senior reviews): some 28 findings, all but the ones under Open fixed. Rules: Batch blacks out **first**, whatever the order
  of the steps; Studio waits for what is being typed before it closes (`written`) and asks while an export runs (`job`); a picture edited after a part
  was covered by hand is hidden from AI apps until it is looked over in Review and share; clean-up takes only captures nobody touched.
- Scrolling capture matches in 8 strips, so a fixed menu or a late picture doesn't stop it; standing still 3 s elsewhere adds that part and says so.
- Passed in the cloud: Rust tests, Windows lint, unit tests, every page (`run.py saving`, `covers`, `closing` are new). **None of it has run on Windows.**
  Try there first: Ctrl+C with the mouse still, a capture page that crashes (`watch_page`), setup's version check, Quit right after a capture.
- On the capture screen a black-out stays on what it hides when the selection moves; drawings go along (Adeeb).
- Open: a finished capture is encoded and decoded twice (about 85 ms at 4K, after the screen is free again); key to screen 2 s and 60 s after the last
  capture (`ease` may slow the second); AppDoor keeps up to 180 MB of pictures AI apps sent (MindBot's repo);
  a password labelled in one picture and alone in the next is covered there only in Incident and for AI apps.
- Speed on Adeeb's PC before that batch: key to capture screen about 200 ms, 100 of them handing the picture to the page. It now goes over in shared
  memory (`give`). **Not measured.** Graphics memory was 521 MB after 45 captures; with the canvas in plain memory 60 MB after 25.
- **His PC is off limits until he says it is free.** Then: build, measure both again, dragging still smooth, Studio's window above the taskbar (`fits`),
  update and uninstall. Delete the test copy's `io.github.adeeb111.scenebrick.test` folders in APPDATA and LOCALAPPDATA.
- Known gap: renaming a picture does not update the stories that show it; the scene then says its picture is missing.

## Decided, don't ask again
- No clipboard history, no meeting tools, receipts, reminders or translation (21 December). Later, not now: saved searches in Collect, screenshots on a
  board in Draw, promo graphics. By default only Print Screen keys are taken, so no other app loses a shortcut.
- 1.1 is about speed: the capture screen stays loaded, and memory may be a little higher for it.
- SceneBrick is for capture to documentation: evidence, privacy, steps and story, diagrams. It doesn't chase photo editors.
- Offline, no admin rights, no telemetry. Video without sound. One accent, teal. No company or product names.
- The installer carries WebView2, so setup never goes online (about 330 MB).

## Finished, don't check again
0.2 (Tutorial Studio, Evidence, re-edit after save), the tester rounds of 2 December, the security check of 5 December, Quick view, Batch, AI apps
over MCP, signing and SceneBrick's own setup window.

## Traps that cost time before
- With Windows' own Print Screen tool on, Windows can take the key. Ctrl+Shift+X then works too.
- Windows clippy runs in a Linux session too: `rustup target add x86_64-pc-windows-msvc`, then `cargo clippy --target x86_64-pc-windows-msvc
  --all-targets -- -D warnings`. It checks, it can't run the app.
- A new copy of `vendor/appdoor` without the picture patch loses pictures for AI apps.
- `tests/names.test.ts` fails on a company or product name anywhere, texts included.
- The release is signed with a code from Adeeb's phone, so GitHub can't finish it: `scripts/finish-release.ps1 v<version> -Publish` on his PC.
