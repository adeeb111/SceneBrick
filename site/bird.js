/* A kingfisher made of feathers that looks at the pointer. No library, nothing loaded: plain WebGL2.
   startBird(canvas, options) returns { look(x, y), rest(), blink() } or null where WebGL2 is missing.
   options.place(w, h) gives where the head goes and how big it is, in pixels of the canvas. */
function startBird(canvas, { place, calm = false }) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return null;

  /* ---------- the shape: a head on a body, melted together ---------- */
  const HEAD = [0, .55, 0], HR = [.64, .6, .68], BODY = [0, -1.45, -.2], BR = [1.0, 1.35, .9], PIVOT = [0, .12, -.12];
  const len = v => Math.hypot(v[0], v[1], v[2]), norm = v => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const ell = (p, c, r) => { const q = [(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]], k = len(q), g = len([q[0] / r[0], q[1] / r[1], q[2] / r[2]]) || 1; return k * (k - 1) / g; };
  const sdf = p => { const a = ell(p, HEAD, HR), b = ell(p, BODY, BR), k = .42, h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
  const grad = p => { const e = .004; return norm([0, 1, 2].map(i => { const a = [...p], b = [...p]; a[i] += e; b[i] -= e; return sdf(a) - sdf(b); })); };
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const weight = y => smooth(-.55, .22, y);
  let seed = 7; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const lin = h => [16, 8, 0].map(s => ((h >> s & 255) / 255) ** 2.2), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

  /* ---------- the logo's colours, placed on the bird ---------- */
  const C = { blue: lin(0x0a8fcb), deep: lin(0x0175a0), navy: lin(0x052a5c), white: lin(0xf2f6f6), orange: lin(0xff850d), rust: lin(0xe0600a), teal: lin(0x05dcc3), sea: lin(0x0398a5) };
  const DEG = Math.PI / 180, EYE_A = 47 * DEG, EYE_E = 9 * DEG;
  const zone = p => {
    const d = norm([(p[0] - HEAD[0]) / HR[0], (p[1] - HEAD[1]) / HR[1], (p[2] - HEAD[2]) / HR[2]]);
    const a = Math.atan2(Math.abs(d[0]), d[2]) / DEG, e = Math.asin(d[1]) / DEG;
    const j = (rnd() - .5) * 4;
    if (p[1] > -.02) {
      const mid = 3 + 7 * Math.sin(Math.min(a, 90) * DEG), half = 15 * smooth(-8, 30, a) * (1 - .75 * smooth(75, 125, a)) + 2;
      if (a < 122 && Math.abs(e - mid + j * .5) < half) return ['navy', a, e];
      const low = mid - half, wide = 9 + 15 * smooth(10, 110, a);
      if (e < low + 4 && e > low - wide + j && a < 150) return ['white', a, e];
      if (e >= mid) return ['blue', a, e];
      return [a < 100 + j ? 'orange' : 'blue', a, e];
    }
    const b = Math.atan2(Math.abs(p[0]), p[2] + .2) / DEG + j;
    const collar = p[1] > -.42 && b > 62 && b < 118 && p[1] > -.42 + (b - 62) * .004;
    if (collar) return ['white', a, e];
    return [b < 60 ? 'orange' : b < 118 && p[1] < -.5 ? 'teal' : 'deep', a, e];
  };

  /* ---------- feathers: spread evenly, small at the face, long on the wings ---------- */
  const sizeAt = p => {
    if (p[1] > -.02) { const f = len([p[0], p[1] - HEAD[1], p[2] - .66]); return .075 + .085 * smooth(.1, 1.15, f); }
    const b = Math.atan2(Math.abs(p[0]), p[2] + .2) / DEG;
    return .16 + .1 * smooth(-.1, -1, p[1]) + (b > 60 && b < 118 ? .14 * smooth(-.4, -1.1, p[1]) : 0);
  };
  const eyeDir = s => [s * Math.sin(EYE_A) * Math.cos(EYE_E), Math.sin(EYE_E), Math.cos(EYE_A) * Math.cos(EYE_E)];
  const eyeAt = s => { const d = eyeDir(s); return [HEAD[0] + d[0] * HR[0] * .9, HEAD[1] + d[1] * HR[1] * .9, HEAD[2] + d[2] * HR[2] * .9]; };
  const EYE_R = .135, eyes = [eyeAt(-1), eyeAt(1)];
  const cells = new Map(), CELL = .12, key = (x, y, z) => `${x},${y},${z}`, out = [];
  for (let n = 0; n < 60000; n++) {
    const up = rnd() < .62;
    const u = rnd() * 2 - 1, t = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u), c = up ? HEAD : BODY, r = up ? HR : BR;
    let p = [c[0] + r[0] * s * Math.cos(t), c[1] + r[1] * u, c[2] + r[2] * s * Math.sin(t)];
    if (p[1] < -2.3) continue;
    let g; for (let i = 0; i < 3; i++) { g = grad(p); const d = sdf(p); p = p.map((v, k) => v - g[k] * d); }
    if (Math.abs(sdf(p)) > .02) continue;
    if (Math.hypot(p[0], (p[1] - HEAD[1] + .03) * 1.15) < .1 && p[2] > .4) continue;
    if (eyes.some(e => len([p[0] - e[0], p[1] - e[1], p[2] - e[2]]) < EYE_R * 1.1)) continue;
    const size = sizeAt(p), gap = size * .36, cx = p.map(v => Math.floor(v / CELL));
    let free = true;
    for (let x = -1; x < 2 && free; x++) for (let y = -1; y < 2 && free; y++) for (let z = -1; z < 2 && free; z++)
      for (const q of cells.get(key(cx[0] + x, cx[1] + y, cx[2] + z)) || []) if (len([p[0] - q[0], p[1] - q[1], p[2] - q[2]]) < gap) { free = false; break; }
    if (!free) continue;
    const k = key(...cx); cells.has(k) ? cells.get(k).push(p) : cells.set(k, [p]);
    /* they grow away from the beak, then down the body */
    const away = norm([p[0], p[1] - HEAD[1] + .02, p[2] - .72]), down = [p[0] * .15, -1, -.25], h = smooth(-.25, .45, p[1]);
    let f = away.map((v, i) => v * h + down[i] * (1 - h)); f = f.map(v => v + (rnd() - .5) * .16);
    const fd = dot(f, g), T = norm(f.map((v, i) => v - g[i] * fd)), [z] = zone(p);
    let col = C[z];
    if (z === 'blue') col = mix(C.blue, C.teal, rnd() < .3 ? .55 : rnd() * .16);
    if (z === 'deep') col = mix(C.deep, C.blue, rnd() * .6);
    if (z === 'teal') col = mix(C.teal, C.sea, .15 + rnd() * .7);
    if (z === 'orange') col = mix(C.orange, C.rust, rnd() * .65);
    if (z === 'navy') col = mix(C.navy, C.deep, rnd() * .18);
    out.push(...p, ...g, ...T, size * (.92 + rnd() * .2), z === 'teal' ? .3 : .4, .1 + rnd() * .1, weight(p[1]), ...col, z === 'blue' || z === 'teal' || z === 'deep' ? 1 : 0);
  }
  const FE = 17, count = out.length / FE;

  /* ---------- drawing ---------- */
  const POSE = `
    uniform vec3 uTurn; uniform float uBody, uBreath; uniform vec4 uCam; uniform vec2 uShift;
    const vec3 PIV = vec3(${PIVOT.map(v => v.toFixed(3)).join()});
    mat3 ry(float a){float s=sin(a),c=cos(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
    mat3 rx(float a){float s=sin(a),c=cos(a);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}
    mat3 rz(float a){float s=sin(a),c=cos(a);return mat3(c,s,0.,-s,c,0.,0.,0.,1.);}
    mat3 turn(float w){return ry(mix(uBody,uTurn.x,w))*rx(uTurn.y*w)*rz(uTurn.z*w);}
    vec3 posed(vec3 p,float w){p.xz*=1.+uBreath*(1.-w);p=turn(w)*(p-PIV)+PIV;p.y+=uBreath*.8*w;return p;}
    vec4 clip(vec3 p){float d=uCam.z-p.z;return vec4(p.x*uCam.x+uShift.x*d,(p.y-uCam.w)*uCam.y+uShift.y*d,d-1.2,d);}`;
  const LIGHT = `
    const vec3 KEY=normalize(vec3(-.55,.75,.75)),RIM=normalize(vec3(.85,.35,-.5));
    vec3 show(vec3 c){c=c/(1.+max(c.r,max(c.g,c.b))*.32);return pow(max(c,0.),vec3(1./2.2));}`;
  const program = (v, f) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(t); gl.shaderSource(o, '#version 300 es\nprecision highp float;' + s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  };
  const feather = program(POSE + `
    layout(location=0) in vec2 q; layout(location=1) in vec3 P; layout(location=2) in vec3 N; layout(location=3) in vec3 T; layout(location=4) in vec4 S; layout(location=5) in vec4 K;
    out vec2 vq; out vec3 vN,vT,vB,vW,vC; out float vI,vAO;
    void main(){
      vec3 B=cross(N,T); float t=q.y,x=q.x,s=S.x;
      float w=mix(.55,1.,smoothstep(0.,.45,t))*pow(max(1.-t*t*t,0.),.75);
      vec3 p=P+T*(t-.4)*s+B*x*w*s*S.y+N*s*(S.z*t*1.1+.1*(1.-abs(x))*w-.12*t*t);
      mat3 R=turn(S.w); p=posed(p,S.w);
      vq=vec2(x,t); vN=R*N; vT=R*T; vB=R*B; vW=p; vC=K.rgb; vI=K.a;
      /* the head throws a soft shade on the neck and breast */
      vec3 hc=posed(vec3(${HEAD}),1.); float under=smoothstep(1.35,.62,length((p-hc)*vec3(1.,.95,1.)));
      vAO=mix(1.-.78*under,1.,smoothstep(.35,.95,S.w));
      gl_Position=clip(p);
    }`, LIGHT + `
    in vec2 vq; in vec3 vN,vT,vB,vW,vC; in float vI,vAO; uniform vec4 uCam; uniform vec2 uShift; out vec4 o;
    void main(){
      vec3 N=normalize(vN),T=normalize(vT),B=normalize(vB); float side=vq.x<0.?-1.:1.,ax=abs(vq.x),t=vq.y;
      float f=(t*1.4-ax*.55)*58.,aa=clamp(1.4-fwidth(f)*.45,0.,1.),barb=sin(f)*aa;
      vec3 n=normalize(N+B*side*(.34+.2*ax)-T*.16+T*barb*.09);
      vec3 V=normalize(vec3(-uShift.x*uCam.z/uCam.x,uCam.w,uCam.z)*vec3(0.,1.,1.)-vW),H=normalize(KEY+V);
      float d=max(dot(n,KEY)*.8+.2,0.),nv=max(dot(n,V),0.),fr=pow(1.-nv,3.);
      vec3 c=vC; c=mix(c,c.brg*vec3(.25,1.,1.1)+vec3(0.,.12,.12),vI*fr*.55);
      float root=smoothstep(.22,.92,t); c*=mix(.2,1.12,root)*(1.+barb*.07);
      c*=1.+.35*smoothstep(.09,.0,ax)*root; c*=mix(1.,.62,smoothstep(.72,1.,ax)*(1.-root*.5));
      vec3 sky=mix(vec3(.10,.14,.2),vec3(.42,.52,.62),n.y*.5+.5);
      vec3 col=c*(sky*.62+d*vec3(1.75,1.66,1.55));
      float an=dot(T,H),sp=pow(max(sqrt(1.-an*an),0.),40.)*max(dot(n,H),0.);
      col+=(vC*.7+.08)*sp*root*(.35+vI*.5);
      col+=vec3(.12,.62,.72)*pow(max(dot(N,RIM),0.),1.6)*fr*2.1;
      col*=vAO; o=vec4(show(col),1.);
    }`);
  const solid = program(POSE + `
    layout(location=0) in vec3 P; layout(location=1) in vec3 N; layout(location=2) in float W;
    uniform vec4 uAt; uniform float uJaw; out vec3 vN,vL,vW;
    void main(){ vec3 p=P,n=N; if(uJaw!=0.){mat3 J=rx(uJaw);p=J*p;n=J*n;} p=p*uAt.w+uAt.xyz; float w=W<0.?1.:W; vL=P; vN=turn(w)*n; vW=posed(p,w); gl_Position=clip(vW); }`, LIGHT + `
    in vec3 vN,vL,vW; uniform vec4 uCam; uniform int uKind; uniform vec3 uGaze; uniform float uLid; out vec4 o;
    void main(){
      vec3 n=normalize(vN),V=normalize(vec3(0.,uCam.w,uCam.z)-vW),H=normalize(KEY+V),R=reflect(-V,n);
      if(uKind==0){o=vec4(show(vec3(.004,.012,.024)),1.);return;}
      if(uKind==1){
        float along=clamp(vL.z/1.0,0.,1.),d=max(dot(n,KEY)*.75+.25,0.);
        vec3 c=mix(vec3(.62,.12,.008),vec3(1.,.27,.012),smoothstep(0.,.45,along)); c*=.93+.07*sin(vL.z*46.+vL.y*30.);
        vec3 col=c*(d*1.75+.24+.18*(n.y*.5+.5))+pow(max(dot(n,H),0.),46.)*.75+vec3(.12,.62,.72)*pow(max(dot(n,RIM),0.),2.)*.5;
        col*=mix(.45,1.,smoothstep(0.,.22,along)); o=vec4(show(col),1.);return;}
      vec3 l=normalize(vL); float a=acos(clamp(dot(l,uGaze),-1.,1.)),e=fwidth(a);
      vec3 iris=mix(vec3(1.,.42,.04),vec3(.32,.07,.004),smoothstep(.62,1.,a)); iris*=.75+.25*sin(atan(l.y,l.x)*40.);
      vec3 c=mix(vec3(.003,.005,.008),iris,smoothstep(.66-e,.66+e,a)); c=mix(c,vec3(.006,.01,.016),smoothstep(.98-e,1.0+e,a));
      vec3 col=c*(.5+max(dot(n,KEY),0.)*1.1);
      vec3 q=R-KEY*dot(R,KEY); float box=dot(R,KEY)>0.?smoothstep(.36,.3,length(q)):0.;
      col+=box*1.7; col+=smoothstep(.93,.96,dot(R,normalize(vec3(.6,-.15,.8))))*vec3(.14,.34,.42);
      col+=vec3(.05,.22,.3)*pow(1.-max(dot(n,V),0.),3.);
      float lid=max(smoothstep(-.012,.012,l.y-mix(.8,-.25,uLid)),smoothstep(-.012,.012,mix(-.86,-.22,uLid)-l.y));
      vec3 skin=vec3(.02,.10,.2)*(.5+max(dot(n,KEY),0.)*1.5); o=vec4(show(mix(col,skin,lid)),1.);
    }`);

  const attr = (data, list, stride, div) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); let o = 0; for (const [i, n] of list) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, o * 4); if (div) gl.vertexAttribDivisor(i, 1); o += n; } };
  const grid = (cols, rows, at) => { const v = [], P = (i, j) => at(i / cols, j / rows); for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) v.push(...P(i + a, j + b)); return v; };
  const mesh = data => { const a = gl.createVertexArray(); gl.bindVertexArray(a); attr(data, [[0, 3], [1, 3], [2, 1]], 7); return { a, n: data.length / 7 }; };
  const leaf = grid(2, 7, (u, v) => [u * 2 - 1, v]), fa = gl.createVertexArray(); gl.bindVertexArray(fa); attr(leaf, [[0, 2]], 2); attr(out, [[1, 3], [2, 3], [3, 3], [4, 4], [5, 4]], FE, true);
  /* a dark body under the feathers, so no light comes through */
  const core = mesh(grid(40, 48, (u, v) => {
    const y = -2.6 + v * 3.66, t = u * Math.PI * 2, z0 = -.2 + .18 * smooth(-1, .4, y); let r = 0;
    for (let s = .02; s < 1.2; s += .02) if (sdf([s * Math.cos(t), y, z0 + s * Math.sin(t)]) < 0) r = s;
    return [r * .95 * Math.cos(t), y, z0 + r * .95 * Math.sin(t), Math.cos(t), 0, Math.sin(t), weight(y)];
  }));
  const ball = mesh(grid(32, 20, (u, v) => { const t = u * Math.PI * 2, p = v * Math.PI, d = [Math.sin(p) * Math.cos(t), Math.cos(p), Math.sin(p) * Math.sin(t)]; return [...d, ...d, -1]; }));
  /* the beak is two halves, so it can open a little */
  const LONG = 1.0, half = up => mesh(grid(20, 22, (u, v) => {
    const at = (u, v) => { const r = Math.pow(1 - v, .82) * (1 + .1 * Math.sin(v * 3.1)), a = u * Math.PI * 2, s = Math.sin(a), hi = (up ? .14 : .105) * r; return [.132 * r * Math.cos(a), up ? Math.max(s, -.06) * hi : -Math.max(s, -.06) * hi - .004, v * LONG]; };
    const p = at(u, v), V = Math.min(v, .97), a = at(u - .01, V), b = at(u + .01, V), c = at(u, V - .02), d = at(u, V + .02), du = b.map((x, i) => x - a[i]), dv = d.map((x, i) => x - c[i]);
    let n = norm(cross(du, dv)); if (n[0] * p[0] + n[1] * (p[1] - (up ? .02 : -.02)) < 0) n = n.map(x => -x);
    if (v > .86) n = norm([n[0], n[1], n[2] + (v - .86) * 14]);
    return [...p, ...n, -1];
  }));
  const top = half(true), low = half(false);

  /* the feathers live on the graphics card now; the lists are not needed again */
  out.length = 0; cells.clear();

  /* ---------- life ---------- */
  const D = 7.2, F = 3.6, CY = .1; let seen = true, W = 1, H = 1, dpr = 1, limit = 1.5, spot = { x: 0, y: 0, r: 100 };
  const size = () => { W = canvas.clientWidth || 1; H = canvas.clientHeight || 1; dpr = Math.min(devicePixelRatio || 1, limit); if (!seen) return; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); spot = place(W, H); };
  size(); new ResizeObserver(() => { size(); if (calm) draw(); }).observe(canvas);
  const now = { x: -.35, y: .05, z: 0 }, vel = { x: 0, y: 0, z: 0 }, aim = { x: -.35, y: .05, z: 0 };
  let body = -.18, blinkAt = 0, lid = 0, jaw = 0, jawTo = 0, last = 0, touched = -1e9, nextLook = 1800, nextBlink = 2600, time = 0;
  const cap = (v, a, b) => Math.max(a, Math.min(b, v));
  /* where a point of the screen lies, seen from the head: as if the screen were a pane in front of it */
  const toward = (x, y) => { const dx = (x - spot.x) / spot.r, dy = (y - spot.y) / spot.r, z = 2.1; aim.x = cap(Math.atan2(dx, z), -1.15, 1.15); aim.y = cap(Math.atan2(dy, Math.hypot(z, dx * .6)), -.5, .62); aim.z = cap(-aim.x * aim.y * .35, -.2, .2); };
  const draw = () => {
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
    /* spot.r is the head's half height in pixels */
    const f = spot.r * 2 / H * D / .62, cam = [f * H / W, f, D, HEAD[1]], sh = [spot.x / W * 2 - 1, 1 - spot.y / H * 2], br = calm ? 0 : Math.sin(time * .0019) * .006;
    for (const { p, u } of [feather, solid]) { gl.useProgram(p); gl.uniform3f(u.uTurn, now.x, now.y, now.z); gl.uniform1f(u.uBody, body); gl.uniform1f(u.uBreath, br); gl.uniform4f(u.uCam, ...cam); gl.uniform2f(u.uShift, ...sh); }
    const u = solid.u, put = (m, kind, at, jawAngle = 0) => { gl.bindVertexArray(m.a); gl.uniform1i(u.uKind, kind); gl.uniform4f(u.uAt, ...at); gl.uniform1f(u.uJaw, jawAngle); gl.drawArrays(gl.TRIANGLES, 0, m.n); };
    put(core, 0, [0, 0, 0, 1]);
    const bk = [0, HEAD[1] - .03, HEAD[2] + .5, 1]; put(top, 1, bk, .05 - jaw * .25); put(low, 1, bk, .05 + jaw);
    gl.uniform1f(u.uLid, lid);
    const gx = cap(aim.x - now.x, -.4, .4), gy = cap(aim.y - now.y, -.3, .3);
    for (const s of [-1, 1]) { const d = eyeDir(s), g = norm([d[0] * .92 + gx * .9, d[1] - gy * .9, d[2] + .12]); gl.uniform3f(u.uGaze, ...g); put(ball, 2, [...eyes[s < 0 ? 0 : 1], EYE_R]); }
    gl.useProgram(feather.p); gl.bindVertexArray(fa); gl.drawArraysInstanced(gl.TRIANGLES, 0, leaf.length / 2, count);
  };
  let slow = 0, on = false;
  const frame = t => {
    if (!seen || document.hidden) { on = false; return; }
    const real = t - last, dt = Math.min(40, real) / 1000; last = t; time = t;
    if (real > 30 && real < 400) { if (++slow > 45 && limit > 1) { limit = Math.max(1, limit - .5); slow = 0; size(); } } else slow = Math.max(0, slow - .5);
    if (t - touched > 3500 && t > nextLook) { const r = Math.random; toward(spot.x + (r() - .62) * spot.r * 5, spot.y + (r() - .4) * spot.r * 2.6); aim.z = (r() - .5) * .5; nextLook = t + 1300 + r() * 2600; }
    /* birds turn their heads quickly and stop short */
    for (let i = 0; i < 4; i++) for (const k of ['x', 'y', 'z']) { vel[k] += ((aim[k] - now[k]) * 95 - vel[k] * 15.5) * dt / 4; now[k] += vel[k] * dt / 4; }
    body += (-.12 + now.x * .16 - body) * Math.min(1, dt * 2.5);
    if (t > nextBlink) { blinkAt = t; nextBlink = t + 2200 + Math.random() * 4200; }
    const b = (t - blinkAt) / 190; lid = b >= 0 && b < 1 ? Math.sin(b * Math.PI) ** .7 : 0;
    jaw += (jawTo - jaw) * Math.min(1, dt * 18); if (jaw > .14) jawTo = 0;
    draw(); requestAnimationFrame(frame);
  };
  const go = () => { if (!on && !calm && seen && !document.hidden) { on = true; last = performance.now(); requestAnimationFrame(frame); } };
  new IntersectionObserver(e => { const s = e[0].isIntersecting; if (s === seen) return; seen = s; /* out of sight it holds no picture */ if (s) { size(); draw(); go(); } else canvas.width = canvas.height = 1; }).observe(canvas); document.addEventListener('visibilitychange', go);
  draw(); go();
  return {
    look(x, y) { touched = performance.now(); toward(x, y); if (calm) { Object.assign(now, aim); draw(); } },
    blink() { blinkAt = performance.now(); nextBlink = blinkAt + 2500; jawTo = .16; },
    rest() { touched = -1e9; }, count
  };
}
