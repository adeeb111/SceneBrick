# From MindBot (github.com/adeeb111/MindBot)

Both folders are copies of commit `9614ea6` (main, 21 December 2026). Each is replaced only as a whole; a fault in one is fixed in MindBot.

| Folder | What | From |
| --- | --- | --- |
| `appdoor/` | The door for AI apps: the switch, the yes card, limits, record. Rust | `appdoor/native` (`Cargo.toml`, `README.md`, `src`, `include`), `appdoor/LICENSE` |
| `mindbot/` | The engine and the screen behind Ask | `dist/mindbot` after `npm ci && npm run build:lib` |

## The three changes made here

They belong in MindBot too; until then, make them again after a new copy.

1. `appdoor/src/lib.rs`, `result()`: an app's answer may carry `picture: { data, mime }` (PNG or JPEG), which goes to the AI app as an image.
   AppDoor had only text. Without it `tests/mcp/run.py` fails.
2. `appdoor/Cargo.toml`: `ed25519-dalek` 3, not 2, whose `curve25519-dalek` 4 has a known fault (RUSTSEC-2026-0620). AppDoor's own 51 tests pass
   with it. Without it the audit on GitHub fails.
3. `appdoor/src/lib.rs` and `ops.rs`, `forget_answers()`: answers kept for a job or a repeated request go when the person stops sharing a
   collection or hides more, those of calls still running too. Without it an AI app could fetch one afterwards.

## What is used

`mindbot`, `mindbot/ui`, `mindbot/terms`. The other parts are never imported, so they are not in the app: `channels.js` can reach the network, and
`tests/ask.test.ts` keeps it out.
