/* Colony Clear: break-time game on the 2nd floor. */
(function(){
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const lsGet = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };
(function game(){
  const cv = $('#g-canvas'), ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, R = 0, cx = 0, cy = 0;
  let cols = [], score = 0, tLeft = 30, running = false, spawnT = 0, last = 0, best = Number(lsGet('hospital-tower-best')) || 0;
  $('#g-best').textContent = best;
  const TINTS = [['#f4efe2','#d8cdb2'],['#f2d77a','#c9a43a'],['#e9e6dd','#bdb6a6'],['#f7f2c9','#d6c97a']];
  function size(){ const r = cv.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); R = Math.min(W, H) * 0.44; cx = W / 2; cy = H / 2; draw(); }
  function draw(){
    if (!W) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(cx, cy, R + 8, 0, Math.PI * 2); ctx.fillStyle = 'rgba(200,215,220,.55)'; ctx.fill();
    const g = ctx.createRadialGradient(cx - R * .3, cy - R * .3, R * .1, cx, cy, R);
    g.addColorStop(0, '#a5262f'); g.addColorStop(1, '#6e1219');
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
    for (const c of cols){
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r * 1.45, 0, Math.PI * 2); ctx.fillStyle = 'rgba(214,120,120,.35)'; ctx.fill();
      const cg = ctx.createRadialGradient(c.x - c.r * .3, c.y - c.r * .3, 1, c.x, c.y, c.r);
      cg.addColorStop(0, c.tint[0]); cg.addColorStop(1, c.tint[1]);
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.fillStyle = cg; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; ctx.stroke();
  }
  function spawn(){ const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * (R - 14); cols.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, r: 4, grow: 5 + Math.random() * 5, tint: TINTS[(Math.random() * TINTS.length) | 0] }); }
  function end(title, sub){
    running = false;
    if (score > best){ best = score; lsSet('hospital-tower-best', String(best)); $('#g-best').textContent = best; sub += ' New best score!'; }
    $('#g-title').textContent = title; $('#g-sub').textContent = sub; $('#g-start').textContent = 'Play again'; $('#g-over').hidden = false;
  }
  function loop(now){
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    tLeft -= dt; spawnT -= dt;
    const rate = 0.85 - (30 - tLeft) * 0.017;
    if (spawnT <= 0){ spawn(); spawnT = Math.max(0.3, rate); }
    let area = 0; for (const c of cols){ c.r = Math.min(R * 0.16, c.r + c.grow * dt); area += c.r * c.r; }
    $('#g-score').textContent = score; $('#g-time').textContent = Math.max(0, tLeft).toFixed(1);
    draw();
    if (area / (R * R) > 0.42) return end('The plate is overgrown', `You scored ${score}.`);
    if (tLeft <= 0) return end('Break over', `You kept the plate clear and scored ${score}.`);
    requestAnimationFrame(loop);
  }
  function start(){ size(); cols = []; score = 0; tLeft = 30; spawnT = 0; running = true; $('#g-over').hidden = true; last = performance.now(); requestAnimationFrame(loop); }
  $('#g-start').addEventListener('click', start);
  cv.addEventListener('pointerdown', e => {
    if (!running) return;
    const r = cv.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
    for (let i = cols.length - 1; i >= 0; i--){ const c = cols[i]; if ((x - c.x) ** 2 + (y - c.y) ** 2 <= (c.r + 6) ** 2){ score += Math.max(5, Math.round(32 - c.r)); cols.splice(i, 1); break; } }
  });
  new ResizeObserver(() => { if (cv.getBoundingClientRect().width) size(); }).observe(cv);
})();
})();
