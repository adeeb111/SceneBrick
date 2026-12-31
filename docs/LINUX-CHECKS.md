# Linux: how it works there, and checks

Packages: `npx tauri build` makes a `.deb` and an `.rpm` (`src-tauri/tauri.linux.conf.json`, `packaging/linux`).

| | On Xorg | On Wayland |
| --- | --- | --- |
| The key | SceneBrick's own, once the desktop let go of Print Screen (Settings does that on GNOME, Cinnamon, MATE, Xfce) | the desktop runs `scenebrick --capture` (set up from Settings on GNOME and Cinnamon; elsewhere the person adds it) |
| Windows | normal | through XWayland |
| Screen video | ffmpeg takes the screen | the desktop's stream, or one picture after another, into ffmpeg |
| Live pins | yes | no: no program sees another one's window |

Different from Windows on purpose: one tray icon with a menu (a click tells nobody here); no freeze screen (the capture screen itself comes up at once);
Send to phone opens the folder; the yes card for AI apps is a window of the desktop's kind.

## Try it without a Linux PC

```
Xvfb :7 -screen 0 1440x900x24 &  DISPLAY=:7 dbus-run-session sh -c 'openbox & picom & scenebrick'
WLR_BACKENDS=headless WLR_RENDERER=pixman dbus-run-session sway -c sway.cfg
```

`xdotool` presses keys and clicks, `import -window root a.png` or `grim a.png` shows the screen.
