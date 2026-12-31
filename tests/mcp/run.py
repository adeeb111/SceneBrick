# The real program as an AI app uses it: `scenebrick --mcp` (a relay) and the running SceneBrick behind it, with its
# hidden page, its text reader and a screenshots folder made here. Linux with a display (xvfb-run). Build it first:
#   npx tauri build --debug --no-bundle && xvfb-run -a python3 tests/mcp/run.py
import base64, io, json, os, queue, re, shutil, subprocess, sys, tempfile, threading, time
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXE = os.environ.get('SCENEBRICK') or os.path.join(ROOT, 'src-tauri', 'target', 'debug', 'scenebrick')
if not os.path.exists(EXE): sys.exit('Build first: npx tauri build --debug --no-bundle')
home = tempfile.mkdtemp(prefix='sb-mcp-'); shots = os.path.join(home, 'shots'); conf = os.path.join(home, 'config', 'io.github.adeeb111.scenebrick')
results = []
def ok(name, cond, info=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{str(info)[:400]}]' if info != '' and not cond else ''), flush=True)

FONT = next((f for f in ('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf') if os.path.exists(f)), None)
def pic(rows, w=1280, h=640):
    im = Image.new('RGB', (w, h), 'white'); d = ImageDraw.Draw(im); f = ImageFont.truetype(FONT, 30) if FONT else ImageFont.load_default(30)
    for y, r in enumerate(rows):
        for x, c in enumerate(r if isinstance(r, list) else [r]): d.text((60 + x * 300, 40 + y * 70), c, fill='#16181d', font=f)
    b = io.BytesIO(); im.save(b, 'PNG'); return b.getvalue()
table = lambda oper: [['Port', 'Admin', 'Oper'], ['1/1/1', 'Up', 'Up'], ['1/1/2', 'Up', oper]]
import hashlib
def collection(name, pics, **meta):
    d = os.path.join(shots, name); os.makedirs(d); items = []
    for n, (rows, more) in enumerate(pics, 1):
        b = pic(rows); open(os.path.join(d, f'ss{n}.png'), 'wb').write(b)
        items.append({'file': f'ss{n}.png', 'label': f'ss{n}', 'num': n, 'created': 1766000000000 + n * 60000, 'sha256': hashlib.sha256(b).hexdigest(), 'w': 1280, 'h': 640, 'caption': '', **more})
    json.dump({'next': len(pics) + 1, 'created': 1, 'items': items, **meta}, open(os.path.join(d, '.scenebrick.json'), 'w'))
shot = lambda t, app: {'taken': t, 'app': app, 'version': '4.1', 'scale': 1.0, 'how': 'region'}
day = 86400000; now = int(time.time() * 1000)
collection('Lab', [
    (table('Up'), {'shot': shot(now - 3 * day, 'console')}), (table('Down'), {'shot': shot(now - 2 * day, 'console')}),
    (['user password=hunter22 login', 'Welcome to Acme', 'Bakery today'], {'text': 'user password=hunter22 login\nWelcome to Acme\nBakery today', 'caption': 'pw hunter22'}),
    (['Backup failed: error 5005'], {'text': 'Backup failed: error 5005', 'shot': shot(now - 9 * day, 'backup')}),
    (['Backup stopped, error 5005', 'then hunter22 was accepted'], {'text': 'Backup stopped, error 5005\nthen hunter22 was accepted', 'shot': shot(now - day, 'backup')}),
], ai=True)
json.dump({'kind': 'incidents', 'v': 1, 'list': [{'id': 'old1', 'title': 'Backup broke at Acme Bakery', 'closed': True, 'outcome': 'Restarted the agent', 'idea': 'Full disk', 'shots': [{'file': 'ss4.png', 'sha': '', 'num': 4}]}]}, open(os.path.join(shots, 'Lab', 'Incidents.scene'), 'w'))
# a big one, to see that looking through all of it stays quick
big = [([f'row {k}'], {'text': '\n'.join(f'1/1/{j} Up Up 1514 netw null xcme {k}-{j}' for j in range(40))}) for k in range(3)]
collection('Big', big, ai=True)
m = json.load(open(os.path.join(shots, 'Big', '.scenebrick.json'))); one = m['items'][0]
for k in range(4, 2001):
    os.link(os.path.join(shots, 'Big', 'ss1.png'), os.path.join(shots, 'Big', f'ss{k}.png')); m['items'].append({**one, 'file': f'ss{k}.png', 'label': f'ss{k}', 'num': k, 'text': one['text'].replace(' 0-', f' {k}-')})
json.dump(m, open(os.path.join(shots, 'Big', '.scenebrick.json'), 'w'))
collection('Private', [(['secret plan'], {'text': 'secret plan error 5005'})])
collection('Proof', [(['proof'], {'text': 'proof error 5005', 'protected': True})], ai=True, evidence=True)
def settings(**s):
    os.makedirs(conf, exist_ok=True); json.dump({'root': shots, 'active': 'Lab', 'mcp_words': 'Acme Bakery', **s}, open(os.path.join(conf, 'settings.json'), 'w'))
settings()

env = {**os.environ, 'XDG_CONFIG_HOME': os.path.join(home, 'config'), 'XDG_DATA_HOME': os.path.join(home, 'data'), 'XDG_CACHE_HOME': os.path.join(home, 'cache')}
err = open(os.path.join(home, 'err.txt'), 'w')
run = os.path.join(home, 'run'); os.makedirs(run, mode=0o700); env['XDG_RUNTIME_DIR'] = run
def access(on=True, level='P2'):
    # what Settings writes (on Windows it is sealed, so no other program can)
    g = {'look': True, 'draft': True, 'add': True}; ids = ['list_collections', 'list_pictures', 'find', 'compare_pictures', 'get_picture', 'read_incident', 'draft_incident', 'open_diagram', 'add_picture', 'set_caption', 'changes_since', 'capture_screen', 'show_on_screen', 'clear_screen', 'wait_for_text', 'read_table', 'mark_picture', 'make_story']
    open(os.path.join(conf, 'ai-access.json'), 'wb').write(b'ADS1' + json.dumps({'on': on, 'max_level': level, 'personal': True, 'groups': g, 'tools': {i: 'featured' for i in ids}}).encode())
def start(**more): return subprocess.Popen([EXE, '--tray'], stdin=subprocess.DEVNULL, stdout=err, stderr=err, env={**env, **more})
def relay_says(*lines, wait=20):
    q = subprocess.Popen([EXE, '--mcp'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, env=env, text=True, bufsize=1); a = []
    try:
        for m in lines: q.stdin.write(json.dumps({'jsonrpc': '2.0', **m}) + '\n'); q.stdin.flush(); a.append(json.loads(q.stdout.readline()))
        return a
    finally: q.kill()
def until_open(app):
    for _ in range(120):
        if any(f.startswith('appdoor') for f in os.listdir(run)): return True
        time.sleep(.25)
    return False
# turned down, or a card on the screen that nobody has answered
no_yes = lambda a: 'error' in a or 'waiting_for_yes' in json.dumps(a)
INIT = {'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-06-18', 'clientInfo': {'name': 'Test helper'}}}
LOOK = {'id': 2, 'method': 'tools/call', 'params': {'name': 'list_collections', 'arguments': {}}}
a = relay_says(INIT, LOOK); ok('with SceneBrick closed it says to open it', "isn't open" in a[1]['error']['message'], a)
app = start(); ok('SceneBrick opens its door', until_open(app))
a = relay_says(INIT, {'id': 3, 'method': 'tools/list'}, LOOK); ok('off until Settings: nothing listed, nothing done', a[1]['result']['tools'] == [] and 'error' in a[2], a)
app.kill(); app.wait(); [os.remove(os.path.join(run, f)) for f in os.listdir(run) if f.startswith('appdoor')]
access(level='P1'); app = start(); until_open(app)
a = relay_says(INIT, {'id': 3, 'method': 'tools/list'}, {'id': 4, 'method': 'tools/call', 'params': {'name': 'set_caption', 'arguments': {'collection': 'Lab', 'file': 'ss1.png', 'caption': 'x'}}}); names = [x['name'] for x in a[1]['result']['tools']]
ok('look and draft: adding is not offered and not done', 'find' in names and 'add_picture' not in names and 'capture_screen' not in names and 'show_on_screen' not in names and 'error' in a[2], a)
app.kill(); app.wait(); [os.remove(os.path.join(run, f)) for f in os.listdir(run) if f.startswith('appdoor')]
access(); app = start(); until_open(app)
a = relay_says(INIT, {'id': 4, 'method': 'tools/call', 'params': {'name': 'set_caption', 'arguments': {'collection': 'Lab', 'file': 'ss1.png', 'caption': 'x'}}}); ok('a caption without a yes is not written', no_yes(a[1]) and json.load(open(os.path.join(shots, 'Lab', '.scenebrick.json')))['items'][0]['caption'] == '', a)
a = relay_says(INIT, *({'id': 5 + k, 'method': 'tools/call', 'params': {'name': t, 'arguments': x}} for k, (t, x) in enumerate([('capture_screen', {}), ('show_on_screen', {'items': ['pointer 5,5']}), ('wait_for_text', {'text': 'Port', 'area': [0, 0, 300, 100]})]))); ok('no yes: no picture of the screen, nothing drawn on it', all(no_yes(x) for x in a[1:]) and not os.path.exists(os.path.join(shots, 'Lab', 'ss6.png')), a)
app.kill(); app.wait(); [os.remove(os.path.join(run, f)) for f in os.listdir(run) if f.startswith('appdoor')]
app = start(SCENEBRICK_TEST_YES='1'); until_open(app)
p = subprocess.Popen([EXE, '--mcp'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, env=env, text=True, bufsize=1)
got = queue.Queue(); threading.Thread(target=lambda: [got.put(l) for l in p.stdout] and None, daemon=True).start()
# a receipt holds what the AI app itself asked for: the text it waited for, taken out before looking for private ones
unsaid = lambda t: re.sub(r'\\*"text\\*":\\*"hunter22\\*"', '', t)
n = 0; spent = {}
def ask(method, params=None, wait=200):
    global n; n += 1
    p.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': n, 'method': method, 'params': params or {}}) + '\n'); p.stdin.flush()
    r = json.loads(got.get(timeout=wait))
    while 'id' not in r: r = json.loads(got.get(timeout=wait))
    assert r['id'] == n, r; return r['result'] if 'result' in r else {'isError': True, 'content': [{'type': 'text', 'text': r['error']['message']}]}
seen = []
def tool(name, **a):
    for _ in range(8):
        t = time.time(); r = ask('tools/call', {'name': name, 'arguments': a})
        if not (r['isError'] and re.search('too many|a minute|shortly|slow down', r['content'][0]['text'], re.I)): break
        time.sleep(10)
    spent.setdefault(name, []).append(time.time() - t)
    txt = next(c['text'] for c in r['content'] if c['type'] == 'text'); seen.append(txt)
    try:
        d = json.loads(txt)
        # after 25 s AppDoor gives a job to ask about (a slow PC); its answer has no picture in it
        while d.get('job_id') and d.get('status', d.get('state')) in ('running', 'waiting_for_yes'):
            w = ask('tools/call', {'name': 'appdoor_control', 'arguments': {'action': 'job', 'job_id': d['job_id'], 'wait_s': 20}}); seen.append(w['content'][0]['text']); d = json.loads(seen[-1])
        d = d.get('answer', d); d = d.get('result', d)
    except ValueError: d = txt
    return r['isError'], d, next((c for c in r['content'] if c['type'] == 'image'), None)
try:
    ok('it introduces itself', ask('initialize', {'protocolVersion': '2025-06-18'})['serverInfo']['name'] == 'scenebrick')
    e, d, _ = tool('list_collections'); ok('only the shared collections are listed', sorted(c['name'] for c in d['collections']) == ['Big', 'Lab'], d)
    for c in ('Private', 'Proof', 'Nope'):
        ok(f'{c} is refused by every tool', all(tool(t, collection=c, **a)[0] for t, a in [('list_pictures', {}), ('find', {'query': '5005'}), ('get_picture', {'file': 'ss1.png'}), ('compare_pictures', {'before': 'ss1.png', 'after': 'ss2.png'}), ('read_incident', {}), ('draft_incident', {'title': 'x', 'pictures': ['ss1.png']}), ('changes_since', {}), ('add_picture', {'data': base64.b64encode(pic(['x'])).decode()}), ('set_caption', {'file': 'ss1.png', 'caption': 'x'})]))
    ok('a refused collection was not made', not os.path.exists(os.path.join(shots, 'Nope')))
    e, d, _ = tool('changes_since'); mark0 = d.get('mark'); ok('a first mark', not e and mark0 and not d['pictures'] and 'nothing to compare' in d['known'], d)
    e, d, _ = tool('compare_pictures', before='ss1.png', after='ss2.png')
    ok('compare says what changed, in text', not e and [(c['where'], c['column'], c['before'], c['after'], c['certain']) for c in d['changes']] == [('1/1/2', 'Oper', 'Up', 'Down', True)], d)
    ok('and is far smaller than the pictures', len(json.dumps(d)) < 3000, len(json.dumps(d)))
    area = d['changes'][0]['area_after'] if not e else [0, 0, 9, 9]
    e, d2, im = tool('get_picture', file='ss2.png', area=[area[0] - 20, area[1] - 20, area[2] + 40, area[3] + 40]); i = Image.open(io.BytesIO(base64.b64decode(im['data']))) if im else None
    ok('a small area can be looked at', i and i.size == (area[2] + 40, area[3] + 40) and 'Down' in d2['text'], (i and i.size, d2))
    e, d, im = tool('get_picture', file='ss3.png'); i = Image.open(io.BytesIO(base64.b64decode(im['data']))).convert('RGB') if im else None
    ok('a password and an own word are covered in the picture', i and d['hidden_areas'] >= 3 and i.getpixel((300, 58)) == (29, 31, 41), d)
    e, d, im = tool('get_picture', file='ss5.png'); ok('a password is out of the text where it stands alone', not e and 'accepted' in json.dumps(d) and 'hunter22' not in json.dumps(d), d)
    e, d, _ = tool('find', query='accepted'); ok('find gives the line, without the password', not e and d['pictures'][0]['file'] == 'ss5.png' and '[hidden]' in d['pictures'][0]['lines'][0], d)
    ok('a hidden password can not be guessed by searching', all(not tool('find', query=x)[1].get('pictures') for x in ('hunter22', 'hunt', 'password=h', 'acme b')) and not tool('list_pictures', query='hunter')[1]['pictures'] and not tool('find', query='hunter', repeated=True)[1]['errors'])
    e, d, _ = tool('find', repeated=True, collection='Lab'); x = d['errors'][0] if not e and d['errors'] else {}
    ok('errors that came back, and what helped', x.get('times') == 2 and x['incidents'][0].get('result') == 'Restarted the agent' and d.get('not_read') == 2, d)
    e, d, _ = tool('find', like='ss1.png'); ok('look-alikes are found', not e and [q['file'] for q in d['pictures']] == ['ss2.png'], d)
    e, d, _ = tool('list_pictures'); ok('pictures say when and which program', not e and len(d['pictures']) == 5 and any(q['program'] == 'console 4.1' for q in d['pictures']), d)
    e, d, _ = tool('read_incident', id='old1'); ok('an incident, its guess kept apart', not e and d['guess_at_cause'] == 'Full disk' and '[hidden]' in d['title'], d)
    e, d, _ = tool('draft_incident', title='Port 1/1/2 down', pictures=['ss2.png', 'ss1.png'], compare=True, observed='Oper went from Up to Down', guess='Bad cable')
    ok('a draft is left for the person', not e and d['status'] == 'drafted' and d['changes_to_confirm'] == 1 and 'draft' not in d, d)
    e, d2, _ = tool('draft_incident', title='Port 1/1/2 down', pictures=['ss1.png', 'ss2.png'], compare=True); ok('the same draft twice is made once', d2.get('status') == 'exists' and d2['id'] == d['id'], d2)
    f = os.listdir(os.path.join(shots, 'Lab', '.drafts')); body = json.load(open(os.path.join(shots, 'Lab', '.drafts', f[0]))); ok('one draft on disk, its changes all waiting, pictures in time order', len(f) == 1 and all(v['state'] == 'ask' for c in body['comparisons'] for v in c['finds']) and [s['file'] for s in body['shots']] == ['ss1.png', 'ss2.png'], body)
    e, d, _ = tool('read_incident', id=d2['id']); ok('a draft reads as not confirmed', d['drafted_by_ai'] and not d['confirmed_changes'] and len(d['not_confirmed']) == 1, d)
    big_noise = io.BytesIO(); Image.effect_noise((1500, 1000), 90).convert('RGB').save(big_noise, 'JPEG', quality=30); raw = big_noise.getvalue()
    e, d, _ = tool('add_picture', collection='Lab', data=base64.b64encode(raw).decode(), caption='from a test'); ok('with a yes a picture is added', not e and d['saved'] == 'ss6.png', d)
    e, d, im = tool('get_picture', file='ss6.png')
    if not e and not im: e, d, im = tool('get_picture', file='ss6.png')
    ok('a picture too heavy for one message still arrives, as a JPEG', not e and im and im['mimeType'] == 'image/jpeg' and len(im['data']) < 1_000_000, (e, str(d)[:200]))
    e, d, _ = tool('set_caption', collection='Lab', file='ss1.png', caption='Before'); ok('and a caption is set', not e and d['captioned'] == 'ss1.png', d)
    e, d, _ = tool('changes_since', since=mark0); new = sorted((q['change'][0], q['file']) for q in d['pictures']) if not e else d
    ok('since the mark: one added, one captioned, one incident drafted', new == [('added', 'ss6.png'), ('captioned', 'ss1.png')] and [i['title'] for i in d['incidents']] == ['Port 1/1/2 down'], d)
    e, d2, _ = tool('changes_since', since=d['mark']); ok('nothing since then, and the same mark', not e and not d2['pictures'] and not d2['incidents'] and d2['mark'] == d['mark'], d2)
    marks = open(os.path.join(conf, 'ai-marks.json')).read(); ok('what is kept for it holds no name or text', not re.search('Lab|Big|ss1|hunter|Before|Port', marks), marks[:300])
    e, d, _ = tool('changes_since', since='2000-01-01 00:00:00 +00:00', collection='Big'); ok('by time: what was added, in parts, and what is not known', not e and len(d['pictures']) == 100 and d['more'] == 1900 and 'not known' in d['known'], str(d)[:300])
    e, d2, _ = tool('changes_since', since=d['mark'], collection='Big'); ok('the rest follows with the mark', not e and d2['more'] == 1800 and not {q['file'] for q in d['pictures']} & {q['file'] for q in d2['pictures']}, str(d2)[:300])
    ok('a made-up mark or time is refused', all(tool('changes_since', since=x)[0] for x in ('m0123456789abcdef', 'yesterday', '2999-01-01 00:00:00 +00:00')))
    e, d, _ = tool('list_pictures', collection='Big'); e2, d2, _ = tool('list_pictures', collection='Big', cursor=d['next'])
    ok('a long list goes on where it stopped', not e and not e2 and d['more'] == 1900 and d2['more'] == 1800 and not {q['file'] for q in d['pictures']} & {q['file'] for q in d2['pictures']}, str(d2)[:300])
    ok('a cursor of another question is refused', tool('list_pictures', collection='Lab', cursor=d['next'])[0] and tool('find', query='row', cursor=d['next'])[0])
    # the screen: a picture of it is on the X display's own background
    shown = shutil.which('display')
    if shown:
        open(os.path.join(home, 'root.png'), 'wb').write(pic([['Port', 'Admin', 'Oper'], ['1/1/1', 'Up', 'Up'], ['1/1/2', 'Up', 'Down'], 'user password=hunter22 login'], 640, 480))
        subprocess.run(['display', '-window', 'root', os.path.join(home, 'root.png')], env=env, timeout=20)
    e, d, _ = tool('capture_screen', area=[0, 0, 640, 300]); im = tool('get_picture', file=d['file'])[2] if not e else None; i = Image.open(io.BytesIO(base64.b64decode(im['data']))).convert('RGB') if im else None; at = d.get('on_screen', {}) if not e else {}
    ok('with a yes, one picture of the screen, saved and given', not e and i and i.size == (640, 300) and d['file'] == 'ss7.png' and d['caption'] == 'Captured for an AI app' and os.path.exists(os.path.join(shots, 'Lab', 'ss7.png')), (str(d)[:300], i and i.size))
    if shown:
        # covered in the saved file itself: a solid block of the cover's colour, where the password stood
        px = Image.open(os.path.join(shots, 'Lab', 'ss7.png')).convert('RGB'); dark = sum(q == (0x1d, 0x1f, 0x29) for q in px.getdata())
        ok('with the password in it covered, in the file too', d.get('covered_in_the_file', 0) >= 1 and dark > 400 and 'hunter22' not in json.dumps(d) and 'Admin' in d['text'], (dark, d))
        px.save(os.environ.get('SHOT', os.path.join(home, 'covered.png')))
    ok('and it says where on the screen it is', [at.get(k) for k in ('monitor', 'x', 'y', 'width', 'height', 'scale', 'saved_scale')] == [0, 0, 0, 640, 300, 1, 1] and at['monitors'][0]['primary'] in (True, False), at)
    e, d, _ = tool('capture_screen', area=[0, 0, 640, 300]); e2, d2, _ = tool('compare_pictures', before='ss7.png', after=d['file']) if not e else (e, d, None); ok('two pictures of the screen are compared like any others', not e2 and d2['same'] is True, d2)
    e, _, _ = tool('appdoor_control', action='ask', calls=[{'tool': 'capture_screen', 'arguments': {'area': [0, 0, 50, 50]}}] * 2); e2, d, im = tool('capture_screen', area=[0, 0, 50, 50])
    ok('one yes for several takes no picture', not e and e2 and not im and 'its own yes' in str(d), (e, d))
    ok('an area off the screen, or a monitor that is not there, saves nothing', tool('capture_screen', area=[90000, 0, 5, 5])[0] and tool('capture_screen', monitor=9)[0] and not os.path.exists(os.path.join(shots, 'Lab', 'ss9.png')))
    # just the password, its label left out of the area: found on the whole screen, covered in the text, the picture and searches
    if shown:
        x = 60 + int(FONT and ImageFont.truetype(FONT, 30).getlength('user password=') or 0); e, d, _ = tool('capture_screen', area=[x, 240, 170, 60]); e2, d2, _ = tool('get_picture', file=d['file']) if not e else (e, d, None)
        ok('a password without its label is covered', not e and not e2 and d.get('covered_in_the_file', 0) >= 1 and 'hunter' not in json.dumps([d, d2]).lower() and not tool('find', query='unter')[1].get('pictures'), (str(d)[:300], str(d2)[:200]))
    # waiting for a text: now, later, gone, private, never, stopped
    if shown:
        before = sorted(os.listdir(os.path.join(shots, 'Lab')))
        def put(rows): open(os.path.join(home, 'root.png'), 'wb').write(pic(rows, 640, 480)); subprocess.run(['display', '-window', 'root', os.path.join(home, 'root.png')], env=env, timeout=20)
        w = lambda text, s=20, **a: tool('wait_for_text', text=text, seconds=s, **{'area': [0, 0, 640, 300], **a})
        e, d, _ = w('admin'); o = (not e and d.get('on_screen')) or {}; ok('a text that is there is found at once, and where', not e and d['there'] and d['in_time'] and abs(o['x'] - 360) < 12 and abs(o['y'] - 45) < 12, d)
        e, d, _ = w('hunter22', 3); ok('a private text is never said to be there', not e and not d['there'] and not d['was_there'] and not d['in_time'], d)
        e, d, _ = w('Bakery finished', 2); ok('time over is said', not e and not d['in_time'] and 'on_screen' not in d, d)
        threading.Timer(4, put, [[['Backup', 'finished']]]).start(); e, d, _ = w('Backup finished', 40); ok('it waits until the text comes', not e and d['there'] and 2 <= d['seconds'] < 25, d)
        threading.Timer(4, put, [[['Backup', 'over']]]).start(); e, d, _ = w('finished', 40, gone=True); ok('or until it is gone', not e and not d['there'] and d['was_there'] and d['in_time'], d)
        def stop():
            time.sleep(4); i = subprocess.run(['xdotool', 'search', '--name', '^SceneBrick$'], env=env, capture_output=True, text=True).stdout.split()
            for q in i:
                g = subprocess.run(['xdotool', 'getwindowgeometry', q], env=env, capture_output=True, text=True).stdout
                m = re.search(r'Geometry: 360x(\d+)', g)
                if m: subprocess.run(['import', '-window', 'root', os.environ.get('NOTE', os.path.join(home, 'note.png'))], env=env); subprocess.run(['xdotool', 'mousemove', '--window', q, '325', str(int(m[1]) // 2)], env=env); time.sleep(.3); subprocess.run(['xdotool', 'click', '1'], env=env)
        if shutil.which('xdotool'): threading.Thread(target=stop).start(); e, d, _ = w('never here', 25); ok('Stop on the note ends it', e and 'stopped it' in str(d), d)
        ok('nothing of it is saved', sorted(os.listdir(os.path.join(shots, 'Lab'))) == before)
        ok('no text, no area or one off the screen is refused', w('!!')[0] and tool('wait_for_text', text='Port')[0] and w('Port', area=[90000, 0, 5, 5])[0])
    settings(active='Private'); e, d, im = tool('capture_screen'); ok('not into a collection that is not shared', e and not im and 'not shared' in str(d) and os.listdir(os.path.join(shots, 'Private')).count('ss2.png') == 0, d)
    settings(active='Proof'); e, d, im = tool('capture_screen'); ok('and never into Evidence', e and not im and not os.path.exists(os.path.join(shots, 'Proof', 'ss2.png')), d); settings()
    e, d, _ = tool('show_on_screen', items=['region 20,20,100,40 Look here', 'step 5,5 Press', 'arrow 5,5,60,60']); ok('drawing on the screen reaches Live Draw', (not e and d['shown'] == 3) or 'Live Draw' in str(d), d); drawn = d
    ok('what does not fit is refused', all(tool('show_on_screen', items=x)[0] for x in (['button 5,5 Allow'], ['region 5,5'], ['pointer 90000,5'], ['pointer 1,1'] * 21)))
    ok('and it can be cleared', not tool('clear_screen')[0])
    seen = [unsaid(t) for t in seen]
    ok('nothing private was told in any answer', not [w for w in ('hunter22', 'acme', 'secret plan', 'proof error') if w in '\n'.join(seen).lower()], [t[:200] for t in seen if re.search('hunter22|acme|secret plan|proof error', t, re.I)])
    # (waiting for the limit of 30 calls a minute can close the hidden page: opened again first, that is not what is measured)
    tool('find', query='1998-7'); e, d, _ = tool('find', query='1999-7'); ok('2,000 more pictures are searched quickly', not e and len(d['pictures']) == 1 and spent['find'][-1] < 5, (spent['find'], str(d)[:200]))
    ok('bad input is an answer, not a crash', all(tool(t, **a)[0] for t, a in [('compare_pictures', {'before': 'ss1.png', 'after': 'ss1.png'}), ('get_picture', {'file': '../Private/ss1.png'}), ('get_picture', {'file': 'ss1.png', 'area': [5000, 5000, 10, 10]}), ('draft_incident', {'title': '', 'pictures': ['ss1.png']})]))
    # a table as rows, a marked copy, a story
    e, d, _ = tool('read_table', file='ss2.png'); ok('a table comes as rows', not e and d['rows'] == [['Port', 'Admin', 'Oper'], ['1/1/1', 'Up', 'Up'], ['1/1/2', 'Up', 'Down']], d)
    ok('no table is said, not guessed', tool('read_table', file='ss4.png')[0])
    was = open(os.path.join(shots, 'Lab', 'ss3.png'), 'rb').read()
    e, d, _ = tool('mark_picture', collection='Lab', file='ss3.png', marks=['box 55,100,280,60 Look here', 'arrow 700,400,360,140', 'step 600,60 First', 'spotlight 40,90,500,90', 'cover 60,170,240,60'], caption='Marked'); new = Image.open(os.path.join(shots, 'Lab', d['saved'])).convert('RGB') if not e else None
    ok('a marked copy is a new capture, its password covered in the file, the original as it was', new and new.size == (1280, 640) and new.getpixel((300, 58))[0] < 40 and new.getpixel((55, 130)) == (229, 72, 77) and d['hidden_areas'] >= 3 and open(os.path.join(shots, 'Lab', 'ss3.png'), 'rb').read() == was, d)
    if new: new.save(os.environ.get('MARKED', os.path.join(home, 'marked.png')))
    ok('marks that do not fit save nothing', all(tool('mark_picture', collection='Lab', file='ss1.png', **a)[0] for a in ({}, {'marks': ['button 1,1,5,5']}, {'marks': ['box 1,1']}, {'marks': ['box 5000,1,5,5']})) and not tool('list_pictures', query='Marked by')[1]['pictures'])
    lines = ['card How the port went down', 'picture ss1.png All ports are up', 'picture ss2.png Port 1/1/2 is down', 'zoom 600,170,200,60', 'box 640,170,140,60 Down', 'step 600,60 Look here']
    e, d, _ = tool('make_story', collection='Lab', title='Port down', scenes=lines); f = os.path.join(shots, 'Lab', 'Port down.scene'); st = json.load(open(f)) if not e and os.path.exists(f) else {}
    ok('a story is made, its pictures those of the collection', len(st.get('scenes', [])) == 3 and st['scenes'][1]['ref'] == {'collection': 'Lab', 'file': 'ss1.png'} and st['scenes'][2]['to']['w'] < 1 and [k['t'] for k in st['scenes'][2]['marks']] == ['box', 'text', 'num', 'text'] and 'story' not in d and os.path.exists(os.path.join(shots, 'Lab', 'Port down.png')), d)
    e, d, _ = tool('make_story', collection='Lab', title='Port down', scenes=['picture ss3.png Password']); ok('the same title does not write over it', not e and d['saved'] == 'Port down 2.png' and len(json.load(open(f))['scenes']) == 3, d)
    if not e: q = Image.open(os.path.join(shots, 'Lab', 'Port down 2.png')).convert('RGB'); ok('and its picture has the password covered', sum(x == (0x1d, 0x1f, 0x29) for x in q.getdata()) > 1000)
    ok('a story of nothing, of a picture not shared or under a name of its own is refused', all(tool('make_story', collection='Lab', title=t, scenes=s)[0] for t, s in (('x', ['card only words']), ('x', ['picture ../Private/ss1.png x']), ('x', ['zoom 1,1,5,5']), ('Incidents', ['picture ss1.png x']))))
    ok('none of them reaches a collection that is not shared', all(tool(t, collection=c, **a)[0] for c in ('Private', 'Proof') for t, a in (('read_table', {'file': 'ss1.png'}), ('mark_picture', {'file': 'ss1.png', 'marks': ['step 5,5']}), ('make_story', {'title': 'x', 'scenes': ['picture ss1.png x']}))))
    settings(mcp_hide=False); e, d, _ = tool('get_picture', file='ss3.png'); ok('hiding turned off by the person: only their own words go', 'hunter22' in d['text'] and 'acme' not in json.dumps(d).lower(), d)
    rec = open(os.path.join(conf, 'ai-access.jobs'), errors='replace').read() if os.path.exists(os.path.join(conf, 'ai-access.jobs')) else ''; rec = unsaid(rec); ok('what was added has a receipt, with nothing private in it', 'add_picture' in rec and 'hunter22' not in rec, rec[:300])
    app.kill(); app.wait(); time.sleep(.5); ok('SceneBrick closed: the AI app gets no more', p.poll() is not None or tool('list_collections')[0])
    ok('and the relay ends with it', p.wait(15) is not None)
except Exception as ex:
    ok('finished', False, f'{type(ex).__name__}: {ex} (line {ex.__traceback__.tb_lineno})'); print(open(os.path.join(home, 'err.txt')).read()[-1500:])
finally:
    if p.poll() is None: p.kill()
    if app.poll() is None: app.kill()
print('drawing said:', str(drawn)[:200]) if 'drawn' in globals() else None
print({k: [round(x, 1) for x in v if x > .05] for k, v in spent.items()}); print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
