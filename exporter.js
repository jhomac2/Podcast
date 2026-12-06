'use strict';
// Exportar: video MP4 (rápido con WebCodecs, o en tiempo real si el navegador no puede), audio MP3/WAV, subtítulos y miniatura.
window.PA = window.PA || {};
PA.Export = (() => {
  const U = PA.util;

  async function pickVideo(W, H, fps) {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    const br = W * H >= 1900000 ? 8000000 : 4500000;
    const cands = [
      { codec: 'avc1.640028', mux: 'avc' }, { codec: 'avc1.4d0028', mux: 'avc' }, { codec: 'avc1.42e028', mux: 'avc' },
      { codec: 'avc1.640033', mux: 'avc' }, { codec: 'vp09.00.40.08', mux: 'vp9' }, { codec: 'av01.0.08M.08', mux: 'av1' }
    ];
    for (const c of cands) {
      for (const hw of ['prefer-hardware', 'no-preference']) {
        const cfg = { codec: c.codec, width: W, height: H, bitrate: br, framerate: fps, hardwareAcceleration: hw };
        if (c.mux === 'avc') cfg.avc = { format: 'avc' };
        try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) return { cfg, mux: c.mux }; } catch (e) { }
      }
    }
    return null;
  }
  async function pickAudio(sr) {
    if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
    for (const c of [{ codec: 'mp4a.40.2', mux: 'aac', bitrate: 160000 }, { codec: 'opus', mux: 'opus', bitrate: 128000 }]) {
      const cfg = { codec: c.codec, sampleRate: sr, numberOfChannels: 2, bitrate: c.bitrate };
      try { const s = await AudioEncoder.isConfigSupported(cfg); if (s.supported) return { cfg, mux: c.mux }; } catch (e) { }
    }
    return null;
  }

  // Junta los pedazos del archivo sin llenar la memoria del celular
  function makeSink() {
    const parts = []; let end = 0;
    const KEEP = 4 * 1024 * 1024;
    return {
      onData(data, pos) {
        if (pos === end) {
          const inMem = pos < KEEP;
          parts.push({ pos, len: data.byteLength, mem: inMem ? data.slice() : null, blob: inMem ? null : new Blob([data]) });
          end += data.byteLength; return;
        }
        for (const p of parts) {
          if (pos >= p.pos && pos + data.byteLength <= p.pos + p.len) {
            if (p.mem) p.mem.set(data, pos - p.pos);
            else (p.patches = p.patches || []).push({ off: pos - p.pos, data: data.slice() });
            return;
          }
        }
        if (pos > end) { parts.push({ pos, len: data.byteLength, mem: data.slice() }); end = pos + data.byteLength; }
        else console.warn('Escritura fuera de orden no manejada', pos, data.byteLength);
      },
      toBlob(type) {
        const list = [];
        parts.sort((a, b) => a.pos - b.pos).forEach(p => {
          if (p.mem) list.push(p.mem);
          else if (!p.patches) list.push(p.blob);
          else {
            let cur = 0;
            p.patches.sort((a, b) => a.off - b.off).forEach(pt => { list.push(p.blob.slice(cur, pt.off)); list.push(pt.data); cur = pt.off + pt.data.byteLength; });
            list.push(p.blob.slice(cur));
          }
        });
        return new Blob(list, { type });
      }
    };
  }

  async function video(o) {
    const { comp, assets, W, H } = o, fps = o.fps || 30, tl = comp.tl, sr = tl.sr;
    const vc = await pickVideo(W, H, fps);
    const ac = vc ? await pickAudio(sr) : null;
    if (!vc || !ac || typeof Mp4Muxer === 'undefined') return realtime(o);
    const mixer = await PA.Comp.mixer(comp);
    const sink = makeSink();
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.StreamTarget({ onData: (d, p) => sink.onData(d, p), chunked: true, chunkSize: 2 * 1024 * 1024 }),
      video: { codec: vc.mux, width: W, height: H, frameRate: fps },
      audio: { codec: ac.mux, numberOfChannels: 2, sampleRate: sr },
      fastStart: false, firstTimestampBehavior: 'offset'
    });
    let err = null;
    const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { err = e; } });
    venc.configure(vc.cfg);
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { err = e; } });
    aenc.configure(ac.cfg);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { alpha: false });
    const A = Object.assign({}, assets, { introDur: tl.intro });
    const total = tl.totalS, nFrames = Math.max(1, Math.ceil(total / sr * fps));
    const AB = 2048, aL = new Float32Array(AB), aR = new Float32Array(AB);
    let apos = 0;
    const t0 = performance.now();
    try {
      for (let f = 0; f < nFrames; f++) {
        if (err) throw err;
        if (o.isCancelled && o.isCancelled()) throw new Error('cancelado');
        PA.Scene.render(ctx, W, H, A, comp.state(f / fps, { noSubs: o.noSubs }));
        const frame = new VideoFrame(canvas, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
        venc.encode(frame, { keyFrame: f % (fps * 2) === 0 });
        frame.close();
        const aTarget = Math.min(total, Math.round((f + 1) / fps * sr));
        while (apos < aTarget) {
          const n = Math.min(AB, total - apos);
          mixer.read(apos, n, aL, aR);
          const data = new Float32Array(n * 2); data.set(aL.subarray(0, n), 0); data.set(aR.subarray(0, n), n);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(apos * 1e6 / sr), data });
          aenc.encode(ad); ad.close(); apos += n;
        }
        let guard = 0;
        while ((venc.encodeQueueSize > 6 || aenc.encodeQueueSize > 24) && guard++ < 5000) await U.sleep(2);
        if (f % 10 === 0) {
          const p = f / nFrames, el = (performance.now() - t0) / 1000;
          o.onProgress && o.onProgress(p, p > 0.02 ? el / p - el : null);
          await U.sleep(0);
        }
      }
      await venc.flush(); await aenc.flush();
      if (err) throw err;
      muxer.finalize();
    } finally {
      try { venc.close(); } catch (e) { }
      try { aenc.close(); } catch (e) { }
    }
    o.onProgress && o.onProgress(1, 0);
    return { blob: sink.toBlob('video/mp4'), ext: 'mp4', info: `${vc.mux.toUpperCase()} + ${ac.mux.toUpperCase()}` };
  }

  // Plan B: graba la vista previa en tiempo real (tarda lo mismo que dura el video)
  async function realtime(o) {
    const { comp, assets, W, H } = o, fps = o.fps || 30, tl = comp.tl, sr = tl.sr;
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream)
      throw new Error('Este navegador no puede crear videos. Usa Google Chrome actualizado.');
    const mixer = await PA.Comp.mixer(comp);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    let ac; try { ac = new AudioContext({ sampleRate: sr }); } catch (e) { ac = new AudioContext(); }
    const dest = ac.createMediaStreamDestination();
    const B = 4096, sp = ac.createScriptProcessor(B, 1, 2);
    let pos = 0;
    sp.onaudioprocess = e => {
      const L = e.outputBuffer.getChannelData(0), R = e.outputBuffer.getChannelData(1);
      if (pos >= tl.totalS) { L.fill(0); R.fill(0); return; }
      mixer.read(pos, B, L, R); pos += B;
    };
    const mute = ac.createGain(); mute.gain.value = 0;
    sp.connect(dest); sp.connect(mute); mute.connect(ac.destination);
    const vs = canvas.captureStream(fps);
    const stream = new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const mime = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
    const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: W * H >= 1900000 ? 8000000 : 4500000, audioBitsPerSecond: 160000 });
    const parts = []; rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    const done = new Promise(r => { rec.onstop = r; });
    const A = Object.assign({}, assets, { introDur: tl.intro });
    PA.Scene.render(ctx, W, H, A, comp.state(0, { noSubs: o.noSubs }));
    if (ac.state === 'suspended') await ac.resume();
    rec.start(1000);
    const tStart = ac.currentTime, lat = B / ac.sampleRate;
    try {
      await new Promise((resolve, reject) => {
        const tick = () => {
          if (o.isCancelled && o.isCancelled()) { reject(new Error('cancelado')); return; }
          const t = Math.max(0, ac.currentTime - tStart - lat);
          if (t >= tl.dur + 0.25) { resolve(); return; }
          PA.Scene.render(ctx, W, H, A, comp.state(Math.min(t, tl.dur - 0.001), { noSubs: o.noSubs }));
          o.onProgress && o.onProgress(t / tl.dur, tl.dur - t);
          setTimeout(tick, 1000 / fps / 2);
        };
        tick();
      });
    } finally {
      try { rec.stop(); } catch (e) { }
      await done;
      try { sp.disconnect(); ac.close(); } catch (e) { }
    }
    const type = (mime.split(';')[0]) || (parts[0] && parts[0].type) || 'video/webm';
    return { blob: new Blob(parts, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm', info: 'tiempo real' };
  }

  function wavHeader(samples, sr) {
    const b = new ArrayBuffer(44), v = new DataView(b), len = samples * 4;
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + len, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true);
    v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, len, true);
    return b;
  }
  async function audio(o) {
    const { comp } = o, tl = comp.tl, sr = tl.sr, total = tl.totalS;
    const mixer = await PA.Comp.mixer(comp);
    const useMp3 = o.format !== 'wav' && window.lamejs && lamejs.Mp3Encoder && [32000, 44100, 48000].includes(sr);
    const enc = useMp3 ? new lamejs.Mp3Encoder(2, sr, 192) : null;
    const parts = useMp3 ? [] : [wavHeader(total, sr)];
    const B = 1152 * 16, L = new Float32Array(B), R = new Float32Array(B);
    const t0 = performance.now(); let k = 0;
    for (let pos = 0; pos < total; pos += B) {
      if (o.isCancelled && o.isCancelled()) throw new Error('cancelado');
      const n = Math.min(B, total - pos);
      mixer.read(pos, n, L, R);
      if (useMp3) {
        const li = new Int16Array(n), ri = new Int16Array(n);
        for (let i = 0; i < n; i++) { li[i] = Math.max(-32768, Math.min(32767, L[i] * 32767)); ri[i] = Math.max(-32768, Math.min(32767, R[i] * 32767)); }
        const mp3 = enc.encodeBuffer(li, ri);
        if (mp3.length) parts.push(new Uint8Array(mp3));
      } else {
        const it = new Int16Array(n * 2);
        for (let i = 0; i < n; i++) { it[i * 2] = Math.max(-32768, Math.min(32767, L[i] * 32767)); it[i * 2 + 1] = Math.max(-32768, Math.min(32767, R[i] * 32767)); }
        parts.push(new Blob([it]));
      }
      if (++k % 8 === 0) {
        const p = pos / total, el = (performance.now() - t0) / 1000;
        o.onProgress && o.onProgress(p, p > 0.02 ? el / p - el : null);
        await U.sleep(0);
      }
    }
    if (useMp3) { const e = enc.flush(); if (e.length) parts.push(new Uint8Array(e)); }
    o.onProgress && o.onProgress(1, 0);
    return { blob: new Blob(parts, { type: useMp3 ? 'audio/mpeg' : 'audio/wav' }), ext: useMp3 ? 'mp3' : 'wav' };
  }

  function srt(comp) { return new Blob(['﻿' + PA.makeSRT(comp.cues, comp.tl)], { type: 'application/x-subrip' }); }

  function thumbnail(comp, assets, t, W, H) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const A = Object.assign({}, assets, { introDur: comp.tl.intro });
    const st = comp.state(t, { noSubs: true });
    if (st.phase !== 'content') { st.phase = 'content'; }
    PA.Scene.render(c.getContext('2d'), W, H, A, st);
    return new Promise(r => c.toBlob(r, 'image/png'));
  }

  return { video, audio, srt, thumbnail };
})();
