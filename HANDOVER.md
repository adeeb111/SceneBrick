# Handover: what is true now

Last rewritten 21 December 2026. The only handover and the only list of what is next. Rewrite it at the end of your session.

## In one minute

- Branch `dev-1.0`. Live release: **1.0.0** (6 December 2026), signed, on `main` and the website.
- Work on **1.1** has begun: instant capture (704c954, 13 December). The picture is taken at the key press, a plain window shows it at once, and the
  capture screens stay loaded and hidden.
- The checks on GitHub pass again (21 December), Windows lint included.
- Fixed on the way: a key press right after Esc could be sent to a capture page that was still reloading, and nothing
  showed for 8 seconds. **Not tried on a Windows PC yet**, and neither is the rest of instant capture.
- The version files still say 1.0.0.

## Next

| # | What | State |
| --- | --- | --- |
| 1 | A signed test build on Adeeb's PC: `scripts/test-build.ps1` (new, **never run yet**). First note 1.0.0's delay, then Settings, Speed, "Key to picture taken". Also Esc and the key again at once, two monitors, after sleep | **Adeeb** |
| 2 | The rest of P0: 30 warm and 5 first captures, 200 capture and cancel rounds with memory before and after, mixed scaling, a monitor unplugged, locked screen, upgrade and going back | after 1 |
| 3 | Try Compare and Incident on real screenshots (small fonts, dark mode, long tables). Built and tested on drawn pictures only | with 1 |
| 4 | What P1 and P2 still lack: capture details (app, version, scale), search by date and app, recurring errors, look-alikes, PDF of the report, incidents inside a project file | next |
| 5 | P5 compare for AI apps and tests, P4 guides that share a step, P3 rules, P6 short replay last | after |

Adeeb asked for the whole roadmap (21 December). Its numbers are targets, not results.

## New on dev-1.0, not released

- **Compare**: names the row, column and both values, marks them in both pictures; asks where the text was not read clearly; slider, overlay,
  changes, ignore an area, line up by hand.
- **Incident** (Collect): pictures in order, confirmed changes, notes; a guess at the cause is kept apart.
- **Review and share**: every picture looked over, then a zip with an offline report, pictures and fingerprints. Text hidden in a picture is
  hidden in the notes too. "Check a package" finds changed, missing and added files.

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
