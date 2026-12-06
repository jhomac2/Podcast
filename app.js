'use strict';
// Interfaz: inicio, configurar, grabar, editar y exportar.
(function () {
  const U = PA.util;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(3).forEach(c => { if (c == null || c === false) return; el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return el;
  }
  const urlCache = new WeakMap();
  const blobUrl = b => { if (!urlCache.has(b)) urlCache.set(b, URL.createObjectURL(b)); return urlCache.get(b); };

  const COLORS = ['#FF8A3D', '#8E6CFF', '#2EC4B6', '#FF4F8B'];
  const S = {
    view: 'home', p: null, assets: null, mic: null, rec: null, speech: null, source: null, comp: null, mixer: null,
    player: new PA.Player(), active: 0, edT: 0, live: { type: 'wide', member: 0, since: 0 }, liveReacts: [], sfxLive: null
  };
  window.__PA_STATE = S; // para revisar desde la consola si algo falla

  // ---------- Episodio nuevo ----------
  function newMember(i) {
    return { id: U.uid(), name: 'Persona ' + (i + 1), color: COLORS[i % 4], imgs: { closed: null, half: null, open: null, blink: null }, removeBg: false, bgTol: 70 };
  }
  function newProject() {
    return {
      id: U.uid(), v: 1, name: 'Mi Podcast', episode: 'Episodio 1', createdAt: Date.now(), updatedAt: Date.now(),
      format: 'vertical', lang: 'es-EC', autoSubs: true, socials: '', script: '',
      members: [newMember(0), newMember(1)],
      bgMode: 'studio', bgImage: null, logo: null, music: null, musicName: '', musicVol: 0.12, sfxCustom: {},
      settings: {
        desk: true, mics: true, showTitle: true, nameTags: true, visualizer: true, intro: true, outro: true, camera: 'auto',
        subs: true, subSize: 'normal', subColor: '#FFD23F', subUpper: false, cutSilences: true, silenceMax: 1.2, cleanVoice: true
      },
      mic: { deviceId: '' }, sr: 0,
      takes: [], turns: [], sfx: [], cuts: [], clips: [], subs: []
    };
  }
  function migrate(p) {
    const d = newProject();
    for (const k in d) if (p[k] === undefined) p[k] = d[k];
    p.settings = Object.assign({}, d.settings, p.settings || {});
    p.mic = Object.assign({}, d.mic, p.mic || {});
    p.sfxCustom = p.sfxCustom || {};
    p.members.forEach((m, i) => {
      m.imgs = Object.assign({ closed: null, half: null, open: null, blink: null }, m.imgs || {});
      if (!m.id) m.id = U.uid(); if (!m.color) m.color = COLORS[i % 4]; if (m.bgTol == null) m.bgTol = 70;
    });
    ['takes', 'turns', 'sfx', 'cuts', 'clips', 'subs'].forEach(k => { if (!Array.isArray(p[k])) p[k] = []; });
    return p;
  }

  // ---------- Guardar ----------
  let saveTimer = null, savePromise = Promise.resolve();
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 700); }
  function saveNow() {
    clearTimeout(saveTimer);
    if (!S.p) return savePromise;
    S.p.updatedAt = Date.now();
    const p = S.p;
    savePromise = savePromise.then(() => PA.DB.saveProject(p)).catch(e => { console.error(e); toast('No se pudo guardar: ' + (e.message || e), 6000); });
    return savePromise;
  }

  // ---------- Avisos y ventanas ----------
  let toastT;
  function toast(msg, ms = 3200) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
  }
  function modal(content, opts = {}) {
    const box = $('#modalBox'); box.innerHTML = '';
    [].concat(content).forEach(c => c && box.append(c));
    $('#modal').hidden = false; S.modalLocked = !!opts.locked;
  }
  function closeModal() { $('#modal').hidden = true; $('#modalBox').innerHTML = ''; S.modalLocked = false; }
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !S.modalLocked) closeModal(); });
  function loading(msg) { modal([h('div', { class: 'spinner' }), h('p', { class: 'center', text: msg })], { locked: true }); }
  function confirmBox(msg, ok = 'Sí', cancel = 'Cancelar') {
    return new Promise(res => {
      modal([h('p', { text: msg }), h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', text: cancel, onclick: () => { closeModal(); res(false); } }),
        h('button', { class: 'btn primary', text: ok, onclick: () => { closeModal(); res(true); } }))], { locked: true });
    });
  }

  // ---------- Navegación ----------
  const TITLES = { home: 'Podcast Animado', setup: 'Configurar', record: 'Grabar', editor: 'Editar y exportar' };
  function show(v, replace) {
    S.view = v;
    $$('.view').forEach(x => { x.hidden = x.id !== 'view-' + v; });
    $('#btnBack').hidden = v === 'home';
    updateTitle();
    window.scrollTo(0, 0);
    if (v !== 'editor') { S.player.stop(); updatePlayBtn(); }
    try { replace ? history.replaceState({ v }, '') : history.pushState({ v }, ''); } catch (e) { }
  }
  function updateTitle() { $('#topTitle').textContent = S.view === 'home' || !S.p ? 'Podcast Animado' : `${S.p.name || 'Podcast'} · ${TITLES[S.view]}`; }
  async function goBack() {
    if (S.view === 'record') {
      if (S.rec) {
        if (await confirmBox('Estás grabando. ¿Quieres finalizar y guardar la grabación?', 'Finalizar y guardar', 'Seguir grabando')) await finishRec();
        else try { history.pushState({ v: 'record' }, ''); } catch (e) { }
        return;
      }
      return S.p.takes.length ? openEditor() : openSetup();
    }
    if (S.view === 'setup' || S.view === 'editor') {
      S.player.stop(); await saveNow(); closeMic(); show('home'); renderHome();
    }
  }
  $('#btnBack').onclick = goBack;
  window.addEventListener('popstate', () => { if (S.view !== 'home') goBack(); });
  window.addEventListener('beforeunload', e => { if (S.rec) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Inicio ----------
  async function renderHome() {
    const box = $('#projectList'); box.innerHTML = '';
    let list = [];
    try { list = await PA.DB.listProjects(); }
    catch (e) { box.append(h('p', { class: 'muted', text: 'No se pudo abrir el guardado del navegador: ' + e.message })); return; }
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!list.length) box.append(h('p', { class: 'muted', text: 'Aún no tienes episodios. Toca "Nuevo episodio" para empezar.' }));
    for (const rec of list) {
      const dur = (rec.takes || []).reduce((s, t) => s + t.samples / t.sr, 0);
      const th = h('div', { class: 'pthumb', text: '🎙️' });
      const m0 = rec.members && rec.members[0], mk = m0 && m0.imgs && m0.imgs.closed && m0.imgs.closed.__media;
      if (mk) PA.DB.getMedia(mk).then(b => { if (b) { th.textContent = ''; th.append(h('img', { src: blobUrl(b), alt: '' })); } }).catch(() => { });
      box.append(h('div', { class: 'pcard' }, th,
        h('div', { class: 'pinfo' }, h('b', { text: rec.name || 'Podcast' }), h('span', { text: rec.episode || '' }),
          h('small', { class: 'muted', text: `${(rec.members || []).length} miembro(s) · ${dur ? U.fmt(dur) + ' grabado' : 'sin grabar'} · ${new Date(rec.updatedAt || Date.now()).toLocaleDateString()}` })),
        h('div', { class: 'pactions' },
          h('button', { class: 'btn primary small', text: 'Abrir', onclick: () => openProject(rec.id) }),
          h('button', { class: 'btn small', text: 'Nuevo con los mismos personajes', onclick: () => duplicateProject(rec.id) }),
          h('button', { class: 'btn small ghost danger', text: 'Borrar', onclick: () => deleteProject(rec.id, rec.name) }))));
    }
    if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => {
      $('#storageInfo').textContent = `Todo se guarda solo en este dispositivo. Espacio usado: ${(e.usage / 1048576).toFixed(0)} MB de ${(e.quota / 1073741824).toFixed(1)} GB.`;
    }).catch(() => { });
  }
  async function createProject() {
    closeMic();
    S.p = newProject(); S.source = null; S.comp = null; S.assets = null;
    await saveNow(); await refreshAssets();
    openSetup('members');
  }
  async function openProject(id) {
    loading('Abriendo episodio...');
    try {
      const p = await PA.DB.getProject(id);
      if (!p) throw new Error('No se encontró el episodio');
      S.p = migrate(p); S.source = null; S.comp = null;
      await recoverTakes(); await refreshAssets();
      closeModal();
      if (S.p.takes.length) openEditor(); else openSetup();
    } catch (e) { console.error(e); closeModal(); toast('Error al abrir: ' + e.message, 6000); }
  }
  function nextEpisode(e) {
    const m = /(\d+)(?!.*\d)/.exec(e || '');
    if (m) return e.slice(0, m.index) + (parseInt(m[1], 10) + 1) + e.slice(m.index + m[1].length);
    return (e ? e + ' ' : 'Episodio ') + '2';
  }
  async function duplicateProject(id) {
    loading('Creando episodio nuevo...');
    try {
      const p = migrate(await PA.DB.getProject(id));
      Object.assign(p, { id: U.uid(), createdAt: Date.now(), updatedAt: Date.now(), takes: [], turns: [], sfx: [], cuts: [], clips: [], subs: [], sr: 0, episode: nextEpisode(p.episode) });
      S.p = p; S.source = null; S.comp = null;
      await saveNow(); await refreshAssets(); closeModal();
      openSetup('podcast'); toast('Nuevo episodio con los mismos personajes y escenario.');
    } catch (e) { closeModal(); toast('No se pudo crear: ' + e.message); }
  }
  async function deleteProject(id, name) {
    if (!await confirmBox(`¿Borrar "${name || 'Podcast'}" con su grabación? No se puede deshacer.`, 'Borrar', 'Cancelar')) return;
    await PA.DB.deleteProject(id); renderHome(); toast('Episodio borrado.');
  }
  async function recoverTakes() {
    const p = S.p, have = await PA.DB.takesWithChunks(p.id);
    let found = false;
    for (const t of have) {
      if (p.takes.find(x => x.idx === t)) continue;
      const chunks = await PA.DB.getTakeChunks(p.id, t);
      const samples = chunks.reduce((s, c) => s + (c.byteLength >> 1), 0);
      if (samples > 0) { p.takes.push({ idx: t, sr: p.sr || 48000, samples }); found = true; }
    }
    p.takes.sort((a, b) => a.idx - b.idx);
    if (found) { await saveNow(); toast('Se recuperó una grabación que no se había finalizado.', 6000); }
  }

  // ---------- Personajes preparados para dibujar ----------
  let assetsTimer = null, assetsVer = 0;
  async function refreshAssets() {
    const v = ++assetsVer;
    const a = await PA.Scene.prepare(S.p);
    if (v === assetsVer) { S.assets = a; renderMemberHints(); }
    return S.assets;
  }
  function refreshAssetsSoon() {
    clearTimeout(assetsTimer);
    assetsTimer = setTimeout(() => refreshAssets().then(() => { if (S.view === 'editor') rebuildSoon(); }), 250);
  }

  // ---------- Controles enlazados al episodio ----------
  const getPath = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  function setPath(o, path, v) { const ks = path.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }
  function setEl(el, v) {
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.type === 'radio') el.checked = el.value === v;
    else el.value = v == null ? '' : v;
  }
  function fillBinds() { if (!S.p) return; $$('[data-bind]').forEach(el => setEl(el, getPath(S.p, el.dataset.bind))); updateLabels(); }
  function bindAll() {
    $$('[data-bind]').forEach(el => {
      const ev = (el.type === 'text' || el.tagName === 'TEXTAREA' || el.type === 'range' || el.type === 'color') ? 'input' : 'change';
      el.addEventListener(ev, () => {
        if (!S.p) return;
        let v;
        if (el.type === 'checkbox') v = el.checked;
        else if (el.type === 'radio') { if (!el.checked) return; v = el.value; }
        else if (el.type === 'range') v = parseFloat(el.value);
        else v = el.value;
        const path = el.dataset.bind;
        setPath(S.p, path, v);
        $$(`[data-bind="${path}"]`).forEach(o => { if (o !== el) setEl(o, v); });
        onBound(path);
      });
    });
  }
  function onBound(path) {
    saveSoon(); updateLabels();
    if (path === 'name') updateTitle();
    if (path === 'bgMode') {
      if (S.p.bgMode === 'image' && !S.p.bgImage) toast('Ahora toca "Subir fondo" y elige tu imagen.');
      refreshAssetsSoon();
    }
    if (path === 'settings.cleanVoice' && S.mic && !S.rec) reopenMic();
    if (S.view === 'editor') rebuildSoon();
  }
  function updateLabels() { if (S.p) $('#silVal').textContent = (+S.p.settings.silenceMax).toFixed(1); }

  // ---------- Pestañas ----------
  function selectTab(navId, tab) {
    const nav = $('#' + navId);
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    nav.closest('.view').querySelectorAll('.pane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    if (navId === 'edTabs') renderEdPane(tab);
    if (navId === 'setupTabs' && tab === 'mic') { $('#btnMicOn').hidden = !!S.mic; $('#micBox').hidden = !S.mic; }
  }
  ['setupTabs', 'edTabs'].forEach(id => $('#' + id).addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (b) selectTab(id, b.dataset.tab);
  }));
  const curTab = id => { const b = $(`#${id} button.active`); return b ? b.dataset.tab : null; };

  // ---------- Configurar ----------
  function openSetup(tab) {
    show('setup');
    fillBinds(); renderMembers(); renderSceneFiles(); renderSfxCustom();
    selectTab('setupTabs', tab || curTab('setupTabs') || 'members');
    $('#btnGoEdit').hidden = !S.p.takes.length;
    $('#btnGoRecord').textContent = S.p.takes.length ? '🎙️ Seguir grabando' : '🎙️ Ir a grabar';
  }
  function renderMembers() {
    const box = $('#memberList'); box.innerHTML = '';
    S.p.members.forEach((m, i) => {
      const slots = [['closed', 'Boca cerrada', true], ['half', 'Boca medio abierta'], ['open', 'Boca abierta'], ['blink', 'Ojos cerrados']].map(([k, label, req]) => {
        const has = m.imgs[k];
        const inp = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: e => { setImg(i, k, e.target.files[0]); e.target.value = ''; } });
        const prev = h('div', { class: 'slot-img' }, has ? h('img', { src: blobUrl(has), alt: label }) : '＋');
        return h('label', { class: 'slot' + (has ? ' has' : '') + (req ? ' req' : '') }, inp, prev, h('small', { text: label + (req ? ' *' : '') }),
          has && !req ? h('button', { class: 'x', type: 'button', title: 'Quitar', text: '✕', onclick: e => { e.preventDefault(); setImg(i, k, null); } }) : null);
      });
      const card = h('div', { class: 'mcard', style: `--mc:${m.color}` },
        h('div', { class: 'mhead' },
          h('span', { class: 'mnum', text: i + 1 }),
          h('input', { type: 'text', value: m.name, placeholder: 'Nombre', maxlength: 24, oninput: e => { m.name = e.target.value; saveSoon(); refreshAssetsSoon(); } }),
          h('input', { type: 'color', value: m.color, title: 'Color', oninput: e => { m.color = e.target.value; card.style.setProperty('--mc', m.color); saveSoon(); refreshAssetsSoon(); } }),
          S.p.members.length > 1 ? h('button', { class: 'btn small ghost danger', type: 'button', text: 'Quitar', onclick: () => removeMember(i) }) : null),
        h('div', { class: 'slots' }, slots),
        h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: !!m.removeBg, onchange: e => { m.removeBg = e.target.checked; saveSoon(); refreshAssetsSoon(); renderMembers(); } }), 'Quitar el fondo de la imagen (verde o de un color liso)'),
        m.removeBg ? h('label', { class: 'row small' }, 'Cuánto fondo quitar', h('input', { type: 'range', min: 20, max: 180, value: m.bgTol || 70, onchange: e => { m.bgTol = +e.target.value; saveSoon(); refreshAssetsSoon(); } })) : null,
        h('p', { class: 'muted small', id: 'mhint-' + i }));
      box.append(card);
    });
    $('#btnAddMember').hidden = S.p.members.length >= 4;
    renderMemberHints();
  }
  function renderMemberHints() {
    if (!S.p) return;
    S.p.members.forEach((m, i) => {
      const el = document.getElementById('mhint-' + i); if (!el) return;
      const a = S.assets && S.assets.members.find(x => x.id === m.id);
      if (!m.imgs.closed) { el.textContent = 'Falta la imagen de boca cerrada (es obligatoria).'; return; }
      if (!a) { el.textContent = 'Preparando...'; return; }
      const nf = ['half', 'open'].filter(k => m.imgs[k]).length;
      el.textContent = (a.sprite ? '✓ Sin fondo: se sienta en el estudio.' : '✓ Con su propio fondo: sale en su propio cuadro.') +
        (nf ? ` Boca con ${nf + 1} posiciones.` : ' Sin boca abierta: rebota al hablar.') + (m.imgs.blink ? ' Parpadea.' : '');
    });
  }
  async function setImg(i, k, file) {
    const m = S.p.members[i];
    if (file && !/^image\//.test(file.type)) { toast('Ese archivo no es una imagen.'); return; }
    m.imgs[k] = file || null;
    renderMembers(); await saveNow(); await refreshAssets();
  }
  $('#btnAddMember').onclick = () => {
    if (S.p.members.length >= 4) return;
    S.p.members.push(newMember(S.p.members.length));
    saveSoon(); renderMembers();
  };
  async function removeMember(i) {
    if (S.p.takes.length && !await confirmBox('Este episodio ya tiene grabación. Los turnos de esta persona pasarán a la persona 1. ¿Seguir?')) return;
    S.p.members.splice(i, 1);
    S.p.turns.forEach(t => { if (t.m === i) t.m = 0; else if (t.m > i) t.m--; });
    S.active = 0; saveSoon(); renderMembers(); refreshAssetsSoon();
  }
  $('#lnkDemo').onclick = async e => {
    e.preventDefault();
    loading('Creando personajes de ejemplo...');
    const names = ['Coco', 'Lulú'];
    S.p.members = [];
    for (let k = 0; k < 2; k++) S.p.members.push(Object.assign(newMember(k), { name: names[k], imgs: await PA.Scene.makeDemo(k) }));
    await saveNow(); await refreshAssets(); closeModal(); renderMembers();
    toast('Listo: 2 personajes de ejemplo. Después cámbialos por los tuyos.');
  };
  $$('[data-copy]').forEach(b => b.addEventListener('click', () => {
    const t = $('#' + b.dataset.copy).textContent;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copiado'), () => toast('Mantén presionado el texto para copiarlo.'));
  }));

  $('#fBg').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    S.p.bgImage = f; S.p.bgMode = 'image'; fillBinds(); renderSceneFiles(); await saveNow(); await refreshAssets();
  };
  $('#fLogo').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    S.p.logo = f; renderSceneFiles(); await saveNow(); await refreshAssets();
  };
  $('#btnLogoDel').onclick = async () => { S.p.logo = null; renderSceneFiles(); await saveNow(); await refreshAssets(); };
  $('#fMusic').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    S.p.music = f; S.p.musicName = f.name; renderSceneFiles(); await saveNow();
    toast('Música lista. Se escucha en la vista previa y en el video final.');
  };
  $('#btnMusicDel').onclick = async () => { S.p.music = null; S.p.musicName = ''; renderSceneFiles(); await saveNow(); };
  function renderSceneFiles() {
    $('#bgName').textContent = S.p.bgImage ? 'Fondo subido ✓' : '';
    $('#logoName').textContent = S.p.logo ? 'Logo subido ✓' : '';
    $('#musicName').textContent = S.p.music ? (S.p.musicName || 'Música') + ' ✓' : 'Sin música';
    $('#btnLogoDel').hidden = !S.p.logo; $('#btnMusicDel').hidden = !S.p.music;
  }
  function renderSfxCustom() {
    const box = $('#sfxCustomList'); box.innerHTML = '';
    PA.SFX_LIST.forEach(fx => {
      const has = S.p.sfxCustom[fx.id];
      const inp = h('input', {
        type: 'file', accept: 'audio/*', hidden: true, onchange: async e => {
          const f = e.target.files[0]; e.target.value = ''; if (!f) return;
          S.p.sfxCustom[fx.id] = f; S.sfxLive = null; if (S.source) S.source.sfxBufs = null;
          await saveNow(); renderSfxCustom(); toast('Efecto cambiado.');
        }
      });
      box.append(h('div', { class: 'erow' }, h('span', { text: `${fx.emoji} ${fx.label}` }), h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', type: 'button', text: '▶', onclick: () => previewSfx(fx.id) }),
        h('label', { class: 'btn small' }, has ? 'Cambiar' : 'Subir el mío', inp),
        has ? h('button', { class: 'btn small ghost danger', type: 'button', text: 'Usar el de la app', onclick: async () => { delete S.p.sfxCustom[fx.id]; S.sfxLive = null; if (S.source) S.source.sfxBufs = null; await saveNow(); renderSfxCustom(); } }) : null));
    });
  }
  async function previewSfx(id) {
    const ctx = S.mic ? S.mic.ctx : (S.fxCtx || (S.fxCtx = new AudioContext()));
    if (ctx.state === 'suspended') await ctx.resume();
    const sr = ctx.sampleRate, c = S.p.sfxCustom[id];
    let buf;
    try { buf = c ? await PA.decodeAudio(c, sr) : await PA.SFX.get(id, sr); } catch (e) { toast('No se pudo leer ese sonido.'); return; }
    const b = ctx.createBuffer(2, buf.L.length, sr); b.copyToChannel(buf.L, 0); b.copyToChannel(buf.R, 1);
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start();
  }

  // ---------- Micrófono ----------
  async function openMic() {
    if (S.mic) return S.mic;
    try { S.mic = await PA.Mic.open({ deviceId: S.p.mic.deviceId, clean: S.p.settings.cleanVoice !== false }); }
    catch (e) {
      const msg = e.name === 'NotAllowedError' ? 'No diste permiso al micrófono. Toca el candado junto a la dirección de la página y permite el micrófono.'
        : e.name === 'NotFoundError' ? 'No se encontró ningún micrófono.' : (e.message || String(e));
      toast(msg, 7000); throw e;
    }
    $('#btnMicOn').hidden = true; $('#micBox').hidden = false;
    fillDevices();
    return S.mic;
  }
  function closeMic() { if (S.rec) return; if (S.mic) { S.mic.close(); S.mic = null; } S.sfxLive = null; }
  async function reopenMic() { if (S.rec) return; closeMic(); try { await openMic(); } catch (e) { } }
  async function fillDevices() {
    try {
      const ds = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
      const sel = $('#fMicSel'); sel.innerHTML = '';
      ds.forEach((d, k) => sel.append(h('option', { value: d.deviceId, text: d.label || ('Micrófono ' + (k + 1)) })));
      sel.value = (S.mic && S.mic.deviceId) || S.p.mic.deviceId || (ds[0] && ds[0].deviceId) || '';
    } catch (e) { }
  }
  $('#fMicSel').onchange = e => { S.p.mic.deviceId = e.target.value; saveSoon(); reopenMic(); };
  $('#btnMicOn').onclick = () => openMic().catch(() => { });
  $('#btnMicTest').onclick = async () => {
    const m = await openMic().catch(() => null); if (!m) return;
    const b = $('#btnMicTest'); b.disabled = true;
    const d = await m.test(5, k => { $('#micTestInfo').textContent = `Habla ahora... ${k}`; });
    $('#micTestInfo').textContent = 'Escuchando tu prueba...';
    setTimeout(() => { $('#micTestInfo').textContent = ''; b.disabled = false; }, d * 1000 + 300);
  };

  // ---------- Tamaño de las vistas previas ----------
  function fitCanvas(cv, maxW, maxH) {
    const [fw, fh] = PA.Scene.sizeFor(S.p.format, 1080);
    const s = Math.min(maxW / fw, maxH / fh);
    const cw = Math.max(80, Math.round(fw * s)), ch = Math.max(80, Math.round(fh * s));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = Math.round(cw * dpr), H = Math.round(ch * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = cw + 'px'; cv.style.height = ch + 'px'; }
    return [W, H];
  }
  function stageBox(view) {
    const wide = window.innerWidth >= 820;
    const st = $(`#view-${view} .stage`);
    const maxW = Math.min(st.clientWidth || 340, wide ? 560 : 9999);
    const maxH = Math.max(220, window.innerHeight * (wide ? 0.7 : view === 'record' ? 0.46 : 0.42));
    return [maxW, maxH];
  }
  function fakeLevel(t) {
    const syl = Math.abs(Math.sin(t * 9.5)) * (0.55 + 0.45 * Math.sin(t * 2.3));
    return (t % 3.2) > 2.7 ? 0 : Math.max(0, syl);
  }
  function demoSub(t) {
    const words = ['Así', 'se', 'verán', 'tus', 'subtítulos'], c = t % 3.2;
    return { words, hi: Math.min(Math.floor(c / 0.5), words.length - 1), age: c };
  }

  // ---------- Dibujo continuo ----------
  function loop() {
    requestAnimationFrame(loop);
    if (!S.p || !S.assets || document.hidden) return;
    try {
      if (S.view === 'setup') drawSetup();
      else if (S.view === 'record') drawRecord();
      else if (S.view === 'editor') drawEditor();
    } catch (e) { console.error(e); }
  }
  function drawSetup() {
    const cv = $('#setupCanvas'), [W, H] = fitCanvas(cv, ...stageBox('setup'));
    const t = performance.now() / 1000, n = S.assets.members.length, sim = $('#simTalk').checked;
    const level = S.mic ? S.mic.level : sim ? fakeLevel(t) : 0;
    const active = n ? (S.mic ? S.active % n : Math.floor(t / 3.2) % n) : 0;
    const cyc = t % 12;
    const shot = sim && cyc > 8 ? { type: 'close', member: active, age: cyc - 8, dur: 4 } : { type: 'wide', member: -1, age: cyc, dur: 8 };
    PA.Scene.render(cv.getContext('2d'), W, H, S.assets, { t, phase: 'content', level, active, shot, reacts: [], sub: sim ? demoSub(t) : null });
    if (S.mic) $('#micMeter').style.width = Math.round(S.mic.level * 100) + '%';
  }

  // ---------- Grabar ----------
  const totalTakeDur = () => S.p.takes.reduce((s, t) => s + t.samples / t.sr, 0);
  async function openRecord() {
    const miss = S.p.members.findIndex(m => !m.imgs.closed);
    if (!S.p.members.length || miss >= 0) {
      toast(`Falta la imagen "boca cerrada" de ${S.p.members[miss] ? S.p.members[miss].name || 'un miembro' : 'un miembro'}.`, 5000);
      openSetup('members'); return;
    }
    await refreshAssets();
    try { await openMic(); } catch (e) { openSetup('mic'); return; }
    try { S.sfxLive = await PA.SFX.load(S.p, S.mic.sr); } catch (e) { console.warn(e); S.sfxLive = {}; }
    S.active = Math.min(S.active, S.p.members.length - 1);
    S.live = { type: 'wide', member: S.active, since: performance.now() / 1000 };
    show('record');
    renderSpeakers(); renderSfxBtns(); setRecUI('ready');
    const hasScript = !!(S.p.script || '').trim();
    $('#btnPrompter').hidden = !hasScript; $('#prompter').hidden = true; S.prompterPlay = false;
    $('#prompterText').textContent = S.p.script || '';
    $('#liveSub').textContent = S.p.autoSubs ? 'Los subtítulos aparecerán aquí mientras hablas.' : '';
    $('#recTime').textContent = U.fmt(totalTakeDur());
  }
  function renderSpeakers() {
    const box = $('#speakerBtns'); box.innerHTML = '';
    S.p.members.forEach((m, i) => box.append(h('button', { class: 'spk' + (i === S.active ? ' on' : ''), style: `--mc:${m.color}`, onclick: () => setActive(i) },
      h('img', { alt: '', src: m.imgs.closed ? blobUrl(m.imgs.closed) : '' }),
      h('div', {}, m.name || ('Persona ' + (i + 1)), h('small', { text: 'Tecla ' + (i + 1) })))));
  }
  function setActive(i) {
    if (i >= S.p.members.length || S.active === i) return;
    S.active = i;
    $$('#speakerBtns .spk').forEach((b, k) => b.classList.toggle('on', k === i));
    if (S.rec) { S.p.turns.push({ t: S.rec.time(), m: i }); saveSoon(); }
  }
  function renderSfxBtns() {
    const box = $('#sfxBtns'); box.innerHTML = '';
    PA.SFX_LIST.forEach(fx => box.append(h('button', { id: 'fx-' + fx.id, type: 'button', onclick: () => fireSfx(fx.id) },
      h('span', { text: fx.emoji }), fx.label, h('kbd', { text: fx.key.toUpperCase() }))));
  }
  function fireSfx(id) {
    if (S.mic && S.sfxLive && S.sfxLive[id]) S.mic.play(S.sfxLive[id], 0.7);
    S.liveReacts.push({ id, at: performance.now() / 1000 });
    const b = $('#fx-' + id); if (b) { b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 180); }
    if (S.rec && S.rec.state === 'rec') { S.p.sfx.push({ t: S.rec.time(), id }); saveSoon(); }
  }
  function countdown() {
    return new Promise(res => {
      const el = $('#countdown'); let k = 3; el.hidden = false;
      const step = () => {
        if (k === 0) { el.hidden = true; res(); return; }
        el.textContent = k; if (S.mic) S.mic.beep(880, 0.1); k--; setTimeout(step, 850);
      };
      step();
    });
  }
  async function startRec() {
    if (S.rec || S.busy) return;
    S.busy = true;
    try {
      await openMic();
      if (S.mic.ctx.state === 'suspended') await S.mic.ctx.resume();
      PA.Wake.on();
      $('#btnRec').disabled = true;
      await countdown();
      const used = await PA.DB.takesWithChunks(S.p.id);
      const idx = Math.max(-1, ...S.p.takes.map(t => t.idx), ...used) + 1;
      const offset = totalTakeDur();
      if (!S.p.sr) S.p.sr = S.mic.sr;
      S.rec = new PA.Recorder(S.mic, S.p.id, idx, offset);
      S.p.turns.push({ t: offset, m: S.active });
      S.rec.start();
      await saveNow();
      startSpeech();
      S.recSaveTimer = setInterval(saveSoon, 5000);
      setRecUI('rec');
      toast('¡Grabando! Toca el nombre de quien habla cuando cambie el turno.');
    } catch (e) { console.error(e); toast('No se pudo empezar a grabar: ' + e.message, 6000); PA.Wake.off(); setRecUI('ready'); }
    S.busy = false;
  }
  function startSpeech() {
    if (!S.p.autoSubs) return;
    if (S.speech) S.speech.stop();
    S.speech = new PA.Speech(S.p.lang, () => (S.rec ? S.rec.time() : 0), {
      onFinal: ph => { S.p.subs.push(ph); saveSoon(); },
      onInterim: txt => { $('#liveSub').textContent = txt; },
      onError: code => {
        $('#liveSub').textContent = ({
          network: 'Sin internet: no se están sacando subtítulos. Podrás escribirlos al editar.',
          unsupported: 'Este navegador no saca subtítulos automáticos (usa Google Chrome). Podrás escribirlos al editar.',
          'audio-capture': 'En este equipo no se pueden sacar subtítulos mientras se graba. Podrás escribirlos al editar.'
        })[code] || 'El navegador no dejó sacar subtítulos. Podrás escribirlos al editar.';
      }
    });
    S.speech.start();
  }
  function togglePause() {
    if (!S.rec) return;
    if (S.rec.state === 'rec') { S.rec.pause(); if (S.speech) S.speech.stop(); setRecUI('paused'); saveSoon(); }
    else if (S.rec.state === 'paused') { S.rec.resume(); startSpeech(); setRecUI('rec'); }
  }
  function oops() {
    if (!S.rec || S.rec.state !== 'rec') return;
    const r = S.rec.oopsRange();
    S.p.cuts.push({ s: r.s, e: r.e, auto: true }); saveSoon();
    toast(`✂ Se borrará de ${U.fmt1(r.s)} a ${U.fmt1(r.e)}. Repite la frase cuando quieras.`, 4500);
  }
  function moment() {
    if (!S.rec) return;
    const t = S.rec.time(), n = S.p.clips.length + 1;
    S.p.clips.push({ id: U.uid(), name: 'Momento ' + n, s: Math.max(0, t - 40), e: t + 2 }); saveSoon();
    toast(`★ Momento ${n} guardado (los últimos 40 segundos). Lo exportas como clip al final.`);
  }
  async function finishRec() {
    if (!S.rec || S.busy) return;
    S.busy = true; setRecUI('saving');
    if (S.speech) { S.speech.stop(); S.speech = null; }
    clearInterval(S.recSaveTimer);
    const take = await S.rec.stop();
    const err = S.rec.saveError; S.rec = null; PA.Wake.off();
    if (err) toast('Hubo un problema guardando parte del audio: ' + err.message, 7000);
    if (take.samples > take.sr * 0.3) S.p.takes.push(take); else await PA.DB.deleteTake(S.p.id, take.idx);
    await saveNow();
    S.busy = false; S.source = null;
    if (!S.p.takes.length) { setRecUI('ready'); toast('La grabación fue muy corta. Intenta de nuevo.'); return; }
    openEditor();
  }
  function setRecUI(st) {
    const rec = st === 'rec', paused = st === 'paused', on = rec || paused;
    $('#btnRec').hidden = on || st === 'saving'; $('#btnRec').disabled = false;
    $('#btnRec').textContent = S.p.takes.length ? '● Seguir grabando' : '● Grabar';
    $('#btnPause').disabled = !on; $('#btnPause').textContent = paused ? '▶ Continuar' : '❚❚ Pausa';
    $('#btnOops').disabled = !rec; $('#btnMoment').disabled = !on; $('#btnFinish').disabled = !on;
    $('#recDot').className = 'rec-dot' + (rec ? ' on' : paused ? ' paused' : '');
    $('#recState').textContent = { ready: S.p.takes.length ? 'Listo para seguir grabando' : 'Listo para grabar', rec: 'Grabando', paused: 'En pausa', saving: 'Guardando...' }[st];
  }
  $('#btnRec').onclick = startRec;
  $('#btnPause').onclick = togglePause;
  $('#btnOops').onclick = oops;
  $('#btnMoment').onclick = moment;
  $('#btnFinish').onclick = finishRec;
  $('#btnGoRecord').onclick = () => openRecord();
  $('#btnGoEdit').onclick = () => openEditor();
  $('#btnPrompter').onclick = () => { const p = $('#prompter'); p.hidden = !p.hidden; };
  $('#btnPrompterClose').onclick = () => { $('#prompter').hidden = true; S.prompterPlay = false; $('#btnPrompterPlay').textContent = '▶'; };
  $('#btnPrompterPlay').onclick = () => { S.prompterPlay = !S.prompterPlay; $('#btnPrompterPlay').textContent = S.prompterPlay ? '❚❚' : '▶'; };

  function liveShot(t, n) {
    const mode = S.p.settings.camera || 'auto', L = S.live;
    if (mode === 'wide' || !n) return { type: 'wide', member: -1, age: t - L.since, dur: 10 };
    if (n === 1) {
      if (mode === 'speaker') return { type: 'close', member: 0, age: t - L.since, dur: 10 };
      const c = t % 12; return c < 8 ? { type: 'wide', member: -1, age: c, dur: 8 } : { type: 'close', member: 0, age: c - 8, dur: 4 };
    }
    if (L.member !== S.active) { L.member = S.active; L.type = 'close'; L.since = t; }
    if (mode === 'speaker') L.type = 'close';
    else if (L.type === 'close' && t - L.since > 8) { L.type = 'wide'; L.since = t; }
    else if (L.type === 'wide' && t - L.since > 2.5) { L.type = 'close'; L.since = t; }
    return { type: L.type, member: L.member, age: t - L.since, dur: L.type === 'close' ? 8 : 2.5 };
  }
  function drawRecord() {
    const cv = $('#recCanvas'), [W, H] = fitCanvas(cv, ...stageBox('record'));
    const t = performance.now() / 1000, n = S.assets.members.length;
    S.liveReacts = S.liveReacts.filter(r => t - r.at < 2.3);
    PA.Scene.render(cv.getContext('2d'), W, H, S.assets, {
      t, phase: 'content', level: S.mic ? S.mic.level : 0, active: S.active, shot: liveShot(t, n),
      reacts: S.liveReacts.map(r => ({ id: r.id, age: t - r.at })), sub: null
    });
    if (S.rec) $('#recTime').textContent = U.fmt(S.rec.time());
    if (S.prompterPlay && !$('#prompter').hidden) $('#prompterText').scrollTop += (+$('#prompterSpeed').value) * Math.min(0.1, t - (S.lastT || t));
    S.lastT = t;
  }

  // ---------- Editar ----------
  async function resample16(a, from, to) {
    const len = Math.max(1, Math.round(a.length * to / from)), oc = new OfflineAudioContext(1, len, to);
    const b = oc.createBuffer(1, Math.max(1, a.length), from), d = b.getChannelData(0);
    for (let i = 0; i < a.length; i++) d[i] = a[i] / 32768;
    const s = oc.createBufferSource(); s.buffer = b; s.connect(oc.destination); s.start();
    const f = (await oc.startRendering()).getChannelData(0), out = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) out[i] = Math.max(-32768, Math.min(32767, f[i] * 32767));
    return out;
  }
  async function loadSource(p) {
    const sr = p.sr || (p.takes[0] && p.takes[0].sr) || 48000, arrs = [];
    for (const t of p.takes.slice().sort((a, b) => a.idx - b.idx)) {
      const chunks = await PA.DB.getTakeChunks(p.id, t.idx);
      const n = chunks.reduce((s, c) => s + (c.byteLength >> 1), 0);
      let a = new Int16Array(n), o = 0;
      chunks.forEach(c => { const x = new Int16Array(c); a.set(x, o); o += x.length; });
      t.samples = n;
      if (t.sr && t.sr !== sr) a = await resample16(a, t.sr, sr);
      arrs.push(a);
    }
    const total = arrs.reduce((s, a) => s + a.length, 0), pcm = new Int16Array(total);
    let o = 0; arrs.forEach(a => { pcm.set(a, o); o += a.length; });
    return { pcm, sr, env: PA.computeEnvelope(pcm, sr), dur: total / sr };
  }
  async function openEditor() {
    show('editor');
    if (!S.source) {
      loading('Preparando tu grabación...');
      try { S.source = await loadSource(S.p); }
      catch (e) { console.error(e); closeModal(); toast('No se pudo leer la grabación: ' + e.message, 7000); return; }
      closeModal();
    }
    PA.refineSubs(S.p.subs, S.source.env); saveSoon();
    if (!S.assets) await refreshAssets();
    fillBinds(); S.edT = 0; rebuildComp();
    selectTab('edTabs', curTab('edTabs') || 'subs');
  }
  let rebuildT = null;
  function rebuildSoon() { clearTimeout(rebuildT); rebuildT = setTimeout(rebuildComp, 250); }
  function rebuildComp() {
    if (!S.source || !S.p) return;
    const st = S.p.settings, was = S.player.playing, t = was ? S.player.time() : S.edT;
    S.player.stop();
    S.comp = PA.Comp.build({ project: S.p, source: S.source, format: S.p.format, intro: st.intro ? 3 : 0, outro: st.outro ? 4 : 0 });
    S.mixer = null; S.mixerFor = null;
    S.edT = Math.min(t, S.comp.tl.dur);
    const removed = S.source.dur - S.comp.tl.contentDur;
    $('#edInfo').textContent = `Grabación: ${U.fmt(S.source.dur)} · Video final: ${U.fmt(S.comp.tl.dur)}` + (removed > 1 ? ` (se quitan ${U.fmt(removed)} de silencios y cortes)` : '');
    if (was) play(); else updatePlayBtn();
  }
  async function play() {
    if (!S.comp) return;
    if (S.edT >= S.comp.tl.dur - 0.05) S.edT = 0;
    const comp = S.comp;
    if (S.mixerFor !== comp) { S.mixer = await PA.Comp.mixer(comp); S.mixerFor = comp; }
    if (S.comp !== comp) return;
    await S.player.play(S.mixer, S.edT);
    updatePlayBtn();
  }
  function pause() { if (S.player.playing) { S.edT = S.player.time(); S.player.stop(); } updatePlayBtn(); }
  function updatePlayBtn() { const b = $('#btnPlay'); if (b) b.textContent = S.player.playing ? '❚❚' : '▶'; }
  $('#btnPlay').onclick = () => (S.player.playing ? pause() : play());
  $('#seek').addEventListener('input', e => {
    if (!S.comp) return;
    S.seeking = true;
    if (S.player.playing) { S.player.stop(); S.resumeAfterSeek = true; updatePlayBtn(); }
    S.edT = (+e.target.value / 1000) * S.comp.tl.dur;
  });
  $('#seek').addEventListener('change', () => { S.seeking = false; if (S.resumeAfterSeek) { S.resumeAfterSeek = false; play(); } });
  function drawEditor() {
    if (!S.comp) return;
    const cv = $('#edCanvas'), [W, H] = fitCanvas(cv, ...stageBox('editor'));
    const dur = S.comp.tl.dur;
    let t = S.player.playing ? S.player.time() : S.edT;
    if (S.player.playing) { S.edT = t; if (t >= dur) { S.player.stop(); S.edT = dur; updatePlayBtn(); } }
    PA.Scene.render(cv.getContext('2d'), W, H, Object.assign({}, S.assets, { introDur: S.comp.tl.intro }), S.comp.state(Math.min(t, dur - 0.001)));
    if (!S.seeking) $('#seek').value = Math.round(Math.min(1, t / Math.max(0.01, dur)) * 1000);
    $('#edTime').textContent = `${U.fmt(t)} / ${U.fmt(dur)}`;
  }
  const srcNow = () => (S.comp ? S.comp.state(Math.min(S.edT, S.comp.tl.dur - 0.001)).src : 0);
  function seekSrc(s) {
    if (!S.comp) return;
    pause();
    S.edT = Math.max(0, PA.srcToOut(S.comp.tl, Math.round(s * S.comp.tl.sr)).o / S.comp.tl.sr);
  }
  function renderEdPane(tab) {
    if (!S.p) return;
    if (tab === 'subs') renderSubs(); else if (tab === 'turns') renderTurns();
    else if (tab === 'cuts') renderCuts(); else if (tab === 'clips') renderClips();
  }
  const changed = () => { saveSoon(); rebuildSoon(); };
  function renderSubs() {
    const box = $('#subsList'); box.innerHTML = '';
    S.p.subs.sort((a, b) => a.s - b.s);
    if (!S.p.subs.length) box.append(h('p', { class: 'muted small', text: S.p.autoSubs ? 'No hay subtítulos automáticos (necesitan internet y Google Chrome). Puedes escribirlos aquí: mueve el video a donde empieza la frase y toca "Agregar subtítulo".' : 'Los subtítulos automáticos están apagados. Puedes escribirlos aquí.' }));
    S.p.subs.forEach((ph, i) => box.append(h('div', { class: 'erow' },
      h('button', { class: 'btn small', title: 'Escuchar esta parte', text: '▶ ' + U.fmt1(ph.s), onclick: () => { seekSrc(ph.s); play(); } }),
      h('input', { type: 'text', value: ph.text, oninput: e => { ph.text = e.target.value; changed(); } }),
      h('button', { class: 'btn small ghost', title: 'Mostrar antes', text: '⏪', onclick: () => { ph.s = Math.max(0, ph.s - 0.25); ph.e = Math.max(ph.s + 0.3, ph.e - 0.25); changed(); renderSubs(); } }),
      h('button', { class: 'btn small ghost', title: 'Mostrar después', text: '⏩', onclick: () => { ph.s += 0.25; ph.e += 0.25; changed(); renderSubs(); } }),
      h('button', { class: 'btn small ghost danger', title: 'Borrar', text: '🗑', onclick: () => { S.p.subs.splice(i, 1); changed(); renderSubs(); } }))));
  }
  $('#btnAddSub').onclick = () => {
    const s = srcNow();
    S.p.subs.push({ s, e: Math.min(S.source.dur, s + 2.5), text: 'Escribe aquí', raw: false });
    changed(); renderSubs();
    const row = S.p.subs.sort((a, b) => a.s - b.s).findIndex(x => x.s === s);
    const inp = $$('#subsList input')[row]; if (inp) { inp.focus(); inp.select(); }
  };
  function renderTurns() {
    const box = $('#turnsList'); box.innerHTML = '';
    S.p.turns.sort((a, b) => a.t - b.t);
    S.p.turns.forEach((tr, i) => {
      const sel = h('select', { onchange: e => { tr.m = +e.target.value; changed(); } },
        S.p.members.map((m, k) => h('option', { value: String(k), text: m.name || ('Persona ' + (k + 1)) })));
      sel.value = String(Math.min(tr.m, S.p.members.length - 1));
      box.append(h('div', { class: 'erow' },
        h('button', { class: 'btn small', text: '▶ ' + U.fmt1(tr.t), onclick: () => { seekSrc(tr.t); play(); } }),
        h('span', { class: 'muted small', text: 'habla' }), sel,
        i > 0 ? h('button', { class: 'btn small ghost danger', text: '🗑', onclick: () => { S.p.turns.splice(i, 1); changed(); renderTurns(); } }) : null));
    });
  }
  $('#btnAddTurn').onclick = () => {
    const s = srcNow(), cur = PA.turnAt(PA.sortTurns(S.p.turns, S.p.members.length), s);
    S.p.turns.push({ t: s, m: (cur + 1) % S.p.members.length });
    changed(); renderTurns(); toast('Turno agregado. Elige en la lista quién habla.');
  };
  function renderCuts() {
    const box = $('#cutsList'); box.innerHTML = '';
    S.p.cuts.sort((a, b) => a.s - b.s);
    if (!S.p.cuts.length) box.append(h('p', { class: 'muted small', text: 'No hay cortes. Se crean con "✂ Me equivoqué" mientras grabas o con el botón de abajo.' }));
    S.p.cuts.forEach((c, i) => {
      const adj = (k, d) => () => { c[k] = Math.max(0, Math.min(S.source.dur, c[k] + d)); if (c.e < c.s + 0.1) c.e = c.s + 0.1; changed(); renderCuts(); };
      box.append(h('div', { class: 'erow' },
        h('span', { class: 't', text: `${U.fmt1(c.s)} → ${U.fmt1(c.e)}` }), h('span', { class: 'muted small', text: `(${(c.e - c.s).toFixed(1)} s)` }),
        h('span', { class: 'spacer' }),
        h('span', { class: 'small muted', text: 'inicio' }), h('button', { class: 'btn small ghost', text: '−', onclick: adj('s', -0.25) }), h('button', { class: 'btn small ghost', text: '+', onclick: adj('s', 0.25) }),
        h('span', { class: 'small muted', text: 'fin' }), h('button', { class: 'btn small ghost', text: '−', onclick: adj('e', -0.25) }), h('button', { class: 'btn small ghost', text: '+', onclick: adj('e', 0.25) }),
        h('button', { class: 'btn small', text: '▶ Escuchar', onclick: () => { seekSrc(Math.max(0, c.s - 2)); play(); } }),
        h('button', { class: 'btn small ghost danger', text: 'Deshacer', onclick: () => { S.p.cuts.splice(i, 1); changed(); renderCuts(); } })));
    });
  }
  $('#btnAddCut').onclick = () => {
    const s = srcNow();
    S.p.cuts.push({ s, e: Math.min(S.source.dur, s + 2) }); changed(); renderCuts();
    toast('Corte agregado. Ajusta el inicio y el fin con − y +.');
  };
  function renderClips() {
    const box = $('#clipsList'); box.innerHTML = '';
    if (!S.p.clips.length) box.append(h('p', { class: 'muted small', text: 'No hay clips todavía.' }));
    S.p.clips.forEach((c, i) => {
      const adj = (k, d) => () => {
        c[k] = Math.max(0, Math.min(S.source.dur, c[k] + d));
        if (c.e < c.s + 3) { if (k === 's') c.s = Math.max(0, c.e - 3); else c.e = c.s + 3; }
        saveSoon(); renderClips();
      };
      box.append(h('div', { class: 'erow' },
        h('input', { type: 'text', value: c.name, oninput: e => { c.name = e.target.value; saveSoon(); } }),
        h('span', { class: 't', text: `${U.fmt(c.s)} → ${U.fmt(Math.min(c.e, S.source.dur))}` }),
        h('span', { class: 'small muted', text: 'inicio' }), h('button', { class: 'btn small ghost', text: '−', onclick: adj('s', -2) }), h('button', { class: 'btn small ghost', text: '+', onclick: adj('s', 2) }),
        h('span', { class: 'small muted', text: 'fin' }), h('button', { class: 'btn small ghost', text: '−', onclick: adj('e', -2) }), h('button', { class: 'btn small ghost', text: '+', onclick: adj('e', 2) }),
        h('button', { class: 'btn small', text: '▶', onclick: () => { seekSrc(c.s); play(); } }),
        h('button', { class: 'btn small primary', text: '⬇ Exportar', onclick: () => openExport({ kind: 'clip', clipId: c.id }) }),
        h('button', { class: 'btn small ghost danger', text: '🗑', onclick: () => { S.p.clips.splice(i, 1); saveSoon(); renderClips(); } })));
    });
  }
  $('#btnAddClip').onclick = () => {
    const s = srcNow();
    S.p.clips.push({ id: U.uid(), name: 'Clip ' + (S.p.clips.length + 1), s, e: Math.min(S.source.dur, s + 30) });
    saveSoon(); renderClips();
  };
  $('#btnMoreRec').onclick = () => { pause(); openRecord(); };
  $('#btnEditSetup').onclick = () => { pause(); openSetup('members'); };
  $('#btnThumb').onclick = async () => {
    if (!S.comp) return;
    pause();
    const [W, H] = PA.Scene.sizeFor(S.p.format, 1080);
    const b = await PA.Export.thumbnail(S.comp, S.assets, Math.min(S.edT, S.comp.tl.dur - 0.01), W, H);
    U.download(b, `${U.safeName(S.p.name)}-miniatura.png`);
    toast('Miniatura descargada (el cuadro actual, sin subtítulos). Mueve la barra para elegir otro momento.', 5000);
  };

  // ---------- Exportar ----------
  function openExport(pre = {}) {
    if (!S.comp) return;
    pause();
    const clips = S.p.clips;
    let kind = pre.kind || 'full', fmtTouched = false;
    const radio = (val, label, sub) => h('label', {},
      h('input', { type: 'radio', name: 'xk', value: val, checked: kind === val, onchange: () => { kind = val; upd(); } }),
      h('div', {}, h('b', { text: label }), sub ? h('div', { class: 'muted small', text: sub }) : null));
    const clipSel = h('select', {}, clips.map(c => h('option', { value: c.id, text: `${c.name} (${U.fmt(c.s)} → ${U.fmt(c.e)})` })));
    if (pre.clipId) clipSel.value = pre.clipId;
    const fmtSel = h('select', { onchange: () => { fmtTouched = true; } },
      [['vertical', 'Vertical 9:16 (TikTok, Reels, Shorts)'], ['horizontal', 'Horizontal 16:9 (YouTube)'], ['square', 'Cuadrado 1:1 (Facebook)']].map(([v, t]) => h('option', { value: v, text: t })));
    const qSel = h('select', {}, h('option', { value: '1080', text: '1080p (mejor calidad)' }), h('option', { value: '720', text: '720p (más rápido y pesa menos)' }));
    const subsChk = h('input', { type: 'checkbox', checked: S.p.settings.subs !== false });
    const srtChk = h('input', { type: 'checkbox', checked: S.p.subs.length > 0 });
    const opts = h('div', { class: 'opts' },
      radio('full', 'Episodio completo (video MP4)', `Dura ${U.fmt(S.comp.tl.dur)}`),
      clips.length ? radio('clip', 'Un clip corto', null) : null, clips.length ? clipSel : null,
      clips.length > 1 ? radio('allclips', `Todos los clips (${clips.length} videos)`) : null,
      radio('mp3', 'Solo audio MP3', 'Para Spotify u otras apps de podcast'),
      radio('srt', 'Solo subtítulos (.srt)', 'Para subirlos aparte a YouTube'));
    const vidOpts = h('div', {}, h('label', { class: 'field' }, 'Formato', fmtSel), h('label', { class: 'field' }, 'Calidad', qSel),
      h('label', { class: 'row' }, subsChk, 'Subtítulos dentro del video'), h('label', { class: 'row' }, srtChk, 'Descargar también el archivo de subtítulos (.srt)'));
    const bar = h('div'), info = h('p', { class: 'small muted' });
    const prog = h('div', { hidden: true }, h('div', { class: 'bar' }, bar), info);
    const result = h('div');
    const btnGo = h('button', { class: 'btn primary', text: '⬇ Exportar' });
    const btnClose = h('button', { class: 'btn ghost', text: 'Cerrar' });
    function upd() {
      vidOpts.hidden = kind === 'mp3' || kind === 'srt';
      clipSel.disabled = kind !== 'clip';
      if (!fmtTouched) fmtSel.value = (kind === 'clip' || kind === 'allclips') ? 'vertical' : S.p.format;
    }
    upd();
    btnClose.onclick = () => { if (S.exporting) { S.cancelExport = true; info.textContent = 'Cancelando...'; } else closeModal(); };
    btnGo.onclick = async () => {
      btnGo.disabled = true; opts.hidden = true; vidOpts.hidden = true; prog.hidden = false; result.innerHTML = '';
      btnClose.textContent = 'Cancelar';
      PA.Wake.on();
      try {
        const files = await runExport(kind, { fmt: fmtSel.value, q: +qSel.value, subs: subsChk.checked, srt: srtChk.checked, clipId: clipSel.value },
          (label, p, eta) => { bar.style.width = Math.round(p * 100) + '%'; info.textContent = `${label} ${Math.round(p * 100)}%` + (eta != null ? ` · faltan unos ${U.fmt(eta)}` : ''); });
        info.textContent = '¡Listo! Ya se descargó.';
        bar.style.width = '100%';
        files.forEach(f => {
          const row = h('div', { class: 'erow' }, h('span', { text: `${f.name} (${(f.blob.size / 1048576).toFixed(1)} MB)` }), h('span', { class: 'spacer' }),
            h('button', { class: 'btn small', text: 'Descargar de nuevo', onclick: () => U.download(f.blob, f.name) }));
          if (navigator.canShare && /video|audio/.test(f.blob.type)) {
            try {
              const file = new File([f.blob], f.name, { type: f.blob.type });
              if (navigator.canShare({ files: [file] })) row.append(h('button', { class: 'btn small primary', text: 'Compartir', onclick: () => navigator.share({ files: [file] }).catch(() => { }) }));
            } catch (e) { }
          }
          result.append(row);
          if (f.name.endsWith('.webm')) result.append(h('p', { class: 'small muted', text: 'Tu navegador creó el video en formato WebM. Si alguna app no lo acepta, ábrelo en CapCut y guárdalo en MP4, o usa Google Chrome actualizado.' }));
        });
      } catch (e) {
        console.error(e);
        info.textContent = e.message === 'cancelado' ? 'Exportación cancelada.' : 'No se pudo exportar: ' + (e.message || e);
        opts.hidden = false; upd();
      }
      PA.Wake.off();
      S.exporting = false; btnGo.disabled = false; btnClose.textContent = 'Cerrar';
    };
    modal([h('h2', { text: 'Exportar' }), opts, vidOpts, prog, result,
      h('p', { class: 'muted small', text: 'Deja esta pantalla abierta mientras se crea el video. Si el navegador pregunta por descargar varios archivos, toca "Permitir".' }),
      h('div', { class: 'actions' }, btnClose, btnGo)], { locked: true });
  }
  async function runExport(kind, o, onProg) {
    S.exporting = true; S.cancelExport = false;
    const st = S.p.settings, base = `${U.safeName(S.p.name)}-${U.safeName(S.p.episode)}`;
    const cancel = () => S.cancelExport;
    const files = [];
    try {
      if (kind === 'mp3' || kind === 'srt') {
        const comp = PA.Comp.build({ project: S.p, source: S.source, format: S.p.format, intro: st.intro ? 3 : 0, outro: st.outro ? 4 : 0 });
        if (kind === 'srt') {
          if (!comp.cues.length) throw new Error('Este episodio no tiene subtítulos todavía.');
          const b = PA.Export.srt(comp); U.download(b, base + '.srt'); files.push({ name: base + '.srt', blob: b });
        } else {
          const r = await PA.Export.audio({ comp, format: 'mp3', isCancelled: cancel, onProgress: (p, eta) => onProg('Creando audio', p, eta) });
          const n = `${base}.${r.ext}`; U.download(r.blob, n); files.push({ name: n, blob: r.blob });
        }
        return files;
      }
      const jobs = [];
      if (kind === 'full') jobs.push({ name: base, range: null, intro: st.intro ? 3 : 0, outro: st.outro ? 4 : 0 });
      const addClip = c => jobs.push({ name: `${base}-${U.safeName(c.name)}`, range: [c.s, Math.min(c.e, S.source.dur)], intro: 0, outro: 0 });
      if (kind === 'clip') { const c = S.p.clips.find(x => x.id === o.clipId); if (!c) throw new Error('Elige un clip.'); addClip(c); }
      if (kind === 'allclips') S.p.clips.forEach(addClip);
      for (let j = 0; j < jobs.length; j++) {
        const job = jobs[j];
        const comp = PA.Comp.build({ project: S.p, source: S.source, format: o.fmt, range: job.range, intro: job.intro, outro: job.outro });
        if (comp.tl.contentDur < 0.5) throw new Error('Esa parte quedó vacía (todo fue cortado).');
        const [W, H] = PA.Scene.sizeFor(o.fmt, o.q);
        const label = jobs.length > 1 ? `Video ${j + 1} de ${jobs.length}:` : 'Creando video:';
        const r = await PA.Export.video({ comp, assets: S.assets, W, H, fps: 30, noSubs: !o.subs, isCancelled: cancel, onProgress: (p, eta) => onProg(label, p, eta) });
        const n = `${job.name}.${r.ext}`;
        U.download(r.blob, n); files.push({ name: n, blob: r.blob });
        if (o.srt && comp.cues.length) { const b = PA.Export.srt(comp); const sn = job.name + '.srt'; U.download(b, sn); files.push({ name: sn, blob: b }); }
      }
      return files;
    } finally { S.exporting = false; }
  }
  $('#btnExport').onclick = () => openExport();

  // ---------- Teclado ----------
  document.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!$('#modal').hidden) return;
    const k = e.key.toLowerCase();
    if (S.view === 'record') {
      if (k >= '1' && k <= '4') { e.preventDefault(); setActive(+k - 1); }
      else if (k === ' ') { e.preventDefault(); if (S.rec) togglePause(); }
      else if (k === 'e') oops();
      else if (k === 'm') moment();
      else { const fx = PA.SFX_LIST.find(f => f.key === k); if (fx) fireSfx(fx.id); }
    } else if (S.view === 'editor' && k === ' ') { e.preventDefault(); S.player.playing ? pause() : play(); }
  });

  // ---------- Instalar como app y funcionar sin internet ----------
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#btnInstall').hidden = false; });
  $('#btnInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) { } installEvt = null; $('#btnInstall').hidden = true; };
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('sin modo offline', e));
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });

  $('#btnNew').onclick = createProject;
  bindAll();
  show('home', true);
  renderHome();
  requestAnimationFrame(loop);
})();
