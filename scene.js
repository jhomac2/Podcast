'use strict';
// Dibujo de cada cuadro del video: estudio, personajes, mesa, nombres, subtítulos, intro y cierre.
window.PA = window.PA || {};
PA.Scene = (() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const hash = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeBack = t => { t = clamp(t, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };

  function rrect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function newCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  function drawCover(ctx, img, x, y, w, h, fx = 0.5, fy = 0.5, zoom = 1) {
    const iw = img.width, ih = img.height;
    const s = Math.max(w / iw, h / ih) * zoom;
    const sw = w / s, sh = h / s;
    const sx = clamp((iw - sw) * fx, 0, iw - sw), sy = clamp((ih - sh) * fy, 0, ih - sh);
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }
  function textColorFor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#fff';
    const v = parseInt(m[1], 16), r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#14111f' : '#ffffff';
  }
  async function loadImg(blob) {
    if (!blob) return null;
    try { return await createImageBitmap(blob); }
    catch (e) {
      return await new Promise((res) => {
        const im = new Image();
        im.onload = () => res(im); im.onerror = () => res(null);
        im.src = URL.createObjectURL(blob);
      });
    }
  }

  // ---------- Quitar fondo de color (pantalla verde o fondo liso) ----------
  function chromaKey(c, tol) {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const W = c.width, H = c.height, im = ctx.getImageData(0, 0, W, H), d = im.data;
    const P = Math.max(2, Math.round(Math.min(W, H) * 0.02));
    let kr = 0, kg = 0, kb = 0, cnt = 0;
    [[0, 0], [W - P, 0], [0, H - P], [W - P, H - P]].forEach(([x0, y0]) => {
      for (let y = y0; y < y0 + P; y++) for (let x = x0; x < x0 + P; x++) { const j = (y * W + x) * 4; kr += d[j]; kg += d[j + 1]; kb += d[j + 2]; cnt++; }
    });
    kr /= cnt; kg /= cnt; kb /= cnt;
    const soft = 38, N = W * H;
    const alpha = new Uint8Array(N).fill(255), mark = new Uint8Array(N), q = new Int32Array(N);
    let qh = 0, qt = 0;
    const dist = i => { const j = i * 4, a = d[j] - kr, b = d[j + 1] - kg, e = d[j + 2] - kb; return Math.sqrt(a * a + b * b + e * e); };
    const push = i => { if (!mark[i] && dist(i) < tol + soft) { mark[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (qh < qt) {
      const i = q[qh++], dd = dist(i);
      if (dd < tol) {
        alpha[i] = 0;
        const x = i % W;
        if (x > 0) push(i - 1);
        if (x < W - 1) push(i + 1);
        if (i >= W) push(i - W);
        if (i < N - W) push(i + W);
      } else alpha[i] = Math.round((dd - tol) / soft * 255);
    }
    const green = kg > kr + 30 && kg > kb + 30;
    for (let i = 0; i < N; i++) {
      const j = i * 4;
      if (alpha[i] < d[j + 3]) d[j + 3] = alpha[i];
      if (green && alpha[i] > 0) {
        const edge = alpha[i] < 255 || (i % W > 0 && !alpha[i - 1]) || (i % W < W - 1 && !alpha[i + 1]) || (i >= W && !alpha[i - W]) || (i < N - W && !alpha[i + W]);
        if (edge) { const mx = Math.max(d[j], d[j + 2]); if (d[j + 1] > mx) d[j + 1] = mx; }
      }
    }
    ctx.putImageData(im, 0, 0);
  }
  function alphaBox(c) {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const W = c.width, H = c.height, d = ctx.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      if (d[(y * W + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return x1 < 0 ? null : { x0, y0, x1: x1 + 2, y1: y1 + 2 };
  }

  // ---------- Preparar personajes ----------
  const memberCache = new Map();
  async function prepareMember(m) {
    const imgs = m.imgs || {};
    if (!imgs.closed) return null;
    const key = [m.id, m.removeBg ? 1 : 0, m.bgTol, ...['closed', 'half', 'open', 'blink'].map(k => blobId(imgs[k]))].join('|');
    if (memberCache.has(key)) return Object.assign({}, memberCache.get(key), { name: m.name, color: m.color, id: m.id });
    const keys = ['closed', 'half', 'open', 'blink'];
    const bm = {};
    for (const k of keys) bm[k] = await loadImg(imgs[k]);
    const base = bm.closed;
    if (!base) return null;
    const sc = Math.min(1, 1100 / Math.max(base.width, base.height));
    const W = Math.round(base.width * sc), H = Math.round(base.height * sc);
    const cv = {};
    for (const k of keys) {
      if (!bm[k]) continue;
      const c = newCanvas(W, H);
      c.getContext('2d', { willReadFrequently: true }).drawImage(bm[k], 0, 0, W, H);
      cv[k] = c;
    }
    const d0 = cv.closed.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    let tr = 0, tot = 0;
    for (let i = 3; i < d0.length; i += 28) { tot++; if (d0[i] < 200) tr++; }
    const hasAlpha = tr / tot > 0.01;
    let sprite = hasAlpha;
    if (!hasAlpha && m.removeBg) { for (const k in cv) chromaKey(cv[k], m.bgTol || 70); sprite = true; }
    let out = cv, w = W, h = H;
    if (sprite) {
      let box = null;
      for (const k in cv) {
        const b = alphaBox(cv[k]); if (!b) continue;
        box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
      }
      if (box) {
        const x0 = Math.max(0, box.x0 - 2), y0 = Math.max(0, box.y0 - 2), x1 = Math.min(W, box.x1 + 2), y1 = Math.min(H, box.y1 + 2);
        w = x1 - x0; h = y1 - y0; out = {};
        for (const k in cv) { const c = newCanvas(w, h); c.getContext('2d').drawImage(cv[k], x0, y0, w, h, 0, 0, w, h); out[k] = c; }
      }
    }
    // avatar redondo para intro y lista
    const av = newCanvas(256, 256), actx = av.getContext('2d');
    if (sprite) { const side = Math.min(w, h * 0.62); actx.drawImage(out.closed, (w - side) / 2, 0, side, side, 0, 0, 256, 256); }
    else { const side = Math.min(w, h) * 0.72; actx.drawImage(out.closed, (w - side) / 2, h * 0.1, side, side, 0, 0, 256, 256); }
    const prep = { sprite, frames: out, w, h, avatar: av };
    memberCache.set(key, prep);
    if (memberCache.size > 40) memberCache.delete(memberCache.keys().next().value);
    return Object.assign({}, prep, { name: m.name, color: m.color, id: m.id });
  }

  const blobIds = new WeakMap(); let blobSeq = 1;
  const blobId = b => { if (!b) return 0; if (!blobIds.has(b)) blobIds.set(b, blobSeq++); return blobIds.get(b); };

  async function prepare(project) {
    const members = [];
    for (const m of project.members) { const p = await prepareMember(m); if (p) members.push(p); }
    const bgImg = project.bgMode === 'image' && project.bgImage ? await loadImg(project.bgImage) : null;
    const logo = project.logo ? await loadImg(project.logo) : null;
    return { project, members, bgImg, logo, bgKey: bgImg ? 'img' + blobId(project.bgImage) : 'studio' };
  }

  // ---------- Estudio dibujado (fondo por defecto) ----------
  function drawStudio(ctx, W, H) {
    const v = H > W * 1.15, m = Math.min(W, H);
    const X0 = -W * 0.1, Y0 = -H * 0.1, CW = W * 1.2, CH = H * 1.2;
    let g = ctx.createLinearGradient(0, Y0, 0, Y0 + CH);
    g.addColorStop(0, '#1b1530'); g.addColorStop(0.6, '#2a1f45'); g.addColorStop(1, '#1a1428');
    ctx.fillStyle = g; ctx.fillRect(X0, Y0, CW, CH);
    const wallBottom = v ? H * 0.68 : H * 0.82;
    const win = v ? { x: W * 0.16, y: H * 0.11, w: W * 0.68, h: H * 0.24 } : { x: W * 0.355, y: H * 0.08, w: W * 0.29, h: H * 0.42 };
    // paneles acústicos
    const tile = m * 0.085, gap = tile * 0.12;
    for (let y = Y0 + gap; y < wallBottom; y += tile + gap) {
      for (let x = X0 + gap; x < X0 + CW; x += tile + gap) {
        if (x + tile > win.x - tile * 0.5 && x < win.x + win.w + tile * 0.5 && y + tile > win.y - tile * 0.5 && y < win.y + win.h + tile * 0.5) continue;
        const tg = ctx.createLinearGradient(x, y, x + tile, y + tile);
        tg.addColorStop(0, '#372b5e'); tg.addColorStop(1, '#231a3b');
        ctx.fillStyle = tg; rrect(ctx, x, y, tile, tile, tile * 0.12); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.04)'; ctx.lineWidth = tile * 0.05;
        const hz = ((Math.round((x - X0) / (tile + gap)) + Math.round((y - Y0) / (tile + gap))) % 2) === 0;
        ctx.beginPath();
        for (let k = 1; k < 4; k++) {
          if (hz) { ctx.moveTo(x + tile * 0.12, y + tile * k / 4); ctx.lineTo(x + tile * 0.88, y + tile * k / 4); }
          else { ctx.moveTo(x + tile * k / 4, y + tile * 0.12); ctx.lineTo(x + tile * k / 4, y + tile * 0.88); }
        }
        ctx.stroke();
      }
    }
    // ventana con atardecer y volcán
    ctx.fillStyle = '#0f0b1a'; rrect(ctx, win.x - m * 0.016, win.y - m * 0.016, win.w + m * 0.032, win.h + m * 0.032, m * 0.012); ctx.fill();
    ctx.save(); rrect(ctx, win.x, win.y, win.w, win.h, m * 0.008); ctx.clip();
    const sky = ctx.createLinearGradient(0, win.y, 0, win.y + win.h);
    sky.addColorStop(0, '#4b3f95'); sky.addColorStop(0.45, '#ff7a8a'); sky.addColorStop(0.8, '#ffb36b'); sky.addColorStop(1, '#ffd27a');
    ctx.fillStyle = sky; ctx.fillRect(win.x, win.y, win.w, win.h);
    const sx = win.x + win.w * 0.66, sy = win.y + win.h * 0.66, sR = Math.min(win.w, win.h) * 0.14;
    const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sR * 3.5);
    sg.addColorStop(0, 'rgba(255,240,180,0.9)'); sg.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = sg; ctx.fillRect(win.x, win.y, win.w, win.h);
    ctx.fillStyle = '#fff1bf'; ctx.beginPath(); ctx.arc(sx, sy, sR, 0, TAU); ctx.fill();
    const mt = (pts, col) => {
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(win.x, win.y + win.h);
      pts.forEach(([px, py]) => ctx.lineTo(win.x + px * win.w, win.y + py * win.h));
      ctx.lineTo(win.x + win.w, win.y + win.h); ctx.closePath(); ctx.fill();
    };
    mt([[0, 0.82], [0.16, 0.7], [0.3, 0.8], [0.44, 0.5], [0.47, 0.47], [0.53, 0.47], [0.56, 0.5], [0.7, 0.78], [0.86, 0.66], [1, 0.78]], '#4a3569');
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath();
    ctx.moveTo(win.x + 0.44 * win.w, win.y + 0.5 * win.h); ctx.lineTo(win.x + 0.47 * win.w, win.y + 0.47 * win.h); ctx.lineTo(win.x + 0.53 * win.w, win.y + 0.47 * win.h);
    ctx.lineTo(win.x + 0.56 * win.w, win.y + 0.5 * win.h); ctx.lineTo(win.x + 0.52 * win.w, win.y + 0.53 * win.h); ctx.lineTo(win.x + 0.48 * win.w, win.y + 0.52 * win.h); ctx.closePath(); ctx.fill();
    mt([[0, 0.9], [0.2, 0.82], [0.4, 0.9], [0.62, 0.84], [0.8, 0.9], [1, 0.84]], '#2c2045');
    const slat = win.h * 0.045;
    for (let k = 0; k < 7; k++) { ctx.fillStyle = 'rgba(25,18,40,0.38)'; ctx.fillRect(win.x, win.y + k * slat, win.w, slat * 0.5); }
    ctx.restore();
    ctx.fillStyle = '#120d20';
    ctx.fillRect(win.x + win.w / 2 - m * 0.006, win.y, m * 0.012, win.h);
    ctx.fillRect(win.x, win.y + win.h * 0.5 - m * 0.006, win.w, m * 0.012);
    ctx.fillStyle = '#3b2a4f'; ctx.fillRect(win.x - m * 0.03, win.y + win.h + m * 0.012, win.w + m * 0.06, m * 0.016);
    // letrero de neón
    const nw = v ? W * 0.36 : W * 0.16, nh = nw * 0.34;
    const nx = v ? W * 0.07 : W * 0.06, ny = v ? H * 0.42 : H * 0.15;
    ctx.save();
    ctx.shadowColor = '#ff3d6e'; ctx.shadowBlur = m * 0.03;
    ctx.strokeStyle = '#ff6b8f'; ctx.lineWidth = m * 0.006; rrect(ctx, nx, ny, nw, nh, nh * 0.3); ctx.stroke();
    ctx.font = `800 ${nh * 0.46}px ${FONT}`; ctx.fillStyle = '#ffd1dc'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('AL AIRE', nx + nw / 2, ny + nh / 2 + nh * 0.03);
    ctx.restore();
    // repisa con libros
    const shw = v ? W * 0.38 : W * 0.21, shx = v ? W * 0.56 : W * 0.73, shy = v ? H * 0.5 : H * 0.4;
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(shx + m * 0.01, shy + m * 0.02, shw, m * 0.012);
    ctx.fillStyle = '#6b4529'; ctx.fillRect(shx, shy, shw, m * 0.018);
    const cols = ['#e85d75', '#4ecdc4', '#ffd166', '#8e7cf0', '#f78c3b', '#3a86ff', '#06d6a0'];
    let bx = shx + m * 0.012;
    for (let k = 0; k < 9 && bx < shx + shw * 0.72; k++) {
      const bw = m * (0.02 + hash(k, 3) * 0.016), bh = m * (0.075 + hash(k, 7) * 0.05);
      ctx.fillStyle = cols[k % cols.length]; ctx.fillRect(bx, shy - bh, bw, bh);
      ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(bx + bw * 0.2, shy - bh * 0.8, bw * 0.6, m * 0.004);
      bx += bw + m * 0.003;
    }
    const px = shx + shw * 0.86, pw = m * 0.05;
    ctx.fillStyle = '#d9825b'; ctx.beginPath(); ctx.moveTo(px - pw / 2, shy - pw * 0.9); ctx.lineTo(px + pw / 2, shy - pw * 0.9); ctx.lineTo(px + pw * 0.38, shy); ctx.lineTo(px - pw * 0.38, shy); ctx.closePath(); ctx.fill();
    for (let k = 0; k < 6; k++) {
      ctx.save(); ctx.translate(px, shy - pw * 0.9); ctx.rotate(-1.1 + k * 0.45);
      ctx.fillStyle = k % 2 ? '#3fae6a' : '#2f8f57'; ctx.beginPath(); ctx.ellipse(0, -pw * 0.55, pw * 0.16, pw * 0.55, 0, 0, TAU); ctx.fill(); ctx.restore();
    }
    // planta grande
    const fpx = v ? W * 0.05 : W * 0.04, fpy = wallBottom, fps = m * 0.11;
    for (let k = 0; k < 11; k++) {
      ctx.save(); ctx.translate(fpx, fpy - fps * 0.9); ctx.rotate(-1.25 + k * 0.25 + hash(k, 1) * 0.1);
      ctx.fillStyle = ['#2f8f57', '#3fae6a', '#25744a'][k % 3];
      const len = fps * (1.4 + hash(k, 2) * 1.3);
      ctx.beginPath(); ctx.ellipse(0, -len / 2, fps * 0.2, len / 2, 0, 0, TAU); ctx.fill(); ctx.restore();
    }
    ctx.fillStyle = '#c96f4a'; rrect(ctx, fpx - fps * 0.55, fpy - fps, fps * 1.1, fps, fps * 0.12); ctx.fill();
    // luz cálida de lámpara
    const lg = ctx.createRadialGradient(W * 0.12, H * 0.02, 0, W * 0.12, H * 0.02, m * 1.0);
    lg.addColorStop(0, 'rgba(255,175,95,0.22)'); lg.addColorStop(1, 'rgba(255,175,95,0)');
    ctx.fillStyle = lg; ctx.fillRect(X0, Y0, CW, CH);
  }

  // ---------- Cachés por tamaño ----------
  const bgCache = new Map(), layerCache = new Map();
  function getBg(A, W, H) {
    const key = `${W}x${H}|${A.bgKey}`;
    if (!bgCache.has(key)) {
      if (bgCache.size > 6) bgCache.clear();
      const cw = Math.round(W * 1.2), ch = Math.round(H * 1.2), c = newCanvas(cw, ch), ctx = c.getContext('2d');
      ctx.translate(W * 0.1, H * 0.1);
      if (A.bgImg) drawCover(ctx, A.bgImg, -W * 0.1, -H * 0.1, cw, ch, 0.5, 0.5);
      else drawStudio(ctx, W, H);
      bgCache.set(key, c);
    }
    return bgCache.get(key);
  }
  function getVignette(W, H) {
    const key = 'vig' + W + 'x' + H;
    if (!layerCache.has(key)) {
      const c = newCanvas(W, H), ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.62);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.42)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      layerCache.set(key, c);
    }
    return layerCache.get(key);
  }

  // ---------- Mesa y micrófonos ----------
  function drawMic(ctx, x, deskY, h, color, m) {
    const ch = h * 0.2, cw = ch * 0.44, top = deskY - h * 0.3;
    ctx.fillStyle = '#1a1a1f'; ctx.fillRect(x - m * 0.004, top + ch * 0.9, m * 0.008, deskY - top - ch * 0.9);
    ctx.fillStyle = '#26262d'; ctx.beginPath(); ctx.ellipse(x, deskY + m * 0.006, cw * 0.9, m * 0.012, 0, 0, TAU); ctx.fill();
    const g = ctx.createLinearGradient(x - cw / 2, 0, x + cw / 2, 0);
    g.addColorStop(0, '#2b2b33'); g.addColorStop(0.5, '#5a5a66'); g.addColorStop(1, '#22222a');
    ctx.fillStyle = g; rrect(ctx, x - cw / 2, top, cw, ch, cw / 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = Math.max(1, m * 0.0016); ctx.beginPath();
    for (let k = 1; k < 6; k++) { const yy = top + ch * 0.08 + k * ch * 0.09; ctx.moveTo(x - cw * 0.42, yy); ctx.lineTo(x + cw * 0.42, yy); }
    ctx.stroke();
    ctx.fillStyle = color || '#ff8a3d'; ctx.fillRect(x - cw / 2, top + ch * 0.66, cw, ch * 0.08);
  }
  function getDeskLayer(W, H, L, A) {
    const S = A.project.settings;
    const key = ['desk', W, H, L.kind, Math.round(L.deskY), S.mics !== false ? 1 : 0, ...L.items.map(it => `${it.i}:${Math.round(it.x)}:${Math.round(it.w)}:${Math.round(it.h)}`), A.members.map(mm => mm.color).join()].join('|');
    if (layerCache.has(key)) return layerCache.get(key);
    const dk = [...layerCache.keys()].filter(k => k.startsWith('desk'));
    if (dk.length > 7) layerCache.delete(dk[0]);
    const m = Math.min(W, H), y = L.deskY;
    const top = Math.floor(Math.min(y, ...L.items.map(it => y - it.h * 0.34)) - m * 0.02);
    const c = newCanvas(W * 1.2, H * 1.1 - top), ctx = c.getContext('2d');
    c.top = top;
    ctx.translate(W * 0.1, -top);
    const g = ctx.createLinearGradient(0, y, 0, H * 1.1);
    g.addColorStop(0, '#4a2e1c'); g.addColorStop(0.15, '#3a2315'); g.addColorStop(1, '#1e120b');
    ctx.fillStyle = g; ctx.fillRect(-W * 0.1, y, W * 1.2, H * 1.1 - y);
    const tg = ctx.createLinearGradient(0, y, 0, y + m * 0.045);
    tg.addColorStop(0, '#a3714d'); tg.addColorStop(1, '#6e472d');
    ctx.fillStyle = tg; ctx.fillRect(-W * 0.1, y, W * 1.2, m * 0.045);
    ctx.fillStyle = 'rgba(255,230,200,0.35)'; ctx.fillRect(-W * 0.1, y, W * 1.2, Math.max(1, m * 0.003));
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(-W * 0.1, y + m * 0.045, W * 1.2, m * 0.01);
    if (S.mics !== false) {
      L.items.forEach(it => {
        const dir = L.items.length === 1 ? 1 : (it.x < W / 2 ? 1 : -1);
        drawMic(ctx, it.x + dir * it.w * 0.27, y + m * 0.02, it.h, (A.members[it.i] || {}).color, m);
      });
    }
    layerCache.set(key, c);
    return c;
  }

  // ---------- Ubicación de los personajes ----------
  function layout(W, H, A, shot) {
    const mem = A.members, n = mem.length;
    const v = H > W * 1.15, sq = !v && W < H * 1.15;
    const desk = A.project.settings.desk !== false;
    const allSprite = mem.every(m => m.sprite);
    if (shot.type === 'close' && mem[shot.member]) {
      const i = shot.member, m = mem[i];
      if (m.sprite) {
        const deskY = v ? H * 0.66 : H * 0.8;
        const s = Math.min((v ? H * 0.47 : H * 0.84) / m.h, (v ? 0.92 : 0.62) * W / m.w);
        const w = m.w * s, h = m.h * s;
        const yb = desk ? deskY + 0.16 * h : (v ? H * 0.7 : H);
        const slot = n > 1 ? ((i + 0.5) / n - 0.5) * W * 0.5 : 0;
        return { kind: 'close-sprite', deskY, desk, items: [{ i, x: W / 2, yb, w, h }], bgShift: -slot * 0.35 };
      }
      return { kind: 'close-card', items: [{ i, panel: { x: 0, y: 0, w: W, h: H } }] };
    }
    if (allSprite && !(v && n >= 3)) {
      const deskY = v ? (n === 1 ? H * 0.68 : H * 0.64) : H * 0.8;
      const usable = W * (n === 1 ? 0.6 : 0.95), slotW = usable / n;
      let tH = v ? (n === 1 ? H * 0.44 : H * 0.3) : (n <= 2 ? H * 0.66 : n === 3 ? H * 0.56 : H * 0.5);
      if (sq) tH = n <= 2 ? H * 0.56 : H * 0.46;
      const items = mem.map((m, i) => {
        const s = Math.min(tH / m.h, slotW * 0.96 / m.w), w = m.w * s, h = m.h * s;
        const x = (W - usable) / 2 + slotW * (i + 0.5);
        return { i, x, yb: desk ? deskY + 0.16 * h : (v ? deskY + 0.16 * h : H), w, h };
      });
      return { kind: 'scene', deskY, desk, items };
    }
    const top = v ? H * 0.12 : H * 0.11, bottom = v ? H * 0.73 : H * 0.95;
    const left = W * 0.035, right = W * 0.965, gap = Math.min(W, H) * 0.02;
    let cols, rows;
    if (v) { if (n <= 3) { cols = 1; rows = n; } else { cols = 2; rows = 2; } }
    else if (sq) { if (n <= 2) { cols = n; rows = 1; } else { cols = 2; rows = 2; } }
    else { if (n <= 3) { cols = n; rows = 1; } else { cols = 2; rows = 2; } }
    const cw = (right - left - gap * (cols - 1)) / cols, chh = (bottom - top - gap * (rows - 1)) / rows;
    const items = mem.map((m, i) => {
      const r = Math.floor(i / cols); let c = i % cols;
      let x = left + c * (cw + gap);
      if (r === rows - 1 && n % cols && n > cols) x += (cols - n % cols) * (cw + gap) / 2;
      return { i, panel: { x, y: top + r * (chh + gap), w: cw, h: chh } };
    });
    return { kind: 'panels', items };
  }

  // ---------- Animación de cada personaje ----------
  function blinking(i, t) {
    const P = 3.3 + i * 0.37, k = Math.floor(t / P), ph = t - k * P, at = 0.4 + hash(k, i) * (P - 1.0);
    return ph >= at && ph < at + 0.13;
  }
  function pickFrame(m, i, st) {
    const f = m.frames, act = st.active === i, lv = act ? st.level : 0;
    let fr = f.closed;
    if (f.half && f.open) { if (lv > 0.55) fr = f.open; else if (lv > 0.2) fr = f.half; }
    else if (f.open || f.half) { if (lv > 0.3) fr = f.open || f.half; }
    if (fr === f.closed && f.blink && blinking(i, st.t)) fr = f.blink;
    return fr;
  }
  function memberAnim(m, i, st) {
    const t = st.t, act = st.active === i, lv = act ? st.level : 0;
    const breath = Math.sin(t * TAU / 3.8 + i * 1.3);
    let dy = 0, rot = Math.sin(t * 0.5 + i * 2.1) * 0.006, sx = 1, sy = 1 + breath * 0.006;
    if (act) {
      dy -= lv * 0.02; rot += Math.sin(t * 6.5 + i) * lv * 0.02;
      if (!m.frames.open && !m.frames.half) { sy += lv * 0.04; sx -= lv * 0.015; }
    } else if (st.level > 0.15) rot += Math.sin(t * 1.7 + i * 2) * 0.012;
    (st.reacts || []).forEach(r => {
      const a = r.age;
      if (r.id === 'risas') dy -= Math.abs(Math.sin(a * 15 + i)) * 0.03 * Math.max(0, 1 - a / 1.8);
      else if (r.id === 'aplausos') dy -= Math.abs(Math.sin(a * 18 + i * 0.7)) * 0.015 * Math.max(0, 1 - a / 2);
      else if (r.id === 'sorpresa' || r.id === 'correcto' || r.id === 'tambor') { const s = 1 + 0.07 * Math.max(0, 1 - a / 0.4); sx *= s; sy *= s; }
      else if (r.id === 'fallo') rot -= 0.05 * Math.max(0, 1 - a / 1.6) * (i % 2 ? 1 : -1);
    });
    return { dy, rot, sx, sy };
  }
  function drawSprite(ctx, m, i, x, yb, w, h, st) {
    const fr = pickFrame(m, i, st), an = memberAnim(m, i, st);
    ctx.save();
    ctx.translate(x, yb);
    ctx.rotate(an.rot);
    ctx.scale(an.sx, an.sy);
    ctx.translate(0, an.dy * h);
    ctx.drawImage(fr, -w / 2, -h, w, h);
    ctx.restore();
  }

  // ---------- Textos ----------
  function drawTag(ctx, x, y, name, color, size, alpha, align, level, t, bars) {
    if (!name) return;
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.font = `700 ${size}px ${FONT}`;
    const tw = ctx.measureText(name).width, barW = bars ? size * 1.25 : 0;
    const w = tw + size * 1.2 + barW, h = size * 1.75;
    const x0 = align === 'center' ? x - w / 2 : x;
    ctx.fillStyle = color || '#8e6cff'; rrect(ctx, x0, y - h / 2, w, h, h / 2); ctx.fill();
    const tc = textColorFor(color);
    ctx.fillStyle = tc; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillText(name, x0 + size * 0.6, y + size * 0.05);
    if (bars) {
      const bx = x0 + size * 0.6 + tw + size * 0.35;
      for (let k = 0; k < 4; k++) {
        const bh = size * (0.22 + 0.78 * (level || 0) * Math.abs(Math.sin(t * 9 + k * 1.9)));
        ctx.fillRect(bx + k * size * 0.27, y - bh / 2, size * 0.15, bh);
      }
    }
    ctx.restore();
  }
  function drawTitle(ctx, W, H, A) {
    const p = A.project, text = p.name || '';
    if (!text && !A.logo) return;
    const v = H > W * 1.15, base = Math.min(W, H), fs = base * 0.03;
    ctx.save();
    ctx.font = `700 ${fs}px ${FONT}`;
    const tw = ctx.measureText(text).width, lh = fs * 2.1, logoS = A.logo ? lh * 0.8 : 0;
    const x = W * 0.04, y = v ? H * 0.085 : H * 0.045;
    const w = (text ? tw + fs * 1.0 : 0) + fs * 1.3 + (logoS ? logoS + fs * 0.3 : 0);
    ctx.fillStyle = 'rgba(10,8,20,0.6)'; rrect(ctx, x, y, w, lh, lh / 2); ctx.fill();
    let cx = x + fs * 0.75;
    ctx.fillStyle = '#ff3d6e'; ctx.beginPath(); ctx.arc(cx, y + lh / 2, fs * 0.22, 0, TAU); ctx.fill();
    cx += fs * 0.55;
    if (A.logo) {
      ctx.save(); ctx.beginPath(); ctx.arc(cx + logoS / 2, y + lh / 2, logoS / 2, 0, TAU); ctx.clip();
      drawCover(ctx, A.logo, cx, y + lh / 2 - logoS / 2, logoS, logoS); ctx.restore();
      cx += logoS + fs * 0.3;
    }
    if (text) { ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, cx, y + lh / 2 + fs * 0.05); }
    ctx.restore();
  }
  function drawSubs(ctx, W, H, sub, S) {
    if (!sub || !sub.words || !sub.words.length) return;
    const v = H > W * 1.15, sq = !v && W < H * 1.15, base = Math.min(W, H);
    let size = base * ({ small: 0.046, normal: 0.056, large: 0.07 }[S.subSize] || 0.056);
    const words = sub.words.map(w => (S.subUpper ? w.toUpperCase() : w));
    const maxW = W * (v ? 0.86 : 0.8);
    let lines = [], sp = 0, widths = [];
    for (let tries = 0; tries < 5; tries++) {
      ctx.font = `800 ${size}px ${FONT}`;
      sp = ctx.measureText(' ').width; widths = words.map(w => ctx.measureText(w).width);
      lines = []; let cur = [], cw = 0;
      words.forEach((w, i) => {
        const add = (cur.length ? sp : 0) + widths[i];
        if (cur.length && cw + add > maxW) { lines.push({ idx: cur, w: cw }); cur = [i]; cw = widths[i]; }
        else { cur.push(i); cw += add; }
      });
      if (cur.length) lines.push({ idx: cur, w: cw });
      if (lines.length <= 2 && lines.every(l => l.w <= maxW)) break;
      size *= 0.86;
    }
    const lh = size * 1.22, cy = v ? H * 0.785 : (sq ? H * 0.85 : H * 0.865);
    const pop = 1 - 0.14 * Math.max(0, 1 - sub.age / 0.12);
    ctx.save(); ctx.translate(W / 2, cy); ctx.scale(pop, pop);
    const y0 = -(lines.length - 1) * lh / 2;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round';
    lines.forEach((ln, li) => {
      let x = -ln.w / 2; const y = y0 + li * lh;
      ln.idx.forEach((i, k) => {
        if (k) x += sp;
        const hi = i === sub.hi;
        ctx.save();
        if (hi) { const c = x + widths[i] / 2; ctx.translate(c, y); ctx.scale(1.08, 1.08); ctx.translate(-c, -y); }
        ctx.lineWidth = size * 0.2; ctx.strokeStyle = 'rgba(0,0,0,0.92)'; ctx.strokeText(words[i], x, y);
        ctx.fillStyle = hi ? (S.subColor || '#FFD23F') : '#ffffff'; ctx.fillText(words[i], x, y);
        ctx.restore();
        x += widths[i];
      });
    });
    ctx.restore();
  }
  function fitFont(ctx, text, weight, size, maxW) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    const w = ctx.measureText(text).width;
    if (w > maxW) { size *= maxW / w; ctx.font = `${weight} ${size}px ${FONT}`; }
    return size;
  }
  function drawAvatars(ctx, W, A, cy, base, age, wave) {
    const n = A.members.length, r = base * (n > 3 ? 0.062 : 0.075), step = r * 2.7;
    const x0 = W / 2 - (n - 1) * step / 2;
    A.members.forEach((m, k) => {
      const e = easeBack((age - k * 0.12) / 0.35);
      if (e <= 0) return;
      const bob = wave ? Math.sin(age * 5 + k) * r * 0.08 : 0;
      const x = x0 + k * step, y = cy + bob;
      ctx.save(); ctx.translate(x, y); ctx.scale(e, e);
      ctx.fillStyle = m.color || '#8e6cff'; ctx.beginPath(); ctx.arc(0, 0, r * 1.08, 0, TAU); ctx.fill();
      ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.clip();
      ctx.fillStyle = '#2a2140'; ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.drawImage(m.avatar, -r, -r, r * 2, r * 2); ctx.restore();
      ctx.font = `700 ${r * 0.36}px ${FONT}`; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(m.name || '', 0, r * 1.25);
      ctx.restore();
    });
  }
  function drawIntro(ctx, W, H, A, st) {
    const v = H > W * 1.15, base = Math.min(W, H), age = st.phaseAge, dur = Math.max(0.5, A.introDur || 3);
    const fade = clamp((dur - age) / 0.35, 0, 1);
    const p = A.project;
    ctx.save(); ctx.globalAlpha = fade;
    ctx.fillStyle = 'rgba(12,9,24,0.74)'; ctx.fillRect(0, 0, W, H);
    const cy = v ? H * 0.38 : H * 0.36;
    const e = easeBack(age / 0.55);
    ctx.save(); ctx.translate(W / 2, cy); ctx.scale(e, e);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitFont(ctx, p.name || 'Podcast', 900, base * 0.1, W * 0.86);
    ctx.lineWidth = base * 0.012; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineJoin = 'round';
    ctx.strokeText(p.name || 'Podcast', 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillText(p.name || 'Podcast', 0, 0);
    ctx.restore();
    const lw = W * 0.3 * easeOut((age - 0.2) / 0.5);
    ctx.fillStyle = (A.members[0] && A.members[0].color) || '#ff8a3d';
    rrect(ctx, W / 2 - lw / 2, cy + base * 0.07, lw, base * 0.012, base * 0.006); ctx.fill();
    if (p.episode) {
      ctx.globalAlpha = fade * easeOut((age - 0.35) / 0.4);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#FFD23F';
      fitFont(ctx, p.episode, 700, base * 0.045, W * 0.86);
      ctx.fillText(p.episode, W / 2, cy + base * 0.13);
      ctx.globalAlpha = fade;
    }
    drawAvatars(ctx, W, A, cy + base * 0.33, base, age - 0.7, false);
    ctx.restore();
  }
  function drawOutro(ctx, W, H, A, st) {
    const v = H > W * 1.15, base = Math.min(W, H), age = st.phaseAge, p = A.project;
    const fade = clamp(age / 0.45, 0, 1);
    ctx.save(); ctx.globalAlpha = fade;
    ctx.fillStyle = 'rgba(12,9,24,0.8)'; ctx.fillRect(0, 0, W, H);
    const cy = v ? H * 0.34 : H * 0.3;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const e = easeBack(age / 0.5);
    ctx.save(); ctx.translate(W / 2, cy); ctx.scale(e, e);
    fitFont(ctx, '¡Gracias por escuchar!', 900, base * 0.075, W * 0.88);
    ctx.fillStyle = '#fff'; ctx.fillText('¡Gracias por escuchar!', 0, 0);
    ctx.restore();
    ctx.fillStyle = '#FFD23F'; fitFont(ctx, p.name || '', 700, base * 0.05, W * 0.86);
    ctx.fillText(p.name || '', W / 2, cy + base * 0.1);
    drawAvatars(ctx, W, A, cy + base * 0.3, base, age - 0.3, true);
    const follow = p.socials ? p.socials : 'Síguenos para más episodios';
    ctx.fillStyle = '#fff'; ctx.globalAlpha = fade * easeOut((age - 0.6) / 0.4);
    fitFont(ctx, follow, 600, base * 0.04, W * 0.88);
    ctx.fillText(follow, W / 2, cy + base * 0.53);
    ctx.restore();
  }

  // ---------- Cuadro completo ----------
  function render(ctx, W, H, A, st) {
    const p = A.project, S = p.settings, mem = A.members, n = mem.length, base = Math.min(W, H);
    const v = H > W * 1.15;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#0d0a16'; ctx.fillRect(0, 0, W, H);
    const bg = getBg(A, W, H);
    if (!n) {
      ctx.drawImage(bg, -W * 0.1, -H * 0.1, W * 1.2, H * 1.2);
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `700 ${base * 0.045}px ${FONT}`; ctx.fillText('Sube la imagen de tu primer personaje', W / 2, H / 2);
      ctx.restore(); return;
    }
    let shot = st.shot || { type: 'wide', member: -1, age: 0, dur: 1 };
    if (shot.type === 'close' && !mem[shot.member]) shot = { type: 'wide', member: -1, age: shot.age, dur: shot.dur };
    const active = clamp(st.active | 0, 0, n - 1);
    const s2 = Object.assign({}, st, { active });
    const L = layout(W, H, A, shot);
    const prog = shot.dur > 0 ? clamp(shot.age / shot.dur, 0, 1) : 0;

    ctx.save();
    if (L.kind === 'panels') {
      ctx.drawImage(bg, -W * 0.1, -H * 0.1, W * 1.2, H * 1.2);
      ctx.fillStyle = 'rgba(8,6,16,0.55)'; ctx.fillRect(0, 0, W, H);
      L.items.forEach(it => {
        const m = mem[it.i], P = it.panel, r = base * 0.03;
        ctx.save(); rrect(ctx, P.x, P.y, P.w, P.h, r); ctx.clip();
        if (m.sprite) {
          drawCover(ctx, bg, P.x, P.y, P.w, P.h, [0.3, 0.7, 0.45, 0.6][it.i % 4], [0.3, 0.5, 0.65, 0.4][it.i % 4], 1.35);
          ctx.fillStyle = 'rgba(10,8,20,0.15)'; ctx.fillRect(P.x, P.y, P.w, P.h);
          const s = Math.min(P.h * 0.92 / m.h, P.w * 0.86 / m.w), w = m.w * s, h = m.h * s;
          const dY = P.y + P.h * 0.84;
          drawSprite(ctx, m, it.i, P.x + P.w / 2, S.desk !== false ? dY + 0.16 * h : P.y + P.h, w, h, s2);
          if (S.desk !== false) {
            const g = ctx.createLinearGradient(0, dY, 0, P.y + P.h);
            g.addColorStop(0, '#8a5d3f'); g.addColorStop(0.2, '#4a2e1c'); g.addColorStop(1, '#1e120b');
            ctx.fillStyle = g; ctx.fillRect(P.x, dY, P.w, P.y + P.h - dY);
          }
        } else {
          const fr = pickFrame(m, it.i, s2);
          const z = 1 + (s2.active === it.i ? s2.level * 0.012 : 0);
          ctx.translate(P.x + P.w / 2, P.y + P.h / 2); ctx.scale(z, z); ctx.translate(-(P.x + P.w / 2), -(P.y + P.h / 2));
          drawCover(ctx, fr, P.x, P.y, P.w, P.h, 0.5, 0.38);
        }
        if (it.i !== active) { ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(P.x, P.y, P.w, P.h); }
        ctx.restore();
        if (it.i === active) {
          ctx.save(); ctx.strokeStyle = m.color || '#fff'; ctx.lineWidth = base * 0.008;
          ctx.shadowColor = m.color || '#fff'; ctx.shadowBlur = base * 0.02;
          rrect(ctx, P.x, P.y, P.w, P.h, r); ctx.stroke(); ctx.restore();
        }
        if (S.nameTags !== false) {
          const fs = base * (n > 2 ? 0.024 : 0.028);
          drawTag(ctx, P.x + fs * 0.7, P.y + P.h - fs * 1.6, m.name, m.color, fs, it.i === active ? 1 : 0.8, 'left', it.i === active ? s2.level : 0, s2.t, S.visualizer !== false && it.i === active);
        }
      });
    } else if (L.kind === 'close-card') {
      const it = L.items[0], m = mem[it.i], fr = pickFrame(m, it.i, s2), z = 1 + 0.04 * prog;
      const ia = fr.width / fr.height, fa = W / H;
      if (Math.abs(ia - fa) / fa < 0.18) {
        ctx.translate(W / 2, H / 2); ctx.scale(z + 0.02, z + 0.02); ctx.translate(-W / 2, -H / 2);
        drawCover(ctx, fr, 0, 0, W, H, 0.5, 0.38);
      } else {
        ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(1.1, 1.1); ctx.translate(-W / 2, -H / 2);
        ctx.drawImage(bg, -W * 0.1, -H * 0.1, W * 1.2, H * 1.2); ctx.restore();
        ctx.fillStyle = 'rgba(8,6,16,0.45)'; ctx.fillRect(0, 0, W, H);
        const top = v ? H * 0.12 : H * 0.05, bot = v ? H * 0.73 : H * 0.95;
        const s = Math.min(W * 0.94 / fr.width, (bot - top) / fr.height) * z;
        const dw = fr.width * s, dh = fr.height * s, dx = (W - dw) / 2, dy = top + (bot - top - dh) / 2, r = base * 0.03;
        ctx.save(); rrect(ctx, dx, dy, dw, dh, r); ctx.clip(); ctx.drawImage(fr, dx, dy, dw, dh); ctx.restore();
        ctx.save(); ctx.strokeStyle = m.color || '#fff'; ctx.lineWidth = base * 0.008; ctx.shadowColor = m.color || '#fff'; ctx.shadowBlur = base * 0.02;
        rrect(ctx, dx, dy, dw, dh, r); ctx.stroke(); ctx.restore();
      }
    } else {
      const z = L.kind === 'scene' ? 1 + 0.035 * prog : 1 + 0.04 * prog;
      const cy = L.kind === 'scene' ? H * 0.5 : H * 0.45;
      ctx.translate(W / 2, cy); ctx.scale(z, z); ctx.translate(-W / 2, -cy);
      if (L.kind === 'close-sprite') {
        ctx.save(); ctx.translate(W / 2 + (L.bgShift || 0), H / 2); ctx.scale(1.22, 1.22); ctx.translate(-W / 2, -H / 2);
        ctx.drawImage(bg, -W * 0.1, -H * 0.1, W * 1.2, H * 1.2); ctx.restore();
        ctx.fillStyle = 'rgba(10,8,20,0.18)'; ctx.fillRect(-W * 0.1, -H * 0.1, W * 1.2, H * 1.2);
      } else ctx.drawImage(bg, -W * 0.1, -H * 0.1, W * 1.2, H * 1.2);
      L.items.forEach(it => drawSprite(ctx, mem[it.i], it.i, it.x, it.yb, it.w, it.h, s2));
      if (L.desk) { const dl = getDeskLayer(W, H, L, A); ctx.drawImage(dl, -W * 0.1, dl.top); }
    }
    ctx.restore();

    // luz y viñeta
    const lg = ctx.createRadialGradient(W * 0.15, 0, 0, W * 0.15, 0, base * 1.1);
    const la = 0.07 + 0.02 * Math.sin(st.t * 0.7);
    lg.addColorStop(0, `rgba(255,180,100,${la})`); lg.addColorStop(1, 'rgba(255,180,100,0)');
    ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(getVignette(W, H), 0, 0);

    if (S.showTitle !== false) drawTitle(ctx, W, H, A);
    if (S.nameTags !== false && st.phase !== 'intro' && st.phase !== 'outro') {
      if (L.kind === 'scene') {
        const fs = base * (n > 2 ? 0.024 : 0.028);
        L.items.forEach(it => {
          const m = mem[it.i];
          drawTag(ctx, it.x, L.deskY + (v ? H * 0.045 : H * 0.075), m.name, m.color, fs, it.i === active ? 1 : 0.7, 'center', it.i === active ? s2.level : 0, s2.t, S.visualizer !== false && it.i === active);
        });
      } else if (L.kind === 'close-sprite' || L.kind === 'close-card') {
        const it = L.items[0], m = mem[it.i], age = shot.age;
        const a = clamp(age / 0.25, 0, 1) * clamp((3.8 - age) / 0.3, 0, 1);
        if (a > 0) {
          const fs = base * 0.034;
          ctx.save(); ctx.translate(-(1 - easeOut(age / 0.35)) * W * 0.1, 0);
          drawTag(ctx, v ? W * 0.07 : W * 0.05, v ? H * 0.705 : H * 0.72, m.name, m.color, fs, a, 'left', s2.level, s2.t, S.visualizer !== false);
          ctx.restore();
        }
      }
    }
    if (st.sub) drawSubs(ctx, W, H, st.sub, S);
    if (st.phase === 'intro') drawIntro(ctx, W, H, A, st);
    if (st.phase === 'outro') drawOutro(ctx, W, H, A, st);
    ctx.restore();
  }

  function sizeFor(format, q) {
    const hi = q !== 720;
    if (format === 'horizontal') return hi ? [1920, 1080] : [1280, 720];
    if (format === 'square') return hi ? [1080, 1080] : [720, 720];
    return hi ? [1080, 1920] : [720, 1280];
  }

  // ---------- Personajes de ejemplo (para probar sin imágenes) ----------
  function drawDemo(ctx, W, H, vr, mouth, blink) {
    const pal = [
      { skin: '#ffa24c', hood: '#2e86de', cheek: '#ff6b6b' },
      { skin: '#b39dff', hood: '#ff5d8f', cheek: '#ff8fb1' },
      { skin: '#4fd1b5', hood: '#ffb703', cheek: '#ff7b7b' },
      { skin: '#ffd25e', hood: '#6c5ce7', cheek: '#ff8a65' }
    ][vr % 4];
    const cx = W / 2, hy = H * 0.42, hr = W * 0.29;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = pal.hood; rrect(ctx, cx - W * 0.36, H * 0.66, W * 0.72, H * 0.5, W * 0.16); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; rrect(ctx, cx - W * 0.1, H * 0.74, W * 0.2, H * 0.12, W * 0.04); ctx.fill();
    ctx.fillStyle = pal.skin; ctx.fillRect(cx - W * 0.08, hy + hr * 0.8, W * 0.16, H * 0.12);
    if (vr % 4 === 1) { ctx.fillStyle = pal.skin; [-1, 1].forEach(s => { ctx.beginPath(); ctx.ellipse(cx + s * hr * 0.55, hy - hr * 0.9, hr * 0.18, hr * 0.32, s * 0.4, 0, TAU); ctx.fill(); }); }
    if (vr % 4 === 0) { ctx.fillStyle = '#3fae6a'; ctx.beginPath(); ctx.ellipse(cx + hr * 0.12, hy - hr * 1.12, hr * 0.14, hr * 0.3, 0.5, 0, TAU); ctx.fill(); ctx.strokeStyle = '#2f8f57'; ctx.lineWidth = W * 0.012; ctx.beginPath(); ctx.moveTo(cx, hy - hr * 0.95); ctx.lineTo(cx + hr * 0.06, hy - hr * 1.1); ctx.stroke(); }
    if (vr % 4 === 2) { ctx.strokeStyle = '#2a9d8f'; ctx.lineWidth = W * 0.014; ctx.beginPath(); ctx.moveTo(cx, hy - hr); ctx.lineTo(cx, hy - hr * 1.3); ctx.stroke(); ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.arc(cx, hy - hr * 1.32, W * 0.03, 0, TAU); ctx.fill(); }
    ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.arc(cx, hy, hr, 0, TAU); ctx.fill();
    const hg = ctx.createRadialGradient(cx - hr * 0.35, hy - hr * 0.45, 0, cx - hr * 0.35, hy - hr * 0.45, hr * 0.7);
    hg.addColorStop(0, 'rgba(255,255,255,0.35)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(cx, hy, hr, 0, TAU); ctx.fill();
    if (vr % 4 === 3) { ctx.fillStyle = '#5a3d2b'; ctx.beginPath(); ctx.arc(cx, hy - hr * 0.2, hr * 1.0, Math.PI * 1.05, Math.PI * 1.95); ctx.closePath(); ctx.fill(); }
    ctx.strokeStyle = '#222'; ctx.lineWidth = W * 0.045; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, hy - hr * 0.05, hr * 1.1, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    ctx.fillStyle = '#2b2b33';
    [-1, 1].forEach(s => { rrect(ctx, cx + s * hr * 1.02 - W * 0.06, hy - H * 0.07, W * 0.12, H * 0.15, W * 0.05); ctx.fill(); });
    ctx.fillStyle = pal.hood; [-1, 1].forEach(s => { rrect(ctx, cx + s * hr * 1.02 - W * 0.035, hy - H * 0.04, W * 0.07, H * 0.09, W * 0.03); ctx.fill(); });
    const ey = hy - hr * 0.08, ex = hr * 0.36;
    if (blink) {
      ctx.strokeStyle = '#2a1d1d'; ctx.lineWidth = W * 0.018;
      [-1, 1].forEach(s => { ctx.beginPath(); ctx.arc(cx + s * ex, ey, hr * 0.13, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke(); });
    } else {
      [-1, 1].forEach(s => {
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(cx + s * ex, ey, hr * 0.17, hr * 0.21, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#2a1d1d'; ctx.beginPath(); ctx.arc(cx + s * ex + hr * 0.03, ey + hr * 0.03, hr * 0.1, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx + s * ex + hr * 0.07, ey - hr * 0.02, hr * 0.035, 0, TAU); ctx.fill();
      });
    }
    ctx.fillStyle = pal.cheek + '99';
    [-1, 1].forEach(s => { ctx.beginPath(); ctx.ellipse(cx + s * hr * 0.6, hy + hr * 0.22, hr * 0.13, hr * 0.08, 0, 0, TAU); ctx.fill(); });
    const my = hy + hr * 0.42;
    ctx.lineCap = 'round';
    if (mouth === 'closed') {
      ctx.strokeStyle = '#3a1d1d'; ctx.lineWidth = W * 0.016;
      ctx.beginPath(); ctx.arc(cx, my - hr * 0.12, hr * 0.2, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    } else {
      const rx = mouth === 'open' ? hr * 0.22 : hr * 0.17, ry = mouth === 'open' ? hr * 0.2 : hr * 0.1;
      ctx.fillStyle = '#5b1f2a'; ctx.beginPath(); ctx.ellipse(cx, my, rx, ry, 0, 0, TAU); ctx.fill();
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, my, rx, ry, 0, 0, TAU); ctx.clip();
      ctx.fillStyle = '#ff7b8a'; ctx.beginPath(); ctx.ellipse(cx, my + ry * 0.8, rx * 0.7, ry * 0.6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillRect(cx - rx, my - ry, rx * 2, ry * 0.32);
      ctx.restore();
    }
  }
  async function makeDemo(vr) {
    const W = 600, H = 720, out = {};
    for (const [k, mo, bl] of [['closed', 'closed', false], ['half', 'half', false], ['open', 'open', false], ['blink', 'closed', true]]) {
      const c = newCanvas(W, H), ctx = c.getContext('2d');
      drawDemo(ctx, W, H, vr, mo, bl);
      out[k] = await new Promise(r => c.toBlob(r, 'image/png'));
    }
    return out;
  }

  return { prepare, render, sizeFor, makeDemo, layout, drawCover, rrect, FONT };
})();
