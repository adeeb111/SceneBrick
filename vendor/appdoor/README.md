# AppDoor for native apps

One file of abilities, two callbacks, and your app can be used by AI agents: the protocol, the pipe, the switches, the approvals, the limits and the
record are here, so no app writes them again. The rules are those of the JavaScript core (`../core`), and both speak the same protocol (MCP).

```text
AI agent ──stdio──► YourApp.exe --mcp ──pipe, this Windows user only──► your running app ──► your callback
                    (appdoor_helper)                                     (the door: off until the user turns it on)
```

| Your app | Use |
|---|---|
| C# (.NET Framework 4.x) | `csharp/AppDoor.cs` and `appdoor.dll` |
| Rust, Tauri | this crate: `appdoor::Door` |
| C, C++ | `include/appdoor.h` and `appdoor.dll` |
| Node, Electron | `../core` (JavaScript) |

## Add it

1. Write `abilities.json`: what agents may do (the pilot's is `../pilots/adeebometer/abilities.json`). P0 reads, P1 measures, P2 makes a new file, P3 changes
   something. Delete, shell, upload and credentials are refused. Optional, for the yes card's look: `"brand": { "name": "PDFBrick", "accent": "#1F5FD6",
   "icon": "icons/app.ico", "theme": "auto" }` (each part optional: name defaults to the app_id, accent to AppDoor's blue, icon to "exe", the program's
   own icon; an icon file must be a .ico under the program's folder; theme is auto, light or dark). Anything else in `brand` is refused.
2. When your program starts with `--mcp`, return `Door.Helper("yourapp", "Your App")`.
3. In the running app, `Door.Open(abilities, settingsFile, DoIt, AskThePerson)`.
4. In your settings screen, show `door.Settings` and change it with `door.Set(...)`. Only your screen can; an agent never can.

Settings to change, any of them alone: `on`, `max_level` ("P0" to "P3"), `personal`, `sensitive`, `groups` ({ name: true }), `tools` ({ id: "featured" | "searchable" |
"off" }), `destinations` ([ host ]). `"*"` means every group or tool of this version; what a later version brings still starts off.

## What it does for you

- Off until the user turns it on. A tool that is off and one that does not exist get the same answer.
- Inputs are checked against your schema, and hosts against the allowed ones, before your code sees them.
- P2 asks for a yes. P3 and sensitive data need a yes confirmed with Windows Hello; a plain yes is refused, never taken instead.
- On Windows the yes card is the core's own window (`src/consent.rs`), in the app's brand: what will happen first, then the files it touches, where the
  result goes, new or changed, undo and time, then who asks (an agent's name is marked as not verified; a remote controller gets a "From another device"
  band), the exact inputs behind "Show exact details" (passwords as dots). Don't allow is the default; Esc, closing it or its 1:00 running out is a no;
  only a press of Allow by hand counts. Screen readers read the whole card; their own press works on Don't allow and the details, not on Allow (Tab and Enter do). In your tests, call `appdoor::consent::without_hello()` so Windows Hello is a no on any PC. `cargo run --example card -- merge light` shows it with a made-up request.
- Turned off while a call runs: your code is told to stop, and its answer is withheld.
- One limit for all agents together: 30 calls a minute, 3 heavy ones in ten minutes.
- `door.History`: who asked what, with secrets, paths and long texts left out. Kept in memory, the newest 2,000.

## Not here yet

The crash journal, approvals for a batch, and discovery files are only in the JavaScript core. On Windows the yes card and Windows Hello are the core's own; your ask callback is asked only away from Windows.

## Test

`cargo test` runs nine tests with real helper programs. `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUNNER=<wine> cargo test --target x86_64-pc-windows-gnu` runs the
same over real named pipes. `csharp/Demo.cs` is the smallest C# app. Last run 19 December 2026: 9 of 9 on Linux, 9 of 9 as a Windows program under Wine, and
MindBot read two tools of the C# demo through it. Not yet run on a real Windows PC.
