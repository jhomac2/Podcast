'use strict';
// Núcleo: utilidades, análisis de voz, línea de tiempo, cámaras, subtítulos, efectos y mezcla de audio.
window.PA = window.PA || {};
(function (PA) {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------- Utilidades ----------
  PA.util = {
    clamp,
    fmt(t) {
      t = Math.max(0, t || 0);
      const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
      return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
    },
    fmt1(t) {
      t = Math.max(0, t || 0);
      const m = Math.floor(t / 60), s = (t % 60).toFixed(1);
      return m + ':' + (s.length < 4 ? '0' + s : s);
    },
    srtTime(t) {
      const ms = Math.max(0, Math.round(t * 1000));
      const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
      const s = Math.floor((ms % 60000) / 1000), r = ms % 1000;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
    },
    uid: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    safeName(s) {
      return (s || 'podcast').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-').toLowerCase() || 'podcast';
    },
    download(blob, name) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 120000);
    },
    lower: (a, x, key) => { // primer índice con a[i][key] > x
      let lo = 0, hi = a.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid][key] <= x) lo = mid + 1; else hi = mid; }
      return lo;
    }
  };

  // ---------- Análisis de la voz (volumen cada 10 ms) ----------
  PA.computeEnvelope = function (pcm, sr) {
    const hop = Math.max(1, Math.round(sr / 100));
    const n = Math.ceil(pcm.length / hop);
    const db = new Float32Array(n);
    for (let f = 0; f < n; f++) {
      const a = f * hop, b = Math.min(pcm.length, a + hop);
      let s = 0;
      for (let i = a; i < b; i++) { const v = pcm[i]; s += v * v; }
      db[f] = 10 * Math.log10(s / Math.max(1, b - a) / 1073741824 + 1e-10);
    }
    const sorted = Float32Array.from(db).sort();
    const pct = p => (n ? sorted[Math.min(n - 1, Math.floor(p * (n - 1)))] : -90);
    let floor = pct(0.12), peak = pct(0.985);
    if (peak - floor < 15) floor = peak - 15;
    floor = Math.max(floor, -88);
    const lo = floor + 6, span = Math.max(8, peak - lo);
    const level = new Float32Array(n), speech = new Uint8Array(n);
    let prev = 0;
    const thr = lo + span * 0.1;
    for (let f = 0; f < n; f++) {
      const raw = Math.pow(clamp((db[f] - lo) / span, 0, 1), 0.85);
      prev += (raw - prev) * (raw > prev ? 0.65 : 0.3);
      level[f] = prev;
      speech[f] = db[f] > thr ? 1 : 0;
    }
    // Rellenar huecos cortos (< 0.25 s) y quitar ruiditos (< 0.08 s)
    const fill = (val, maxLen) => {
      let f = 0;
      while (f < n) {
        if (speech[f] === val) { f++; continue; }
        let e = f; while (e < n && speech[e] !== val) e++;
        if (e - f < maxLen && f > 0 && e < n) for (let k = f; k < e; k++) speech[k] = val;
        f = e;
      }
    };
    fill(1, 25);
    fill(0, 8);
    return { fps: 100, hop, n, level, speech, floor, peak };
  };

  PA.speechGain = function (pcm, env) {
    let s = 0, c = 0;
    for (let f = 0; f < env.n; f += 2) {
      if (!env.speech[f]) continue;
      const a = f * env.hop, b = Math.min(pcm.length, a + env.hop);
      for (let i = a; i < b; i += 2) { const v = pcm[i] / 32768; s += v * v; c++; }
    }
    if (!c) return 1;
    const rms = Math.sqrt(s / c);
    return clamp(0.11 / Math.max(rms, 1e-4), 0.6, 9);
  };

  // ---------- Línea de tiempo (qué partes se quedan) ----------
  // Todo en muestras. segs: [{sS,sE,oS,oE}] (s = grabación original, o = video final)
  PA.buildTimeline = function (o) {
    const sr = o.sr, srcLen = o.srcLen;
    let a = 0, b = srcLen;
    if (o.range) {
      a = clamp(Math.round(o.range[0] * sr), 0, srcLen);
      b = clamp(Math.round(o.range[1] * sr), a, srcLen);
    }
    const rem = [];
    (o.cuts || []).forEach(c => {
      const s0 = Math.round(Math.min(c.s, c.e) * sr), s1 = Math.round(Math.max(c.s, c.e) * sr);
      if (s1 > s0) rem.push([s0, s1]);
    });
    if (o.cutSilences && o.env) {
      const env = o.env, hop = env.hop;
      const minF = Math.max(30, Math.round((o.silenceMax || 1.2) * 100));
      const keepF = Math.round((o.silenceKeep || 0.45) * 100);
      let run = -1;
      for (let f = 0; f <= env.n; f++) {
        const sil = f < env.n && !env.speech[f];
        if (sil) { if (run < 0) run = f; continue; }
        if (run >= 0 && f - run > minF) {
          if (run === 0) rem.push([0, (f - keepF / 2) * hop]);
          else if (f >= env.n) rem.push([(run + keepF / 2) * hop, srcLen]);
          else rem.push([(run + keepF / 2) * hop, (f - keepF / 2) * hop]);
        }
        run = -1;
      }
    }
    rem.sort((x, y) => x[0] - y[0]);
    const merged = [];
    rem.forEach(r => {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([Math.round(r[0]), Math.round(r[1])]);
    });
    const segs = [];
    let cur = a;
    const minLen = Math.round(0.04 * sr);
    for (const r of merged) {
      if (r[1] <= cur) continue;
      if (r[0] >= b) break;
      if (r[0] > cur && r[0] - cur >= minLen) segs.push({ sS: cur, sE: Math.min(r[0], b) });
      cur = Math.max(cur, r[1]);
      if (cur >= b) break;
    }
    if (b - cur >= minLen) segs.push({ sS: cur, sE: b });
    const introS = Math.round((o.intro || 0) * sr);
    let p = introS;
    segs.forEach(sg => { sg.oS = p; sg.oE = p + (sg.sE - sg.sS); p = sg.oE; });
    const contentEnd = p;
    const totalS = contentEnd + Math.round((o.outro || 0) * sr);
    return {
      sr, segs, introS, contentEnd, totalS,
      intro: o.intro || 0, outro: o.outro || 0,
      dur: totalS / sr, contentDur: (contentEnd - introS) / sr,
      userCuts: (o.cuts || []).map(c => [Math.min(c.s, c.e), Math.max(c.s, c.e)])
    };
  };

  PA.outToSrc = function (tl, oS) { // muestra de salida -> muestra original (o -1)
    const segs = tl.segs;
    let lo = 0, hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, sg = segs[mid];
      if (oS < sg.oS) hi = mid - 1;
      else if (oS >= sg.oE) lo = mid + 1;
      else return sg.sS + (oS - sg.oS);
    }
    return -1;
  };

  PA.srcToOut = function (tl, sS) { // muestra original -> {o, inside}
    const segs = tl.segs;
    let lo = 0, hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, sg = segs[mid];
      if (sS < sg.sS) hi = mid - 1;
      else if (sS >= sg.sE) lo = mid + 1;
      else return { o: sg.oS + (sS - sg.sS), inside: true };
    }
    const nxt = segs[lo];
    return { o: nxt ? nxt.oS : tl.contentEnd, inside: false };
  };

  PA.inUserCut = (tl, t) => tl.userCuts.some(c => t >= c[0] && t < c[1]);

  // ---------- Turnos en el video final ----------
  PA.sortTurns = function (turns, n) {
    const t = (turns || []).filter(x => x && isFinite(x.t)).map(x => ({ t: x.t, m: clamp(x.m | 0, 0, Math.max(0, n - 1)) }));
    t.sort((a, b) => a.t - b.t);
    if (!t.length || t[0].t > 0) t.unshift({ t: 0, m: t.length ? t[0].m : 0 });
    return t;
  };
  PA.turnAt = function (turns, s) {
    let lo = 0, hi = turns.length - 1, ans = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (turns[mid].t <= s) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return turns.length ? turns[ans].m : 0;
  };
  PA.turnsToOut = function (tl, turns) {
    const sr = tl.sr, iv = [];
    for (const sg of tl.segs) {
      const s0 = sg.sS / sr, s1 = sg.sE / sr;
      let m = PA.turnAt(turns, s0), start = s0;
      for (const tr of turns) {
        if (tr.t <= s0 || tr.t >= s1) continue;
        if (tr.m !== m) { iv.push({ s0: start, s1: tr.t, m, sg }); start = tr.t; m = tr.m; }
      }
      iv.push({ s0: start, s1, m, sg });
    }
    const out = [];
    iv.forEach(x => {
      const o0 = (x.sg.oS + (x.s0 * sr - x.sg.sS)) / sr, o1 = (x.sg.oS + (x.s1 * sr - x.sg.sS)) / sr;
      const last = out[out.length - 1];
      if (last && last.m === x.m && Math.abs(last.o1 - o0) < 0.02) last.o1 = o1;
      else out.push({ o0, o1, m: x.m });
    });
    return out;
  };

  // ---------- Cámaras automáticas ----------
  function overlayShot(shots, a, b, sh) {
    const out = [];
    shots.forEach(x => {
      if (x.o1 <= a || x.o0 >= b) { out.push(x); return; }
      if (x.o0 < a) out.push(Object.assign({}, x, { o1: a }));
      if (x.o1 > b) out.push(Object.assign({}, x, { o0: b }));
    });
    out.push(Object.assign({}, sh, { o0: a, o1: b }));
    out.sort((p, q) => p.o0 - q.o0);
    return out;
  }
  PA.planShots = function (tl, turnIv, reacts, mode, n) {
    const sr = tl.sr, c0 = tl.introS / sr, c1 = tl.contentEnd / sr, end = tl.totalS / sr;
    let shots = [];
    const wide = (o0, o1) => ({ o0, o1, type: 'wide', member: -1 });
    const close = (o0, o1, m) => ({ o0, o1, type: 'close', member: m });
    if (c1 <= c0) shots.push(wide(c0, c1));
    else if (mode === 'wide') shots.push(wide(c0, c1));
    else if (n <= 1) {
      if (mode === 'speaker') shots.push(close(c0, c1, 0));
      else {
        let t = c0, k = 0;
        while (t < c1) { const len = k % 2 ? 4 : 8; const e = Math.min(c1, t + len); shots.push(k % 2 ? close(t, e, 0) : wide(t, e)); t = e; k++; }
      }
    } else {
      const iv = [];
      turnIv.forEach(x => {
        const last = iv[iv.length - 1];
        if (last && (x.o1 - x.o0 < 1.2 || last.m === x.m)) last.o1 = x.o1;
        else iv.push(Object.assign({}, x));
      });
      iv.forEach((x, k) => {
        let a = x.o0; const b = x.o1;
        if (mode === 'speaker') { shots.push(close(a, b, x.m)); return; }
        if (k === 0) { const e = Math.min(b, a + 3); shots.push(wide(a, e)); a = e; }
        let t = a, closeLen = 7 + (k % 3);
        while (t < b - 0.01) {
          const ce = Math.min(b, t + closeLen);
          shots.push(close(t, ce, x.m)); t = ce;
          if (b - t > 5) { shots.push(wide(t, t + 2.5)); t += 2.5; }
          else if (t < b) { shots.push(close(t, b, x.m)); t = b; }
        }
      });
      if (mode === 'auto') (reacts || []).forEach(r => {
        if (['risas', 'aplausos', 'sorpresa', 'tambor', 'fallo'].includes(r.id) && r.o >= c0 && r.o < c1)
          shots = overlayShot(shots, r.o, Math.min(c1, r.o + 2.2), wide(0, 0));
      });
    }
    if (c0 > 0) shots.unshift(wide(0, c0));
    if (end > c1) shots.push(wide(c1, end));
    if (!shots.length) shots.push(wide(0, end || 1));
    // juntar iguales y quitar tomas muy cortas
    const out = [];
    shots.sort((p, q) => p.o0 - q.o0).forEach(s => {
      if (s.o1 - s.o0 <= 0.001) return;
      const last = out[out.length - 1];
      if (last && last.type === s.type && last.member === s.member) { last.o1 = Math.max(last.o1, s.o1); return; }
      if (last && s.o1 - s.o0 < 0.6 && s.o0 >= c0) { last.o1 = s.o1; return; }
      out.push(Object.assign({}, s));
    });
    for (let i = 1; i < out.length; i++) out[i].o0 = out[i - 1].o1;
    return out;
  };

  // ---------- Subtítulos ----------
  PA.buildCues = function (subs, maxWords, keep) {
    const cues = [];
    (subs || []).slice().sort((a, b) => a.s - b.s).forEach(ph => {
      const words = String(ph.text || '').trim().split(/\s+/).filter(Boolean);
      if (!words.length) return;
      const s = ph.s, e = Math.max(ph.e, ph.s + 0.25);
      const wts = words.map(w => w.length + 1.5), tot = wts.reduce((x, y) => x + y, 0);
      let t = s;
      const ws = words.map((w, i) => { const d = (e - s) * wts[i] / tot; const o = { w, s: t, e: t + d }; t += d; return o; })
        .filter(w => !keep || keep((w.s + w.e) / 2));
      let cur = [];
      ws.forEach((w, i) => {
        cur.push(w);
        const punct = /[.!?;:,]$/.test(w.w);
        if (cur.length >= maxWords || (punct && cur.length >= 3) || i === ws.length - 1) {
          cues.push({ s: cur[0].s, e: cur[cur.length - 1].e, words: cur });
          cur = [];
        }
      });
    });
    cues.sort((a, b) => a.s - b.s);
    for (let i = 0; i < cues.length; i++) {
      const nx = cues[i + 1];
      cues[i].hold = Math.min(cues[i].e + 0.6, nx ? nx.s : cues[i].e + 0.6);
    }
    return cues;
  };
  PA.cueAt = function (cues, t) {
    let lo = 0, hi = cues.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (cues[mid].s <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    if (ans < 0) return null;
    const c = cues[ans];
    if (t > c.hold) return null;
    let hi2 = 0;
    for (let i = 0; i < c.words.length; i++) if (c.words[i].s <= t) hi2 = i;
    return { words: c.words.map(w => w.w), hi: t > c.e ? -1 : hi2, age: t - c.s };
  };
  // Ajusta los tiempos de las frases al inicio/fin real de la voz
  PA.refineSubs = function (subs, env) {
    if (!env) return subs;
    const sp = env.speech, n = env.n;
    const isSp = f => f >= 0 && f < n && sp[f];
    subs.sort((a, b) => a.s - b.s);
    subs.forEach((ph, k) => {
      if (!ph.raw) return;
      let f = Math.round(ph.s * 100);
      const minF = Math.max(0, f - 150), maxF = Math.min(n - 1, f + 30);
      let best = -1;
      for (let g = Math.min(maxF, n - 1); g >= minF; g--) if (isSp(g) && !isSp(g - 1)) { best = g; if (g <= f) break; }
      if (best >= 0) ph.s = best / 100;
      let e = Math.round(ph.e * 100), bestE = -1;
      for (let g = Math.max(0, e - 80); g <= Math.min(n - 1, e + 50); g++) if (isSp(g) && !isSp(g + 1)) { bestE = g; if (g >= e) break; }
      if (bestE >= 0 && bestE / 100 > ph.s + 0.2) ph.e = bestE / 100 + 0.05;
      const prev = subs[k - 1];
      if (prev && ph.s < prev.e) ph.s = prev.e;
      if (ph.e < ph.s + 0.3) ph.e = ph.s + 0.3;
      ph.raw = false;
    });
    return subs;
  };
  PA.makeSRT = function (cues, tl) {
    const sr = tl.sr, lines = [];
    let k = 1;
    cues.forEach(c => {
      const words = c.words.filter(w => !PA.inUserCut(tl, (w.s + w.e) / 2));
      if (!words.length) return;
      const a = PA.srcToOut(tl, Math.round(words[0].s * sr)).o / sr;
      const b = PA.srcToOut(tl, Math.round(words[words.length - 1].e * sr)).o / sr;
      if (b - a < 0.15) return;
      lines.push(`${k++}\n${PA.util.srtTime(a)} --> ${PA.util.srtTime(b)}\n${words.map(w => w.w).join(' ')}\n`);
    });
    return lines.join('\n');
  };

  // ---------- Efectos de sonido (hechos con código, funcionan sin internet) ----------
  PA.SFX_LIST = [
    { id: 'aplausos', label: 'Aplausos', emoji: '👏', key: 'a' },
    { id: 'risas', label: 'Risas', emoji: '😂', key: 'r' },
    { id: 'tambor', label: 'Ba-dum-tss', emoji: '🥁', key: 't' },
    { id: 'sorpresa', label: 'Sorpresa', emoji: '😮', key: 's' },
    { id: 'grillos', label: 'Grillos', emoji: '🦗', key: 'g' },
    { id: 'correcto', label: 'Correcto', emoji: '✅', key: 'c' },
    { id: 'fallo', label: 'Fallo', emoji: '🎺', key: 'f' }
  ];
  function lcg(seed) { let s = (seed * 9301 + 49297) >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function noiseBuf(oc, dur, seed) {
    const n = Math.ceil(dur * oc.sampleRate), b = oc.createBuffer(1, n, oc.sampleRate), d = b.getChannelData(0), r = lcg(seed);
    for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
    return b;
  }
  function envGain(oc, t, a, peak, d) {
    const g = oc.createGain();
    g.gain.setValueAtTime(0.0001, 0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    return g;
  }
  function bell(oc, out, t, f, dur, vol) {
    [[1, 1], [2.01, 0.45], [2.76, 0.3], [5.4, 0.12]].forEach(([r, a]) => {
      const o = oc.createOscillator(); o.type = 'sine'; o.frequency.value = f * r;
      const g = envGain(oc, t, 0.004, vol * a, dur / Math.sqrt(r));
      o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
    });
  }
  const SYNTH = {
    aplausos: [2.7, oc => {
      const out = oc.createGain(); out.gain.setValueAtTime(1, 0); out.gain.setValueAtTime(1, 1.7); out.gain.linearRampToValueAtTime(0, 2.6); out.connect(oc.destination);
      const nb = noiseBuf(oc, 2.8, 7), r = lcg(3);
      for (let k = 0; k < 120; k++) {
        const t = Math.pow(r(), 1.25) * 2.3;
        const src = oc.createBufferSource(); src.buffer = nb;
        const bp = oc.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800 + r() * 1900; bp.Q.value = 0.8;
        const g = envGain(oc, t, 0.002, 0.35 + r() * 0.45, 0.05 + r() * 0.05);
        const p = oc.createStereoPanner(); p.pan.value = r() * 1.6 - 0.8;
        src.connect(bp).connect(g).connect(p).connect(out); src.start(t, r() * 2.5, 0.14);
      }
    }],
    risas: [1.9, oc => {
      const out = oc.createGain(); out.gain.value = 2.2; out.connect(oc.destination);
      const voice = (t0, f0, pan, n, seed) => {
        const r = lcg(seed);
        const p = oc.createStereoPanner(); p.pan.value = pan; p.connect(out);
        const f1 = oc.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 780 + r() * 80; f1.Q.value = 3.5;
        const f2 = oc.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1220 + r() * 120; f2.Q.value = 4.5;
        const f3 = oc.createBiquadFilter(); f3.type = 'bandpass'; f3.frequency.value = 2600; f3.Q.value = 5;
        f1.connect(p); f2.connect(p); f3.connect(p);
        const nb = noiseBuf(oc, 0.2, seed * 13 + 5);
        for (let k = 0; k < n; k++) {
          const t = t0 + k * 0.185 * (0.94 + r() * 0.12);
          const f = f0 * (1 - k * 0.03) * (0.96 + r() * 0.08);
          const o = oc.createOscillator(); o.type = 'sawtooth';
          o.frequency.setValueAtTime(f * 1.1, t); o.frequency.exponentialRampToValueAtTime(f * 0.88, t + 0.13);
          const g = envGain(oc, t + 0.03, 0.02, 0.5, 0.11);
          o.connect(g); g.connect(f1); g.connect(f2); g.connect(f3);
          o.start(t); o.stop(t + 0.2);
          const ns = oc.createBufferSource(); ns.buffer = nb;
          const hp = oc.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400;
          const gn = envGain(oc, t, 0.01, 0.08, 0.05);
          ns.connect(hp).connect(gn).connect(p); ns.start(t);
        }
      };
      voice(0, 290, -0.35, 7, 1); voice(0.08, 205, 0.4, 7, 2); voice(0.14, 360, 0.05, 6, 3);
    }],
    tambor: [1.95, oc => {
      const out = oc.createGain(); out.connect(oc.destination);
      const tom = (t, f0, f1, d, seed) => {
        const o = oc.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d);
        const g = envGain(oc, t, 0.004, 0.9, d); o.connect(g).connect(out); o.start(t); o.stop(t + d + 0.05);
        const s = oc.createBufferSource(); s.buffer = noiseBuf(oc, 0.12, seed);
        const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2500;
        const g2 = envGain(oc, t, 0.002, 0.3, 0.05); s.connect(lp).connect(g2).connect(out); s.start(t);
      };
      tom(0, 210, 115, 0.28, 11); tom(0.22, 160, 88, 0.33, 12);
      const t = 0.48;
      const s = oc.createBufferSource(); s.buffer = noiseBuf(oc, 1.5, 9);
      const hp = oc.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6500;
      const g = envGain(oc, t, 0.003, 0.45, 1.3); s.connect(hp).connect(g).connect(out); s.start(t);
      const hp2 = oc.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 7000;
      const g3 = envGain(oc, t, 0.003, 0.12, 1.0); hp2.connect(g3).connect(out);
      [263, 400, 421, 474, 587, 845].forEach(f => { const o = oc.createOscillator(); o.type = 'square'; o.frequency.value = f * 2; o.connect(hp2); o.start(t); o.stop(t + 1.1); });
    }],
    sorpresa: [0.95, oc => {
      const out = oc.createGain(); out.connect(oc.destination);
      const o = oc.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(420, 0); o.frequency.exponentialRampToValueAtTime(1500, 0.42);
      const lfo = oc.createOscillator(); lfo.frequency.value = 9; const lg = oc.createGain(); lg.gain.value = 25; lfo.connect(lg).connect(o.frequency);
      const g = oc.createGain(); g.gain.setValueAtTime(0.0001, 0); g.gain.exponentialRampToValueAtTime(0.45, 0.05); g.gain.setValueAtTime(0.45, 0.38); g.gain.exponentialRampToValueAtTime(0.0001, 0.6);
      o.connect(g).connect(out); o.start(0); o.stop(0.65); lfo.start(0); lfo.stop(0.65);
      [0.5, 0.58, 0.66].forEach((t, k) => bell(oc, out, t, 2093 * (1 + k * 0.25), 0.25, 0.18));
    }],
    grillos: [2.8, oc => {
      const crick = (t0, f, pan) => {
        const o = oc.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const g = oc.createGain(); g.gain.setValueAtTime(0, 0);
        const p = oc.createStereoPanner(); p.pan.value = pan;
        o.connect(g).connect(p).connect(oc.destination);
        for (let c = 0; c < 4; c++) {
          const tc = t0 + c * 0.6;
          for (let k = 0; k < 4; k++) {
            const t = tc + k * 0.055;
            g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.2, t + 0.008); g.gain.linearRampToValueAtTime(0, t + 0.035);
          }
        }
        o.start(t0); o.stop(t0 + 2.5);
      };
      crick(0, 4400, -0.5); crick(0.3, 4750, 0.5);
    }],
    correcto: [1.2, oc => {
      const out = oc.createGain(); out.connect(oc.destination);
      bell(oc, out, 0, 1046.5, 0.8, 0.3); bell(oc, out, 0.13, 1568, 1.0, 0.3);
    }],
    fallo: [2.2, oc => {
      [[0, 293.7, 0.32], [0.34, 277.2, 0.32], [0.68, 261.6, 0.32], [1.02, 246.9, 1.05]].forEach(([t, f, d], k) => {
        const o = oc.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t);
        if (k === 3) { const l = oc.createOscillator(); l.frequency.value = 6; const lg = oc.createGain(); lg.gain.value = 7; l.connect(lg).connect(o.frequency); l.start(t + 0.2); l.stop(t + d); }
        const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 950; lp.Q.value = 2;
        const g = oc.createGain(); g.gain.setValueAtTime(0.0001, 0); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 0.04);
        g.gain.setValueAtTime(0.32, t + d - 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(lp).connect(g).connect(oc.destination); o.start(t); o.stop(t + d + 0.02);
      });
    }],
    whoosh: [1.1, oc => {
      const s = oc.createBufferSource(); s.buffer = noiseBuf(oc, 1.1, 21);
      const bp = oc.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.3;
      bp.frequency.setValueAtTime(300, 0); bp.frequency.exponentialRampToValueAtTime(2600, 0.5); bp.frequency.exponentialRampToValueAtTime(500, 1.0);
      const g = oc.createGain(); g.gain.setValueAtTime(0.0001, 0); g.gain.exponentialRampToValueAtTime(0.7, 0.45); g.gain.exponentialRampToValueAtTime(0.0001, 1.05);
      const p = oc.createStereoPanner(); p.pan.setValueAtTime(-0.7, 0); p.pan.linearRampToValueAtTime(0.7, 1.0);
      s.connect(bp).connect(g).connect(p).connect(oc.destination); s.start(0);
    }]
  };
  const sfxCache = new Map();
  PA.SFX = {
    get(id, sr) {
      const key = id + '@' + sr;
      if (!sfxCache.has(key)) {
        const def = SYNTH[id];
        if (!def) return Promise.resolve(null);
        const oc = new OfflineAudioContext(2, Math.ceil(def[0] * sr), sr);
        def[1](oc);
        sfxCache.set(key, oc.startRendering().then(b => ({ L: b.getChannelData(0), R: b.getChannelData(1) })));
      }
      return sfxCache.get(key);
    },
    async load(project, sr) { // devuelve {id: {L,R}} con los efectos propios del usuario si los subió
      const out = {};
      const ids = PA.SFX_LIST.map(x => x.id).concat(['whoosh']);
      for (const id of ids) {
        const custom = project.sfxCustom && project.sfxCustom[id];
        if (custom) { try { out[id] = await PA.decodeAudio(custom, sr); continue; } catch (e) { console.warn('efecto propio no se pudo leer', id, e); } }
        out[id] = await PA.SFX.get(id, sr);
      }
      return out;
    }
  };

  PA.decodeAudio = async function (blob, sr) {
    const ab = await blob.arrayBuffer();
    const oc = new OfflineAudioContext(2, 1, sr);
    const buf = await oc.decodeAudioData(ab);
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    return { L, R };
  };

  // ---------- Mezclador (voz limpia + música + efectos) ----------
  class Mixer {
    constructor(o) {
      Object.assign(this, o); // pcm, sr, tl, env, gain, clean, music, musicVol, sfx:[{oS,L,R}]
      this.sfx = (this.sfx || []).slice().sort((a, b) => a.oS - b.oS);
      this.maxSfx = this.sfx.reduce((m, e) => Math.max(m, e.L.length), 0);
      const sr = this.sr, w0 = 2 * Math.PI * 85 / sr, cs = Math.cos(w0), al = Math.sin(w0) / (2 * 0.7071);
      const a0 = 1 + al;
      this.hb = [(1 + cs) / 2 / a0, -(1 + cs) / a0, (1 + cs) / 2 / a0, -2 * cs / a0, (1 - al) / a0];
      this.att = Math.exp(-1 / (0.004 * sr));
      this.rel = Math.exp(-1 / (0.15 * sr));
      this.duckK = 1 - Math.exp(-1 / (0.25 * sr));
      this.reset(0);
    }
    reset(pos) {
      this.next = pos; this.x1 = this.x2 = this.y1 = this.y2 = 0; this.ce = 0; this.cg = 1; this.duck = 1;
      const segs = this.tl.segs; let i = 0;
      while (i < segs.length && segs[i].oE <= pos) i++;
      this.si = i;
    }
    read(pos, n, L, R) {
      if (pos !== this.next) this.reset(pos);
      const { pcm, sr, tl } = this;
      const segs = tl.segs, fadeN = Math.round(sr * 0.006);
      const env = this.env, hop = env ? env.hop : 480, sp = env ? env.speech : null;
      const mus = this.music, mL = mus && mus.L, mR = mus && mus.R, mLen = mus ? mL.length : 0;
      const total = tl.totalS, introS = tl.introS, cEnd = tl.contentEnd;
      const hb = this.hb, clean = this.clean, gain = this.gain || 1;
      for (let i = 0; i < n; i++) {
        const p = pos + i;
        if (p >= total) { L[i] = 0; R[i] = 0; continue; }
        let v = 0, talking = 0;
        while (this.si < segs.length && p >= segs[this.si].oE) this.si++;
        const sg = segs[this.si];
        if (sg && p >= sg.oS) {
          const k = p - sg.oS, si = sg.sS + k;
          v = pcm[si] / 32768;
          const dEdge = Math.min(k, sg.oE - 1 - p);
          if (dEdge < fadeN) v *= dEdge / fadeN;
          if (sp) talking = sp[(si / hop) | 0] || 0;
        }
        if (clean) {
          const y = hb[0] * v + hb[1] * this.x1 + hb[2] * this.x2 - hb[3] * this.y1 - hb[4] * this.y2;
          this.x2 = this.x1; this.x1 = v; this.y2 = this.y1; this.y1 = y;
          v = y * gain;
          const a = v < 0 ? -v : v;
          this.ce = a > this.ce ? this.att * this.ce + (1 - this.att) * a : this.rel * this.ce + (1 - this.rel) * a;
          if ((i & 15) === 0) this.cg = this.ce > 0.22 ? Math.pow(0.22 / this.ce, 0.6) : 1;
          v *= this.cg * 1.3;
        } else v *= gain;
        let l = v, r = v;
        if (mLen) {
          const target = (p >= introS && p < cEnd && talking) ? 0.28 : 1;
          this.duck += (target - this.duck) * this.duckK;
          let g = this.musicVol * this.duck;
          const fi = p / (sr * 1.5); if (fi < 1) g *= fi;
          const fo = (total - p) / (sr * 2.5); if (fo < 1) g *= fo;
          const mi = p % mLen; l += mL[mi] * g; r += mR[mi] * g;
        }
        L[i] = l; R[i] = r;
      }
      // efectos
      const ev = this.sfx, end = pos + n;
      if (ev.length) {
        let lo = 0, hi = ev.length, from = pos - this.maxSfx;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (ev[mid].oS < from) lo = mid + 1; else hi = mid; }
        for (let k = lo; k < ev.length && ev[k].oS < end; k++) {
          const e = ev[k], len = e.L.length, vol = e.vol || 0.85;
          const a = Math.max(pos, e.oS), b = Math.min(end, e.oS + len);
          for (let p = a; p < b; p++) { const j = p - e.oS; L[p - pos] += e.L[j] * vol; R[p - pos] += e.R[j] * vol; }
        }
      }
      for (let i = 0; i < n; i++) {
        let x = L[i];
        if (x > 0.89) x = 0.89 + 0.1 * Math.tanh((x - 0.89) / 0.1); else if (x < -0.89) x = -0.89 - 0.1 * Math.tanh((-x - 0.89) / 0.1);
        L[i] = x; x = R[i];
        if (x > 0.89) x = 0.89 + 0.1 * Math.tanh((x - 0.89) / 0.1); else if (x < -0.89) x = -0.89 - 0.1 * Math.tanh((-x - 0.89) / 0.1);
        R[i] = x;
      }
      this.next = end;
    }
  }
  PA.Mixer = Mixer;

  // ---------- Composición: todo lo que hace falta para dibujar y sonar el video ----------
  PA.Comp = {
    build(o) { // {project, source, range, format, intro, outro}
      const p = o.project, st = p.settings, src = o.source, sr = src.sr, n = p.members.length;
      const tl = PA.buildTimeline({
        sr, srcLen: src.pcm.length, env: src.env, cuts: p.cuts,
        cutSilences: st.cutSilences, silenceMax: st.silenceMax, silenceKeep: 0.45,
        range: o.range, intro: o.intro, outro: o.outro
      });
      const turns = PA.sortTurns(p.turns, n);
      const turnIv = PA.turnsToOut(tl, turns);
      const sfxOut = [];
      (p.sfx || []).forEach(e => {
        const sS = Math.round(e.t * sr);
        if (o.range && (e.t < o.range[0] || e.t > o.range[1])) return;
        if (PA.inUserCut(tl, e.t)) return;
        const r = PA.srcToOut(tl, sS);
        sfxOut.push({ id: e.id, o: r.o / sr });
      });
      if (o.intro > 0) sfxOut.push({ id: 'whoosh', o: 0.1, silentReact: true });
      sfxOut.sort((a, b) => a.o - b.o);
      const shots = PA.planShots(tl, turnIv, sfxOut, st.camera || 'auto', n);
      const fmt = o.format || p.format;
      const cues = PA.buildCues(p.subs, fmt === 'vertical' ? 5 : 7, t => !PA.inUserCut(tl, t));
      const comp = { project: p, source: src, tl, turns, turnIv, sfxOut, shots, cues, format: fmt, range: o.range };
      comp.state = PA.Comp.state.bind(null, comp);
      return comp;
    },
    state(c, o, opts) {
      const tl = c.tl, sr = tl.sr, env = c.source.env;
      const c0 = tl.introS / sr, c1 = tl.contentEnd / sr;
      let phase = 'content', phaseP = 0, phaseAge = 0, s;
      if (o < c0) { phase = 'intro'; phaseAge = o; phaseP = o / Math.max(0.01, c0); s = tl.segs.length ? tl.segs[0].sS / sr : 0; }
      else if (o >= c1) { phase = 'outro'; phaseAge = o - c1; phaseP = (o - c1) / Math.max(0.01, tl.outro); s = tl.segs.length ? tl.segs[tl.segs.length - 1].sE / sr : 0; }
      else { const x = PA.outToSrc(tl, Math.round(o * sr)); s = x >= 0 ? x / sr : 0; }
      const level = phase === 'content' && env ? (env.level[Math.floor(s * 100)] || 0) : 0;
      const active = PA.turnAt(c.turns, s);
      const shots = c.shots;
      let lo = 0, hi = shots.length - 1, k = 0;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (shots[mid].o0 <= o) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      const sh = shots[k] || { type: 'wide', member: -1, o0: 0, o1: 1 };
      const reacts = [];
      for (const e of c.sfxOut) { const age = o - e.o; if (age >= 0 && age < 2.2 && !e.silentReact) reacts.push({ id: e.id, age }); }
      const showSubs = c.project.settings.subs && !(opts && opts.noSubs);
      const sub = showSubs && phase === 'content' ? PA.cueAt(c.cues, s) : null;
      return {
        t: o, src: s, phase, phaseP, phaseAge, level, active,
        shot: { type: sh.type, member: sh.member, age: o - sh.o0, dur: sh.o1 - sh.o0 },
        reacts, sub
      };
    },
    async mixer(c) {
      const p = c.project, src = c.source, sr = src.sr;
      if (!src.sfxBufs || src.sfxKey !== JSON.stringify(Object.keys(p.sfxCustom || {}).filter(k => p.sfxCustom[k]))) {
        src.sfxBufs = await PA.SFX.load(p, sr);
        src.sfxKey = JSON.stringify(Object.keys(p.sfxCustom || {}).filter(k => p.sfxCustom[k]));
      }
      if (p.music && src.musicBlob !== p.music) {
        try { src.musicBuf = await PA.decodeAudio(p.music, sr); } catch (e) { console.warn('música no se pudo leer', e); src.musicBuf = null; }
        src.musicBlob = p.music;
      }
      if (!p.music) src.musicBuf = null;
      if (src.gainFor !== src.pcm.length) { src.gain = PA.speechGain(src.pcm, src.env); src.gainFor = src.pcm.length; }
      const sfx = c.sfxOut.map(e => { const b = src.sfxBufs[e.id]; return b ? { oS: Math.round(e.o * sr), L: b.L, R: b.R, vol: e.id === 'whoosh' ? 0.6 : 0.85 } : null; }).filter(Boolean);
      return new Mixer({
        pcm: src.pcm, sr, tl: c.tl, env: src.env,
        clean: p.settings.cleanVoice !== false, gain: p.settings.cleanVoice !== false ? src.gain : 1,
        music: src.musicBuf, musicVol: p.musicVol == null ? 0.12 : p.musicVol, sfx
      });
    }
  };

  // ---------- Reproductor de vista previa ----------
  class Player {
    constructor() { this.ctx = null; this.playing = false; this.s0 = 0; }
    async play(mixer, startSec) {
      this.stop();
      const sr = mixer.sr;
      if (!this.ctx || this.ctx.sampleRate !== sr) {
        if (this.ctx) try { this.ctx.close(); } catch (e) { }
        try { this.ctx = new AudioContext({ sampleRate: sr, latencyHint: 'playback' }); }
        catch (e) { this.ctx = new AudioContext({ latencyHint: 'playback' }); }
      }
      const ctx = this.ctx;
      if (ctx.state === 'suspended') await ctx.resume();
      const B = 4096, sp = ctx.createScriptProcessor(B, 1, 2);
      let pos = Math.round(startSec * sr);
      const total = mixer.tl.totalS;
      const ratio = ctx.sampleRate / sr;
      this.ended = false;
      sp.onaudioprocess = e => {
        const oL = e.outputBuffer.getChannelData(0), oR = e.outputBuffer.getChannelData(1);
        if (pos >= total) { oL.fill(0); oR.fill(0); this.ended = true; return; }
        if (ratio === 1) { mixer.read(pos, B, oL, oR); pos += B; }
        else { // raro: el navegador no aceptó la frecuencia; se reproduce con un ajuste simple
          const need = Math.ceil(B / ratio), tL = new Float32Array(need), tR = new Float32Array(need);
          mixer.read(pos, need, tL, tR); pos += need;
          for (let i = 0; i < B; i++) { const j = Math.min(need - 1, Math.floor(i / ratio)); oL[i] = tL[j]; oR[i] = tR[j]; }
        }
      };
      sp.connect(ctx.destination);
      this.sp = sp; this.sr = sr; this.t0 = ctx.currentTime; this.s0 = startSec; this.playing = true;
      this.lat = (ctx.outputLatency || ctx.baseLatency || 0.02) + B / ctx.sampleRate;
    }
    time() {
      if (!this.playing) return this.s0;
      return this.s0 + Math.max(0, this.ctx.currentTime - this.t0 - this.lat);
    }
    stop() {
      if (this.sp) { try { this.sp.disconnect(); } catch (e) { } this.sp.onaudioprocess = null; this.sp = null; }
      if (this.playing) this.s0 = this.time();
      this.playing = false;
    }
  }
  PA.Player = Player;
})(window.PA);
