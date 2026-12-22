# From MindBot (github.com/adeeb111/MindBot)

Both folders are copies of commit `9614ea6` (main, 21 December 2026). Each is replaced only as a whole; a fault in one is fixed in MindBot.

| Folder | What | From |
| --- | --- | --- |
| `appdoor/` | The door for AI apps: the switch, the yes card, limits, record. Rust | `appdoor/native` (`Cargo.toml`, `README.md`, `src`, `include`), `appdoor/LICENSE` |
| `mindbot/` | The engine and the screen behind Ask | `dist/mindbot` after `npm ci && npm run build:lib` |

## The one change made here

`appdoor/src/lib.rs`, `result()`: an app's answer may carry `picture: { data, mime }` (PNG or JPEG), which goes to the AI app as an image.
AppDoor had only text. **Put it in MindBot too, or the next copy loses pictures** (`tests/mcp/run.py` fails then).

## What is used

`mindbot`, `mindbot/ui`, `mindbot/terms`. The other parts are never imported, so they are not in the app: `channels.js` can reach the network, and
`tests/ask.test.ts` keeps it out.
