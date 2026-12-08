/* Home page: figures from the exported data, the particle hero, the discipline switch and the motion. */
const PF = window.PF;
const body = document.body;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const set = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };

/* ---------------- data-driven figures and card pictures ---------------- */
const [mg, ft, det] = await Promise.all([
  PF.json("data/minigrid/summary.json"), PF.json("data/metertrust/feeder.json"), PF.json("data/metertrust/detection.json"),
]);
const range = (vals, d) => {
  const lo = PF.fmt(Math.min(...vals), d), hi = PF.fmt(Math.max(...vals), d);
  return lo === hi ? lo : `${lo}–${hi}`;
};
// Static text in index.html is the no-JS fallback; tools/check_site.py keeps the two equal.
set("t-lcoe", `US$${range(mg.final.filter((r) => r.case.includes("demand high")).map((r) => r.lcoe_delivered_usd_kwh), 2)}`);
set("t-diesel", `US$${range(mg.main.filter((r) => r.design === "diesel_only").map((r) => r.lcoe_usd_kwh), 2)}`);
set("t-balance", range(det.all.balance.filter((r) => r.cls === "load_change").map((r) => r.detected * 100), 0));

// feeder geometry shared by the card picture and the 3D hero
const lat0 = ft.buses.reduce((a, b) => a + b.lat, 0) / ft.buses.length, kx = Math.cos((lat0 * Math.PI) / 180);
const G = Object.fromEntries(ft.buses.map((b) => [b.id, [b.lat, -b.lon * kx]]));
{
  const xs = Object.values(G).map((p) => p[0]), ys = Object.values(G).map((p) => p[1]);
  const mnx = Math.min(...xs), mny = Math.min(...ys), sx = Math.max(...xs) - mnx, sy = Math.max(...ys) - mny;
  const s = 300 / sx, W = 320, H = sy * s + 40;
  const P = (id) => [10 + (G[id][0] - mnx) * s, 20 + (G[id][1] - mny) * s];
  const lines = ft.lines.filter((l) => G[l.from] && G[l.to])
    .map((l) => { const a = P(l.from), b = P(l.to); return `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`; }).join("");
  const meters = ft.buses.filter((b) => b.meter).map((b) => { const [x, y] = P(b.id); return `<rect class="m" x="${(x - 3).toFixed(1)}" y="${(y - 3).toFixed(1)}" width="6" height="6"/>`; }).join("");
  const [tx, ty] = P(ft.trafo.lv_bus);
  set("viz-feeder", `<svg viewBox="0 0 ${W + 30} ${H.toFixed(0)}" preserveAspectRatio="xMidYMid meet"><path class="ln" d="${lines}"/><path class="cur" d="${lines}"/>${meters}
    <circle class="tx" cx="${tx + 12}" cy="${ty}" r="7"/><circle class="tx" cx="${tx + 21}" cy="${ty}" r="7"/></svg>`);
}
{
  const f = mg.final.find((r) => r.case === "hybrid | demand high | clinic high");
  const dz = mg.main.find((r) => r.case === "diesel_only | demand high | clinic high");
  const bar = (cls, label, v) => `<div class="bar ${cls}"><span>${label}, US$${PF.fmt(v, 2)}/kWh</span><i style="--w:${((100 * v) / dz.lcoe_usd_kwh).toFixed(1)}%"></i></div>`;
  set("viz-bars", bar("", "Diesel only", dz.lcoe_usd_kwh) + bar("final", "Solar + battery, final design", f.lcoe_delivered_usd_kwh));
}

/* ---------------- 3D particle hero ---------------- */
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// Sample `count` points along segments [{a, b, s0, s1}] weighted by length; s is the position of the current pulse.
function sample(segs, count, rnd, jitter = 0.006) {
  const len = segs.map((g) => Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]) || 1e-6);
  const cum = []; len.reduce((a, l, i) => (cum[i] = a + l), 0);
  const tot = cum[cum.length - 1], pos = [], seq = [];
  for (let n = 0; n < count; n++) {
    const r = rnd() * tot; let i = cum.findIndex((c) => c >= r); if (i < 0) i = segs.length - 1;
    const g = segs[i], t = rnd();
    for (let k = 0; k < 3; k++) pos.push(g.a[k] + (g.b[k] - g.a[k]) * t + (rnd() - 0.5) * jitter);
    seq.push(g.s0 + (g.s1 - g.s0) * t);
  }
  return { pos, seq };
}
const xf = (pts, { s = 1, rx = 0, ry = 0, tx = 0, ty = 0, tz = 0 }) => {
  const out = [];
  for (let i = 0; i < pts.length; i += 3) {
    let [x, y, z] = [pts[i] * s, pts[i + 1] * s, pts[i + 2] * s];
    [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
    [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
    out.push(x + tx, y + ty, z + tz);
  }
  return out;
};

// A phone with lines of code on its screen; the pulse runs down the code like typing.
function phone(count, rnd) {
  const w = 0.55, h = 1.1, r = 0.17, ring = [];
  for (let q = 0; q < 4; q++) {
    const cx = q === 0 || q === 3 ? w - r : -(w - r), cy = q < 2 ? h - r : -(h - r);
    for (let k = 0; k <= 6; k++) { const a = (q * Math.PI) / 2 + (k / 6) * (Math.PI / 2); ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  const segs = [];
  for (const z of [0.05, -0.05]) ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; segs.push({ a: [p[0], p[1], z], b: [q[0], q[1], z], s0: i / ring.length, s1: (i + 1) / ring.length }); });
  const code = [], indent = [0, 1, 2, 2, 1, 2, 3, 3, 2, 1, 1, 2, 2, 1, 0];
  indent.forEach((ind, i) => {
    const y = 0.74 - i * 0.105, x0 = -0.4 + ind * 0.08, l1 = 0.12 + rnd() * 0.22, l2 = rnd() * 0.3, s = i / indent.length;
    code.push({ a: [x0, y, 0.06], b: [Math.min(x0 + l1, 0.4), y, 0.06], s0: s, s1: s + 0.02 });
    if (x0 + l1 + 0.05 + l2 < 0.42 && l2 > 0.06) code.push({ a: [x0 + l1 + 0.05, y, 0.06], b: [x0 + l1 + 0.05 + l2, y, 0.06], s0: s + 0.02, s1: s + 0.04 });
  });
  const bits = [{ a: [-0.1, 0.97, 0.06], b: [0.1, 0.97, 0.06], s0: 0, s1: 0 }, { a: [-0.16, -0.98, 0.06], b: [0.16, -0.98, 0.06], s0: 1, s1: 1 }];
  const nA = Math.round(count * 0.32), nB = Math.round(count * 0.6);
  const A = sample(segs, nA, rnd), B = sample(code, nB, rnd, 0.01), C = sample(bits, count - nA - nB, rnd);
  return { pos: [...A.pos, ...B.pos, ...C.pos], seq: [...A.seq, ...B.seq, ...C.seq] };
}

// The real SimBench feeder lying flat, meters as small posts, the transformer standing at its head.
function feeder(count, rnd) {
  const ids = Object.keys(G), xs = ids.map((i) => G[i][0]), ys = ids.map((i) => G[i][1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, s = 2.6 / (Math.max(...xs) - Math.min(...xs));
  const P = (id) => [(G[id][0] - cx) * s, 0, (G[id][1] - cy) * s];
  // distance along the network from the transformer, so the current pulse flows outward
  const adj = {};
  ft.lines.forEach((l) => {
    if (!G[l.from] || !G[l.to]) return;
    const a = P(l.from), b = P(l.to), d = Math.hypot(a[0] - b[0], a[2] - b[2]);
    (adj[l.from] ||= []).push([l.to, d]); (adj[l.to] ||= []).push([l.from, d]);
  });
  const dist = { [ft.trafo.lv_bus]: 0 }, queue = [ft.trafo.lv_bus];
  while (queue.length) { const u = queue.shift(); (adj[u] || []).forEach(([v, d]) => { if (dist[v] === undefined) { dist[v] = dist[u] + d; queue.push(v); } }); }
  const dmax = Math.max(...Object.values(dist)), sq = (id) => (dist[id] ?? dmax) / dmax;
  const lines = ft.lines.filter((l) => G[l.from] && G[l.to]).map((l) => ({ a: P(l.from), b: P(l.to), s0: sq(l.from), s1: sq(l.to) }));
  const posts = ft.buses.filter((b) => b.meter).map((b) => { const p = P(b.id); return { a: p, b: [p[0], 0.13, p[2]], s0: sq(b.id), s1: sq(b.id) + 0.03 }; });
  const t = P(ft.trafo.lv_bus), coil = [];
  for (const yc of [0.2, 0.36]) for (let k = 0; k < 24; k++) {
    const a0 = (k / 24) * 2 * Math.PI, a1 = ((k + 1) / 24) * 2 * Math.PI;
    coil.push({ a: [t[0] + 0.1 * Math.cos(a0), yc + 0.1 * Math.sin(a0), t[2]], b: [t[0] + 0.1 * Math.cos(a1), yc + 0.1 * Math.sin(a1), t[2]], s0: 0, s1: 0 });
  }
  const mv = [{ a: [t[0], 0.46, t[2]], b: [t[0], 0.95, t[2]], s0: 0, s1: 0 }, { a: [t[0], 0, t[2]], b: [t[0], 0.1, t[2]], s0: 0, s1: 0 }];
  const nA = Math.round(count * 0.6), nB = Math.round(count * 0.18), nC = Math.round(count * 0.15);
  const A = sample(lines, nA, rnd, 0.012), B = sample(posts, nB, rnd), C = sample(coil, nC, rnd), D = sample(mv, count - nA - nB - nC, rnd);
  return { pos: [...A.pos, ...B.pos, ...C.pos, ...D.pos], seq: [...A.seq, ...B.seq, ...C.seq, ...D.seq] };
}

function buildShapes(N) {
  const rnd = rng(11), hue = (n, v) => new Array(n).fill(v), h = N >> 1;
  const ph = phone(N, rnd), fe = feeder(N, rnd), phH = phone(h, rnd), feH = feeder(N - h, rnd);
  return {
    sw: { pos: xf(ph.pos, { s: 0.84, ry: -0.42, rx: 0.06, ty: -0.08 }), seq: ph.seq, hue: hue(N, 0) },
    el: { pos: xf(fe.pos, { rx: 0.62, ry: -0.3, ty: -0.25 }), seq: fe.seq, hue: hue(N, 1) },
    both: {
      pos: [...xf(phH.pos, { s: 0.72, ry: -0.42, tx: -1.05, ty: 0.05 }), ...xf(feH.pos, { s: 0.68, rx: 0.62, ry: -0.3, tx: 0.78, ty: -0.2 })],
      seq: [...phH.seq, ...feH.seq], hue: [...hue(h, 0), ...hue(N - h, 1)],
    },
  };
}

async function startHero() {
  const canvas = document.getElementById("hero-gl");
  let THREE, renderer;
  try { THREE = await import("https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js"); } catch { return null; }
  try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "high-performance" }); } catch { return null; }
  const pr = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pr);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(0, 0, 6.2);
  const N = innerWidth < 700 ? 2800 : 5600, shapes = buildShapes(N), rnd = rng(5);
  const from = new Float32Array(N * 3), to = new Float32Array(shapes.both.pos), seq = new Float32Array(N * 2), hue = new Float32Array(N * 2);
  const delay = new Float32Array(N), dir = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = 2.6 + rnd() * 2.2, q = Math.sqrt(1 - u * u), m = 0.4 + rnd() * 0.6;
    from.set([r * q * Math.cos(a), r * u, r * q * Math.sin(a)], i * 3);
    dir.set([q * Math.cos(a) * m, u * m, q * Math.sin(a) * m], i * 3);
    seq.set([rnd(), shapes.both.seq[i]], i * 2); hue.set([shapes.both.hue[i], shapes.both.hue[i]], i * 2);
    delay[i] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(to), 3));
  const attr = { aFrom: [from, 3], aTo: [to, 3], aSeq: [seq, 2], aHue: [hue, 2], aDelay: [delay, 1], aDir: [dir, 3] };
  Object.entries(attr).forEach(([n, [arr, k]]) => geo.setAttribute(n, new THREE.BufferAttribute(arr, k)));
  const U = {
    uProg: { value: reduce ? 1 : 0 }, uTime: { value: 0 }, uScatter: { value: 0 }, uSize: { value: 24 * pr }, uAspect: { value: 1 },
    uMouse: { value: new THREE.Vector2(9, 9) }, uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() },
    uHot: { value: new THREE.Color() }, uAlpha: { value: 0.7 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float uProg, uTime, uScatter, uSize, uAspect; uniform vec2 uMouse;
      attribute vec3 aFrom, aTo, aDir; attribute vec2 aSeq, aHue; attribute float aDelay;
      varying float vBright, vHue, vFade;
      void main() {
        float t = clamp(uProg * 1.6 - aDelay * 0.6, 0.0, 1.0); t = t * t * (3.0 - 2.0 * t);
        vec3 p = mix(aFrom, aTo, t) + aDir * (sin(t * 3.14159) * 0.5 + uScatter * 2.4);
        float w = fract(mix(aSeq.x, aSeq.y, t) * 2.0 - uTime * 0.22);
        vBright = pow(1.0 - w, 10.0) * t;
        vHue = mix(aHue.x, aHue.y, t);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vec4 clip = projectionMatrix * mv;
        vec2 d = clip.xy / clip.w - uMouse; d.x *= uAspect;
        float f = smoothstep(0.3, 0.0, length(d));
        mv.xy += normalize(d + vec2(1e-4)) * f * 0.28;
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * (1.0 + vBright) / -mv.z;
        vFade = 1.0 - uScatter;
      }`,
    fragmentShader: `
      uniform vec3 uColA, uColB, uHot; uniform float uAlpha;
      varying float vBright, vHue, vFade;
      void main() {
        float a = smoothstep(0.5, 0.12, length(gl_PointCoord - 0.5));
        vec3 c = mix(mix(uColA, uColB, vHue), uHot, vBright * 0.8);
        gl_FragColor = vec4(c, a * vFade * (uAlpha + vBright * 0.3));
      }`,
  });
  const group = new THREE.Group(), pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; group.add(pts); scene.add(group);
  const draw = () => renderer.render(scene, camera);

  const theme = () => {
    const dark = PF.dark();
    U.uColA.value.set(dark ? "#7d97ff" : "#1f3fd1"); U.uColB.value.set(dark ? "#ffb547" : "#d98a00");
    U.uHot.value.set(dark ? "#ffffff" : "#0f1115"); U.uAlpha.value = dark ? 0.62 : 0.8;
    mat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending; mat.needsUpdate = true;
  };
  theme(); PF.onTheme(() => { theme(); draw(); });

  const size = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, aspect = w / h;
    renderer.setSize(w, h, false); camera.aspect = aspect; camera.updateProjectionMatrix(); U.uAspect.value = aspect;
    const visW = 2 * 6.2 * Math.tan((35 * Math.PI) / 360) * aspect;
    group.scale.setScalar(Math.max(0.42, Math.min(1, (visW * 0.9) / 3.3)));
    if (aspect > 1.05) group.position.set(visW * 0.14, 0.34, 0); else group.position.set(0, 0.62, 0);
    draw();
  };
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.ty = -(((e.clientY - r.top) / r.height) * 2 - 1);
    U.uMouse.value.set(mouse.tx, mouse.ty);
  }, { passive: true });
  canvas.parentElement.addEventListener("pointerleave", () => U.uMouse.value.set(9, 9));

  let last = performance.now(), visible = true;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (visible) {
      U.uTime.value += dt;
      if (!reduce) {
        const h = canvas.parentElement.offsetHeight || innerHeight;
        U.uScatter.value = Math.min(1, Math.max(0, scrollY / h));
      }
      mouse.x += (mouse.tx - mouse.x) * 0.05; mouse.y += (mouse.ty - mouse.y) * 0.05;
      group.rotation.y = mouse.x * 0.28 + Math.sin(U.uTime.value * 0.25) * 0.1;
      group.rotation.x = -mouse.y * 0.12 + U.uScatter.value * 0.6;
      draw();
    }
    requestAnimationFrame(frame);
  }
  const heroSeen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
  heroSeen.observe(canvas);
  const heroSize = new ResizeObserver(size);
  heroSize.observe(canvas);
  size();
  if (!reduce) requestAnimationFrame(frame);

  const A = geo.attributes;
  function morph(key) {
    const P = U.uProg.value, S = shapes[key];
    for (let i = 0; i < N; i++) {
      let t = Math.min(1, Math.max(0, P * 1.6 - delay[i] * 0.6)); t = t * t * (3 - 2 * t);
      for (let k = 0; k < 3; k++) from[i * 3 + k] += (to[i * 3 + k] - from[i * 3 + k]) * t;
      seq[i * 2] += (seq[i * 2 + 1] - seq[i * 2]) * t; hue[i * 2] += (hue[i * 2 + 1] - hue[i * 2]) * t;
      to[i * 3] = S.pos[i * 3]; to[i * 3 + 1] = S.pos[i * 3 + 1]; to[i * 3 + 2] = S.pos[i * 3 + 2];
      seq[i * 2 + 1] = S.seq[i]; hue[i * 2 + 1] = S.hue[i];
    }
    ["aFrom", "aTo", "aSeq", "aHue"].forEach((n) => (A[n].needsUpdate = true));
    if (reduce || !window.gsap) { U.uProg.value = 1; draw(); return; }
    U.uProg.value = 0;
    window.gsap.to(U.uProg, { value: 1, duration: 1.9, ease: "none", overwrite: true });
  }
  const intro = () => { if (window.gsap && !reduce) window.gsap.to(U.uProg, { value: 1, duration: 2.8, ease: "power1.out", delay: 0.15 }); else U.uProg.value = 1; };
  return { U, morph, intro };
}

/* ---------------- discipline switch ---------------- */
const cards = $$(".card"), thumb = document.querySelector(".breaker-thumb"), countEl = document.getElementById("work-count");
const placeThumb = () => {
  const b = document.querySelector(".breaker button[aria-pressed='true']");
  thumb.style.width = `${b.offsetWidth}px`; thumb.style.transform = `translateX(${b.offsetLeft}px)`;
};
const count = () => { countEl.textContent = `${cards.filter((c) => !c.hidden).length} projects`; };
let hero = null;
function setMode(mode) {
  if (body.dataset.mode === mode) return;
  $$(".breaker button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  placeThumb();
  const g = window.gsap, Flip = window.Flip, state = g && Flip && !reduce ? Flip.getState(cards) : null;
  body.dataset.mode = mode;
  cards.forEach((c) => (c.hidden = !(mode === "both" || c.dataset.d === mode)));
  count();
  if (state) {
    Flip.from(state, {
      duration: 0.75, ease: "power3.inOut", absolute: true,
      onEnter: (els) => g.fromTo(els, { opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1, y: 0, duration: 0.55, delay: 0.2 }),
      onLeave: (els) => g.to(els, { opacity: 0, scale: 0.92, duration: 0.35 }),
      onComplete: () => window.ScrollTrigger && window.ScrollTrigger.refresh(),
    });
  }
  if (hero) hero.morph(mode);
}
$$(".breaker button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
count(); placeThumb();
addEventListener("resize", placeThumb);
if (document.fonts) document.fonts.ready.then(placeThumb);

/* card spotlight */
cards.forEach((c) => c.addEventListener("pointermove", (e) => {
  const r = c.getBoundingClientRect(); c.style.setProperty("--mx", `${e.clientX - r.left}px`); c.style.setProperty("--my", `${e.clientY - r.top}px`);
}));

/* seamless ticker */
$$(".ticker-row").forEach((row) => { const t = row.querySelector(".ticker-track").cloneNode(true); t.setAttribute("aria-hidden", "true"); row.appendChild(t); });

/* nav border once scrolled */
const nav = document.querySelector(".nav");
const onScroll = () => nav.classList.toggle("scrolled", scrollY > 40);
addEventListener("scroll", onScroll, { passive: true }); onScroll();

/* ---------------- motion ---------------- */
const splitChars = (el) => {
  el.querySelectorAll(".line").forEach((line) => { line.innerHTML = [...line.textContent].map((c) => `<span class="ch">${c}</span>`).join(""); });
  return el.querySelectorAll(".ch");
};
const splitWords = (el) => { el.innerHTML = el.textContent.split(" ").map((w) => `<span class="w">${w}</span>`).join(" "); return el.querySelectorAll(".w"); };

hero = await startHero();
const g = window.gsap;
if (g && !reduce) {
  g.registerPlugin(window.ScrollTrigger, window.Flip);
  const ST = window.ScrollTrigger;
  // Re-measure once the layout settles after a resize or rotation.
  let rz, lenis;
  const settle = () => {
    clearTimeout(rz);
    rz = setTimeout(() => { lenis?.resize(); requestAnimationFrame(() => ST.refresh()); }, 300);
  };
  addEventListener("resize", settle);
  addEventListener("orientationchange", settle);
  if (window.Lenis) {
    lenis = new window.Lenis({ lerp: 0.1, smoothWheel: true });
    lenis.on("scroll", ST.update);
    g.ticker.add((t) => lenis.raf(t * 1000)); g.ticker.lagSmoothing(0);
    $$('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => {
      const target = document.querySelector(a.getAttribute("href"));
      if (target) { e.preventDefault(); lenis.scrollTo(target, { offset: -60 }); }
    }));
  }
  // intro: the name rises letter by letter while the particles gather
  g.from(splitChars(document.querySelector(".hero-name")), { yPercent: 115, duration: 1.2, ease: "expo.out", stagger: 0.035, delay: 0.15 });
  g.from([".hero-line", ".breaker"], { y: 24, opacity: 0, duration: 1, ease: "power3.out", stagger: 0.12, delay: 0.7, onComplete: placeThumb });
  if (hero) {
    hero.intro();
  }
  // work heading and cards
  const wh = document.querySelector(".work-head h2");
  wh.innerHTML = wh.textContent.split(" ").map((w) => `<span style="display:inline-block;overflow:hidden;vertical-align:top"><span class="w" style="display:inline-block">${w}</span></span>`).join(" ");
  g.from(wh.querySelectorAll(".w"), { yPercent: 110, duration: 1, ease: "expo.out", stagger: 0.08, scrollTrigger: { trigger: wh, start: "top 85%" } });
  g.set(cards, { y: 60, opacity: 0 });
  ST.batch(cards, { start: "top 92%", once: true, onEnter: (b) => g.to(b, { y: 0, opacity: 1, duration: 0.9, ease: "power3.out", stagger: 0.08, overwrite: true }) });
  $$(".bar i").forEach((i) => g.from(i, { scaleX: 0, duration: 1.4, ease: "expo.out", scrollTrigger: { trigger: i, start: "top 95%" } }));
  $$(".count").forEach((el) => {
    const o = { v: 0 };
    g.to(o, { v: +el.dataset.to, duration: 1.8, ease: "power2.out", scrollTrigger: { trigger: el, start: "top 92%" }, onUpdate: () => (el.textContent = PF.fmt(o.v)) });
  });
  // statement: the words light up as you read
  g.fromTo(splitWords(document.getElementById("statement")), { opacity: 0.14 }, { opacity: 1, stagger: 0.1, ease: "none", scrollTrigger: { trigger: "#statement", start: "top 80%", end: "bottom 45%", scrub: true } });
  g.from(".facts > div", { y: 30, opacity: 0, duration: 0.8, ease: "power3.out", stagger: 0.08, scrollTrigger: { trigger: ".facts", start: "top 90%" } });
  // contact
  const cb = document.querySelector(".contact-big");
  cb.querySelectorAll(".line").forEach((l) => { l.innerHTML = `<span style="display:inline-block">${l.textContent}</span>`; });
  g.from(cb.querySelectorAll(".line > span"), { yPercent: 110, duration: 1.1, ease: "expo.out", stagger: 0.1, scrollTrigger: { trigger: cb, start: "top 85%" } });
  // magnetic buttons
  $$(".magnetic").forEach((el) => {
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      g.to(el, { x: (e.clientX - r.left - r.width / 2) * 0.3, y: (e.clientY - r.top - r.height / 2) * 0.4, duration: 0.4, ease: "power3.out" });
    });
    el.addEventListener("pointerleave", () => g.to(el, { x: 0, y: 0, duration: 0.8, ease: "elastic.out(1, 0.4)" }));
  });
} else if (hero) {
  hero.intro();
}
