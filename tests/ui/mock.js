// A stand-in for SceneBrick's Rust side, so the real pages run in Chromium. In memory; every call is logged.
(() => {
  const log = (window.__calls = []);
  const saved = (window.__saved = []);
  let settings = { root: '/home/test/Pictures/SceneBrick', active: 'Case 1', steps: false, autoclean_days: 0, hotkey: 'PrintScreen', job: 'network', default_mode: 'creative', scatter: false, cloud_ok: false, theme: 'light', accent: 'teal', ocr_lang: 'eng', recipes: null, keep_warm: false, autostart: false, replace_ok: true };
  /* a test can start with its own settings */
  window.__setSettings = p => { settings = { ...settings, ...p }; };
  const lib = (window.__lib = { 'Case 1': { next: 1, evidence: false, created: Date.now(), items: [], files: {}, scenes: {} } });
  const recovery = (window.__recovery = {});
  let cbId = 1;
  const callbacks = (window.__cb = {});
  const pngOf = async (w, h, hue, text) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    g.fillStyle = `hsl(${hue},40%,92%)`; g.fillRect(0, 0, w, h);
    g.fillStyle = '#16181d'; g.font = '28px Arial';
    (text || '').split('\n').forEach((l, i) => g.fillText(l, 40, 60 + i * 40));
    g.fillStyle = `hsl(${hue},60%,50%)`; g.fillRect(w - 260, h - 200, 200, 140);
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  };
  const sha = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
  const add = async (coll, png, label) => {
    const c = lib[coll] ??= { next: 1, evidence: false, created: Date.now(), items: [], files: {}, scenes: {} };
    const num = c.next++;
    const file = label ? `${label}.png` : `ss${num}.png`;
    const bmp = await createImageBitmap(new Blob([png]));
    const old = c.items.find(i => i.file === file);
    const it = { file, label: label || `ss${num}`, num, renamed: !!label, created: Date.now(), sha256: await sha(png), w: bmp.width, h: bmp.height, caption: '', cursor: num === 1 ? [200, 150] : null, text: null, ...(c.evidence ? { protected: true } : {}) };
    if (old) Object.assign(old, it); else c.items.push(it);
    c.files[file] = png;
    return it;
  };
  window.__add = add;
  window.__seed = async () => {
    await add('Case 1', await pngOf(1280, 800, 220, 'Router config\ninterface 192.168.10.1/24\npassword: hunter22\nadmin@example.com'), '');
    await add('Case 1', await pngOf(1280, 800, 140, 'Port  Admin  Oper\n1/1/1  Up  Up\n1/1/2  Up  Down'), '');
    await add('Case 1', await pngOf(1280, 800, 20, 'Step three'), '');
  };
  /* a folder on the PC, for opening pictures from Windows (the default viewer) */
  const folder = (window.__folder = {});
  window.__seedFolder = async () => {
    for (const [n, hue] of [['shot 10.png', 30], ['shot 2.png', 200], ['notes.txt', 0], ['shot 1.png', 120]]) if (!n.endsWith('.txt')) folder[`/pics/${n}`] = await pngOf(800, 500, hue, n);
  };
  const frame = { w: 1600, h: 900 };
  const screen = async back => {
    const c = new OffscreenCanvas(frame.w, frame.h), g = c.getContext('2d');
    g.fillStyle = back; g.fillRect(0, 0, frame.w, frame.h);
    g.fillStyle = '#fff'; g.fillRect(200, 150, 900, 500);
    g.fillStyle = '#111'; g.font = '30px Arial'; g.fillText('Server 10.20.30.40 token abcdEFGH1234ijklMNOP5678', 240, 260);
    if (window.__draw) window.__draw(g);
    const d = g.getImageData(0, 0, frame.w, frame.h).data;
    const out = new Uint8Array(8 + d.length);
    new DataView(out.buffer).setUint32(0, frame.w, true); new DataView(out.buffer).setUint32(4, frame.h, true);
    out.set(d, 8);
    return out.buffer;
  };
  /* The capture, as capture.rs runs it: a loaded overlay page is armed and waits, hidden. The key takes the picture and
     sends "capture-go" to a waiting page; a page that loads after the key is told to start when it arms. The page shows
     only at capture_ready, and the picture is gone once the capture ends. A test presses the key with __capture(). */
  const cap = (window.__cap = { gen: 0, waiting: false, shown: false, painted: false });
  let shot = null;
  window.__capture = (back = '#dfe6f5') => {
    if (shot) return;
    cap.gen++; shot = screen(back);
    if (cap.waiting) { cap.waiting = false; window.__emit('capture-go', 0); }
  };
  const live = (window.__live = { person: true, draw: true, tool: 'pen', color: '#e5484d', ink: 0, spot: false, board: false, width: 1, spot_r: 0.16, frozen: 0, lens: false, zoom: 2, num: 1, timer_end: 0, timer_on: 0, guides: [] });
  window.__liveSteps = 0;
  const liveTell = () => window.__emit('livedraw', { ...live });
  window.__guide = list => { live.guides = list.map((g, i) => ({ id: Date.now() + i, monitor: 0, w: 0, h: 0, text: '', n: 1, until: Date.now() + 15000, from: 'Helper', ...g })); liveTell(); };
  const capEnd = () => { shot = null; cap.shown = false; };
  const during = v => { if (!shot) throw 'This capture is over.'; return v; };
  const H = {
    get_settings: () => ({ ...settings, ...(window.__set ?? {}) }),
    set_settings: a => { settings = a.settings; window.__savedSettings = a.settings; },
    /* AI tools (MCP): one tool program with a picture maker and a diagram maker */
    mcp_command: () => '"C:\\SceneBrick\\scenebrick.exe" --mcp',
    mcp_set_servers: a => { settings.mcp_servers = a.servers; window.__mcpServers = a.servers; },
    mcp_tools: () => ({ tools: [
      { server: 'Pics', name: 'make_picture', title: 'Make a picture', description: 'Draws a picture', inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, size: { type: 'integer' }, style: { enum: ['flat', 'sketch'] } }, required: ['prompt'] } },
      { server: 'Pics', name: 'diagram', inputSchema: { type: 'object', properties: { about: { type: 'string' } } } },
    ], errors: [] }),
    mcp_call: a => { window.__mcpCall = a; return a.tool === 'diagram' ? [{ type: 'text', text: 'graph LR\nA-->B\nB-->C' }] : [{ type: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', mimeType: 'image/png' }, { type: 'text', text: 'made it' }]; },
    diagram_take: () => { const d = window.__diagram ?? ''; window.__diagram = ''; return d; },
    lib_info: () => ({ root: settings.root, cloud: false, cloud_ok: false, active: settings.active, recycled: 0, bytes: 12345678,
      collections: Object.entries(lib).map(([name, c]) => ({ name, count: c.items.length, bytes: 4000000, evidence: c.evidence, ai: c.ai, created: c.created })) }),
    lib_items: a => { const c = lib[a.collection] ??= { next: 1, evidence: false, created: Date.now(), items: [], files: {}, scenes: {} }; return { next: c.next, evidence: c.evidence, ai: c.ai, created: c.created, items: c.items }; },
    lib_read: a => { const b = lib[a.collection]?.files[a.file]; if (!b) throw 'That picture is gone.'; return b.buffer.slice(0); },
    lib_new_collection: a => { let n = a.name, k = 1; while (lib[n]) n = `${a.name} (${++k})`; lib[n] = { next: 1, evidence: a.evidence, created: Date.now(), items: [], files: {}, scenes: {} }; return n; },
    lib_set_active: a => { settings.active = a.name; },
    lib_set_ai: a => { lib[a.collection].ai = a.on; },
    lib_drafts: a => Object.entries(window.__drafts?.[a.collection] ?? {}), lib_draft_done: a => { delete window.__drafts[a.collection][a.id]; },
    ai_log: () => window.__aiLog ?? [],
    ai_mode: () => window.__aiMode ?? 'off',
    ai_set_mode: a => (window.__aiMode = a.mode),
    /* the page behind an AI app's questions: one from __ask at a time, the answer in __answers */
    agent_next: async () => { for (let i = 0; i < 100; i++) { const j = (window.__ask ?? []).shift(); if (j) { window.__job = j; return { id: j.id, kind: j.kind, ask: j.ask }; } await new Promise(r => setTimeout(r, 50)); } return null; },
    agent_picture: a => { const p = window.__job.pics[a.n]; if (a.id !== window.__job.id || !p) throw 'That picture is not part of the question.'; return lib[p[0]].files[p[1]].buffer.slice(0); },
    agent_done: a => { (window.__answers ??= {})[a.id] = a; },
    lib_set_evidence: a => { const c = lib[a.collection]; c.evidence = a.evidence; if (a.evidence) c.items.forEach(i => { if (!i.edited) i.protected = true; }); },
    lib_rename: a => { const it = lib[a.collection].items.find(i => i.file === a.file); it.label = a.label; return it; },
    lib_move: a => { const from = lib[a.collection], to = lib[a.to]; let n = 0; for (const f of a.files) { const i = from.items.findIndex(x => x.file === f); if (i < 0 || from.items[i].protected) continue; const [it] = from.items.splice(i, 1); const own = !/^ss\d+$/.test(it.label), num = to.next++, file = own ? f : `ss${num}.png`; to.items.push({ ...it, file, label: own ? it.label : `ss${num}`, num }); to.files[file] = from.files[f]; delete from.files[f]; n++; } return n; },
    lib_rename_collection: a => { if (lib[a.to]) throw `There is a collection called ${a.to} already.`; lib[a.to] = lib[a.name]; delete lib[a.name]; if (settings.active === a.name) settings.active = a.to; return a.to; },
    lib_delete_collection: a => { if (lib[a.name].items.length) throw 'Only an empty collection can be deleted. Move or delete what is in it first.'; delete lib[a.name]; if (settings.active === a.name) settings.active = Object.keys(lib)[0] ?? ''; },
    capture_keys: () => window.__keys ?? [settings.hotkey],
    lib_caption: a => { lib[a.collection].items.find(i => i.file === a.file).caption = a.caption; },
    lib_set_texts: a => a.texts.filter(t => { const it = lib[a.collection].items.find(i => i.file === t.file); if (!it || it.sha256 !== t.sha) return false; it.text = t.text; return true; }).map(t => t.file),
    lib_reorder: a => { const it = lib[a.collection].items, at = it.map((x, i) => (a.files.includes(x.file) ? i : -1)).filter(i => i >= 0), by = a.files.map(f => it.find(x => x.file === f)).filter(Boolean); at.forEach((i, k) => { it[i] = by[k]; }); if (a.newest != null) lib[a.collection].newest = a.newest; },
    lib_history: a => window.__hist?.[a.collection] ?? [],
    lib_verify: a => ({ checked: lib[a.collection].items.length, changed: [], missing: [], unrecorded: [], broken_at: 0, unreadable: 0, lines: 3, fingerprint: 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12' }),
    system_font: () => { throw 'not on this PC'; },
    lib_edits_base: (body, h) => { (window.__edits ??= {})[h['x-sha'] + '.png'] = new Uint8Array(body); },
    lib_edits_write: a => { (window.__edits ??= {})[a.sha + '.json'] = a.json; },
    lib_edits_read: a => (window.__edits?.[a.sha + '.json'] && window.__edits?.[a.sha + '.png'] ? window.__edits[a.sha + '.json'] : null),
    lib_edits_png: a => window.__edits[a.sha + '.png'].buffer.slice(0),
    /* as the app does it: over a PNG that may be edited, else a new picture beside it */
    lib_replace: async (body, h) => {
      const coll = decodeURIComponent(h['x-collection']), file = decodeURIComponent(h['x-file']), c = lib[coll], png = new Uint8Array(body);
      const it = c?.items.find(i => i.file === file);
      if (h['x-was'] && window.__outside) throw 'changed outside';
      if (!it || !/\.png$/i.test(file) || it.protected || (c.evidence && !it.edited)) { const n = await add(coll, png, ''); n.edited = true; delete n.protected; return n; }
      if (h['x-keep'] === '1') (window.__kept ??= []).push(file);
      const bmp = await createImageBitmap(new Blob([png]));
      if (it.w !== bmp.width || it.h !== bmp.height) it.cursor = null;
      Object.assign(it, { sha256: await sha(png), w: bmp.width, h: bmp.height, text: null });
      c.files[file] = png;
      return it;
    },
    lib_save_named: async (body, h) => { const c = lib[decodeURIComponent(h['x-collection'])]; const l = decodeURIComponent(h['x-label']); if (/^ss\d+$/i.test(l) && !(Number(h['x-created']) > 0)) throw `${l} is a capture number. Pick another name.`; if (c?.items.some(i => i.label.toLowerCase() === l.toLowerCase()) && !c.scenes[l]) throw `${l} is already in this collection.`; const it = await add(decodeURIComponent(h['x-collection']), new Uint8Array(body), l); if (Number(h['x-created']) > 0) it.cursor = h['x-cursor'] ? h['x-cursor'].split(',').map(Number) : null; return it; },
    lib_scene_write: a => {
      const c = lib[a.collection], clean = s => s.replace(/[<>:"/\\|?*]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
      const has = l => c.items.some(i => i.label.toLowerCase() === l.toLowerCase()) || l in c.scenes;
      let l = clean(a.label);
      if (a.new && /^(ss\d+|incidents|tutorial)$/i.test(l)) throw `SceneBrick uses the name ${l} itself. Pick another name.`;
      if (a.new === 'ask' && has(l)) throw `${l} is already here. Pick another name.`;
      if (a.new === 'next') for (let k = 2, b = l; has(l); k++) l = `${b} ${k}`;
      c.scenes[l] = a.json;
      return l;
    },
    lib_scene_read: a => lib[a.collection]?.scenes[a.label] ?? null,
    lib_delete: a => { const c = lib[a.collection]; c.items.filter(i => a.files.includes(i.file)).forEach(item => (window.__bin ??= []).push({ id: `bin${Math.random()}`, collection: a.collection, item, deleted: Date.now(), evidence: !!item.protected })); c.items = c.items.filter(i => !a.files.includes(i.file)); },
    lib_recycle: () => (window.__bin ??= [{ id: 'r1', collection: 'Case 1', item: { file: 'ss9.png', label: 'ss9', num: 9, renamed: false, created: Date.now() - 86400000, sha256: '', w: 10, h: 10, caption: '', cursor: null }, deleted: Date.now() - 3600000, evidence: false }]),
    lib_recycle_read: () => lib['Case 1'].files['ss1.png'].buffer.slice(0),
    lib_restore: a => { const r = window.__bin.find(r => r.id === a.id); if (r?.item && lib[r.collection] && !lib[r.collection].items.some(i => i.file === r.item.file)) lib[r.collection].items.push(r.item); window.__bin = window.__bin.filter(r => r.id !== a.id); },
    lib_purge: a => { window.__bin = a.all ? [] : window.__bin.filter(r => !a.ids.includes(r.id)); },
    share_items: a => { window.__shared = a; },
    /* Linux' recorder (platform/lin/record.rs) */
    rec_screens: () => [{ m: 0, name: 'One', w: 1280, h: 640, primary: true }],
    rec_windows: () => [[200, 100, 400, 300]],
    rec_still: async () => { const c = new OffscreenCanvas(1280, 640), g = c.getContext('2d'); g.fillStyle = '#357'; g.fillRect(0, 0, 1280, 640); return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer()); },
    rec_start: a => { window.__rec = { start: a, calls: ['start'] }; },
    rec_pause: () => { window.__rec.calls.push('pause'); },
    rec_resume: () => { window.__rec.calls.push('resume'); },
    rec_look: () => { window.__rec.calls.push('look'); return 1; },
    rec_stop: () => { window.__rec.calls.push('stop'); },
    clip_begin: a => { window.__clip = { ext: a.ext, parts: [], done: false }; },
    clip_append: body => { window.__clip.parts.push(new Uint8Array(body)); },
    clip_finish: a => { if (window.__rec && !window.__clip) { window.__rec.calls.push('finish'); return { path: `/tmp/${a.name}.mp4`, kept: false }; } window.__clip.done = true; window.__clip.name = a.name; return { path: `/tmp/${a.name}.${window.__clip.ext}`, kept: !!a.cancel }; },
    clip_abort: () => { window.__clip = null; },
    lib_import_bytes: async (body, h) => { const it = await add(decodeURIComponent(h['x-collection']), new Uint8Array(body), ''); it.caption = `From ${decodeURIComponent(h['x-name'])}`; return it; },
    lib_import: async a => { const out = []; for (const p of a.paths) { const it = await add(a.collection, lib['Case 1'].files['ss1.png'], ''); it.caption = `From ${p.split('/').pop()}`; out.push(it); } return out; },
    pin_info: a => ({ ...((window.__pins ?? []).find(p => p.id === a.id) ?? { id: a.id, kind: 'picture', text: '', through: false, group: false }) }), pins_list: () => window.__pins ?? [],
    pin_set: a => { const p = (window.__pins ??= [{ id: a.id, kind: 'picture', text: '', through: false, group: false }]).find(x => x.id === a.id); if (a.through !== null) p.through = a.through; if (a.group !== null) p.group = a.group; window.__emit('pins-changed'); },
    copy_text: a => (a.html ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([a.text], { type: 'text/plain' }), 'text/html': new Blob([a.html], { type: 'text/html' }) })]) : navigator.clipboard.writeText(a.text)), paste_picture: () => new Uint8Array(0),
    pin_text: a => { window.__pinText = a.text; }, pin_clipboard: () => { (window.__pins ??= []).push({ id: 9, kind: 'text', text: 'copied line', through: false, group: false }); window.__emit('pins-changed'); },
    desk_open: () => {}, desk_close: () => { window.__deskClosed = true; }, open_link: a => { window.__link = a.url; },
    pin_image: () => lib['Case 1'].files['ss1.png'].buffer.slice(0), pin_close: () => {},
    lib_set_root: a => { settings.root = a.path; }, set_autostart: () => {}, open_default_apps: () => {}, quit_app: () => {}, studio_close: a => { (window.__closing ??= []).push(a.now); }, open_studio: () => {},
    lib_open_folder: () => {}, lib_stitch: async a => {
      const bs = await Promise.all(a.files.map(f => createImageBitmap(new Blob([lib[a.collection].files[f]]))));
      const c = new OffscreenCanvas(Math.max(...bs.map(b => b.width)), bs.reduce((t, b) => t + b.height, 0)), g = c.getContext('2d');
      let y = 0; for (const b of bs) { g.drawImage(b, 0, y); y += b.height; }
      return add(a.collection, new Uint8Array(await (await c.convertToBlob()).arrayBuffer()), '');
    },
    show_saved: () => { window.__shown = (window.__shown ?? 0) + 1; },
    save_file: (body, h) => { saved.push({ name: decodeURIComponent(h['x-name']), bytes: new Uint8Array(body) }); return `/tmp/${decodeURIComponent(h['x-name'])}`; },
    copy_bytes: () => {}, pin_bytes: () => {}, set_steps: () => {}, capture_start: () => {}, repeat_last: () => {},
    recovery_write: a => { recovery[a.key] = a.json; }, recovery_list: () => [], recovery_read: a => recovery[a.key], recovery_take: a => { const k = a.key.split('-old')[0]; recovery[k] = recovery[a.key]; delete recovery[a.key]; return k; }, recovery_clear: a => { delete recovery[a.key]; },
    start_files: async () => { if (window.__start) await window.__seedFolder(); return window.__start ?? []; },
    batch_write: (body, h) => { const dir = decodeURIComponent(h['x-dir']); if (!(window.__outDirs ?? []).includes(dir)) throw 'Pick the folder for the results again.'; const name = decodeURIComponent(h['x-name']); const list = (window.__batch ??= []); let n = name, k = 1; while (list.some(x => x.name === n)) n = name.replace(/(\.\w+)$/, ` (${++k})$1`); list.push({ name: n, bytes: new Uint8Array(body) }); return n; },
    start_siblings: a => { const dir = a.path.replace(/[^/]+$/, ''); return Object.keys(folder).filter(p => p.startsWith(dir)).sort((x, y) => x.localeCompare(y, undefined, { numeric: true })); },
    read_start_file: a => { const b = folder[a.path]; if (!b) throw 'Open that file with Windows first.'; return b.buffer.slice(0); }, take_notices: () => [], printscreen_state: () => ({ windows: !window.__psTaken, taken: !!window.__psTaken, waiting: !!window.__psTaken, by_hand: !!window.__psHand }), printscreen_take: () => { if (window.__psHand) return { windows: true, taken: false, waiting: false, by_hand: true }; window.__psTaken = true; return { windows: false, taken: true, waiting: true }; }, printscreen_give_back: () => { window.__psTaken = false; return { windows: true, taken: false, waiting: false }; }, pick: a => { if (a.kind === 'output') { const d = window.__pickDir ?? ''; if (d) (window.__outDirs ??= []).push(d); return d ? [d] : []; } if (a.kind === 'pictures-folder') return Object.keys(folder).sort((x, y) => x.localeCompare(y, undefined, { numeric: true })); return (window.__pick ?? []).slice(0, a.multiple ? 99 : 1); }, open_in_pdfbrick: () => { throw "PDFBrick isn't installed on this PC."; },
    capture_armed: () => { cap.waiting = !shot; return !!shot; },
    capture_info: () => during({ gen: cap.gen, index: 0, x: 0, y: 0, w: frame.w, h: frame.h, scale: 1, primary: true, windows: [{ x: 200, y: 150, w: 900, h: 500, title: 'Text editor', app: 'editor' }], cursor: [400, 300], mode: 'region', steps: true, ocr_lang: 'eng', last: null, pressed: Date.now() - 90 }),
    capture_frame: () => during(shot), capture_cancel: a => { if (a.gen == null || (shot && a.gen === cap.gen)) capEnd(); },
    capture_ready: a => { if (!shot || a.gen !== cap.gen) return null; cap.shown = true; const c = document.querySelector('.ov-canvas'); cap.painted = !!c && c.getContext('2d').getImageData(5, 5, 1, 1).data[3] === 255; },
    capture_marks: (body, h) => { if (!shot || Number(h['x-gen']) !== cap.gen) throw 'This capture is over.'; const u = body instanceof Uint8Array ? body : new Uint8Array(body), d = new DataView(u.buffer, u.byteOffset), n = d.getUint32(0, true); window.__beside = { json: JSON.parse(new TextDecoder().decode(u.slice(12, 12 + n))), w: d.getUint32(4, true), h: d.getUint32(8, true), px: u.slice(12 + n) }; },
    capture_finish: (body, h) => { if (!shot || Number(h['x-gen']) !== cap.gen) throw 'This capture is over.'; capEnd(); saved.push({ name: `capture-${h['x-action']}`, bytes: new Uint8Array(body), headers: h }); return 'ok'; },
    'plugin:event|listen': a => { (window.__targets ??= {})[a.event] = a.target?.label ?? ''; ((window.__listeners ??= {})[a.event] ??= []).push(a.handler); const id = cbId++; (window.__heard ??= {})[id] = a.handler; return id; }, 'plugin:event|unlisten': () => {},
    'plugin:dialog|open': () => window.__open ?? null,
    'plugin:window|set_title': a => { window.__title = a.value ?? a.title; }, 'plugin:window|is_fullscreen': () => !!window.__full, 'plugin:window|set_fullscreen': a => { window.__full = a.value; },
    /* Live Draw: the state as livedraw.rs keeps it, sent back after each change; a test adds guides with __guide() */
    livedraw_open: () => { window.__liveOpened = true; },
    livedraw_ready: a => ({ screen: { m: a.m, w: innerWidth, h: innerHeight }, view: { ...live } }), livebar_ready: () => ({ screen: null, view: { ...live } }),
    livedraw_still: () => screen('#ffe9c7'),
    livedraw_set: a => {
      const c = { ...a.change };
      if (c.tool) live.draw = true;
      if ('timer' in c) live.timer_end = c.timer ? Date.now() + c.timer * 60000 : 0;
      if (c.freeze) { live.frozen = 1; live.draw = true; }
      if (c.board) { live.draw = true; live.frozen = 0; } if (c.freeze || c.draw === false) c.board = false;
      if (c.freeze === false || c.draw === false) { live.frozen = 0; live.lens = false; }
      if (c.spot) live.lens = false; if (c.lens) live.spot = false;
      delete c.timer; delete c.freeze; Object.assign(live, c); liveTell();
    },
    livedraw_did: () => { window.__liveSteps++; },
    livedraw_act: a => { (window.__liveActs ??= []).push(a.what); if (a.what === 'undo' && window.__liveSteps-- > 0) window.__emit('livedraw-do', 'undo'); if (a.what === 'clear') window.__emit('livedraw-do', 'clear'); if (a.what === 'capture') window.__emit('livedraw-said', 'ss4 saved in Case 1 and copied'); },
    livebar_fit: a => { window.__barFit = [a.w, a.h]; }, livebar_drag: a => { (window.__barDrag ??= []).push(a.step); }, livefrom_close: () => { window.__guide([]); },
    batch_take: async () => { const b = window.__batchFiles ?? []; window.__batchFiles = []; if (b.length) await window.__seedFolder(); return b; },
    note_take: () => { const n = window.__note ?? null; window.__note = null; return n; },
    note_act: a => { window.__noteAct = a; },
    drag_items: a => { window.__dragged = a.files; },
    drag_file: a => { window.__dragged = [a.path]; },
    view_take: async () => { if (!window.__view) return null; await window.__seedFolder(); const v = window.__view; window.__view = null; return v; },
    view_read: a => { const b = folder[a.path]; if (!b) throw 'That picture is gone.'; return b.buffer.slice(0); },
    view_edit: a => { window.__edited = a.path; },
    view_trash: a => { if (!folder[a.path]) throw 'Only a picture shown here can be deleted.'; delete folder[a.path]; (window.__trashed ??= []).push(a.path); },
    'plugin:window|hide': () => {}, 'plugin:window|close': () => { window.__closed = true; }, 'plugin:window|show': () => {}, 'plugin:window|set_focus': () => {}, 'plugin:window|start_dragging': () => {}, 'plugin:window|set_size': () => {},
  };
  /* an event from the app side, to every page listener for it */
  window.__emit = (event, payload) => { for (const h of window.__listeners?.[event] ?? []) callbacks[h]?.({ event, id: 0, payload }); };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'studio' }, currentWebview: { windowLabel: 'studio', label: 'studio' } },
    transformCallback: (cb, once) => { const id = cbId++; callbacks[id] = cb; return id; },
    unregisterCallback: id => { delete callbacks[id]; },
    convertFileSrc: p => p,
    invoke: async (cmd, args, opts) => {
      await window.__ready;
      log.push(cmd);
      /* a check can make a command slow: window.__delay = { lib_replace: 600 } */
      const d = (window.__delay || {})[cmd]; if (d) await new Promise(r => setTimeout(r, d));
      const f = H[cmd];
      if (!f) throw `mock: no command ${cmd}`;
      const isRaw = args instanceof Uint8Array || args instanceof ArrayBuffer;
      return isRaw ? f(args, opts?.headers ?? {}) : f(args ?? {}, opts?.headers ?? {});
    },
  };
  window.__ready = window.__seed();
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (event, id) => { const h = window.__heard?.[id]; delete callbacks[h]; delete window.__heard?.[id]; window.__listeners[event] = (window.__listeners[event] ?? []).filter(x => x !== h); } };
})();
