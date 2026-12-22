# Handover: what is true now

Last rewritten 21 December 2026. The only handover and the only list of what is next. Rewrite it at the end of your session.

## In one minute

- Branch `dev-1.0`. Live release: **1.0.0** (6 December 2026), signed, on `main` and the website.
- **Everything goes in 1.1** (Adeeb, 21 December), the daily-use tools below included. First in it: instant capture (704c954, 13 December). The picture is taken at the key press, a plain window shows it at once, and the
  capture screens stay loaded and hidden.
- The checks on GitHub pass again (21 December), Windows lint included.
- Capture faults fixed: Esc while a capture was being put together did not stop it; a cancelled page could come back as a blank screen;
  a capture just after signing in was thrown away at 8 seconds (now 30, Esc works). **None of it tried on a Windows PC yet.**
- The version files still say 1.0.0.

## Next

| # | What | State |
| --- | --- | --- |
| 1 | A signed test build on Adeeb's PC: `scripts/test-build.ps1` (new, **never run yet**). First note 1.0.0's delay, then Settings, Speed, "Key to picture taken". Also Esc and the key again at once, two monitors, after sleep. **Live pins, see-through and click-through pins, dragging from Desk into Teams or Outlook, a table into Excel** | **Adeeb** |
| 2 | The rest of P0: 30 warm and 5 first captures, 200 capture and cancel rounds with memory before and after, mixed scaling, a monitor unplugged, locked screen, upgrade and going back | after 1 |
| 3 | Try Compare and Incident on real screenshots (small fonts, dark mode, long tables). Built and tested on drawn pictures only | with 1 |
| 4 | Left out of P1 and P2 on purpose: reading text by itself after each capture (it costs CPU; Read all does it), redaction profiles, the display scale of a scrolling capture | ask him |
| 5 | Then: capture by AI apps and the PC monitor link (after 1), P4 guides that share a step, P3 rules, P6 short replay last | after |

Adeeb asked for the whole roadmap (21 December). Its numbers are targets, not results.

## New on dev-1.0, not released

- **Compare**: names the row, column and both values, marks them in both pictures; asks where the text was not read clearly; slider, overlay,
  changes, ignore an area, line up by hand.
- **Incident** (Collect): pictures in order, confirmed changes, notes; a guess at the cause is kept apart.
- **Review and share**: every picture looked over, then a zip with an offline report, a PDF, pictures and fingerprints. Text hidden in a picture is
  hidden in the notes too. "Check a package" finds changed, missing and added files.
- **Details** (Info in the viewer): when it was taken, program and version, scale, incidents. Only captures from now on have them.
- **Collect** narrows by program and date; the viewer outlines the words searched for. **Seen before**: look-alikes, and errors that came back
  with what helped last time. Project files carry incidents and details.

- **Rechecked 21 December** by three reviewers and on rendered terminals and dashboards; every fault found has a test where one is possible.
  Private text is matched in one place (`src/core/match.ts`). A value's pixels are compared where it stands (`apart` in `src/core/compare.ts`).
  Every capture has a number, and a page of an ended one is not listened to. "Incidents" and "Tutorial" are names no picture can take.

- **Speed pass, 21 December** (measured here with a 4K picture, not on Windows): PNGs in 25 ms, not 325, on every copy and save (`opt-level = 3`); the
  clipboard is filled before the picture is saved; nothing is copied before the freeze screen shows; two pictures are read at once; Compare lines
  up once. Left alone as fast enough: the capture page (43 ms at 4K), Collect (3,000 cards in 0.5 s).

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
- **Checked by two reviewers, 21 December**; what they found is fixed, each with a test where one is possible. The rules it left: a black-out holds in every
  area that shows the place (`hiddenIn`); nothing moves while text is read; AI apps search the cleaned text, never the original (`plain`), and get no
  answer from a collection unticked meanwhile; Ask hides passwords in its own lists (`hideKeys`). Open: a live pin of an old program that Windows
  scales up may show the wrong part (try one at 150%).

## Decided, don't ask again

- No clipboard history, no meeting tools, receipts, reminders or translation (21 December). Later, not now: saved searches in Collect, screenshots on a
  board in Draw, promo graphics. By default only Print Screen keys are taken, so no other app loses a shortcut.
- 1.1 is about speed: the capture screen stays loaded, and memory may be a little higher for it.
- SceneBrick is for capture to documentation: evidence, privacy, steps and story, diagrams. It doesn't chase photo editors.
- Offline, no admin rights, no telemetry. Video without sound. One accent, teal. No company or product names.
- The installer carries WebView2, so setup never goes online (about 330 MB).
- Evidence originals never change.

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
