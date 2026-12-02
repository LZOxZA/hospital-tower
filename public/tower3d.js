/* Hospital Tower: 3D building (three.js r128 + OrbitControls). Exposes window.buildTower(host, FLOORS, reduceMotion). */
(function(){
'use strict';
const $ = (s, r = document) => r.querySelector(s);
function el(tag, attrs, ...kids){
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})){
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'style') e.setAttribute('style', v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids){ if (k == null) continue; e.append(k.nodeType ? k : document.createTextNode(String(k))); }
  return e;
}
let FLOORS = [], reduceMotion = false;
function build3D(host){
  if (!window.THREE || !THREE.OrbitControls){
    host.append(el('div', { class:'scene-error', text:'The 3D model could not load in this view. The floor tools on the right still work.' }));
    return null;
  }
  const W3 = 26, D3 = 18, FH = 3.4, SL = 0.28, WALL = FH - SL;
  let seed = 20261201;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = a => a[(rnd() * a.length) | 0];

  const renderer = new THREE.WebGLRenderer({ antialias:true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 500);
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.485; controls.minDistance = 6; controls.maxDistance = 140; controls.screenSpacePanning = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb0ad, 0.78));
  const sun = new THREE.DirectionalLight(0xffffff, 0.5); sun.position.set(25, 50, 30); scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.18); fill.position.set(-30, 20, -10); scene.add(fill);

  const BOX = new THREE.BoxGeometry(1, 1, 1), CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 18), SPH = new THREE.SphereGeometry(0.5, 14, 10);
  const mats = new Map();
  function mat(color, o){ const k = color + (o ? JSON.stringify(o) : ''); if (!mats.has(k)){ const p = Object.assign({ color }, o || {}); if (p.emissive) p.emissive = new THREE.Color(p.emissive); mats.set(k, new THREE.MeshLambertMaterial(p)); } return mats.get(k); }
  function B(g, w, h, d, x, y, z, c, o){ const m = new THREE.Mesh(BOX, mat(c, o)); m.scale.set(w, h, d); m.position.set(x, y + h / 2, z); g.add(m); return m; }
  function Cy(g, r, h, x, y, z, c, o){ const m = new THREE.Mesh(CYL, mat(c, o)); m.scale.set(r * 2, h, r * 2); m.position.set(x, y + h / 2, z); g.add(m); return m; }
  function Sp(g, sx, sy, sz, x, y, z, c){ const m = new THREE.Mesh(SPH, mat(c)); m.scale.set(sx, sy, sz); m.position.set(x, y, z); g.add(m); return m; }
  function G(g, x, z, a, y){ const o = new THREE.Group(); o.position.set(x, y || 0, z); o.rotation.y = a || 0; g.add(o); return o; }
  function wheel(g, r, w, x, y, z, c){ const m = new THREE.Mesh(CYL, mat(c)); m.scale.set(r * 2, w, r * 2); m.rotation.z = Math.PI / 2; m.position.set(x, y, z); g.add(m); return m; }

  function sprite(text, o){
    o = Object.assign({ bg:'#ffffff', fg:'#0f1f1e', size:44, scale:0.011, weight:700, depth:true }, o || {});
    const c = document.createElement('canvas'); const x = c.getContext('2d');
    const font = `${o.weight} ${o.size}px "Barlow Condensed","Arial Narrow",sans-serif`;
    x.font = font; const w = Math.ceil(x.measureText(text).width + o.size * 0.9), h = Math.ceil(o.size * 1.45);
    c.width = w; c.height = h; x.font = font;
    x.fillStyle = o.bg; const r = h * 0.22; x.beginPath(); x.moveTo(r, 0); x.arcTo(w, 0, w, h, r); x.arcTo(w, h, 0, h, r); x.arcTo(0, h, 0, 0, r); x.arcTo(0, 0, w, 0, r); x.fill();
    x.fillStyle = o.fg; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillText(text, w / 2, h / 2 + o.size * 0.04);
    const tex = new THREE.CanvasTexture(c); tex.minFilter = THREE.LinearFilter; tex.anisotropy = 4;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent:true, depthTest: o.depth, depthWrite:false }));
    s.scale.set(w * o.scale, h * o.scale, 1); if (!o.depth) s.renderOrder = 10; return s;
  }
  function label(g, text, x, y, z, o){ const s = sprite(text, o); s.position.set(x, y, z); g.add(s); return s; }

  const C = { white:'#f2f3f1', desk:'#cdbfa8', top:'#e7dfcf', dark:'#23292e', metal:'#a7b2b4', wall:'#e6ecea', slab:'#bfc9c7', bed:'#e8edef', sheet:'#b9d6ec', chair:'#3e4b55', screen:'#3c6e92' };
  const mix = (a, b, t) => { const A = new THREE.Color(a), Bc = new THREE.Color(b); return '#' + A.lerp(Bc, t).getHexString(); };

  /* furniture */
  function chair(g, x, z, a, c){ const o = G(g, x, z, a); B(o, 0.46, 0.07, 0.46, 0, 0.4, 0, c || C.chair); B(o, 0.46, 0.5, 0.07, 0, 0.47, -0.21, c || C.chair); B(o, 0.07, 0.4, 0.07, 0, 0, 0, '#5c666c'); return o; }
  function desk(g, x, z, w, d, a){ const o = G(g, x, z, a); B(o, w, 0.05, d, 0, 0.72, 0, C.top); B(o, 0.05, 0.72, d, -w / 2 + 0.04, 0, 0, C.desk); B(o, 0.05, 0.72, d, w / 2 - 0.04, 0, 0, C.desk); B(o, w - 0.1, 0.4, 0.03, 0, 0.32, -d / 2 + 0.03, C.desk); return o; }
  function monitor(g, x, y, z, a){ const o = G(g, x, z, a, y); B(o, 0.58, 0.36, 0.04, 0, 0.12, 0, C.dark); B(o, 0.5, 0.29, 0.01, 0, 0.155, 0.022, C.screen, { emissive:'#173246' }); B(o, 0.06, 0.12, 0.06, 0, 0, -0.02, C.dark); return o; }
  function counter(g, x, z, w, a, col){ const o = G(g, x, z, a); B(o, w, 1.05, 0.7, 0, 0, 0, C.white); B(o, w + 0.02, 0.22, 0.72, 0, 0.6, 0, col); B(o, w + 0.08, 0.05, 0.8, 0, 1.05, 0, C.top); return o; }
  function bed(g, x, z, a){ const o = G(g, x, z, a); B(o, 1.0, 0.45, 2.1, 0, 0.1, 0, C.bed); B(o, 0.92, 0.13, 1.92, 0, 0.55, 0.04, C.sheet); B(o, 0.6, 0.1, 0.35, 0, 0.68, -0.72, '#ffffff'); B(o, 1.0, 0.55, 0.06, 0, 0.45, -1.05, '#8fa5ae'); B(o, 0.9, 0.08, 1.9, 0, 0.02, 0, '#7c8a90'); return o; }
  function curtain(g, x, z, w, a){ const o = G(g, x, z, a); B(o, w, 1.95, 0.03, 0, 0.3, 0, '#7cc4b2', { transparent:true, opacity:0.7 }); B(o, w, 0.04, 0.05, 0, 2.3, 0, C.metal); return o; }
  function vitals(g, x, z, a){ const o = G(g, x, z, a); Cy(o, 0.03, 1.45, 0, 0, 0, C.metal); B(o, 0.46, 0.34, 0.12, 0, 1.35, 0, C.dark); B(o, 0.4, 0.27, 0.01, 0, 1.385, 0.065, '#1c7a55', { emissive:'#0c5a3a' }); Cy(o, 0.2, 0.04, 0, 0, 0, C.metal); return o; }
  function plant(g, x, z, s){ s = s || 1; Cy(g, 0.22 * s, 0.45 * s, x, 0, z, '#c9b59c'); Sp(g, 0.7 * s, 0.95 * s, 0.7 * s, x, 0.45 * s + 0.4 * s, z, '#4e9a5a'); }
  function sofa(g, x, z, w, a, c){ const o = G(g, x, z, a); c = c || '#56708f'; B(o, w, 0.42, 0.86, 0, 0, 0, c); B(o, w, 0.5, 0.2, 0, 0.42, -0.33, c); B(o, 0.18, 0.26, 0.86, -w / 2 + 0.09, 0.42, 0, c); B(o, 0.18, 0.26, 0.86, w / 2 - 0.09, 0.42, 0, c); return o; }
  function tv(g, x, z, w, a, y){ const o = G(g, x, z, a); y = y == null ? 0.95 : y; B(o, w, w * 0.56, 0.06, 0, y, 0, C.dark); B(o, w * 0.94, w * 0.5, 0.01, 0, y + w * 0.03, 0.033, '#3d63b0', { emissive:'#1d3878' }); if (y > 0.3) B(o, w * 0.5, y, 0.4, 0, 0, -0.05, '#3a3f45'); return o; }
  function shelf(g, x, z, w, h, a){ const o = G(g, x, z, a); B(o, w, h, 0.42, 0, 0, 0, '#c2ae92'); const n = Math.max(2, Math.round(h / 0.45)); for (let k = 0; k < n; k++){ let bx = -w / 2 + 0.08; while (bx < w / 2 - 0.15){ const bw = 0.05 + rnd() * 0.07; const bh = 0.22 + rnd() * 0.14; B(o, bw, bh, 0.28, bx + bw / 2, h * k / n + 0.04, 0.08, pick(['#b5523b','#3b5b92','#6b8e4e','#d9a441','#7a5c9e','#e4ded2','#2c6e7a'])); bx += bw + 0.01; } } return o; }
  function cabinet(g, x, z, a, h){ const o = G(g, x, z, a); h = h || 1.3; B(o, 0.5, h, 0.62, 0, 0, 0, '#b3bec0'); for (let k = 1; k <= 3; k++) B(o, 0.18, 0.03, 0.02, 0, h * k / 4, 0.31, '#6f7b7d'); return o; }
  function stretcher(g, x, z, a){ const o = G(g, x, z, a); B(o, 0.62, 0.07, 1.95, 0, 0.75, 0, '#cfd6d9'); B(o, 0.56, 0.1, 1.85, 0, 0.82, 0, '#e6f0f7'); B(o, 0.5, 0.06, 1.7, 0, 0.15, 0, C.metal); B(o, 0.05, 0.6, 0.05, 0, 0.18, -0.8, C.metal); B(o, 0.05, 0.6, 0.05, 0, 0.18, 0.8, C.metal); B(o, 0.62, 0.2, 0.04, 0, 0.88, 0.97, '#f4c542'); return o; }
  function wheelchair(g, x, z, a){ const o = G(g, x, z, a); B(o, 0.48, 0.06, 0.45, 0, 0.47, 0, '#2a3a46'); B(o, 0.48, 0.48, 0.05, 0, 0.5, -0.22, '#2a3a46'); wheel(o, 0.3, 0.04, -0.28, 0.3, -0.05, '#555f66'); wheel(o, 0.3, 0.04, 0.28, 0.3, -0.05, '#555f66'); wheel(o, 0.08, 0.05, -0.2, 0.08, 0.3, '#555f66'); wheel(o, 0.08, 0.05, 0.2, 0.08, 0.3, '#555f66'); return o; }
  function bench(g, x, z, w, a, c){ const o = G(g, x, z, a); B(o, w, 0.9, 1.3, 0, 0, 0, '#eef2f3'); B(o, w + 0.08, 0.05, 1.38, 0, 0.9, 0, '#2f3a42'); return o; }
  function microscope(g, x, y, z, a){ const o = G(g, x, z, a, y); B(o, 0.26, 0.05, 0.3, 0, 0, 0, '#e9ecee'); B(o, 0.07, 0.34, 0.07, 0, 0.05, -0.1, '#e9ecee'); Cy(o, 0.035, 0.18, 0, 0.3, 0.02, C.dark); B(o, 0.18, 0.03, 0.16, 0, 0.17, 0.03, C.dark); return o; }
  function tubes(g, x, y, z){ const caps = ['#7b3fb0','#d6a21e','#5aa6e0','#2e8b57','#c93636','#9aa1a6']; B(g, 0.5, 0.06, 0.18, x, y, z, '#ffffff'); for (let k = 0; k < 6; k++){ Cy(g, 0.022, 0.13, x - 0.2 + k * 0.08, y + 0.06, z, '#e9f1f4'); Cy(g, 0.026, 0.035, x - 0.2 + k * 0.08, y + 0.19, z, caps[k]); } }
  function incubator(g, x, z, a){ const o = G(g, x, z, a); B(o, 0.9, 1.75, 0.8, 0, 0, 0, '#dfe5e7'); B(o, 0.72, 1.3, 0.02, 0, 0.3, 0.405, '#a9d4e4', { transparent:true, opacity:0.7 }); B(o, 0.3, 0.1, 0.02, 0, 1.6, 0.41, '#1d6b4f', { emissive:'#0c5a3a' }); return o; }
  function bsc(g, x, z, a){ const o = G(g, x, z, a); B(o, 1.8, 0.85, 0.85, 0, 0, 0, '#d8dee0'); B(o, 1.8, 1.1, 0.85, 0, 0.85, -0.05, '#e9eef0'); B(o, 1.6, 0.7, 0.02, 0, 1.0, 0.39, '#9fd0e3', { transparent:true, opacity:0.55 }); B(o, 1.8, 0.25, 0.9, 0, 1.95, 0, '#c9d1d3'); return o; }
  function analyzer(g, x, z, w, a){ const o = G(g, x, z, a); B(o, w, 1.25, 0.9, 0, 0, 0, '#e7ecee'); B(o, w * 0.4, 0.3, 0.02, -w * 0.2, 0.85, 0.46, C.screen, { emissive:'#173246' }); B(o, w, 0.1, 0.92, 0, 1.25, 0, '#2C67CC'); return o; }
  function fridge(g, x, z, a, c){ const o = G(g, x, z, a); B(o, 0.9, 1.95, 0.75, 0, 0, 0, '#e8ecee'); B(o, 0.76, 1.6, 0.02, 0, 0.2, 0.38, '#bfe3f0', { transparent:true, opacity:0.6 }); for (let k = 0; k < 4; k++) B(o, 0.7, 0.03, 0.6, 0, 0.35 + k * 0.38, 0, c || '#c93636'); return o; }
  function pingpong(g, x, z){ const o = G(g, x, z, 0); B(o, 2.74, 0.06, 1.52, 0, 0.7, 0, '#1d6e60'); B(o, 0.02, 0.07, 1.52, 0, 0.76, 0, '#ffffff'); B(o, 0.06, 0.16, 1.6, 0, 0.76, 0, '#f3f3f3', { transparent:true, opacity:0.6 }); B(o, 0.1, 0.7, 1.2, -1.0, 0, 0, '#3a3f45'); B(o, 0.1, 0.7, 1.2, 1.0, 0, 0, '#3a3f45'); return o; }
  function foosball(g, x, z){ const o = G(g, x, z, 0); B(o, 1.4, 0.3, 0.76, 0, 0.62, 0, '#6b4b2e'); B(o, 1.3, 0.02, 0.66, 0, 0.9, 0, '#3f8f4a'); for (let k = 0; k < 4; k++) wheel(o, 0.015, 1.0, -0.5 + k * 0.33, 0.93, 0, C.metal).rotation.set(Math.PI / 2, 0, 0); B(o, 0.12, 0.62, 0.12, -0.55, 0, -0.25, '#4a3420'); B(o, 0.12, 0.62, 0.12, 0.55, 0, 0.25, '#4a3420'); return o; }
  function arcade(g, x, z, a, c){ const o = G(g, x, z, a); B(o, 0.75, 1.85, 0.75, 0, 0, 0, c); B(o, 0.6, 0.45, 0.02, 0, 1.15, 0.38, '#29d3c0', { emissive:'#119c8c' }); B(o, 0.72, 0.12, 0.35, 0, 0.92, 0.45, '#222'); B(o, 0.7, 0.16, 0.02, 0, 1.68, 0.38, '#ffd24a', { emissive:'#a8801d' }); return o; }
  function beanbag(g, x, z, c){ Sp(g, 0.9, 0.55, 0.9, x, 0.25, z, c); }
  function whiteboard(g, x, z, w, a){ const o = G(g, x, z, a); B(o, w, 1.4, 0.06, 0, 0.75, 0, '#fbfbf8'); B(o, w + 0.1, 0.06, 0.08, 0, 0.72, 0, '#9aa5a8'); B(o, 0.06, 0.75, 0.06, -w / 2 + 0.2, 0, 0, C.metal); B(o, 0.06, 0.75, 0.06, w / 2 - 0.2, 0, 0, C.metal); const cs = ['#ffe066','#ff9fb3','#9fe0ff','#b8f2a0','#ffc078']; for (let k = 0; k < 14; k++) B(o, 0.24, 0.24, 0.01, -w / 2 + 0.35 + (k % 7) * (w - 0.7) / 6, 0.95 + Math.floor(k / 7) * 0.5 + (rnd() - 0.5) * 0.12, 0.035, cs[k % 5]); return o; }
  function printer(g, x, z, a){ const o = G(g, x, z, a); B(o, 0.9, 1.0, 0.7, 0, 0, 0, '#e3e6e7'); B(o, 0.9, 0.12, 0.7, 0, 1.0, 0, '#5c666c'); B(o, 0.3, 0.12, 0.02, 0.25, 0.88, 0.36, '#3c6e92', { emissive:'#173246' }); return o; }
  function roundTable(g, x, z, r){ Cy(g, r, 0.05, x, 0.72, z, C.top); Cy(g, 0.06, 0.72, x, 0, z, '#5c666c'); }

  /* shell */
  const ROOM_X = [-13, -7.5, -2, 3.5, 9.5];
  const ROOM_C = [-10.25, -4.75, 0.75, 6.5];
  function shell(g, f, i){
    B(g, W3 + 0.4, SL, D3 + 0.4, 0, -SL, 0, C.slab);
    B(g, W3 + 0.42, 0.1, 0.03, 0, -SL + 0.09, D3 / 2 + 0.205, f.color);
    B(g, 0.03, 0.1, D3 + 0.42, W3 / 2 + 0.205, -SL + 0.09, 0, f.color);
    B(g, W3, 0.02, D3, 0, 0, 0, mix('#f3f5f4', f.color, 0.06));
    B(g, 22.4, 0.025, 0.16, -1.8, 0.0, -1.5, f.color);
    B(g, 0.16, 0.025, 9.9, -11.5, 0.0, 3.45, f.color);
    // exterior walls with window band (back + left)
    B(g, W3, 0.9, 0.22, 0, 0, -D3 / 2, C.wall); B(g, W3, 1.65, 0.08, 0, 0.9, -D3 / 2, '#a8d3e2', { transparent:true, opacity:0.38 }); B(g, W3, WALL - 2.55, 0.22, 0, 2.55, -D3 / 2, C.wall);
    B(g, 0.22, 0.9, D3, -W3 / 2, 0, 0, C.wall); B(g, 0.08, 1.65, D3, -W3 / 2, 0.9, 0, '#a8d3e2', { transparent:true, opacity:0.38 }); B(g, 0.22, WALL - 2.55, D3, -W3 / 2, 2.55, 0, C.wall);
    for (let k = -12; k <= 12; k += 3) B(g, 0.1, 1.65, 0.26, k, 0.9, -D3 / 2, C.wall);
    for (let k = -7.5; k <= 7.5; k += 3) B(g, 0.26, 1.65, 0.1, -W3 / 2, 0.9, k, C.wall);
    [[12.8, 8.8], [-12.8, 8.8], [-4, 8.95], [3.6, 8.95]].forEach(([x, z]) => B(g, 0.32, WALL, 0.32, x, 0, z, C.wall));
    // corridor glass partition with doorways
    for (let r = 0; r < 4; r++){
      const a = ROOM_X[r], b = ROOM_X[r + 1], c = ROOM_C[r];
      [[a + (r === 0 ? 0.11 : 0.06), c - 0.75], [c + 0.75, b - 0.06]].forEach(([s, e]) => { const w = e - s; if (w > 0.05){ B(g, w, 0.12, 0.1, (s + e) / 2, 0, -3, C.wall); B(g, w, 2.35, 0.05, (s + e) / 2, 0.12, -3, '#cfe6ec', { transparent:true, opacity:0.35 }); } });
      B(g, b - a, 0.25, 0.1, (a + b) / 2, 2.47, -3, C.wall);
      if (r > 0) B(g, 0.12, 2.72, 5.9, a, 0, -6, C.wall);
      label(g, f.rooms[r], c, 2.95, -2.9, { bg:'#ffffff', fg: f.color, size:34, scale:0.0105 });
    }
    // lift core
    B(g, 3.35, WALL, 5.9, 11.27, 0, -6.0, '#c9d2d0');
    B(g, 1.05, 2.2, 0.04, 10.45, 0, -3.04, '#97a7a8'); B(g, 1.05, 2.2, 0.04, 12.05, 0, -3.04, '#97a7a8');
    B(g, 0.02, 2.2, 0.05, 10.45, 0, -3.01, '#6d7b7c'); B(g, 0.02, 2.2, 0.05, 12.05, 0, -3.01, '#6d7b7c');
    label(g, 'LIFT ' + f.key, 11.25, 2.6, -2.95, { bg: f.color, fg: f.ink, size:30, scale:0.01 });
    // floor sign (always visible)
    g.userData.sign = label(g, f.sign, -6.5, 2.75, 9.45, { bg: f.color, fg: f.ink, size:50, scale:0.0125, depth:false });
    // coffee corner (front-left)
    B(g, 0.7, 0.95, 1.75, -12.55, 0, 8.0, '#ddd5c7'); B(g, 0.78, 0.05, 1.8, -12.55, 0.95, 8.0, '#8a6a4f');
    B(g, 0.52, 0.72, 0.55, -12.58, 1.0, 7.65, '#2a2e33'); B(g, 0.02, 0.2, 0.3, -12.31, 1.42, 7.65, '#5fd3ff', { emissive:'#2aa7d6' });
    B(g, 0.1, 0.06, 0.2, -12.3, 1.08, 7.65, '#555'); Cy(g, 0.05, 0.1, -12.28, 1.0, 7.65, '#ffffff');
    for (let k = 0; k < 3; k++) Cy(g, 0.05, 0.11, -12.45 + (k % 2) * 0.12, 1.0, 8.3 + k * 0.13, k === 1 ? '#c94f3d' : '#f4f1ea');
    B(g, 0.3, 0.22, 0.3, -12.55, 1.0, 8.65, '#b98d5f');
    label(g, 'COFFEE', -12.45, 2.15, 8.0, { bg:'#4b2e20', fg:'#f6e7d6', size:34, scale:0.0105 });
  }

  /* per-floor interiors: return worker stations (in worker order) and visitor seats */
  const PI = Math.PI;
  function seatRow(g, seats, x0, z, n, step, a, c){ for (let k = 0; k < n; k++){ chair(g, x0 + k * step, z, a, c); seats.push({ x: x0 + k * step, z, a, sit:1 }); } }
  const FURNISH = [
    function ground(g, f){
      const st = [], seats = [];
      counter(g, -7.65, 3.0, 5.2, PI, f.color); monitor(g, -9, 1.1, 2.8, PI); monitor(g, -6.4, 1.1, 2.8, PI);
      label(g, 'RECEPTION', -7.65, 2.45, 3.0, { bg: f.color, fg:'#fff', size:36, scale:0.011 });
      chair(g, -9, 2.05, 0); chair(g, -6.4, 2.05, 0); st.push({ x:-9, z:2.05, a:0, sit:1, anim:'type' }, { x:-6.4, z:2.05, a:0, sit:1, anim:'type' });
      cabinet(g, -10.2, 0.6, 0); cabinet(g, -9.6, 0.6, 0); plant(g, -5.2, 0.7, 0.9);
      counter(g, -0.25, 2.3, 4.6, PI, '#2aa198'); monitor(g, -1.3, 1.1, 2.1, PI); monitor(g, 0.8, 1.1, 2.1, PI);
      label(g, 'TRIAGE DESK', -0.25, 2.45, 2.3, { bg:'#2aa198', fg:'#fff', size:34, scale:0.011 });
      st.push({ x:-1.3, z:1.35, a:0, anim:'sway' }, { x:0.8, z:1.35, a:0, anim:'sway' });
      vitals(g, 2.2, 0.8, 0);
      stretcher(g, 5.3, 1.9, 0); stretcher(g, 6.7, 1.9, 0); wheelchair(g, 8.6, 1.1, PI / 2); wheelchair(g, 8.6, 2.6, PI / 2); wheelchair(g, 9.7, 1.8, PI / 2);
      label(g, 'EMERGENCY', 7.25, 2.55, 1.9, { bg:'#C93636', fg:'#fff', size:40, scale:0.012 });
      // rooms
      chair(g, -11.6, -7.8, PI / 4); desk(g, -9.2, -8.3, 1.4, 0.7, 0); monitor(g, -9.2, 0.77, -8.4, 0); vitals(g, -11.8, -5.0, PI / 2); bed(g, -11.9, -6.0, 0).scale.set(0.9, 1, 0.9);
      bed(g, -4.75, -7.75, 0); curtain(g, -6.0, -7.4, 3.0, PI / 2); vitals(g, -3.6, -8.3, 0);
      bed(g, 0.75, -7.75, 0); curtain(g, -0.5, -7.4, 3.0, PI / 2); vitals(g, 1.9, -8.3, 0);
      bed(g, 6.5, -7.6, 0); vitals(g, 7.8, -8.3, 0); B(g, 0.6, 0.95, 0.45, 4.6, 0, -8.4, '#C93636'); B(g, 0.35, 0.25, 0.25, 4.6, 0.95, -8.4, '#f4c542'); Cy(g, 0.35, 0.05, 6.5, 2.6, -7.6, '#f7f3d0', { emissive:'#8f8a55' });
      st.push({ x:-3.6, z:-6.6, a:-2.4, anim:'sway' }, { x:7.7, z:-6.5, a:-2.4, anim:'sway' });
      st.push({ x:4.7, z:1.0, a:PI / 2, anim:'sway' });
      st.push({ x:12.25, z:7.4, a:-2.2, anim:'sway' });
      // waiting area
      seatRow(g, seats, -10.2, 5.6, 6, 1.0, PI); seatRow(g, seats, -10.2, 7.0, 6, 1.0, PI);
      B(g, 0.6, 1.45, 0.4, -2.6, 0, 5.4, '#eef3f3'); B(g, 0.45, 0.6, 0.02, -2.6, 0.75, 5.61, C.screen, { emissive:'#173246' }); label(g, 'INFO', -2.6, 1.85, 5.4, { bg:'#0B7A72', fg:'#fff', size:28, scale:0.01 });
      Cy(g, 0.18, 1.2, -1.6, 0, 5.2, '#dfe9ee'); Cy(g, 0.15, 0.35, -1.6, 1.2, 5.2, '#8fd0f0', { transparent:true, opacity:0.75 });
      seatRow(g, seats, -0.6, 6.9, 4, 0.95, PI, '#5b7f9b');
      B(g, 1.0, 1.9, 0.75, 9.6, 0, 5.4, '#2C67CC'); B(g, 0.7, 1.1, 0.02, 9.5, 0.55, 5.78, '#cfe9f6', { emissive:'#3b5d70' });
      seatRow(g, seats, 4.8, 6.8, 4, 0.95, PI, '#5b7f9b'); plant(g, 10.0, 7.3, 1.1); plant(g, 4.6, 5.2, 0.8);
      return { st, seats };
    },
    function lab(g, f){
      const st = [], seats = [];
      bench(g, -7.65, 1.9, 5.6); [-9.3, -7.65, -6.0].forEach(x => microscope(g, x, 0.95, 1.5, PI)); tubes(g, -8.4, 0.95, 2.3); tubes(g, -6.9, 0.95, 2.3);
      st.push({ x:-9.3, z:0.85, a:0, anim:'type' }, { x:-6.0, z:0.85, a:0, anim:'type' });
      bench(g, -0.25, 1.9, 5.8); [-2.1, -0.9].forEach(x => { Cy(g, 0.25, 0.3, x, 0.95, 1.6, '#e6ebee'); Cy(g, 0.2, 0.04, x, 1.25, 1.6, '#7b8a92'); }); tubes(g, 0.6, 0.95, 1.5); tubes(g, 1.6, 0.95, 2.3); microscope(g, 1.4, 0.95, 1.5, PI);
      st.push({ x:-1.5, z:0.85, a:0, anim:'type' });
      bsc(g, 5.4, 1.05, 0); incubator(g, 7.6, 1.0, 0); incubator(g, 8.6, 1.0, 0); label(g, 'MICROBIOLOGY', 7.0, 2.6, 1.0, { bg: f.color, fg:'#fff', size:34, scale:0.0105 });
      st.push({ x:5.4, z:2.15, a:PI, anim:'type' }, { x:8.1, z:2.2, a:PI, anim:'sway' });
      desk(g, -9.2, 6.0, 1.6, 0.75, 0); desk(g, -6.1, 6.0, 1.6, 0.75, 0); monitor(g, -9.45, 0.77, 5.95, 0); monitor(g, -8.85, 0.77, 5.95, 0); monitor(g, -6.35, 0.77, 5.95, 0); monitor(g, -5.75, 0.77, 5.95, 0);
      chair(g, -9.2, 6.85, PI); chair(g, -6.1, 6.85, PI); label(g, 'RESULTS', -7.65, 2.4, 6.0, { bg: f.color, fg:'#fff', size:34, scale:0.0105 });
      st.push({ x:-9.2, z:6.85, a:PI, sit:1, anim:'type' }, { x:-6.1, z:6.85, a:PI, sit:1, anim:'type' });
      counter(g, -0.25, 6.0, 5.0, 0, f.color); label(g, 'SAMPLE RECEPTION', -0.25, 2.4, 6.0, { bg: f.color, fg:'#fff', size:32, scale:0.0105 }); tubes(g, 0.6, 1.1, 6.0);
      st.push({ x:-1.6, z:6.85, a:PI, anim:'sway' }, { x:1.1, z:6.85, a:PI, anim:'sway' });
      seatRow(g, seats, -2.4, 5.05, 4, 0.95, PI, '#5b7f9b');
      fridge(g, 9.9, 5.4, -PI / 2); fridge(g, 9.9, 6.4, -PI / 2, '#7b3fb0'); seatRow(g, seats, 4.8, 6.4, 4, 0.95, 0, '#5b7f9b'); plant(g, 4.7, 7.6, 0.8);
      // rooms
      incubator(g, -12.2, -8.3, 0); incubator(g, -11.2, -8.3, 0); bench(g, -8.7, -7.2, 1.3).rotation.y = PI / 2; microscope(g, -8.7, 0.95, -7.4, -PI / 2);
      for (let k = 0; k < 4; k++) Cy(g, 0.12, 0.12, -8.6, 0.95, -6.5 - k * 0.0 + k * 0.01, '#f2c5c5');
      st.push({ x:-9.45, z:-7.2, a:PI / 2, anim:'type' });
      analyzer(g, -4.75, -8.3, 2.0, 0); bench(g, -6.6, -5.8, 1.6).rotation.y = PI / 2;
      analyzer(g, 0.75, -8.3, 2.6, 0); cabinet(g, 3.0, -8.3, 0);
      fridge(g, 5.2, -8.4, 0); fridge(g, 6.3, -8.4, 0); fridge(g, 7.4, -8.4, 0, '#7b3fb0');
      return { st, seats };
    },
    function lounge(g, f){
      const st = [], seats = [];
      tv(g, -7.65, 0.55, 2.4, 0); sofa(g, -7.65, 3.0, 3.4, PI, '#3f5f8a'); B(g, 1.2, 0.4, 0.6, -7.65, 0, 1.85, '#b98d5f');
      st.push({ x:-8.8, z:2.9, a:PI, sit:1, anim:'type' }, { x:-7.65, z:2.9, a:PI, sit:1, anim:'type' }, { x:-6.5, z:2.9, a:PI, sit:1, anim:'type' });
      pingpong(g, -0.25, 1.9); st.push({ x:-2.1, z:1.9, a:PI / 2, anim:'pong' }, { x:1.6, z:1.9, a:-PI / 2, anim:'pong' });
      foosball(g, 5.9, 1.9); foosball(g, 8.6, 1.9); st.push({ x:5.9, z:1.15, a:0, anim:'sway' }, { x:8.6, z:2.65, a:PI, anim:'sway' });
      ['#c93636','#2C67CC','#7450BE'].forEach((c, k) => arcade(g, -9.4 + k * 1.75, 7.3, PI, c)); st.push({ x:-7.65, z:6.35, a:PI, anim:'sway' });
      label(g, 'ARCADE', -7.65, 2.55, 7.3, { bg: f.color, fg: f.ink, size:36, scale:0.011 });
      roundTable(g, -0.25, 6.3, 0.7); chair(g, -0.25, 5.4, 0); chair(g, -0.25, 7.2, PI); chair(g, -1.15, 6.3, PI / 2); chair(g, 0.65, 6.3, -PI / 2);
      for (let k = 0; k < 5; k++) B(g, 0.12, 0.02, 0.12, -0.55 + k * 0.15, 0.77, 6.3, ['#c93636','#2C67CC','#f4c542','#1F8A59','#fff'][k]);
      st.push({ x:-0.25, z:5.4, a:0, sit:1, anim:'type' }, { x:-0.25, z:7.2, a:PI, sit:1, anim:'type' });
      seats.push({ x:-1.15, z:6.3, a:PI / 2, sit:1 }, { x:0.65, z:6.3, a:-PI / 2, sit:1 });
      sofa(g, 7.25, 7.2, 3.2, PI, '#8a5a3a'); seats.push({ x:6.3, z:7.1, a:PI, sit:1 }, { x:7.25, z:7.1, a:PI, sit:1 }, { x:8.2, z:7.1, a:PI, sit:1 });
      ['#e07a5f','#3d9970','#f2c14e'].forEach((c, k) => { beanbag(g, 5.0 + k * 1.3, 5.4, c); seats.push({ x:5.0 + k * 1.3, z:5.4, a:PI, sit:1, low:1 }); });
      // rooms
      B(g, 3.2, 0.03, 3.2, -10.25, 0, -7.0, '#2f3a42'); label(g, 'VR', -10.25, 1.6, -8.8, { bg: f.color, fg: f.ink, size:30, scale:0.01 }); B(g, 0.3, 1.1, 0.3, -12.3, 0, -8.5, '#5c666c');
      tv(g, -4.75, -8.75, 1.8, 0); chair(g, -5.4, -7.0, PI, '#c93636'); chair(g, -4.1, -7.0, PI, '#c93636'); seats.push({ x:-5.4, z:-7.0, a:PI, sit:1 }, { x:-4.1, z:-7.0, a:PI, sit:1 });
      shelf(g, 0.75, -8.65, 3.0, 1.8, 0); roundTable(g, 0.75, -6.9, 0.6); chair(g, -0.1, -6.9, PI / 2); chair(g, 1.6, -6.9, -PI / 2); seats.push({ x:-0.1, z:-6.9, a:PI / 2, sit:1 }, { x:1.6, z:-6.9, a:-PI / 2, sit:1 });
      [4.6, 6.5, 8.4].forEach(x => { B(g, 1.3, 1.1, 2.2, x, 0, -7.6, '#dfe5e7'); B(g, 1.0, 0.7, 0.02, x, 0.25, -6.49, '#2b3a45'); });
      plant(g, 12.2, 3.0, 1); plant(g, 12.2, 6.0, 1);
      return { st, seats };
    },
    function admin(g, f){
      const st = [], seats = [];
      function cluster(cx){ desk(g, cx - 0.75, 1.45, 1.4, 0.75, 0); desk(g, cx + 0.75, 1.45, 1.4, 0.75, 0); desk(g, cx - 0.75, 2.35, 1.4, 0.75, PI); desk(g, cx + 0.75, 2.35, 1.4, 0.75, PI); B(g, 2.9, 0.4, 0.04, cx, 0.77, 1.9, '#9fb5b2');
        monitor(g, cx - 0.75, 0.77, 1.55, PI); monitor(g, cx + 0.75, 0.77, 1.55, PI); monitor(g, cx - 0.75, 0.77, 2.25, 0); monitor(g, cx + 0.75, 0.77, 2.25, 0);
        chair(g, cx - 0.75, 0.75, 0); chair(g, cx + 0.75, 0.75, 0); chair(g, cx - 0.75, 3.05, PI); chair(g, cx + 0.75, 3.05, PI); }
      cluster(-7.65); cluster(-0.25); cluster(7.25);
      counter(g, -7.65, 6.4, 5.0, 0, f.color); monitor(g, -9.0, 1.1, 6.6, PI); monitor(g, -6.3, 1.1, 6.6, PI);
      label(g, 'LEAVE OFFICE', -7.65, 2.5, 6.4, { bg: f.color, fg:'#fff', size:38, scale:0.011 });
      st.push({ x:-9.0, z:7.25, a:PI, anim:'sway' }, { x:-6.3, z:7.25, a:PI, anim:'sway' });
      counter(g, -0.25, 6.4, 4.4, 0, '#2C67CC'); label(g, 'PERMISSIONS', -0.25, 2.5, 6.4, { bg:'#2C67CC', fg:'#fff', size:36, scale:0.011 });
      B(g, 0.35, 1.2, 0.3, -2.8, 0, 5.4, '#e6e9ea'); B(g, 0.25, 0.18, 0.02, -2.8, 0.95, 5.56, '#c93636', { emissive:'#6a1717' });
      st.push({ x:-1.2, z:7.25, a:PI, anim:'sway' }, { x:0.8, z:7.25, a:PI, anim:'sway' });
      st.push({ x:-8.4, z:0.75, a:0, sit:1, anim:'type' }, { x:-6.9, z:3.05, a:PI, sit:1, anim:'type' }, { x:-1.0, z:0.75, a:0, sit:1, anim:'type' }, { x:0.5, z:3.05, a:PI, sit:1, anim:'type' }, { x:6.5, z:0.75, a:0, sit:1, anim:'type' }, { x:8.0, z:3.05, a:PI, sit:1, anim:'type' });
      seats.push({ x:-6.9, z:0.75, a:0, sit:1 }, { x:-8.4, z:3.05, a:PI, sit:1 }, { x:0.5, z:0.75, a:0, sit:1 }, { x:8.0, z:0.75, a:0, sit:1 });
      printer(g, 9.7, 5.4, -PI / 2); [5.0, 5.6, 6.2].forEach(x => cabinet(g, x, 5.4, 0)); seatRow(g, seats, 4.9, 7.0, 4, 0.95, PI, '#5b7f9b');
      // rooms
      for (let k = 0; k < 3; k++) shelf(g, -11.9 + k * 1.2, -8.55, 1.1, 2.0, 0); shelf(g, -12.6, -6.0, 1.6, 2.0, PI / 2);
      for (let k = 0; k < 6; k++) cabinet(g, -6.9 + k * 0.55, -8.5, 0, 1.4);
      desk(g, 0.75, -7.8, 1.8, 0.8, 0); monitor(g, 0.75, 0.77, -7.95, 0); chair(g, 0.75, -8.6, 0); chair(g, 0.2, -6.7, PI); chair(g, 1.3, -6.7, PI); seats.push({ x:0.2, z:-6.7, a:PI, sit:1 }, { x:1.3, z:-6.7, a:PI, sit:1 });
      printer(g, 4.6, -8.3, 0); printer(g, 5.8, -8.3, 0); B(g, 1.6, 0.9, 0.6, 8.0, 0, -8.5, '#ddd5c7');
      plant(g, 12.2, 2.0, 1); plant(g, 12.2, 6.5, 1.1);
      return { st, seats };
    },
    function manager(g, f){
      const st = [], seats = [];
      st.push({ x:-10.25, z:-7.85, a:0, sit:1, anim:'type' });
      desk(g, -10.25, -7.0, 2.2, 0.95, 0); B(g, 2.2, 0.05, 0.95, -10.25, 0.72, -7.0, '#7a5534'); monitor(g, -10.6, 0.77, -7.15, 0); chair(g, -10.25, -7.85, 0, '#2a2f3a'); chair(g, -10.8, -6.0, PI); chair(g, -9.7, -6.0, PI);
      seats.push({ x:-10.8, z:-6.0, a:PI, sit:1 }); shelf(g, -12.6, -7.0, 1.8, 2.0, PI / 2); plant(g, -8.2, -8.4, 1);
      label(g, 'MANAGER', -10.25, 1.95, -8.75, { bg: f.color, fg:'#fff', size:30, scale:0.01 });
      st.push({ x:-1.0, z:6.3, a:PI / 2, sit:1, anim:'type' });
      desk(g, -8.6, 1.9, 1.6, 0.8, PI); desk(g, -6.7, 1.9, 1.6, 0.8, PI); monitor(g, -8.6, 0.77, 2.05, PI); monitor(g, -6.7, 0.77, 2.05, PI); chair(g, -8.6, 1.05, 0); chair(g, -6.7, 1.05, 0);
      label(g, 'SECRETARY', -7.65, 2.4, 1.9, { bg: f.color, fg:'#fff', size:32, scale:0.0105 });
      st.push({ x:-8.6, z:1.05, a:0, sit:1, anim:'type' }, { x:-6.7, z:1.05, a:0, sit:1, anim:'type' });
      whiteboard(g, -0.25, 1.0, 5.2, 0); label(g, 'YOUR REMINDERS', -0.25, 2.65, 1.0, { bg: f.color, fg:'#fff', size:36, scale:0.011 });
      st.push({ x:-1.5, z:2.3, a:PI, anim:'sway' }, { x:1.0, z:2.3, a:PI, anim:'sway' });
      desk(g, 6.3, 1.9, 1.6, 0.8, PI); desk(g, 8.2, 1.9, 1.6, 0.8, PI); monitor(g, 6.3, 0.77, 2.05, PI); monitor(g, 8.2, 0.77, 2.05, PI); chair(g, 6.3, 1.05, 0); chair(g, 8.2, 1.05, 0);
      B(g, 0.5, 0.25, 0.35, 7.25, 0.77, 1.7, '#e9dfc7'); label(g, 'SUBMIT PAPERS', 7.25, 2.4, 1.9, { bg: f.color, fg:'#fff', size:32, scale:0.0105 });
      st.push({ x:6.3, z:1.05, a:0, sit:1, anim:'type' }, { x:8.2, z:1.05, a:0, sit:1, anim:'type' });
      roundTable(g, -0.25, 6.3, 0.75); chair(g, -1.0, 6.3, PI / 2); chair(g, 0.5, 6.3, -PI / 2); chair(g, -0.25, 7.1, PI); chair(g, -0.25, 5.5, 0);
      st.push({ x:0.5, z:6.3, a:-PI / 2, sit:1, anim:'type' });
      seats.push({ x:-0.25, z:7.1, a:PI, sit:1 }, { x:-0.25, z:5.5, a:0, sit:1 });
      sofa(g, -7.65, 7.3, 3.0, PI, '#5b4a8a'); sofa(g, -9.9, 6.2, 1.8, PI / 2, '#5b4a8a'); B(g, 1.2, 0.4, 0.7, -7.65, 0, 6.1, '#b98d5f');
      seats.push({ x:-8.6, z:7.2, a:PI, sit:1 }, { x:-7.65, z:7.2, a:PI, sit:1 }, { x:-6.7, z:7.2, a:PI, sit:1 }, { x:-9.8, z:6.2, a:PI / 2, sit:1 });
      shelf(g, 7.25, 7.6, 3.4, 1.9, PI); plant(g, 5.0, 5.4, 1.1); plant(g, 9.6, 5.4, 1.1);
      // meeting room + submissions + archive
      B(g, 1.0, 0.05, 3.4, -4.75, 0.72, -6.4, '#7a5534'); B(g, 0.6, 0.72, 2.8, -4.75, 0, -6.4, '#5c4630');
      for (let k = 0; k < 3; k++){ chair(g, -5.65, -7.6 + k * 1.1, PI / 2); chair(g, -3.85, -7.6 + k * 1.1, -PI / 2); }
      seats.push({ x:-5.65, z:-7.6, a:PI / 2, sit:1 }, { x:-3.85, z:-6.5, a:-PI / 2, sit:1 }, { x:-5.65, z:-5.4, a:PI / 2, sit:1 });
      tv(g, -4.75, -8.75, 1.7, 0, 0.9);
      for (let k = 0; k < 4; k++) B(g, 0.9, 1.4, 0.4, -0.6 + k * 0.95, 0, -8.6, '#d9cdb5'); desk(g, 0.75, -6.6, 1.6, 0.8, PI);
      // MONTHLY STAT room: two cabinets and a bar chart of the month's samples on the wall
      for (let k = 0; k < 2; k++) cabinet(g, 4.1 + k * 0.6, -8.5, 0, 1.6);
      B(g, 2.6, 1.5, 0.06, 7.6, 0.85, -8.8, '#fbfbf8');
      [0.45, 0.8, 0.6, 1.05, 0.9, 1.2].forEach((h, k) => B(g, 0.26, h, 0.03, 6.6 + k * 0.4, 0.98, -8.75, ['#2C67CC', '#7450BE', '#2C67CC', '#7450BE', '#2C67CC', '#C93636'][k]));
      B(g, 2.4, 0.03, 0.04, 7.6, 0.95, -8.74, '#5c666c');
      desk(g, 7.6, -7.3, 1.6, 0.75, PI); monitor(g, 7.6, 0.77, -7.15, PI); chair(g, 7.6, -6.5, PI);
      return { st, seats };
    },
  ];

  /* people */
  const SKIN = ['#f1c8a5','#e3b08b','#c88c63','#a86d48','#7b4a2e','#f5d7bd','#5e3a24'];
  const HAIR = ['#1b1410','#3a2416','#5e3c22','#9b7046','#cfc9c0','#141414','#2b1d14'];
  const TOPS = ['#3b5b92','#b5523b','#6b8e4e','#8a6fb0','#d9a441','#4b4b4b','#c9c2b5','#7a2e3a','#2c6e7a','#e07a5f','#1c1c1c','#9aa5b1','#f0ece2','#5f7f5a'];
  const LEGS = ['#2d3a55','#3a3a3a','#6b5b45','#1f1f1f','#4a5568','#7b6d5d','#2b2b33'];
  const UNI = { scrubs:['#2aa198','#2aa198'], labscrubs:['#5b9bd5','#5b9bd5'], coat:['#f3f5f5','#34495e'], para:['#2f5d3a','#2f5d3a'], security:['#1f2d44','#1f2d44'], guide:['#f2b134','#3a3f4a'], suit:['#2a2f3a','#2a2f3a'] };
  const TORSO = new THREE.CylinderGeometry(0.19, 0.23, 0.72, 12), HEAD = new THREE.SphereGeometry(0.16, 14, 10), HAIRG = new THREE.SphereGeometry(0.168, 14, 8, 0, PI * 2, 0, PI / 2.1);
  function makePerson(top, legs, skin, hair, badge){
    const g = new THREE.Group();
    const mkLimb = (x, y, w, h, d, c) => { const p = new THREE.Group(); p.position.set(x, y, 0); const m = new THREE.Mesh(BOX, mat(c)); m.scale.set(w, h, d); m.position.y = -h / 2; p.add(m); g.add(p); return p; };
    const legL = mkLimb(-0.095, 0.82, 0.13, 0.8, 0.15, legs), legR = mkLimb(0.095, 0.82, 0.13, 0.8, 0.15, legs);
    const armL = mkLimb(-0.27, 1.48, 0.09, 0.6, 0.11, top), armR = mkLimb(0.27, 1.48, 0.09, 0.6, 0.11, top);
    const torso = new THREE.Mesh(TORSO, mat(top)); torso.position.y = 1.18; g.add(torso);
    const head = new THREE.Mesh(HEAD, mat(skin)); head.position.y = 1.7; g.add(head);
    const hr = new THREE.Mesh(HAIRG, mat(hair)); hr.position.y = 1.72; hr.rotation.x = -0.25; g.add(hr);
    if (badge){ const b = new THREE.Mesh(BOX, mat(badge)); b.scale.set(0.1, 0.13, 0.02); b.position.set(0.08, 1.32, 0.215); g.add(b); }
    return { g, legL, legR, armL, armR, pick:[torso, head] };
  }
  function graph(){
    const nodes = []; const idx = (x, z) => { let i = nodes.findIndex(n => n.x === x && n.z === z); if (i < 0){ nodes.push({ x, z, n:[] }); i = nodes.length - 1; } return i; };
    const link = (a, b) => { nodes[a].n.push(b); nodes[b].n.push(a); };
    const cx = [-11.5, -10.25, -4.75, -4, 0.75, 3.5, 6.5, 11];
    for (let k = 0; k < cx.length - 1; k++) link(idx(cx[k], -1.5), idx(cx[k + 1], -1.5));
    const lx = [-11.5, -4, 3.5, 11];
    for (const z of [4.2, 8.4]) for (let k = 0; k < lx.length - 1; k++) link(idx(lx[k], z), idx(lx[k + 1], z));
    for (const x of lx){ link(idx(x, -1.5), idx(x, 4.2)); link(idx(x, 4.2), idx(x, 8.4)); }
    for (const x of ROOM_C) link(idx(x, -1.5), idx(x, -5.3));
    nodes.coffee = idx(-11.5, 8.4);
    return nodes;
  }
  const NODES = graph();
  const people = [], pickables = [];

  function addPerson(g, fi, p, info){
    const ent = Object.assign({ mesh:p, floor:fi, phase: rnd() * 10 }, info);
    p.pick.forEach(m => { m.userData.ent = ent; pickables.push(m); });
    g.add(p.g); people.push(ent); return ent;
  }
  function seatIt(ent, s){
    const m = ent.mesh; ent.mode = 'still'; ent.s = s;
    m.g.position.set(s.x, s.sit ? (s.low ? -0.55 : -0.36) : 0, s.z); m.g.rotation.y = s.a;
    if (s.sit){ m.legL.rotation.x = m.legR.rotation.x = -1.45; m.armL.rotation.x = m.armR.rotation.x = -0.55; }
  }
  function walkIt(ent){
    ent.mode = 'walk'; ent.off = { x:(rnd() - 0.5) * 0.6, z:(rnd() - 0.5) * 0.6 };
    ent.cur = (rnd() * NODES.length) | 0; ent.prev = -1; ent.next = pick(NODES[ent.cur].n); ent.speed = 0.85 + rnd() * 0.45; ent.pause = rnd() * 3;
    const n = NODES[ent.cur]; ent.mesh.g.position.set(n.x + ent.off.x, 0, n.z + ent.off.z);
  }
  function populate(g, fi, lay){
    const f = FLOORS[fi]; let si = 0;
    f.workers.forEach(([role, uni, walks]) => {
      const [top, legs] = uni === 'office' ? [mix(f.color, '#ffffff', 0.15), '#2d3340'] : UNI[uni];
      const ent = addPerson(g, fi, makePerson(top, legs, pick(SKIN), pick(HAIR), f.color), { worker:true, role });
      if (!walks && lay.st[si]) seatIt(ent, lay.st[si++]); else walkIt(ent);
    });
    const seats = lay.seats.slice(); for (let k = seats.length - 1; k > 0; k--){ const j = (rnd() * (k + 1)) | 0; [seats[k], seats[j]] = [seats[j], seats[k]]; }
    const nSeat = Math.min(seats.length, Math.round(f.people * 0.42));
    for (let k = 0; k < f.people; k++){
      const ent = addPerson(g, fi, makePerson(pick(TOPS), pick(LEGS), pick(SKIN), pick(HAIR), null), { worker:false, role: f.visitor });
      if (k < nSeat) seatIt(ent, seats[k]); else walkIt(ent);
    }
  }

  /* build floors */
  const floors = [];
  FLOORS.forEach((f, i) => {
    const g = new THREE.Group(); g.position.y = i * FH; scene.add(g);
    shell(g, f, i); const lay = FURNISH[i](g, f); populate(g, i, lay);
    floors.push({ g, base: i * FH, off: 0, target: 0 });
  });
  // roof with helipad
  (function roof(){
    const g = new THREE.Group(); g.position.y = 5 * FH; scene.add(g);
    B(g, W3 + 0.4, SL, D3 + 0.4, 0, -SL, 0, C.slab); B(g, W3, 0.02, D3, 0, 0, 0, '#b9c3c1');
    B(g, W3 + 0.4, 0.7, 0.2, 0, 0, D3 / 2 + 0.1, C.wall); B(g, W3 + 0.4, 0.7, 0.2, 0, 0, -D3 / 2 - 0.1, C.wall); B(g, 0.2, 0.7, D3 + 0.4, W3 / 2 + 0.1, 0, 0, C.wall); B(g, 0.2, 0.7, D3 + 0.4, -W3 / 2 - 0.1, 0, 0, C.wall);
    Cy(g, 5.2, 0.06, -2.5, 0, 0.8, '#4a5357');
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    x.strokeStyle = '#f4c542'; x.lineWidth = 10; x.beginPath(); x.arc(128, 128, 112, 0, PI * 2); x.stroke(); x.fillStyle = '#ffffff'; x.font = '700 150px "Barlow Condensed","Arial Narrow",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('H', 128, 136);
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 9.4), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent:true }));
    pad.rotation.x = -PI / 2; pad.position.set(-2.5, 0.08, 0.8); g.add(pad);
    B(g, 3.35, 2.2, 5.9, 11.27, 0, -6.0, '#c9d2d0'); B(g, 2.0, 1.2, 1.4, 9.0, 0, 5.5, '#9aa5a8'); B(g, 2.0, 1.2, 1.4, 9.0, 0, 7.4, '#9aa5a8');
    floors.push({ g, base: 5 * FH, off: 0, target: 0 });
  })();
  /* ---------------------------------------------------------------- air ambulance on the roof
     Loop: flies in, lands on the helipad, the crew rushes a patient on a stretcher to the roof lift,
     rotors slow, it lifts off and leaves, then the next emergency comes in. */
  const air = (function airAmbulance(){
    const roofG = floors[5].g;
    const PAD = new THREE.Vector3(-2.5, 0.06, 0.8);
    const white = '#f6f6f2', red = '#d62f2f', dark = '#26313b';
    const heli = new THREE.Group(); roofG.add(heli);
    Sp(heli, 2.0, 1.75, 4.1, 0, 1.45, 0.3, white);                        // cabin
    Sp(heli, 1.72, 1.2, 1.7, 0, 1.6, 1.95, '#6fa6cf');                     // cockpit glass
    B(heli, 2.04, 0.26, 3.0, 0, 1.0, 0.15, red);                           // red band
    B(heli, 0.38, 0.38, 3.7, 0, 1.45, -3.25, white);                       // tail boom
    B(heli, 0.4, 0.1, 3.7, 0, 1.56, -3.25, red);
    B(heli, 0.1, 1.25, 0.85, 0, 1.55, -4.95, red);                         // fin
    B(heli, 1.5, 0.06, 0.42, 0, 1.75, -4.45, white);                       // stabiliser
    [-0.85, 0.85].forEach(x => { B(heli, 0.12, 0.1, 3.7, x, 0, 0.25, dark); B(heli, 0.08, 0.62, 0.08, x * 0.88, 0.08, -0.6, dark); B(heli, 0.08, 0.62, 0.08, x * 0.88, 0.08, 1.1, dark);
      B(heli, 0.02, 0.62, 0.2, x * 1.18, 1.25, 0.1, red); B(heli, 0.02, 0.2, 0.62, x * 1.18, 1.46, 0.1, red); }); // red crosses on both sides
    Cy(heli, 0.12, 0.5, 0, 2.25, 0.25, dark);
    const rotor = new THREE.Group(); rotor.position.set(0, 2.8, 0.25); heli.add(rotor);
    B(rotor, 7.8, 0.04, 0.3, 0, 0, 0, dark); B(rotor, 0.3, 0.04, 7.8, 0, 0, 0, dark); Cy(rotor, 0.24, 0.14, 0, -0.04, 0, '#56626c');
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 3.9, 0.02, 40), new THREE.MeshBasicMaterial({ color: '#2a3440', transparent: true, opacity: 0.13, depthWrite: false }));
    disc.position.set(0, 2.8, 0.25); heli.add(disc);
    const tail = new THREE.Group(); tail.position.set(0.18, 2.05, -5.0); heli.add(tail);
    B(tail, 0.03, 1.15, 0.12, 0, -0.575, 0, dark); B(tail, 0.03, 0.12, 1.15, 0, -0.06, 0, dark);
    const beaconTop = B(heli, 0.2, 0.12, 0.2, 0, 2.28, -0.95, '#ff2a2a', { emissive: '#ff0000' }); beaconTop.material = beaconTop.material.clone();
    const beaconTail = B(heli, 0.14, 0.14, 0.14, 0, 2.15, -5.3, '#ffffff', { emissive: '#ffffff' }); beaconTail.material = beaconTail.material.clone();

    // the roof lift that takes the patient down to the Emergency department
    const doorL = B(roofG, 1.05, 2.0, 0.05, 10.68, 0, -3.02, '#97a7a8'), doorR = B(roofG, 1.05, 2.0, 0.05, 11.76, 0, -3.02, '#97a7a8');
    label(roofG, 'LIFT → EMERGENCY', 11.22, 2.55, -2.9, { bg: '#C93636', fg: '#ffffff', size: 28, scale: 0.01 });

    // crew with the patient on a stretcher
    const team = new THREE.Group(); team.visible = false; roofG.add(team);
    B(team, 0.62, 0.07, 1.95, 0, 0.75, 0, '#cfd6d9'); B(team, 0.56, 0.1, 1.85, 0, 0.82, 0, '#e6f0f7'); B(team, 0.5, 0.06, 1.7, 0, 0.15, 0, C.metal);
    B(team, 0.05, 0.6, 0.05, 0, 0.18, -0.8, C.metal); B(team, 0.05, 0.6, 0.05, 0, 0.18, 0.8, C.metal);
    B(team, 0.44, 0.22, 1.25, 0, 0.9, -0.15, '#8fb9e6'); Sp(team, 0.3, 0.3, 0.3, 0, 1.06, 0.72, '#e3b08b');           // patient under a blanket
    Cy(team, 0.02, 1.45, 0.4, 0.75, 0.75, C.metal); B(team, 0.15, 0.22, 0.05, 0.4, 1.95, 0.75, '#e8f4ff');          // drip
    const crew = [[0, 1.4, '#c62828', '#2b2b33'], [0, -1.4, '#c62828', '#2b2b33'], [0.85, 0.15, '#f3f5f5', '#34495e']].map(([x, z, top, legs]) => {
      const p = makePerson(top, legs, pick(SKIN), pick(HAIR), '#C93636'); p.g.position.set(x, 0, z); team.add(p.g); return p;
    });

    const banner = sprite('EMERGENCY · AIR AMBULANCE', { bg: '#C93636', fg: '#ffffff', size: 46, scale: 0.016 });
    banner.position.set(PAD.x - 6, 13.5, PAD.z); banner.visible = false; roofG.add(banner);

    // the stretcher's route from the helicopter's side to the lift door
    const route = [[-1.2, 3.6], [4.5, 3.6], [11.22, -0.4], [11.22, -2.5]].map(([x, z]) => new THREE.Vector2(x, z));
    const legs = route.slice(1).map((p, k) => p.distanceTo(route[k]));
    const routeLen = legs.reduce((a, b) => a + b, 0);
    function along(s){
      let k = 0; while (k < legs.length - 1 && s > legs[k]){ s -= legs[k]; k++; }
      const a = route[k], b = route[k + 1], f = Math.min(1, s / legs[k]);
      return { x: a.x + (b.x - a.x) * f, z: a.y + (b.y - a.y) * f, ang: Math.atan2(b.x - a.x, b.y - a.y) };
    }

    const FAR_IN = new THREE.Vector3(-48, 28, 40), HOVER = new THREE.Vector3(PAD.x, 7, PAD.z), FAR_OUT = new THREE.Vector3(55, 32, -45);
    const LAND_YAW = Math.PI / 2;
    const PHASES = { wait: 6, approach: 7, descend: 4, unload: 1.5, carry: routeLen / 1.4, enter: 2, parked: 9, liftoff: 4, depart: 7 };
    const ORDER = ['wait', 'approach', 'descend', 'unload', 'carry', 'enter', 'parked', 'liftoff', 'depart'];
    let ph = reduceMotion ? 'still' : 'wait', pt = reduceMotion ? 0 : PHASES.wait - 2, spin = 0, walk = 0;
    const smooth = k => k * k * (3 - 2 * k);

    function placeLanded(){ heli.position.copy(PAD); heli.rotation.set(0, LAND_YAW, 0); }
    placeLanded();
    if (reduceMotion){ banner.visible = true; }
    else heli.visible = false;

    function flyBetween(a, b, k){
      heli.position.lerpVectors(a, b, k);
      const d = new THREE.Vector3().subVectors(b, a);
      heli.rotation.set(0.12 * (1 - k), Math.atan2(d.x, d.z), 0);
    }

    function update(dt, t){
      // lights blink in every phase
      const blink = Math.sin(t * 9) > 0.2;
      beaconTop.material.emissive.set(blink ? '#ff1a1a' : '#300000');
      beaconTail.material.emissive.set(Math.sin(t * 13) > 0.85 ? '#ffffff' : '#222222');
      if (ph === 'still') return;
      pt += dt;
      const k = Math.min(1, pt / PHASES[ph]);
      const flying = ['approach', 'descend', 'liftoff', 'depart'].includes(ph);
      const targetSpin = flying || ph === 'unload' || ph === 'carry' ? 26 : ph === 'enter' ? 18 : ph === 'parked' ? 3 : 0;
      spin += (targetSpin - spin) * Math.min(1, dt * 1.2);
      rotor.rotation.y += spin * dt; tail.rotation.x += spin * 1.6 * dt;
      disc.visible = spin > 12; disc.material.opacity = 0.05 + spin / 26 * 0.1;
      banner.visible = ['approach', 'descend', 'unload', 'carry', 'enter'].includes(ph) && Math.sin(t * 5) > -0.6;

      if (ph === 'approach'){ heli.visible = true; flyBetween(FAR_IN, HOVER, smooth(k)); }
      else if (ph === 'descend'){
        heli.position.set(PAD.x, PAD.y + (HOVER.y - PAD.y) * (1 - smooth(k)), PAD.z);
        const from = Math.atan2(HOVER.x - FAR_IN.x, HOVER.z - FAR_IN.z);
        heli.rotation.set(0, from + (LAND_YAW - from) * smooth(k), 0);
      }
      else if (ph === 'unload'){ placeLanded(); team.visible = true; const s = along(0); team.position.set(s.x, 0, s.z); team.rotation.y = s.ang; }
      else if (ph === 'carry'){
        const s = along(Math.min(routeLen, pt * 1.4)); team.position.set(s.x, 0, s.z);
        let d = s.ang - team.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); team.rotation.y += d * Math.min(1, dt * 6);
        walk += dt * 8;
        crew.forEach((c, n) => { const sw = Math.sin(walk + n) * 0.55; c.legL.rotation.x = sw; c.legR.rotation.x = -sw; c.armL.rotation.x = n < 2 ? -0.9 : -sw * 0.8; c.armR.rotation.x = n < 2 ? -0.9 : sw * 0.8; });
        const open = Math.min(1, Math.max(0, (pt * 1.4 - (routeLen - 4)) / 3));
        doorL.position.x = 10.68 - 0.9 * open; doorR.position.x = 11.76 + 0.9 * open;
      }
      else if (ph === 'enter'){
        team.position.z = -2.5 - 1.4 * k;                      // into the lift
        if (k >= 1) team.visible = false;
        crew.forEach(c => { c.legL.rotation.x *= 0.9; c.legR.rotation.x *= 0.9; });
      }
      else if (ph === 'parked'){ placeLanded(); const close = Math.min(1, pt / 2); doorL.position.x = 10.68 - 0.9 * (1 - close); doorR.position.x = 11.76 + 0.9 * (1 - close); }
      else if (ph === 'liftoff'){ heli.position.set(PAD.x, PAD.y + (HOVER.y - PAD.y) * smooth(k), PAD.z); heli.rotation.set(0, LAND_YAW, 0); }
      else if (ph === 'depart'){ flyBetween(new THREE.Vector3(PAD.x, HOVER.y, PAD.z), FAR_OUT, smooth(k)); heli.rotation.y = LAND_YAW + (Math.atan2(FAR_OUT.x - PAD.x, FAR_OUT.z - PAD.z) - LAND_YAW) * Math.min(1, k * 3); if (k >= 1) heli.visible = false; }

      if (pt >= PHASES[ph]){ pt = 0; ph = ORDER[(ORDER.indexOf(ph) + 1) % ORDER.length]; }
    }

    /* Start a new emergency now (the Emergency button). */
    function start(){
      if (reduceMotion){ ph = 'still'; placeLanded(); heli.visible = true; banner.visible = true; return; }
      ph = 'approach'; pt = 0; team.visible = false; heli.visible = true; doorL.position.x = 10.68; doorR.position.x = 11.76;
    }
    return { update, start };
  })();
  // ground, road, ambulance bay
  const groundMat = new THREE.MeshLambertMaterial({ color:'#c9d7d4' });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), groundMat); ground.rotation.x = -PI / 2; ground.position.y = -0.3; scene.add(ground);
  const site = new THREE.Group(); scene.add(site);
  B(site, 9, 0.02, 120, 21, -0.3, 0, '#5d6668'); for (let z = -55; z < 60; z += 6) B(site, 0.2, 0.025, 2.8, 21, -0.3, z, '#f2f2ee');
  B(site, 30, 0.02, 4, 0, -0.3, 12.5, '#e2e6e4');
  B(site, 6.2, 0.25, 7.5, 16.2, 3.0, 3.5, C.wall); [[13.4, 0.0], [19, 0.0], [13.4, 7.0], [19, 7.0]].forEach(([x, z]) => B(site, 0.22, 3.0, 0.22, x, -0.3, z, C.metal));
  const er = sprite('EMERGENCY', { bg:'#C93636', fg:'#ffffff', size:48, scale:0.014 }); er.position.set(16.2, 3.75, 7.3); site.add(er);
  const amb = G(site, 16.6, 3.2, 0, -0.3);
  B(amb, 2.2, 2.0, 3.6, 0, 0.35, -0.4, '#f7f7f4'); B(amb, 2.1, 1.45, 1.4, 0, 0.35, 2.0, '#f7f7f4'); B(amb, 2.0, 0.6, 0.02, 0, 1.15, 2.71, '#2b3a45');
  B(amb, 2.22, 0.28, 3.62, 0, 1.0, -0.4, '#C93636'); B(amb, 2.12, 0.22, 1.42, 0, 1.0, 2.0, '#C93636');
  B(amb, 0.6, 0.18, 0.02, 0, 1.55, -2.21, '#C93636'); B(amb, 0.18, 0.6, 0.02, 0, 1.36, -2.215, '#C93636');
  const lightA = B(amb, 0.5, 0.15, 0.3, -0.45, 2.35, 1.0, '#ff3b3b', { emissive:'#ff1010' }); const lightB = B(amb, 0.5, 0.15, 0.3, 0.45, 2.35, 1.0, '#3b7bff', { emissive:'#1050ff' });
  lightA.material = lightA.material.clone(); lightB.material = lightB.material.clone();
  [[-0.95, -1.5], [0.95, -1.5], [-0.95, 1.8], [0.95, 1.8]].forEach(([x, z]) => wheel(amb, 0.38, 0.25, x, 0.38, z, '#222'));
  for (let k = 0; k < 6; k++) plant(site, -14 + k * 5.2, 12.0, 1.4);
  for (let k = 0; k < 5; k++) plant(site, -15.5, -8 + k * 4, 1.5);

  /* selection ring + picking */
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.47, 32), new THREE.MeshBasicMaterial({ color:'#ffffff', side: THREE.DoubleSide, transparent:true, opacity:0.95, depthWrite:false }));
  ring.rotation.x = -PI / 2; ring.visible = false; scene.add(ring);
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let selected = null, hoverReq = null, downAt = null;
  const tip = $('#tip');
  function pickAt(cx, cy){
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickables.filter(m => floors[m.userData.ent.floor].g.visible), false);
    return hits.length ? hits[0].object.userData.ent : null;
  }
  function select(ent){
    selected = ent; ring.visible = !!ent; tip.hidden = !ent;
    if (!ent) return;
    const f = FLOORS[ent.floor];
    ring.material.color.set(ent.worker ? f.color : '#ffffff');
    tip.replaceChildren(el('b', { text: ent.role }), el('small', { text: `${f.label} · ${f.name}` }), el('br'), el('i', { text: ent.worker ? 'Worker' : 'Visitor', style: ent.worker ? `--tc:${f.color};--tc-ink:${f.ink}` : '--tc:var(--surface-2);--tc-ink:var(--ink)' }));
  }
  const cvs = renderer.domElement;
  cvs.addEventListener('pointerdown', e => { downAt = { x:e.clientX, y:e.clientY }; });
  cvs.addEventListener('pointerup', e => { if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6) select(pickAt(e.clientX, e.clientY)); downAt = null; });
  cvs.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !e.buttons) hoverReq = { x:e.clientX, y:e.clientY }; });
  cvs.addEventListener('pointerleave', () => cvs.classList.remove('hovering'));

  /* camera + focus */
  let tween = null, focusIdx = -1;
  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function viewFor(i){
    const narrow = camera.aspect < 0.95;
    if (i < 0){ const d = narrow ? 82 : 58; return { t: new THREE.Vector3(1, 8.2, 0), p: new THREE.Vector3(0.62, 0.42, 0.66).normalize().multiplyScalar(d).add(new THREE.Vector3(1, 8.2, 0)) }; }
    const t = new THREE.Vector3(0, i * FH + 0.8, 0.6); const d = narrow ? 42 : 29;
    return { t, p: new THREE.Vector3(0.5, 0.62, 0.61).normalize().multiplyScalar(d).add(t) };
  }
  function goTo(v, instant){
    if (instant || reduceMotion){ camera.position.copy(v.p); controls.target.copy(v.t); tween = null; return; }
    tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: v.p, t1: v.t, s: performance.now(), d: 950 };
  }
  function focus(i){
    focusIdx = i;
    floors.forEach((fl, j) => { if (fl.g.userData.sign) fl.g.userData.sign.visible = i < 0; fl.target = (i >= 0 && j > i) ? 18 : 0; if (fl.target === 0) fl.g.visible = true; if (reduceMotion){ fl.off = fl.target; fl.g.visible = fl.target === 0; fl.g.position.y = fl.base + fl.off; } });
    if (selected && i >= 0 && selected.floor !== i) select(null);
    goTo(viewFor(i));
  }
  $('#btn-reset').addEventListener('click', () => goTo(viewFor(focusIdx)));
  let paused = reduceMotion;
  const pb = $('#btn-pause'); pb.setAttribute('aria-pressed', String(paused)); pb.textContent = paused ? 'Move people' : 'Pause people';
  pb.addEventListener('click', () => { paused = !paused; pb.setAttribute('aria-pressed', String(paused)); pb.textContent = paused ? 'Move people' : 'Pause people'; });

  /* theme */
  function applyTheme(){
    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue('--scene').trim() || '#DCE7E5', gr = cs.getPropertyValue('--ground').trim() || '#C9D7D4';
    scene.background = new THREE.Color(bg); scene.fog = new THREE.Fog(bg, 90, 230); groundMat.color.set(gr);
  }
  applyTheme();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  new MutationObserver(applyTheme).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] });

  /* size + visibility */
  function resize(){ const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  new ResizeObserver(resize).observe(host); resize();
  let onScreen = true; new IntersectionObserver(es => { onScreen = es[0].isIntersecting; }).observe(host);
  goTo(viewFor(-1), true);

  /* animation */
  const tmp = new THREE.Vector3();
  function updatePerson(e, dt, t){
    const m = e.mesh, g = m.g;
    if (e.mode === 'still'){
      const s = e.s; const ph = t + e.phase;
      if (e.s.anim === 'pong'){ g.position.z = s.z + Math.sin(ph * 2.3) * 0.32; m.armR.rotation.x = -0.6 + Math.sin(ph * 4.6) * 0.5; }
      else if (s.anim === 'type'){ m.armL.rotation.x = -0.75 + Math.sin(ph * 9) * 0.06; m.armR.rotation.x = -0.75 + Math.cos(ph * 9) * 0.06; }
      else if (!s.sit){ g.rotation.y = s.a + Math.sin(ph * 0.4) * 0.35; }
      return;
    }
    if (e.pause > 0){ e.pause -= dt; m.legL.rotation.x *= 0.85; m.legR.rotation.x *= 0.85; m.armL.rotation.x *= 0.85; m.armR.rotation.x *= 0.85; return; }
    const n = NODES[e.next]; const tx = n.x + e.off.x, tz = n.z + e.off.z;
    const dx = tx - g.position.x, dz = tz - g.position.z; const dist = Math.hypot(dx, dz); const step = e.speed * dt;
    if (dist <= step){
      g.position.x = tx; g.position.z = tz; e.prev = e.cur; e.cur = e.next;
      const opts = NODES[e.cur].n.filter(k => k !== e.prev); e.next = opts.length && rnd() < 0.85 ? pick(opts) : pick(NODES[e.cur].n);
      if (e.cur === NODES.coffee){ e.pause = 2 + rnd() * 3; g.rotation.y = -PI / 2; }
      else if (rnd() < 0.3) e.pause = 0.8 + rnd() * 3;
      return;
    }
    g.position.x += dx / dist * step; g.position.z += dz / dist * step;
    const want = Math.atan2(dx, dz); let d = want - g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); g.rotation.y += d * Math.min(1, dt * 8);
    e.walk = (e.walk || 0) + dt * e.speed * 5.2; const sw = Math.sin(e.walk) * 0.5;
    m.legL.rotation.x = sw; m.legR.rotation.x = -sw; m.armL.rotation.x = -sw * 0.8; m.armR.rotation.x = sw * 0.8;
  }
  let last = performance.now();
  function frame(now){
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!onScreen) return;
    const t = now / 1000;
    if (tween){ const k = Math.min(1, (now - tween.s) / tween.d), e = ease(k); camera.position.lerpVectors(tween.p0, tween.p1, e); controls.target.lerpVectors(tween.t0, tween.t1, e); if (k >= 1) tween = null; }
    for (const fl of floors){
      if (Math.abs(fl.off - fl.target) > 0.01){ fl.off += (fl.target - fl.off) * Math.min(1, dt * 5); fl.g.position.y = fl.base + fl.off; }
      else if (fl.off !== fl.target){ fl.off = fl.target; fl.g.position.y = fl.base + fl.off; }
      if (fl.target > 0 && Math.abs(fl.off - fl.target) < 0.05) fl.g.visible = false;
    }
    if (!paused) for (const p of people) if (floors[p.floor].g.visible) updatePerson(p, dt, t);
    if (!paused && floors[5].g.visible) air.update(dt, t);
    const blink = Math.sin(t * 7) > 0; lightA.material.emissive.set(blink ? '#ff1010' : '#330000'); lightB.material.emissive.set(blink ? '#000a33' : '#1050ff');
    if (hoverReq){ const h = pickAt(hoverReq.x, hoverReq.y); cvs.classList.toggle('hovering', !!h); hoverReq = null; }
    controls.update();
    if (selected){
      const g = selected.mesh.g; const fl = floors[selected.floor];
      ring.position.set(g.position.x, fl.g.position.y + 0.04, g.position.z);
      tmp.set(g.position.x, fl.g.position.y + g.position.y + 2.05, g.position.z).project(camera);
      const r = cvs.getBoundingClientRect();
      const visible = tmp.z < 1 && fl.g.visible;
      tip.hidden = !visible; ring.visible = visible;
      if (visible){ tip.style.left = Math.max(80, Math.min(r.width - 80, (tmp.x + 1) / 2 * r.width)) + 'px'; tip.style.top = Math.max(70, (1 - tmp.y) / 2 * r.height) + 'px'; }
    }
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
  /* Emergency button: show the whole building, look at the roof, and bring the air ambulance in. */
  function emergency(){
    focus(-1);
    const t = new THREE.Vector3(-1, 5 * FH + 1.5, 0); const d = camera.aspect < 0.95 ? 52 : 36;
    goTo({ t, p: new THREE.Vector3(0.55, 0.55, 0.75).normalize().multiplyScalar(d).add(t) });
    if (paused){ paused = false; pb.setAttribute('aria-pressed', 'false'); pb.textContent = 'Pause people'; }
    air.start();
  }
  return { focus, emergency, air, count: people.length };
}
window.buildTower = function(host, floors, rm){ FLOORS = floors; reduceMotion = !!rm; return build3D(host); };
})();
