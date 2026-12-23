# Microsoft Store: what goes where

For Partner Center, in its order. Checked against Microsoft Store Policies 7.19; the numbers in brackets are its rules.

## Before the first upload
1. Reserve the name **SceneBrick**, nothing added to it (10.1.1).
2. Product management > Product identity: Name, Publisher and PublisherDisplayName have to be the ones in `store/Package.appxmanifest`.
3. `https://scenebrick.com/privacy.html` has to open. A desktop program always needs a privacy policy (10.5.1).
4. On a PC: `store\try.ps1`, the Store part of `docs/WINDOWS-CHECKS.md`, and the Windows App Certification Kit (in the Windows SDK).

## Pricing and properties
- Price: free. Markets: all.
- Category: Productivity.
- Does it access, collect or transmit personal information: **Yes** (pictures of the screen). Privacy policy: `https://scenebrick.com/privacy.html`
- Website: `https://scenebrick.com`. Support: `https://github.com/adeeb111/SceneBrick/issues`
- System requirements: keyboard and mouse. Product declarations: leave "depends on non-Microsoft drivers or NT services" off.
- Phone number and address: only Adeeb fills these in.

## Age rating (11.11)
Answer for the program itself: a utility; no violence, no sexual content, no gambling, no purchases; people can't talk to each other or share content inside it; it doesn't share location.

## Package
`SceneBrick-1.1.0-x64.msix` from the CI run's Artifacts (`SceneBrick-store`). Don't sign it, Microsoft does.

## Store listing, English
**Product name:** SceneBrick

**Short description:**
Take any part of your screen, mark it, hide what is private, and turn it into a guide, a diagram or a short video. Works offline, no account.

**Description:**
SceneBrick uses Microsoft Edge WebView2 Runtime, which is part of Windows 11 and on most Windows 10 PCs.

Take a screenshot, then do something with it.

Press one key, drag over what you want, and copy, save or pin it. Open Studio when you need more: edit the picture, draw a diagram, write a step-by-step guide or make a short film from your screenshots.

Capture
Take a region, a window, a whole screen or a long page that scrolls. Add arrows, boxes, numbers and text. Black out what is private; it is burned into the picture before it is saved. Record the screen as a video, without sound. Draw over your programs live while you explain something.

Create
Edit with layers and masks, or cut something out of its background. Draw diagrams with ready shapes. Collect your captures, search them by the text in them, and compare two to see what changed.

Animate
Turn screenshots into a guide with numbered steps, or into a film with camera moves. Save as PDF, document, slides, web page, MP4 or GIF.

Keep evidence
In an Evidence collection the original never changes, and each picture has a SHA-256 fingerprint.

For AI apps, if you want
Off until you turn it on. An AI app on your PC that supports MCP can then look at the collections you tick. It has to ask you each time before it takes a picture of your screen, draws on it or adds something. SceneBrick has no generative AI of its own.

Private
SceneBrick has no network code. There is no account, no ads and no statistics, and nothing you capture leaves your PC unless you send it.

Good to know
SceneBrick is in English. It reads text in pictures in more than 20 languages. Finding private details by itself can miss one, so look before you share. It is open source under the Apache License 2.0.

**What's new:** leave empty for the first submission.

**Features, one per line:**
Region, window, full screen and scrolling captures
Arrows, boxes, numbers, text and black-outs
Text recognition on your PC
Search your captures by the text in them
Compare two pictures and see what changed
Step-by-step guides as PDF, document, slides or web page
Diagrams with ready shapes
Screen video and short films from screenshots, without sound
Draw over your programs while you explain
Pin a picture on top while you work
Evidence collections with SHA-256 fingerprints
Works offline, without an account

**Search terms** (seven at most, no price words, no other product's name, 10.1.3):
screenshot, screen capture, scrolling screenshot, annotate, screen recorder, step by step guide, diagram

**Screenshots:** `store/listing/shots`, PNG, 1920 x 1080, in the order of their names. No added logos or slogans.
Their captions:
1. Everything starts here: capture, edit, draw or make a guide
2. Drag over what you want, mark it, done
3. Every capture in one place, searchable by its text
4. Edit a picture: marks, layers, looks and cut-outs
5. Draw a diagram with ready shapes

**Store logo, 1:1:** `store/listing/logo-300.png`

**Copyright:** © 2026 Adeeb Khan
**Additional license terms:** https://github.com/adeeb111/SceneBrick/blob/main/LICENSE

## Why it needs runFullTrust (asked at submission)
SceneBrick is a classic desktop program (Rust, Win32 and WebView2). It needs full trust to capture regions, windows and screens, to show its capture overlay over other programs, to register its capture key with RegisterHotKey, to live in the notification area, and to save pictures in the folder the person chooses. It uses no driver, no service and no keyboard hook, never asks for administrator rights and has no network code. No other capability is declared.

## Notes for certification
SceneBrick needs no account and no internet. It starts in the notification area and opens Studio when started from the Start menu.
To test: press Ctrl+Shift+X or click the bird in the notification area, drag over part of the screen, press Enter. The picture appears in Studio > Collect. If Windows' own capture tool has Print Screen, SceneBrick says so and opens Windows' settings page; it does not change the setting itself.
Start with Windows is off until the person turns it on in SceneBrick's Settings (a startup task).
AI: the program contains no generative AI model and sends nothing to one. Two small models run on the PC: text recognition, and separating a subject from its background. An optional setting, off by default, lets other programs on the PC that support MCP (over standard input and output) see collections the person ticks. The person can also add tool programs of their own to Draw.
Uninstalling removes the program. The person's pictures stay in the folder they chose.
