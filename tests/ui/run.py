import asyncio, sys, json, zipfile, io, base64, os, socket, subprocess, tempfile, time
# Runs on Linux and Windows: builds nothing itself, but starts `vite preview` on port 4173 if it is not already up.
# Browser: $CHROME, else the system Chrome, else Playwright's own Chromium (`python -m playwright install chromium`).
TMP = os.path.join(tempfile.gettempdir(), '')
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from playwright.async_api import async_playwright
URL = 'http://127.0.0.1:4173/index.html'
MOCK = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'mock.js')).read()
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
    if (/\.png$/.test(n)) { const c = new OffscreenCanvas(40, 30); c.getContext('2d').fillRect(0, 0, 40, 30); blob = await c.convertToBlob(); }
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

async def page_for(b, view='studio', hash=''):
    ctx = await b.new_context(viewport={'width': 1400, 'height': 860}, permissions=['clipboard-read', 'clipboard-write'])
    p = await ctx.new_page()
    errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)
    await p.add_init_script(MOCK)
    if COVER:
        cdp = await ctx.new_cdp_session(p)
        await cdp.send('Profiler.enable'); await cdp.send('Profiler.startPreciseCoverage', {'callCount': True, 'detailed': True})
        sessions.append(cdp)
    await p.goto(f'{URL}?view={view}{hash}')
    await p.wait_for_timeout(900)
    return p, errs

async def saved(p):
    return await p.evaluate("window.__saved.map(s => ({name: s.name, n: s.bytes.length, head: Array.from(s.bytes.slice(0,4)), headers: s.headers || null}))")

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

async def main():
    global SRV
    srv = SRV = ensure_preview()
    async with async_playwright() as pw:
        chrome = os.environ.get('CHROME') or next((c for c in ['/usr/bin/google-chrome', r'C:\Program Files\Google\Chrome\Application\chrome.exe'] if os.path.exists(c)), None)
        b = await pw.chromium.launch(executable_path=chrome, args=['--no-sandbox', '--enable-unsafe-swiftshader'])
        which = sys.argv[1:] or ['home', 'collect', 'export', 'edit', 'draw', 'story', 'overlay', 'automate', 'settings', 'more', 'video', 'keys', 'photo', 'tutorial']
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
            await p.select_option('select[name="fmt"]', 'md'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(3000)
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
        if 'export' in which:
            for fmt, check in [('docx', 'zip'), ('pdf', 'pdf'), ('pptx', 'zip'), ('md', 'zip'), ('vstrip', 'png'), ('sheet', 'png'), ('pretty', 'zip'), ('manifest', 'json')]:
                p, errs = await page_for(b, hash='#collect')
                await p.wait_for_timeout(500)
                await p.locator('[data-a="export"]').click(); await p.wait_for_timeout(300)
                await p.select_option('select[name="fmt"]', fmt)
                if fmt == 'pretty': await p.check('input[name="win"]'); await p.select_option('select[name="device"]', 'laptop')
                await p.locator('.dlg button[data-v="ok"]').click()
                await p.wait_for_timeout(5000)
                s = await saved(p)
                good = bool(s)
                if s:
                    h = bytes(s[-1]['head'])
                    good = {'zip': h[:2] == b'PK', 'pdf': h == b'%PDF', 'png': h[1:4] == b'PNG', 'json': h[:1] == b'{'}[check]
                ok(f'export {fmt}', good and not errs, (s[-1]['name'] if s else 'nothing saved') + ' ' + '; '.join(errs)[:200])
            # validate docx structure fully
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'docx'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(4000)
            data = await p.evaluate("Array.from(window.__saved[0].bytes)")
            z = zipfile.ZipFile(io.BytesIO(bytes(data)))
            ok('docx has document + 3 images', 'word/document.xml' in z.namelist() and len([n for n in z.namelist() if n.startswith('word/media/')]) == 3, ','.join(z.namelist()))
            open(TMP + 'scenebrick-ui-out.docx', 'wb').write(bytes(data))
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'pptx'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(4000)
            open(TMP + 'scenebrick-ui-out.pptx', 'wb').write(bytes(await p.evaluate("Array.from(window.__saved[0].bytes)")))
        if 'edit' in which:
            p, errs = await page_for(b, hash='#edit/Case%201/ss1.png')
            await p.wait_for_timeout(1200)
            cv = p.locator('.ed-cv'); bb = await cv.bounding_box()
            ok('edit canvas present', bb is not None)
            cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
            await p.mouse.move(cx - 100, cy); await p.mouse.down(); await p.mouse.move(cx + 100, cy + 40, steps=8); await p.mouse.up()
            await p.keyboard.press('m'); await p.mouse.move(cx - 150, cy - 100); await p.mouse.down(); await p.mouse.move(cx + 150, cy + 100, steps=5); await p.mouse.up()
            await p.keyboard.press('Delete'); await p.keyboard.press('Control+z')
            await p.locator('[data-a="more"]').click(); await p.wait_for_timeout(200)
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
            await p.keyboard.press('m'); await p.mouse.move(cx - 60, cy - 60); await p.mouse.down(); await p.mouse.move(cx + 60, cy + 60, steps=4); await p.mouse.up()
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
            await p.select_option('select[data-a="look"]', 'pencil'); await p.wait_for_timeout(2500)
            s = await saved(p)
            ok('draw export svg + look png', len(s) >= 2, ','.join(x['name'] for x in s))
            await p.locator('[data-a="save"]').click(); await p.wait_for_timeout(300); await p.keyboard.type('Net'); await p.keyboard.press('Enter'); await p.wait_for_timeout(1500)
            ok('draw saved with scene', await p.evaluate("!!window.__lib['Case 1'].scenes['Net']"))
            await p.screenshot(path=TMP + 'scenebrick-ui-draw.png')
            ok('draw no errors', not errs, '; '.join(errs)[:400])
            # network pieces are for network work: an Everyday user sees no kit and gets plain lines
            p, errs = await page_for(b, hash='#settings'); await p.wait_for_timeout(500)
            await p.select_option('select[name="job"]', 'everyday'); await p.wait_for_timeout(400)
            await p.locator('.side button[data-p="draw"]').click(); await p.wait_for_timeout(900)
            ok('draw: no network kit for everyday', await p.locator('[data-x="kit"]').count() == 0 and await p.locator('.dw-tools').count() == 1)
            await p.locator('[data-t="link"]').click(); await p.wait_for_timeout(200)
            ok('draw: plain lines without the line-type list', await p.locator('.dw-pop').is_hidden())
            await drop(p, '.dw-stage', ['shot.png'])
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
            # Edit: a picture dropped anywhere opens as an untitled copy
            p, errs = await page_for(b, hash='#edit'); await p.wait_for_timeout(600)
            await drop(p, '.page', ['photo.png']); await p.wait_for_timeout(800)
            ok('edit: a dropped picture opens', 'dropped' in await p.evaluate('location.hash') and '40' in (await p.locator('[data-v="info"]').text_content() or ''), await p.evaluate('location.hash'))
            ok('edit: nothing added to the collection', 'lib_import_bytes' not in await p.evaluate('window.__calls'))
            ok('edit drop no errors', not errs, '; '.join(errs)[:300])
        if 'overlay' in which:
            p, errs = await page_for(b, view='overlay&m=0')
            await p.wait_for_timeout(800)
            # moving inside one window redraws only the magnifier, not the whole screen
            await p.mouse.move(400, 300); await p.wait_for_timeout(100)
            await p.evaluate("(() => { window.__fullPaints = 0; const g = document.querySelector('.ov-canvas').getContext('2d'), d = g.drawImage; g.drawImage = function (...a) { window.__fullPaints++; return d.apply(this, a); }; })()")
            at0 = await p.locator('.ov-loupe').text_content()
            for i in range(10): await p.mouse.move(400 + i * 20, 300 + i * 10); await p.wait_for_timeout(20)
            ok('hover in one window does not redraw the screen', await p.evaluate('window.__fullPaints') == 0, str(await p.evaluate('window.__fullPaints')))
            ok('magnifier follows the mouse', (await p.locator('.ov-loupe').text_content()) != at0, at0)
            await p.mouse.move(1200, 700); await p.wait_for_timeout(100)
            ok('leaving the window redraws once', await p.evaluate('window.__fullPaints') >= 1)
            await p.mouse.move(150, 120); await p.mouse.down(); await p.mouse.move(900, 600, steps=8); await p.mouse.up()
            ok('overlay toolbar shows', await p.locator('.ov-tools').is_visible())
            # the bar shows only the main buttons; drawing tools and the rarer actions open from two buttons
            ok('bar keeps to a few big buttons', await p.locator('.ov-tools > button').count() <= 6 and (await p.locator('.ov-tools > button').first.bounding_box())['width'] >= 40)
            await p.locator('[data-menu="draw"]').click()
            ok('mark-up menu shows the tools and colours', await p.locator('.ov-menu [data-tool]').count() == 10 and await p.locator('.ov-menu [data-color]').count() == 5)
            await p.locator('.ov-menu [data-tool="box"]').click()
            ok('picking a tool closes the menu and shows it on the bar', await p.locator('.ov-menu').count() == 0 and await p.locator('[data-menu="draw"].on').count() == 1)
            await p.keyboard.press('Escape')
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
            # the screenshots folder comes from the app's own folder dialog
            await p.evaluate("window.__pick = ['/home/test/New place']")
            await p.locator('[data-a="root"]').click(); await p.wait_for_timeout(500)
            ok('folder picked in the app is used', await p.evaluate("window.__calls.includes('pick') && window.__calls.includes('lib_set_root')"))
            ok('settings no errors', not errs, '; '.join(errs)[:300])
        if 'more' in which:
            # Collect: send to phone, add pictures, card actions, stitch, project, evidence, viewer
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(600)
            await p.locator('[data-a="phone"]').click(); await p.wait_for_timeout(300)
            sh = await p.evaluate("window.__shared")
            ok('send all to phone', sh and len(sh['files']) == 3, json.dumps(sh))
            await p.locator('.card').nth(1).hover(); await p.locator('.card').nth(1).locator('[data-c="phone"]').click(); await p.wait_for_timeout(300)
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
            await p.locator('.card').nth(0).hover(); await p.locator('.card').nth(0).locator('[data-c="rename"]').click(); await p.wait_for_timeout(200)
            await p.fill('.dlg input', 'Login page'); await p.keyboard.press('Enter'); await p.wait_for_timeout(500)
            ok('rename card', await p.evaluate("window.__lib['Case 1'].items[0].label") == 'Login page')
            await p.locator('.card').nth(0).hover(); await p.locator('.card').nth(0).locator('[data-c="copy"]').click(); await p.wait_for_timeout(300)
            await p.locator('.card').nth(0).hover(); await p.locator('.card').nth(0).locator('[data-c="pin"]').click(); await p.wait_for_timeout(300)
            calls = await p.evaluate("window.__calls")
            ok('card copy and pin', 'copy_bytes' in calls and 'pin_bytes' in calls)
            await p.locator('.card').nth(0).dblclick(); await p.wait_for_timeout(800)
            await p.locator('.viewer [data-v="info"]').click(); await p.wait_for_timeout(800)
            ok('viewer info shows sha', 'SHA' in (await p.locator('body').inner_text()))
            await p.locator('.viewer [data-v="next"]').click(); await p.wait_for_timeout(300)
            await p.locator('.viewer [data-v="close"]').last.click(); await p.wait_for_timeout(300)
            await p.locator('[data-a="pack"]').click(); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(2500)
            s = await saved(p)
            ok('project file is a zip', bool(s) and s[-1]['name'].endswith('.scenebrick') and bytes(s[-1]['head'])[:2] == b'PK', s[-1]['name'] if s else '')
            await p.locator('[data-a="evidence"]').click(); await p.wait_for_timeout(500)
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
            await p.locator('.card').nth(0).hover(); await p.locator('.card').nth(0).locator('[data-c="delete"]').click(); await p.wait_for_timeout(300)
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
                if act in ('pin', 'edit', 'scroll', 'ocr', 'private', 'saveas'): await p.locator('[data-menu="more"]').click()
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
            await p.keyboard.press('m')
            cv = await p.locator('.ed-cv').bounding_box()
            await p.mouse.move(cv['x'] + 300, cv['y'] + 200); await p.mouse.down(); await p.mouse.move(cv['x'] + 600, cv['y'] + 400, steps=4); await p.mouse.up()
            await p.locator('[data-a="crop"]').click(); await p.wait_for_timeout(400)
            size1 = await p.locator('[data-v="info"]').text_content()
            await p.keyboard.press('Control+z'); await p.wait_for_timeout(400)
            size2 = await p.locator('[data-v="info"]').text_content()
            ok('crop then undo restores size', size1.split(' ·')[0] != size0.split(' ·')[0] and size2.split(' ·')[0] == size0.split(' ·')[0], f'{size0} | {size1} | {size2}')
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
            await p.keyboard.press('v'); await p.locator('.dw-svg').focus(); await p.keyboard.press('Tab'); await p.wait_for_timeout(200)
            n = await p.locator('.dw-items [data-item]').count()
            ok('draw: keyboard adds boxes and Tab selects', n >= 2 and await p.locator('.dw-props [data-p="del"]').count() == 1, str(n))
            ok('draw keys no errors', not errs, '; '.join(errs)[:300])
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
            await p.locator('[data-look="mono"]').click(); await p.wait_for_timeout(300)
            ok('look adds its edits', await p.locator('.ad-item').count() >= 3)
            await p.locator('[data-a="split"]').click(); await p.wait_for_timeout(200)
            ok('before/after on', await p.locator('[data-a="split"]').get_attribute('aria-pressed') == 'true')
            await p.locator('.ed-top [data-mode="draw"]').click(); await p.wait_for_timeout(1200)
            ok('switch to draw keeps the picture', await p.locator('.dw-items [data-item="DP:base"]').count() == 1)
            svg = await p.locator('.dw-svg').bounding_box()
            await p.keyboard.press('t'); await p.mouse.click(svg['x'] + 400, svg['y'] + 300); await p.wait_for_timeout(300)
            await p.keyboard.type('Note'); await p.keyboard.press('Enter'); await p.wait_for_timeout(300)
            await p.locator('.dw-top [data-mode="story"]').click(); await p.wait_for_timeout(1200)
            ok('story starts with this picture', await p.locator('.sy-item').count() == 1 and 'This picture' in (await p.locator('.sy-item').first.text_content()))
            await p.locator('.sy-top [data-mode="draw"]').click(); await p.wait_for_timeout(800)
            ok('draw kept its text', await p.locator('.dw-items [data-item]').count() >= 2)
            await p.locator('.dw-top [data-mode="edit"]').click(); await p.wait_for_timeout(800)
            ok('back in edit, edits kept', await p.locator('.ad-item').count() >= 3)
            n0 = len(await saved(p)); items0 = await p.evaluate("window.__lib['Case 1'].items.length")
            await p.locator('.ed-top [data-a="save"]').click(); await p.wait_for_timeout(1500)
            it = await p.evaluate("window.__lib['Case 1'].items.at(-1)")
            ok('save writes framed picture with drawing', it['w'] > 1280 and await p.evaluate("window.__lib['Case 1'].items.length") == items0 + 1, json.dumps([it['w'], it['h']]))
            await p.locator('.side button[data-p="collect"]').click(); await p.wait_for_timeout(500)
            ok('after save, leaving does not ask', await p.locator('.dlg').count() == 0)
            # the drawing opens again as shapes, not as part of the picture
            await p.evaluate("f => document.querySelector(`.card[data-f='${f}'] [data-c='edit']`).click()", it['file']); await p.wait_for_timeout(1500)
            await p.locator('.ed-top [data-mode="draw"]').click(); await p.wait_for_timeout(1200)
            texts = await p.locator('.dw-items [data-item]').all_text_contents()
            ok('drawn shapes come back as shapes', await p.locator('.dw-items [data-item]').count() >= 2 and any('Note' in t for t in texts), str(texts)[:120])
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
            await p.locator('[data-look="warm"]').click(); await p.wait_for_timeout(300)
            await p.locator('.ed-top [data-a="save"]').click(); await p.wait_for_timeout(1200)
            f = await p.evaluate("window.__lib['Case 1'].items.at(-1).file")
            await p.locator('.side button[data-p="collect"]').click()
            try: await p.wait_for_selector('.ed-cv', state='detached', timeout=5000)
            except Exception: pass
            ok('reopen check really left the editor', await p.locator('.ed-cv').count() == 0)
            await p.evaluate("f => document.querySelector(`.card[data-f='${f}'] [data-c='edit']`).click()", f); await p.wait_for_timeout(1500)
            ok('saved edits come back on reopening', await p.locator('.ad-item').count() >= 1 and 'warm' in (await p.locator('.ad-item').first.text_content()), str(await p.locator('.ad-item').count()))
            ok('reopen no errors', not errs, '; '.join(errs)[:300])
        if 'tutorial' in which:
            p, errs = await page_for(b, hash='#tutorial/Case%201'); await p.wait_for_timeout(1200)
            ok('tutorial lists steps', await p.locator('.tu-step').count() == 3)
            await p.locator('[data-a="titles"]').click()
            for _ in range(40):
                await p.wait_for_timeout(1000)
                if (await p.locator('.tu-step [data-k="title"]').first.input_value()): break
            t1 = await p.locator('.tu-step [data-k="title"]').first.input_value()
            ok('title suggested from the click, private words left out', t1.startswith('Click') and 'hunter' not in t1, t1)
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
            ok('video has moving frames for the time recorded', bool(info) and info['moving'] and 2.5 < info['dur'] < 6, json.dumps(info))
            ok('video is reel shaped', bool(info) and info['h'] > 0 and abs(info['w'] / info['h'] - 9 / 16) < 0.03, json.dumps(info))
            ok('video no errors', not errs, '; '.join(errs)[:300])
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
