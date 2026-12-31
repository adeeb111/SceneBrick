# SceneBrick engine

Makes short films with sound, joins them into a story, draws diagrams and finds text in pictures. It has no window. A
program calls it, gives one command as JSON and gets JSON back. Then it ends. It never goes online.

For Debian 13 (and Raspberry Pi OS from it) on a Raspberry Pi 5. It needs two things from Debian: Node 20.15 or newer and ffmpeg.

```
sudo apt install --no-install-recommends nodejs ffmpeg fonts-inter fonts-lohit-beng-bengali fontconfig
./scenebrick self-test
```

## How to call it

```
echo '{"do":"clip","pictures":"/tmp/frames","fps":30,"sound":"/tmp/voice.wav","out":"/tmp/clip.mp4"}' | ./scenebrick run
```

It answers with one JSON object a line. The last one has `ok`:

```
{"progress":0.41,"step":"video"}
{"ok":true,"out":"/tmp/clip.mp4","seconds":8,"width":720,"height":1280,"video":"h264","audio":"aac","bytes":1204331}
```

If it fails, `ok` is false: `{"ok":false,"error":{"code":"too-long","message":"…"}}`. The message is a sentence a person can read.

| Code | Means |
| --- | --- |
| `bad-input` | the command is wrong; the message says what to write |
| `not-found`, `unsupported`, `too-large`, `too-long` | a file, or how long it all lasts |
| `disk-full`, `missing-part` | the system: no room, or something is not installed |
| `timeout`, `cancelled`, `failed` | it was stopped, or it did not work |

`notes` in an answer say what is different from what was asked, like a sound that was shorter than the pictures.

The whole command has to come at once: until its last `}` is there, the engine waits.

**To cancel:** write the line `{"cancel":true}` to its input, or send it SIGTERM. It stops, takes away what it had begun and
leaves the old file, if there was one, as it was. It ends with 0 (done), 1 (failed) or 130 (cancelled). In its first moment SIGTERM ends it without an answer: take that as cancelled.

**Low priority:** it runs at the lowest priority and with two threads, so that alarms and the screen go first.
That only counts inside one service: a program that runs as a service should start it in a service of its own (below).
`--normal` leaves the priority as it is, `SCENEBRICK_THREADS` sets the threads (1 to 4). `--timeout 120` ends it after 120
seconds; without it, after 600.

**Memory:** about 230 MB for a film and up to 400 MB for text in large pictures. A service of its own, with
`MemoryMax=500M`, `CPUWeight=20`, `Nice=19` and `OOMScoreAdjust=800`, keeps that away from everything else. Pictures and films belong in a
folder on the disk: `/tmp` is memory on Debian 13. Stop it with SIGTERM, not with SIGKILL, which leaves its work folder
until the next run.

## The commands

`./scenebrick tools` gives them with every setting, as JSON schemas for a brain that uses tools.

| `do` | Makes |
| --- | --- |
| `clip` | one MP4 of 5 to 10 seconds from pictures and a WAV file |
| `story` | one film, 90 seconds at most, from clips and pictures, with music or a voice under it |
| `draw` | a diagram as PNG or SVG, from boxes and links or a Mermaid flowchart |
| `read_text` | the text in pictures, line by line, with its places |
| `find_text` | where some words stand in pictures |

**Clip.** `pictures` is a folder, a list of paths, or a list of `{ "file", "ms" }` when they did not come evenly. They are all PNG, all
JPEG or all WebP; JPEG is the lightest. `fps` is 1 to 30.

**Story.**

```json
{ "do": "story", "out": "/tmp/day.mp4", "sound": { "file": "/tmp/music.wav", "volume": 0.4, "loop": true },
  "items": [ "/tmp/clip.mp4",
             { "file": "/tmp/shot.png", "seconds": 4, "at": [120, 300, 400, 160] },
             { "file": "/tmp/clip2.mp4", "from": 2, "seconds": 3, "volume": 0.5 } ] }
```

`at` is the part of a picture to move in on. `find_text` gives such places.

**Draw.**

```json
{ "do": "draw", "theme": "dark", "direction": "TD", "out": "/tmp/net.png",
  "boxes": [ { "text": "Buddy", "icon": "iot" }, { "text": "Router", "icon": "wifi" }, "Website" ],
  "links": [ { "from": "Buddy", "to": "Router", "text": "3 ms" }, { "from": "Router", "to": "Website" } ] }
```

**Text.** English (`eng`) and Bengali (`ben`) are here. Another language is one more file in `lang/`. Handwriting is not read.

## In this folder

`scenebrick` starts it, `engine.mjs`, `reader.mjs` and `part-*.mjs` are the program, `tesseract/` and `lang/` read text, `VERSION` is its version, `LICENSE`
(Apache-2.0) and `THIRD-PARTY-LICENSES.txt` are the licences. ffmpeg is not in here: it is Debian's, under its own licence.

## Building it

In SceneBrick's own folder, on any computer: `npm ci --ignore-scripts && npm run pi`. The folder is `pi/dist`.
