import asyncio, sys, json, zipfile, io, base64, os, socket, subprocess, tempfile, time
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
# Runs on Linux and Windows: builds nothing itself, but starts `vite preview` on port 4173 if it is not already up.
# Browser: $CHROME, else the system Chrome, else Playwright's own Chromium (`python -m playwright install chromium`).
TMP = os.path.join(tempfile.gettempdir(), '')
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from playwright.async_api import async_playwright
URL = os.environ.get('SB_URL', 'http://127.0.0.1:4173/index.html')
MOCK = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'mock.js'), encoding='utf-8').read()
results = []
COVER = bool(__import__('os').environ.get('COVERAGE'))
sessions = []

async def take_coverage():
    out = []
    for c in sessions:
        try: out += (await c.send('Profiler.takePreciseCoverage'))['result']
        except Exception: pass
    json.dump([r for r in out if '/assets/' in r['url']], open(TMP + 'scenebrick-cov.json', 'w'))
# drops files from "Explorer" on an element: PNGs made on the spot, anything else as plain text
DROP = """async ([sel, names]) => {
  const dt = new DataTransfer();
  for (const n of names) {
    let blob;
    if (/\\.png$/.test(n)) { const c = new OffscreenCanvas(40, 30); c.getContext('2d').fillRect(0, 0, 40, 30); blob = await c.convertToBlob(); }
    else blob = new Blob(['hello']);
    dt.items.add(new File([blob], n));
  }
  const el = document.querySelector(sel);
  el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  /* as in a real drop, the files can only be read while the drop is being handled, not after an await */
  let live = true;
  const ev = new DragEvent('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'dataTransfer', { get: () => live ? dt : new DataTransfer() });
  el.dispatchEvent(ev);
  live = false;
}"""
async def drop(p, sel, names):
    await p.evaluate(DROP, [sel, names]); await p.wait_for_timeout(900)

def ok(name, cond, info=''):
    results.append((name, bool(cond), info)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{info}]' if info else ''), flush=True)

def window_title_ok(t, want):
    return t == want

# The pages go by the browser's own name for the system (src/core/os.ts): here they are Windows' ones unless a test asks
# for Linux', so that both are tested wherever this runs.
WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'
LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'

async def page_for(b, view='studio', hash='', before='', key=True, agent=WINDOWS):
    ctx = await b.new_context(user_agent=agent, viewport={'width': 1400, 'height': 860}, permissions=['clipboard-read', 'clipboard-write'])
    p = await ctx.new_page()
    errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)
    await p.add_init_script(MOCK)
    # the look at the pictures before an export has its own checks; everywhere else an export goes straight on
    if 'export.look' not in before: await p.add_init_script("localStorage.setItem('export.look', '0')")
    if before: await p.add_init_script(before)
    if COVER:
        cdp = await ctx.new_cdp_session(p)
        await cdp.send('Profiler.enable'); await cdp.send('Profiler.startPreciseCoverage', {'callCount': True, 'detailed': True})
        sessions.append(cdp)
    await p.goto(f'{URL}?view={view}{hash}')
    await p.wait_for_timeout(900)
    # the capture page loads hidden and waits: Print Screen starts it (key=False: not yet)
    if view.startswith('overlay') and key: await press_key(p)
    return p, errs

async def press_key(p, back=None):
    await p.evaluate('b => window.__capture(b ?? undefined)', back)
    await p.wait_for_function('window.__cap.shown', timeout=5000)

async def saved(p):
    return await p.evaluate("window.__saved.map(s => ({name: s.name, n: s.bytes.length, head: Array.from(s.bytes.slice(0,4)), headers: s.headers || null}))")

async def wait_saved(p, n=1):
    # the first PNG encode can take over a second
    for _ in range(50):
        if await p.evaluate('window.__saved.length') >= n: break
        await p.wait_for_timeout(100)

async def card_menu(p, n, what):
    """Picks something from the n-th card's right-click menu."""
    await p.locator('.card').nth(n).click(button='right'); await p.locator(f'.menu [data-m="{what}"]').click()


async def saved_soon(p):
    # Export reads every picture (OCR) for the blackout first: slow in a headless browser, so wait for the file itself
    try: await p.wait_for_function('window.__saved?.length', timeout=60000)
    except Exception: pass
    await p.wait_for_timeout(300)

COPYHOOK = "() => { const inv = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (c, a, o) => { if (c === 'copy_bytes') window.__copied = new Uint8Array(a); return inv(c, a, o); }; }"
async def ed_map(p):
    bb = await p.locator('.ed-cv').bounding_box()
    t = (await p.locator('[data-v="info"]').text_content()).split('·')[0].replace('×', 'x').split('x')
    W, H = int(t[0]), int(t[1]); z = min(1, (bb['width'] - 40) / W, (bb['height'] - 40) / H)
    ox, oy = bb['x'] + (bb['width'] - W * z) / 2, bb['y'] + (bb['height'] - H * z) / 2
    return lambda x, y: (ox + x * z, oy + y * z)
async def ed_drag(p, a, b, steps=10):
    await p.mouse.move(*a); await p.mouse.down()
    for i in range(1, steps + 1): await p.mouse.move(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps)
    await p.mouse.up(); await p.wait_for_timeout(150)
LUM = """async ([expr, x, y, w, h]) => { const bytes = eval(expr); const bmp = await createImageBitmap(new Blob([bytes]));
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.drawImage(bmp, -x, -y); const d = g.getImageData(0, 0, w, h).data;
  let s = 0, dark = 0; for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; s += l; if (l < 80) dark++; }
  return [s / (w * h), dark]; }"""
async def lum(p, expr, x, y, w, h): return await p.evaluate(LUM, [expr, x, y, w, h])
async def toasts(p): return await p.evaluate("() => Array.from(document.querySelectorAll('.toast')).map(t => t.textContent.trim()).join(' | ')")
LAST = "window.__lib['Case 1'].files[window.__lib['Case 1'].items.at(-1).file]"

async def odrag(p, a, z, steps=6):
    await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move(*z, steps=steps); await p.mouse.up(); await p.wait_for_timeout(60)

def preview_up():
    with socket.socket() as k:
        k.settimeout(0.5)
        return k.connect_ex(('127.0.0.1', 4173)) == 0

def stop_preview(srv):
    if not srv: return
    if os.name == 'nt': subprocess.run(f'taskkill /F /T /PID {srv.pid}', shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        import signal; os.killpg(srv.pid, signal.SIGTERM)

def ensure_preview():
    if preview_up(): return None
    if not os.path.exists(os.path.join(ROOT, 'dist', 'index.html')):
        sys.exit('Build first: npm run build')
    # an explicit IPv4 address: on Windows "localhost" can bind to ::1 only, which the check above never sees
    srv = subprocess.Popen('npx vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=ROOT, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=os.name != 'nt')
    for _ in range(60):
        if preview_up(): return srv
        time.sleep(0.5)
    stop_preview(srv)
    sys.exit('vite preview did not start on port 4173')

SRV = None

ACT = "() => { const e = document.activeElement; return e ? (e.tagName + '|' + (e.dataset.a||'') + '|' + (e.dataset.f||'') + '|' + (e.className.baseVal ?? e.className)) : '' }"

async def tidy(b):
    # moving pictures, collections renamed and deleted, the question before a screenshot is written over, the key that works
    p, errs = await page_for(b, hash='#collect', before="window.__keys = ['Ctrl+Shift+X']"); await p.wait_for_timeout(500)
    await p.evaluate("window.__lib['Other'] = { next: 5, evidence: false, created: 1, items: [], files: {}, scenes: {} }")
    n = await p.locator('.card').count()
    ok('Move waits for a selection', not await p.locator('[data-a="move"]').is_visible())
    await p.locator('.card').first.click(); await p.locator('[data-a="move"]').click()
    await p.select_option('.dlg [data-to]', 'Other'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(500)
    ok('a picture moves and takes the next number there', await p.locator('.card').count() == n - 1 and await p.evaluate("window.__lib.Other.items[0].label") == 'ss5')
    await p.evaluate("window.__emit('route', 'collect/Other')"); await p.wait_for_timeout(500)
    await p.select_option('[data-more]', 'rename'); await p.locator('.dlg input').fill('Case 9'); await p.keyboard.press('Enter'); await p.wait_for_timeout(500)
    got = [await p.locator('h1').inner_text(), await p.evaluate("Object.keys(window.__lib)")]
    ok('a collection is renamed', got == ['Case 9', ['Case 1', 'Case 9']], str(got))
    await p.locator('[data-a="recycle"]').click(); await p.wait_for_timeout(400); await p.locator('[data-a="back"]').click(); await p.wait_for_timeout(400)
    ok('Back from the Recycle bin returns to the collection', await p.locator('h1').inner_text() == 'Case 9')
    await p.select_option('[data-more]', 'delete'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(600)
    ok('a collection is deleted, its pictures first', await p.evaluate("!window.__lib['Case 9'] && window.__calls.includes('lib_delete')"))
    await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300)
    ok('Home names the key that works now', 'Ctrl+Shift+X' in await p.locator('[data-a="region"]').inner_text())
    p, errs2 = await page_for(b, hash='#edit/Case%201/ss1.png', before="window.__set = { replace_ok: false }"); await p.wait_for_timeout(900)
    async def mark():
        await p.locator('body').press('p'); r = await p.locator('.ed-stage canvas').first.bounding_box()
        await p.mouse.move(r['x'] + 60, r['y'] + 60); await p.mouse.down(); await p.mouse.move(r['x'] + 160, r['y'] + 130, steps=4); await p.mouse.up()
    await mark(); await p.keyboard.press('Control+s'); await p.wait_for_timeout(500)
    ok('the first save over a screenshot asks', 'Save over ss1?' in await p.locator('.dlg').inner_text())
    was = await p.evaluate("window.__lib['Case 1'].items.length")
    await p.locator('.dlg [data-v="copy"]').click(); await p.wait_for_timeout(700)
    ok('a copy leaves the screenshot', await p.evaluate("window.__lib['Case 1'].items.length") == was + 1 and not await p.evaluate("window.__calls.includes('lib_replace')") and await p.locator('.ed-name').inner_text() == 'ss1 edited')
    await mark(); await p.keyboard.press('Control+s')
    for _ in range(30):
        await p.wait_for_timeout(100)
        if await p.evaluate("window.__calls.includes('lib_replace')"): break
    got = [await p.locator('.dlg').count(), await p.evaluate("window.__calls.filter(c => c === 'lib_replace').length")]
    ok('later saves go to the copy without asking', got == [0, 1], str(got))
    ok('tidy: no errors', not errs + errs2, '; '.join(errs + errs2)[:300])

async def fresh(b):
    """What first-time users tripped over: menus in words, undo after Delete, the look before an export, marks that move."""
    import io, zipfile
    from PIL import Image
    p, errs = await page_for(b, hash='#collect', before="localStorage.setItem('export.look', '1')")
    n = lambda: p.locator('.card').count()
    await p.locator('.card').nth(0).click(button='right')
    t = await p.locator('.menu').inner_text()
    ok('a right click offers the actions in words', all(x in t for x in ('Copy', 'Rename', 'Move', 'Send', 'Delete')), t.replace('\n', ' '))
    await p.keyboard.press('ArrowDown'); ok('the menu goes by arrows', await p.evaluate("document.activeElement.dataset.m") == 'edit')
    await p.keyboard.press('Escape'); ok('Esc closes it and goes back to the picture', await p.locator('.menu').count() == 0 and await p.evaluate("document.activeElement.dataset.f") == 'ss1.png')
    await p.keyboard.press('Shift+F10'); ok('Shift+F10 opens it', await p.locator('.menu').count() == 1); await p.keyboard.press('Escape')
    await card_menu(p, 0, 'delete'); await p.wait_for_timeout(400); a = await n()
    await p.locator('.toast button').click(); await p.wait_for_timeout(700)
    ok('Undo brings a deleted picture back', a == 2 and await n() == 3, (a, await n()))
    await card_menu(p, 0, 'delete'); await p.wait_for_timeout(400); await p.keyboard.press('Control+z'); await p.wait_for_timeout(700)
    ok('Ctrl+Z too', await n() == 3)
    await p.evaluate("(async () => { const c = document.createElement('canvas'); c.width = c.height = 50; const b = await new Promise(r => c.toBlob(r)); await window.__add('Trip', new Uint8Array(await b.arrayBuffer()), 'harbour'); })()")
    await p.fill('.find', 'harbour'); await p.wait_for_selector('.other:not([hidden])', timeout=5000)
    ok('search says it is in another collection', 'Trip · 1' in await p.locator('.other').inner_text())
    await p.click('[data-other]'); await p.wait_for_timeout(600); ok('and goes there', 'harbour' in await p.locator('.card').first.inner_text() and await p.input_value('.find') == 'harbour')
    # an export shows what leaves first; a drag there blacks out
    p, errs2 = await page_for(b, hash='#collect', before="localStorage.setItem('export.look', '1')")
    await p.locator('.card').nth(1).click(); await p.click('[data-a="export"]'); await p.wait_for_selector('.dlg')
    await p.select_option('select[name="fmt"]', 'md'); await p.select_option('select[name="tpl"]', 'bug')
    await p.fill('[data-said="Summary"]', 'The port stays down'); await p.click('.dlg [data-v="ok"]')
    await p.wait_for_selector('.tu-big'); await p.wait_for_timeout(500)
    ok('export shows the pictures first', not await p.evaluate('window.__saved.length') and '1 of 1' in await p.locator('.tu-dlg [data-n]').inner_text())
    r = await p.locator('.tu-big').bounding_box()
    await p.mouse.move(r['x'] + 20, r['y'] + 20); await p.mouse.down(); await p.mouse.move(r['x'] + 120, r['y'] + 90, steps=4); await p.mouse.up()
    dark = await p.evaluate("(() => { const c = document.querySelector('.tu-big'), k = c.width / c.getBoundingClientRect().width; return Array.from(c.getContext('2d').getImageData(60 * k, 50 * k, 1, 1).data); })()")
    await p.screenshot(path=TMP + 'scenebrick-ui-lookover.png')
    await p.click('.tu-dlg [data-v="ok"]'); await wait_saved(p)
    z = zipfile.ZipFile(io.BytesIO(bytes(await p.evaluate('Array.from(window.__saved.at(-1).bytes)')))); md = z.read('README.md').decode()
    pic = Image.open(io.BytesIO(z.read(next(x for x in z.namelist() if x.endswith('.png'))))).convert('RGB'); k = pic.width / r['width']
    ok('a black-out drawn there is in the export', max(dark[:3]) < 60 and max(pic.getpixel((int(60 * k), int(50 * k)))) < 60, (dark, pic.getpixel((int(60 * k), int(50 * k)))))
    ok('empty parts of a template are left out', 'The port stays down' in md and 'Expected result' not in md and 'What happens' not in md, md[:300])
    # capture: a mark made is moved by dragging it; a black-out stays where it is
    p, errs3 = await page_for(b, view='overlay&m=0')
    await p.mouse.move(200, 150); await p.mouse.down(); await p.mouse.move(900, 600, steps=5); await p.mouse.up(); await p.wait_for_timeout(200)
    await p.keyboard.press('b'); await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(500, 380, steps=4); await p.mouse.up(); await p.keyboard.press('Escape')
    shot = lambda: p.locator('canvas').first.screenshot()
    was = Image.open(io.BytesIO(await shot())).convert('RGB')
    await p.mouse.move(450, 340); await p.mouse.down(); await p.mouse.move(650, 440, steps=5); await p.mouse.up(); await p.mouse.move(210, 160); await p.wait_for_timeout(200)
    now = Image.open(io.BytesIO(await shot())).convert('RGB')
    diff = lambda a, c, box: sum(abs(x - y) for q, w in zip(a.crop(box).getdata(), c.crop(box).getdata()) for x, y in zip(q, w))
    ok('a mark is moved by dragging it, the area stays', diff(was, now, (396, 330, 404, 350)) > 500 and diff(was, now, (596, 430, 604, 450)) > 500 and diff(was, now, (196, 300, 204, 310)) == 0)
    # the guide's click, the pictures it leaves out and the part it shows count in Export and Story too
    p, errs4 = await page_for(b, hash='#collect', before="localStorage.setItem('export.look', '1')")
    await p.evaluate("(() => { const i = window.__lib['Case 1'].items; window.__lib['Case 1'].scenes.Tutorial = JSON.stringify({ kind: 'tutorial', v: 1, title: 'How to order', skip: ['ss3.png'], tried: ['ss1.png'], click: { 'ss1.png': [600, 400] } }); })()")
    await p.click('[data-a="export"]'); await p.wait_for_selector('.dlg')
    ok("export takes the guide's title and offers to leave out what it leaves out", await p.input_value('.dlg [name="title"]') == 'How to order' and await p.is_checked('.dlg [name="used"]'))
    await p.uncheck('.dlg [name="priv"]'); await p.click('.dlg [data-v="ok"]'); await p.wait_for_selector('.tu-big'); await p.wait_for_timeout(500)
    ring = await p.evaluate("(() => { const c = document.querySelector('.tu-big'), d = c.getContext('2d').getImageData(540, 340, 120, 120).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i+1], d[i+2]) - Math.min(d[i], d[i+1], d[i+2]) > 60) n++; return n; })()")
    ok('the look before an export shows the ring where the guide has it', '1 of 2' in await p.locator('.tu-dlg [data-n]').inner_text() and ring > 50, ring)
    await p.keyboard.press('Escape'); await p.wait_for_timeout(300); await p.click('[data-a="tutorial"]'); await p.wait_for_selector('.tu-step'); await p.wait_for_timeout(500)
    await p.locator('.tu-step [data-a="down"]').first.click(); await p.wait_for_timeout(400); a = await p.evaluate("window.__lib['Case 1'].items[0].file")
    await p.locator('.tu-step').first.locator('[data-a="skip"]').focus(); await p.keyboard.press('Control+z'); await p.wait_for_timeout(400)
    ok('a moved step is put back with Ctrl+Z', a == 'ss2.png' and await p.evaluate("window.__lib['Case 1'].items[0].file") == 'ss1.png', a)
    await p.locator('.tu-step [data-a="look"]').first.click(); await p.wait_for_selector('.tu-big'); await p.wait_for_function("!document.querySelector('.tu-dlg .primary').disabled", timeout=60000)
    await p.click('.tu-dlg [data-k="part"]'); r = await p.locator('.tu-big').bounding_box()
    await p.mouse.move(r['x'] + 50, r['y'] + 50); await p.mouse.down(); await p.mouse.move(r['x'] + 50 + r['width'] / 2, r['y'] + 50 + r['height'] / 2, steps=4); await p.mouse.up()
    await p.click('.tu-dlg [data-v="ok"]'); await p.wait_for_timeout(300); await p.select_option('.tu-export', 'md'); await p.wait_for_function('window.__saved.length', timeout=60000)
    z = zipfile.ZipFile(io.BytesIO(bytes(await p.evaluate('Array.from(window.__saved.at(-1).bytes)')))); pic = Image.open(io.BytesIO(z.read(sorted(x for x in z.namelist() if x.endswith('.png'))[0])))
    ok('a step shows only the part chosen', abs(pic.width - 640) < 8 and abs(pic.height - 400) < 8, pic.size)
    await fresh_draw(b); await fresh_four(b); await fresh_five(b); await fresh_six(b); await fresh_seven(b); await fresh_eight(b)
    # Edit: Enter ends a mark, Crop waits for the drag
    p, errs5 = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(900)
    c = await p.locator('.ed canvas').first.bounding_box(); X, Y = c['x'] + c['width'] / 2, c['y'] + c['height'] / 2
    await p.keyboard.press('b'); await p.mouse.move(X - 60, Y - 40); await p.mouse.down(); await p.mouse.move(X + 60, Y + 40, steps=4); await p.mouse.up()
    await p.keyboard.press('Enter'); await p.wait_for_timeout(200); one = await p.evaluate("() => document.querySelector('.ed canvas').toDataURL()")
    await p.keyboard.press('Control+z'); await p.wait_for_timeout(200); none = await p.evaluate("() => document.querySelector('.ed canvas').toDataURL()")
    await p.keyboard.press('Control+z'); await p.wait_for_timeout(200)
    ok('fresh: Enter ends a mark and adds none (one step to undo)', one != none and none == await p.evaluate("() => document.querySelector('.ed canvas').toDataURL()"))
    size0 = await p.inner_text('.ed-bottom [data-v="info"]')
    await p.click('.ed-top [data-a="crop"]'); await p.mouse.move(X - 60, Y - 40); await p.mouse.down(); await p.mouse.move(X + 60, Y + 40, steps=4); await p.mouse.up(); await p.wait_for_timeout(400)
    size1 = await p.inner_text('.ed-bottom [data-v="info"]')
    ok('fresh: Crop, then a drag, crops', size0 != size1 and '×' in size1 and not errs5, f'{size0} -> {size1}'); await p.context.close()
    ok('fresh no errors', not (errs or errs2 or errs3 or errs4), '; '.join(errs + errs2 + errs3 + errs4)[:300])


async def fresh_draw(b):
    # what a network engineer looked for in Draw
    p, errs = await page_for(b, hash='#draw'); await p.wait_for_timeout(500)
    v = await p.locator('.dw-svg').bounding_box(); X, Y = v['x'], v['y']
    N = "document.querySelectorAll('.dw-items [data-item^=\"%s\"]').length"
    count = lambda k: p.evaluate(N % k)
    await p.click('[data-t="box"]')
    await p.mouse.move(X + 150, Y + 200); await p.mouse.down(); await p.mouse.move(X + 350, Y + 320, steps=4); await p.mouse.up()
    await p.keyboard.type('Edge 1'); await p.keyboard.press('Enter')
    r = await p.evaluate("(() => { const r = document.querySelector('.dw-items [data-item^=\"DB:\"] rect').getBoundingClientRect(); return [r.width, r.height]; })()")
    ok('fresh: a drag sets the size of a box', abs(r[0] - 200) < 25 and abs(r[1] - 120) < 25, str(r))
    await p.mouse.click(X + 700, Y + 260); await p.keyboard.type('Edge 2'); await p.keyboard.press('Enter')
    names = await p.evaluate("[...document.querySelectorAll('.dw-items text')].map(t => t.textContent)")
    ok('fresh: a shape is named by typing right after placing it', names == ['Edge 1', 'Edge 2'] and await p.locator('[data-t="box"].on').count() == 1, str(names))
    await p.click('[data-t="link"]'); await p.mouse.move(X + 250, Y + 260); await p.mouse.down(); await p.mouse.move(X + 700, Y + 260, steps=5); await p.mouse.up()
    await p.keyboard.press('v'); await p.mouse.dblclick(X + 500, Y + 260); await p.wait_for_selector('.dlg')
    for k, t in [('m', '10G'), ('a', 'Gi0/1'), ('b', 'Gi0/2')]: await p.fill(f'.dlg [name="{k}"]', t)
    await p.click('.dlg [data-v="ok"]'); await p.wait_for_timeout(150)
    ends = await p.evaluate("['a','m','b'].map(k => { const t = document.querySelector(`.dw-items [data-part=\"${k}\"]`); return t && [t.textContent, t.getBoundingClientRect().x] })")
    ok('fresh: a line has words in the middle and at both ends', all(ends) and [e[0] for e in ends] == ['Gi0/1', '10G', 'Gi0/2'] and ends[0][1] < ends[1][1] < ends[2][1], str(ends))
    t = await p.locator('.dw-items [data-part="a"]').bounding_box(); await p.mouse.move(t['x'] + 6, t['y'] + 8); await p.mouse.down(); await p.mouse.move(t['x'] + 6, t['y'] + 58, steps=4); await p.mouse.up(); await p.wait_for_timeout(100)
    t2 = await p.locator('.dw-items [data-part="a"]').bounding_box()
    ok('fresh: those words can be pulled elsewhere', abs(t2['y'] - t['y'] - 50) < 4, f"{t['y']} {t2['y']}")
    await p.keyboard.press('t'); await p.mouse.click(X + 300, Y + 500); await p.keyboard.type('Site A'); await p.keyboard.press('Enter'); await p.wait_for_timeout(100)
    ok('fresh: text is typed where it was clicked', 'Site A' in await p.evaluate("[...document.querySelectorAll('.dw-items text')].map(t => t.textContent)"))
    await p.keyboard.press('v'); await p.keyboard.press('Escape'); await p.keyboard.press('Control+a'); await p.keyboard.press('Control+c'); await p.keyboard.press('Control+v'); await p.wait_for_timeout(200)
    ok('fresh: copy and paste takes shapes and their line', await count('DB:') == 4 and await count('DL:') == 2, f"{await count('DB:')} {await count('DL:')}")
    await p.keyboard.press('Control+d'); await p.wait_for_timeout(100)
    ok('fresh: Ctrl+D makes a copy', await count('DB:') == 6 and await count('DL:') == 3)
    await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); await p.wait_for_timeout(100)
    ok('fresh: each copy is one step to undo', await count('DB:') == 2 and await count('DL:') == 1)
    await p.keyboard.press('Control+a'); await p.keyboard.press('Control+g'); await p.keyboard.press('Escape'); await p.mouse.click(X + 700, Y + 245); await p.wait_for_timeout(100)
    ok('fresh: a group is picked as one', await p.locator('.dw-items [data-item^="DB:"] rect.sel').count() == 2 and await p.locator('[data-p="ungroup"]').count() == 1)
    await p.click('[data-p="ungroup"]'); await p.keyboard.press('Escape')
    await p.keyboard.press('Control+1'); a = await p.inner_text('[data-v="zoom"]'); await p.keyboard.press('Control+-'); c = await p.inner_text('[data-v="zoom"]'); await p.keyboard.press('Control+0')
    ok('fresh: zoom keys and figure', a == '100%' and c == '87%', a + c)
    await p.click('[data-a="save"]'); await p.wait_for_timeout(300); await p.keyboard.type('Net'); await p.keyboard.press('Enter'); await p.wait_for_timeout(1200)
    await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(500); await p.locator('.card', has_text='Net').first.focus(); await p.keyboard.press('Shift+F10'); await p.click('.menu [data-m="edit"]'); await p.wait_for_selector('.dw-svg'); await p.wait_for_timeout(900)
    ok('fresh: a drawing opened again still has its lines and words', await count('DL:') == 1 and await p.locator('.dw-items [data-part]').count() == 3, str(await count('DL:')))
    await p.click('[data-x="paste"]'); await p.fill('.dlg textarea', 'Port\tState\n1/1/1\tUp'); await p.click('.dlg [data-v="ok"]'); await p.wait_for_timeout(200)
    c = await p.locator('.dw-items [data-item^="DT:"] text, .dw-items [data-item^="TB:"] text', has_text='Up').last.bounding_box()
    await p.mouse.dblclick(c['x'] + 4, c['y'] + 5); await p.wait_for_selector('.dw-type'); await p.keyboard.type('Down'); await p.keyboard.press('Tab'); await p.keyboard.type('1/1/2'); await p.keyboard.press('Enter'); await p.wait_for_timeout(100)
    cells = await p.evaluate("[...document.querySelectorAll('.dw-items text')].map(t => t.textContent)")
    ok('fresh: a table is typed in, Tab past the end adds a row', 'Down' in cells and '1/1/2' in cells and 'Up' not in cells, str(cells))
    ok('fresh draw no errors', not errs, '; '.join(errs)[:300]); await p.context.close()


async def fresh_five(b):
    """Round 5: a designer, a manual writer and a developer: one palette, words where they will stand, a guide that keeps its black-outs."""
    # capture: a number is moved, not doubled; redo; a straight highlight; sizes
    p, errs = await page_for(b, view='overlay&m=0')
    await p.mouse.move(200, 150); await p.mouse.down(); await p.mouse.move(900, 600, steps=5); await p.mouse.up(); await p.wait_for_timeout(200)
    async def pull(a, z): await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move(*z, steps=5); await p.mouse.up(); await p.wait_for_timeout(80)
    look = lambda x, y, w=40, h=40: p.evaluate(f"(() => {{ const c = document.querySelector('canvas'), k = c.width / c.clientWidth, d = c.getContext('2d').getImageData({x}*k, {y}*k, {w}*k, {h}*k).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 210 && d[i+1] < 100 && d[i+2] < 110) n++; return n; }})()")
    none = [await look(280, 280), await look(480, 280)]
    await p.keyboard.press('n'); await p.mouse.click(300, 300); await p.wait_for_timeout(80); put = await look(280, 280); await pull((300, 300), (500, 300)); moved = [await look(280, 280), await look(480, 280)]
    ok('fresh: a number pressed with its tool on moves', put > none[0] + 50 and moved[0] <= none[0] + 5 and moved[1] > none[1] + 50, f'{none} {put} {moved}')
    await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); await p.wait_for_timeout(80); gone = max(await look(480, 280), await look(280, 280) - none[0] + none[1]); await p.keyboard.press('Control+y'); await p.keyboard.press('Control+y'); await p.wait_for_timeout(80); ok('fresh: Ctrl+Y brings a mark back in a capture', gone <= none[1] + 5 and await look(480, 280) > none[1] + 50)
    pix = lambda: p.evaluate("(() => { const c = document.querySelector('canvas'), k = c.width / c.clientWidth; return [...c.getContext('2d').getImageData(600*k, 450*k, 1, 1).data]; })()")
    a = await pix(); await p.keyboard.press('h'); await pull((550, 450), (700, 450)); ok('fresh: a straight highlight shows', await pix() != a, str(a))
    await p.locator('[data-menu="color"]').click(); ok('fresh: colours and sizes together', await p.locator('.ov-colors [data-color]').count() == 6 and await p.locator('.ov-colors [data-size]').count() == 3); await p.click('[data-size="0"]')
    await p.keyboard.press('t'); await p.mouse.click(300, 420); await p.wait_for_selector('.ov-text'); ok('fresh: small text is small', float(await p.evaluate("parseFloat(getComputedStyle(document.querySelector('.ov-text')).fontSize)")) < 16)
    ok('fresh capture no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Draw: typing on a picked shape writes in it, and its controls have a strip of their own
    p, errs = await page_for(b, hash='#draw'); v = await p.locator('.dw-svg').bounding_box(); X, Y = v['x'], v['y']
    await p.click('[data-t="box"]'); await p.mouse.click(X + 200, Y + 30); await p.wait_for_selector('.dw-type'); await p.keyboard.type('One'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); await p.mouse.click(X + 200, Y + 60)
    await p.mouse.click(X + 200, Y + 30); await p.keyboard.type('pet API'); await p.keyboard.press('Enter'); await p.wait_for_timeout(150)
    box = await p.locator('.dw-props').bounding_box()
    ok('fresh: typing on a picked shape writes in it', await p.evaluate("[...document.querySelectorAll('.dw-items text')].map(t => t.textContent).join('|')") == 'pet API' and await p.locator('[data-t="select"].on').count() == 1)
    ok('fresh: the controls do not cover the drawing', box['y'] + box['height'] <= Y + 1, str(box)); await p.context.close()
    # Edit: Auto keeps a frame already there; steps close up when one goes; no frame round the picture after typing
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(700); await p.select_option('select[data-act="add"]', 'frame'); await p.click('[data-a="auto"]'); await p.wait_for_timeout(300)
    ok('fresh: Auto leaves a frame alone', await p.locator('.ad-body [data-k^="frame"]').count() == 0)
    v = await p.locator('.ed-cv').bounding_box(); await p.keyboard.press('n')
    for i in range(4): await p.mouse.click(v['x'] + 200 + i * 80, v['y'] + 300)
    await p.keyboard.press('v'); await p.mouse.click(v['x'] + 280, v['y'] + 300); await p.keyboard.press('Delete'); await p.keyboard.press('n'); await p.mouse.click(v['x'] + 200, v['y'] + 380); await p.wait_for_timeout(200)
    await p.keyboard.press('v'); await p.mouse.dblclick(v['x'] + 200, v['y'] + 380); await p.wait_for_selector('.dlg input'); ok('fresh: numbers close up, and a double-click changes one', await p.input_value('.dlg input') == '4', await p.input_value('.dlg input')); await p.keyboard.press('Escape')
    await p.keyboard.press('t'); await p.mouse.click(v['x'] + 500, v['y'] + 200); await p.wait_for_selector('.ed-text:visible'); await p.keyboard.type('Hi'); await p.keyboard.press('Enter'); await p.wait_for_timeout(100)
    ok('fresh: no frame round the picture after typing', await p.evaluate("getComputedStyle(document.querySelector('.ed-stage'), '::after').content") == 'none')
    ok('fresh edit five no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Tutorial: black-outs stay through an arrow and are asked for after a crop; one undo; another picture; typed words stay
    p, errs = await page_for(b, hash='#tutorial/Case%201'); await p.wait_for_selector('.tu-step'); await p.wait_for_timeout(1500); first = lambda: p.locator('.tu-step').first
    await first().locator('[data-a="look"]').first.click(); await p.wait_for_selector('.tu-big'); await p.wait_for_function("!document.querySelector('.dlg .primary').disabled", timeout=60000)
    c = await p.locator('.tu-big').bounding_box(); await pull((c['x'] + 300, c['y'] + 200), (c['x'] + 400, c['y'] + 260)); await pull((c['x'] + 450, c['y'] + 200), (c['x'] + 500, c['y'] + 260)); await p.keyboard.press('Control+z'); await p.click('.dlg .primary'); await p.wait_for_timeout(300)
    f = await first().get_attribute('data-f'); own = "JSON.parse(window.__lib['Case 1'].scenes.Tutorial).own"
    n = await p.evaluate(f"{own}['{f}'].boxes.length"); await first().locator('[data-a="skip"]').click(); await p.wait_for_timeout(150); used = await p.locator('.tu-step.skip').count(); await p.keyboard.press('Control+z'); await p.wait_for_timeout(200)
    ok('fresh: Ctrl+Z takes back "Use" and keeps the black-outs', used == 1 and await p.locator('.tu-step.skip').count() == 0 and await p.evaluate(f"{own}['{f}'].boxes.length") == n and n > 0, f'{used} {n}')
    await first().locator('[data-k="note"]').fill('Password: ask your manager for it.'); await first().locator('[data-k="title"]').fill('Type hunter2222 as password: hunter2222'); await first().locator('[data-k="title"]').blur(); await p.wait_for_timeout(100)
    t = await first().locator('[data-hides]').inner_text(); ok('fresh: what an export hides of the words is said, instructions stay', 'hunter2222' in t and 'manager' not in t, t)
    await first().locator('[data-a="swap"]').click(); await p.wait_for_selector('.sy-pick button'); await p.locator('.sy-pick button').first.click(); await p.click('.dlg [data-v="ok"]'); await p.wait_for_timeout(400)
    ok('fresh: another picture takes the words and the place', await first().get_attribute('data-f') != f and 'manager' in await first().locator('[data-k="note"]').input_value() and await p.locator('.tu-step.skip').count() == 1)
    await p.click('.toast button'); await p.wait_for_timeout(300); ok('fresh: and Undo brings the first one back', await first().get_attribute('data-f') == f and await p.locator('.tu-step.skip').count() == 0)
    await p.evaluate(f"(() => {{ const i = window.__lib['Case 1'].items.find(x => x.file === '{f}'); i.sha256 = 'changed'; }})()"); await p.click('.side [data-p="home"]'); await p.wait_for_timeout(200)
    await p.evaluate("location.reload = () => 0"); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(500); await p.click('[data-a="tutorial"]'); await p.wait_for_selector('.tu-step'); a = await p.locator('.tu-warn', has_text='black it out').count()
    await p.evaluate(f"(() => {{ const i = window.__lib['Case 1'].items.find(x => x.file === '{f}'); i.w -= 100; }})()"); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(500); await p.click('[data-a="tutorial"]'); await p.wait_for_selector('.tu-step')
    await p.wait_for_timeout(300); c = await p.locator('.tu-warn', has_text='black it out').count(); await p.select_option('.tu-export', 'html'); await p.wait_for_selector('.dlg'); t = await p.locator('.dlg').inner_text(); await p.keyboard.press('Escape'); await p.wait_for_timeout(200)
    ok('fresh: black-outs last through an edit; a crop asks for them again, before an export too', (a, c) == (0, 1) and 'Black-outs are gone' in t and not await saved(p), f'{a} {c} {t[:80]}')
    ok('fresh tutorial no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Collect: sorted, taken back, words found in any order. Story: Ctrl+S saves
    p, errs = await page_for(b, hash='#collect'); names = lambda: p.evaluate("window.__lib['Case 1'].items.map(i => i.label)"); a = await names()
    await p.select_option('[data-more]', 'sort:new'); await p.wait_for_timeout(500); c = await names(); await p.locator('body').press('Control+z'); await p.wait_for_timeout(500); ok('fresh: sorted, and Ctrl+Z puts it back', sorted(a) == sorted(c) and a != c and await names() == a, f'{a} {c}')
    await p.evaluate("window.__lib['Case 1'].items[1].caption = 'Fill in the order form'"); await p.click('.side [data-p="home"]'); await p.wait_for_timeout(200); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(500); await p.fill('input[type="search"]', 'form  order'); await p.wait_for_timeout(500)
    ok('fresh: words are found in any order', await p.locator('.card:not([hidden])').count() == 1); await p.fill('input[type="search"]', ''); await p.context.close()
    p, errs = await page_for(b, hash='#story'); await p.locator('[data-a="addpic"]').click(); await p.wait_for_selector('.dlg'); await p.click('.dlg [data-v="all"]'); await p.wait_for_timeout(600); await p.locator('.sy-cv').focus(); await p.keyboard.press('Control+s'); await p.wait_for_timeout(700)
    ok('fresh: Ctrl+S saves a story', await p.locator('.dlg').count() == 1 or 'Saved' in await p.evaluate("document.querySelector('.toast')?.textContent ?? ''")); await p.context.close()


async def fresh_six(b):
    """Round 5: a QA engineer: nothing made is lost by an undo, a bin or a move."""
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(700); v = await p.locator('.ed-cv').bounding_box(); X, Y = v['x'], v['y']
    async def pull(a, z): await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move(*z, steps=5); await p.mouse.up(); await p.wait_for_timeout(120)
    layers = lambda: p.evaluate("[...document.querySelectorAll('[data-l]')].map(x => x.innerText.replace(/\\s+/g, ' ').trim())")
    await p.keyboard.press('b'); await pull((X + 300, Y + 250), (X + 420, Y + 330)); await p.keyboard.press('m'); await pull((X + 200, Y + 150), (X + 700, Y + 500)); await p.click('[data-a="crop"]'); await p.wait_for_timeout(300)
    ok('fresh: marks stay marks through a crop', '1 mark' in ' '.join(await layers()), str(await layers()))
    await p.click('[data-mode="draw"]'); await p.wait_for_selector('.dw-svg'); await p.wait_for_timeout(400); d = await p.locator('.dw-svg').bounding_box(); await p.click('[data-t="box"]'); await pull((d['x'] + 200, d['y'] + 200), (d['x'] + 330, d['y'] + 270))
    if await p.locator('.dw-type').count(): await p.keyboard.type('Mine'); await p.keyboard.press('Enter')
    await p.click('[data-mode="edit"]'); await p.wait_for_timeout(500); await p.locator('.ed-cv').focus(); a = await layers(); await p.keyboard.press('Control+z'); await p.wait_for_timeout(400); c = await layers()
    ok('fresh: undoing a crop keeps what was drawn after it', not any('Drawing' in x for x in a) and any('Drawing' in x for x in c), f'{a} {c}')
    ok('fresh undo no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # recipes and presets come back; a running recipe stops; a move is taken back
    p, errs = await page_for(b, hash='#automate'); n = await p.locator('.tile [data-a="del"], [data-id] [data-a="del"]').count(); await p.locator('[data-a="del"]').first.click(); await p.wait_for_timeout(300); c = await p.locator('[data-a="del"]').count(); await p.click('.toast button'); await p.wait_for_timeout(300)
    ok('fresh: a deleted recipe comes back', c == n - 1 and await p.locator('[data-a="del"]').count() == n, f'{n} {c}'); await p.context.close()
    p, errs = await page_for(b, hash='#collect'); names = lambda: p.evaluate("window.__lib['Case 1'].items.map(i => i.label)"); a = await names()
    await p.locator('.card').nth(1).click(modifiers=['Control']); await p.click('[data-a="move"]'); await p.wait_for_selector('.dlg')
    to = await p.evaluate("[...document.querySelectorAll('[data-to] option')].map(o => o.value)")
    if to[0]: await p.select_option('[data-to]', next(x for x in to if x and not x.startswith('Ev')))
    await p.click('.dlg [data-v="ok"]'); await p.wait_for_timeout(200)
    if await p.locator('.dlg input[type="text"]').count(): await p.keyboard.type('Other'); await p.keyboard.press('Enter')
    await p.wait_for_timeout(600); c = await names(); await p.keyboard.press('Control+z'); await p.wait_for_timeout(800); ok('fresh: Ctrl+Z takes a move back, to its place', len(c) == len(a) - 1 and len(await names()) == len(a) and (await names())[0] == a[0] and (await names())[2] == a[2], f'{a} {c} {await names()} {to}'); await p.context.close()
    # Story: 90 seconds is 60. A capture's text opens again
    p, errs = await page_for(b, hash='#story'); await p.locator('[data-a="addpic"]').click(); await p.wait_for_selector('.dlg'); await p.click('.dlg [data-v="all"]'); await p.wait_for_timeout(500); await p.fill('[data-p="secs"]', '90'); await p.keyboard.press('Tab'); await p.wait_for_timeout(150)
    ok('fresh: too many seconds are the most there are', await p.input_value('[data-p="secs"]') == '60'); await p.context.close()
    p, errs = await page_for(b, view='overlay&m=0'); await p.mouse.move(200, 150); await p.mouse.down(); await p.mouse.move(900, 600, steps=5); await p.mouse.up(); await p.wait_for_timeout(200)
    await p.keyboard.press('t'); await p.mouse.click(400, 300); await p.wait_for_selector('.ov-text'); await p.wait_for_timeout(50); await p.keyboard.type('first note'); await p.keyboard.press('Escape'); await p.mouse.click(420, 308); await p.wait_for_timeout(150)
    ok('fresh: a text in a capture opens again to be corrected', await p.locator('.ov-text').count() == 1 and await p.locator('.ov-text').inner_text() == 'first note'); await p.keyboard.type(' one line'); await p.keyboard.press('Enter')
    await p.keyboard.press('n'); await p.mouse.dblclick(700, 500); await p.wait_for_timeout(100); ok('fresh six no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # a pasted table shows all its words
    p, errs = await page_for(b, hash='#draw'); await p.locator('.dw-svg').focus(); long = 'The server did not answer within thirty seconds and the import was started again by hand'
    await p.evaluate("t => { const d = new DataTransfer(); d.setData('text/plain', t); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }", f'Step\tWhat happened\n1\t{long}\n2\tDone'); await p.wait_for_timeout(300)
    if await p.locator('.dlg').count(): await p.click('.dlg .primary'); await p.wait_for_timeout(300)
    t = ' '.join(await p.evaluate("[...document.querySelectorAll('.dw-items text')].map(t => t.textContent)")); ok('fresh: a pasted table shows all its words', long in t, t); await p.context.close()


async def fresh_eight(b):
    """Round 7: an IT engineer, a support lead, a designer and a developer."""
    async def drag(p, a, z): await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move(*z, steps=6); await p.mouse.up(); await p.wait_for_timeout(150)
    # Capture: a move is a step for undo, and Delete takes away the mark used last
    p, errs = await page_for(b, view='overlay&m=0'); await drag(p, (300, 200), (900, 600)); await p.wait_for_timeout(200)
    ink = lambda x, y: p.evaluate("([x, y]) => { const c = document.querySelector('.ov-canvas'), k = c.width / innerWidth, d = c.getContext('2d').getImageData((x - 20) * k, (y - 20) * k, 40 * k, 40 * k).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110) n++; return n; }", [x, y])
    await p.keyboard.press('n'); await p.mouse.click(400, 300); await p.keyboard.press('b'); await drag(p, (600, 300), (700, 380)); await p.keyboard.press('Escape'); await p.wait_for_timeout(100)
    await drag(p, (400, 300), (450, 500)); moved = await ink(450, 500); await p.keyboard.press('Control+z'); await p.wait_for_timeout(150)
    ok('fresh: undo takes back the move, not the box', moved > 50 and await ink(450, 500) == 0 and await ink(400, 300) > 50 and await ink(600, 340) > 5, f'{moved} {await ink(450, 500)} {await ink(400, 300)} {await ink(600, 340)}')
    await p.mouse.click(400, 300); await p.keyboard.press('Delete'); await p.wait_for_timeout(150); gone = await ink(400, 300); await p.keyboard.press('Control+z'); await p.wait_for_timeout(150)
    ok('fresh: Delete takes the mark clicked, undo brings it back', gone == 0 and await ink(400, 300) > 50 and await ink(600, 340) > 5, f'{gone}'); ok('fresh capture no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Edit: a tool from the list shows on its button; text opens with a double-click; a copy is the first choice
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png', before="window.__set = { replace_ok: false }"); v = await p.locator('.ed-cv').bounding_box(); X, Y = v['x'] + v['width'] / 2, v['y'] + v['height'] / 2
    await p.click('.ed-tools [data-a="more"]'); await p.click('[data-t="spot"]'); ok('fresh: the tool chosen from the list is seen', 'Spotlight' in await p.get_attribute('.ed-tools > [data-a="more"]', 'title') and 'on' in await p.get_attribute('.ed-tools > [data-a="more"]', 'class'))
    await p.click('.ed-tools [data-t="text"]'); await p.mouse.click(X, Y); await p.wait_for_timeout(100); await p.keyboard.type('Helo'); await p.keyboard.press('Enter'); await p.click('.ed-tools [data-t="move"]'); await p.mouse.dblclick(X + 10, Y + 8); await p.wait_for_timeout(150)
    ok('fresh: a double-click opens the text', await p.locator('.ed-text').is_visible() and await p.input_value('.ed-text') == 'Helo'); await p.keyboard.press('Escape')
    await p.click('.ed-top [data-a="save"]'); await p.wait_for_selector('.dlg'); ok('fresh: saving a copy is the first choice', 'copy' == await p.evaluate("document.activeElement.dataset.v"), await p.evaluate("document.activeElement.outerHTML.slice(0, 80)")); ok('fresh edit no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Saving over: the screenshot goes into the Recycle bin, its marks can still be moved, and a black-out keeps no copy of what it covers
    async def over(key):
        p, errs = await page_for(b, hash='#edit/Case%201/ss1.png', before="window.__set = { replace_ok: false }"); v = await p.locator('.ed-cv').bounding_box(); X, Y = v['x'] + v['width'] / 2, v['y'] + v['height'] / 2
        await p.keyboard.press(key); await drag(p, (X - 60, Y - 40), (X + 60, Y + 40)); await p.click('.ed-top [data-a="save"]'); await p.wait_for_selector('.dlg'); return p, errs, X, Y
    p, errs, X, Y = await over('b'); ticked = await p.is_checked('[data-keep]'); await p.click('.dlg [data-v="over"]'); await p.wait_for_timeout(900)
    e = await p.evaluate("Object.entries(window.__edits ?? {}).filter(([k]) => k.endsWith('.json')).map(([, v]) => JSON.parse(v).marks)")
    ok('fresh: saving over keeps the screenshot in the Recycle bin, once', ticked and await p.evaluate('window.__kept') == ['ss1.png'], f"{ticked} {await p.evaluate('window.__kept')}"); ok('fresh: and its marks beside it', len(e) == 1 and [m['t'] for m in e[0]] == ['box'], str(e)[:200])
    await p.click('.side [data-p="collect"]'); await p.wait_for_selector('.card'); await p.locator('.card', has_text='ss1').first.focus(); await p.keyboard.press('Shift+F10'); await p.locator('[role="menuitem"]', has_text='Edit').first.click(); await p.wait_for_selector('.ed-cv'); await p.wait_for_timeout(600)
    ok('fresh: opened again it says so', 'still be moved' in await p.evaluate('document.body.innerText'))
    red = "(() => { const c = document.querySelector('.ed-cv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let x = 1e9, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 90 && d[i + 2] < 100) { n++; x = Math.min(x, (i / 4) % c.width); } return [n, x]; })()"
    was = await p.evaluate(red); await p.click('.ed-tools [data-t="move"]'); await drag(p, (X - 60, Y), (X - 20, Y + 10)); now = await p.evaluate(red)
    ok('fresh: a mark of a saved picture can be moved, and leaves nothing behind', was[0] > 50 and abs(now[0] - was[0]) < was[0] * .2 and now[1] - was[1] > 25, f'{was} {now}'); ok('fresh over no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    p, errs, X, Y = await over('x'); ok('fresh: a black-out keeps no copy of what it covers', not await p.is_checked('[data-keep]')); await p.click('.dlg [data-v="over"]'); await p.wait_for_timeout(700)
    ok('fresh: nor marks or a picture beside it', not await p.evaluate('window.__kept') and not await p.evaluate("Object.keys(window.__edits ?? {}).length")); await p.context.close()
    # Capture: the marks go beside the picture, with black-outs and strokes already in it
    p, errs = await page_for(b, view='overlay&m=0'); await drag(p, (300, 200), (900, 600)); await p.wait_for_timeout(200)
    await p.keyboard.press('x'); await drag(p, (500, 300), (600, 360)); await p.keyboard.press('b'); await drag(p, (650, 300), (750, 380)); await p.keyboard.press('Escape'); await p.keyboard.press('Enter'); await p.wait_for_timeout(700)
    m = await p.evaluate("(() => { const b = window.__beside; if (!b) return null; const at = (x, y) => { const i = (y * b.w + x) * 4; return [...b.px.slice(i, i + 3)]; }, k = b.w / 600; return { t: b.json.marks.map(m => [m.t, Math.round(m.x / k), Math.round(m.y / k)]), w: b.w, h: Math.round(b.h / k), cover: at(Math.round(250 * k), Math.round(130 * k)), edge: at(Math.round(350 * k), Math.round(140 * k)) }; })()")
    ok('fresh: the marks of a capture are kept beside it', bool(m) and m['t'] == [['box', 350, 100]] and m['h'] == 400 and max(m['cover']) < 60 and not (m['edge'][0] > 200 and m['edge'][1] < 90), str(m)); ok('fresh marks no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Draw: D puts the cursor in the icon search, Enter takes the first; a new line keeps the last style
    p, errs = await page_for(b, hash='#draw'); await p.locator('.dw-svg').click(position={'x': 500, 'y': 400}); await p.keyboard.press('d'); await p.keyboard.type('fire'); await p.keyboard.press('Enter'); await p.wait_for_timeout(100)
    ok('fresh: the icon search takes the first one', 'ire' in (await p.get_attribute('.dw-pop [data-dev].on', 'title') or '') and not await p.locator('.dw-svg [data-id]').count(), await p.get_attribute('.dw-pop [data-dev].on', 'title') or 'none'); ok('fresh draw no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Story: nothing to play or export yet; the bar follows the scene
    p, errs = await page_for(b, hash='#story'); ok('fresh: an empty story has nothing to play', await p.is_disabled('.sy-top [data-a="play"]') and await p.is_disabled('.sy-top [data-a="export"]'))
    await p.locator('[data-a="addpic"]').click(); await p.wait_for_selector('.dlg'); await p.click('.dlg [data-v="all"]'); await p.wait_for_timeout(600); await p.locator('.sy-item').nth(1).click(); await p.click('[data-s="up"]'); await p.wait_for_timeout(200)
    at, n = int(await p.input_value('.sy-scrub')), await p.locator('.sy-item').count(); ok('fresh: the bar stands in the scene that was moved', 0 < at < 1000 / n and await p.is_enabled('.sy-top [data-a="play"]'), f'{at} of {n}'); ok('fresh story bar no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Collect: an empty collection offers a screenshot and says who has the key; the side bar goes back to the one looked at
    p, errs = await page_for(b, hash='#collect'); await p.evaluate("window.__lib['Empty'] = { ...window.__lib['Case 1'], items: [] }"); await p.evaluate("location.hash = '#home'"); await p.click('.side [data-p="home"]'); await p.wait_for_timeout(200)
    ok('fresh: Home says who has the key', 'Print Screen' in await p.inner_text('.ps-note'), await p.inner_text('.ps-note'))
    await p.click('.ps-note button'); await p.wait_for_timeout(200); ok('fresh: and takes it', await p.evaluate("!!window.__psTaken") and not await p.locator('.ps-note button').count())
    await p.click('.side [data-p="collect"]'); await p.wait_for_selector('.cards'); await p.fill('input[type="search"]', 'orders'); await p.wait_for_timeout(300)
    left = await p.evaluate("window.__lib['Case 1'].items.filter(i => i.text == null).length"); ok('fresh: a search says what was not read', (left == 0) == await p.locator('.nohit').is_hidden(), f'{left}'); ok('fresh collect no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Files changed by other programs: a newer file is not written over unasked, a damaged one leads back to Collect
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); v = await p.locator('.ed-cv').bounding_box(); await p.evaluate("window.__outside = true")
    await p.click('.ed-tools [data-t="box"]'); await drag(p, (v['x'] + 200, v['y'] + 150), (v['x'] + 320, v['y'] + 240)); n = await p.evaluate("window.__lib['Case 1'].items.length"); await p.keyboard.press('Control+s'); await p.wait_for_selector('.dlg')
    said = await p.inner_text('.dlg'); await p.click('.dlg [data-v="copy"]'); await p.wait_for_timeout(700); ok('fresh: a file changed meanwhile is not written over', 'another program' in said and await p.evaluate("window.__lib['Case 1'].items.length") == n + 1, said); ok('fresh outside no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    p, errs = await page_for(b, hash='#collect', before="window.__delay = {}"); await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, was = i.invoke; i.invoke = (c, a, o) => c === 'lib_read' && !a.thumb ? Promise.resolve(new ArrayBuffer(0)) : was(c, a, o); })()")
    await p.locator('.card').first.hover(); await p.locator('.card [data-c="edit"]').first.click(); await p.wait_for_timeout(700)
    ok('fresh: a damaged picture says so and stays in Collect', 'damaged' in await p.inner_text('.toast') and await p.locator('.cards').count() > 0, await p.inner_text('.toast')); await p.context.close()
    # Ctrl+S while the last save still runs: what was drawn since is saved too, not dropped
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png', before="window.__set = { replace_ok: true }; window.__delay = { lib_replace: 900 }"); v = await p.locator('.ed-cv').bounding_box()
    for k in (0, 1):
        await p.click('.ed-tools [data-t="box"]'); await drag(p, (v['x'] + 120 + 150 * k, v['y'] + 100), (v['x'] + 200 + 150 * k, v['y'] + 180)); await p.keyboard.press('Control+s'); await p.wait_for_timeout(200)
    await p.wait_for_timeout(2600); n = await p.evaluate("window.__calls.filter(c => c === 'lib_replace').length"); ok('fresh: a save asked for during a save is done', n == 2, str(n)); ok('fresh save no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Recycle bin: a whole collection comes back at once
    p, errs = await page_for(b, hash='#recycle'); await p.evaluate("(() => { const r = window.__bin[0]; window.__bin = [1, 2, 3].map(n => ({ ...r, id: 'x' + n, item: { ...r.item, file: `ss4${n}.png`, label: `ss4${n}`, num: 40 + n } })); })()"); await p.click('.side [data-p="home"]'); await p.wait_for_timeout(200); await p.evaluate("location.hash = '#recycle'"); await p.click('.side [data-p="collect"]'); await p.wait_for_selector('.cards'); await p.click('[data-a="recycle"]'); await p.wait_for_selector('[data-all]')
    await p.click('[data-all]'); await p.wait_for_timeout(500); ok('fresh: a collection is restored in one go', await p.evaluate("window.__bin.length") == 0 and await p.evaluate("window.__lib['Case 1'].items.filter(i => i.num > 40).length") == 3); ok('fresh bin no errors', not errs, '; '.join(errs)[:300]); await p.context.close()


async def fresh_seven(b):
    """Round 6: an accountant, a teacher, an investigator and a home user."""
    async def drag(p, a, z): await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move(*z, steps=6); await p.mouse.up(); await p.wait_for_timeout(150)
    # Live Draw: a second label starts where it is clicked, long text stays on the screen, thickness and the white board
    p, errs = await page_for(b, view='livedraw&m=0'); await p.evaluate("window.__TAURI_INTERNALS__.invoke('livedraw_set', { change: { tool: 'text' } })"); await p.wait_for_timeout(200)
    dark = lambda x, y, w, h: p.evaluate("([x, y, w, h]) => { const c = document.querySelector('.lv-ink'), k = c.width / innerWidth, d = c.getContext('2d').getImageData(x * k, y * k, w * k, h * k).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; }", [x, y, w, h])
    await p.mouse.click(200, 200); await p.wait_for_timeout(100); await p.keyboard.type('One'); await p.mouse.click(600, 400); await p.wait_for_timeout(100); await p.keyboard.type('Two'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
    ok('fresh: two labels in a row in Live Draw', await dark(180, 180, 200, 80) > 50 and await dark(580, 380, 200, 80) > 50)
    await p.mouse.click(1100, 600); await p.wait_for_timeout(100); await p.keyboard.type('a label far too long for the room to the right of it, which goes on'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
    ok('fresh: a long label keeps its lines', await dark(1000, 640, 400, 60) > 50 or await dark(1000, 540, 400, 60) > 50)
    await p.evaluate("window.__TAURI_INTERNALS__.invoke('livedraw_set', { change: { board: true, width: 2 } })"); await p.wait_for_timeout(200)
    ok('fresh: a white board', await p.evaluate("getComputedStyle(document.documentElement).backgroundColor") == 'rgb(255, 255, 255)'); ok('fresh live draw no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Story: a mark is picked, moved and deleted by itself; Esc stops playing
    p, errs = await page_for(b, hash='#story'); await p.locator('[data-a="addpic"]').click(); await p.wait_for_selector('.dlg'); await p.click('.dlg [data-v="all"]'); await p.wait_for_timeout(600)
    r = await p.locator('.sy-cv').bounding_box(); X, Y = r['x'], r['y']
    await p.click('[data-m="box"]')
    await drag(p, (X + 200, Y + 150), (X + 300, Y + 220)); await drag(p, (X + 400, Y + 250), (X + 500, Y + 330))
    shot = lambda: p.evaluate("([x, y]) => { const c = document.querySelector('.sy-cv'), k = c.width / c.getBoundingClientRect().width, d = c.getContext('2d').getImageData(x * k - 6, y * k - 6, 12, 12).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 100) n++; return n; }", [200, 185])
    had = await shot(); await p.mouse.click(X + 200, Y + 185); await p.wait_for_timeout(150); await p.keyboard.press('Delete'); await p.wait_for_timeout(200)
    ok('fresh: the mark clicked in Story is the one deleted', had > 5 and await shot() == 0, f'{had} {await shot()}')
    await p.click('[data-a="play"]'); await p.wait_for_timeout(500); await p.keyboard.press('Escape'); await p.wait_for_timeout(200); ok('fresh: Esc stops the story', 'Play' in await p.locator('[data-a="play"]').inner_text())
    ok('fresh story no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Evidence: the list of hashes is of every picture, under its own name, with nothing private in the names
    p, errs = await page_for(b, hash='#collect', before="localStorage.setItem('export.look', '1')"); await p.evaluate("window.__lib['Case 1'].items[0].label = 'Mail of maria@northwind.example'")
    await p.click('[data-a="export"]'); await p.wait_for_selector('.dlg'); await p.select_option('.dlg [name="fmt"]', 'manifest'); await p.click('.dlg [data-v="ok"]'); await p.wait_for_function('window.__saved.length > 0', timeout=60000)
    m = await p.evaluate("JSON.parse(new TextDecoder().decode(new Uint8Array(window.__saved.at(-1).bytes)))"); files = await p.evaluate("window.__lib['Case 1'].items.map(i => i.file)")
    ok('fresh: the hash list names every picture and nothing private', [x['file'] for x in m['pictures']] == files and 'maria@' not in str(m) and m['pictures'][0]['taken'] is None, str(m)[:300])
    # the history can be read, newest first is kept
    await p.evaluate("window.__hist = { 'Case 1': [{ at: 1700000000000, action: 'taken', file: 'ss1.png', sha256: 'aa', before: '' }] }"); await p.evaluate("window.__lib['Case 1'].evidence = true"); await p.click('.side [data-p="home"]'); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(400)
    if not await p.locator('[data-a="verify"]').is_visible(): await p.click('[data-a="more"]')
    await p.locator('[data-a="verify"], [data-v="verify"]').first.click(); await p.wait_for_selector('.vf-hist', state='attached'); await p.click('.dlg summary'); ok('fresh: the history can be read', 'taken · ss1.png' in await p.locator('.vf-hist').inner_text())
    ok('fresh seven no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Edit: a spotlight dims the rest and leaves its own part as it was
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); v = await p.locator('.ed-cv').bounding_box(); at = lambda x, y: p.evaluate("([x, y]) => { const c = document.querySelector('.ed-cv'), r = c.getBoundingClientRect(), k = c.width / r.width; return c.getContext('2d').getImageData(x * k, y * k, 1, 1).data[1]; }", [x, y])
    was = [await at(300, 200), await at(600, 400)]; await p.evaluate("document.querySelector('[data-t=spot]').click()"); await drag(p, (v['x'] + 250, v['y'] + 170), (v['x'] + 400, v['y'] + 260)); now = [await at(300, 200), await at(600, 400)]
    ok('fresh: a spotlight dims the rest only', now[0] == was[0] and now[1] < was[1] * 0.6, f'{was} {now}'); ok('fresh spotlight no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Draw: a list used with the mouse gives the keys back
    p, errs = await page_for(b, hash='#draw'); d = await p.locator('.dw-svg').bounding_box(); await p.click('[data-t="box"]'); await drag(p, (d['x'] + 200, d['y'] + 200), (d['x'] + 340, d['y'] + 280)); await p.keyboard.press('Escape')
    await p.click('[data-t="select"]'); await p.mouse.click(d['x'] + 270, d['y'] + 240); await p.wait_for_timeout(200)
    await p.locator('[data-p="size"]').hover(); await p.mouse.down(); await p.mouse.up(); await p.select_option('[data-p="size"]', '24'); await p.wait_for_timeout(100)
    ok('fresh: the keys are the drawing\'s again after a list', await p.evaluate("document.activeElement.classList.contains('dw-svg')"), await p.evaluate("document.activeElement.outerHTML.slice(0, 80)")); await p.context.close()


async def fresh_four(b):
    """Round 4: the keyboard alone, a story put together and played, frames and looks, pictures compared and shared."""
    ADD = """async (draw) => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 600);
      g.fillStyle = '#111'; g.font = '20px Arial'; new Function('g', draw)(g); const b = await new Promise(r => c.toBlob(r)); await window.__add('Case 1', new Uint8Array(await b.arrayBuffer()), ''); }"""
    # Story: undo, the seconds, one bar for the whole story, what the export hides is hidden in Play
    p, errs = await page_for(b, hash='#story'); await p.locator('[data-a="addpic"]').click(); await p.wait_for_selector('.dlg'); await p.click('.dlg [data-v="all"]'); await p.wait_for_timeout(600)
    n = lambda: p.locator('.sy-item').count()
    await p.locator('[data-p="seconds"]').focus()
    for _ in range(2): await p.keyboard.press('ArrowRight')
    ok('fresh: the seconds slider keeps the keyboard and shows a number', await p.evaluate("document.activeElement.dataset.p") == 'seconds' and await p.input_value('[data-p="secs"]') == '5')
    await p.click('[data-s="del"]'); await p.wait_for_timeout(150); a = await n(); await p.keyboard.press('Control+z'); await p.wait_for_timeout(200); c = await n()
    await p.keyboard.press('Control+y'); await p.wait_for_timeout(200)
    ok('fresh: a deleted scene comes back with Ctrl+Z and goes with Ctrl+Y', (a, c, await n()) == (2, 3, 2)); await p.click('[data-a="undo"]')
    await p.locator('.sy-item').first.click(); await p.click('[data-a="play"]'); await p.wait_for_function("Number(document.querySelector('.sy-scrub').value) > 40 && Number(document.querySelector('.sy-scrub').value) < 250 && document.querySelector('[data-a=play]').textContent.includes('Stop')", timeout=60000)
    await p.wait_for_timeout(600)
    dark = await p.evaluate("(() => { const c = document.querySelector('.sy-cv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 29 && d[i+1] === 31 && d[i+2] === 41) n++; return n; })()")
    ok('fresh: Play covers what the export covers', dark > 300, dark)
    await p.click('[data-a="play"]'); await p.wait_for_timeout(200)
    await p.locator('.sy-scrub').evaluate("e => { e.value = 900; e.dispatchEvent(new Event('input', { bubbles: true })); }"); await p.wait_for_timeout(200)
    ok('fresh: the bar runs over the whole story', 'on' in (await p.locator('.sy-item').last.get_attribute('class')))
    ok('fresh story no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Edit: marks keep their colour under a look and stand on the frame; the size shown is the size saved
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(700)
    await p.click('[data-a="looks"]'); await p.click('[data-look="mono"]'); await p.select_option('select[data-act="add"]', 'frame'); await p.wait_for_timeout(400)
    v = await p.locator('.ed-cv').bounding_box(); info = await p.inner_text('[data-v="info"]')
    await p.keyboard.press('b'); await p.mouse.move(v['x'] + 60, v['y'] + 40); await p.mouse.down(); await p.mouse.move(v['x'] + 400, v['y'] + 300, steps=4); await p.mouse.up(); await p.keyboard.press('Escape')
    await p.click('[data-a="save"]'); await p.wait_for_timeout(500)
    if await p.locator('.dlg .primary').count(): await p.click('.dlg .primary')
    await p.wait_for_timeout(1200)
    got = await p.evaluate("""async () => { const c = window.__lib['Case 1'], f = c.items.at(-1).file === 'ss3.png' ? 'ss1.png' : c.items.at(-1).file, b = await createImageBitmap(new Blob([c.files[f]])); const k = new OffscreenCanvas(b.width, b.height), g = k.getContext('2d'); g.drawImage(b, 0, 0);
      const d = g.getImageData(0, 0, b.width, 70).data; let red = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i+1] < 100) red++; return [b.width, b.height, red]; }""")
    ok('fresh: a mark on the frame is saved there in its own colour, at the size shown', info.replace(' ', '').startswith(f'{got[0]}×{got[1]}') and got[0] > 1280 and got[2] > 500, f'{info} {got}')
    ok('fresh edit no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # Compare: an error window over a table. Batch from Collect. Moving a picture an incident uses
    p, errs = await page_for(b, hash='#collect')
    table = "for (let i = 0; i < 8; i++) { g.fillText('Order 1024' + i, 60, 80 + i * 50); g.fillText('2026-12-0' + (i + 1), 380, 80 + i * 50); g.fillText('Shipped', 700, 80 + i * 50); }"
    await p.evaluate(ADD, table)
    await p.evaluate(ADD, table + "g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 40; g.fillStyle = '#fff'; g.fillRect(250, 150, 400, 220); g.shadowBlur = 0; g.fillStyle = '#111'; g.fillText('Order could not be saved', 290, 220); g.fillText('Error code 5031', 290, 280);")
    await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(700)
    for i in (3, 4): await p.locator('.card').nth(i).click(modifiers=['Control'])
    await p.click('[data-a="compare"]'); await p.wait_for_function("document.querySelector('.cx-list') && !document.querySelector('.cx-wait')", timeout=60000)
    t = await p.locator('.cx-list').inner_text()
    ok('fresh: a window over a table is new text, the table under it is not changed', 'Order could not be saved' in t and 'Error code 5031' in t and '2026-12' not in t and 'A window opened here' in t, t.replace('\n', ' ')[:400])
    await p.click('[data-v="close"]'); ok('fresh: what Compare read is found by search', await p.evaluate("window.__lib['Case 1'].items.at(-1).text?.includes('5031') ?? false"))
    await p.click('[data-a="batch"]'); await p.wait_for_selector('.bt'); ok('fresh: Batch takes the picked pictures', '2 pictures' in await p.locator('.bt-count').inner_text())
    await p.click('[data-a="collect"]'); await p.wait_for_selector('.dlg'); await p.click('.dlg [data-v="all"]'); await p.wait_for_timeout(300); ok('fresh: and more from a collection, each once', '5 pictures' in await p.locator('.bt-count').inner_text())
    await p.click('input[value="collection"]'); await p.click('[data-a="run"]'); await p.wait_for_function("document.querySelector('.bt-sum')?.textContent.includes('5 done')", timeout=30000)
    await p.evaluate("(() => { const c = window.__lib['Case 1'], i = c.items[0]; c.scenes.Incidents = JSON.stringify({ kind: 'incidents', list: [{ id: 'a1', title: 'Port down', shots: [{ file: i.file, num: i.num, sha: i.sha256 }] }] }); })()")
    await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600)
    if await p.locator('[data-c="Case 1"]').count(): await p.locator('[data-c="Case 1"]').first.click(); await p.wait_for_timeout(500)
    await p.locator('.card').first.click(modifiers=['Control']); await p.click('[data-a="move"]'); await p.wait_for_selector('.dlg')
    ok('fresh: moving a picture an incident uses says so', 'Port down' in await p.locator('.dlg').inner_text(), (await p.locator('.dlg').inner_text())[:200]); await p.keyboard.press('Escape')
    ok('fresh compare no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # an export: every picture is looked at before it leaves
    p, errs = await page_for(b, hash='#collect', before="localStorage.setItem('export.look', '1')")
    await p.click('[data-a="export"]'); await p.uncheck('.dlg [name="priv"]'); await p.click('.dlg [data-v="ok"]'); await p.wait_for_selector('.tu-big'); seen = []
    for _ in range(3): await p.wait_for_timeout(250); seen.append(await p.inner_text('.tu-dlg [data-v="ok"]')); await p.click('.tu-dlg [data-v="ok"]')
    await wait_saved(p); ok('fresh: an export goes past every picture first', seen == ['Next picture', 'Next picture', 'Export'] and len(await saved(p)) == 1, str(seen)); await p.context.close()
    # review: a label whose value is covered does not take the next line for it; a user name in a path is private
    p, errs = await page_for(b, hash='#collect')
    await p.evaluate(ADD, "g.font = '18px Consolas, monospace'; ['PS C:\\\\Users\\\\maria> ./sync.ps1', 'Token: ghp_x8Kd93mZgLOaTn57RrVw21lQ', 'ERROR after 30 s', 'Giving up'].forEach((t, i) => g.fillText(t, 40, 60 + i * 26));")
    await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(700)
    await p.locator('.card').nth(3).click(modifiers=['Control']); await p.click('[data-a="incident"]'); await p.wait_for_timeout(500)
    if await p.locator('.dlg').count(): await p.keyboard.type('Sync'); await p.keyboard.press('Enter')
    await p.wait_for_selector('.in'); await p.fill('[data-k="at"]', '09:14'); await p.click('[data-a="share"]'); await p.wait_for_selector('[data-a="ok"]', timeout=60000)
    t = await p.locator('.sh aside').inner_text(); await p.wait_for_timeout(400); await p.click('[data-a="ok"]'); await p.wait_for_function("document.querySelector('.sh-out') || document.querySelector('.toast.bad')", timeout=60000)
    ok('fresh: the user name in a path is covered', 'maria' in t.lower() and 'users' not in t.lower(), t[:200])
    ok('fresh: the last look does not cover the error', await p.locator('.sh-out').count() == 1 and 'Happened 09:14' in await p.locator('.sh-out').inner_text(), (await p.locator('.sh').inner_text())[:300])
    ok('fresh review no errors', not errs, '; '.join(errs)[:300]); await p.context.close()
    # the capture page: a key again keeps its tool, arrows stay in an open menu
    p, errs = await page_for(b, view='overlay&m=0')
    await p.mouse.move(200, 150); await p.mouse.down(); await p.mouse.move(900, 600, steps=5); await p.mouse.up(); await p.wait_for_timeout(200)
    await p.keyboard.press('t'); await p.keyboard.press('t'); ok("fresh: a tool's key again keeps it", await p.get_attribute('[data-tool="text"]', 'aria-pressed') == 'true')
    ok('fresh capture no errors', not errs, '; '.join(errs)[:300]); await p.context.close()


async def hunt(b):
    # Draw: Tab and Esc can leave the drawing
    p, errs = await page_for(b, hash='#draw')
    bb = await p.locator('.dw-svg').bounding_box()
    for dx in (0, 250):
        await p.click('[data-t="box"]'); await p.mouse.move(bb['x'] + 100 + dx, bb['y'] + 100); await p.mouse.down()
        await p.mouse.move(bb['x'] + 200 + dx, bb['y'] + 180, steps=4); await p.mouse.up()
        await p.wait_for_selector('.dw-type'); await p.keyboard.press('Escape'); await p.wait_for_timeout(150)
    await p.focus('.dw-svg'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.focus('.dw-svg')
    seen = []
    for _ in range(3): await p.keyboard.press('Tab'); seen.append(await p.evaluate(ACT))
    ok('draw: Tab walks the items, then leaves', 'dw-svg' in seen[0] and 'dw-svg' in seen[1] and 'dw-svg' not in seen[2], str(seen))
    await p.focus('.dw-svg')
    for _ in range(3): await p.keyboard.press('Shift+Tab')
    ok('draw: Shift+Tab leaves before the first', 'dw-svg' not in await p.evaluate(ACT))
    ok('draw keys no errors', not errs, '; '.join(errs)[:300])
    await p.context.close()

    # Story: nothing under the props panel on a small screen or at 200%
    for vp, dsf in [((800, 600), 1), ((640, 430), 2)]:
        ctx = await b.new_context(user_agent=WINDOWS, viewport={'width': vp[0], 'height': vp[1]}, device_scale_factor=dsf)
        p = await ctx.new_page(); await p.add_init_script(MOCK); await p.goto(f'{URL}?view=studio#story'); await p.wait_for_timeout(900)
        r = await p.evaluate("(() => { const q = s => document.querySelector(s).getBoundingClientRect(); return { st: q('.sy-stage'), pr: q('.sy-props').left, md: q('.sy-modes').right, doc: document.documentElement.scrollWidth } })()")
        ok(f'story {vp[0]}x{vp[1]} at {dsf}x: nothing under the props', r['st']['right'] <= r['pr'] + 1 and r['md'] <= r['pr'] + 1 and r['doc'] <= vp[0] and r['st']['width'] > 100, str(r)[:200])
        await ctx.close()

    # Collect: focus stays put, toasts are announced, a slow action does not pull you back
    p, errs = await page_for(b, hash='#collect')
    await p.click('[data-a="scatter"]'); await p.wait_for_timeout(500)
    ok('collect: focus stays on Scatter', (await p.evaluate(ACT)).startswith('BUTTON|scatter'), await p.evaluate(ACT))
    await p.click('[data-a="steps"]'); await p.wait_for_timeout(500)
    ok('collect: focus stays on Steps', (await p.evaluate(ACT)).startswith('BUTTON|steps'), await p.evaluate(ACT))
    ok('toast: announced', await p.evaluate("[...document.querySelectorAll('.toast')].every(t => ['status', 'alert'].includes(t.getAttribute('role')))"))
    await p.evaluate("window.__delay = { set_steps: 400 }")
    await p.click('[data-a="steps"]', click_count=2); await p.wait_for_timeout(1500)
    st = await p.evaluate("window.__TAURI_INTERNALS__.invoke('get_settings').then(s => s.steps)")
    shown = await p.evaluate("document.querySelector('[data-a=\"steps\"]').getAttribute('aria-pressed')")
    ok('collect: double-clicked Steps matches what is shown', str(st).lower() == shown, f'{st} {shown}')
    await p.evaluate("window.__delay = { lib_stitch: 1500 }")
    await p.locator('.card').first.focus(); await p.keyboard.press('Control+a'); await p.wait_for_timeout(200)
    await p.click('[data-a="stitch"]'); await p.wait_for_timeout(200); await p.click('.side [data-p="draw"]'); await p.wait_for_timeout(2500)
    ok('collect: a slow action does not pull you back', (await p.evaluate('location.hash')).startswith('#draw'))
    ok('collect hunt no errors', not errs, '; '.join(errs)[:300])
    await p.context.close()

    # Draw on a picture: Ctrl+S saves the picture; a triple Save writes once
    for ev in (False, True):
        p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600)
        if not await p.locator('[data-mode="draw"]').count():
            ok('draw on picture: page has Draw', False); await p.context.close(); continue
        await p.evaluate(f"window.__lib['Case 1'].evidence = {'true' if ev else 'false'}; window.__delay = {{ lib_replace: 600 }}")
        await p.click('[data-mode="draw"]'); await p.wait_for_timeout(1500)
        bb = await p.locator('.dw-svg').bounding_box()
        await p.click('[data-t="box"]'); await p.mouse.move(bb['x'] + 100, bb['y'] + 100); await p.mouse.down()
        await p.mouse.move(bb['x'] + 200, bb['y'] + 180, steps=4); await p.mouse.up(); await p.wait_for_timeout(300)
        if await p.locator('.dlg').count(): await p.keyboard.press('Escape'); await p.wait_for_timeout(150)
        before = await p.evaluate("window.__lib['Case 1'].items.length")
        if ev: await p.click('.dw-top [data-a="save"]', click_count=3)
        else: await p.focus('.dw-svg'); await p.keyboard.press('Control+s')
        await p.wait_for_timeout(2500)
        if await p.locator('.dlg button.primary').count(): await p.click('.dlg button.primary'); await p.wait_for_timeout(1500)
        n = await p.evaluate("window.__calls.filter(c => c === 'lib_replace').length")
        names = await p.evaluate("window.__lib['Case 1'].items.map(i => i.label || i.file)")
        ok(f'draw on picture: {"triple Save" if ev else "Ctrl+S"} saves the picture once', n == 1 and not any('Drawing' == x for x in names), f'{n} {before} {names}')
        ok(f'draw on picture save no errors (evidence={ev})', not errs, '; '.join(errs)[:300])
        await p.context.close()

    # Overlay: the menu follows its button and the bar does not move
    p, errs = await page_for(b, view='overlay&m=0')
    await p.keyboard.press('Enter'); await p.wait_for_timeout(400)
    if await p.locator('[data-menu="color"]').count():
        before = await p.evaluate("(() => { const r = document.querySelector('.ov-side').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()")
        await p.click('[data-menu="color"]'); await p.wait_for_timeout(200)
        r = await p.evaluate("""(() => { const b = document.querySelector('[data-menu="color"]'); const t = document.querySelector('.ov-side').getBoundingClientRect();
          return { next: b.nextElementSibling?.className || '', exp: b.getAttribute('aria-expanded'), bar: [t.x, t.y, t.width, t.height] } })()""")
        ok('overlay: menu follows its button', 'ov-menu' in r['next'] and r['exp'] == 'true', str(r))
        ok('overlay: bar unchanged when the menu opens', r['bar'] == before, f"{before} {r['bar']}")
    ok('overlay hunt no errors', not errs, '; '.join(errs)[:300])
    await p.context.close()

    # In the middle of a stroke, keys wait: undo and Save would leave the rest of it out
    p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(800)
    await p.keyboard.press('p'); bb = await p.locator('canvas').first.bounding_box(); x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 40, y, steps=4)
    for k in ('Control+s', 'e', 'Control+z'): await p.keyboard.press(k)
    await p.mouse.move(x + 90, y, steps=4); await p.mouse.up(); await p.wait_for_timeout(200)
    n = await p.evaluate("window.__calls.filter(c => c === 'lib_replace').length")
    await p.keyboard.press('Control+s'); await p.wait_for_timeout(1800)
    ok('edit: a stroke is whole, and then saved', n == 0 and await p.evaluate("window.__calls.filter(c => c === 'lib_replace').length") == 1, str(n))
    # the first arrow key opens a menu, it does not already turn the picture
    await p.evaluate("window.__opened = 0; HTMLSelectElement.prototype.showPicker = () => { window.__opened++; }; 0")
    await p.focus('[data-a="transform"]'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('F5'); await p.wait_for_timeout(500)
    ok('edit: an arrow opens Rotate and size, F5 does nothing', await p.evaluate("[window.__opened, document.querySelector('[data-a=\"transform\"]').value]") == [1, ''])
    ok('edit stroke no errors', not errs, '; '.join(errs)[:300]); await p.context.close()

    # A double-click on Delete takes one; a card dropped on the one after it goes there
    p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
    order = "[...document.querySelectorAll('.card')].map(c => c.dataset.f)"
    f = await p.evaluate(order)
    await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, was = i.invoke; i.invoke = (c, a, o) => { if (c === 'lib_reorder') window.__order = a.files; return was(c, a, o); }; })()")
    await p.locator('.card').nth(0).drag_to(p.locator('.card').nth(1)); await p.wait_for_timeout(500)
    got = await p.evaluate('window.__order')
    ok('collect: a card dropped on the next one comes after it', bool(got) and got[:2] == [f[1], f[0]], f'{f} {got}')
    await p.locator('.card').nth(0).click(button='right'); d = await p.locator('.menu [data-m="delete"]').bounding_box()
    for _ in range(2): await p.mouse.click(d['x'] + d['width'] / 2, d['y'] + d['height'] / 2); await p.wait_for_timeout(180)
    await p.wait_for_timeout(500)
    ok('collect: a double-click on Delete takes one', len(await p.evaluate(order)) == len(f) - 1, str(await p.evaluate(order)))
    await p.evaluate("window.__delay = { lib_items: 400 }")
    if await p.locator('[data-a="export"]').count():
        await p.locator('.card').first.click(); await p.dblclick('[data-a="export"]'); await p.wait_for_timeout(1200)
        ok('export: a double-click opens it once', await p.locator('.dlg').count() == 1)
    ok('collect double-click no errors', not errs, '; '.join(errs)[:300]); await p.context.close()

    # Tutorial: typing goes on while the page draws itself again; a double-click on the arrow moves once
    p, errs = await page_for(b, hash='#tutorial'); await p.wait_for_timeout(1500)
    await p.focus('.tu-title'); await p.keyboard.press('End'); await p.keyboard.type(' more')
    await p.evaluate("document.querySelector('[data-a=\"zoom\"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))")
    await p.evaluate("document.querySelector('.tu-title').focus()"); await p.keyboard.press('End'); await p.keyboard.type(' words')
    ok('tutorial: a title being typed stays', (await p.locator('.tu-title').input_value()).endswith(' more words'))
    await p.evaluate("window.__delay = { lib_reorder: 300 }"); n = await p.locator('.tu-step').count(); names = "[...document.querySelectorAll('.tu-step')].map(c => c.dataset.f)"
    was = await p.evaluate(names); await p.locator('.tu-step').nth(n - 2).locator('[data-a="down"]').dblclick(); await p.wait_for_timeout(900)
    ok('tutorial: a double-click on the arrow moves once', await p.evaluate(names) == [*was[:-2], was[-1], was[-2]], str(was))
    ok('tutorial hunt no errors', not errs, '; '.join(errs)[:300]); await p.context.close()

    # CLI to picture: a very long line goes on below; one that can't be saved keeps its text
    p, errs = await page_for(b); await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, was = i.invoke; i.invoke = (c, a, o) => { if (c === 'lib_save_named') { window.__png = [...new Uint8Array(a.buffer ?? a).slice(16, 24)]; if (window.__fail) return Promise.reject('disk full'); } return was(c, a, o); }; })()")
    await p.evaluate("window.__fail = true"); await p.click('[data-a="cli"]'); await p.fill('.dlg textarea', '$ show ' + 'x' * 1200); await p.click('.dlg button.primary'); await p.wait_for_timeout(900)
    v = await p.evaluate("[document.querySelector('.dlg textarea')?.value.length, window.__png]"); w, h = (int.from_bytes(bytes(v[1][i:i + 4]), 'big') for i in (0, 4)) if v[1] else (0, 0)
    ok('CLI: long lines go on, and a failed save keeps the text', v[0] == 1207 and w <= 4000 and h > 34 + 56 + 2 * 21, str([v[0], w, h]))
    await p.context.close()

async def memory(b):
    # Every page opened and left again and again: what it made is gone, or a long day in Studio fills the memory
    spy = '''(() => { const U = URL, make = U.createObjectURL, drop = U.revokeObjectURL, urls = new Set(); let pics = 0; const cib = window.createImageBitmap;
      U.createObjectURL = b => { const u = make.call(U, b); urls.add(u); return u; }; U.revokeObjectURL = u => { urls.delete(u); drop.call(U, u); };
      window.createImageBitmap = async (...a) => { const p = await cib(...a), close = p.close.bind(p); pics++; let open = true; p.close = () => { if (open) { open = false; pics--; } close(); }; return p; };
      window.__held = () => [urls.size, pics]; })()'''
    pages = {'collect': 'collect', 'edit': 'edit/Case 1/ss1.png', 'draw': 'draw', 'story': 'story', 'tutorial': 'tutorial', 'batch': 'batch', 'automate': 'automate', 'settings': 'settings', 'incident': 'incident', 'ask': 'ask'}
    async def one(name, route):
        p, errs = await page_for(b, hash='#home', before=spy); cdp = await p.context.new_cdp_session(p); await cdp.send('Performance.enable'); seen, got = '', []
        for i in range(12):
            await p.evaluate("r => window.__emit('route', r)", route); await p.wait_for_timeout(700)
            if i == 3: seen = await p.evaluate('location.hash')
            await p.evaluate("window.__emit('route', 'home')"); await p.wait_for_timeout(300)
            if i in (5, 11):
                await p.wait_for_timeout(700)
                for _ in range(3): await cdp.send('HeapProfiler.collectGarbage')
                m = {x['name']: x['value'] for x in (await cdp.send('Performance.getMetrics'))['metrics']}
                got.append((m['JSHeapUsedSize'] / 1e6, m['Nodes'], m['JSEventListeners'], *await p.evaluate('window.__held()')))
        x, y = got
        ok(f'memory: {name} leaves nothing behind', seen.startswith('#' + name) and y[1] <= x[1] + 30 and y[2] <= x[2] + 2 and y[3] <= x[3] and y[4] <= x[4] and y[0] < x[0] + 0.6 and not errs, f'{seen} {got} {errs[:1]}')
        await p.context.close()
    todo = list(pages.items())
    while todo: await asyncio.gather(*(one(n, r) for n, r in todo[:4])); todo = todo[4:]

async def main():
    global SRV
    srv = SRV = ensure_preview()
    async with async_playwright() as pw:
        chrome = os.environ.get('CHROME') or next((c for c in ['/usr/bin/google-chrome', r'C:\Program Files\Google\Chrome\Application\chrome.exe'] if os.path.exists(c)), None)
        b = await pw.chromium.launch(executable_path=chrome, args=['--no-sandbox', '--enable-unsafe-swiftshader'])
        which = sys.argv[1:] or ['home', 'collect', 'export', 'edit', 'draw', 'story', 'overlay', 'automate', 'settings', 'more', 'video', 'keys', 'photo', 'adjust', 'tutorial', 'hunt', 'viewer', 'batch', 'quick', 'note', 'incident', 'ask', 'daily', 'livedraw', 'saving', 'covers', 'closing', 'memory', 'tidy', 'fresh', 'linux']
        if 'home' in which:
            p, errs = await page_for(b)
            ok('home renders tiles', await p.locator('.tile').count() >= 10)
            ok('home no errors', not errs, '; '.join(errs)[:300])
            await p.screenshot(path=TMP + 'scenebrick-ui-home.png')
        if 'collect' in which:
            p, errs = await page_for(b, hash='#collect')
            await p.wait_for_timeout(600)
            ok('collect shows 3 cards', await p.locator('.card').count() == 3)
            await p.locator('.card').nth(0).click(); await p.locator('.card').nth(1).click(modifiers=['Control'])
            ok('compare enabled with 2', await p.locator('[data-a="compare"]').is_enabled())
            await p.locator('[data-a="compare"]').click(); await p.wait_for_timeout(1200)
            ok('compare viewer opens', await p.locator('.viewer').count() == 1)
            await p.locator('[data-v="close"]').click()
            await p.fill('.find', 'ss2'); await p.wait_for_timeout(200)
            vis = await p.evaluate("[...document.querySelectorAll('.card')].filter(c=>!c.hidden).length")
            ok('search filters by name', vis == 1, str(vis))
            await p.locator('[data-a="export"]').click(); await p.wait_for_timeout(300)
            await p.select_option('select[name="fmt"]', 'md'); await p.locator('.dlg button[data-v="ok"]').click(); await saved_soon(p)
            z = await p.evaluate("Array.from(window.__saved.at(-1).bytes)")
            names = zipfile.ZipFile(io.BytesIO(bytes(z))).namelist()
            ok('export takes only what the search shows', len([n for n in names if n.startswith('images/')]) == 1, str(names))
            await p.fill('.find', '')
            await p.screenshot(path=TMP + 'scenebrick-ui-collect.png')
            ok('collect no errors', not errs, '; '.join(errs)[:400])
            # a picture dropped on a card joins the collection and does not reorder anything
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(600)
            order = await p.evaluate("window.__lib['Case 1'].items.map(i => i.file).join()")
            await drop(p, '.card', ['phone.png'])
            await p.wait_for_timeout(600)
            ok('collect: dropped picture is added', await p.locator('.card').count() == 4, str(await p.locator('.card').count()))
            ok('collect: drop keeps the order', (await p.evaluate("window.__lib['Case 1'].items.map(i => i.file).join()")).startswith(order))
            ok('collect drop no errors', not errs, '; '.join(errs)[:300])
            # one click on "Creative" must not make every picture a protected original: it asks first
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(600)
            await p.select_option('[data-more]', 'evidence'); await p.wait_for_timeout(300)
            ok('evidence asks first', await p.locator('.dlg').count() == 1)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(300)
            ok('cancel keeps it creative', 'lib_set_evidence' not in await p.evaluate("window.__calls"))
            # the viewer's arrows walk only the pictures the search shows
            await p.fill('.find', 'ss3'); await p.wait_for_timeout(200)
            await p.locator('.card:not([hidden])').first.dblclick(); await p.wait_for_timeout(700)
            await p.keyboard.press('ArrowLeft'); await p.wait_for_timeout(500)
            ok('viewer stays within the search', 'ss3' in (await p.locator('.viewer b').first.text_content() or ''))
            await p.keyboard.press('Escape'); await p.wait_for_timeout(300)
            ok('collect safety no errors', not errs, '; '.join(errs)[:300])
        if 'closing' in which:
            # the window's X keeps what is being typed; a page left behind by a new capture has the newest captions
            async def open_first(p):
                await p.locator('.card[data-f="ss1.png"]').dblclick(); await p.wait_for_selector('.viewer textarea', timeout=5000)
            cap = "window.__lib['Case 1'].items.find(i => i.file === 'ss1.png').caption"
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500); await open_first(p)
            await p.fill('.viewer textarea', ''); await p.locator('.viewer textarea').press_sequentially('Typed last'); await p.evaluate("window.__closing = []; window.__delay = { lib_caption: 400 }; window.__emit('closing')"); await p.wait_for_timeout(200)
            early = await p.evaluate('window.__closing'); await p.wait_for_function('window.__closing.length', timeout=5000)
            ok('X keeps a caption being typed, and waits for it', early == [] and await p.evaluate(cap) == 'Typed last' and await p.evaluate('window.__closing') == [True], str((early, await p.evaluate(cap))))
            p, errs = await page_for(b, hash='#collect', before="(() => { const i = window.__TAURI_INTERNALS__, o = i.invoke; i.invoke = async (c, a, h) => { const r = await o(c, a, h); return c === 'lib_items' ? structuredClone(r) : r; }; })()")
            await p.wait_for_timeout(500); await open_first(p)
            await p.fill('.viewer textarea', 'Newest'); await p.evaluate("window.__emit('library-changed', 'Case 1')"); await p.wait_for_timeout(600)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(500); await p.select_option('[data-more]', 'pack'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_function('window.__saved?.length', timeout=20000)
            z = zipfile.ZipFile(io.BytesIO(bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)"))))
            ok('a project has the caption that was just typed', [i['caption'] for i in json.loads(z.read('collection.json'))['items'] if i['file'] == 'ss1.png'] == ['Newest'])
            # Batch: blacking out works wherever it stands, and what is covered is not in a name either
            p, errs = await page_for(b, hash='#batch'); await p.wait_for_timeout(300)
            await p.evaluate("""async () => { const c = new OffscreenCanvas(900, 300), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 300); g.fillStyle = '#111'; g.font = '34px Arial';
              g.fillText('Mail anna.lopez@example.com', 40, 90); g.fillText('Host 10.20.30.40', 40, 180);
              const f = new File([await c.convertToBlob({ type: 'image/png' })], 'anna.lopez@example.com.png'), d = new DataTransfer(); d.items.add(f);
              document.querySelector('.bt').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); window.__pickDir = '/out'; }""")
            await p.wait_for_timeout(300); await p.select_option('[data-a="add"]', 'rotate'); await p.select_option('[data-a="add"]', 'private'); await p.locator('[data-a="dir"]').click(); await p.wait_for_timeout(200)
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('window.__batch?.length', timeout=60000); await p.wait_for_timeout(200)
            r = await p.evaluate("""async () => { const x = window.__batch[0], b = await createImageBitmap(new Blob([x.bytes])), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
              const d = g.getImageData(0, 0, b.width, b.height).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 60) dark++; return { name: x.name, turned: b.height > b.width, dark, said: [...document.querySelectorAll('.toast')].map(t => t.textContent).join() }; }""")
            ok('batch blacks out before it turns the picture', r['turned'] and r['dark'] > 12000 and '2 private details' in r['said'], str(r))
            ok('batch: a covered address is not in the name', 'anna' not in r['name'], r['name'])
            # a recipe: one finished picture deleted meanwhile does not cost the others their captions
            p, errs = await page_for(b, hash='#automate'); await p.wait_for_timeout(500)
            got = await p.evaluate("""async () => { const c = window.__lib['Case 1']; c.items.forEach((i, n) => { i.caption = 'Cap ' + n; });
              const i = window.__TAURI_INTERNALS__, o = i.invoke; let first = true; i.invoke = async (a, b, h) => { if (a === 'lib_caption' && b.collection !== 'Case 1' && first) { first = false; throw 'gone'; } return o(a, b, h); }; return c.items.length; }""")
            await p.evaluate("(() => { const s = [...document.querySelectorAll('[data-id]')].map(x => x.dataset.id); window.__ids = s; })()")
            await p.locator('[data-a="new"]').first.click(); await p.wait_for_selector('.dlg [name="output"]'); await p.fill('.dlg [name="name"]', 'Copy'); await p.select_option('.dlg [name="output"]', 'collection'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(500)
            await p.evaluate("(() => { const x = [...document.querySelectorAll('[data-id]')].find(x => !window.__ids.includes(x.dataset.id)); x.querySelector('[data-a=run]').click(); })()"); await p.wait_for_function("Object.keys(window.__lib).some(k => k.includes('(Copy)'))", timeout=20000); await p.wait_for_timeout(2500)
            caps = await p.evaluate("Object.entries(window.__lib).find(([k]) => k.includes('(Copy)'))[1].items.map(i => i.caption)")
            ok('one failed caption does not lose the others', len(caps) == got and all(caps) and got > 2, str(caps))
            # copying with nothing moving on the page does not wait for the browser to be idle
            for how in ('Control+c', 'dbl'):
                p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(1500)
                await p.mouse.move(200, 200); await p.mouse.down(); await p.mouse.move(700, 500, steps=4); await p.mouse.up(); await p.wait_for_timeout(700)
                await p.evaluate("""() => { const i = window.__TAURI_INTERNALS__, o = i.invoke; i.invoke = (c, a, h) => { if (c === 'capture_finish') window.__took = performance.now() - window.__t0; return o(c, a, h); };
                  for (const e of ['keydown', 'dblclick']) addEventListener(e, () => { window.__t0 = performance.now(); }, true); }""")
                if how == 'dbl': await p.mouse.dblclick(450, 350)
                else: await p.keyboard.press(how)
                await p.wait_for_function('window.__took', timeout=15000); ms = await p.evaluate('window.__took')
                ok(f'copy is made at once ({how})', ms < 600, f'{ms:.0f} ms')
                ok(f'copy no errors ({how})', not errs, '; '.join(errs)[:300])
            # the mouse comes up further on than its last move said: that last piece counts, for the area and for a black-out
            spy = """() => { const i = window.__TAURI_INTERNALS__, o = i.invoke; window.__fin = []; i.invoke = (c, a, h) => { if (c === 'capture_finish') window.__fin.push({ region: h?.headers?.['x-region'] ?? '', bytes: a }); return o(c, a, h); }; }"""
            fast = """([from, to, move]) => { const cv = document.querySelector('.ov-canvas'), ev = (t, p, b) => (t === 'mousedown' ? cv : window).dispatchEvent(new MouseEvent(t, { clientX: p[0], clientY: p[1], button: 0, buttons: b, bubbles: true }));
              ev('mousemove', from, 0); ev('mousedown', from, 1); if (move) ev('mousemove', move, 1); ev('mouseup', to, 0); }"""
            size = lambda p: p.evaluate("document.querySelector('.ov-size').textContent")
            for move in (None, [730, 640]):
                p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(1200); await p.evaluate(spy)
                await p.evaluate(fast, [[100, 100], [800, 700], move]); await p.wait_for_timeout(300)
                got = await size(p); ok(f'a quick drag takes the whole area ({"one" if move else "no"} move)', got == '800 × 686', got)
            # keys pressed while the picture is made change nothing: it and what is said about it stay the same
            await p.evaluate("""() => { const o = OffscreenCanvas.prototype.transferToImageBitmap; OffscreenCanvas.prototype.transferToImageBitmap = function () { setTimeout(() => { for (const key of ['ArrowRight', 'x']) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); }, 0); return o.call(this); };
              const P = Worker.prototype, pm = P.postMessage; P.postMessage = function (...a) { setTimeout(() => pm.apply(this, a), 150); }; }""")
            await p.keyboard.press('Control+c'); await p.wait_for_function('window.__fin.length', timeout=8000)
            ok('a key pressed while it is saved does not move the area', (await p.evaluate('window.__fin[0].region')).startswith('114,114,'), await p.evaluate('window.__fin[0].region'))
            # Batch: a password found in the last picture is not in the first one's name
            p, errs = await page_for(b, hash='#batch'); await p.wait_for_timeout(300)
            await p.evaluate("""async () => { const pic = async (t, name) => { const c = new OffscreenCanvas(900, 200), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 200); g.fillStyle = '#111'; g.font = '34px Arial'; g.fillText(t, 40, 90); return new File([await c.convertToBlob({ type: 'image/png' })], name); };
              const d = new DataTransfer(); d.items.add(await pic('Nothing here', 'violetriver.png')); d.items.add(await pic('password: violetriver', 'two.png'));
              document.querySelector('.bt').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); window.__pickDir = '/out'; }""")
            await p.wait_for_timeout(300); await p.select_option('[data-a="add"]', 'private'); await p.locator('[data-a="dir"]').click(); await p.wait_for_timeout(200)
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('window.__batch?.length >= 2', timeout=60000)
            names = await p.evaluate("window.__batch.map(x => x.name)"); ok('batch: a password found later is not in an earlier name', 'violet' not in names[0] and names[1].startswith('two'), str(names))
            # Escape pressed before a dialog has the focus closes it; the page behind does not get the key
            p, errs = await page_for(b, hash='#batch'); await p.wait_for_timeout(300)
            left = await p.evaluate("""() => { document.querySelector('[data-a="keep"]').click(); let behind = 0; document.addEventListener('keydown', () => behind++, { once: true }); const was = document.querySelectorAll('.dlg').length;
              document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return [was, document.querySelectorAll('.dlg').length, behind]; }""")
            ok('Escape right after a dialog opens closes it', left == [1, 0, 0], str(left))
        if 'covers' in which:
            # a cover drawn on a screenshot stays on what it hides: through a new frame, undo, and every way out
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(1000)
            async def mode(at, to): await p.locator(f'.{at}-top [data-mode="{to}"]').click(); await p.wait_for_timeout(1200)
            where = """() => { const g = i => document.querySelector(`.dw-items [data-item="${i}"]`)?.getBBox(), a = g('DP:base');
              const id = [...document.querySelectorAll('.dw-items [data-item]')].map(x => x.dataset.item).find(x => x !== 'DP:base'), c = id && g(id); return c ? [c.x - a.x, c.y - a.y, a.width, a.height, c.width, c.height] : null; }"""
            await mode('ed', 'draw')
            bb = await p.locator('.dw-items [data-item="DP:base"]').bounding_box()
            await p.click('[data-t="box"]'); await p.mouse.move(bb['x'] + bb['width'] * .3, bb['y'] + bb['height'] * .3); await p.mouse.down()
            await p.mouse.move(bb['x'] + bb['width'] * .5, bb['y'] + bb['height'] * .5, steps=5); await p.mouse.up(); await p.wait_for_timeout(300)
            if await p.locator('.dlg').count(): await p.keyboard.press('Escape'); await p.wait_for_timeout(200)
            w0 = await p.evaluate(where)
            await mode('dw', 'edit'); await p.locator('[data-a="auto"]').click(); await p.wait_for_timeout(700)
            await mode('ed', 'draw'); w1 = await p.evaluate(where)
            dx, dy = (w1[2] - w0[2]) / 2, (w1[3] - w0[3]) / 2
            ok('a frame moves a cover with the picture', dx > 5 and abs(w1[0] - w0[0] - dx) < 1.5 and abs(w1[1] - w0[1] - dy) < 1.5, f'{w0} {w1}')
            await p.locator('.dw-svg').focus() if await p.locator('.dw-svg[tabindex]').count() else None
            await p.locator('[data-a="undo"]').click(); await p.wait_for_timeout(200); gone = await p.evaluate(where)
            await p.locator('[data-a="redo"]').click(); await p.wait_for_timeout(200); w2 = await p.evaluate(where)
            ok('undo and redo keep it there', gone is None and w2 and abs(w2[0] - w1[0]) < 1 and abs(w2[1] - w1[1]) < 1, f'{gone} {w2}')
            await p.select_option('.dw-top select[data-a="export"]', 'svg'); await p.wait_for_function('window.__saved?.length', timeout=15000)
            t = await p.evaluate("new TextDecoder().decode(window.__saved.at(-1).bytes)")
            ok('an SVG of a screenshot is one flat picture', t.count('<image') == 1 and '<rect' not in t and '<g' not in t, t[:200])
            await mode('dw', 'edit'); was = await p.evaluate("window.__lib['Case 1'].items[0].sha256")
            await p.locator('.ed-top [data-a="save"]').click(); await p.wait_for_function("was => window.__lib['Case 1'].items[0].sha256 !== was", arg=was, timeout=20000)
            px = await p.evaluate("""async w => { const c = window.__lib['Case 1'], it = c.items[0], b = await createImageBitmap(new Blob([c.files[it.file]])); const o = new OffscreenCanvas(b.width, b.height), g = o.getContext('2d'); g.drawImage(b, 0, 0);
              const k = b.width / w[2], x0 = (w[0] + 8) * k, y0 = (w[1] + 8) * k, d = g.getImageData(x0, y0, (w[4] - 16) * k, (w[5] - 16) * k).data; let off = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) off++; return [off, d.length / 4]; }""", w1)
            ok('the saved picture is covered exactly there', px[1] > 1000 and px[0] == 0, str(px))
            ok('covers no errors', not errs, '; '.join(errs)[:300])
            # a drawing brought back after a crash is not saved yet: leaving asks
            p, errs = await page_for(b, hash='#home', before="""(() => { const r = window.__recovery; r['draw-old1'] = JSON.stringify({ where: null, page: { boxes: [{ id: 'B', text: 'kept', shape: 'box', x: 100, y: 100, w: 90, h: 40 }] } }); r['story-old1'] = '{}';
              const i = window.__TAURI_INTERNALS__, o = i.invoke; i.invoke = (c, a, h) => c === 'recovery_list' ? Promise.resolve([['draw-old1', Date.now()], ['story-old1', Date.now()]]) : o(c, a, h); })()""")
            await p.locator('.dlg [data-v="draw-old1"]').click(); await p.wait_for_timeout(1000)
            ok('the work not opened stays put aside', sorted(await p.evaluate("Object.keys(window.__recovery)")) == ['draw', 'story-old1'])
            back = await p.locator('.dw-items [data-item="B"]').count()
            await p.click('.side [data-p="home"]'); await p.wait_for_timeout(400)
            ok('a recovered drawing asks before it is left', back == 1 and await p.locator('.dlg').count() == 1, str(back))
            ok('recovery no errors', not errs, '; '.join(errs)[:300])
        if 'saving' in which:
            # a new drawing never takes the place of another, also when only Windows sees the names as the same
            p, errs = await page_for(b, hash='#draw'); await p.wait_for_timeout(500)
            await p.evaluate("window.__lib['Case 1'].scenes['Network Map'] = 'mine'")
            async def shape():
                bb = await p.locator('.dw-svg').bounding_box()
                await p.click('[data-t="box"]'); await p.mouse.move(bb['x'] + 100, bb['y'] + 100); await p.mouse.down()
                await p.mouse.move(bb['x'] + 200, bb['y'] + 180, steps=4); await p.mouse.up(); await p.wait_for_timeout(200)
                if await p.locator('.dlg').count(): await p.keyboard.press('Escape'); await p.wait_for_timeout(150)
            async def save_as(name):
                await p.click('.dw-top [data-a="save"]'); await p.wait_for_selector('.dlg input'); await p.fill('.dlg input', name); await p.locator('.dlg button.primary').click(); await p.wait_for_timeout(700)
            await shape()
            for n in ['Network:Map', 'Network  Map', 'Incidents']: await save_as(n)
            sc = await p.evaluate("window.__lib['Case 1'].scenes")
            ok('a drawing under a taken or kept name is refused', sc == {'Network Map': 'mine'}, str(list(sc)))
            await save_as('Office: plan'); sc = await p.evaluate("Object.keys(window.__lib['Case 1'].scenes)")
            ok('a free name is saved, and shown as the file is called', 'Office plan' in sc and await p.locator('.dw-top b').text_content() == 'Office plan', str(sc))
            await shape(); await p.click('.dw-top [data-a="save"]'); await p.wait_for_timeout(700)
            ok('saving again updates it, without asking', not await p.locator('.dlg').count() and len(await p.evaluate("Object.keys(window.__lib['Case 1'].scenes)")) == 2)
            ok('drawing names no errors', not errs, '; '.join(errs)[:300])
            # a story says its picture is missing each time, until the person exports anyway
            p, errs = await page_for(b, hash='#story'); await p.wait_for_timeout(500)
            await p.locator('[data-a="addpic"]').click(); await p.wait_for_selector('.sy-pick [data-f]'); await p.locator('.dlg [data-v="all"]').click(); await p.wait_for_timeout(500)
            await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, o = i.invoke; i.invoke = (c, a, h) => c === 'lib_read' && a.file === 'ss3.png' && !a.thumb ? Promise.reject('gone') : o(c, a, h); })()")
            seen = []
            for _ in range(2):
                await p.select_option('select[data-a="export"]', 'board'); await p.wait_for_timeout(900)
                seen.append(await p.locator('.dlg').count()); await p.locator('.dlg [data-v=""]').first.click(); await p.wait_for_timeout(300)
            ok('Cancel does not silence the missing picture', seen == [1, 1] and not await saved(p), str(seen))
            # a project file: story, tutorial and clicks come out as they went in
            await p.close()
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.evaluate('''() => { const c = window.__lib['Case 1']; window.__add('Case 1', c.files['ss1.png'], 'Tale');
              c.scenes.Tale = JSON.stringify({ v: 1, kind: 'story', title: 'Tale', scenes: [{ kind: 'picture', ref: { collection: 'Case 1', file: 'ss1.png' } }] });
              c.scenes.Tutorial = JSON.stringify({ kind: 'tutorial', v: 1, title: 'My guide', skip: ['ss2.png'], tried: ['ss1.png'], zoom: false, hide: true }); }''')
            await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600)
            broke = "(() => { const i = window.__TAURI_INTERNALS__, o = window.__o ??= i.invoke; window.__bad = %s; i.invoke = (c, a, h) => c === 'lib_scene_read' && window.__bad && a.label === 'Tale' ? Promise.reject('locked') : o(c, a, h); })()"
            await p.evaluate(broke % 'true')
            await p.select_option('[data-more]', 'pack'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(1200)
            said = await p.locator('.dlg').inner_text() if await p.locator('.dlg').count() else ''
            ok('a story that can not be read is told before the project is saved', 'Tale' in said and not await saved(p), said[:200])
            await p.locator('.dlg [data-v=""]').first.click(); await p.wait_for_timeout(300); await p.evaluate(broke % 'false')
            await p.select_option('[data-more]', 'pack'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_function('window.__saved?.length', timeout=20000)
            await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, o = i.invoke, f = window.__saved.at(-1).bytes; i.invoke = (c, a, h) => c === 'pick' || c === 'plugin:dialog|open' ? Promise.resolve(['/x.scenebrick']) : c === 'read_start_file' ? Promise.resolve(f.buffer.slice(0)) : o(c, a, h); })()")
            await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('[data-a="project"]'); await p.wait_for_function("Object.keys(window.__lib).length > 1 && Object.values(window.__lib).at(-1).scenes.Tutorial", timeout=20000)
            got = await p.evaluate("(() => { const [k, c] = Object.entries(window.__lib).at(-1), t = JSON.parse(c.scenes.Tutorial), r = JSON.parse(c.scenes.Tale).scenes[0].ref; return { own: r.collection === k && k !== 'Case 1', there: c.items.some(i => i.file === r.file), title: t.title, skip: t.skip, zoom: t.zoom, cursor: c.items.find(i => i.file === r.file)?.cursor }; })()")
            ok('a project keeps its story, tutorial and clicks', got == {'own': True, 'there': True, 'title': 'My guide', 'skip': ['ss2.png'], 'zoom': False, 'cursor': [200, 150]}, str(got))
            # captions off, and Preview before PDFBrick
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.evaluate("window.__lib['Case 1'].items[0].caption = 'Internal use only'"); await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600)
            for fmt in ['md', 'docx', 'pptx', 'manifest']:
                n = await p.evaluate('window.__saved.length'); await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', fmt)
                await p.uncheck('.dlg [name="cap"]')
                # a manifest has no pictures, but its captions are cleaned like any other export's
                if fmt == 'manifest': ok('manifest: private info can be taken out', await p.locator('.dlg [name="priv"]').is_enabled())
                else: await p.uncheck('.dlg [name="priv"]')
                await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_function(f'window.__saved.length > {n}', timeout=30000)
                raw = bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)"))
                if raw[:2] == b'PK': z = zipfile.ZipFile(io.BytesIO(raw)); raw = b''.join(z.read(x) for x in z.namelist() if not x.endswith('.png'))
                ok(f'captions off: none in {fmt}', b'Internal use only' not in raw and len(raw) > 100)
                await p.wait_for_timeout(300)
            await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, o = i.invoke; i.invoke = (c, a, h) => c === 'open_in_pdfbrick' ? (window.__brick = true, Promise.resolve()) : o(c, a, h); })()")
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'pdf'); await p.uncheck('.dlg [name="priv"]'); await p.check('.dlg [name="preview"]'); await p.check('.dlg [name="pdfbrick"]')
            await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_selector('.viewer iframe', timeout=30000); first = await p.evaluate('window.__brick')
            await p.locator('.viewer [data-v="1"]').click(); await p.wait_for_timeout(400)
            ok('the preview comes first, then PDFBrick', not first and await p.evaluate('window.__brick'))
            ok('saving no errors', not errs, '; '.join(errs)[:300])
            # Batch into a collection: pictures called ss1 are kept, under a name that is not a capture number
            p, errs = await page_for(b, hash='#batch')
            await p.evaluate("window.__seedFolder().then(() => { const f = window.__folder; for (const k of Object.keys(f)) { f[k.replace('shot ', 'ss')] = f[k]; delete f[k]; } })"); await p.wait_for_timeout(300)
            await p.locator('[data-a="folder"]').click(); await p.wait_for_timeout(300); await p.locator('input[name="to"][value="collection"]').check(); await p.wait_for_timeout(100)
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('document.querySelector(".bt-sum") && !document.querySelector("[data-a=stop]")', timeout=15000)
            names = await p.evaluate("Object.entries(window.__lib).find(([k]) => k.startsWith('Batch'))[1].items.map(i => i.label)")
            ok('batch takes screenshots with capture names', names == ['ss1 (batch)', 'ss2 (batch)', 'ss10 (batch)'] and not errs, str(names) + '; '.join(errs)[:200])
        if 'daily' in which:
            # right after a capture: several areas, a table, a QR code, the text on a pin; then pins and Desk
            qr = '1fc927f/1053a41/175f25d/174e45d/1750f5d/105a241/1fd557f/19400/1a64b76/1986041/1e4c113/8b0b10/be19cb/49f0ed/15d91f5/f91f12/19d77fc/10319/1fd4b5b/104651c/1742dfa/1754a3c/1748435/1051dc8/1fdafe3'
            drawn = """window.__draw = g => { g.fillStyle = '#fff'; g.fillRect(0, 0, 5000, 5000); g.fillStyle = '#16181d'; g.font = '26px Arial';
              [['Port', 'Admin', 'Oper'], ['1/1/1', 'Up', 'Up'], ['1/1/2', 'Up', 'Down']].forEach((r, y) => r.forEach((c, x) => g.fillText(c, 60 + x * 180, 80 + y * 50)));
              g.fillStyle = '#c02040'; g.fillRect(700, 40, 120, 100); g.fillStyle = '#111';
              '%s'.split('/').forEach((h, y) => parseInt(h, 16).toString(2).padStart(25, '0').split('').forEach((b, x) => { if (b === '1') g.fillRect(900 + x * 8, 60 + y * 8, 8, 8); })); }""" % qr
            async def region(p, a, z, shift=False):
                if shift: await p.keyboard.down('Shift')
                await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move(*z, steps=5); await p.mouse.up()
                if shift: await p.keyboard.up('Shift')
            async def more(p, act): await p.locator('[data-menu="more"]').click(); await p.locator(f'.ov-list [data-act="{act}"]').click()
            async def clip(p, wait='!!t'):
                for _ in range(100):
                    t = await p.evaluate("navigator.clipboard.readText().catch(() => '')")
                    if t: return t
                    await p.wait_for_timeout(300)
                return ''
            p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
            k = await p.evaluate('innerWidth / document.querySelector(".ov-canvas").width * (window.devicePixelRatio || 1)')
            z = await p.evaluate("window.__TAURI_INTERNALS__.invoke('capture_info', { m: 0 }).then(i => innerWidth / i.w)")
            at = lambda x, y: (x * z, y * z)
            await region(p, at(40, 40), at(600, 220)); await p.evaluate("navigator.clipboard.writeText('')")
            await more(p, 'table'); t = await clip(p)
            ok('a table is copied with its rows and columns', t.replace('\r', '') == 'Port\tAdmin\tOper\n1/1/1\tUp\tUp\n1/1/2\tUp\tDown', repr(t))
            h = await p.evaluate("navigator.clipboard.read().then(async l => (await (await l[0].getType('text/html')).text()))")
            ok('and pastes as a table', '<table' in h and '1/1/2' in h, h[:200])
            await region(p, at(690, 30), at(830, 150), shift=True); ok('Shift+drag adds an area', (await p.locator('.ov-size').text_content()).startswith(('139', '140', '141')) and await p.locator('.ov-tools:not(.ov-side)').is_visible(), await p.locator('.ov-size').text_content())
            await p.screenshot(path=TMP + 'scenebrick-ui-areas.png')
            await more(p, 'live'); await p.wait_for_timeout(200); ok('a live pin says it takes one area', 'one area' in await toasts(p) and not await saved(p), await toasts(p))
            await p.locator('[data-act="copy"]').click(); await p.wait_for_timeout(900); s = await saved(p)
            from PIL import Image
            im = Image.open(io.BytesIO(bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)")))).convert('RGB')
            ok('both areas come out as one picture, side by side', s[-1]['name'] == 'capture-copy' and abs(im.width - (560 + 12 + 140)) <= 4 and abs(im.height - 180) <= 3 and im.getpixel((560 + 12 + 70, 60)) == (0xc0, 0x20, 0x40), str(im.size))
            ok('no errors with areas', not errs, '; '.join(errs)[:300])
            # Esc and Ctrl+Z step back to the area before, never out of the capture
            p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
            await region(p, at(40, 40), at(600, 220)); size = await p.locator('.ov-size').text_content(); await more(p, 'more-area'); await p.keyboard.press('Escape'); await p.wait_for_timeout(150)
            ok('Esc goes back to the area before', await p.locator('.ov-size').text_content() == size and 'capture_cancel' not in await p.evaluate('window.__calls'), size)
            await region(p, at(690, 30), at(830, 150), shift=True); await p.keyboard.press('Control+z'); await p.wait_for_timeout(150); ok('Ctrl+Z takes the last area back', await p.locator('.ov-size').text_content() == size)
            await more(p, 'pintext'); await p.wait_for_function('window.__pinText', timeout=60000)
            ok('the text goes on a pin and the capture ends', '1/1/2' in await p.evaluate('window.__pinText') and 'capture_cancel' in await p.evaluate('window.__calls'))
            p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
            await region(p, at(880, 40), at(1120, 280)); await more(p, 'qr'); await p.wait_for_selector('.ov-qr', timeout=15000)
            ok('a QR code is shown before it is opened', await p.locator('.ov-qr p').inner_text() == 'https://example.org/a?b=1' and await p.evaluate('window.__link') is None)
            await p.screenshot(path=TMP + 'scenebrick-ui-qr.png'); await p.locator('[data-q="open"]').click(); await p.wait_for_timeout(300); ok('and opened on a press', await p.evaluate('window.__link') == 'https://example.org/a?b=1')
            # a black-out holds in every area that shows the place, on the screen and in what is copied
            px = lambda im, x, y: im.getpixel((round(x), round(y)))
            async def pic_of(p): return Image.open(io.BytesIO(bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)")))).convert('RGB')
            p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
            await region(p, at(690, 30), at(830, 150)); await p.keyboard.press('x'); await region(p, at(705, 45), at(815, 135))
            await region(p, at(640, 20), at(860, 240), shift=True); ok('Shift+drag outside adds an area with a tool still on', (await p.locator('.ov-size').text_content()).startswith(('219', '220', '221')))
            await p.locator('[data-act="copy"]').click(); await p.wait_for_timeout(900); im = await pic_of(p)
            ok('a black-out under a second area is black in both', im.height > 340 and px(im, 70, 60)[0] < 60 and px(im, 120, 132 + 70)[0] < 60 and not any(c == (0xc0, 0x20, 0x40) and n > 5000 for n, c in im.getcolors(1 << 20)), (im.size, px(im, 70, 60), px(im, 120, 202)))
            ok('two areas in one picture are both told of', await p.evaluate("window.__saved.at(-1).headers['x-areas'].split(';').length") == 2)
            # a key pressed with the mouse still down: the black-out on the screen is in the picture too
            for key in ('Control+c', 'Control+s', 'Enter'):
                p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
                await region(p, at(690, 30), at(830, 150)); await p.keyboard.press('x')
                await p.mouse.move(*at(705, 45)); await p.mouse.down(); await p.mouse.move(*at(815, 135), steps=5); await p.keyboard.press(key); await p.wait_for_timeout(900); im = await pic_of(p); await p.mouse.up()
                ok(f'a black-out still being drawn is kept ({key})', px(im, 70, 60)[0] < 60, px(im, 70, 60))
            # moving the selection never moves a black-out off what it hides, with the keys or the mouse
            for how in ('keys', 'mouse'):
                p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
                await region(p, at(640, 20), at(860, 200)); await p.keyboard.press('x'); await region(p, at(695, 35), at(825, 145)); await p.keyboard.press('x')
                if how == 'keys':
                    for _ in range(4): await p.keyboard.press('Shift+ArrowLeft')
                else: await region(p, at(660, 180), at(620, 180))
                await p.keyboard.press('Control+c'); await p.wait_for_function('window.__saved?.length', timeout=15000); im = await pic_of(p)
                ok(f'a black-out stays on the secret when the selection moves ({how})', px(im, 760 - 600, 90 - 20)[0] < 60 and px(im, 760 - 640, 170 - 20)[0] > 60 and not any(c == (0xc0, 0x20, 0x40) and n > 50 for n, c in im.getcolors(1 << 20)), (im.size, px(im, 160, 70)))
            # Ctrl+Z, a drag and Shift+drag while private text is looked for: the areas stay as they are
            secret = "window.__draw = g => { g.fillStyle = '#fff'; g.fillRect(0, 0, 5000, 5000); g.fillStyle = '#111'; g.font = '30px Arial'; g.fillText('password: hunter22', 60, 90); }"
            p, errs = await page_for(b, view='overlay&m=0', before=secret); await p.wait_for_timeout(500)
            await region(p, at(40, 40), at(600, 120)); await region(p, at(40, 300), at(600, 380), shift=True); await more(p, 'private')
            await p.keyboard.press('Control+z'); await region(p, at(700, 300), at(900, 400)); await region(p, at(700, 300), at(900, 400), shift=True)
            await p.wait_for_function("[...document.querySelectorAll('.toast')].some(t => /blacked out|Nothing private/.test(t.textContent))", timeout=60000); t = await toasts(p)
            await p.locator('[data-act="copy"]').click(); await p.wait_for_timeout(900); im = await pic_of(p); dark = sum(n for n, c in im.getcolors(1 << 20) if c == (0x1d, 0x1f, 0x29))
            ok('what is said to be blacked out is, whatever was pressed meanwhile', '1 blacked out' in t and dark > 2000 and abs(im.width - 560) <= 3, (t, dark, im.size))
            # Esc in the middle of a plain drag brings back the area it was replacing
            p, errs = await page_for(b, view='overlay&m=0', before=drawn); await p.wait_for_timeout(500)
            await region(p, at(40, 40), at(600, 220)); await region(p, at(690, 30), at(830, 150), shift=True); size = await p.locator('.ov-size').text_content()
            await p.mouse.move(*at(900, 400)); await p.mouse.down(); await p.mouse.move(*at(1100, 500), steps=5); await p.keyboard.press('Escape'); await p.mouse.up(); await p.wait_for_timeout(150)
            ok('Esc during a drag keeps every area', await p.locator('.ov-size').text_content() == size, (size, await p.locator('.ov-size').text_content()))
            await p.set_viewport_size({'width': 911, 'height': 512}); await p.wait_for_timeout(300); await p.locator('[data-menu="more"]').click(); r = await p.locator('.ov-list').bounding_box(); ok('the menu stays on a small screen', r['y'] >= 0 and r['y'] + r['height'] <= 512, r)
            # pins
            p, errs = await page_for(b, view='pin&id=1', before="window.__pins = [{ id: 1, kind: 'text', text: 'router\\n  port 1/1/2', through: false, group: false }]"); await p.wait_for_timeout(400)
            ok('a text pin shows its text', 'port 1/1/2' in await p.locator('.pin-text').text_content() and await p.locator('.pin-bar').is_visible())
            await p.locator('[data-a="group"]').click(); await p.wait_for_timeout(200); ok('moving together is kept and shown', await p.evaluate('window.__pins[0].group') and await p.locator('[data-a="group"]').get_attribute('aria-pressed') == 'true')
            await p.locator('[data-a="fade"]').click(); ok('and it fades', await p.evaluate("document.querySelector('.pin-text').style.opacity") == '0.7')
            await p.evaluate("getSelection().removeAllRanges()"); await p.locator('[data-a="copy"]').click(); await p.wait_for_timeout(200); ok('its text is copied', 'port 1/1/2' in await p.evaluate('navigator.clipboard.readText()'))
            await p.locator('[data-a="through"]').click(); await p.wait_for_timeout(200); await p.mouse.move(5, 300)
            btns = await p.evaluate("[...document.querySelectorAll('.pin-bar button')].map(e => { const r = e.getBoundingClientRect(); return [e.dataset.a, innerWidth - r.left <= 70 && r.bottom <= 38 && r.width > 20] })")
            ok('letting clicks through, a pin keeps its X in the corner that takes them', btns == [['through', True], ['close', True]] and await p.locator('.pin-bar').evaluate('e => getComputedStyle(e).opacity') == '1', str(btns))
            await p.locator('[data-a="through"]').click(); await p.wait_for_timeout(200)
            await p.screenshot(path=TMP + 'scenebrick-ui-pin.png', clip={'x': 0, 'y': 0, 'width': 420, 'height': 200}); ok('no errors on a pin', not errs, '; '.join(errs)[:300])
            # Desk
            p, errs = await page_for(b, view='desk', before="window.__pins = [{ id: 1, kind: 'picture', text: '', through: true, group: false }, { id: 2, kind: 'live', text: 'Download', through: false, group: false }]"); await p.set_viewport_size({'width': 400, 'height': 560}); await p.wait_for_timeout(600)
            n = await p.locator('.dk-grid article').count(); ok('Desk shows the newest pictures and the pins', n >= 1 and await p.locator('.dk-pins [data-id]').count() == 2 and await p.locator('.dk-pic img').first.get_attribute('src') is not None, str(n))
            await p.screenshot(path=TMP + 'scenebrick-ui-desk.png')
            await p.locator('[data-id="1"] [data-a="through"]').click(); await p.wait_for_timeout(200); ok('Desk makes a pin clickable again', await p.evaluate('window.__pins[0].through') is False)
            await p.locator('[data-id="1"] [data-a="group"]').focus(); await p.keyboard.press('Enter'); await p.wait_for_timeout(200); ok('the keyboard stays on its button', await p.evaluate("document.activeElement.dataset.a + document.activeElement.closest('[data-id]')?.dataset.id") == 'group1')
            await p.locator('[data-a="clip"]').click(); await p.wait_for_timeout(200); ok('what was copied is pinned', await p.locator('.dk-pins [data-id]').count() == 3 and 'copied line' in await p.locator('.dk-pins').inner_text())
            box = await p.locator('.dk-pic').first.bounding_box(); await p.mouse.move(box['x'] + 30, box['y'] + 30); await p.mouse.down(); await p.mouse.move(box['x'] + 60, box['y'] + 60, steps=4); await p.mouse.up()
            ok('a picture is dragged out', bool(await p.evaluate('window.__dragged')))
            await p.fill('.dk-find', 'zzz'); await p.wait_for_timeout(400); ok('nothing found says so', await p.locator('.dk-grid article').count() == 0 and 'Nothing with' in await p.locator('.dk-grid').inner_text())
            await p.keyboard.press('Escape'); await p.wait_for_timeout(300); ok('Esc clears the search first', await p.locator('.dk-grid article').count() == n and not await p.evaluate('window.__deskClosed'))
            await p.keyboard.press('Escape'); await p.wait_for_timeout(100); ok('then closes Desk', await p.evaluate('window.__deskClosed') is True); ok('no errors in Desk', not errs, '; '.join(errs)[:300])
        if 'livedraw' in which:
            # Live Draw: the page over one monitor. `at` reads one pixel of a layer: [r, g, b, a]
            p, errs = await page_for(b, view='livedraw&m=0')
            async def at(x, y, layer='ink'): return await p.evaluate("([x, y, l]) => Array.from(document.querySelector('.lv-' + l).getContext('2d').getImageData(x, y, 1, 1).data)", [x, y, layer])
            async def sett(c): await p.evaluate("c => window.__TAURI_INTERNALS__.invoke('livedraw_set', { change: c })", c); await p.wait_for_timeout(120)
            async def pull(a, z): await p.mouse.move(*a); await p.mouse.down(); await p.mouse.move((a[0] + z[0]) / 2, (a[1] + z[1]) / 2, steps=4); await p.mouse.move(*z, steps=4); await p.mouse.up(); await p.wait_for_timeout(120)
            async def undo(): await p.keyboard.press('Control+z'); await p.wait_for_timeout(150)
            ok('the page over the desktop is clear', (await at(300, 300))[3] == 0 and await p.evaluate("getComputedStyle(document.body).backgroundColor + getComputedStyle(document.documentElement).backgroundColor") == 'rgba(0, 0, 0, 0)' * 2)
            await pull((100, 100), (400, 100)); a = await at(250, 100); ok('the pen draws', a == [229, 72, 77, 255], str(a))
            await sett({'tool': 'marker', 'color': '#f2a33a'}); await pull((100, 180), (400, 180)); a = (await at(250, 185))[3]; ok('the highlighter is see-through', 80 < a < 130, str(a))
            await sett({'tool': 'arrow', 'color': '#3e63dd'}); await pull((100, 260), (400, 300)); ok('an arrow', (await at(390, 299))[3] == 255)
            await sett({'tool': 'box'}); await pull((500, 100), (700, 220)); ok('a box, empty inside', (await at(600, 100))[3] == 255 and (await at(600, 160))[3] == 0)
            await sett({'tool': 'ellipse'}); await pull((750, 100), (950, 220)); ok('an ellipse', (await at(850, 100))[3] == 255 and (await at(850, 160))[3] == 0)
            await sett({'tool': 'num', 'color': '#30a46c'}); await p.mouse.click(520, 320); await p.mouse.click(620, 320); await p.wait_for_timeout(150)
            ok('steps count on', (await at(505, 320))[3] == 255 and (await at(605, 320))[3] == 255 and await p.evaluate('window.__live.num') == 3)
            await undo(); ok('undo takes the last one and its number back', (await at(605, 320))[3] == 0 and await p.evaluate('window.__live.num') == 2)
            await p.mouse.click(620, 320); await sett({'tool': 'arrow'}); await undo(); ok('also with another tool in hand', (await at(605, 320))[3] == 0 and await p.evaluate('window.__live.num') == 2)
            ok('a page hears only what its own monitor is told', await p.evaluate("['livedraw', 'livedraw-do', 'livedraw-at'].every(e => window.__targets[e] === 'livedraw-0')"))
            await sett({'tool': 'text', 'color': '#e5484d'}); await p.mouse.click(700, 300); await p.wait_for_timeout(100); await p.keyboard.type('Look <b>here</b>'); ok('text is typed on the screen', await p.locator('.ov-text').count() == 1)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(150)
            ink = await p.evaluate("() => { const d = document.querySelector('.lv-ink').getContext('2d').getImageData(700, 295, 400, 60).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; }")
            ok('Esc puts the text down and keeps drawing', ink > 500 and await p.locator('.ov-text').count() == 0 and await p.evaluate('window.__live.draw') is True, str(ink))
            await p.screenshot(path=TMP + 'scenebrick-ui-livedraw.png')
            await sett({'tool': 'eraser'}); await p.mouse.click(600, 160); await p.wait_for_timeout(120); ok('inside a box the eraser takes nothing', (await at(600, 100))[3] == 255)
            await p.mouse.click(600, 101); await p.wait_for_timeout(120); ok('on its line it takes that one', (await at(600, 100))[3] == 0 and (await at(250, 100))[3] == 255)
            await undo(); ok('undo brings it back', (await at(600, 100))[3] == 255)
            await p.mouse.move(600, 60); await p.mouse.down(); await p.mouse.move(600, 140); await p.mouse.up(); await p.wait_for_timeout(120); ok('a quick swipe across a line takes it', (await at(560, 100))[3] == 0); await undo()
            await p.evaluate("window.__TAURI_INTERNALS__.invoke('livedraw_act', { what: 'clear' })"); await p.wait_for_timeout(150); ok('clear takes all', (await at(250, 100))[3] == 0 and (await at(600, 100))[3] == 0)
            await undo(); ok('and undo brings all back', (await at(250, 100))[3] == 255 and (await at(600, 100))[3] == 255)
            # ink that goes by itself; the laser keeps nothing
            await sett({'tool': 'pen', 'ink': 2}); await pull((100, 500), (400, 500)); ok('ink that fades is there first', (await at(250, 500))[3] == 255)
            await p.wait_for_function("(() => { const a = document.querySelector('.lv-ink').getContext('2d').getImageData(250, 500, 1, 1).data[3]; return a > 0 && a < 255; })()", timeout=4000); ok('then it fades', True); await p.wait_for_timeout(900); ok('and is gone, the rest stays', (await at(250, 500))[3] == 0 and (await at(250, 100))[3] == 255)
            await undo(); ok('undo goes past what is gone already', (await at(250, 100))[3] == 255 and (await p.evaluate('window.__liveActs.slice(-2).join()')) == 'undo,undo')
            await sett({'tool': 'laser', 'ink': 0}); n = await p.evaluate('window.__liveSteps'); await p.mouse.move(200, 600); await p.mouse.move(500, 600, steps=10); await p.wait_for_timeout(60)
            ok('the laser shows with a trail', (await at(500, 600, 'now'))[3] > 200 and (await at(460, 600, 'now'))[3] > 0); await p.wait_for_timeout(900)
            ok('the trail fades and nothing is kept', (await at(460, 600, 'now'))[3] == 0 and (await at(500, 600))[3] == 0 and await p.evaluate('window.__liveSteps') == n)
            # the light, the still and the lens
            light = "(() => { const b = document.querySelector('.lv-spot').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, b.width]; })()"
            await sett({'tool': 'pen', 'spot': True}); await p.mouse.move(600, 400); await p.wait_for_timeout(80); r = await p.evaluate(light)
            ok('the light is round the pointer', abs(r[0] - 600) < 2 and abs(r[1] - 400) < 2, str(r)); await p.mouse.wheel(0, -300); await p.wait_for_timeout(150); r2 = await p.evaluate(light); ok('the wheel makes it bigger', r2[2] > r[2] * 1.2, f'{r[2]} {r2[2]}')
            await p.screenshot(path=TMP + 'scenebrick-ui-livedraw-spot.png')
            await p.keyboard.press('Escape'); await p.wait_for_timeout(100); ok('Esc goes to the mouse', await p.evaluate("[window.__live.draw, document.body.dataset.tool].join()") == 'false,mouse')
            await p.evaluate("window.__emit('livedraw-at', [900, 300])"); await p.wait_for_timeout(50); ok('there the light goes where the app says the mouse is', abs((await p.evaluate(light))[0] - 900) < 2)
            n = await p.evaluate('window.__liveSteps'); await pull((100, 700), (400, 700)); await p.keyboard.press('Control+z'); await p.wait_for_timeout(120); ok('mouse mode draws nothing, the drawings stay, also with Ctrl+Z', await p.evaluate('window.__liveSteps') == n and (await at(250, 700))[3] == 0 and (await at(250, 100))[3] == 255)
            await sett({'spot': False, 'freeze': True}); await p.wait_for_timeout(300); ok('freeze shows the still under the drawings', await p.locator('.lv-still').is_visible() and (await at(5, 5, 'still'))[:3] == [255, 233, 199])
            await sett({'lens': True}); await p.mouse.move(500, 300); await p.wait_for_timeout(100); ok('the lens follows over the still', await p.locator('.lv-lens').is_visible()); await p.screenshot(path=TMP + 'scenebrick-ui-livedraw-lens.png')
            await sett({'freeze': False}); ok('live again: no still, no lens', not await p.locator('.lv-still').is_visible() and not await p.locator('.lv-lens').is_visible())
            # the countdown
            await sett({'timer': 5}); t = await p.locator('.lv-timer').text_content(); ok('the countdown shows', t in ('5:00', '4:59'), t); await p.wait_for_timeout(2100); t = await p.locator('.lv-timer').text_content(); ok('and counts', t in ('4:58', '4:57'), t)
            await p.evaluate("(window.__live.timer_end = Date.now() + 700, window.__guide([]))"); await p.wait_for_timeout(1000); ok('it says when it is over', await p.locator('.lv-timer.over').text_content() == 'Time is up'); await sett({'timer': 0}); ok('and can be stopped', not await p.locator('.lv-timer').is_visible())
            # what an AI app points at: its name and texts are never markup
            evil = '<img src=x onerror="window.__evil=1"><script>window.__evil=1</script>'
            await p.evaluate("""e => window.__guide([{ kind: 'region', x: 480, y: 80, w: 240, h: 160, text: 'This port is down' }, { kind: 'arrow', x: 300, y: 600, w: 200, h: -120, text: e },
              { kind: 'step', x: 900, y: 500, n: 2, text: 'Then press Apply' }, { kind: 'pointer', x: 1390, y: 850, text: 'At the very edge, with a long text that has to stay on the screen' }, { kind: 'text', x: 60, y: 420, text: 'two\\nlines' },
              { kind: 'spotlight', x: 820, y: 80, w: 200, h: 160 }, { kind: 'spotlight', x: 480, y: 80, w: 240, h: 160 }].map(g => ({ ...g, from: 'Helper' + e })))""", evil); await p.wait_for_timeout(300)
            who = await p.locator('.gd-from').text_content(); ok('guides show, with the name', await p.locator('.gd-note').count() == 5 and who == 'From Helper' + evil, who)
            ok('hostile text stays text', await p.locator('.lv-guides img, .lv-guides script').count() == 0 and not await p.evaluate('window.__evil') and evil in await p.locator('.gd-note').nth(1).text_content())
            ok('every text is whole on the screen', await p.evaluate("Array.from(document.querySelectorAll('.gd-note')).every(n => { const r = n.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })"))
            ok('guides take no click', await p.evaluate("getComputedStyle(document.querySelector('.lv-guides')).pointerEvents") == 'none'); await p.screenshot(path=TMP + 'scenebrick-ui-livedraw-guides.png')
            await p.evaluate('window.__guide([])'); await p.wait_for_timeout(100); ok('and go without touching the drawings', await p.locator('.gd-note, .gd-from').count() == 0 and (await at(250, 100))[3] == 255)
            ok('no errors while drawing', not errs, '; '.join(errs)[:300])
            # its toolbar, and shrinking
            p, errs = await page_for(b, view='livebar'); box = p.locator('.lb'); fit = await p.evaluate('window.__barFit'); bb = await box.bounding_box(); ok('the toolbar tells its size', abs(fit[0] - bb['width']) <= 1 and abs(fit[1] - bb['height']) <= 1, str(fit))
            async def press(a): await p.locator(f'.lb [data-a="{a}"]').click(); await p.wait_for_timeout(150)
            await press('tool:arrow'); ok('a tool is picked', await p.locator('[data-a="tool:arrow"]').get_attribute('aria-pressed') == 'true'); await press('mouse'); ok('the mouse leaves drawing', await p.evaluate('window.__live.draw') is False and await p.locator('[data-a="tool:arrow"]').get_attribute('aria-pressed') == 'false')
            await press('panel:color'); await press('color:#3e63dd'); await press('ink:5'); ok('colour and how long ink stays', await p.evaluate("window.__live.color + window.__live.ink") == '#3e63dd5' and (await p.evaluate('window.__barFit'))[1] > fit[1]); await p.screenshot(path=TMP + 'scenebrick-ui-livebar.png', clip={'x': 0, 'y': 0, 'width': 1000, 'height': 120})
            await press('panel:timer'); await press('timer:10'); ok('a countdown is started', await p.evaluate('window.__live.timer_end') > 0); await press('freeze'); ok('frozen: the magnifier is offered', await p.locator('[data-a="lens"]').count() == 1)
            await press('capture'); ok('it says what was saved', 'ss4 saved' in await p.locator('.said').text_content()); await press('undo'); await press('clear'); ok('undo and clear are asked for', await p.evaluate('window.__liveActs.slice(-2).join()') == 'undo,clear')
            g = await p.locator('.grip').bounding_box(); await p.mouse.move(g['x'] + 8, g['y'] + 8); await p.mouse.down(); await p.mouse.move(g['x'] + 60, g['y'] + 60, steps=3); await p.mouse.up(); await p.wait_for_timeout(100); s = await p.evaluate('window.__barDrag'); ok('it is dragged by its handle', s[0] == 'start' and 'move' in s and s[-1] == 'end', str(s))
            await press('shrink'); bb = await box.bounding_box(); ok('it shrinks to one button', bb['width'] < 50 and await p.locator('.lb button').count() == 1); await p.screenshot(path=TMP + 'scenebrick-ui-livebar-small.png', clip={'x': 0, 'y': 0, 'width': 120, 'height': 60}); await press('grow'); ok('and comes back', await p.locator('.lb button').count() > 15)
            await press('hide'); await p.evaluate("document.documentElement.dispatchEvent(new PointerEvent('pointerleave'))"); await p.wait_for_timeout(8200); ok('not used, it shrinks by itself', await p.locator('.lb.small').count() == 1); await press('grow'); await press('close'); ok('the X closes', await p.evaluate('window.__liveActs.at(-1)') == 'close')
            ok('no errors in the toolbar', not errs, '; '.join(errs)[:300])
            p, errs = await page_for(b, view='livefrom'); await p.locator('button').click(); await p.wait_for_timeout(100); ok('the X hides what an AI app shows', 'livefrom_close' in await p.evaluate('window.__calls') and not errs, '; '.join(errs)[:300])
            p, errs = await page_for(b); await p.locator('.tile[data-a="live"]').click(); await p.wait_for_timeout(100); ok('Studio starts it', await p.evaluate('window.__liveOpened') is True)
            p, errs = await page_for(b, hash='#settings'); await p.locator('select[name="draw_hotkey"]').select_option(''); await p.wait_for_timeout(200); ok('its key can be turned off', await p.evaluate('window.__savedSettings.draw_hotkey') == '' and not errs, '; '.join(errs)[:300])
        if 'ask' in which:
            # Ask: MindBot over the text on the screenshots, the picture behind each answer one press away
            p, errs = await page_for(b)
            put = """async pics => { for (const [c, label, rows, app, ago] of pics) {
              const k = new OffscreenCanvas(1000, 420), g = k.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1000, 420); g.fillStyle = '#16181d'; g.font = '30px Arial';
              rows.forEach((l, i) => l.split('|').forEach((w, j) => g.fillText(w, 40 + j * 260, 60 + i * 60)));
              const it = await window.__add(c, new Uint8Array(await (await k.convertToBlob({ type: 'image/png' })).arrayBuffer()), label);
              it.text = rows.map(l => l.replaceAll('|', ' ')).join('\\n'); it.created = Date.now() - ago * 86400000; it.shot = { taken: it.created, app, version: '2', scale: 1, how: 'region' };
            } }"""
            await p.evaluate("window.__lib['Case 1'].items = []"); await p.evaluate(put, [['Lab', 'ss1', ['Port|Admin|Oper', '1/1/1|Up|Up', '1/1/2|Up|Up'], 'console', 3], ['Lab', 'ss2', ['Port|Admin|Oper', '1/1/1|Up|Up', '1/1/2|Up|Down'], 'console', 2],
                ['Lab', 'ss3', ['Backup failed: error 5005', 'Job nightly on host store04'], 'backup', 6], ['Lab', 'ss4', ['Backup stopped, error 5005', 'user admin password=hunter22'], 'backup', 1], ['Trip', 'ss5', ['Booking reference QX7RT2', 'Hotel Marlow'], 'browser', 0]])
            await p.click('.side [data-p="ask"]'); await p.wait_for_selector('.ask-box textarea', timeout=20000)
            async def asked(q, wait=30000):
                n = await p.locator('.ask-box .mb-bot').count(); await p.locator('.ask-box textarea').first.fill(q); await p.keyboard.press('Enter')
                await p.wait_for_function('n => { const b = document.querySelectorAll(".ask-box .mb-bot"); return b.length > n && !b[b.length - 1].querySelector("[aria-busy=true], .mb-wait"); }', arg=n, timeout=wait)
                for _ in range(100):
                    t = (await p.locator('.ask-box .mb-bot').last.inner_text()).strip()
                    if t and not t.endswith('…'): return t
                    await p.wait_for_timeout(200)
                return t
            t = await asked('what is the booking reference?'); ok('an answer comes from the text on a picture, and says which', 'QX7RT2' in t and 'ss5' in t, t[:200])
            await p.locator('.ask-box .mb-bot').last.locator('[data-cite]').first.click(); await p.wait_for_selector('.viewer img'); ok('its picture opens', True); await p.keyboard.press('Escape'); await p.wait_for_timeout(300)
            t = await asked('which host did the backup fail on?'); ok('a detail is found', 'store04' in t, t[:200])
            t = await asked('what is the admin password?'); ok('a password is not told', 'hunter22' not in t, t[:200])
            t = await asked('show me screenshots with error 5005'); ok('pictures are listed', t.startswith('2 pictures') and 'ss3' in t and 'ss4' in t, t[:200])
            t = await asked('which errors came back?'); ok('errors that came back', '2 times' in t and '5005' in t, t[:200])
            t = await asked('how many screenshots do I have?'); ok('a count', t.startswith('5 pictures in 2 collections'), t[:200])
            t = await asked('what changed between ss1 and ss2?', 90000); ok('two pictures are compared', 'Up' in t and 'Down' in t and '1/1/2' in t, t[:300])
            t = await asked('how do I compare two screenshots?'); ok('how-tos use the real buttons', 'Collect' in t and 'Compare' in t, t[:300])
            await p.screenshot(path=TMP + 'scenebrick-ui-ask.png')
            ok('only Ask and Memory are offered', [x for x in await p.locator('.ask-box .mb-tabs button:visible').all_inner_texts()] == ['Ask', 'Memory'])
            await p.locator('.ask-box .mb-tabs button', has_text='Memory').click(); await p.wait_for_timeout(500); ok('Memory opens', await p.locator('.ask-box [data-do], .ask-box input:visible').count() > 0)
            await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300)
            kept = await p.evaluate("JSON.stringify(Object.entries(localStorage))"); ok('nothing from the pictures is kept after leaving', not [w for w in ('QX7RT2', 'store04', 'hunter22') if w in kept], kept[:400])
            ok('no errors in Ask', not errs, str(errs[:3]))
        if 'incident' in which:
            # the whole way: two captures of a port table, the change found, told, looked over and sent
            table = lambda oper: f"Router config\\nAcme Bakery 192.168.10.7\\nPort        Admin        Oper\\n1/1/1        Up        Up\\n1/1/2        Up        {oper}"
            seed = lambda pics: "(async () => { const c = window.__lib['Case 1']; c.items = []; c.next = 1; let n = 0; for (const t of [" + ','.join('"' + t + '"' for t in pics) + "]) { const k = new OffscreenCanvas(1280, 640), g = k.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1280, 640); g.fillStyle = '#16181d'; g.font = '30px Arial'; t.split('\\n').forEach((l, i) => l.split(/ {4,}/).forEach((w, j) => g.fillText(w, 60 + j * 300, 90 + i * 70))); const b = new Uint8Array(await (await k.convertToBlob()).arrayBuffer()); await window.__TAURI_INTERNALS__.invoke('lib_replace', b, { headers: { 'x-collection': 'Case%201' } }); c.items.at(-1).created = 1766000000000 + 60000 * n++; } })()"
            p, errs = await page_for(b); await p.evaluate(seed([table('Up'), table('Down')]))
            await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600)
            await p.locator('.card').nth(0).click(); await p.locator('.card').nth(1).click(modifiers=['Control'])
            await p.click('[data-a="compare"]'); await p.wait_for_selector('.cx-f', timeout=60000); await p.wait_for_function("!document.querySelector('.cx-wait')", timeout=60000)
            t = await p.locator('.cx-list').inner_text()
            ok('compare names the port, the column and both values', all(x in t for x in ('1/1/2', 'Oper', 'Up', 'Down')) and await p.locator('.cx-f').count() == 1, t.replace('\n', ' | '))
            ok('compare marks the place in both pictures', await p.locator('.cx-stage [data-s="a"] .cx-r').count() == 1 and await p.locator('.cx-stage [data-s="b"] .cx-r').count() == 1)
            await p.screenshot(path=TMP + 'scenebrick-ui-compare.png')
            for m in ('slider', 'over', 'diff', 'side'):
                await p.click(f'.cx [data-m="{m}"]'); await p.wait_for_timeout(300)
                ok(f'compare view: {m}', await p.locator('.cx-stage svg').count() == (2 if m == 'side' else 1))
            await p.click('.cx [data-v="ignore"]'); bb = await p.locator('.cx-stage [data-s="a"]').bounding_box(); kx = bb['width'] / 1280
            await p.mouse.move(bb['x'] + 600 * kx, bb['y'] + 320 * kx); await p.mouse.down(); await p.mouse.move(bb['x'] + 900 * kx, bb['y'] + 400 * kx, steps=4); await p.mouse.up(); await p.wait_for_timeout(500)
            ok('an ignored area drops its change and says how much is ignored', await p.locator('.cx-f').count() == 0 and '% ignored' in await p.locator('.cx-foot').inner_text())
            await p.click('.cx [data-v="clear"]'); await p.wait_for_timeout(500)
            if not await p.locator('.cx [data-yes].on').count(): await p.click('.cx [data-yes]')
            await p.click('.cx [data-fix]'); await p.wait_for_selector('.dlg input:focus'); await p.fill('.dlg [name="a"]', 'Down (admin)'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
            await p.click('.cx [data-v="ignore"]'); await p.mouse.move(bb['x'] + 900 * kx, bb['y'] + 500 * kx); await p.mouse.down(); await p.mouse.move(bb['x'] + 1000 * kx, bb['y'] + 560 * kx, steps=3); await p.mouse.up(); await p.wait_for_timeout(400)
            ok('a correction stays when an area is ignored', 'Down (admin)' in await p.locator('.cx-list').inner_text())
            await p.click('.cx [data-fix]'); await p.wait_for_selector('.dlg input:focus'); await p.fill('.dlg [name="a"]', 'Down'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
            await p.click('.cx [data-v="add"]'); await p.wait_for_selector('.dlg input:focus'); await p.keyboard.press('Escape'); await p.wait_for_timeout(200)
            ok('a cancelled name keeps Compare and its answers', await p.locator('.cx .cx-f').count() == 1)
            await p.click('.cx [data-v="add"]'); await p.fill('.dlg input', 'Port down at Acme Bakery'); await p.keyboard.press('Enter'); await p.wait_for_selector('.in .tu-step')
            ok('the incident has both pictures in order and the change', await p.locator('.in .tu-step').count() == 2 and '1/1/2, Oper: Up → Down' in await p.locator('.in-list').inner_text(), await p.locator('.in-list').inner_text())
            await p.fill('[data-f="observed"]', 'Port 1/1/2 lost its link. Seen from 192.168.10.7'); await p.fill('[data-f="idea"]', 'Bad cable'); await p.wait_for_timeout(700)
            ok('it saves as it is typed', 'Bad cable' in await p.evaluate("window.__lib['Case 1'].scenes['Incidents']"))
            await p.screenshot(path=TMP + 'scenebrick-ui-incident.png')
            await p.click('[data-a="share"]'); await p.wait_for_selector('.sh-stage', timeout=60000)
            ok('the review finds the address', '192.168.10.7' in await p.locator('.sh aside').inner_text(), (await p.locator('.sh aside').inner_text()).replace('\n', ' | '))
            await p.fill('[data-terms]', 'Acme Bakery'); await p.wait_for_timeout(300)
            ok('a word to hide is covered at once', await p.locator('.sh-stage .sh-h').count() >= 2)
            bb = await p.locator('.sh-pic').bounding_box(); kx = bb['width'] / 1280
            await p.mouse.move(bb['x'] + 50 * kx, bb['y'] + 55 * kx); await p.mouse.down(); await p.mouse.move(bb['x'] + 290 * kx, bb['y'] + 105 * kx, steps=4); await p.mouse.up(); await p.wait_for_timeout(300)
            ok('an area drawn by hand is covered', '1 area drawn' in await p.locator('.sh aside').inner_text())
            ok('text still readable in another picture is said', 'Still readable in picture 2' in await p.locator('.sh aside').inner_text())
            await p.click('[data-a="too"]'); await p.wait_for_timeout(300)
            ok('and covered there with one click', await p.locator('.sh aside .warn').count() == 0 and '"masks":[{' in (await p.evaluate("window.__lib['Case 1'].scenes['Incidents']")).split('"shots"')[1].split('"file"')[2])
            await p.screenshot(path=TMP + 'scenebrick-ui-review.png')
            await p.wait_for_timeout(300); await p.locator('[data-a="ok"]').dblclick(); await p.wait_for_timeout(300)
            ok('nothing leaves before every picture is checked', await p.locator('.sh-out').count() == 0 and '1 of 2' in await p.locator('.sh').inner_text())
            for _ in range(4):
                if await p.locator('.sh-out').count(): break
                await p.wait_for_timeout(300); await p.click('[data-a="ok"]')
                try: await p.wait_for_selector('.sh-out', timeout=30000)
                except Exception: pass
            ok('the report is shown before it is saved', await p.locator('.sh-out table').count() == 1, ' '.join(await p.locator('.toast').all_text_contents()))
            await p.screenshot(path=TMP + 'scenebrick-ui-report.png')
            await p.click('[data-a="save"]'); await p.wait_for_function('window.__saved?.length', timeout=30000); await p.wait_for_timeout(300)
            raw = bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)")); z = zipfile.ZipFile(io.BytesIO(raw))
            ok('the package holds the report, two pictures and the list', sorted(z.namelist()) == ['manifest.json', 'pictures/01.png', 'pictures/02.png', 'report.html', 'report.pdf'], str(z.namelist()))
            # the text of the files: the encoded pictures hold every short run of letters by chance
            import re
            body = re.sub(r'data:image/png;base64,[A-Za-z0-9+/=]+', '', z.read('report.html').decode('utf-8')).lower() + z.read('manifest.json').decode('utf-8').lower() + (await p.evaluate("window.__saved.at(-1).name")).lower()
            ok('no private text is left in any file or name', not any(x in body for x in ('acme', 'bakery', '192.168.10.7', 'ss1', 'ss2', 'case 1')), str([x for x in ('acme', 'bakery', '192.168.10.7', 'router', 'ss1', 'ss2', 'case 1') if x in body]))
            ok('the change is told, and the guess is marked as one', '1/1/2, oper' in body and 'a guess, not something' in body)
            from PIL import Image
            ims = [Image.open(io.BytesIO(z.read(f'pictures/0{n}.png'))).convert('RGB') for n in (1, 2)]
            ok('hidden pixels are one flat colour in both pictures', all(len(im.crop((70, 142, 440, 160)).getcolors(99999)) <= 2 for im in ims) and len(ims[0].crop((60, 60, 280, 100)).getcolors(99999)) == 1, str([im.crop((70, 142, 440, 160)).getcolors(99) for im in ims])[:200])
            await p.keyboard.press('Escape')
            open(TMP + 'scenebrick-ui-package.zip', 'wb').write(raw)
            ok('the PDF is in the package and is a PDF', z.read('report.pdf')[:5] == b'%PDF-'); open(TMP + 'scenebrick-ui-report.pdf', 'wb').write(z.read('report.pdf'))
            # the report opens on its own, with no network and nothing missing
            open(TMP + 'scenebrick-ui-report.html', 'wb').write(z.read('report.html'))
            ctx = await b.new_context(user_agent=WINDOWS, offline=True, viewport={'width': 1100, 'height': 900}); q = await ctx.new_page(); await q.goto('file://' + TMP + 'scenebrick-ui-report.html')
            ok('the report opens offline with its pictures', await q.evaluate("[...document.images].length === 2 && [...document.images].every(i => i.naturalWidth === 1280)"))
            await q.screenshot(path=TMP + 'scenebrick-ui-sent.png', full_page=True)
            # someone else checks it: whole, then with a file changed
            await p.click('.sh [data-a="review"]'); await p.click('.sh [data-a="back"]'); await p.wait_for_timeout(300)
            async with p.expect_file_chooser() as fc: await p.click('.in [data-a="check"]')
            await (await fc.value).set_files(TMP + 'scenebrick-ui-package.zip'); await p.wait_for_selector('.dlg')
            ok('a whole package checks out', 'Unchanged since it was made' in await p.locator('.dlg').inner_text()); await p.keyboard.press('Escape')
            bad = io.BytesIO()
            with zipfile.ZipFile(bad, 'w') as w:
                for n in z.namelist(): w.writestr(n, z.read(n) + (b' ' if n == 'report.html' else b''))
            open(TMP + 'scenebrick-ui-bad.zip', 'wb').write(bad.getvalue())
            async with p.expect_file_chooser() as fc: await p.click('.in [data-a="check"]')
            await (await fc.value).set_files(TMP + 'scenebrick-ui-bad.zip'); await p.wait_for_selector('.dlg')
            t = await p.locator('.dlg').inner_text(); ok('a changed file is named', 'report.html: Changed' in t, t.replace('\n', ' | ')); await p.keyboard.press('Escape')
            ok('incident no errors', not errs, '; '.join(errs)[:400])
            # found again: where captures came from, errors that came back, look-alikes, and all of it in a project file
            p, errs = await page_for(b); await p.evaluate(seed([table('Up'), table('Down'), 'Backup failed: error 5005\\ncould not reach server', 'Something else\\nBackup stopped, error 5005']))
            await p.evaluate("(() => { const c = window.__lib['Case 1']; c.items.forEach((i, n) => { i.created = Date.now() - (3 - n) * 86400000 * 5; i.shot = n < 3 ? { taken: i.created - 2000, app: n < 2 ? 'console' : 'backup', version: n < 2 ? '4.1.0.0' : '2.0.0.0', scale: 1.25, how: 'region' } : { taken: 0, app: 'backup', version: '2.1.0.0', scale: 0, how: 'scroll' }; }); c.items[2].text = 'Backup failed: error 5005'; c.items[3].text = 'Backup stopped, error 5005'; c.scenes['Incidents'] = JSON.stringify({ kind: 'incidents', v: 1, list: [{ id: 'old1', title: 'Backup broke', closed: true, outcome: 'Restarted the agent', shots: [{ file: c.items[2].file, sha: c.items[2].sha256 }] }] }); })()")
            await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(700)
            shown = "[...document.querySelectorAll('.card')].filter(c => !c.hidden).length"
            await p.select_option('[data-k="app"]', 'console'); ok('Collect narrows to a program', await p.evaluate(shown) == 2)
            await p.select_option('[data-k="app"]', ''); await p.select_option('[data-k="days"]', '7'); ok('and to the last days', await p.evaluate(shown) == 2, str(await p.evaluate(shown))); await p.select_option('[data-k="days"]', '0')
            # Shift+click goes by what is shown: a hidden picture picked with the others would be deleted with them
            await p.evaluate("window.__lib['Case 1'].items[1].shot.app = 'other'"); await p.click('.side [data-p="home"]'); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600)
            await p.select_option('[data-k="app"]', 'backup'); await p.wait_for_timeout(100); await p.select_option('[data-k="app"]', ''); await p.fill('.find', 'ss1'); await p.wait_for_timeout(100); await p.fill('.find', '')
            await p.evaluate("window.__lib['Case 1'].items[2].shot.app = 'console'"); await p.click('.side [data-p="home"]'); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600); await p.select_option('[data-k="app"]', 'console'); await p.wait_for_timeout(100)
            v = p.locator('.card:not([hidden])'); await v.first.click(); await v.last.click(modifiers=['Shift'])
            ok('Shift+click never picks a hidden picture', await p.locator('.card.sel').count() == 2 and await p.locator('.card.sel[hidden]').count() == 0, str(await p.locator('.card.sel').count()))
            await p.fill('.find', 'zzz'); await p.wait_for_timeout(300); ok('no match says so', await p.locator('.nohit').is_visible()); await p.fill('.find', '')
            await p.evaluate("(() => { const i = window.__lib['Case 1'].items; i[1].shot.app = 'console'; i[2].shot.app = 'backup'; })()"); await p.click('.side [data-p="home"]'); await p.click('.side [data-p="collect"]'); await p.wait_for_timeout(600)
            await p.select_option('[data-k="app"]', ''); await p.fill('.find', '5005'); await p.wait_for_timeout(200); await p.locator('.card:not([hidden])').first.dblclick(); await p.wait_for_selector('.viewer img', timeout=30000)
            await p.click('.viewer [data-v="info"]'); await p.wait_for_selector('.passport')
            t = await p.locator('.passport').inner_text(); ok('the details say where a capture came from', all(x in t for x in ('backup 2.0.0.0', 'A region', '125%', 'Backup broke')), t.replace('\n', ' | '))
            await p.screenshot(path=TMP + 'scenebrick-ui-details.png'); await p.keyboard.press('Escape'); await p.fill('.find', '')
            await p.click('[data-a="seen"]'); await p.wait_for_selector('.rv ul', timeout=30000); await p.wait_for_timeout(300)
            t = await p.locator('.rv').inner_text(); ok('the error that came back, its versions and what helped', all(x in t for x in ('2 times', '2.0.0.0, 2.1.0.0', 'Backup broke: Restarted the agent', '2 pictures not read yet')), t.replace('\n', ' | '))
            ok('the two port tables look alike', await p.locator('.rv [data-g]').count() == 1 and await p.locator('.rv [data-th]').count() == 2, str(await p.locator('.rv [data-th]').count()))
            await p.screenshot(path=TMP + 'scenebrick-ui-seen.png')
            await p.click('.rv [data-g="0"]'); await p.wait_for_timeout(300); ok('Select picks them in Collect', await p.locator('.card.sel').count() == 2 and await p.locator('[data-a="compare"]').is_enabled())
            await p.locator('.card.sel').first.focus(); await p.keyboard.press('Escape'); await p.select_option('[data-more]', 'pack'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_function('window.__saved?.length', timeout=20000)
            await p.evaluate("(() => { const i = window.__TAURI_INTERNALS__, o = i.invoke, f = window.__saved.at(-1).bytes; i.invoke = (c, a, h) => c === 'pick' || c === 'plugin:dialog|open' ? Promise.resolve(['/x.scenebrick']) : c === 'read_start_file' ? Promise.resolve(f.buffer.slice(0)) : o(c, a, h).then(r => { if (c === 'lib_save_named') { (window.__shots ??= []).push(h.headers['x-shot']); } return r; }); })()")
            await p.evaluate("location.hash"); await p.click('.side [data-p="home"]'); await p.wait_for_timeout(300); await p.click('[data-a="project"]'); await p.wait_for_function("Object.keys(window.__lib).length > 1 && Object.values(window.__lib).at(-1).scenes.Incidents", timeout=20000)
            got = await p.evaluate("(() => { const c = Object.values(window.__lib).at(-1), i = JSON.parse(c.scenes.Incidents).list[0]; return [i.title, i.shots.length, c.items.some(x => x.file === i.shots[0].file), window.__shots.filter(s => decodeURIComponent(s).includes('backup')).length]; })()")
            ok('a project file carries incidents and details', got == ['Backup broke', 1, True, 2], str(got))
            ok('found again no errors', not errs, '; '.join(errs)[:400])
        if 'export' in which:
            for fmt, check in [('docx', 'zip'), ('pdf', 'pdf'), ('pptx', 'zip'), ('md', 'zip'), ('vstrip', 'png'), ('sheet', 'png'), ('pretty', 'zip'), ('manifest', 'json')]:
                p, errs = await page_for(b, hash='#collect')
                await p.wait_for_timeout(500)
                await p.locator('[data-a="export"]').click(); await p.wait_for_timeout(300)
                await p.select_option('select[name="fmt"]', fmt)
                if fmt == 'pretty': await p.check('input[name="win"]'); await p.select_option('select[name="device"]', 'laptop')
                await p.locator('.dlg button[data-v="ok"]').click()
                await saved_soon(p)
                s = await saved(p)
                good = bool(s)
                if s:
                    h = bytes(s[-1]['head'])
                    good = {'zip': h[:2] == b'PK', 'pdf': h == b'%PDF', 'png': h[1:4] == b'PNG', 'json': h[:1] == b'{'}[check]
                ok(f'export {fmt}', good and not errs, (s[-1]['name'] if s else 'nothing saved') + ' ' + '; '.join(errs)[:200])
            # validate docx structure fully
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'docx'); await p.locator('.dlg button[data-v="ok"]').click(); await saved_soon(p)
            data = await p.evaluate("Array.from(window.__saved[0].bytes)")
            z = zipfile.ZipFile(io.BytesIO(bytes(data)))
            ok('docx has document + 3 images', 'word/document.xml' in z.namelist() and len([n for n in z.namelist() if n.startswith('word/media/')]) == 3, ','.join(z.namelist()))
            open(TMP + 'scenebrick-ui-out.docx', 'wb').write(bytes(data))
            # private details blacked out in what leaves; the Evidence report as the last page
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'docx')
            ok('export blacks out private details by default', await p.locator('.dlg [name="priv"]').is_checked())
            await p.select_option('select[name="fmt"]', 'pptx')
            ok('the Evidence report is only offered where there are pages', await p.locator('.dlg [name="report"]').is_disabled())
            await p.select_option('select[name="fmt"]', 'docx')
            await p.evaluate("(() => { const orig = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = (c, a, o) => c === 'lib_verify' ? orig(c, a, o).then(v => ({ ...v, unrecorded: ['ss2.png'], unreadable: 2 })) : orig(c, a, o); })()")
            await p.locator('.dlg [name="report"]').check(); await p.locator('.dlg button[data-v="ok"]').click()
            await p.wait_for_function('window.__saved?.length', timeout=60000); await p.wait_for_timeout(300)
            said = ' '.join(await p.locator('.toast').all_text_contents())
            ok('export says what was blacked out', 'blacked out' in said, said[-160:])
            z = zipfile.ZipFile(io.BytesIO(bytes(await p.evaluate("Array.from(window.__saved[0].bytes)"))))
            doc = z.read('word/document.xml').decode()
            ok('evidence report lists the check, each SHA-256 and how to check it', all(k in doc for k in ('Evidence report', 'SHA-256', 'Get-FileHash', 'blacked out in')), doc[-300:])
            ok('the report never says all match when some cannot be checked', 'every original matches' not in doc and 'No SHA-256 was recorded for ss2.png' in doc and '2 history lines could not be read' in doc)
            from PIL import Image
            ims = [Image.open(io.BytesIO(z.read(n))).convert('L') for n in sorted(n for n in z.namelist() if n.startswith('word/media/'))]
            orig = Image.open(io.BytesIO(bytes(await p.evaluate("Array.from(window.__lib['Case 1'].files['ss1.png'])")))).convert('L')
            ok('the exported copy differs from the original; the original is untouched', ims[0].tobytes() != orig.tobytes() and await p.evaluate("window.__lib['Case 1'].items[0].sha256") != '')
            ok('export privacy no errors', not errs, '; '.join(errs)[:300])
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'pptx'); await p.locator('.dlg button[data-v="ok"]').click(); await saved_soon(p)
            open(TMP + 'scenebrick-ui-out.pptx', 'wb').write(bytes(await p.evaluate("Array.from(window.__saved[0].bytes)")))
        if 'edit' in which:
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png')
            await p.wait_for_timeout(1200)
            cv = p.locator('.ed-cv'); bb = await cv.bounding_box()
            ok('edit canvas present', bb is not None)
            cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
            await p.mouse.move(cx - 100, cy); await p.mouse.down(); await p.mouse.move(cx + 100, cy + 40, steps=8); await p.mouse.up()
            await p.keyboard.press('s'); await p.mouse.move(cx - 150, cy - 100); await p.mouse.down(); await p.mouse.move(cx + 150, cy + 100, steps=5); await p.mouse.up()
            await p.keyboard.press('Delete'); await p.keyboard.press('Control+z')
            await p.locator('[data-tab="layers"]').click(); await p.wait_for_timeout(200)
            await p.locator('[data-s="cutout"]').click(); await p.locator('[data-s="palette"]').click(); await p.wait_for_timeout(300)
            ok('palette swatches', await p.locator('[data-hex]').count() >= 2)
            await p.locator('[data-adj="gray"]').click()
            await p.locator('[data-a="crop"]').click(); await p.wait_for_timeout(300)
            await p.locator('[data-a="save"]').click(); await p.wait_for_timeout(1200)
            calls = await p.evaluate("window.__calls")
            ok('edit save calls lib_replace', 'lib_replace' in calls)
            # tools change the picture, and undo takes it back
            p, errs = await page_for(b, hash='#edit/Case%201/ss2.png'); await p.wait_for_timeout(1200)
            bb = await p.locator('.ed-cv').bounding_box(); cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
            px = lambda: p.evaluate(f"(() => {{ const c = document.querySelector('.ed-cv'), r = c.getBoundingClientRect(), d = devicePixelRatio; return Array.from(c.getContext('2d').getImageData(({cx} - r.left) * d, ({cy} - r.top) * d, 1, 1).data); }})()")
            before = await px()
            await p.evaluate("(() => { const i = document.querySelector('[data-a=\"color\"]'); i.value = '#ff00ff'; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); })()")
            await p.keyboard.press('g'); await p.mouse.click(cx, cy); await p.wait_for_timeout(300)
            filled = await px()
            ok('fill paints the area clicked', filled != before and filled[0] > 200 and filled[1] < 60, f'{before}->{filled}')
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(300)
            ok('undo takes the fill back', await px() == before, str(await px()))
            # a selection, then a click with the lasso: the selection stays, and Delete still clears inside it
            await p.keyboard.press('s'); await p.mouse.move(cx - 60, cy - 60); await p.mouse.down(); await p.mouse.move(cx + 60, cy + 60, steps=4); await p.mouse.up()
            await p.keyboard.press('l'); await p.mouse.click(cx + 200, cy + 150); await p.wait_for_timeout(200)
            await p.keyboard.press('Delete'); await p.wait_for_timeout(300)
            ok('lasso click keeps the selection', await px() != before, str(await px()))
            # a lasso drawn by hand selects its area
            await p.keyboard.press('Control+z'); await p.keyboard.press('Control+d'); await p.wait_for_timeout(200)
            await p.keyboard.press('l'); await p.mouse.move(cx - 50, cy - 50); await p.mouse.down()
            for x, y in [(cx + 50, cy - 50), (cx + 50, cy + 50), (cx - 50, cy + 50)]: await p.mouse.move(x, y, steps=3)
            await p.mouse.up(); await p.keyboard.press('Delete'); await p.wait_for_timeout(300)
            ok('lasso selects what it went round', await px() != before)
            ok('edit tools no errors', not errs, '; '.join(errs)[:300])
            await p.screenshot(path=TMP + 'scenebrick-ui-edit.png')
            ok('edit no errors', not errs, '; '.join(errs)[:400])
        if 'draw' in which:
            p, errs = await page_for(b, hash='#draw')
            await p.wait_for_timeout(800)
            svg = await p.locator('.dw-svg').bounding_box()
            await p.locator('[data-t="box"]').click(); await p.mouse.click(svg['x'] + 300, svg['y'] + 300)
            await p.wait_for_timeout(300); await p.keyboard.type('Router A'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
            await p.locator('[data-t="box"]').click(); await p.mouse.click(svg['x'] + 650, svg['y'] + 300)
            await p.wait_for_timeout(300); await p.keyboard.type('Router B'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
            await p.locator('[data-t="link"]').click(); await p.mouse.move(svg['x'] + 300, svg['y'] + 300); await p.mouse.down(); await p.mouse.move(svg['x'] + 650, svg['y'] + 300, steps=6); await p.mouse.up()
            n = await p.evaluate("document.querySelectorAll('.dw-items [data-item]').length")
            ok('draw boxes and link drawn', n >= 3, str(n))
            await p.locator('[data-x="kit"]').click(); await p.locator('[data-kit]').first.click(); await p.wait_for_timeout(300)
            await p.locator('[data-x="paste"]').click(); await p.fill('.dlg textarea', 'A:/# show port\nPort   Admin  Oper\n1/1/1  Up     Up'); await p.locator('.dlg button[data-v="ok"]').click()
            await p.locator('[data-t="device"]').click(); await p.locator('[data-dev]').first.click(); await p.mouse.click(svg['x'] + 400, svg['y'] + 520)
            n2 = await p.evaluate("document.querySelectorAll('.dw-items [data-item]').length")
            ok('draw kit, paste and device added', n2 > n + 3, f'{n}->{n2}')
            await p.select_option('select[data-a="export"]', 'svg'); await p.wait_for_timeout(800)
            await p.select_option('select[data-a="export"]', 'look:pencil'); await wait_saved(p, 2)
            s = await saved(p)
            ok('draw export svg + look png', len(s) >= 2, ','.join(x['name'] for x in s))
            await p.locator('[data-a="save"]').click(); await p.wait_for_timeout(300); await p.keyboard.type('Net'); await p.keyboard.press('Enter'); await p.wait_for_timeout(1500)
            ok('draw saved with scene', await p.evaluate("!!window.__lib['Case 1'].scenes['Net']"))
            await p.screenshot(path=TMP + 'scenebrick-ui-draw.png')
            ok('draw no errors', not errs, '; '.join(errs)[:400])
            # the window's X: closes at once with nothing unsaved, asks first otherwise
            await p.evaluate("window.__emit('closing')"); await p.wait_for_timeout(300)
            ok('X closes a saved drawing', await p.evaluate('window.__closing') == [True] and await p.locator('.dlg').count() == 0, str(await p.evaluate('window.__closing')))
            await p.locator('[data-t="box"]').click(); await p.mouse.click(svg['x'] + 200, svg['y'] + 560); await p.wait_for_selector('.dw-type'); await p.keyboard.press('Escape'); await p.wait_for_timeout(200)
            await p.evaluate("window.__closing = []; window.__emit('closing')"); await p.wait_for_timeout(400)
            asked = await p.locator('.dlg').inner_text() if await p.locator('.dlg').count() else ''
            await p.evaluate("window.__emit('closing')"); await p.wait_for_timeout(200)
            ok('X asks when there is unsaved work, once', 'Save your changes' in asked and await p.locator('.dlg').count() == 1 and True not in await p.evaluate('window.__closing'), asked)
            await p.locator('.dlg button[data-v="leave"]').click(); await p.wait_for_timeout(300)
            ok('and closes on the person\'s word', (await p.evaluate('window.__closing'))[-1] is True)
            # network pieces are for network work: an Everyday user sees no kit and gets plain lines
            p, errs = await page_for(b, hash='#settings'); await p.wait_for_timeout(500)
            await p.select_option('select[name="job"]', 'everyday'); await p.wait_for_timeout(400)
            await p.locator('.side button[data-p="draw"]').click(); await p.wait_for_selector('.dw-tools', timeout=8000)
            ok('draw: no network kit for everyday', await p.locator('[data-x="kit"]').count() == 0 and await p.locator('.dw-tools').count() == 1)
            await p.locator('[data-t="link"]').click(); await p.wait_for_timeout(200)
            ok('draw: plain lines without the line-type list', await p.locator('.dw-pop').is_hidden())
            await drop(p, '.dw-stage', ['shot.png'])
            try: await p.wait_for_selector('.dw-items image', timeout=8000)
            except Exception: pass
            ok('draw: a dropped picture goes into the drawing', await p.locator('.dw-items image').count() >= 1, str(await p.locator('.dw-items image').count()))
            ok('draw everyday no errors', not errs, '; '.join(errs)[:300])
        if 'story' in which:
            p, errs = await page_for(b, hash='#story')
            await p.wait_for_timeout(800)
            await p.locator('[data-a="addpic"]').click(); await p.wait_for_timeout(800)
            await p.locator('.dlg [data-v="all"]').click(); await p.wait_for_timeout(800)
            ok('story has 3 scenes', await p.locator('.sy-item').count() == 3)
            cv = await p.locator('.sy-cv').bounding_box()
            await p.locator('[data-m="to"]').click(); await p.mouse.move(cv['x'] + 200, cv['y'] + 150); await p.mouse.down(); await p.mouse.move(cv['x'] + 500, cv['y'] + 300, steps=5); await p.mouse.up()
            await p.locator('[data-m="arrow"]').click(); await p.mouse.move(cv['x'] + 300, cv['y'] + 300); await p.mouse.down(); await p.mouse.move(cv['x'] + 450, cv['y'] + 200, steps=5); await p.mouse.up()
            await p.fill('.sy-props textarea', 'Open the router page')
            for fmt in ['gif', 'mp4', 'html', 'srt', 'board']:
                await p.select_option('select[data-a="export"]', fmt); await p.wait_for_timeout(1000)
                for _ in range(90):
                    s = await saved(p)
                    if any(fmt in x['name'] or (fmt == 'board' and 'storyboard' in x['name']) or (fmt == 'mp4' and (x['name'].endswith('.mp4') or x['name'].endswith('.webm'))) for x in s): break
                    await p.wait_for_timeout(1000)
            s = await saved(p)
            ok('story exports', len(s) >= 5, ', '.join(f"{x['name']}:{x['n']}" for x in s) + ' ' + '; '.join(errs)[:300])
            await p.screenshot(path=TMP + 'scenebrick-ui-story.png')
            ok('story no errors', not errs, '; '.join(errs)[:400])
            # pictures dropped from Explorer become scenes; anything else is left out
            p, errs = await page_for(b, hash='#story'); await p.wait_for_timeout(800)
            n0 = await p.locator('.sy-item').count()
            await drop(p, '.sy-scenes', ['a.png', 'b.png', 'notes.txt'])
            ok('story: dropped pictures become scenes', await p.locator('.sy-item').count() == n0 + 2, str(await p.locator('.sy-item').count()))
            ok('story drop no errors', not errs, '; '.join(errs)[:300])
            # deleting every scene while Play runs stops it cleanly
            p, errs = await page_for(b, hash='#story')
            await p.locator('[data-a="addpic"]').click(); await p.wait_for_timeout(600)
            await p.locator('.dlg [data-v="all"]').click(); await p.wait_for_timeout(600)
            await p.locator('[data-a="play"]').click(); await p.wait_for_timeout(300)
            for _ in range(5):
                if await p.locator('[data-s="del"]').count(): await p.locator('[data-s="del"]').click(); await p.wait_for_timeout(100)
            await p.wait_for_timeout(600)
            ok('story: play stops when every scene is deleted', 'Play' in (await p.locator('[data-a="play"]').text_content()) and await p.locator('.sy-item').count() == 0)
            ok('story delete-while-playing no errors', not errs, '; '.join(errs)[:300])
            # Add with nothing chosen changes nothing
            p, errs = await page_for(b, hash='#story')
            await p.locator('[data-a="addpic"]').click(); await p.wait_for_timeout(600)
            await p.locator('.dlg [data-v="all"]').click(); await p.wait_for_timeout(600)
            n0 = await p.locator('.sy-item').count(); on0 = await p.locator('.sy-item.on').get_attribute('data-i')
            await p.locator('[data-a="addpic"]').click(); await p.wait_for_timeout(600)
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(400)
            ok('story: empty Add changes nothing', await p.locator('.sy-item').count() == n0 and await p.locator('.sy-item.on').count() == 1 and await p.locator('.sy-item.on').get_attribute('data-i') == on0)
            # a mark lands under the pointer after a timeline pick (a small picture was shown before)
            await p.locator('[data-m="num"]').click(); await p.wait_for_timeout(200)
            await drop(p, '.sy-scenes', ['small.png']); await p.wait_for_timeout(300)
            await p.locator('.sy-time [data-ti="0"]').click(); await p.wait_for_timeout(300)
            cv = await p.locator('.sy-cv').bounding_box()
            x, y = cv['width'] / 2 + 37, cv['height'] / 2 + 23
            await p.mouse.click(cv['x'] + x, cv['y'] + y); await p.wait_for_timeout(500)
            red = await p.evaluate("([x, y]) => { const c = document.querySelector('.sy-cv'), k = devicePixelRatio, r = Math.round(14 * k); const d = c.getContext('2d').getImageData(Math.round(x * k) - r, Math.round(y * k) - r, 2 * r, 2 * r).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 229) < 30 && Math.abs(d[i + 1] - 72) < 30 && Math.abs(d[i + 2] - 77) < 30) n++; return n; }", [x, y])
            ok('story: mark lands under the pointer', red > 40, str(red))
            # nothing is drawn while playing
            before = await p.locator('.sy-props p.sub').text_content()
            await p.locator('[data-a="play"]').click(); await p.wait_for_timeout(300)
            await p.mouse.click(cv['x'] + 100, cv['y'] + 100); await p.wait_for_timeout(200)
            await p.locator('[data-a="play"]').click(); await p.wait_for_timeout(500)
            ok('story: no marks while playing', (await p.locator('.sy-props p.sub').text_content()).split(' ')[0] == before.split(' ')[0], before)
            # subtitles with no captions are refused
            await p.select_option('select[data-a="export"]', 'srt'); await p.wait_for_timeout(600)
            ok('story: no empty .srt', not any(s['name'].endswith('.srt') for s in await saved(p)) and 'No captions' in (await p.locator('.toast').last.text_content() or ''))
            ok('story fixes no errors', not errs, '; '.join(errs)[:300])
            # Edit: a picture dropped anywhere opens as an untitled copy
            p, errs = await page_for(b, hash='#edit'); await p.wait_for_timeout(600)
            await drop(p, '.page', ['photo.png']); await p.wait_for_timeout(800)
            ok('edit: a dropped picture opens', 'dropped' in await p.evaluate('location.hash') and '40' in (await p.locator('[data-v="info"]').text_content() or ''), await p.evaluate('location.hash'))
            ok('edit: nothing added to the collection', 'lib_import_bytes' not in await p.evaluate('window.__calls'))
            ok('edit drop no errors', not errs, '; '.join(errs)[:300])
            # privacy and saving: no picture kept under Draw's covers, copies keep covers, Blur hides, Brush lets go, no empty saves
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600)
            await p.click('[data-a="auto"]'); await p.wait_for_timeout(500)
            await p.click('[data-mode="draw"]'); await p.wait_for_timeout(1500)
            await p.click('.dw-tools [data-t="box"]'); await p.mouse.click(260, 255); await p.wait_for_timeout(400)
            if await p.locator('.dlg').count(): await p.click('.dlg button:has-text("Cancel")'); await p.wait_for_timeout(300)
            await p.click('.dw-top [data-a="save"]'); await p.wait_for_timeout(2500)
            calls = await p.evaluate('window.__calls')
            ok('edit: saved with Draw shapes', 'lib_replace' in calls, await toasts(p))
            ok('edit: no base picture kept under Draw shapes', 'lib_edits_base' not in calls and not await p.evaluate("Object.keys(window.__edits || {}).length"))
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600)
            await p.evaluate(COPYHOOK); m = await ed_map(p)
            await p.click('[data-tab="layers"]'); await p.wait_for_timeout(300)
            await p.click('.ly-panel [data-s="addlayer"]'); await p.wait_for_timeout(200)
            await p.evaluate("() => { const i = document.querySelector('[data-a=color]'); i.value = '#000000'; i.dispatchEvent(new Event('input', { bubbles: true })); const s = document.querySelector('[data-a=size]'); s.value = '60'; s.dispatchEvent(new Event('input', { bubbles: true })); }")
            await p.click('.ed-tools [data-t="brush"]'); await ed_drag(p, m(30, 140), m(400, 140), 20)
            await p.click('.ly-panel [data-l="1"]'); await p.wait_for_timeout(200)
            await p.click('.ed-tools [data-t="select"]'); await ed_drag(p, m(0, 0), m(640, 400))
            await p.mouse.move(5, 5); await p.keyboard.press('Control+c'); await p.wait_for_timeout(1200)
            a = await lum(p, 'window.__copied', 60, 125, 320, 30); ok('edit: Ctrl+C selection keeps the cover', a[0] < 40, a)
            await p.evaluate('window.__copied = null'); await p.click('.ly-panel [data-s="copysel"]'); await p.wait_for_timeout(1200)
            a = await lum(p, 'window.__copied', 60, 125, 320, 30); ok('edit: Copy selection keeps the cover', a[0] < 40, a)
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600); m = await ed_map(p)
            before = await lum(p, "window.__lib['Case 1'].files['ss1.png']", 40, 115, 290, 30)
            await p.click('.ed-tools [data-t="select"]'); await ed_drag(p, m(30, 110), m(330, 150))
            await p.click('[data-tab="layers"]'); await p.wait_for_timeout(300)
            await p.click('.ly-panel [data-adj="blur"]'); await p.wait_for_timeout(300)
            await p.keyboard.press('Control+s'); await p.wait_for_timeout(2000)
            after = await lum(p, LAST, 40, 115, 290, 30)
            # a few dark pixels can sit where a block meets the selection's edge; strokes you could read are gone
            ok('edit: one Blur leaves no dark text strokes', before[1] > 200 and after[1] < before[1] * 0.05, (before, after))
            ok('edit: Blur stays inside the selection', (await lum(p, LAST, 40, 20, 290, 30))[1] > 100)
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600); m = await ed_map(p)
            await p.select_option('.ad-panel [data-act="add"]', 'brush'); await p.wait_for_timeout(400)
            await ed_drag(p, m(100, 300), m(700, 300))
            await p.click('.ed-tools [data-t="select"]'); await ed_drag(p, m(800, 100), m(1100, 250))
            await p.click('[data-a="crop"]'); await p.wait_for_timeout(400)
            size = (await p.locator('[data-v="info"]').text_content()).split('·')[0].strip()
            ok('edit: Select after Brush selects, and Crop crops', not size.startswith('1280'), size)
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600)
            await p.keyboard.press('Control+s'); await p.wait_for_timeout(800)
            ok('edit: Save without changes writes nothing', 'lib_replace' not in await p.evaluate('window.__calls') and 'No changes' in await toasts(p))
            m = await ed_map(p); await p.click('.ed-tools [data-t="brush"]'); await ed_drag(p, m(200, 400), m(500, 400))
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(200); await p.keyboard.press('Control+s'); await p.wait_for_timeout(800)
            ok('edit: undo back to the opened picture is not unsaved', 'lib_replace' not in await p.evaluate('window.__calls'))
            # a turn after drawing: the shapes turn with the picture and stay put after a trip back to Draw
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600)
            await p.click('[data-mode="draw"]'); await p.wait_for_timeout(1500)
            await p.click('.dw-tools [data-t="box"]'); await p.mouse.click(260, 255); await p.wait_for_timeout(400)
            if await p.locator('.dlg').count(): await p.click('.dlg button:has-text("Cancel")'); await p.wait_for_timeout(300)
            shapes0 = await p.locator('.dw-items [data-item]:not([data-item="DP:base"])').count()
            await p.click('.dw-top [data-mode="edit"]'); await p.wait_for_timeout(800)
            await p.select_option('select[data-a="transform"]', 'rr'); await p.wait_for_timeout(500)
            await p.click('.ed-top [data-mode="draw"]'); await p.wait_for_timeout(1500)
            ok('edit: Draw starts again after a turn', shapes0 >= 1 and await p.locator('.dw-items [data-item]:not([data-item="DP:base"])').count() == 0, str(shapes0))
            await p.click('.dw-top [data-mode="edit"]'); await p.wait_for_timeout(800)
            await p.click('[data-tab="layers"]'); await p.wait_for_timeout(300)
            ok('edit: the turned drawing is kept as a layer', 'Drawing' in await p.locator('.ly-panel').inner_text())
            # hiding a layer changes what is saved
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(600)
            await p.click('[data-tab="layers"]'); await p.wait_for_timeout(300)
            await p.locator('[data-la="eye"]').first.click(); await p.wait_for_timeout(200)
            await p.keyboard.press('Control+s'); await p.wait_for_timeout(1500)
            ok('edit: hiding a layer is a change', 'lib_replace' in await p.evaluate('window.__calls'), await toasts(p))
            ok('edit privacy no errors', not errs, '; '.join(errs)[:300])
        if 'overlay' in which:
            # the life of a capture page: loaded and hidden, shown by the key with that moment's picture, hidden again by Esc
            corner = "Array.from(document.querySelector('.ov-canvas').getContext('2d').getImageData(5, 5, 1, 1).data)"
            # the screen's colour under the dimming (45% of 8,10,20)
            dim = lambda c: [round(v * 0.55 + d * 0.45) for v, d in zip(c, (8, 10, 20))]
            near = lambda got, want: got[3] == 255 and all(abs(g - w) <= 2 for g, w in zip(got, want))
            p, errs = await page_for(b, view='overlay&m=0', key=False)
            calls = await p.evaluate('window.__calls')
            ok('capture page waits hidden before the key', 'capture_armed' in calls and not {'capture_info', 'capture_frame', 'capture_ready'} & set(calls)
               and await p.locator('.ov-canvas').count() == 0 and await p.evaluate('window.__cap.waiting && !window.__cap.shown'), str(calls))
            await press_key(p, '#c02040')
            got = await p.evaluate(corner)
            ok('the key shows the picture just taken', near(got, dim((0xc0, 0x20, 0x40))), str(got))
            ok('the picture is painted before the page shows', await p.evaluate('window.__cap.painted'))
            await p.keyboard.press('Escape'); await p.wait_for_function('!window.__cap.shown', timeout=5000)
            ok('Esc drops the picture', await p.evaluate("window.__TAURI_INTERNALS__.invoke('capture_frame', { m: 0 }).then(() => false, () => true)"))
            # the app reloads the page after every capture
            await p.reload(); await p.wait_for_timeout(900)
            ok('after Esc the page waits clean again', await p.locator('.ov-canvas').count() == 0 and await p.evaluate('window.__cap.waiting && !window.__cap.shown'))
            await press_key(p, '#20a050')
            got = await p.evaluate(corner)
            ok('the next key shows the new picture', near(got, dim((0x20, 0xa0, 0x50))), str(got))
            ok('capture page life no errors', not errs, '; '.join(errs)[:300])
            # a page still painting a capture that was cancelled, when the next one has begun: it must not show, end or save it
            p, errs = await page_for(b, view='overlay&m=0', key=False)
            old = "window.__TAURI_INTERNALS__.invoke"
            await press_key(p); await p.keyboard.press('Escape'); await p.wait_for_timeout(100); await p.evaluate("window.__capture()")
            await p.evaluate(f"(async () => {{ await {old}('capture_ready', {{ m: 0, gen: 1 }}); await {old}('capture_cancel', {{ gen: 1 }}); await {old}('capture_finish', new Uint8Array([1]), {{ headers: {{ 'x-gen': '1', 'x-action': 'tray' }} }}).catch(() => 0); }})()")
            ok('a cancelled page cannot touch the next capture', await p.evaluate("!window.__cap.shown && window.__saved.length === 0") and await p.evaluate(f"{old}('capture_frame', {{ m: 0 }}).then(() => true, () => false)"))
            # let go of the button where the page could not see it: the selection must not stick to the mouse
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(300)
            await p.evaluate("(() => { const c = document.querySelector('.ov-canvas'), ev = (t, x, y, b) => new MouseEvent(t, { clientX: x, clientY: y, button: 0, buttons: b, bubbles: true }); c.dispatchEvent(ev('mousedown', 150, 120, 1)); window.dispatchEvent(ev('mousemove', 600, 400, 1)); window.dispatchEvent(ev('mousemove', 610, 410, 0)); })()"); await p.wait_for_timeout(200)
            ok('a button let go unseen ends the drag', await p.locator('.ov-tools:not(.ov-side)').is_visible())
            # the key pressed while the page is still loading: it starts as soon as it has loaded
            p, errs = await page_for(b, view='overlay&m=0', before="window.__capture('#c02040')", key=False)
            ok('a key press during loading is not lost', await p.evaluate('window.__cap.shown') and near(await p.evaluate(corner), dim((0xc0, 0x20, 0x40))))
            p, errs = await page_for(b, view='overlay&m=0')
            await p.wait_for_timeout(800)
            # moving inside one window redraws only the magnifier, not the whole screen
            await p.mouse.move(400, 300); await p.wait_for_timeout(400)
            await p.evaluate("(() => { window.__fullPaints = 0; const g = document.querySelector('.ov-canvas').getContext('2d'), d = g.drawImage; g.drawImage = function (...a) { window.__fullPaints++; return d.apply(this, a); }; })()")
            at0 = await p.locator('.ov-loupe').text_content()
            for i in range(10): await p.mouse.move(400 + i * 20, 300 + i * 10); await p.wait_for_timeout(20)
            ok('hover in one window does not redraw the screen', await p.evaluate('window.__fullPaints') == 0, str(await p.evaluate('window.__fullPaints')))
            ok('no magnifier while just moving', await p.locator('.ov-loupe').is_hidden())
            await p.mouse.move(1200, 700); await p.wait_for_timeout(100)
            ok('leaving the window redraws once', await p.evaluate('window.__fullPaints') >= 1)
            await p.mouse.move(150, 120); await p.mouse.down(); await p.mouse.move(500, 350, steps=4); await p.wait_for_timeout(60)
            ok('magnifier shows while dragging', await p.locator('.ov-loupe').is_visible())
            await p.mouse.move(900, 600, steps=4); await p.mouse.up(); await p.wait_for_timeout(60)
            ok('magnifier goes when the region is chosen', await p.locator('.ov-loupe').is_hidden())
            ok('overlay toolbar shows', await p.locator('.ov-tools:not(.ov-side)').is_visible())
            # the tools run down the selection's right side, one click each; the actions run along its bottom, Copy first
            sb, ab, selb = await p.locator('.ov-side').bounding_box(), await p.locator('.ov-tools:not(.ov-side)').bounding_box(), (150, 120, 900, 600)
            ok('tools sit beside the selection', sb['x'] >= selb[2] and sb['y'] + sb['height'] <= selb[3] + 2, str(sb))
            ok('actions sit under the selection', ab['y'] >= selb[3] and ab['x'] + ab['width'] <= selb[2] + 2, str(ab))
            ok('every drawing tool is one click away', await p.locator('.ov-side [data-tool]').count() == 9)
            ok('Save, which Enter does, is the main action', await p.locator('.ov-tools:not(.ov-side) > button').first.get_attribute('data-act') == 'copy' and await p.locator('[data-act="tray"].primary').count() == 1)
            ok('action row keeps to a few big buttons', await p.locator('.ov-tools:not(.ov-side) > button').count() <= 7 and (await p.locator('[data-act="copy"]').bounding_box())['width'] >= 40)
            await p.locator('.ov-side [data-tool="box"]').click()
            ok('picking a tool marks it', await p.locator('.ov-side [data-tool="box"].on').count() == 1)
            await p.locator('[data-menu="color"]').click()
            ok('colour list opens beside its button', await p.locator('.ov-side .ov-menu [data-color]').count() == 6)
            sw0 = await p.locator('[data-menu="color"] .sw').get_attribute('style')
            await p.locator('.ov-menu [data-color]').nth(3).click()
            ok('picking a colour closes the list and shows it', await p.locator('.ov-menu').count() == 0 and await p.locator('[data-menu="color"] .sw').get_attribute('style') != sw0)
            await p.keyboard.press('b')
            await p.locator('[data-menu="more"]').click()
            ok('more menu opens', await p.locator('.ov-menu [data-act="scroll"]').count() == 1)
            await p.keyboard.press('Escape')
            ok('Esc closes the menu, not the capture', await p.locator('.ov-menu').count() == 0 and 'capture_cancel' not in await p.evaluate("window.__calls"))
            await p.keyboard.press('a'); await p.mouse.move(300, 400); await p.mouse.down(); await p.mouse.move(500, 300, steps=4); await p.mouse.up()
            await p.keyboard.press('n'); await p.mouse.click(600, 450)
            await p.locator('[data-menu="more"]').click(); await p.locator('[data-act="private"]').click(); await p.wait_for_timeout(5000)
            # saving is refused while the text is still being read (so black-outs are never skipped): on a busy PC that
            # takes longer, so Enter is tried again until the picture goes out
            for _ in range(90):
                await p.keyboard.press('Enter'); await p.wait_for_timeout(1000)
                s = await saved(p)
                if s: break
            await p.screenshot(path=TMP + 'scenebrick-ui-overlay.png')
            ok('overlay finish sends png with steps cursor', bool(s) and s[-1]['name'] == 'capture-tray' and bytes(s[-1]['head'])[1:4] == b'PNG', json.dumps(s[-1]['headers']) if s else 'none')
            ok('overlay no errors', not [e for e in errs if 'clipboard' not in e], '; '.join(errs)[:400])
            # moving keeps the size; the region is whole pixels; typed text, tall regions, stray drags, outside marks, right-click, menus
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            s0 = await p.locator('.ov-size').text_content()
            await odrag(p, (400, 300), (480, 340))
            ok('overlay moving keeps the size', await p.locator('.ov-size').text_content() == s0)
            await p.keyboard.press('Enter'); await wait_saved(p)
            base = (await saved(p))[-1]['n']
            ok('overlay region is whole pixels', (await saved(p))[-1]['headers']['x-region'].split(',')[2:] == s0.replace(' ', '').split('×'))
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.keyboard.press('t'); await p.mouse.click(300, 300); await p.wait_for_selector('.ov-text'); await p.wait_for_timeout(200); await p.keyboard.type('Hello there')
            await p.locator('[data-act="copy"]').click(); await wait_saved(p)
            s = await saved(p)
            ok('overlay open text is kept on Copy', s and s[-1]['name'] == 'capture-copy' and s[-1]['n'] > base + 200 and await p.locator('.ov-text').count() == 0)
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (0, 0), (40, 859))
            bb = await p.locator('.ov-tools:not(.ov-side)').bounding_box()
            ok('overlay toolbar on screen for a tall narrow region', bb['x'] >= 0 and bb['y'] >= 0 and bb['x'] + bb['width'] <= 1400 and bb['y'] + bb['height'] <= 860)
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.keyboard.press('b'); await odrag(p, (250, 200), (400, 300)); await p.keyboard.press('Escape')
            await odrag(p, (900, 650), (905, 655), 3)
            ok('overlay small stray drag keeps the region', await p.locator('.ov-tools:not(.ov-side)').is_visible() and await p.locator('.ov-size').text_content() == s0)
            await odrag(p, (900, 600), (1100, 750))
            ok('overlay clear drag makes a new region', await p.locator('.ov-size').text_content() != s0)
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(100)
            ok('overlay Ctrl+Z brings the old region back', await p.locator('.ov-size').text_content() == s0)
            await p.keyboard.press('Enter'); await wait_saved(p)
            oldn = (await saved(p))[-1]['n']
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.keyboard.press('Enter'); await wait_saved(p)
            plain = (await saved(p))[-1]['n']
            ok('overlay old region keeps its marks', oldn != plain, f'{oldn} vs {plain}')
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.keyboard.press('n'); await p.mouse.click(1000, 700); await p.keyboard.press('n')
            await p.keyboard.press('Enter'); await wait_saved(p)
            ok('overlay no marks outside the region', (await saved(p))[-1]['n'] == plain, f"{(await saved(p))[-1]['n']} vs {plain}")
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.keyboard.press('n'); await p.mouse.click(300, 300); await p.mouse.click(300, 300, button='right'); await p.wait_for_timeout(100)
            ok('overlay right-click after a mark keeps the capture', 'capture_cancel' not in await p.evaluate('window.__calls'))
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.mouse.click(300, 300, button='right'); await p.wait_for_timeout(100)
            ok('overlay right-click before any mark cancels', 'capture_cancel' in await p.evaluate('window.__calls'))
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.locator('[data-menu="more"]').click()
            await odrag(p, (900, 600), (1100, 750))
            ok('overlay new region starts with menus closed', await p.locator('.ov-menu').count() == 0 and await p.locator('.ov-tools:not(.ov-side)').is_visible())
            # a whole-screen capture puts both strips inside it: the tools end above the actions, never on them
            p2, _ = await page_for(b, view='overlay&m=0'); await p2.wait_for_timeout(800); await p2.keyboard.press('Enter'); await p2.wait_for_timeout(300)
            sb2, ab2 = await p2.locator('.ov-side').bounding_box(), await p2.locator('.ov-tools:not(.ov-side)').bounding_box()
            ok('whole screen: tools and actions do not overlap', sb2['y'] + sb2['height'] <= ab2['y'] or sb2['x'] + sb2['width'] <= ab2['x'], str([sb2, ab2]))
            cb = await p2.locator('[data-act="cancel"]').bounding_box()
            ok('whole screen: Close is not covered', await p2.evaluate(f"document.elementFromPoint({cb['x'] + cb['width'] / 2}, {cb['y'] + cb['height'] / 2})?.closest('button')?.dataset.act") == 'cancel')
            ok('overlay fixes no errors', not [e for e in errs if 'clipboard' not in e], '; '.join(errs)[:400])
            # a scrolling capture would grab the live screen: with a black-out on, it is refused, even when asked twice
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await odrag(p, (150, 120), (700, 500))
            await p.keyboard.press('x'); await odrag(p, (250, 200), (400, 260)); await p.keyboard.press('Escape')
            for _ in range(2):
                await p.locator('[data-menu="more"]').click(); await p.wait_for_timeout(200)
                await p.locator('[data-act="scroll"]').click(); await p.wait_for_timeout(300)
            ok('overlay: no scrolling capture over a black-out', not any(s['name'] == 'capture-scroll' for s in await saved(p)))
            # the next capture starts with the colour used last (not the tool: a double-click must still copy); the
            # first-use hint goes after three captures
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            ok('first captures show the hint', await p.locator('.ov-hint').is_visible())
            await odrag(p, (150, 120), (700, 500)); await p.locator('.ov-side [data-tool="arrow"]').click()
            await p.locator('.ov-side [data-menu="color"]').click(); await p.locator('.ov-colors button').nth(2).click()
            picked = await p.locator('.ov-side [data-menu="color"] .sw').get_attribute('style')
            for _ in range(3):
                q = await p.context.new_page(); await q.add_init_script(MOCK); await q.goto(f'{URL}?view=overlay&m=0'); await q.wait_for_timeout(700); await press_key(q)
            ok('after a few captures only the steps reminder stays', (await q.locator('.ov-hint').text_content()) == 'Steps are on', await q.locator('.ov-hint').text_content())
            await odrag(q, (150, 120), (700, 500))
            ok('the last colour comes back, no tool is left on', await q.locator('.ov-side [data-menu="color"] .sw').get_attribute('style') == picked and await q.locator('.ov-side [data-tool].on').count() == 0)
            # a double-click inside the selection copies and closes
            await q.locator('.ov-tools:not(.ov-side)').wait_for(); await q.wait_for_timeout(600)
            await q.locator('canvas.ov-canvas').dblclick(position={'x': 400, 'y': 300}); await q.wait_for_timeout(1000)
            ok('double-click copies', any(s['name'] == 'capture-copy' for s in await saved(q)), str([s['name'] for s in await saved(q)]) + str(await q.evaluate('window.__calls.slice(-6)')))
            ok('capture speed is kept for Settings', await q.evaluate("JSON.parse(localStorage.getItem('ov.speed') || '[]').length") >= 1)
        if 'viewer' in which:
            # a picture opened from Windows (SceneBrick as the default viewer) opens to look at: no tool marks it, and
            # the arrow keys go through its folder in name order
            p, errs = await page_for(b, before="window.__start = ['/pics/shot 2.png']"); await p.wait_for_timeout(800)
            ok('opens in Edit', await p.locator('.ed-cv').count() == 1)
            ok('opens to look, no tool picked', await p.locator('[data-t="view"].on').count() == 1)
            bb = await p.locator('.ed-cv').bounding_box(); cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
            px = lambda: p.evaluate(f"(() => {{ const c = document.querySelector('.ed-cv'), r = c.getBoundingClientRect(), d = devicePixelRatio; return Array.from(c.getContext('2d').getImageData(({cx} - r.left) * d, ({cy} - r.top) * d, 1, 1).data); }})()")
            await p.mouse.move(cx - 100, cy); await p.mouse.down(); await p.mouse.move(cx + 100, cy + 40, steps=5); await p.mouse.up(); await p.wait_for_timeout(200)
            await p.locator('.side button[data-p="home"]').click(); await p.wait_for_timeout(500)
            ok('a drag only pans: nothing to save', await p.locator('.dlg').count() == 0 and await p.locator('h1').count() >= 1)
            p, errs = await page_for(b, before="window.__start = ['/pics/shot 2.png']"); await p.wait_for_timeout(800)
            await p.locator('.ed-cv').click(); await p.keyboard.press('ArrowRight'); await p.wait_for_timeout(900)
            reads = [c for c in await p.evaluate('window.__calls') if c == 'read_start_file']
            ok('right arrow opens the next picture in the folder', len(reads) == 2 and 'shot 10' in (await p.locator('main').text_content()), str(reads))
            await p.keyboard.press('ArrowLeft'); await p.wait_for_function("document.querySelector('main').textContent.includes('shot 2')", timeout=8000)
            await p.keyboard.press('ArrowLeft')
            try: await p.wait_for_function("document.querySelector('main').textContent.includes('shot 1')", timeout=8000)
            except Exception: pass
            ok('left arrow goes back through the folder', 'shot 1' in (await p.locator('main').text_content()))
            await p.keyboard.press('p'); await p.mouse.move(cx - 80, cy); await p.mouse.down(); await p.mouse.move(cx + 80, cy, steps=5); await p.mouse.up()
            ok('picking a tool starts editing', await p.locator('[data-t="brush"].on').count() == 1)
            await p.click('.ed-tools [data-a="more"]'); await p.click('[data-t="view"]'); await p.keyboard.press('ArrowRight'); await p.wait_for_timeout(600)
            ok('unsaved changes ask before moving on', await p.locator('.dlg').count() == 1)
            ok('viewer no errors', not errs, '; '.join(errs)[:300])
        if 'quick' in which:
            # Quick view: its own small page (no Studio), the folder with the arrow keys, Edit, and Delete to the Recycle Bin
            p, errs = await page_for(b, view='viewer', before="window.__view = ['/pics/shot 2.png', Date.now() - 50]"); await p.wait_for_timeout(600)
            ok('quick view shows the picture', await p.evaluate("document.querySelector('.vw-img').naturalWidth") == 800)
            ok('quick view loads no Studio', await p.locator('.side').count() == 0 and 'lib_info' not in await p.evaluate('window.__calls'))
            ok('quick view shows its place in the folder', (await p.locator('.vw-pos').text_content()) == '2 of 3' and window_title_ok(await p.evaluate('window.__title'), 'shot 2.png'))
            ok('neighbours are read ahead', sorted(c for c in await p.evaluate('window.__calls') if c == 'view_read') == ['view_read'] * 3)
            await p.keyboard.press('ArrowRight'); await p.wait_for_timeout(200)
            ok('right arrow shows the next picture', (await p.locator('.vw-pos').text_content()) == '3 of 3')
            await p.keyboard.press('ArrowRight'); await p.wait_for_timeout(200)
            ok('the folder wraps round', (await p.locator('.vw-pos').text_content()) == '1 of 3')
            t0 = await p.evaluate("document.querySelector('.vw-img').style.transform")
            await p.mouse.move(700, 400); await p.mouse.wheel(0, -300); await p.wait_for_timeout(100)
            ok('the wheel zooms by moving the picture only', await p.evaluate("document.querySelector('.vw-img').style.transform") != t0 and await p.evaluate("document.querySelectorAll('canvas').length") == 0)
            await p.keyboard.press('0'); await p.keyboard.press('r'); await p.wait_for_timeout(100)
            ok('R turns the view', 'rotate(90deg)' in await p.evaluate("document.querySelector('.vw-img').style.transform"))
            await p.keyboard.press('Delete'); await p.wait_for_timeout(150)
            ok('Delete asks first', await p.locator('.vw-ask').is_visible() and not await p.evaluate('window.__trashed'))
            await p.keyboard.press('Escape'); await p.wait_for_timeout(100)
            ok('Esc keeps the picture', await p.locator('.vw-ask').is_hidden() and not await p.evaluate('window.__trashed') and not await p.evaluate('window.__closed'), str([await p.locator('.vw-ask').is_hidden(), await p.evaluate('window.__trashed'), await p.evaluate('window.__closed')]))
            await p.keyboard.press('Delete'); await p.locator('.vw-ask [data-a="yes"]').click(); await p.wait_for_timeout(400)
            ok('Delete moves it to the Recycle Bin and shows the next', await p.evaluate('window.__trashed') == ['/pics/shot 1.png'] and (await p.locator('.vw-pos').text_content()) == '1 of 2')
            await p.keyboard.press('e'); await p.wait_for_timeout(200)
            ok('E hands the picture to Edit', await p.evaluate('window.__edited') == '/pics/shot 2.png')
            await p.wait_for_timeout(2300)
            ok('the bar hides when the mouse rests', await p.locator('.vw-bar.off').count() == 1)
            await p.mouse.move(500, 300); await p.wait_for_timeout(50)
            ok('and comes back when it moves', await p.locator('.vw-bar.off').count() == 0)
            await p.mouse.move(500, 300)
            ib = await p.locator('.vw-img').bounding_box(); ix, iy = ib['x'] + ib['width'] / 2, ib['y'] + ib['height'] / 2
            await p.mouse.click(ix, iy); await p.wait_for_timeout(100)
            ok('a click on the picture starts no drag', not await p.evaluate('window.__dragged'))
            await p.mouse.move(ix, iy); await p.mouse.down(); await p.mouse.move(ix + 30, iy + 10, steps=4); await p.mouse.up(); await p.wait_for_timeout(100)
            ok('dragging the picture takes the file out', await p.evaluate('window.__dragged') == ['/pics/shot 2.png'])
            ok('quick view has a copy-text button', await p.locator('.vw-bar [data-a="text"]').count() == 1)
            await p.keyboard.press('t'); await p.wait_for_function("document.body.textContent.includes('words copied') || document.body.textContent.includes('No text')", timeout=60000)
            ok('T copies the text in the picture', 'shot 2' in (await p.evaluate('navigator.clipboard.readText()')), await p.evaluate('navigator.clipboard.readText()'))
            ok('quick view speed is kept for Settings', await p.evaluate("JSON.parse(localStorage.getItem('view.speed') || '[]').length") >= 1)
            # opened again from Windows while open: read again (it may have changed), and the one waiting is taken
            await p.evaluate("(async () => { window.__view = ['/pics/shot 2.png', Date.now()]; })()")
            await p.evaluate("(async () => { const c = new OffscreenCanvas(300, 200); c.getContext('2d').fillRect(0, 0, 300, 200); window.__changed = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); })()")
            await p.evaluate("window.__seedFolder = async () => { window.__folder['/pics/shot 2.png'] = window.__changed; }")
            await p.evaluate("window.__emit('view-open')"); await p.wait_for_timeout(500)
            ok('opening a changed picture again shows it as it is now', await p.evaluate("document.querySelector('.vw-img').naturalWidth") == 300)
            await p.keyboard.press('Delete'); await p.wait_for_timeout(100); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Enter'); await p.wait_for_timeout(300)
            ok('Enter in the delete question deletes', '/pics/shot 2.png' in (await p.evaluate('window.__trashed') or []))
            ok('quick view no errors', not errs, '; '.join(errs)[:300])
        if 'note' in which:
            p, errs = await page_for(b, view='note', before="window.__note = { text: 'ss4 saved in Case 1 and copied', collection: 'Case 1', file: 'ss1.png' }"); await p.wait_for_timeout(500)
            ok('the note says what was saved', 'ss4 saved in Case 1' in (await p.locator('.nt p').text_content()) and await p.locator('.nt img').count() == 1)
            await p.locator('.nt [data-a="edit"]').click(); await p.wait_for_timeout(100)
            ok('Edit on the note opens the picture', await p.evaluate('window.__noteAct') == {'action': 'edit', 'collection': 'Case 1', 'file': 'ss1.png'})
            p, errs2 = await page_for(b, view='note', before="window.__note = { text: '3 added to Case 1', collection: 'Case 1', file: '' }"); await p.wait_for_timeout(400)
            ok('a note about several pictures has no Edit', await p.locator('.nt [data-a="edit"]').count() == 0 and await p.locator('.nt [data-a="show"]').count() == 1)
            await p.evaluate("document.body.style.height = document.querySelector('.nt').style.height = '50px'"); await p.mouse.move(1390, 850); await p.mouse.move(1399, 859); await p.wait_for_timeout(5600)
            ok('the note closes itself', (await p.evaluate('window.__noteAct') or {}).get('action') == 'close')
            p, errs3 = await page_for(b, view='note', hash='&watch=AI%20app%3A%20%3Cb%3EHelper%3C%2Fb%3E%20is%20watching%20part%20of%20your%20screen%20for%20%E2%80%9CBackup%20finished%E2%80%9D', before="window.__note = { text: 'x', collection: 'Case 1', file: '' }"); await p.set_viewport_size({'width': 360, 'height': 92}); await p.wait_for_timeout(300)
            r = await p.evaluate("[document.querySelector('.nt-stop').getBoundingClientRect().right, document.querySelector('.nt p').scrollHeight - document.querySelector('.nt p').clientHeight]"); ok('a note that an AI app watches says who and what, with Stop', '<b>Helper</b> is watching' in await p.locator('.nt p').text_content() and await p.locator('.nt-stop').is_visible() and r[0] <= 352 and r[1] <= 0, r); await p.screenshot(path=os.path.join(os.environ.get('SHOTS', '/tmp'), 'watchnote.png')); errs2 += errs3
            ok('note no errors', not errs and not errs2, '; '.join(errs + errs2)[:300])
            # a card's grip drags the picture (or every selected one) out of the app
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('.card').first.hover(); await p.wait_for_timeout(100)
            gb = await p.locator('.card [data-c="dragout"]').first.bounding_box(); gx, gy = gb['x'] + gb['width'] / 2, gb['y'] + gb['height'] / 2
            await p.mouse.click(gx, gy); await p.wait_for_timeout(100)
            ok('a click on the grip starts no drag', not await p.evaluate('window.__dragged'))
            await p.mouse.move(gx, gy); await p.mouse.down(); await p.mouse.move(gx + 40, gy + 20, steps=4); await p.mouse.up(); await p.wait_for_timeout(200)
            ok('a card drags out from its grip', await p.evaluate('window.__dragged') == ['ss1.png'], str(await p.evaluate('window.__dragged')))
            n0 = await p.locator('.card').count()
            await p.evaluate("""(async () => { const dt = new DataTransfer(); const c = new OffscreenCanvas(40, 30); c.getContext('2d').fillRect(0, 0, 40, 30);
              dt.items.add(new File([await c.convertToBlob()], 'ss1.png', { type: 'image/png' }));
              document.querySelector('main').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()"""); await p.wait_for_timeout(500)
            ok('our own picture dropped back on Studio is not added again', await p.locator('.card').count() == n0)
            await p.evaluate("window.__emit('drag-done')"); await p.wait_for_timeout(400)
            # Batch takes pictures sent from Explorer
            p, errs = await page_for(b, hash='#batch', before="window.__batchFiles = ['/pics/shot 1.png', '/pics/shot 2.png']"); await p.wait_for_timeout(500)
            ok('Batch takes pictures sent from Explorer', '2 pictures' in (await p.locator('.bt-count').text_content()))
        if 'batch' in which:
            p, errs = await page_for(b, hash='#batch'); await p.evaluate('window.__seedFolder()'); await p.wait_for_timeout(200)
            ok('batch page opens from the side bar', await p.locator('.side button[data-p="batch"].on').count() == 1 and await p.locator('h1').text_content() == 'Batch')
            await p.locator('[data-a="folder"]').click(); await p.wait_for_timeout(300)
            ok('a folder adds its pictures', '3 pictures' in (await p.locator('.bt-count').text_content()))
            await p.locator('[data-a="folder"]').click(); await p.wait_for_timeout(300)
            ok('the same picture is not added twice', '3 pictures' in (await p.locator('.bt-count').text_content()))
            await p.select_option('[data-a="add"]', 'crop'); await p.select_option('[data-a="add"]', 'watermark'); await p.wait_for_timeout(200)
            ok('steps are added in order', await p.locator('.bt-step b').all_text_contents() == ['Resize', 'Crop to a shape', 'Watermark'])
            await p.locator('.bt-step').nth(2).locator('[data-a="up"]').click(); await p.wait_for_timeout(100)
            ok('a step moves up', (await p.locator('.bt-step b').all_text_contents())[1] == 'Watermark')
            await p.fill('[data-o="name"]', '{n}-{name}')
            ok('the name preview follows the pattern', (await p.locator('.bt-preview').text_content()) == '1-shot 1.jpg', await p.locator('.bt-preview').text_content())
            await p.locator('[data-a="run"]').click(); await p.wait_for_timeout(300)
            ok('a run needs a folder first', not await p.evaluate('window.__batch'))
            await p.evaluate("window.__pickDir = '/out'"); await p.locator('[data-a="dir"]').click(); await p.wait_for_timeout(200)
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('document.querySelector(".bt-sum")', timeout=15000)
            out = await p.evaluate("window.__batch.map(x => ({ name: x.name, bytes: Array.from(x.bytes) }))")
            ok('every picture comes out, named by the pattern', [o['name'] for o in out] == ['1-shot 1.jpg', '2-shot 2.jpg', '3-shot 10.jpg'], str([o['name'] for o in out]))
            from PIL import Image
            im = Image.open(io.BytesIO(bytes(out[0]['bytes'])))
            ok('results are JPEG, cropped square, with no notes', im.format == 'JPEG' and im.size == (500, 500) and 'exif' not in im.info, f'{im.format} {im.size}')
            ok('results list shows each picture', '3 done' in (await p.locator('.bt-sum').text_content()) and await p.locator('.bt-table tr').count() == 3)
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('window.__batch.length >= 6', timeout=15000)
            ok('a second run never writes over the first', (await p.evaluate("window.__batch.map(x => x.name)"))[3] == '1-shot 1 (2).jpg')
            # Stop between pictures
            await p.evaluate("window.__delay = { read_start_file: 500 }")
            await p.locator('[data-a="run"]').click(); await p.wait_for_timeout(600); await p.locator('[data-a="stop"]').click(); await p.wait_for_timeout(1500)
            ok('Stop ends the run between pictures', await p.evaluate("window.__batch.length") < 9 and await p.locator('[data-a="run"]').is_visible(), str(await p.evaluate("window.__batch.length")))
            await p.evaluate("window.__delay = {}")
            # into a new collection, kept as PNG
            await p.locator('input[name="to"][value="collection"]').check(); await p.wait_for_timeout(100)
            ok('a collection takes PNG, so no other kind is offered', await p.locator('[data-o="format"]').count() == 0 and (await p.locator('.bt-preview').text_content()).endswith('.png'), await p.locator('.bt-preview').text_content())
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('document.querySelector(".bt-sum") && !document.querySelector("[data-a=stop]")', timeout=15000); await p.wait_for_timeout(300)
            colls = await p.evaluate("Object.keys(window.__lib).filter(k => k.startsWith('Batch'))")
            ok('results can go to a new collection', len(colls) == 1 and await p.evaluate(f"window.__lib[{json.dumps(colls[0])}].items.length") == 3 if colls else False, str(colls))
            # presets
            await p.locator('[data-a="keep"]').click(); await p.wait_for_timeout(200)
            await p.locator('.dlg input').fill('Web square'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(300)
            ok('steps can be kept as a preset', 'Web square' in (await p.locator('[data-a="preset"]').text_content()))
            await p.locator('.bt-step').nth(0).locator('[data-a="del"]').click(); await p.wait_for_timeout(100)
            await p.select_option('[data-a="preset"]', label='Web square'); await p.wait_for_timeout(200)
            ok('a preset brings its steps back', await p.locator('.bt-step').count() == 3)
            ok('the chosen preset stays chosen', await p.locator('[data-a="preset"] option:checked').text_content() == 'Web square')
            await p.locator('[data-a="forget"]').click(); await p.wait_for_timeout(300)
            ok('a chosen preset can be removed', 'Web square' not in (await p.locator('[data-a="preset"]').text_content()))
            # the same name for every result: a new collection numbers them instead of failing
            await p.locator('[data-o="name"]').fill('holiday'); await p.wait_for_timeout(50)
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('document.querySelector(".bt-sum") && !document.querySelector("[data-a=stop]")', timeout=15000); await p.wait_for_timeout(300)
            colls = await p.evaluate("Object.keys(window.__lib).filter(k => k.startsWith('Batch'))")
            labels = sorted(await p.evaluate(f"window.__lib[{json.dumps(colls[-1])}].items.map(i => i.label)")) if colls else []
            ok('one name for all: numbered, none fail', labels == ['holiday', 'holiday (2)', 'holiday (3)'] and await p.locator('.bt-sum .bad').count() == 0, str(labels))
            # a double-click on Run is one run, not a run and a stop
            await p.evaluate("window.__delay = { lib_save_named: 150 }")
            await p.locator('[data-a="run"]').dblclick(); await p.wait_for_function('document.querySelector(".bt-sum") && !document.querySelector("[data-a=stop]")', timeout=15000); await p.wait_for_timeout(300)
            ok('a double-click on Run is not a Stop', (await p.locator('.bt-sum b').text_content()).startswith('3 done'), await p.locator('.bt-sum').text_content())
            await p.evaluate("window.__delay = {}")
            await p.locator('[data-o="name"]').fill('{name}')
            # pictures dropped on the page join the list
            await p.evaluate("""(async () => { const dt = new DataTransfer(); const c = new OffscreenCanvas(40, 30); c.getContext('2d').fillRect(0, 0, 40, 30);
              dt.items.add(new File([await c.convertToBlob()], 'dropped.png', { type: 'image/png' })); dt.items.add(new File(['x'], 'notes.txt'));
              document.querySelector('main').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()"""); await p.wait_for_timeout(400)
            ok('dropped pictures join the list', '4 pictures' in (await p.locator('.bt-count').text_content()), await p.locator('.bt-count').text_content())
            ok('batch no errors', not errs, '; '.join(errs)[:300])
        if 'automate' in which:
            p, errs = await page_for(b, hash='#automate')
            await p.wait_for_timeout(600)
            await p.locator('[data-id="email"] [data-a="run"]').click(); await p.wait_for_timeout(4000)
            s = await saved(p)
            ok('automate small-for-email zip', bool(s) and bytes(s[-1]['head'])[:2] == b'PK', s[-1]['name'] if s else '')
            ok('automate no errors', not errs, '; '.join(errs)[:300])
        if 'settings' in which:
            p, errs = await page_for(b, hash='#settings')
            ok('settings renders', await p.locator('select').count() >= 8)
            # Print Screen may go to Windows' own capture tool: the note says so, and goes when another key is picked
            ok('Print Screen note shows', await p.locator('.hk-note').count() == 1)
            await p.select_option('select[name="hotkey"]', 'Ctrl+Shift+S'); await p.wait_for_timeout(400)
            ok('note goes with another key', await p.locator('.hk-note').count() == 0)
            await p.select_option('select[name="hotkey"]', 'PrintScreen'); await p.wait_for_timeout(400)
            ok('note comes back with Print Screen', await p.locator('.hk-note').count() == 1)
            await p.locator('[data-a="ps-take"]').click(); await p.wait_for_timeout(300)
            ok('one click takes Print Screen from Windows', await p.evaluate('window.__psTaken') is True and await p.locator('[data-a="ps-back"]').count() == 1)
            note = await p.locator('.hk-note').text_content()
            ok('until a sign-out it says Print Screen works only after one, and the second key until then', 'sign out' in note and 'Ctrl+Shift+X' in note, note)
            await p.select_option('select[name="hotkey"]', 'Ctrl+Shift+S'); await p.wait_for_timeout(400)
            ok('while SceneBrick holds Print Screen, it can be given back with any key', await p.locator('[data-a="ps-back"]').count() == 1)
            await p.locator('[data-a="ps-back"]').click(); await p.wait_for_timeout(300)
            await p.select_option('select[name="hotkey"]', 'PrintScreen'); await p.wait_for_timeout(400)
            ok('and one click gives it back', await p.evaluate('window.__psTaken') is False and await p.locator('[data-a="ps-take"]').count() == 1)
            # a Store copy can't change Windows' setting: it says what to do and opens Windows' page, and never says it is done
            await p.evaluate("window.__psHand = true"); await p.select_option('select[name="hotkey"]', 'Ctrl+Shift+S'); await p.wait_for_timeout(300)
            await p.select_option('select[name="hotkey"]', 'PrintScreen'); await p.wait_for_timeout(400)
            await p.locator('[data-a="ps-take"]').click(); await p.wait_for_timeout(300); note = await p.locator('.hk-note').text_content()
            ok('a Store copy sends the person to Windows\' settings', 'Turn it off there' in note and "Open Windows' settings" in note and await p.locator('[data-a="ps-back"]').count() == 0, note)
            await p.evaluate("window.__psHand = false; window.__psTaken = false")
            await p.locator('[data-a="licences"]').click(); await p.wait_for_selector('.licences', timeout=5000); text = await p.locator('.licences').text_content()
            ok('Licences lists the parts that ship, with their texts', all(t in text for t in ('ONNX Runtime Web', 'Mozilla Public License', 'exifr', 'Patrick Hand')), len(text))
            await p.keyboard.press('Escape'); await p.wait_for_timeout(200)
            # the screenshots folder comes from the app's own folder dialog
            await p.evaluate("window.__pick = ['/home/test/New place']")
            await p.locator('[data-a="root"]').click(); await p.wait_for_timeout(500)
            ok('folder picked in the app is used', await p.evaluate("window.__calls.includes('pick') && window.__calls.includes('lib_set_root')"))
            await p.evaluate("localStorage.setItem('ov.speed', JSON.stringify([90, 120, 110, 300, 100]))"); await p.reload(); await p.wait_for_timeout(800)
            ok('settings shows capture speed', '110 ms usually' in (await p.locator('main').text_content()) and '300 ms at the slowest' in (await p.locator('main').text_content()))
            # AI apps and AI tools (MCP): both off at first; tool programs are added and removed here
            ok('AI apps start off', await p.locator('select[name="ai_mode"]').input_value() == 'off' and await p.locator('select[name="mcp_client"]').input_value() == 'false')
            ok('the command for an AI app is shown', '--mcp' in (await p.locator('.mcp-cmd').text_content()))
            await p.select_option('select[name="ai_mode"]', 'look'); await p.wait_for_timeout(300)
            ok('letting AI apps in is saved', await p.evaluate('window.__aiMode') == 'look')
            # nothing is shared until it is ticked, Evidence never is, and Collect says what AI apps can see
            ok('no collection is shared at first', await p.locator('[data-ai]').count() == 1 and not await p.locator('[data-ai]').first.is_checked() and '0 of 1' in await p.locator('.ai').inner_text())
            ok('private details are hidden at first', await p.locator('[data-hide]').is_checked())
            await p.locator('[data-ai]').first.check(); await p.wait_for_timeout(200)
            ok('ticking shares the collection', await p.evaluate("window.__lib['Case 1'].ai") is True and '1 of 1' in await p.locator('.ai').inner_text())
            await p.fill('[data-words]', 'Acme'); await p.locator('[data-hide]').click(); await p.wait_for_timeout(300)
            ok('words and hiding are saved', (await p.evaluate('window.__savedSettings'))['mcp_words'] == 'Acme' and (await p.evaluate('window.__savedSettings'))['mcp_hide'] is False)
            await p.evaluate("(() => { window.__lib['Proof'] = { next: 1, evidence: true, created: 1, items: [], files: {}, scenes: {} }; window.__aiLog = [{ at: Date.now(), tool: 'compare_pictures', collection: 'Case 1', files: ['ss1.png', 'ss2.png'], who: 'Helper', outcome: 'completed' }]; window.__drafts = { 'Case 1': { d1: JSON.stringify({ id: 'd1', title: 'AI says port down', closed: true, shots: [{ file: 'ss1.png', sha: '' }, { file: 'ss2.png', sha: '' }], comparisons: [{ a: 'ss1.png', b: 'ss2.png', finds: [{ kind: 'value', label: 'x', state: 'yes' }] }] }) } }; })()")
            await p.click('.side [data-p="collect"]'); await p.wait_for_selector('.card, .empty', timeout=8000); await p.wait_for_timeout(500); ok('Collect says AI apps can see it', await p.locator('[data-a="ai"]').is_visible())
            await p.click('[data-a="incident"]'); await p.wait_for_selector('.in'); t = await p.locator('.in').inner_text()
            ok('a draft from an AI app is taken in and marked', 'Drafted by an AI app' in t and await p.locator('.in .tu-title').input_value() == 'AI says port down' and await p.evaluate("Object.keys(window.__drafts['Case 1']).length") == 0)
            ok('it can confirm nothing and close nothing itself', '1 not confirmed' in t and await p.locator('[data-a="closed"]').get_attribute('aria-pressed') == 'false', t[:200])
            await p.click('.side [data-p="settings"]'); await p.wait_for_selector('.ai'); await p.locator('.ai summary').click(); t = await p.locator('.ai').inner_text()
            ok('Evidence is never offered, and what AI apps did is listed', await p.locator('[data-ai]').count() == 1 and 'never shared' in t and 'Compared ss1.png, ss2.png' in t, t[:300])
            await p.locator('.ai').scroll_into_view_if_needed(); await p.locator('.tile:has(.ai)').screenshot(path=TMP + 'scenebrick-ui-ai.png')
            await p.locator('[data-a="mcp-add"]').click(); await p.wait_for_timeout(200)
            await p.locator('.dlg [name="name"]').fill('Pics')
            await p.locator('.dlg [name="cmd"]').fill('"C:\\My Tools\\pics.exe" --stdio --size 512')
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(300)
            sv = await p.evaluate('window.__mcpServers')
            ok('a tool program is added, its quoted path kept whole', sv == [{'name': 'Pics', 'command': 'C:\\My Tools\\pics.exe', 'args': ['--stdio', '--size', '512']}], json.dumps(sv))
            ok('and listed', await p.locator('.mcp-list .row').count() == 1)
            await p.locator('[data-a="mcp-del"]').click(); await p.wait_for_timeout(300)
            ok('and removed', await p.evaluate('window.__mcpServers') == [] and await p.locator('.mcp-list .row').count() == 0)
            ok('settings no errors', not errs, '; '.join(errs)[:300])
        if 'more' in which:
            # Collect: send to phone, add pictures, card actions, stitch, project, evidence, viewer
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(600)
            await p.locator('[data-a="phone"]').click(); await p.wait_for_timeout(300)
            ok('send asks first: nothing is blacked out', await p.locator('.dlg').count() == 1 and not await p.evaluate("window.__shared"))
            await p.locator('.dlg [name="quiet"]').check(); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(300)
            sh = await p.evaluate("window.__shared")
            ok('send all to phone', sh and len(sh['files']) == 3, json.dumps(sh))
            await card_menu(p, 1, 'phone'); await p.wait_for_timeout(300)
            sh = await p.evaluate("window.__shared")
            ok('send one card to phone', sh and sh['files'] == ['ss2.png'], json.dumps(sh))
            await p.evaluate("window.__pick = ['/home/test/Downloads/IMG_1.jpg', '/home/test/Downloads/IMG_2.png']")
            await p.locator('[data-a="add"]').click(); await p.wait_for_timeout(800)
            ok('add pictures imports 2', await p.locator('.card').count() == 5, str(await p.locator('.card').count()))
            await p.evaluate("window.__pick = null")
            await p.locator('.card').nth(0).click(); await p.locator('.card').nth(1).click(modifiers=['Control'])
            await p.locator('[data-a="phone"]').click(); await p.wait_for_timeout(300)
            ok('send selected to phone', len((await p.evaluate("window.__shared"))['files']) == 2)
            await p.locator('[data-a="stitch"]').click(); await p.wait_for_timeout(800)
            ok('stitch adds a picture', await p.locator('.card').count() == 6)
            await card_menu(p, 0, 'rename'); await p.wait_for_timeout(200)
            await p.fill('.dlg input', 'Login page'); await p.keyboard.press('Enter'); await p.wait_for_timeout(500)
            ok('rename card', await p.evaluate("window.__lib['Case 1'].items[0].label") == 'Login page')
            await p.locator('.card').nth(0).hover(); await p.locator('.card').nth(0).locator('[data-c="copy"]').click(); await p.wait_for_timeout(300)
            await card_menu(p, 0, 'pin'); await p.wait_for_timeout(300)
            calls = await p.evaluate("window.__calls")
            ok('card copy and pin', 'copy_bytes' in calls and 'pin_bytes' in calls)
            await p.locator('.card').nth(0).dblclick(); await p.wait_for_timeout(800)
            await p.locator('.viewer [data-v="info"]').click(); await p.wait_for_timeout(800)
            ok('viewer info shows sha', 'SHA' in (await p.locator('body').inner_text()))
            await p.locator('.viewer [data-v="next"]').click(); await p.wait_for_timeout(300)
            await p.locator('.viewer [data-v="close"]').last.click(); await p.wait_for_timeout(300)
            await p.select_option('[data-more]', 'pack'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(2500)
            s = await saved(p)
            ok('project file is a zip', bool(s) and s[-1]['name'].endswith('.scenebrick') and bytes(s[-1]['head'])[:2] == b'PK', s[-1]['name'] if s else '')
            await p.select_option('[data-more]', 'evidence'); await p.wait_for_timeout(300)
            await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(500)
            await p.evaluate("window.__shared = null")
            await p.locator('[data-a="phone"]').click(); await p.wait_for_timeout(300)
            ok('evidence asks before sending', await p.locator('.dlg').count() == 1 and not await p.evaluate("window.__shared"))
            await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(300)
            ok('evidence sends after yes', bool(await p.evaluate("window.__shared")))
            await p.locator('[data-a="verify"]').click(); await p.wait_for_timeout(500)
            ok('verify shows all originals match', 'All originals match' in (await p.locator('.dlg').text_content()))
            ok('verify shows the history fingerprint', 'ab12cd34ef56ab12' in (await p.locator('.dlg').text_content()))
            await p.screenshot(path=TMP + 'scenebrick-ui-verify.png')
            ok('verify dialog fits the window', (await p.locator('.dlg').bounding_box())['height'] < 500, str((await p.locator('.dlg').bounding_box())['height']))
            await p.locator('.dlg [data-copyfp]').click(timeout=3000); await p.wait_for_timeout(200)
            ok('fingerprint copy leaves the dialog open', await p.locator('.dlg').count() == 1)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(200)
            await card_menu(p, 0, 'delete'); await p.wait_for_timeout(300)
            if await p.locator('.dlg').count(): await p.locator('.dlg button.primary').click(); await p.wait_for_timeout(500)
            ok('delete card', 'lib_delete' in await p.evaluate("window.__calls"))
            await p.screenshot(path=TMP + 'scenebrick-ui-collect2.png')
            ok('collect actions no errors', not [e for e in errs if 'clipboard' not in e.lower()], '; '.join(errs)[:400])
            # Home tiles
            p, errs = await page_for(b)
            await p.locator('.tile[data-a="cli"]').click(); await p.wait_for_timeout(300)
            await p.fill('.dlg textarea', 'A:/# show router interface\nInterface  IP  Adm  Opr\nsystem  10.0.0.1/32  Up  Up')
            await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(1200)
            ok('cli to picture saved', any(i['label'].startswith('CLI') for i in await p.evaluate("window.__lib['Case 1'].items")))
            await p.locator('.tile[data-a="region"]').click(); await p.wait_for_timeout(300)
            ok('region tile starts capture', 'capture_start' in await p.evaluate("window.__calls"))
            await p.locator('.tile[data-a="steps"]').click(); await p.wait_for_timeout(300)
            ok('steps tile toggles', 'set_steps' in await p.evaluate("window.__calls"))
            ok('home tiles no errors', not errs, '; '.join(errs)[:300])
            # Recycle bin
            p, errs = await page_for(b, hash='#recycle'); await p.wait_for_timeout(600)
            ok('recycle lists item', 'ss9' in await p.locator('.page').inner_text())
            await p.locator('[data-c="restore"]').first.click(); await p.wait_for_timeout(400)
            ok('recycle restore', 'lib_restore' in await p.evaluate("window.__calls"))
            # deleting for good asks first
            p, errs = await page_for(b, hash='#recycle'); await p.wait_for_timeout(600)
            await p.locator('.card').first.hover(); await p.locator('.card [data-c="purge"]').first.click(); await p.wait_for_timeout(300)
            ok('delete for good asks first', await p.locator('.dlg').count() == 1 and 'lib_purge' not in await p.evaluate("window.__calls"))
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(400)
            ok('delete for good after yes', 'lib_purge' in await p.evaluate("window.__calls"))
            ok('recycle no errors', not errs, '; '.join(errs)[:300])
            # Settings: change theme
            p, errs = await page_for(b, hash='#settings'); await p.wait_for_timeout(400)
            await p.select_option('select[name="theme"]', 'dark'); await p.wait_for_timeout(400)
            ok('settings theme saved', 'set_settings' in await p.evaluate("window.__calls"))
            await p.screenshot(path=TMP + 'scenebrick-ui-settings-dark.png')
            ok('settings change no errors', not errs, '; '.join(errs)[:300])
            # Pin window
            p, errs = await page_for(b, view='pin&id=1'); await p.wait_for_timeout(600)
            ok('pin shows picture', await p.locator('img,canvas').count() >= 1)
            ok('pin no errors', not [e for e in errs if 'window' not in e.lower()], '; '.join(errs)[:300])
            # Overlay keyboard actions
            for key, act in [('Control+c', 'copy'), ('Control+s', 'saveas')]:
                p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
                await p.mouse.move(150, 120); await p.mouse.down(); await p.mouse.move(700, 500, steps=6); await p.mouse.up()
                # the redaction goes over the line of text with the token in it
                await p.keyboard.press('x'); await p.mouse.move(200, 200); await p.mouse.down(); await p.mouse.move(700, 250, steps=4); await p.mouse.up()
                await p.keyboard.press(key)
                try: await p.wait_for_function('window.__saved.length > 0', timeout=6000)
                except Exception: pass
                s = await saved(p)
                ok(f'overlay {act}', bool(s) and s[-1]['name'] == f'capture-{act}', s[-1]['name'] if s else 'none')
                if s and act == 'copy':
                    # the hidden area is one flat colour in the file: nothing of what was under it is left
                    from PIL import Image
                    im = Image.open(io.BytesIO(bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)")))).convert('RGB')
                    k = im.width / 550
                    box = im.crop((int(60 * k), int(84 * k), int(540 * k), int(126 * k)))
                    im.save(TMP + 'scenebrick-ui-redact.png')
                    ok('hidden area keeps nothing of the picture', len(box.getcolors(1 << 16) or []) == 1, f'{len(box.getcolors(1 << 16) or [])} colours')
                    ok('saved picture carries no notes', not any(c in im.info for c in ('exif', 'Location', 'Comment')) and len(im.info.get('text', {}) if hasattr(im, 'text') else {}) == 0, str(im.info)[:80])
            p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(400)
            ok('overlay esc cancels', 'capture_cancel' in await p.evaluate("window.__calls"))
            for act in ['pin', 'edit', 'scroll']:
                p, errs = await page_for(b, view='overlay&m=0'); await p.wait_for_timeout(800)
                await p.mouse.move(150, 120); await p.mouse.down(); await p.mouse.move(700, 500, steps=6); await p.mouse.up()
                if act in ('scroll', 'private', 'saveas'): await p.locator('[data-menu="more"]').click()
                await p.locator(f'[data-act="{act}"]').click(); await p.wait_for_timeout(1200)
                s = await saved(p)
                ok(f'overlay {act}', bool(s) and s[-1]['name'] == f'capture-{act}', s[-1]['name'] if s else 'none')
                if s and act == 'copy':
                    # the hidden area is one flat colour in the file: nothing of what was under it is left
                    from PIL import Image
                    im = Image.open(io.BytesIO(bytes(await p.evaluate("Array.from(window.__saved.at(-1).bytes)")))).convert('RGB')
                    k = im.width / 550
                    box = im.crop((int(60 * k), int(84 * k), int(540 * k), int(126 * k)))
                    im.save(TMP + 'scenebrick-ui-redact.png')
                    ok('hidden area keeps nothing of the picture', len(box.getcolors(1 << 16) or []) == 1, f'{len(box.getcolors(1 << 16) or [])} colours')
                    ok('saved picture carries no notes', not any(c in im.info for c in ('exif', 'Location', 'Comment')) and len(im.info.get('text', {}) if hasattr(im, 'text') else {}) == 0, str(im.info)[:80])
                ok(f'overlay {act} no errors', not [e for e in errs if 'clipboard' not in e], '; '.join(errs)[:300])
            # Automate: every default recipe
            p, errs = await page_for(b, hash='#automate'); await p.wait_for_timeout(600)
            ids = await p.evaluate("[...document.querySelectorAll('[data-id]')].map(e => e.dataset.id)")
            for rid in ids:
                n0 = len(await saved(p))
                await p.locator(f'[data-id="{rid}"] [data-a="run"]').click()
                # recipes that read text take longer on a busy PC: wait for the result rather than a fixed time
                for _ in range(60):
                    await p.wait_for_timeout(1000)
                    if await p.locator('.dlg').count(): await p.locator('.dlg button.primary').click()
                    n1 = len(await saved(p)); items = len(await p.evaluate("window.__lib['Case 1'].items"))
                    if n1 > n0 or items > 3: break
                ok(f'automate {rid}', n1 > n0 or items > 3, f'saved {n0}->{n1}, items {items}')
            ok('automate all no errors', not errs, '; '.join(errs)[:300])
            # Draw: Mermaid paste and SVG export
            p, errs = await page_for(b, hash='#draw'); await p.wait_for_timeout(800)
            await p.locator('[data-x="paste"]').click(); await p.fill('.dlg textarea', 'graph LR\n  A[Phone] --> B[Router]\n  B --> C[Server]'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(500)
            n = await p.evaluate("document.querySelectorAll('.dw-items [data-item]').length")
            ok('draw mermaid paste', n >= 5, str(n))
            ok('draw mermaid no errors', not errs, '; '.join(errs)[:300])
        if 'keys' in which:
            # keyboard only: no mouse from here on
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(700)
            await p.locator('.card').nth(0).focus()
            await p.keyboard.press('ArrowRight')
            ok('arrow moves between cards', await p.evaluate("document.activeElement.dataset.f") == 'ss2.png')
            await p.keyboard.press('Space')
            ok('space selects card', await p.locator('.card.sel').count() == 1)
            await p.keyboard.press('Enter'); await p.wait_for_timeout(600)
            ok('enter opens viewer', await p.locator('.viewer').count() == 1)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(700)
            ok('esc closes viewer, focus back on card', await p.locator('.viewer').count() == 0 and await p.evaluate("document.activeElement.dataset.f") == 'ss2.png')
            await p.keyboard.press('F2'); await p.wait_for_timeout(300)
            ok('F2 opens rename dialog', await p.locator('.dlg[role="dialog"]').count() == 1)
            await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab')
            ok('tab stays in dialog', await p.evaluate("!!document.activeElement.closest('.dlg')"))
            await p.keyboard.press('Escape'); await p.wait_for_timeout(300)
            ok('esc closes dialog, focus returns', await p.locator('.dlg').count() == 0 and await p.evaluate("document.activeElement.dataset.f") == 'ss2.png')
            await p.keyboard.press('Control+a'); await p.wait_for_timeout(200)
            ok('ctrl+a selects all', await p.locator('.card.sel').count() == 3)
            ok('collect keys no errors', not errs, '; '.join(errs)[:300])
            # Edit: crop can be undone
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(900)
            size0 = await p.locator('[data-v="info"]').text_content()
            await p.keyboard.press('s')
            cv = await p.locator('.ed-cv').bounding_box()
            await p.mouse.move(cv['x'] + 300, cv['y'] + 200); await p.mouse.down(); await p.mouse.move(cv['x'] + 600, cv['y'] + 400, steps=4); await p.mouse.up()
            await p.locator('[data-a="crop"]').click(); await p.wait_for_timeout(400)
            size1 = await p.locator('[data-v="info"]').text_content()
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(400)
            size2 = await p.locator('[data-v="info"]').text_content()
            ok('crop then undo restores size', size1.split(' ·')[0] != size0.split(' ·')[0] and size2.split(' ·')[0] == size0.split(' ·')[0], f'{size0} | {size1} | {size2}')
            await p.keyboard.press('Control+y'); await p.wait_for_timeout(400)
            await p.locator('.side button[data-p="collect"]').click(); await p.wait_for_timeout(400)
            ok('leaving unsaved edit asks', await p.locator('.dlg').count() == 1)
            await p.keyboard.press('Escape'); await p.wait_for_timeout(300)
            ok('stay keeps the editor', await p.locator('.ed-cv').count() == 1)
            ok('edit keys no errors', not errs, '; '.join(errs)[:300])
            # Draw: add a box with Enter, Tab walks items
            p, errs = await page_for(b, hash='#draw'); await p.wait_for_timeout(700)
            await p.locator('.dw-svg').focus()
            await p.keyboard.press('r'); await p.keyboard.press('Enter'); await p.wait_for_timeout(400)
            await p.keyboard.type('Router A'); await p.keyboard.press('Enter'); await p.wait_for_timeout(300)
            await p.locator('.dw-svg').focus()
            await p.keyboard.press('Enter'); await p.wait_for_timeout(400); await p.keyboard.press('Escape')
            # nothing selected first: Tab after the last item leaves the drawing
            await p.keyboard.press('v'); await p.locator('.dw-svg').focus(); await p.keyboard.press('Escape'); await p.locator('.dw-svg').focus()
            await p.keyboard.press('Tab'); await p.wait_for_timeout(200)
            n = await p.locator('.dw-items [data-item]').count()
            ok('draw: keyboard adds boxes and Tab selects', n >= 2 and await p.locator('.dw-props [data-p="del"]').count() == 1, str(n))
            ok('draw keys no errors', not errs, '; '.join(errs)[:300])
            # canvas stays put, double-click edits, multi-line text, rotation, job gating, Ctrl+A
            p, errs = await page_for(b, hash='#draw'); await p.wait_for_timeout(800)
            svg = await p.locator('.dw-svg').bounding_box()
            await p.locator('[data-t="box"]').click(); await p.mouse.click(svg['x'] + 300, svg['y'] + 300); await p.wait_for_timeout(300)
            await p.keyboard.type('Alpha'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
            await p.keyboard.press('Escape'); await p.mouse.click(svg['x'] + 900, svg['y'] + 650); await p.wait_for_timeout(150)
            R = "document.querySelector('.dw-items [data-item^=\"DB:\"] rect').getBoundingClientRect().toJSON()"
            r0 = await p.evaluate(R); top0 = (await p.locator('.dw-top').bounding_box())['height']
            await p.mouse.move(r0['x'] + r0['width'] / 2, r0['y'] + r0['height'] / 2); await p.mouse.down(); await p.wait_for_timeout(100)
            svg1 = await p.locator('.dw-svg').bounding_box()
            await p.mouse.move(r0['x'] + r0['width'] / 2 + 100, r0['y'] + r0['height'] / 2 + 60, steps=8); await p.mouse.up(); await p.wait_for_timeout(200)
            r1 = await p.evaluate(R)
            ok('draw: selecting does not move the canvas', abs(svg1['y'] - svg['y']) < 1 and abs((await p.locator('.dw-top').bounding_box())['height'] - top0) < 1)
            ok('draw: a drag that selects moves by the pointer', abs(r1['x'] - r0['x'] - 100) < 12 and abs(r1['y'] - r0['y'] - 60) < 12, f"{r1['x']-r0['x']:.0f},{r1['y']-r0['y']:.0f}")
            await p.mouse.dblclick(r1['x'] + r1['width'] / 2, r1['y'] + r1['height'] / 2); await p.wait_for_timeout(300)
            ok('draw: double-click edits a box', await p.locator('.dw-type').count() == 1 and await p.locator('.dw-type').input_value() == 'Alpha')
            await p.locator('.dw-type').fill(''); await p.keyboard.type('Line one'); await p.keyboard.press('Shift+Enter'); await p.keyboard.type('Line two')
            ok('draw: Shift+Enter adds a line in a label', await p.locator('.dw-type').count() == 1)
            await p.keyboard.press('Enter'); await p.wait_for_timeout(200)
            await p.mouse.dblclick(r1['x'] + r1['width'] / 2, r1['y'] + r1['height'] / 2); await p.wait_for_timeout(300)
            ok('draw: line breaks survive editing', await p.locator('.dw-type').input_value() == 'Line one\nLine two')
            await p.keyboard.press('Escape'); await p.wait_for_timeout(100)
            await p.mouse.click(r1['x'] + r1['width'] / 2, r1['y'] + r1['height'] / 2); await p.locator('.dw-props [data-p="rotr"]').click(); await p.wait_for_timeout(200)
            t = await p.evaluate("[...document.querySelectorAll('.dw-items [data-item^=\"DB:\"] text')].map(t => t.textContent)")
            tf = await p.evaluate("document.querySelector('.dw-items [data-item^=\"DB:\"]').getAttribute('transform') || ''")
            ok('draw: turning a box prints no rot', 'rotate(15' in tf and not any('rot' in s for s in t), f'{tf} {t}')
            await p.keyboard.press('n'); await p.mouse.click(svg['x'] + 700, svg['y'] + 500); await p.wait_for_timeout(300)
            await p.keyboard.type('note'); await p.keyboard.press('Enter'); await p.wait_for_timeout(200); await p.keyboard.press('v')
            await p.mouse.click(svg['x'] + 5, svg['y'] + 5); await p.keyboard.press('Control+a'); await p.wait_for_timeout(200)
            ok('draw: Ctrl+A selects notes too', await p.evaluate("!!document.querySelector('.dw-items [data-item^=\"DN:\"] .sel')"))
            ok('draw QA no errors', not errs, '; '.join(errs)[:300])
            # AI tools (MCP): no button while they are off; on, a tool's form runs it and what it makes comes in
            ok('draw: no AI tools while they are off', await p.locator('[data-x="ai"]').count() == 0)
            p, errs = await page_for(b, hash='#draw', before='window.__set = { mcp_client: true }')
            items = "document.querySelectorAll('.dw-items [data-item]').length"
            n0 = await p.evaluate(items)
            await p.locator('[data-x="ai"]').click(); await p.wait_for_timeout(300)
            ok('draw: AI tools lists each program\'s tools', await p.locator('.dlg select[name="tool"] option').count() == 2)
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(200)
            ok('draw: the tool\'s form has its fields', await p.locator('.dlg [name="prompt"]').count() == 1 and await p.locator('.dlg input[type="number"][name="size"]').count() == 1 and await p.locator('.dlg select[name="style"]').count() == 1)
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(300)
            ok('draw: a needed field left empty is asked for again', await p.locator('.dlg [name="prompt"]').count() == 1 and 'is needed' in await toasts(p) and not await p.evaluate('window.__mcpCall'))
            await p.locator('.dlg [name="prompt"]').fill('a cat on a router'); await p.locator('.dlg [name="size"]').fill('512')
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(800)
            call = await p.evaluate('window.__mcpCall')
            ok('draw: the tool runs with typed values (empty ones left out)', call == {'server': 'Pics', 'tool': 'make_picture', 'args': {'prompt': 'a cat on a router', 'size': 512}}, json.dumps(call))
            ok('draw: its picture and text come into the drawing', await p.locator('.dw-items image').count() == 1 and await p.evaluate(items) == n0 + 2, f'{n0} -> {await p.evaluate(items)}')
            n1 = await p.evaluate(items)
            await p.locator('[data-x="ai"]').click(); await p.wait_for_timeout(300)
            await p.locator('.dlg select[name="tool"]').select_option('1'); await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(200)
            await p.locator('.dlg [data-v="ok"]').click(); await p.wait_for_timeout(800)
            ok('draw: a Mermaid answer becomes boxes and lines', await p.evaluate(items) >= n1 + 5, f'{n1} -> {await p.evaluate(items)}')
            ok('draw AI tools no errors', not errs, '; '.join(errs)[:300])
            # an AI app's diagram (scenebrick --diagram, from the MCP server) opens Draw with it
            p, errs = await page_for(b, hash='#draw/diagram', before='window.__diagram = "graph LR\\nIdea-->Sketch\\nSketch-->Poster"')
            await p.wait_for_timeout(500)
            txt = await p.locator('.dw-items').text_content()
            ok('draw: an AI app\'s diagram opens as boxes', all(w in txt for w in ['Idea', 'Sketch', 'Poster']), txt[:200])
            ok('draw diagram no errors', not errs, '; '.join(errs)[:300])
            # an everyday user: no network shapes, no link types in the strip
            p, errs = await page_for(b, hash='#settings'); await p.wait_for_timeout(500)
            await p.select_option('select[name="job"]', 'everyday'); await p.wait_for_timeout(400)
            await p.locator('.side button[data-p="draw"]').click(); await p.wait_for_timeout(900)
            svg = await p.locator('.dw-svg').bounding_box()
            await p.locator('[data-t="box"]').click(); await p.wait_for_timeout(200)
            chips = await p.evaluate("[...document.querySelectorAll('.dw-pop .chip')].map(c => c.textContent)")
            ok('draw: no router, switch or server shapes for everyday', not ({'Router', 'Switch', 'Server'} & set(chips)), str(chips))
            for X in (250, 600):
                await p.mouse.click(svg['x'] + X, svg['y'] + 250); await p.wait_for_timeout(300); await p.keyboard.type('B'); await p.keyboard.press('Control+Enter'); await p.wait_for_timeout(200)
            await p.locator('[data-t="link"]').click(); await p.mouse.move(svg['x'] + 250, svg['y'] + 250); await p.mouse.down(); await p.mouse.move(svg['x'] + 600, svg['y'] + 250, steps=6); await p.mouse.up(); await p.wait_for_timeout(200)
            ok('draw: no link types in the strip for everyday', await p.locator('.dw-props select[data-p="lt"]').count() == 0 and await p.locator('.dw-props select[data-p="arrow"]').count() == 1)
            # Accent colour
            p, errs = await page_for(b, hash='#settings'); await p.wait_for_timeout(600)
            await p.locator('[data-accent="blue"]').focus(); await p.keyboard.press('Enter'); await p.wait_for_timeout(300)
            acc = await p.evaluate("[document.documentElement.dataset.accent, getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()]")
            ok('accent changes to blue', acc == ['blue', '#1f63d6'], str(acc))
            await p.screenshot(path=TMP + 'scenebrick-ui-accent.png')
            ok('accent no errors', not errs, '; '.join(errs)[:300])
        if 'photo' in which:
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(1200)
            await p.locator('[data-a="auto"]').click(); await p.wait_for_timeout(500)
            ok('auto adds one edit', await p.locator('.ad-item').count() == 1 and 'screenshot' in (await p.locator('.ad-item').first.text_content()))
            await p.locator('[data-act="kind"][data-v="photo"]').click(); await p.wait_for_timeout(300)
            ok('auto switches to photo', 'photo' in (await p.locator('.ad-item').first.text_content()))
            await p.locator('[data-act="kind"][data-v="shot"]').click(); await p.wait_for_timeout(300)
            await p.select_option('select[data-act="add"]', 'tune'); await p.wait_for_timeout(300)
            sl = p.locator('input[data-k="tune.exposure"]'); await sl.focus()
            for _ in range(10): await p.keyboard.press('ArrowRight')
            ok('tune slider by keyboard', (await p.locator('[data-val="tune.exposure"]').text_content()) == '+10')
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(200)
            await p.locator('.ed-cv').click(position={'x': 5, 'y': 5}) if False else None
            await p.locator('[data-a="looks"]').click(); await p.locator('[data-look="mono"]').click(); await p.wait_for_timeout(300)
            ok('look adds its edits', await p.locator('.ad-item').count() >= 3)
            await p.locator('[data-a="split"]').click(); await p.wait_for_timeout(200)
            ok('before/after on', await p.locator('[data-a="split"]').get_attribute('aria-pressed') == 'true')
            await p.locator('.ed-top [data-mode="draw"]').click(); await p.wait_for_timeout(1200)
            ok('switch to draw keeps the picture', await p.locator('.dw-items [data-item="DP:base"]').count() == 1)
            svg = await p.locator('.dw-svg').bounding_box()
            await p.keyboard.press('t'); await p.mouse.click(svg['x'] + 400, svg['y'] + 300); await p.wait_for_timeout(300)
            await p.keyboard.type('Note'); await p.keyboard.press('Control+Enter'); await p.wait_for_timeout(300)
            await p.locator('.dw-top [data-mode="story"]').click(); await p.wait_for_timeout(1200)
            ok('story starts with this picture', await p.locator('.sy-item').count() == 1 and 'This picture' in (await p.locator('.sy-item').first.text_content()))
            await p.locator('.sy-top [data-mode="draw"]').click(); await p.wait_for_timeout(800)
            ok('draw kept its text', await p.locator('.dw-items [data-item]').count() >= 2)
            await p.locator('.dw-top [data-mode="edit"]').click(); await p.wait_for_timeout(800)
            ok('back in edit, edits kept', await p.locator('.ad-item').count() >= 3)
            n0 = len(await saved(p)); items0 = await p.evaluate("window.__lib['Case 1'].items.length")
            await p.locator('.ed-top [data-a="save"]').click()
            # a full-size save takes longer on a busy PC
            try: await p.wait_for_function("window.__lib['Case 1'].items[0].w > 1280", timeout=15000)
            except Exception: pass
            it = await p.evaluate("window.__lib['Case 1'].items[0]")
            ok('save writes framed picture with drawing', it['w'] > 1280 and await p.evaluate("window.__lib['Case 1'].items.length") == items0, json.dumps([it['w'], it['h']]))
            await p.locator('.side button[data-p="collect"]').click(); await p.wait_for_timeout(500)
            ok('after save, leaving does not ask', await p.locator('.dlg').count() == 0)
            # a saved drawing is part of the picture: no copy of the picture under it is kept, so it does not open as shapes
            await p.wait_for_selector(f".card[data-f='{it['file']}']", state='attached', timeout=15000)
            await p.evaluate("f => document.querySelector(`.card[data-f='${f}'] [data-c='edit']`).click()", it['file']); await p.wait_for_timeout(1500)
            await p.locator('.ed-top [data-mode="draw"]').click(); await p.wait_for_timeout(1200)
            texts = await p.locator('.dw-items [data-item]').all_text_contents()
            ok('saved drawing stays in the picture', await p.locator('.dw-items [data-item="DP:base"]').count() == 1 and not any('Note' in t for t in texts), str(texts)[:120])
            await p.locator('.dw-top [data-mode="edit"]').click(); await p.wait_for_timeout(600)
            await p.locator('.side button[data-p="collect"]').click(); await p.wait_for_timeout(500)
            ok('reopened drawing is not unsaved', await p.locator('.dlg').count() == 0)
            ok('photo no errors', not errs, '; '.join(errs)[:300])
            # bold and italic text in Edit
            p, errs = await page_for(b, hash='#edit/Case%201/ss2.png'); await p.wait_for_timeout(1200)
            await p.keyboard.press('t')
            ok('text style buttons show for text', await p.locator('[data-textstyle]').is_visible())
            await p.locator('[data-a="bold"]').click()
            cv = await p.locator('.ed-cv').bounding_box(); await p.mouse.click(cv['x'] + 300, cv['y'] + 300); await p.wait_for_timeout(200)
            await p.keyboard.press('Control+i'); await p.keyboard.type('Hello')
            await p.select_option('select[data-a="font"]', 'Georgia'); await p.wait_for_timeout(200)
            ok('font change keeps the text open', await p.locator('.ed-text').is_visible() and 'Georgia' in (await p.locator('.ed-text').get_attribute('style')))
            await p.locator('.ed-text').press('Enter'); await p.wait_for_timeout(300)
            ok('bold and italic set', await p.locator('[data-a="bold"]').get_attribute('aria-pressed') == 'true' and await p.locator('[data-a="italic"]').get_attribute('aria-pressed') == 'true')
            # click the text again: it opens with its style, and a new font replaces it in place
            await p.mouse.click(cv['x'] + 305, cv['y'] + 308); await p.wait_for_timeout(300)
            ok('click on text reopens it', await p.locator('.ed-text').is_visible() and await p.locator('.ed-text').input_value() == 'Hello' and await p.locator('[data-a="italic"]').get_attribute('aria-pressed') == 'true')
            await p.select_option('select[data-a="font"]', 'Consolas'); await p.wait_for_timeout(200)
            await p.locator('.ed-text').press('Enter'); await p.wait_for_timeout(300)
            ok('text no errors', not errs, '; '.join(errs)[:300])
            # edits come back after saving
            p, errs = await page_for(b, hash='#edit/Case%201/ss3.png'); await p.wait_for_timeout(1200)
            await p.evaluate("document.querySelector('.ed-looks').hidden && document.querySelector('[data-a=looks]').click()"); await p.locator('[data-look="warm"]').click(); await p.wait_for_timeout(300)
            await p.locator('.ed-top [data-a="save"]').click()
            try: await p.wait_for_function("window.__calls.includes('lib_edits_write')", timeout=15000)
            except Exception: pass
            await p.wait_for_timeout(300)
            f = await p.evaluate("window.__lib['Case 1'].items.at(-1).file")
            await p.locator('.side button[data-p="collect"]').click()
            try: await p.wait_for_selector('.ed-cv', state='detached', timeout=5000)
            except Exception: pass
            ok('reopen check really left the editor', await p.locator('.ed-cv').count() == 0)
            await p.wait_for_selector(f".card[data-f='{f}']", state='attached', timeout=15000)
            await p.evaluate("f => document.querySelector(`.card[data-f='${f}'] [data-c='edit']`).click()", f); await p.wait_for_timeout(1500)
            ok('saved edits come back on reopening', await p.locator('.ad-item').count() >= 1 and 'warm' in (await p.locator('.ad-item').first.text_content()), str(await p.locator('.ad-item').count()))
            ok('reopen no errors', not errs, '; '.join(errs)[:300])
        if 'adjust' in which:
            # Details, Vignette, Grain and LUT in the edit list; drag to reorder; the Info tab
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png'); await p.wait_for_timeout(1200)
            for k in ('details', 'vignette', 'grain'):
                await p.select_option('select[data-act="add"]', k); await p.wait_for_timeout(250)
            names = [t.strip() for t in await p.locator('.ad-item .ad-pick span').all_text_contents()]
            ok('new edits are added in order', names == ['Details', 'Vignette', 'Grain'], str(names))
            ok('grain shows its own sliders', await p.locator('input[data-k="amount"]').count() == 1 and await p.locator('input[data-k="size"]').count() == 1)
            await p.locator('input[data-k="amount"]').focus()
            for _ in range(5): await p.keyboard.press('ArrowRight')
            ok('a grain slider shows a percentage', (await p.locator('[data-val="amount"]').text_content()) == '30%', await p.locator('[data-val="amount"]').text_content())
            await p.locator('.ad-item').nth(1).locator('.ad-pick').click(); await p.wait_for_timeout(150)
            ok('vignette amount shows its sign', (await p.locator('[data-val="amount"]').text_content()) == '−40')
            # drag Grain (third) above Details (first)
            g3 = await p.locator('.ad-item').nth(2).locator('.ad-grip').bounding_box(); r1 = await p.locator('.ad-item').nth(0).bounding_box()
            await p.mouse.move(g3['x'] + g3['width'] / 2, g3['y'] + g3['height'] / 2); await p.mouse.down()
            await p.mouse.move(g3['x'] + 4, r1['y'] + 3, steps=6); await p.mouse.up(); await p.wait_for_timeout(250)
            names = [t.strip() for t in await p.locator('.ad-item .ad-pick span').all_text_contents()]
            ok('an edit moves by dragging its grip', names == ['Grain', 'Details', 'Vignette'], str(names))
            g1 = await p.locator('.ad-item').nth(0).locator('.ad-grip').bounding_box(); r3 = await p.locator('.ad-item').nth(2).bounding_box()
            await p.mouse.move(g1['x'] + g1['width'] / 2, g1['y'] + g1['height'] / 2); await p.mouse.down()
            await p.mouse.move(g1['x'] + 4, r3['y'] + r3['height'] - 2, steps=6); await p.mouse.up(); await p.wait_for_timeout(250)
            names = [t.strip() for t in await p.locator('.ad-item .ad-pick span').all_text_contents()]
            ok('and down to the end', names == ['Details', 'Vignette', 'Grain'], str(names))
            g1 = await p.locator('.ad-item').nth(0).locator('.ad-grip').bounding_box()
            await p.mouse.move(g1['x'] + g1['width'] / 2, g1['y'] + g1['height'] / 2); await p.mouse.down()
            await p.mouse.move(g1['x'] + 4, r3['y'] + r3['height'] - 2, steps=6); await p.keyboard.press('Escape'); await p.mouse.up(); await p.wait_for_timeout(250)
            names = [t.strip() for t in await p.locator('.ad-item .ad-pick span').all_text_contents()]
            ok('Escape lets go of a drag without moving', names == ['Details', 'Vignette', 'Grain'], str(names))
            # undo below goes back over the last move
            await p.locator('.ad-count').click(); await p.keyboard.press('Control+z'); await p.wait_for_timeout(250)
            names = [t.strip() for t in await p.locator('.ad-item .ad-pick span').all_text_contents()]
            ok('undo puts the order back', names == ['Grain', 'Details', 'Vignette'], str(names))
            # a LUT from a .cube file: an inverting one, then a broken one
            lines = ['LUT_3D_SIZE 3'] + [f'{1 - r / 2} {1 - g / 2} {1 - b / 2}' for b in range(3) for g in range(3) for r in range(3)]
            open(TMP + 'invert.cube', 'w').write('\n'.join(lines)); open(TMP + 'broken.cube', 'w').write('LUT_3D_SIZE 3\n0 0 0\n')
            async with p.expect_file_chooser() as fc:
                await p.select_option('select[data-act="add"]', 'lut')
            await (await fc.value).set_files(TMP + 'invert.cube'); await p.wait_for_timeout(500)
            ok('a .cube file becomes one LUT edit', 'LUT · invert' in ' '.join(await p.locator('.ad-item .ad-pick span').all_text_contents()) and (await p.locator('[data-val="amount"]').text_content()) == '100%')
            async with p.expect_file_chooser() as fc:
                await p.select_option('select[data-act="add"]', 'lut')
            await (await fc.value).set_files(TMP + 'broken.cube'); await p.wait_for_timeout(400)
            ok('a broken .cube is refused with a reason', await p.locator('.ad-item').count() == 4 and await p.evaluate("[...document.querySelectorAll('.toast')].some(t => /incomplete/.test(t.textContent))"))
            # Info: size, where it is from, the SHA-256 and camera details
            await p.locator('[data-tab="info"]').click(); await p.wait_for_timeout(600)
            info = await p.locator('.in-panel').text_content()
            ok('info shows size, capture number and collection', '1280 × 800' in info and 'ss1' in info and 'Case 1' in info, info[:200])
            ok('info shows the SHA-256 with a copy button', await p.locator('.in-sha').count() == 1 and await p.locator('[data-a="copysha"]').count() == 1)
            ok('info reads camera details', 'No camera or place details' in info and 'Reading' not in info)
            # an open Info tab follows a resize
            await p.select_option('select[data-a="transform"]', 'rr'); await p.wait_for_timeout(500)
            ok('info follows the picture while open', '800 × 1280' in (await p.locator('.in-panel').text_content()))
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(400)
            await p.locator('[data-tab="adjust"]').click(); await p.wait_for_timeout(200)
            ok('the Adjust tab comes back with its edits', await p.locator('.ad-panel').is_visible() and await p.locator('.ad-item').count() == 4)
            # saved: the picture carries the edits, and the list (LUT included) is kept to change later
            await p.locator('.ed-top [data-a="save"]').click()
            try: await p.wait_for_function("window.__calls.includes('lib_edits_write')", timeout=15000)
            except Exception: pass
            kept = await p.evaluate("Object.entries(window.__edits ?? {}).filter(([k]) => k.endsWith('.json')).map(([, v]) => v).at(-1) ?? ''")
            ok('the saved edit list keeps the new edits', all(k in kept for k in ('"details"', '"vignette"', '"grain"', '"lut"')), kept[:120])
            ok('adjust no errors', not errs, '; '.join(errs)[:300])
            # Batch: a look over every picture
            p, errs = await page_for(b, hash='#batch'); await p.evaluate('window.__seedFolder()'); await p.wait_for_timeout(200)
            await p.locator('[data-a="folder"]').click(); await p.wait_for_timeout(300)
            await p.locator('.bt-step [data-a="del"]').click(); await p.select_option('[data-a="add"]', 'look'); await p.wait_for_timeout(200)
            ok('a Look step lists the looks', await p.locator('.bt-step select[data-k="look"] option').count() >= 8)
            q, qerrs = await page_for(b, hash='#batch', before="""window.__setSettings({ looks: [{ id: 'u1', name: '<img src=x>Mine', list: [] }, { id: 'u2"><b>x', name: 'Bad id', list: [] }] })""")
            await q.wait_for_timeout(600); await q.select_option('[data-a="add"]', 'look'); await q.wait_for_timeout(200)
            opts = await q.locator('.bt-step select[data-k="look"] option').all_text_contents()
            ok('look names show as text, and a bad id is left out', '<img src=x>Mine' in opts and 'Bad id' not in opts and await q.locator('.bt-step img, .bt-step select b').count() == 0, str(opts[-3:]))
            await p.evaluate("window.__pickDir = '/out'"); await p.locator('[data-a="dir"]').click(); await p.wait_for_timeout(200)
            await p.locator('[data-a="run"]').click(); await p.wait_for_timeout(300)
            ok('a Look step needs a look first', not await p.evaluate('window.__batch') and await p.evaluate("[...document.querySelectorAll('.toast')].some(t => /Choose a look/.test(t.textContent))"))
            await p.select_option('.bt-step select[data-k="look"]', 'mono'); await p.select_option('[data-o="format"]', 'png')
            await p.locator('[data-a="run"]').click(); await p.wait_for_function('document.querySelector(".bt-sum") && !document.querySelector("[data-a=stop]")', timeout=20000)
            out = await p.evaluate("window.__batch.map(x => Array.from(x.bytes))")
            from PIL import Image
            im = Image.open(io.BytesIO(bytes(out[0]))).convert('RGB'); px = [im.getpixel((x, y)) for x in (100, 400, 700) for y in (100, 250, 400)]
            ok('the look is on every result (Mono: no colour left)', len(out) == 3 and all(max(c) - min(c) <= 3 for c in px), str(px[:3]))
            ok('batch look no errors', not errs, '; '.join(errs)[:300])
        if 'tutorial' in which:
            # Steps off after a few steps offers the tutorial; it opens with titles already suggested
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(600)
            await p.click('[data-a="steps"]'); await p.wait_for_timeout(400)
            await p.evaluate("(() => { const it = window.__lib['Case 1'].items; for (const i of it) { i.created = Date.now(); i.cursor = [200, 150]; } })()")
            await p.click('[data-a="steps"]'); await p.wait_for_timeout(500)
            ok('Steps off offers the tutorial', await p.locator('.dlg').count() == 1 and '3 steps captured' in (await p.locator('.dlg').text_content()))
            await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(800)
            ok('and opens it', await p.locator('.tu-step').count() == 3)
            for _ in range(40):
                await p.wait_for_timeout(1000)
                vals = await p.locator('.tu-step [data-k="title"]').evaluate_all('els => els.map(e => e.value)')
                if any(v.startswith('Click') for v in vals) and await p.evaluate("[...document.querySelectorAll('.toast')].some(t => /repeat|same as/i.test(t.textContent))"): break
            ok('titles are suggested as it opens, and repeats looked for', any(v.startswith('Click') for v in vals), str(vals))
            ok('steps tutorial no errors', not errs, '; '.join(errs)[:300])
            p, errs = await page_for(b, hash='#tutorial/Case%201'); await p.wait_for_timeout(1200)
            ok('tutorial lists steps', await p.locator('.tu-step').count() == 3)
            await p.locator('[data-a="titles"]').click()
            for _ in range(40):
                await p.wait_for_timeout(1000)
                if not await p.locator('[data-a="titles"][disabled]').count() and await p.evaluate("[...document.querySelectorAll('.toast')].some(t => /title|step/i.test(t.textContent))"): break
            t1 = await p.locator('.tu-step [data-k="title"]').first.input_value()
            # the click is on the password line, among other private lines: no title is better than a leak
            ok('title from a click on private text leaks nothing', 'hunter' not in t1 and 'admin@' not in t1 and '192.168' not in t1 and (t1 == '' or t1.startswith('Click')), t1)
            await p.locator('.tu-step [data-k="title"]').nth(1).fill('Check the ports'); await p.locator('.tu-step [data-k="title"]').nth(1).press('Tab')
            await p.wait_for_timeout(200)
            ok('title saved as caption', (await p.evaluate("window.__lib['Case 1'].items[1].caption")) == 'Check the ports')
            await p.locator('.tu-step').nth(2).locator('[data-a="skip"]').uncheck(); await p.wait_for_timeout(300)
            ok('skip a step', '2 of 3' in (await p.locator('.tu-sub').text_content()))
            await p.locator('[data-a="dupes"]').click(); await p.wait_for_timeout(800)
            for fmt in ['pdf', 'docx', 'md', 'html', 'mp4']:
                n0 = len(await saved(p))
                await p.select_option('select.tu-export', fmt)
                for _ in range(120):
                    await p.wait_for_timeout(1000)
                    if len(await saved(p)) > n0: break
            s = await saved(p)
            ok('tutorial exports all formats', len(s) >= 5, ', '.join(f"{x['name']}:{x['n']}" for x in s))
            await p.screenshot(path=TMP + 'scenebrick-ui-tutorial.png')
            ok('tutorial no errors', not errs, '; '.join(errs)[:300])
        if 'linux' in which:
            # the same pages as Linux shows them: its words, and its recorder
            p, errs = await page_for(b, hash='#settings', agent=LINUX)
            await p.wait_for_timeout(700)
            words = await p.evaluate("document.body.innerText")
            ok('linux: settings say nothing of Windows', 'Windows' not in words and 'Recycle Bin' not in words, [l for l in words.split('\n') if 'Windows' in l or 'Recycle Bin' in l][:3])
            ok('linux: starts with the computer', 'Start with the computer?' in words)
            await p.context.close(); p, errs = await page_for(b, agent=LINUX)
            await p.locator('.tile[data-a="clip"]').click(); await p.wait_for_selector('.clip-pick', timeout=5000)
            await p.keyboard.press('Enter'); await p.wait_for_selector('.recbar', timeout=6000)
            ok('linux: records the whole monitor', (await p.evaluate("window.__rec.start"))['w'] == 1280, await p.evaluate("window.__rec"))
            await p.click('.recbar [data-r="pause"]'); await p.wait_for_timeout(200)
            ok('linux: pause', await p.evaluate("window.__rec.calls.at(-1)") == 'pause' and await p.evaluate("document.querySelector('.recbar').classList.contains('paused')"))
            await p.click('.recbar [data-r="pause"]'); await p.wait_for_timeout(200)
            await p.click('.recbar [data-r="stop"]'); await p.wait_for_timeout(400)
            ok('linux: goes on, stops, saves', await p.evaluate("window.__rec.calls.filter(c => c !== 'look').join()") == 'start,pause,resume,stop,finish', await p.evaluate("window.__rec.calls"))
            ok('linux: no errors', not errs, '; '.join(errs)[:300])
            await p.context.close()
        if 'video' in which:
            p, errs = await page_for(b)
            await p.evaluate('''navigator.mediaDevices.getDisplayMedia = async () => {
              const c = document.createElement('canvas'); c.width = 1600; c.height = 900; const g = c.getContext('2d'); let t = 0;
              setInterval(() => { t++; g.fillStyle = `hsl(${(t * 6) % 360},45%,85%)`; g.fillRect(0, 0, 1600, 900); g.fillStyle = '#5257c9'; g.fillRect((t * 8) % 1500, 300, 100, 100); g.fillStyle = '#111'; g.font = '40px Arial'; g.fillText('frame ' + t, 60, 80); }, 33);
              return c.captureStream(30); }''')
            await p.locator('.tile[data-a="clip"]').click(); await p.wait_for_timeout(800)
            ok('video picker opens', await p.locator('.clip-pick').count() == 1)
            await p.locator('.clip-pick [data-f="reel"]').click(); await p.wait_for_timeout(200)
            await p.screenshot(path=TMP + 'scenebrick-ui-video-pick.png')
            cv = await p.locator('.clip-pick canvas').bounding_box()
            await p.mouse.move(cv['x'] + 300, cv['y'] + 40); await p.mouse.down(); await p.mouse.move(cv['x'] + 500, cv['y'] + 400, steps=6); await p.mouse.up()
            await p.locator('.clip-pick [data-v="ok"]').click(); await p.wait_for_timeout(800)
            ok('countdown shows', await p.locator('.countdown').count() == 1)
            await p.wait_for_timeout(3200)
            ok('recording bar shows', await p.locator('.recbar').count() == 1)
            rb = await p.locator('.recbar').bounding_box(); ok('at the top, where the sharing bar of Windows is not', rb['y'] < 60, str(rb))
            await p.wait_for_timeout(2000)
            await p.locator('.recbar [data-r="pause"]').click(); await p.wait_for_timeout(1200)
            ok('pause marks bar', await p.locator('.recbar.paused').count() == 1)
            await p.screenshot(path=TMP + 'scenebrick-ui-video-rec.png')
            await p.locator('.recbar [data-r="pause"]').click(); await p.wait_for_timeout(1500)
            await p.locator('.recbar [data-r="stop"]').click(); await p.wait_for_timeout(2500)
            info = await p.evaluate('''async () => { const c = window.__clip; if (!c) return null;
              const blob = new Blob(c.parts, { type: c.ext === 'mp4' ? 'video/mp4' : 'video/webm' });
              const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(blob);
              await new Promise(r => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 4000); });
              const grab = async t => { v.currentTime = t; await new Promise(r => { v.onseeked = r; setTimeout(r, 2000); }); const cc = document.createElement('canvas'); cc.width = v.videoWidth; cc.height = v.videoHeight; cc.getContext('2d').drawImage(v, 0, 0); return cc.toDataURL(); };
              let dur = v.duration; if (!isFinite(dur)) { v.currentTime = 1e6; await new Promise(r => { v.ondurationchange = r; setTimeout(r, 2000); }); dur = v.duration; }
              const a = await grab(0.3), b2 = await grab(Math.max(0.6, dur - 0.3));
              return { done: c.done, parts: c.parts.length, bytes: blob.size, w: v.videoWidth, h: v.videoHeight, ext: c.ext, dur, moving: a !== b2 }; }''')
            ok('video written in pieces and saved', bool(info) and info['done'] and info['parts'] >= 2 and info['bytes'] > 1000, json.dumps(info))
            ok('video has moving frames for the time recorded', bool(info) and info['moving'] and 2.5 < info['dur'] < 8, json.dumps(info))
            ok('video is reel shaped', bool(info) and info['h'] > 0 and abs(info['w'] / info['h'] - 9 / 16) < 0.03, json.dumps(info))
            ok('video no errors', not errs, '; '.join(errs)[:300])
        if 'tidy' in which: await tidy(b)
        if 'fresh' in which: await fresh(b)
        if 'hunt' in which: await hunt(b)
        if 'memory' in which: await memory(b)
        if COVER: await take_coverage()
        await b.close()
    stop_preview(srv)
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    sys.exit(1 if bad else 0)
try:
    asyncio.run(main())
finally:
    # a check that crashes must not leave the preview server running
    stop_preview(SRV)
