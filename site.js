(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement, calm = matchMedia('(prefers-reduced-motion: reduce)');
  root.classList.add('js');

  /* the hero is the capture screen: what is chosen is bright, the rest is dimmed; the bird looks at the pointer */
  const hero = $('.hero'), mq = $('#mq'), size = $('#size');
  let area = null, begin = null, mine = false, moved = false;
  /* its head: right of the words on a wide screen, above them on a phone */
  const place = (w, h) => { if (w > 860) return { x: w * .735, y: h * .4, r: Math.min(h * .235, w * .15) }; const t = $('h1').getBoundingClientRect().top - hero.getBoundingClientRect().top; return { x: w * .53, y: 78 + (t - 78) * .52, r: Math.min(w * .3, (t - 78) * .4) }; };
  /* the drawing covers only the part of the hero the bird can reach */
  const cv = $('#bird'), off = () => hero.clientWidth - cv.clientWidth, look = (x, y) => bird?.look(x - off(), y);
  let bird = null; try { bird = startBird(cv, { place: () => { const p = place(hero.clientWidth, hero.clientHeight); return { ...p, x: p.x - off() }; }, calm: calm.matches }); } catch { /* the feathers stand in for it */ }
  if (!bird) hero.classList.add('flat');
  const put = () => {
    const [x, y, w, h] = area;
    Object.assign(mq.style, { transform: `translate(${x}px, ${y}px)`, width: `${w}px`, height: `${h}px` });
    size.textContent = `${Math.round(w)} × ${Math.round(h)}`;
  };
  const rest = () => { const w = hero.clientWidth, h = hero.clientHeight, p = place(w, h), wide = w > 860, a = wide ? 1.62 : 1.5, x = Math.max(w * .05, p.x - p.r * a), y = Math.max(wide ? 120 : 104, p.y - p.r * 1.25); return [x, y, Math.min(w * .95, p.x + p.r * a) - x, p.y + p.r * (wide ? 1.3 : 1.1) - y]; };
  const settle = () => { mine = true; area = rest(); put(); };
  const shot = () => { mq.classList.remove('shot'); void mq.offsetWidth; mq.classList.add('shot'); bird?.blink(); };
  if (calm.matches) settle();
  else {
    const t0 = performance.now() + 500;
    const step = t => { if (mine) return; const [x, y, w, h] = rest(), k = Math.max(0, Math.min(1, (t - t0) / 1100)), e = k < .5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2; area = [x, y, w * e, h * e]; put(); if (k < 1) requestAnimationFrame(step); else shot(); };
    requestAnimationFrame(step);
  }
  addEventListener('resize', settle);
  const here = e => { const r = hero.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  addEventListener('pointermove', e => look(...here(e)), { passive: true });
  /* a finger is still followed while the page scrolls */
  for (const n of ['touchstart', 'touchmove']) addEventListener(n, e => look(...here(e.touches[0])), { passive: true });
  hero.addEventListener('pointerdown', e => { if (e.button || begin || e.pointerType === 'touch' || e.target.closest('a, button')) return; begin = here(e); moved = false; });
  hero.addEventListener('pointermove', e => {
    if (!begin) return;
    const p = here(e), x = Math.max(0, Math.min(hero.clientWidth, p[0])), y = Math.max(0, Math.min(hero.clientHeight, p[1])), [a, b] = begin;
    if (!moved && Math.hypot(x - a, y - b) < 6) return;
    if (!hero.hasPointerCapture(e.pointerId)) hero.setPointerCapture(e.pointerId);
    moved = mine = true; hero.classList.add('taken'); area = [Math.min(a, x), Math.min(b, y), Math.abs(x - a), Math.abs(y - b)]; put();
  });
  for (const n of ['pointerup', 'pointercancel']) hero.addEventListener(n, () => {
    if (moved) { if (area[2] < 24 || area[3] < 24) settle(); else { look(area[0] + area[2] / 2, area[1] + area[3] / 2); shot(); } }
    begin = null; moved = false;
  });
  const nav = $('.nav'), top = () => nav.classList.toggle('solid', scrollY > hero.offsetHeight - 80);
  addEventListener('scroll', top, { passive: true }); top();

  /* videos play while they are in view; pause is always there */
  const ICON = { play: '<path d="M7 5l12 7-12 7z"/>', pause: '<path d="M8 6v12M16 6v12" stroke-width="4"/>', off: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6" fill="none"/>', on: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 8a6 6 0 010 8M20 5a10 10 0 010 14" fill="none"/>' };
  const svg = i => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[i]}</svg>`;
  /* a video far out of sight gives its memory back: its first picture stays, and it goes on from the same place */
  const wake = v => { if (v.src) return; v.src = v.dataset.src; if (v.at) v.currentTime = v.at; };
  const far = new IntersectionObserver(es => es.forEach(({ target: v, isIntersecting: near }) => {
    if (near) { wake(v); return; }
    if (!v.src) return;
    v.dataset.src = v.getAttribute('src'); v.at = v.currentTime; v.pause(); v.removeAttribute('src'); v.load();
  }), { rootMargin: '60% 0px' });
  const seen = new IntersectionObserver(es => es.forEach(e => {
    const v = e.target;
    if (e.isIntersecting) { wake(v); if (!v.stopped && !calm.matches) v.play().catch(() => {}); } else v.pause();
  }), { threshold: .35 });
  for (const v of $$('video')) {
    const c = document.createElement('div'); c.className = 'vc';
    const b = document.createElement('button'), s = v.id === 'fv' ? document.createElement('button') : null;
    b.type = 'button'; if (s) { s.type = 'button'; c.append(s); } c.append(b); v.parentElement.append(c);
    const show = () => {
      b.innerHTML = svg(v.paused ? 'play' : 'pause'); b.ariaLabel = b.title = v.paused ? 'Play' : 'Pause';
      if (s) { s.innerHTML = svg(v.muted ? 'off' : 'on'); s.ariaLabel = s.title = v.muted ? 'Sound on' : 'Sound off'; }
    };
    b.onclick = () => { if (v.paused) { v.stopped = false; v.play(); } else { v.stopped = true; v.pause(); } };
    /* with the sound the film starts from the beginning */
    if (s) s.onclick = () => { v.muted = !v.muted; if (!v.muted) { v.currentTime = 0; v.stopped = false; v.play(); } };
    for (const e of ['play', 'pause', 'volumechange']) v.addEventListener(e, show);
    show(); far.observe(v); seen.observe(v);
  }
  const once = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('seen'); once.unobserve(e.target); } }), { threshold: .5 });
  once.observe($('.priv h2'));

  /* the capture screen, small: an area, marks, and the private details found */
  const tc = $('#tc'), g = tc.getContext('2d'), bar = $('#bar'), hint = $('#hint'), pic = new Image();
  const PRIVATE = [[467, 696, 200, 27], [473, 727, 132, 27], [462, 757, 119, 27]];
  let sel = null, marks = [], tool = 'box', from = null, live = null, run = 0;
  const RED = '#e5484d';
  function mark(m) {
    g.strokeStyle = g.fillStyle = RED; g.lineWidth = 5; g.lineCap = g.lineJoin = 'round';
    if (m.t === 'box') g.strokeRect(m.x, m.y, m.x2 - m.x, m.y2 - m.y);
    if (m.t === 'redact') { g.fillStyle = '#1d1f29'; g.fillRect(m.x, m.y, m.x2 - m.x, m.y2 - m.y); }
    if (m.t === 'arrow') {
      const a = Math.atan2(m.y2 - m.y, m.x2 - m.x), h = 30;
      g.beginPath(); g.moveTo(m.x, m.y); g.lineTo(m.x2 - Math.cos(a) * h * .7, m.y2 - Math.sin(a) * h * .7); g.stroke();
      g.beginPath(); g.moveTo(m.x2, m.y2); for (const d of [.45, -.45]) g.lineTo(m.x2 - Math.cos(a + d) * h, m.y2 - Math.sin(a + d) * h); g.fill();
    }
    if (m.t === 'num') { g.beginPath(); g.arc(m.x, m.y, 25, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = '700 27px Mona, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(m.n, m.x, m.y + 2); }
  }
  function paint() {
    g.drawImage(pic, 0, 0, 1600, 900);
    if (!sel) return;
    const { x, y, w, h } = sel;
    g.fillStyle = '#04101f94'; g.fillRect(0, 0, 1600, y); g.fillRect(0, y + h, 1600, 900 - y - h); g.fillRect(0, y, x, h); g.fillRect(x + w, y, 1600 - x - w, h);
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); marks.forEach(mark); if (live) mark(live); g.restore();
    g.strokeStyle = '#19d3bd'; g.lineWidth = 3; g.strokeRect(x, y, w, h); g.fillStyle = '#19d3bd';
    for (const [a, b] of [[0, 0], [.5, 0], [1, 0], [1, .5], [1, 1], [.5, 1], [0, 1], [0, .5]]) g.fillRect(x + w * a - 6, y + h * b - 6, 12, 12);
    g.font = '600 20px Mona, sans-serif'; const s = `${Math.round(w)} × ${Math.round(h)}`, tw = g.measureText(s).width + 24, ty = y > 44 ? y - 42 : y + 8;
    g.fillStyle = '#04101f'; g.fillRect(x, ty, tw, 34); g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(s, x + 12, ty + 18);
  }
  const pick = t => { tool = t; $$('[data-t]', bar).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.t === t))); };
  const at = e => { const r = tc.getBoundingClientRect(); return [Math.max(0, Math.min(1600, (e.clientX - r.left) / r.width * 1600)), Math.max(0, Math.min(900, (e.clientY - r.top) / r.height * 900))]; };
  const inside = ([x, y]) => sel && x > sel.x && y > sel.y && x < sel.x + sel.w && y < sel.y + sel.h;
  const say = t => { hint.textContent = t; hint.hidden = !t; };
  tc.addEventListener('pointerdown', e => {
    if (e.button || from) return;
    run++; const p = at(e); tc.setPointerCapture(e.pointerId);
    if (inside(p) && !bar.hidden) {
      if (tool === 'num') { marks.push({ t: 'num', x: p[0], y: p[1], n: marks.filter(m => m.t === 'num').length + 1 }); paint(); return; }
      from = { p, m: true };
    } else { from = { p }; sel = null; marks = []; bar.hidden = true; say(''); paint(); }
  });
  tc.addEventListener('pointermove', e => {
    if (!from) return;
    const [x, y] = at(e), [a, b] = from.p;
    if (from.m) live = tool === 'arrow' ? { t: tool, x: a, y: b, x2: x, y2: y } : { t: tool, x: Math.min(a, x), y: Math.min(b, y), x2: Math.max(a, x), y2: Math.max(b, y) };
    else sel = { x: Math.min(a, x), y: Math.min(b, y), w: Math.abs(x - a), h: Math.abs(y - b) };
    paint();
  });
  const up = () => {
    if (!from) return;
    if (from.m) { if (live && Math.hypot(live.x2 - live.x, live.y2 - live.y) > 12) marks.push(live); live = null; }
    else if (!sel || sel.w < 40 || sel.h < 40) { sel = null; say('Drag over the picture'); }
    else { bar.hidden = false; say('Now mark it, or find the private info'); }
    from = null; paint();
  };
  tc.addEventListener('pointerup', up); tc.addEventListener('pointercancel', up);
  function hide() {
    const got = PRIVATE.filter(([x, y, w, h]) => sel && x < sel.x + sel.w && sel.x < x + w && y < sel.y + sel.h && sel.y < y + h && !marks.some(m => m.p === y));
    got.forEach(([x, y, w, h]) => marks.push({ t: 'redact', p: y, x, y, x2: x + w, y2: y + h })); paint();
    say(got.length ? `${got.length} blacked out` : marks.some(m => m.p) ? 'Already blacked out' : 'Nothing private in this area');
  }
  bar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    run++; if (b.dataset.t) pick(b.dataset.t); else if (b.dataset.a === 'hide') hide(); else { marks.pop(); paint(); }
  });
  /* the same by itself, for the keyboard and for looking on */
  $('#show').addEventListener('click', async () => {
    const me = ++run, ease = t => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    const play = (ms, f) => new Promise(ok => { const t0 = performance.now(); const go = t => { if (me !== run) return; const k = calm.matches ? 1 : Math.min(1, (t - t0) / ms); f(ease(k)); paint(); k < 1 ? requestAnimationFrame(go) : ok(); }; requestAnimationFrame(go); });
    const wait = ms => new Promise(ok => setTimeout(() => me === run && ok(), ms));
    sel = null; marks = []; live = null; bar.hidden = true; say('');
    await play(900, k => { sel = { x: 372, y: 88, w: 1060 * k, h: 728 * k }; }); bar.hidden = false; await wait(300);
    pick('box'); await play(500, k => { live = { t: 'box', x: 1234, y: 286, x2: 1234 + 92 * k, y2: 286 + 51 * k }; }); marks.push(live); live = null; await wait(250);
    pick('arrow'); await play(500, k => { live = { t: 'arrow', x: 1096, y: 430, x2: 1096 + 128 * k, y2: 430 - 96 * k }; }); marks.push(live); live = null; await wait(450);
    hide();
  });
  pic.onload = paint; pic.src = 'img/try.webp'; document.fonts.load('600 20px Mona').then(() => pic.complete && paint());

  /* what an agent can do: one at a time */
  const tabs = $$('.tabs [role="tab"]'), choose = (t, focus) => tabs.forEach(x => {
    const on = x === t; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $(`#${x.getAttribute('aria-controls')}`).hidden = !on; if (on && focus) x.focus();
  });
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => choose(t));
    t.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) choose(tabs[(i + d + tabs.length) % tabs.length], true); });
  });
  choose(tabs[0]);

  /* Live Draw, on this page */
  const NS = 'http://www.w3.org/2000/svg', sheet = document.createElementNS(NS, 'svg'), penbar = $('#penbar'), pen = $('#pen');
  sheet.id = 'sheet'; sheet.setAttribute('aria-hidden', 'true'); document.body.append(sheet);
  const fit = () => { sheet.style.height = `${$('footer').offsetTop + $('footer').offsetHeight}px`; };
  let ink = '#ff8a1f', line = null, pts = [];
  const draw = on => { root.classList.toggle('drawing', on); penbar.hidden = !on; if (on) { fit(); $('[data-c]', penbar).focus({ preventScroll: true }); } else pen.focus({ preventScroll: true }); };
  pen.addEventListener('click', () => draw(true));
  addEventListener('keydown', e => { if (penbar.hidden) return; if (e.key === 'Escape') draw(false); else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sheet.lastChild?.remove(); } });
  addEventListener('resize', () => { if (sheet.firstChild) fit(); });
  const spot = e => { const r = sheet.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  sheet.addEventListener('pointerdown', e => { if (e.button || line) return; sheet.setPointerCapture(e.pointerId); pts = [spot(e)]; line = document.createElementNS(NS, 'path'); line.setAttribute('stroke', ink); line.setAttribute('d', `M${pts[0]}l.1 0`); sheet.append(line); });
  sheet.addEventListener('pointermove', e => {
    if (!line) return;
    pts.push(...(e.getCoalescedEvents?.() ?? [e]).map(spot));
    line.setAttribute('d', `M${pts[0]}` + pts.slice(1).map((p, i) => `Q${pts[i]} ${(pts[i][0] + p[0]) / 2} ${(pts[i][1] + p[1]) / 2}`).join(''));
  });
  for (const n of ['pointerup', 'pointercancel']) sheet.addEventListener(n, () => { line = null; });
  penbar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.c) { ink = b.dataset.c; $$('[data-c]', penbar).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }
    else if (b.dataset.a === 'undo') sheet.lastChild?.remove(); else if (b.dataset.a === 'clear') sheet.replaceChildren(); else draw(false);
  });
})();
