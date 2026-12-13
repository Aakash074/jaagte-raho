// Ambient "ROUTES" background (visual only, no app logic). A living golden route network on one canvas:
// nearby nodes join with paths that draw themselves in and later fade; every ~3 s a glowing trip dot runs a
// chain of 4–6 nodes leaving a fading trail; nodes near the cursor/finger link to it and to each other.
// Single rAF loop, DPR capped at 2, paused when the tab is hidden, a static network under reduced motion.
(() => {
  const cv = document.getElementById('ambRoutes');
  if (!cv || !cv.getContext) return;
  const ctx = cv.getContext('2d', { alpha: true });
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LINK = 150, PR = 160, TRAIL = 22;

  let W = 0, H = 0, dpr = 1, N = 0;
  let nx, ny, vx, vy, nr;            // node arrays (Float32)
  let edges = [];                    // {a,b,t0,dur,life} pool, reused
  let adj = [];                      // adjacency lists, rebuilt on a slow tick
  // palette (rgb triplets), refreshed on a slow tick
  let gr = 201, gg = 138, gb = 18, baseA = 0.34, mul = 1, hidden = false, dark = false;
  let colW = 560;

  const px = { x: -1e4, y: -1e4, on: false, fade: 0 };

  function build() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const mobile = W < 700;
    N = Math.min(mobile ? 55 : 110, Math.round((W * H) / (mobile ? 7000 : 9500)));
    nx = new Float32Array(N); ny = new Float32Array(N); vx = new Float32Array(N); vy = new Float32Array(N); nr = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      nx[i] = Math.random() * W; ny[i] = Math.random() * H;
      const a = Math.random() * 6.283, s = 0.04 + Math.random() * 0.08;
      vx[i] = Math.cos(a) * s; vy[i] = Math.sin(a) * s; nr[i] = 1 + Math.random() * 0.6;
    }
    edges = []; rebuildAdj();
    for (let k = 0; k < Math.round(N * 0.9); k++) spawnEdge(performance.now() - Math.random() * 6000, null);
  }

  function rebuildAdj() {
    adj = new Array(N);
    for (let i = 0; i < N; i++) adj[i] = [];
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const dx = nx[i] - nx[j], dy = ny[i] - ny[j];
      if (dx * dx + dy * dy < LINK * LINK) { adj[i].push(j); adj[j].push(i); }
    }
  }

  function spawnEdge(now, slot) {
    const a = (Math.random() * N) | 0, l = adj[a];
    if (!l || !l.length) return;
    if (!slot) { if (edges.length >= N * 1.2) return; slot = {}; edges.push(slot); }
    slot.a = a; slot.b = l[(Math.random() * l.length) | 0];
    slot.t0 = now; slot.dur = 900 + Math.random() * 900; slot.life = 4000 + Math.random() * 5000;
  }

  // trip: a chain of nodes; head position interpolated; trail ring buffer
  const trip = { path: new Int16Array(6), len: 0, t0: 0, seg: 520, tx: new Float32Array(TRAIL), ty: new Float32Array(TRAIL), ti: 0, tn: 0, done: true, next: 0 };
  function startTrip(now) {
    let cur = (Math.random() * N) | 0, tries = 0;
    while ((!adj[cur] || !adj[cur].length) && tries++ < 20) cur = (Math.random() * N) | 0;
    const want = 4 + ((Math.random() * 3) | 0);
    trip.path[0] = cur; trip.len = 1;
    while (trip.len < want) {
      const l = adj[cur]; if (!l || !l.length) break;
      let nxt = -1;
      for (let k = 0; k < 6; k++) {
        const c = l[(Math.random() * l.length) | 0];
        let used = false; for (let m = 0; m < trip.len; m++) if (trip.path[m] === c) used = true;
        if (!used) { nxt = c; break; }
      }
      if (nxt < 0) break;
      trip.path[trip.len++] = nxt; cur = nxt;
    }
    trip.t0 = now; trip.tn = 0; trip.done = trip.len < 2; trip.next = now + 3000;
  }

  function readState() {
    dark = root.dataset.theme === 'night' || root.dataset.theme === 'dim';
    const g = document.getElementById('gauge');
    const amber = g && g.dataset.level === 'amber';
    if (amber) { gr = 230; gg = 110; gb = 20; }
    else if (dark) { gr = 245; gg = 180; gb = 40; }
    else { gr = 201; gg = 138; gb = 18; }
    baseA = dark ? 0.42 : 0.36;
    const live = document.getElementById('screenLive');
    mul = live && !live.hidden ? 0.3 : 1;
    const al = document.getElementById('alarm');
    hidden = !!(al && !al.hidden);
    colW = Math.min(560, W - 32);
  }

  // alpha falloff under the centred content column, so text keeps contrast
  function colMul(x) {
    const d = Math.abs(x - W / 2) - colW / 2;
    if (d <= 0) return 0.4;
    return d > 80 ? 1 : 0.4 + 0.6 * (d / 80);
  }

  function rgba(a) { return 'rgba(' + gr + ',' + gg + ',' + gb + ',' + (a < 0 ? 0 : a > 1 ? 1 : a).toFixed(3) + ')'; }

  let last = 0, lastSlow = 0, nextSpawn = 0, raf = 0;
  function frame(now) {
    raf = 0;
    const dt = Math.min(50, now - (last || now)); last = now;
    if (now - lastSlow > 400) { lastSlow = now; readState(); rebuildAdj(); }
    ctx.clearRect(0, 0, W, H);
    if (hidden) { schedule(); return; }

    // move
    if (!reduce) for (let i = 0; i < N; i++) {
      nx[i] += vx[i] * dt * 0.06; ny[i] += vy[i] * dt * 0.06;
      if (nx[i] < -20) nx[i] = W + 20; else if (nx[i] > W + 20) nx[i] = -20;
      if (ny[i] < -20) ny[i] = H + 20; else if (ny[i] > H + 20) ny[i] = -20;
    }

    // edges: draw-in, hold, fade
    ctx.lineWidth = 1; ctx.lineCap = 'round';
    if (!reduce && now > nextSpawn) { spawnEdge(now, null); nextSpawn = now + 70 + Math.random() * 90; }
    for (let k = 0; k < edges.length; k++) {
      const e = edges[k]; let age = now - e.t0;
      if (reduce) age = e.dur + 1;
      if (age > e.life) { if (!reduce) spawnEdge(now + Math.random() * 400, e); continue; }
      const ax = nx[e.a], ay = ny[e.a], bx = nx[e.b], by = ny[e.b];
      const dx = bx - ax, dy = by - ay, dd = dx * dx + dy * dy;
      if (dd > LINK * LINK * 1.6) continue;
      const p = Math.min(1, age / e.dur), ease = 1 - (1 - p) * (1 - p);
      const fade = age > e.life - 1400 ? (e.life - age) / 1400 : 1;
      const len = 1 - Math.sqrt(dd) / (LINK * 1.3);
      const a = baseA * (0.7 + 0.3 * len) * fade * mul * colMul((ax + bx) / 2);
      ctx.strokeStyle = rgba(a);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + dx * ease, ay + dy * ease); ctx.stroke();
    }

    // pointer constellation
    px.fade += ((px.on ? 1 : 0) - px.fade) * Math.min(1, dt / 160);
    if (px.fade > 0.02) {
      ctx.lineWidth = 1.2;
      let cnt = 0; const near = nearBuf;
      for (let i = 0; i < N && cnt < near.length; i++) {
        const dx = nx[i] - px.x, dy = ny[i] - px.y, d2 = dx * dx + dy * dy;
        if (d2 < PR * PR) {
          near[cnt++] = i;
          const a = Math.min(0.8, (baseA + 0.3) * (1 - Math.sqrt(d2) / PR) * px.fade * Math.max(mul, 0.5)) * colMul(nx[i]) ;
          ctx.strokeStyle = rgba(a * 1.4);
          ctx.beginPath(); ctx.moveTo(px.x, px.y); ctx.lineTo(nx[i], ny[i]); ctx.stroke();
        }
      }
      for (let m = 0; m < cnt; m++) for (let n = m + 1; n < cnt; n++) {
        const i = near[m], j = near[n], dx = nx[i] - nx[j], dy = ny[i] - ny[j], d2 = dx * dx + dy * dy;
        if (d2 < 110 * 110) {
          ctx.strokeStyle = rgba((baseA + 0.15) * (1 - Math.sqrt(d2) / 110) * px.fade * Math.max(mul, 0.5));
          ctx.beginPath(); ctx.moveTo(nx[i], ny[i]); ctx.lineTo(nx[j], ny[j]); ctx.stroke();
        }
      }
    }

    // nodes
    ctx.fillStyle = rgba(Math.min(0.9, (baseA + 0.2) * mul));
    ctx.beginPath();
    for (let i = 0; i < N; i++) { ctx.moveTo(nx[i] + nr[i], ny[i]); ctx.arc(nx[i], ny[i], nr[i], 0, 6.283); }
    ctx.fill();

    // trip
    if (!reduce) {
      if (trip.done && now > trip.next) startTrip(now);
      if (!trip.done) {
        const t = (now - trip.t0) / trip.seg, si = Math.floor(t);
        if (si >= trip.len - 1) { trip.done = true; }
        else {
          const f = t - si, a = trip.path[si], b = trip.path[si + 1];
          const hx = nx[a] + (nx[b] - nx[a]) * f, hy = ny[a] + (ny[b] - ny[a]) * f;
          trip.tx[trip.ti] = hx; trip.ty[trip.ti] = hy; trip.ti = (trip.ti + 1) % TRAIL; if (trip.tn < TRAIL) trip.tn++;
          // route already travelled
          ctx.lineWidth = 1.6; ctx.strokeStyle = rgba(Math.min(0.85, (baseA + 0.25) * mul));
          ctx.beginPath(); ctx.moveTo(nx[trip.path[0]], ny[trip.path[0]]);
          for (let m = 1; m <= si; m++) ctx.lineTo(nx[trip.path[m]], ny[trip.path[m]]);
          ctx.lineTo(hx, hy); ctx.stroke();
          // glow head
          const gA = Math.min(1, 0.9 * Math.max(mul, 0.4));
          ctx.fillStyle = rgba(gA * 0.18); ctx.beginPath(); ctx.arc(hx, hy, 9, 0, 6.283); ctx.fill();
          ctx.fillStyle = rgba(gA * 0.35); ctx.beginPath(); ctx.arc(hx, hy, 5, 0, 6.283); ctx.fill();
          ctx.fillStyle = rgba(gA); ctx.beginPath(); ctx.arc(hx, hy, 2.6, 0, 6.283); ctx.fill();
        }
      }
      // fading trail of the last trip (kept after it ends, decays)
      if (trip.done && trip.tn > 0 && (now - lastTrail) > 40) { trip.tn--; lastTrail = now; }
      for (let m = 0; m < trip.tn; m++) {
        const idx = (trip.ti - 1 - m + TRAIL * 2) % TRAIL;
        ctx.fillStyle = rgba((1 - m / TRAIL) * 0.5 * Math.max(mul, 0.4));
        ctx.beginPath(); ctx.arc(trip.tx[idx], trip.ty[idx], 2.2 * (1 - m / TRAIL) + 0.4, 0, 6.283); ctx.fill();
      }
    }
    schedule();
  }
  let lastTrail = 0;
  const nearBuf = new Int16Array(40);

  function schedule() { if (!reduce && !document.hidden && !raf) raf = requestAnimationFrame(frame); }

  build(); readState();
  if (reduce) { frame(performance.now()); }
  else schedule();

  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { build(); readState(); if (reduce) frame(performance.now()); }, 150); });
  document.addEventListener('visibilitychange', () => { last = 0; schedule(); });
  if (!reduce) {
    const at = (e) => { px.x = e.clientX; px.y = e.clientY; px.on = true; };
    addEventListener('pointermove', at, { passive: true });
    addEventListener('pointerdown', at, { passive: true });
    addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') px.on = false; }, { passive: true });
    addEventListener('pointercancel', () => { px.on = false; }, { passive: true });
    root.addEventListener('mouseleave', () => { px.on = false; });
    // repaint on state changes in reduced motion isn't needed; the alarm/theme is read on the slow tick
  }
  if (reduce) {
    new MutationObserver(() => { readState(); frame(performance.now()); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  }
})();
