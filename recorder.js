'use strict';
// Micrófono, grabación (se guarda cada 2 segundos), subtítulos en vivo y pantalla encendida.
window.PA = window.PA || {};
(function (PA) {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const WORKLET = `class PARec extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(1024);this.n=0;}
process(inputs){const ch=inputs[0]&&inputs[0][0];if(ch){for(let i=0;i<ch.length;i++){this.b[this.n++]=ch[i];if(this.n===1024){this.port.postMessage(this.b,[this.b.buffer]);this.b=new Float32Array(1024);this.n=0;}}}return true;}}
registerProcessor('pa-rec',PARec);`;

  class Mic {
    static async open(opts) { const m = new Mic(); await m._open(opts || {}); return m; }
    async _open({ deviceId, clean }) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
        throw new Error('Este navegador no deja usar el micrófono aquí. Abre la app desde el link https o con Google Chrome.');
      const c = clean !== false;
      const cons = { audio: { echoCancellation: c, noiseSuppression: c, autoGainControl: c, channelCount: 1 } };
      if (deviceId) cons.audio.deviceId = { exact: deviceId };
      try { this.stream = await navigator.mediaDevices.getUserMedia(cons); }
      catch (e) {
        if (deviceId && e.name !== 'NotAllowedError') { delete cons.audio.deviceId; this.stream = await navigator.mediaDevices.getUserMedia(cons); }
        else throw e;
      }
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      if (this.ctx.state === 'suspended') { try { await this.ctx.resume(); } catch (e) { } }
      this.sr = this.ctx.sampleRate;
      this.src = this.ctx.createMediaStreamSource(this.stream);
      this.listeners = new Set();
      this.level = 0; this.db = -90; this.floor = -60; this.peak = -20;
      const onBlock = f => {
        let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i];
        const db = 20 * Math.log10(Math.sqrt(s / f.length) + 1e-9);
        if (db < this.floor) this.floor = db; else this.floor = Math.min(this.floor + 0.015, db);
        if (db > this.peak) this.peak = db; else this.peak -= 0.01;
        if (this.peak < this.floor + 25) this.peak = this.floor + 25;
        const raw = clamp((db - this.floor - 8) / (this.peak - this.floor - 8), 0, 1);
        this.level += (raw - this.level) * (raw > this.level ? 0.6 : 0.25);
        this.db = db;
        for (const l of this.listeners) l(f, this);
      };
      let ok = false;
      if (this.ctx.audioWorklet && window.AudioWorkletNode) {
        try {
          const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
          await this.ctx.audioWorklet.addModule(url);
          this.node = new AudioWorkletNode(this.ctx, 'pa-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
          this.node.port.onmessage = e => onBlock(e.data);
          ok = true;
        } catch (e) { console.warn('AudioWorklet no disponible, se usa el modo antiguo', e); }
      }
      if (!ok) {
        this.node = this.ctx.createScriptProcessor(1024, 1, 1);
        this.node.onaudioprocess = e => onBlock(new Float32Array(e.inputBuffer.getChannelData(0)));
      }
      const mute = this.ctx.createGain(); mute.gain.value = 0;
      this.src.connect(this.node); this.node.connect(mute); mute.connect(this.ctx.destination);
      const tr = this.stream.getAudioTracks()[0];
      this.label = tr ? tr.label : '';
      this.deviceId = tr && tr.getSettings ? tr.getSettings().deviceId : '';
    }
    close() {
      try { this.stream.getTracks().forEach(t => t.stop()); } catch (e) { }
      try { this.ctx.close(); } catch (e) { }
      this.listeners && this.listeners.clear();
    }
    play(buf, vol = 0.8) {
      if (!buf || !this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const b = this.ctx.createBuffer(2, buf.L.length, this.sr);
      b.copyToChannel(buf.L, 0); b.copyToChannel(buf.R, 1);
      const s = this.ctx.createBufferSource(); s.buffer = b;
      const g = this.ctx.createGain(); g.gain.value = vol;
      s.connect(g).connect(this.ctx.destination); s.start();
    }
    beep(freq = 880, dur = 0.12) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
      o.frequency.value = freq; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
    }
    async test(seconds, onTick) { // graba unos segundos y los reproduce
      const parts = [];
      const fn = f => parts.push(new Float32Array(f));
      this.listeners.add(fn);
      for (let k = seconds; k > 0; k--) { onTick && onTick(k); await new Promise(r => setTimeout(r, 1000)); }
      this.listeners.delete(fn);
      const n = parts.reduce((s, p) => s + p.length, 0), all = new Float32Array(n);
      let o = 0; parts.forEach(p => { all.set(p, o); o += p.length; });
      const b = this.ctx.createBuffer(1, Math.max(1, n), this.sr); b.copyToChannel(all, 0);
      const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.ctx.destination); s.start();
      return n / this.sr;
    }
  }

  class Recorder {
    constructor(mic, pid, take, offset) {
      this.mic = mic; this.pid = pid; this.take = take; this.offset = offset; this.sr = mic.sr;
      this.samples = 0; this.state = 'idle'; this.pend = []; this.pendN = 0; this.chunk = 0;
      this.saving = Promise.resolve(); this.hist = [];
      this.onBlock = f => this._block(f);
    }
    start() { this.state = 'rec'; this.mic.listeners.add(this.onBlock); }
    pause() { if (this.state === 'rec') this.state = 'paused'; }
    resume() { if (this.state === 'paused') this.state = 'rec'; }
    time() { return this.offset + this.samples / this.sr; }
    _block(f) {
      if (this.state !== 'rec') return;
      const n = f.length, a = new Int16Array(n);
      for (let i = 0; i < n; i++) { let v = f[i]; v = v < -1 ? -1 : v > 1 ? 1 : v; a[i] = v < 0 ? v * 32768 : v * 32767; }
      this.pend.push(a); this.pendN += n; this.samples += n;
      this.hist.push({ t: this.time(), db: this.mic.db });
      if (this.hist.length > 4000) this.hist.splice(0, 1500);
      if (this.pendN >= this.sr * 2) this._flush();
    }
    _flush() {
      if (!this.pendN) return;
      const all = new Int16Array(this.pendN); let o = 0;
      this.pend.forEach(p => { all.set(p, o); o += p.length; });
      this.pend = []; this.pendN = 0;
      const idx = this.chunk++, buf = all.buffer;
      this.saving = this.saving.then(() => PA.DB.putChunk(this.pid, this.take, idx, buf)).catch(e => { console.error(e); this.saveError = e; });
    }
    async stop() {
      this.state = 'stopped';
      this.mic.listeners.delete(this.onBlock);
      this._flush();
      await this.saving;
      return { idx: this.take, sr: this.sr, samples: this.samples };
    }
    // "Me equivoqué": busca dónde empezó la frase (después del último silencio) y corta hasta ahora
    oopsRange() {
      const now = this.time(), h = this.hist;
      if (h.length < 5) return { s: Math.max(this.offset, now - 5), e: now + 0.1 };
      const recent = h.filter(x => x.t > now - 30).map(x => x.db).sort((a, b) => a - b);
      const floor = recent.length ? recent[Math.floor(recent.length * 0.15)] : -60;
      const thr = floor + 8;
      let i = h.length - 1;
      while (i > 0 && h[i].t > now - 0.35) i--;
      let silEnd = null, s = null;
      for (; i >= 0; i--) {
        if (h[i].t < now - 20) break;
        if (h[i].db < thr) { if (silEnd === null) silEnd = h[i].t; if (silEnd - h[i].t >= 0.45) { s = silEnd; break; } }
        else silEnd = null;
      }
      if (s === null) s = now - 6;
      return { s: Math.max(this.offset, s - 0.05), e: now + 0.1 };
    }
  }

  class Speech {
    constructor(lang, clock, cb) {
      this.SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      this.ok = !!this.SR; this.lang = lang || 'es-EC'; this.clock = clock; this.cb = cb || {}; this.want = false; this.netErr = 0;
    }
    start() { if (!this.ok) { this.cb.onError && this.cb.onError('unsupported'); return; } this.want = true; this._go(); }
    _go() {
      if (!this.want) return;
      let r;
      try {
        r = new this.SR(); r.lang = this.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      } catch (e) { this.want = false; this.cb.onError && this.cb.onError('unsupported'); return; }
      const starts = {};
      r.onresult = e => {
        this.netErr = 0;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i], txt = (res[0] && res[0].transcript) || '';
          if (starts[i] === undefined) starts[i] = Math.max(0, this.clock() - 0.7);
          if (res.isFinal) {
            const t = this.clock();
            if (txt.trim()) this.cb.onFinal && this.cb.onFinal({ s: starts[i], e: Math.max(starts[i] + 0.4, t - 0.35), text: txt.trim(), raw: true });
            delete starts[i];
            this.cb.onInterim && this.cb.onInterim('');
          } else this.cb.onInterim && this.cb.onInterim(txt);
        }
      };
      r.onerror = e => {
        if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) { this.want = false; this.cb.onError && this.cb.onError(e.error); }
        else if (e.error === 'network') { this.netErr++; if (this.netErr >= 3) { this.want = false; this.cb.onError && this.cb.onError('network'); } }
      };
      r.onend = () => { if (this.want) setTimeout(() => this._go(), 250); };
      try { r.start(); this.r = r; } catch (e) { setTimeout(() => this._go(), 600); }
    }
    stop() { this.want = false; try { this.r && this.r.stop(); } catch (e) { } }
  }

  const Wake = {
    lock: null, want: false,
    async on() { this.want = true; try { if (navigator.wakeLock) this.lock = await navigator.wakeLock.request('screen'); } catch (e) { } },
    off() { this.want = false; try { this.lock && this.lock.release(); } catch (e) { } this.lock = null; }
  };
  document.addEventListener('visibilitychange', () => { if (Wake.want && document.visibilityState === 'visible') Wake.on(); });

  PA.Mic = Mic; PA.Recorder = Recorder; PA.Speech = Speech; PA.Wake = Wake;
})(window.PA);
