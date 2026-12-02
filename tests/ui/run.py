import asyncio, sys, json, zipfile, io, base64
from playwright.async_api import async_playwright
URL = 'http://localhost:4173/index.html'
MOCK = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'mock.js')).read()
results = []
def ok(name, cond, info=''):
    results.append((name, bool(cond), info)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{info}]' if info else ''), flush=True)

async def page_for(b, view='studio', hash=''):
    ctx = await b.new_context(viewport={'width': 1400, 'height': 860}, permissions=['clipboard-read', 'clipboard-write'])
    p = await ctx.new_page()
    errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)
    await p.add_init_script(MOCK)
    await p.goto(f'{URL}?view={view}{hash}')
    await p.wait_for_timeout(900)
    return p, errs

async def saved(p):
    return await p.evaluate("window.__saved.map(s => ({name: s.name, n: s.bytes.length, head: Array.from(s.bytes.slice(0,4)), headers: s.headers || null}))")

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--enable-unsafe-swiftshader'])
        which = sys.argv[1:] or ['home', 'collect', 'export', 'edit', 'draw', 'story', 'overlay', 'automate', 'settings']
        if 'home' in which:
            p, errs = await page_for(b)
            ok('home renders tiles', await p.locator('.tile').count() >= 10)
            ok('home no errors', not errs, '; '.join(errs)[:300])
            await p.screenshot(path='/tmp/scenebrick-ui-home.png')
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
            await p.fill('.find', '')
            await p.screenshot(path='/tmp/scenebrick-ui-collect.png')
            ok('collect no errors', not errs, '; '.join(errs)[:400])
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
            open('/tmp/scenebrick-ui-out.docx', 'wb').write(bytes(data))
            p, errs = await page_for(b, hash='#collect'); await p.wait_for_timeout(500)
            await p.locator('[data-a="export"]').click(); await p.select_option('select[name="fmt"]', 'pptx'); await p.locator('.dlg button[data-v="ok"]').click(); await p.wait_for_timeout(4000)
            open('/tmp/scenebrick-ui-out.pptx', 'wb').write(bytes(await p.evaluate("Array.from(window.__saved[0].bytes)")))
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
            await p.screenshot(path='/tmp/scenebrick-ui-edit.png')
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
            await p.screenshot(path='/tmp/scenebrick-ui-draw.png')
            ok('draw no errors', not errs, '; '.join(errs)[:400])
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
            await p.screenshot(path='/tmp/scenebrick-ui-story.png')
            ok('story no errors', not errs, '; '.join(errs)[:400])
        if 'overlay' in which:
            p, errs = await page_for(b, view='overlay&m=0')
            await p.wait_for_timeout(800)
            await p.mouse.move(150, 120); await p.mouse.down(); await p.mouse.move(900, 600, steps=8); await p.mouse.up()
            ok('overlay toolbar shows', await p.locator('.ov-tools').is_visible())
            await p.keyboard.press('a'); await p.mouse.move(300, 400); await p.mouse.down(); await p.mouse.move(500, 300, steps=4); await p.mouse.up()
            await p.keyboard.press('n'); await p.mouse.click(600, 450)
            await p.locator('[data-act="private"]').click(); await p.wait_for_timeout(20000)
            await p.screenshot(path='/tmp/scenebrick-ui-overlay.png')
            await p.keyboard.press('Enter'); await p.wait_for_timeout(1500)
            s = await saved(p)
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
            ok('settings no errors', not errs, '; '.join(errs)[:300])
        await b.close()
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
asyncio.run(main())
