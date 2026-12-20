# Handover: what is true now

Last rewritten 20 December 2026. The only handover and the only list of what is next. Rewrite it at the end of your session.

## In one minute

- Branch `dev-1.0`. Live release: **1.0.0** (6 December 2026), signed, on `main` and the website.
- Work on **1.1** has begun: instant capture (704c954, 13 December). The picture is taken at the key press, a plain window shows it at once, and the
  capture screens stay loaded and hidden.
- **The checks on GitHub fail since that commit.** Nothing newer than 1.0.0 may be released before they pass.
- The version files still say 1.0.0.

## Next

| # | What | State |
| --- | --- | --- |
| 1 | Make the checks pass. `tests/ui/run.py` line 521: `.ov-canvas` is missing when the capture page opens, because the page now loads hidden and waits for a capture; most likely the stand-in (`tests/ui/mock.js`) must arm it first. `cargo clippy` on Windows: 3 points in `src-tauri/src/freeze.rs` (type too complex, `chunks_exact_mut` at 130, fields set after `Default` at 195) | **first** |
| 2 | Adeeb tries the capture on his PC. His complaint was 10 to 15 seconds after the key. Settings, Speed shows "Key to picture taken": write the number down | after 1 |
| 3 | What else goes into 1.1 | **ask him** |

## Decided, don't ask again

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
- Windows clippy runs only on GitHub or on the PC, never in a Linux session.
- `tests/names.test.ts` fails on a company or product name anywhere, texts included.
- The release is signed with a code from Adeeb's phone, so GitHub can't finish it: `scripts/finish-release.ps1 v<version> -Publish` on his PC.
