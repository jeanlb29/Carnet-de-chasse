'use strict';
// Sorties : démarrer / terminer une sortie, saisie rapide sur le terrain, sorties passées ou bredouilles,
// conditions du jour et « Où aller aujourd'hui ? ».

const Outings = (() => {
  let active = null;
  let quickSpecies = null;
  let timer = null;
  let todayCache = null;

  const nowHM = () => new Date().toTimeString().slice(0, 5);
  const minutes = (a, b) => { if (!a || !b) return null; const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); return (h2 * 60 + m2) - (h1 * 60 + m1); };
  const fmtDur = m => m == null || m < 0 ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  const catchesOf = o => state.catches.filter(c => c.outingId === o.id);

  function setMode(m) {
    $('#sortie-home').hidden = m !== 'home';
    $('#sortie-live').hidden = m !== 'live';
    $('#outing-form').hidden = m !== 'outing';
    $('#catch-form').hidden = m !== 'catch';
    clearInterval(timer);
    if (m === 'live') timer = setInterval(updateChrono, 30000);
  }

  async function loadActive() {
    const m = await DB.get('meta', 'active-outing');
    active = m?.value ? await DB.get('outings', m.value) : null;
    if (active && (active.deleted || active.end)) active = null;
  }

  function home() {
    if (active) { renderLive(); setMode('live'); }
    else { renderHome(); setMode('home'); }
  }

  /* ---------- Toutes les sorties (réelles + reconstituées depuis les prises sans sortie) ---------- */

  function allSessions() {
    const real = state.outings.map(o => {
      const cs = catchesOf(o);
      return { ...o, real: true, catches: cs, cond: o.cond || cs.find(c => c.cond)?.cond || null };
    });
    const groups = {};
    for (const c of state.catches) {
      if (c.outingId && state.outings.some(o => o.id === c.outingId)) continue;
      const k = c.date + '|' + (c.spotId || '');
      (groups[k] = groups[k] || { id: 'v-' + k, date: c.date, spotId: c.spotId, real: false, catches: [] }).catches.push(c);
    }
    const virtual = Object.values(groups).map(g => {
      const c0 = g.catches.find(c => c.cond) || g.catches[0];
      return { ...g, cond: c0.cond || null, conditions: { wind: c0.wind, swell: c0.swell, waterTemp: c0.waterTemp, coef: c0.coef, tide: c0.tide } };
    });
    return [...real, ...virtual].sort((a, b) => (b.date + (b.start || '')).localeCompare(a.date + (a.start || '')));
  }

  /* ---------- Accueil : conditions du jour + où aller ---------- */

  function renderHome() {
    const last = allSessions()[0];
    const empty = !state.spots.length && !state.catches.length;
    $('#sortie-home').innerHTML = `
      ${empty ? `<div class="card welcome"><b>Bienvenue !</b><p>Importe ton fichier de données (spots et historique) pour démarrer avec tout ton carnet.</p>
        <label class="button primary">Importer mon fichier de données<input type="file" accept="application/json,.json" hidden data-act="import"></label></div>` : ''}
      <div class="card today" id="today"><p class="hint">Chargement des conditions du jour…</p></div>
      <div class="actions">
        <button class="primary big" data-act="start">▶ Démarrer une sortie</button>
        <button class="secondary" data-act="catch">Ajouter une prise</button>
        <button class="secondary" data-act="past">Noter une sortie passée ou bredouille</button>
      </div>
      ${last ? `<p class="hint center">Dernière sortie : ${fmtDate(last.date)}${spotById(last.spotId) ? ' · ' + esc(spotById(last.spotId).name) : ''} · ${last.catches.length ? last.catches.length + ' prise' + (last.catches.length > 1 ? 's' : '') : 'bredouille'}</p>` : ''}`;
    renderToday();
  }

  async function renderToday() {
    const box = $('#today');
    const placed = state.spots.filter(s => s.lat != null);
    if (!placed.length) { box.innerHTML = '<p class="hint">Place au moins un spot sur la carte pour voir les conditions.</p>'; return; }
    const lat = +(placed.reduce((s, p) => s + p.lat, 0) / placed.length).toFixed(3);
    const lng = +(placed.reduce((s, p) => s + p.lng, 0) / placed.length).toFixed(3);
    const h = new Date().getHours();
    const tomorrow = h >= 19;
    const date = tomorrow ? (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); })() : Cond.today();
    const time = tomorrow ? '09:00' : `${String(Math.max(h, 7)).padStart(2, '0')}:00`;
    let c;
    try {
      if (!navigator.onLine) throw new Error();
      c = todayCache?.key === date + time ? todayCache.c : await Cond.get(lat, lng, date, time);
      todayCache = { key: date + time, c };
    } catch {
      box.innerHTML = '<p class="hint">Conditions du jour indisponibles (pas de réseau). Tu peux quand même démarrer ta sortie.</p>';
      return;
    }
    const verdict = c.clarity.score >= 60 && (c.swell ?? 0) < 1.5 && (c.windKn ?? 0) < 18 ? ['go', 'Ça vaut le coup']
      : c.clarity.score >= 40 && (c.swell ?? 0) < 2.2 && (c.windKn ?? 0) < 25 ? ['mid', 'Jouable, à voir sur place'] : ['no', 'Mieux vaut attendre'];
    box.innerHTML = `
      <div class="today-head">
        <div><small>${tomorrow ? 'Demain matin' : 'Aujourd\'hui, ' + time}</small><b class="verdict ${verdict[0]}">${verdict[1]}</b></div>
        <div class="clarity ${c.clarity.label.toLowerCase()}"><b>${c.clarity.score}</b><small>clarté ${c.clarity.label.toLowerCase()}</small></div>
      </div>
      <div class="chips">
        ${c.wind ? `<span>💨 ${esc(c.wind)}${c.gustKn ? ' (raf. ' + Math.round(c.gustKn) + ')' : ''}</span>` : ''}
        ${c.swell != null ? `<span>🌊 Houle ${String(c.swell).replace('.', ',')} m</span>` : ''}
        ${c.waterTemp != null ? `<span>🌡️ Eau ${String(c.waterTemp).replace('.', ',')} °C</span>` : ''}
        ${c.coef ? `<span>Coef ≈ ${c.coef}</span>` : ''}
        ${c.weather ? `<span>${esc(c.weather)}</span>` : ''}
        ${c.rain72 ? `<span>🌧️ ${String(c.rain72).replace('.', ',')} mm sur 3 j</span>` : ''}
      </div>
      ${c.tides.length ? `<div class="tides">${c.tides.map(t => `<span><small>${t.type === 'PM' ? 'Pleine mer' : 'Basse mer'}</small><b>${t.time.replace(':', 'h')}</b></span>`).join('')}</div>` : ''}
      ${whereToGo(c)}
      <p class="fine">Estimations Open-Meteo, horaires de marée à ±20 min. Vérifie toujours sur place et avec le SHOM.</p>`;
  }

  // Note les spots selon tes sorties passées dans des conditions proches de celles du jour.
  function whereToGo(today) {
    const sessions = allSessions().filter(s => s.spotId && s.cond && spotById(s.spotId));
    if (sessions.length < 3) {
      return `<div class="where"><h3>Où aller ?</h3><p class="hint">Encore ${3 - sessions.length} sortie${3 - sessions.length > 1 ? 's' : ''} avec conditions et je pourrai te conseiller un spot. Les anciennes prises se complètent toutes seules quand tu as du réseau.</p></div>`;
    }
    const sim = s => {
      const k = s.cond;
      let x = Math.exp(-Math.abs((k.swell ?? 1) - (today.swell ?? 1)) / 0.6);
      if ((k.windKn ?? 0) > 8 || (today.windKn ?? 0) > 8) {
        const d = ((k.windDeg ?? 0) - (today.windDeg ?? 0)) * Math.PI / 180;
        x *= 0.5 + 0.5 * Math.cos(d);
      }
      x *= Math.exp(-Math.abs((k.coef ?? 70) - (today.coef ?? 70)) / 30);
      if (k.tide && today.tide) x *= k.tide === today.tide ? 1 : 0.7;
      return x;
    };
    const per = {};
    for (const s of sessions) {
      const p = per[s.spotId] || (per[s.spotId] = { S: 0, T: 0, n: 0, ok: 0, fish: 0 });
      const w = sim(s);
      p.T += w; p.S += w * (s.catches.length ? 1 : 0);
      if (w > 0.35) { p.n++; if (s.catches.length) { p.ok++; p.fish += s.catches.length; } }
    }
    // Bonus si la fiche du spot dit qu'il est abrité du vent du jour, malus s'il y est exposé.
    const sector = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(((today.windDeg ?? 0) % 360) / 45) % 8];
    const shelterFactor = id => {
      const sh = spotById(id)?.shelter;
      if (!sh?.length || (today.windKn ?? 0) < 10) return 1;
      return sh.includes(sector) ? 1.2 : 0.8;
    };
    const ranked = Object.entries(per).map(([id, p]) => ({ id, score: Math.min(0.99, (p.S + 0.5) / (p.T + 1) * shelterFactor(id)), sheltered: shelterFactor(id) > 1, ...p }))
      .sort((a, b) => b.score - a.score).slice(0, 3);
    return `<div class="where"><h3>Où aller ?</h3><ol>${ranked.map(r => `
      <li><b>${esc(spotById(r.id).name)}</b> <span class="pct">${Math.round(r.score * 100)} %</span>
      <small>${r.sheltered ? 'abrité du vent du jour · ' : ''}${r.n ? `${r.n} sortie${r.n > 1 ? 's' : ''} dans des conditions proches, ${r.ok} avec prise${r.ok > 1 ? 's' : ''}` : 'peu de sorties comparables'}</small></li>`).join('')}</ol></div>`;
  }

  /* ---------- Sortie en cours ---------- */

  function updateChrono() {
    const el = $('#chrono');
    if (el && active) el.textContent = fmtDur(minutes(active.start, nowHM()));
  }

  function speciesByFrequency() {
    const n = {};
    state.catches.forEach(c => (n[c.species] = (n[c.species] || 0) + 1));
    return [...state.species].sort((a, b) => (n[b.name] || 0) - (n[a.name] || 0) || a.name.localeCompare(b.name, 'fr'));
  }

  function renderLive() {
    const spot = spotById(active.spotId);
    const cs = catchesOf(active);
    const k = active.conditions || {};
    $('#sortie-live').innerHTML = `
      <div class="card live-head">
        <div><small>En sortie depuis ${active.start.replace(':', 'h')}</small>
          <b>${spot ? esc(spot.name) : 'Spot non précisé'}</b></div>
        <div class="chrono" id="chrono">${fmtDur(minutes(active.start, nowHM()))}</div>
      </div>
      ${Object.keys(k).length ? `<div class="chips">${[k.wind && '💨 ' + esc(k.wind), k.swell != null && '🌊 ' + String(k.swell).replace('.', ',') + ' m', k.waterTemp != null && '🌡️ ' + String(k.waterTemp).replace('.', ',') + ' °C', k.tide && esc(k.tide), k.coef && 'coef ≈ ' + k.coef].filter(Boolean).map(x => `<span>${x}</span>`).join('')}</div>` : ''}
      <h2>Ajouter une prise</h2>
      <div class="species-grid">${speciesByFrequency().map(s => `<button type="button" data-sp="${esc(s.name)}" class="${quickSpecies === s.name ? 'on' : ''}">${esc(s.name)}</button>`).join('')}</div>
      <div id="quick" class="card" ${quickSpecies ? '' : 'hidden'}>
        <h3>${esc(quickSpecies || '')}</h3>
        <div class="row">
          <label>Poids (g) <input type="number" id="q-weight" inputmode="numeric" min="0" step="10"></label>
          <label>Taille (cm) <input type="number" id="q-length" inputmode="decimal" min="0" step="0.5"></label>
        </div>
        <div id="q-info" class="hint"></div>
        <div class="actions row3">
          <button type="button" class="primary" data-act="q-save">Valider</button>
          <button type="button" class="secondary" data-act="q-details">Détails</button>
          <button type="button" class="secondary" data-act="q-cancel">Annuler</button>
        </div>
      </div>
      <h2>Prises de la sortie <small>(${cs.length})</small></h2>
      ${cs.length ? `<ul class="list compact">${cs.map(c => `<li><span class="grow"><b>${esc(c.species)}</b> ${c.weight ? fmtWeight(c.weight) : ''}${c.length ? ' · ' + c.length + ' cm' : ''}</span><small>${c.time ? c.time.replace(':', 'h') : ''}</small></li>`).join('')}</ul>` : '<p class="hint">Pas encore de prise. Bonne chasse !</p>'}
      <div class="actions">
        <button type="button" class="secondary" data-act="end">■ Terminer la sortie</button>
      </div>`;
    if (quickSpecies) setTimeout(() => $('#q-length')?.focus(), 50);
  }

  function quickInfo() {
    const w = Number($('#q-weight').value), l = Number($('#q-length').value);
    const sp = speciesByName(quickSpecies), p = lwParams(quickSpecies);
    const bits = [];
    if (sp?.maille && l && l < sp.maille) bits.push(`<span class="bad">⚠️ Sous la maille (${sp.maille} cm)</span>`);
    if (p && l && !w) bits.push(`≈ ${fmtWeight(Math.round(p.a * Math.pow(l, p.b) / 10) * 10)} estimé`);
    if (p && w && !l) bits.push(`≈ ${String(Math.round(Math.pow(w / p.a, 1 / p.b) * 2) / 2).replace('.', ',')} cm estimé`);
    $('#q-info').innerHTML = bits.join(' · ');
  }

  async function quickSave() {
    let w = Number($('#q-weight').value) || null, l = Number($('#q-length').value) || null;
    let estimated;
    const p = lwParams(quickSpecies);
    if (p && l && !w) { w = Math.round(p.a * Math.pow(l, p.b) / 10) * 10; estimated = 'weight'; }
    const c = await DB.put('catches', {
      date: active.date, time: nowHM(), species: quickSpecies, weight: w, length: l,
      spotId: active.spotId, outingId: active.id, createdAt: new Date().toISOString(),
      ...(estimated ? { estimated } : {}),
      ...['tide', 'coef', 'weather', 'wind', 'swell', 'waterTemp'].reduce((o, k) => (o[k] = active.conditions?.[k] ?? null, o), {}),
    });
    const sp = quickSpecies;
    quickSpecies = null;
    await load();
    const rec = recordIds().has(c.id);
    const under = underMaille(c) ? ' ⚠️ Sous la maille' : '';
    const regs = regulationWarnings(c);
    toast([(rec ? `🏆 Nouveau record pour ${sp} !` : `${sp} enregistré${estimated ? ' (poids estimé)' : ''}`) + under, ...regs].join('\n'), regs.length ? 5000 : 2500);
    renderLive(); renderJournal(); renderSettings();
    enrichCatch(c.id);
  }

  async function endOuting(btn) {
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1'; btn.textContent = 'Confirmer la fin de sortie';
      setTimeout(() => { if (btn.isConnected) { btn.dataset.confirm = ''; btn.textContent = '■ Terminer la sortie'; } }, 4000);
      return;
    }
    active.end = nowHM();
    await DB.put('outings', active);
    await DB.put('meta', { id: 'active-outing', value: null });
    const n = catchesOf(active).length;
    active = null;
    await load(); renderJournal();
    toast(n ? `Sortie terminée : ${n} prise${n > 1 ? 's' : ''}` : 'Sortie terminée (bredouille)');
    home();
  }

  /* ---------- Formulaire de sortie (démarrer / passée / modifier) ---------- */

  function fillGearLists() {
    const uniq = k => [...new Set(state.outings.map(o => o[k]).filter(Boolean))];
    $('#dl-speargun').innerHTML = uniq('speargun').map(v => `<option value="${esc(v)}">`).join('');
    $('#dl-wetsuit').innerHTML = uniq('wetsuit').map(v => `<option value="${esc(v)}">`).join('');
  }

  function openOutingForm(mode, o) {
    const f = $('#outing-form');
    f.reset();
    f.mode.value = mode; f.id.value = o?.id || '';
    f.spot.innerHTML = '<option value="">— Aucun —</option>' + state.spots.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    fillGearLists();
    const prev = state.outings[0];
    f.date.value = o?.date || today();
    f.start.value = o?.start || (mode === 'start' ? nowHM() : '');
    f.end.value = o?.end || '';
    f.spot.value = o?.spotId || $('#catch-form').spot.value || '';
    f.speargun.value = o?.speargun ?? prev?.speargun ?? '';
    f.wetsuit.value = o?.wetsuit ?? prev?.wetsuit ?? '';
    f.visibility.value = o?.visibility ?? '';
    f.notes.value = o?.notes || '';
    f.bredouille.value = o?.bredouille ? '1' : '';
    $$('.past-only', f).forEach(el => (el.hidden = mode === 'start'));
    f.date.disabled = mode === 'start';
    $('#outing-title').textContent = { start: 'Démarrer une sortie', past: 'Sortie passée', edit: 'Modifier la sortie' }[mode];
    $('#btn-outing-save').textContent = { start: '▶ C\'est parti', past: 'Enregistrer', edit: 'Enregistrer' }[mode];
    show('saisie'); setMode('outing');
  }

  async function fetchOutingConditions(id) {
    const o = await DB.get('outings', id);
    if (!o?.spotId || !navigator.onLine) return;
    try {
      const c = await conditionsFor(o.spotId, o.date, o.start || '12:00');
      o.conditions = { tide: c.tide, coef: c.coef, weather: c.weather, wind: c.wind, swell: c.swell, waterTemp: c.waterTemp, clarity: c.clarity.label, tides: c.tides };
      o.cond = { windKn: c.windKn, windDeg: c.windDeg, swell: c.swell, coef: c.coef, tide: c.tide, clarity: c.clarity.score, rain72: c.rain72 };
      await DB.put('outings', o);
      if (active?.id === id) { active = o; if (!$('#sortie-live').hidden && !quickSpecies) renderLive(); }
      await load();
    } catch { /* hors ligne : on réessaiera plus tard */ }
  }

  async function saveOuting(e) {
    e.preventDefault();
    const f = e.target, mode = f.mode.value;
    const o = (f.id.value && await DB.get('outings', f.id.value)) || { createdAt: new Date().toISOString() };
    const spotChanged = o.spotId !== (f.spot.value || null) || o.date !== f.date.value;
    Object.assign(o, {
      date: f.date.value, start: f.start.value || null, end: mode === 'start' ? null : (f.end.value || null),
      spotId: f.spot.value || null, speargun: f.speargun.value.trim() || null, wetsuit: f.wetsuit.value.trim() || null,
      visibility: f.visibility.value ? Number(f.visibility.value) : null, notes: f.notes.value.trim() || null,
      bredouille: mode !== 'start' && f.bredouille.value === '1',
    });
    if (spotChanged) { delete o.cond; delete o.conditions; }
    await DB.put('outings', o);
    if (mode === 'start') {
      await DB.put('meta', { id: 'active-outing', value: o.id });
      active = o;
    }
    await load(); renderJournal();
    if (!o.cond) fetchOutingConditions(o.id);
    if (mode === 'start') { toast('Sortie démarrée, bonne chasse !'); home(); }
    else if (mode === 'past' && !o.bredouille) {
      toast('Sortie enregistrée, ajoute tes prises');
      resetForm();
      const cf = $('#catch-form');
      cf.outingId.value = o.id; cf.date.value = o.date; cf.spot.value = o.spotId || '';
      updateMailleInfo(); setMode('catch');
    } else { toast('Sortie enregistrée'); if (mode === 'edit') show('journal'); home(); }
  }

  /* ---------- Trace GPS (GPX de montre ou d'appli) ---------- */

  let gpxTarget = null;
  function haversine(a, b) {
    const R = 6371, r = x => x * Math.PI / 180;
    const dLat = r(b[0] - a[0]), dLng = r(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  async function importGPX(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !gpxTarget) return;
    try {
      const xml = new DOMParser().parseFromString(await file.text(), 'application/xml');
      let pts = [...xml.querySelectorAll('trkpt, rtept')].map(p => [+p.getAttribute('lat'), +p.getAttribute('lon')])
        .filter(([a, b]) => isFinite(a) && isFinite(b));
      if (pts.length < 2) throw new Error();
      let km = 0;
      for (let i = 1; i < pts.length; i++) km += haversine(pts[i - 1], pts[i]);
      const step = Math.ceil(pts.length / 1500);
      pts = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]);
      const o = await DB.get('outings', gpxTarget);
      o.track = pts; o.trackKm = Math.round(km * 10) / 10;
      await DB.put('outings', o);
      await load(); renderOutingsList();
      toast(`Trace importée : ${String(o.trackKm).replace('.', ',')} km`);
    } catch { toast('Fichier GPX non reconnu'); }
  }

  /* ---------- Journal des sorties ---------- */

  function renderOutingsList() {
    const fs = $('#filter-species').value, fp = $('#filter-spot').value;
    const list = allSessions().filter(s => (!fp || s.spotId === fp) && (!fs || s.catches.some(c => c.species === fs)));
    const withFish = list.filter(s => s.catches.length).length;
    const durs = list.map(s => minutes(s.start, s.end)).filter(m => m > 0);
    const fishTimed = list.filter(s => minutes(s.start, s.end) > 0).reduce((n, s) => n + s.catches.length, 0);
    $('#summary').innerHTML = `
      <div><b>${list.length}</b><span>sortie${list.length > 1 ? 's' : ''}</span></div>
      <div><b>${list.length ? Math.round(withFish / list.length * 100) : 0} %</b><span>avec prise</span></div>
      <div><b>${durs.length ? (fishTimed / (durs.reduce((a, b) => a + b, 0) / 60)).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : '–'}</b><span>prises / heure</span></div>`;
    $('#outings-list').innerHTML = list.length ? list.map(s => {
      const spot = spotById(s.spotId), k = s.conditions || {};
      const dur = fmtDur(minutes(s.start, s.end));
      const sp = Object.entries(s.catches.reduce((m, c) => (m[c.species] = (m[c.species] || 0) + 1, m), {}))
        .map(([n, x]) => esc(n) + (x > 1 ? ' ×' + x : '')).join(', ');
      return `<li class="catch">
        <div class="catch-head"><b>${fmtDate(s.date)}</b>${active?.id === s.id ? '<span class="badge rec">En cours</span>' : ''}
          ${s.catches.length ? `<span class="badge ok">${s.catches.length} prise${s.catches.length > 1 ? 's' : ''}</span>` : '<span class="badge none">Bredouille</span>'}</div>
        <div class="catch-sub">${spot ? '📍 ' + esc(spot.name) : 'Spot non précisé'}${s.start ? ' · ' + s.start.replace(':', 'h') : ''}${dur ? ' · ' + dur : ''}</div>
        ${sp ? `<div class="catch-meta">${sp}</div>` : ''}
        <div class="catch-extras">${[k.wind && '💨 ' + esc(k.wind), k.swell != null && '🌊 ' + String(k.swell).replace('.', ',') + ' m', k.waterTemp != null && '🌡️ ' + String(k.waterTemp).replace('.', ',') + ' °C', k.coef && 'coef ≈ ' + k.coef, s.visibility != null && '👁️ ' + s.visibility + ' m', s.speargun && '🏹 ' + esc(s.speargun), s.wetsuit && '🧥 ' + esc(s.wetsuit)].filter(Boolean).join(' · ')}</div>
        ${s.notes ? `<div class="catch-notes">${esc(s.notes)}</div>` : ''}
        ${s.real ? `<div class="catch-actions">
          ${s.track ? `<button class="link" data-o-track="${s.id}">🧭 ${String(s.trackKm).replace('.', ',')} km</button>` : `<button class="link" data-o-gpx="${s.id}">+ Trace GPX</button>`}
          <button class="link" data-o-add="${s.id}">+ Prise</button>
          <button class="link" data-o-edit="${s.id}">Modifier</button>
          <button class="link danger" data-o-del="${s.id}">Supprimer</button></div>` : '<div class="catch-sub fine">Reconstituée depuis tes prises</div>'}
      </li>`;
    }).join('') : '<li class="empty">Aucune sortie pour ce filtre.</li>';
  }

  function journalMode(m) {
    $$('#journal-mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
    $('#journal').hidden = m !== 'catches';
    $('#outings-list').hidden = m !== 'outings';
    $('#gallery').hidden = m !== 'photos';
    if (m === 'outings') renderOutingsList();
    else if (m === 'photos') renderGallery();
    else renderJournal();
  }

  async function renderGallery() {
    const fs = $('#filter-species').value, fp = $('#filter-spot').value;
    const list = state.catches.filter(c => c.photoId && (!fs || c.species === fs) && (!fp || c.spotId === fp));
    $('#summary').innerHTML = `<div><b>${list.length}</b><span>photo${list.length > 1 ? 's' : ''}</span></div>
      <div><b>${new Set(list.map(c => c.species)).size}</b><span>espèces</span></div>
      <div><b>${state.catches.length ? Math.round(state.catches.filter(c => c.photoId).length / state.catches.length * 100) : 0} %</b><span>des prises</span></div>`;
    const g = $('#gallery');
    g.innerHTML = list.length ? list.map(c => `<figure data-photo="${c.photoId}" data-cap="${esc(c.species)} · ${c.weight ? fmtWeight(c.weight) : ''} · ${fmtDate(c.date)}">
        <img alt="${esc(c.species)}"><figcaption>${esc(c.species)}${c.weight ? ' · ' + fmtWeight(c.weight) : ''}</figcaption></figure>`).join('')
      : '<p class="empty">Pas encore de photo. Ajoute-en une dans « Plus de détails » quand tu saisis une prise.</p>';
    for (const fig of $$('figure', g)) {
      const ph = await DB.get('photos', fig.dataset.photo);
      if (ph && !ph.deleted) $('img', fig).src = URL.createObjectURL(ph.blob); else fig.remove();
    }
  }
  const isOutingsMode = () => !$('#outings-list').hidden;

  /* ---------- Branchements ---------- */

  function setup() {
    $('#sortie-home').addEventListener('change', e => {
      if (e.target.dataset.act !== 'import') return;
      const dt = new DataTransfer(); dt.items.add(e.target.files[0]);
      const inp = $('#import-file'); inp.files = dt.files; inp.dispatchEvent(new Event('change'));
    });
    $('#sortie-home').addEventListener('click', e => {
      const a = e.target.dataset.act;
      if (a === 'start') openOutingForm('start');
      if (a === 'past') openOutingForm('past');
      if (a === 'catch') { resetForm(); setMode('catch'); }
    });
    $('#sortie-live').addEventListener('click', e => {
      const sp = e.target.dataset.sp, a = e.target.dataset.act;
      if (sp) { quickSpecies = sp; renderLive(); }
      if (a === 'q-cancel') { quickSpecies = null; renderLive(); }
      if (a === 'q-save') quickSave();
      if (a === 'q-details') {
        resetForm();
        const f = $('#catch-form');
        f.outingId.value = active.id; f.date.value = active.date; f.time.value = nowHM();
        f.spot.value = active.spotId || ''; f.species.value = quickSpecies;
        f.weight.value = $('#q-weight').value; f.length.value = $('#q-length').value;
        quickSpecies = null; updateMailleInfo(); updateEstimate(); setMode('catch');
      }
      if (a === 'end') endOuting(e.target);
    });
    $('#sortie-live').addEventListener('input', e => { if (e.target.id === 'q-weight' || e.target.id === 'q-length') quickInfo(); });
    $('#outing-form').addEventListener('submit', saveOuting);
    $('#gpx-file').addEventListener('change', importGPX);
    $('#btn-outing-cancel').addEventListener('click', () => home());
    $('#journal-mode').addEventListener('click', e => e.target.dataset.mode && journalMode(e.target.dataset.mode));
    for (const id of ['#filter-species', '#filter-spot']) $(id).addEventListener('change', () => { if (isOutingsMode()) renderOutingsList(); if (!$('#gallery').hidden) renderGallery(); });
    $('#gallery').addEventListener('click', e => {
      const fig = e.target.closest('figure');
      if (!fig) return;
      const d = $('#photo-dialog');
      $('img', d).src = $('img', fig).src;
      d.showModal();
    });
    $('#outings-list').addEventListener('click', async e => {
      const d = e.target.dataset;
      if (d.oGpx) { gpxTarget = d.oGpx; $('#gpx-file').click(); }
      if (d.oTrack) { const o = await DB.get('outings', d.oTrack); show('carte'); showTrack(o); }
      if (d.oEdit) openOutingForm('edit', await DB.get('outings', d.oEdit));
      if (d.oAdd) {
        const o = await DB.get('outings', d.oAdd);
        resetForm();
        const f = $('#catch-form');
        f.outingId.value = o.id; f.date.value = o.date; f.spot.value = o.spotId || '';
        updateMailleInfo(); show('saisie'); setMode('catch');
      }
      if (d.oDel) {
        if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Confirmer (les prises restent)'; return; }
        for (const c of state.catches.filter(c => c.outingId === d.oDel)) { c.outingId = null; await DB.put('catches', c); }
        await DB.remove('outings', d.oDel);
        if (active?.id === d.oDel) { active = null; await DB.put('meta', { id: 'active-outing', value: null }); }
        await load(); renderOutingsList(); toast('Sortie supprimée');
      }
    });
  }

  async function init() {
    setup();
    await loadActive();
    home();
  }

  return {
    init, home, allSessions, renderOutingsList,
    showForm: () => setMode('catch'),
    afterCatchSave(wasEdit) {
      if (isOutingsMode()) renderOutingsList();
      if (wasEdit) show('journal');
      home();
    },
  };
})();

// Démarre après le chargement des données par app.js
(async function waitReady() {
  while (!state.species.length) await new Promise(r => setTimeout(r, 50));
  Outings.init();
})();
