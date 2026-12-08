'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const NEW_SPOT = '__new__';
const EXTRA_FIELDS = ['tide', 'coef', 'weather', 'wind', 'swell', 'visibility', 'waterTemp', 'depth', 'notes'];

const state = { species: [], spots: [], catches: [], outings: [], photoBlob: null, photoId: null };

/* ---------- Démarrage ---------- */

const SEED_TIME = '2026-01-01T00:00:00.000Z'; // ancien : toute vraie modification l'emporte à la synchro

async function seedIfEmpty() {
  if (!(await DB.get('meta', 'seeded'))) {
    await DB.bulkPut('species', DEFAULT_SPECIES.map(([name, maille]) =>
      ({ id: slugId('species', name), name, maille, updatedAt: SEED_TIME })));
    await DB.bulkPut('spots', DEFAULT_SPOTS.map(([name, lat, lng]) =>
      ({ id: slugId('spot', name), name, lat, lng, updatedAt: SEED_TIME })));
    await DB.put('meta', { id: 'seeded', value: true });
  }
  // Import unique de l'historique du Google Sheet.
  if (!(await DB.get('meta', 'sheet-history'))) {
    const spots = await DB.all('spots');
    const byName = n => spots.find(s => s.name === n) || spots.find(s => s.id === slugId('spot', n));
    const rows = SHEET_HISTORY.map(([date, species, weight, length, spotName], i) => ({
      id: 'sheet-' + (i + 1), date, species, weight, length,
      spotId: byName(spotName)?.id || null, source: 'google-sheet',
      createdAt: SEED_TIME, updatedAt: SEED_TIME,
    }));
    const existing = new Set((await DB.all('catches', true)).map(c => c.id));
    await DB.bulkPut('catches', rows.filter(r => !existing.has(r.id)));
    await DB.put('meta', { id: 'sheet-history', value: true });
  }
}

async function load() {
  state.species = (await DB.all('species')).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  state.spots = (await DB.all('spots')).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  state.outings = (await DB.all('outings')).sort((a, b) =>
    (b.date + (b.start || '')).localeCompare(a.date + (a.start || '')));
  state.catches = (await DB.all('catches')).sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

async function init() {
  await seedIfEmpty();
  await load();
  fillSelects();
  resetForm();
  renderJournal();
  renderSettings();
  setupNav();
  setupOffline();
  setTimeout(backfillConditions, 1500);
  Sync.init();
  addEventListener('online', backfillConditions);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* ---------- Navigation ---------- */

function show(view) {
  $$('.view').forEach(v => (v.hidden = v.id !== 'view-' + view));
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  window.scrollTo(0, 0);
  if (view === 'carte' && typeof renderMap === 'function') renderMap();
  if (view === 'stats' && typeof renderStats === 'function') renderStats();
}

function setupNav() {
  $$('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
}

function setupOffline() {
  const upd = () => ($('#offline').hidden = navigator.onLine);
  addEventListener('online', upd); addEventListener('offline', upd); upd();
}

function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

// Alertes réglementaires pour une prise (fermeture, quota du jour, marquage).
function regulationWarnings(c) {
  const r = REGULATION.species[c.species];
  if (!r) return [];
  const md = c.date.slice(5);
  const inRange = rs => (rs || []).some(([a, b]) => md >= a && md <= b);
  const w = [];
  if (inRange(r.closed)) w.push(`⛔ ${c.species} : pêche fermée à cette date`);
  else if (inRange(r.watch)) w.push(`⚠️ ${c.species} : période possiblement fermée, à vérifier`);
  if (r.quota) {
    const n = state.catches.filter(x => x.species === c.species && x.date === c.date).length;
    if (n > r.quota) w.push(`⚠️ Quota dépassé : ${n} ${c.species.toLowerCase()} aujourd'hui (max ${r.quota})`);
    else if (n === r.quota) w.push(`Quota du jour atteint (${n}/${r.quota})`);
  }
  if (r.mark) w.push('✂️ Pense au marquage (lobe inférieur de la caudale)');
  return w;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Règles métier ---------- */

const speciesByName = name => state.species.find(s => s.name === name);
const spotById = id => state.spots.find(s => s.id === id);

function underMaille(c) {
  const sp = speciesByName(c.species);
  return !!(sp && sp.maille && c.length && Number(c.length) < Number(sp.maille));
}

// Record = la prise la plus lourde de chaque espèce (à poids égal, la plus ancienne).
function recordIds() {
  const best = {};
  for (const c of state.catches) {
    if (!c.weight) continue;
    const b = best[c.species];
    if (!b || c.weight > b.weight || (c.weight === b.weight && c.date < b.date)) best[c.species] = c;
  }
  return new Set(Object.values(best).map(c => c.id));
}

/* ---------- Formulaire de saisie ---------- */

function fillSelects() {
  const f = $('#catch-form');
  f.species.innerHTML = state.species.map(s => `<option>${esc(s.name)}</option>`).join('');
  f.spot.innerHTML = '<option value="">— Aucun —</option>' +
    state.spots.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('') +
    `<option value="${NEW_SPOT}">➕ Nouveau spot…</option>`;

  $('#filter-species').innerHTML = '<option value="">Toutes les espèces</option>' +
    state.species.map(s => `<option>${esc(s.name)}</option>`).join('');
  $('#filter-spot').innerHTML = '<option value="">Tous les spots</option>' +
    state.spots.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
}

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function resetForm() {
  const f = $('#catch-form');
  const keepSpot = f.spot.value !== NEW_SPOT ? f.spot.value : '';
  const keepSpecies = f.species.value;
  f.reset();
  f.id.value = '';
  f.outingId.value = '';
  f.date.value = today();
  if (keepSpecies) f.species.value = keepSpecies;
  f.spot.value = keepSpot; // on garde le spot : souvent plusieurs prises au même endroit
  state.photoBlob = null; state.photoId = null;
  $('#photo-preview').innerHTML = '';
  $('#new-spot').hidden = true;
  $('#extras').open = false;
  $('#form-title').textContent = 'Nouvelle prise';
  delete f.dataset.estimated;
  $('#estimate').innerHTML = '';
  $('#btn-save').textContent = 'Enregistrer la prise';
  $('#form-warning').hidden = true;
  updateMailleInfo();
}

function updateMailleInfo() {
  const f = $('#catch-form');
  const sp = speciesByName(f.species.value);
  const info = $('#maille-info');
  info.classList.remove('bad');
  if (!sp || !sp.maille) { info.textContent = ''; return; }
  const len = Number(f.length.value);
  if (len && len < sp.maille) {
    info.textContent = `⚠️ Sous la maille : ${sp.name} doit mesurer au moins ${sp.maille} cm.`;
    info.classList.add('bad');
  } else {
    info.textContent = `Maille ${sp.name} : ${sp.maille} cm`;
  }
}

/* ---------- Poids estimé depuis la taille (et inversement) ---------- */

function lwParams(species) {
  const base = LENGTH_WEIGHT[species];
  if (!base) return null;
  const b = base[1];
  // Calibrage sur tes propres prises pesées ET mesurées (non estimées)
  const mine = state.catches.filter(c => c.species === species && c.weight && c.length && !c.estimated);
  if (mine.length >= 3) {
    const a = mine.reduce((s, c) => s + c.weight / Math.pow(c.length, b), 0) / mine.length;
    return { a, b, mine: mine.length };
  }
  return { a: base[0], b, mine: 0 };
}

function updateEstimate() {
  const f = $('#catch-form'), box = $('#estimate');
  const p = lwParams(f.species.value);
  const w = Number(f.weight.value), l = Number(f.length.value);
  if (!p || (w && l) || (!w && !l)) { box.innerHTML = ''; return; }
  const src = p.mine ? `calé sur tes ${p.mine} prises` : 'moyenne de l\'espèce';
  if (l) {
    const ew = Math.round(p.a * Math.pow(l, p.b) / 10) * 10;
    box.innerHTML = `Poids estimé ≈ <b>${fmtWeight(ew)}</b> (${src}) <button type="button" class="link" data-use-w="${ew}">Utiliser</button>`;
  } else {
    const el = Math.round(Math.pow(w / p.a, 1 / p.b) * 2) / 2;
    box.innerHTML = `Taille estimée ≈ <b>${String(el).replace('.', ',')} cm</b> (${src}) <button type="button" class="link" data-use-l="${el}">Utiliser</button>`;
  }
}

/* ---------- Conditions automatiques ---------- */

async function conditionsFor(spotId, date, time) {
  const spot = spotById(spotId);
  if (!spot || spot.lat == null) throw new Error('nospot');
  return Cond.get(spot.lat, spot.lng, date, time || '12:00');
}

// Remplit les champs vides du formulaire (ne remplace jamais ce que tu as saisi).
async function autoFillConditions(manual) {
  const f = $('#catch-form');
  if (!f.spot.value || f.spot.value === NEW_SPOT) return manual && toast('Choisis d\'abord un spot');
  if (!navigator.onLine) return manual && toast('Pas de réseau : conditions indisponibles');
  if (manual) toast('Récupération des conditions…');
  try {
    const c = await conditionsFor(f.spot.value, f.date.value, f.time.value);
    let n = 0;
    for (const k of ['tide', 'coef', 'weather', 'wind', 'swell', 'waterTemp']) {
      if (c[k] != null && f[k].value === '') { f[k].value = c[k]; n++; }
    }
    if (manual) toast(n ? `${n} champ${n > 1 ? 's' : ''} rempli${n > 1 ? 's' : ''} · clarté ${c.clarity.label.toLowerCase()}` : 'Rien à compléter');
  } catch (e) {
    if (manual) toast(e.message === 'nospot' ? 'Ce spot n\'a pas de position' : 'Conditions indisponibles pour le moment');
  }
}

// Complète une prise enregistrée (en arrière-plan) : champs vides + données brutes pour les stats.
async function enrichCatch(id) {
  const c = await DB.get('catches', id);
  if (!c || c.cond || !c.spotId || !navigator.onLine) return false;
  try {
    const cond = await conditionsFor(c.spotId, c.date, c.time);
    for (const k of ['tide', 'coef', 'weather', 'wind', 'swell', 'waterTemp']) if (c[k] == null && cond[k] != null) c[k] = cond[k];
    c.cond = { windKn: cond.windKn, windDeg: cond.windDeg, swell: cond.swell, coef: cond.coef, tide: cond.tide, clarity: cond.clarity.score, rain72: cond.rain72 };
    await DB.put('catches', c);
    return true;
  } catch { return false; }
}

// Une fois en ligne : complète les anciennes prises (dont l'historique du Sheet), quelques-unes à la fois.
async function backfillConditions() {
  if (!navigator.onLine || backfillConditions.running) return;
  backfillConditions.running = true;
  const todo = state.catches.filter(c => !c.cond && c.spotId && spotById(c.spotId)?.lat != null);
  let n = 0;
  for (const c of todo) { if (await enrichCatch(c.id)) n++; }
  backfillConditions.running = false;
  if (n) {
    await load(); renderJournal();
    if (!$('#sortie-home').hidden && !$('#view-saisie').hidden) Outings.home();
  }
}

// Réduit la photo (1600 px max) pour ne pas saturer le stockage du téléphone.
async function compressImage(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.8));
}

function setPreview(blob) {
  $('#photo-preview').innerHTML = blob
    ? `<img src="${URL.createObjectURL(blob)}" alt="Photo de la prise"><button type="button" class="link" id="btn-rm-photo">Retirer la photo</button>`
    : '';
  const rm = $('#btn-rm-photo');
  if (rm) rm.onclick = () => { state.photoBlob = null; state.photoId = null; $('#catch-form').photo.value = ''; setPreview(null); };
}

function setupForm() {
  const f = $('#catch-form');
  f.species.addEventListener('change', updateMailleInfo);
  f.length.addEventListener('input', updateMailleInfo);
  f.spot.addEventListener('change', () => ($('#new-spot').hidden = f.spot.value !== NEW_SPOT));

  $('#btn-gps').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('GPS indisponible sur cet appareil');
    toast('Recherche de la position…');
    navigator.geolocation.getCurrentPosition(
      p => { f.newSpotLat.value = p.coords.latitude.toFixed(5); f.newSpotLng.value = p.coords.longitude.toFixed(5); toast('Position récupérée'); },
      () => toast('Impossible d\'obtenir la position'),
      { enableHighAccuracy: true, timeout: 15000 });
  });

  f.photo.addEventListener('change', async () => {
    const file = f.photo.files[0];
    if (!file) return;
    state.photoBlob = await compressImage(file);
    setPreview(state.photoBlob);
  });

  $('#btn-cancel').addEventListener('click', () => {
    const editing = !!f.id.value;
    resetForm();
    editing ? show('journal') : Outings.home();
  });
  f.weight.addEventListener('input', updateEstimate);
  f.length.addEventListener('input', updateEstimate);
  f.species.addEventListener('change', updateEstimate);
  $('#estimate').addEventListener('click', e => {
    if (e.target.dataset.useW) { f.weight.value = e.target.dataset.useW; f.dataset.estimated = 'weight'; updateEstimate(); }
    if (e.target.dataset.useL) { f.length.value = e.target.dataset.useL; f.dataset.estimated = 'length'; updateEstimate(); updateMailleInfo(); }
  });
  $('#btn-auto-cond').addEventListener('click', () => autoFillConditions(true));

  f.addEventListener('submit', async e => {
    e.preventDefault();
    const warn = $('#form-warning');
    warn.hidden = true;
    if (!f.date.value || !f.species.value) {
      warn.textContent = 'La date et l\'espèce sont obligatoires.'; warn.hidden = false; return;
    }

    let spotId = f.spot.value;
    if (spotId === NEW_SPOT) {
      const name = f.newSpotName.value.trim();
      if (!name) { warn.textContent = 'Donne un nom au nouveau spot.'; warn.hidden = false; return; }
      const lat = parseFloat(f.newSpotLat.value), lng = parseFloat(f.newSpotLng.value);
      const spot = await DB.put('spots', { name, lat: isNaN(lat) ? null : lat, lng: isNaN(lng) ? null : lng });
      spotId = spot.id;
    }

    const existing = f.id.value ? await DB.get('catches', f.id.value) : null;
    const c = existing || { createdAt: new Date().toISOString() };
    c.date = f.date.value;
    c.time = f.time.value || null;
    c.outingId = f.outingId.value || null;
    c.species = f.species.value;
    if (f.dataset.estimated) c.estimated = f.dataset.estimated;
    c.weight = f.weight.value ? Number(f.weight.value) : null;
    c.length = f.length.value ? Number(f.length.value) : null;
    c.spotId = spotId || null;
    for (const k of EXTRA_FIELDS) {
      const v = f[k].value.trim();
      c[k] = v === '' ? null : (f[k].type === 'number' ? Number(v) : v);
    }

    if (state.photoBlob) {
      const ph = await DB.put('photos', { id: state.photoId || undefined, blob: state.photoBlob });
      c.photoId = ph.id;
    } else if (!state.photoId && c.photoId) {
      await DB.remove('photos', c.photoId);
      c.photoId = null;
    }

    await DB.put('catches', c);
    enrichCatch(c.id).then(ok => ok && load().then(renderJournal));
    const wasEdit = !!existing;
    await load();
    fillSelects();
    renderJournal();
    renderSettings();
    $('#catch-form').spot.value = spotId || '';
    const rec = recordIds().has(c.id);
    const regs = wasEdit ? [] : regulationWarnings(c);
    toast([wasEdit ? 'Prise modifiée' : (rec ? '🏆 Nouveau record pour ' + c.species + ' !' : 'Prise enregistrée'), ...regs].join('\n'), regs.length ? 5000 : 2500);
    resetForm();
    Outings.afterCatchSave(wasEdit);
  });
}

async function editCatch(id) {
  const c = await DB.get('catches', id);
  if (!c) return;
  const f = $('#catch-form');
  f.id.value = c.id;
  f.outingId.value = c.outingId || '';
  f.time.value = c.time || '';
  f.date.value = c.date;
  f.species.value = c.species;
  f.weight.value = c.weight ?? '';
  f.length.value = c.length ?? '';
  f.spot.value = c.spotId || '';
  $('#new-spot').hidden = true;
  let hasExtras = false;
  for (const k of EXTRA_FIELDS) { f[k].value = c[k] ?? ''; if (c[k] != null) hasExtras = true; }
  state.photoBlob = null; state.photoId = c.photoId || null;
  setPreview(null);
  if (c.photoId) {
    const ph = await DB.get('photos', c.photoId);
    if (ph && !ph.deleted) { setPreview(ph.blob); hasExtras = true; }
  }
  $('#extras').open = hasExtras;
  $('#form-title').textContent = 'Modifier la prise';
  $('#btn-save').textContent = 'Enregistrer les modifications';
  updateMailleInfo();
  show('saisie');
  Outings.showForm();
}

/* ---------- Journal ---------- */

const fmtDate = d => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtWeight = g => g >= 1000 ? (g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' kg' : g + ' g';

function renderJournal() {
  if (!$('#outings-list').hidden) return Outings.renderOutingsList();
  if (!$('#gallery').hidden) return;
  const fs = $('#filter-species').value, fp = $('#filter-spot').value;
  const list = state.catches.filter(c => (!fs || c.species === fs) && (!fp || c.spotId === fp));
  const recs = recordIds();

  const total = list.length;
  const weight = list.reduce((s, c) => s + (c.weight || 0), 0);
  const best = list.reduce((b, c) => (c.weight || 0) > (b?.weight || 0) ? c : b, null);
  $('#summary').innerHTML = `
    <div><b>${total}</b><span>prise${total > 1 ? 's' : ''}</span></div>
    <div><b>${(weight / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}</b><span>kg au total</span></div>
    <div><b>${best ? fmtWeight(best.weight) : '–'}</b><span>${best ? esc(best.species) : 'record'}</span></div>`;

  if (!list.length) {
    $('#journal').innerHTML = `<li class="empty">${state.catches.length ? 'Aucune prise pour ce filtre.' : 'Aucune prise pour l\'instant. Ta première saisie apparaîtra ici.'}</li>`;
    return;
  }

  $('#journal').innerHTML = list.map(c => {
    const spot = spotById(c.spotId);
    const extras = [
      c.tide && `🌊 ${esc(c.tide)}${c.coef ? ' (coef ' + c.coef + ')' : ''}`,
      !c.tide && c.coef && `🌊 coef ${c.coef}`,
      c.weather && esc(c.weather),
      c.wind && `💨 ${esc(c.wind)}`,
      c.swell != null && `Houle ${c.swell} m`,
      c.visibility != null && `👁️ ${c.visibility} m`,
      c.waterTemp != null && `🌡️ ${c.waterTemp} °C`,
      c.depth != null && `⬇️ ${c.depth} m`,
    ].filter(Boolean);
    return `<li class="catch" data-id="${c.id}">
      <div class="catch-main">
        ${c.photoId ? `<img class="thumb" data-photo="${c.photoId}" alt="">` : ''}
        <div class="catch-body">
          <div class="catch-head">
            <b>${esc(c.species)}</b>
            ${recs.has(c.id) ? '<span class="badge rec">🏆 Record</span>' : ''}
            ${underMaille(c) ? '<span class="badge bad">Sous maille</span>' : ''}
          </div>
          <div class="catch-meta">
            ${c.weight ? fmtWeight(c.weight) : ''}${c.weight && c.length ? ' · ' : ''}${c.length ? c.length + ' cm' : ''}
          </div>
          <div class="catch-sub">${fmtDate(c.date)}${spot ? ' · 📍 ' + esc(spot.name) : ''}</div>
          ${extras.length ? `<div class="catch-extras">${extras.join(' · ')}</div>` : ''}
          ${c.notes ? `<div class="catch-notes">${esc(c.notes)}</div>` : ''}
        </div>
      </div>
      <div class="catch-actions">
        <button class="link" data-edit="${c.id}">Modifier</button>
        <button class="link danger" data-del="${c.id}">Supprimer</button>
      </div>
    </li>`;
  }).join('');

  $$('#journal img[data-photo]').forEach(async img => {
    const ph = await DB.get('photos', img.dataset.photo);
    if (ph && !ph.deleted) {
      img.src = URL.createObjectURL(ph.blob);
      img.onclick = () => { const d = $('#photo-dialog'); $('img', d).src = img.src; d.showModal(); };
    } else img.remove();
  });
}

function setupJournal() {
  $('#filter-species').addEventListener('change', renderJournal);
  $('#filter-spot').addEventListener('change', renderJournal);
  $('#journal').addEventListener('click', async e => {
    const edit = e.target.dataset.edit, del = e.target.dataset.del;
    if (edit) editCatch(edit);
    if (del) {
      const btn = e.target;
      if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1'; btn.textContent = 'Confirmer la suppression';
        setTimeout(() => { btn.dataset.confirm = ''; btn.textContent = 'Supprimer'; }, 4000);
        return;
      }
      const c = await DB.get('catches', del);
      if (c?.photoId) await DB.remove('photos', c.photoId);
      await DB.remove('catches', del);
      await load(); renderJournal(); renderSettings();
      toast('Prise supprimée');
    }
  });
}

/* ---------- Réglages ---------- */

function renderSettings() {
  const counts = {};
  state.catches.forEach(c => (counts[c.species] = (counts[c.species] || 0) + 1));
  $('#species-list').innerHTML = state.species.map(s => `
    <li data-id="${s.id}">
      <span class="grow">${esc(s.name)} <small>${counts[s.name] ? counts[s.name] + ' prise(s)' : ''}</small></span>
      <input type="number" step="0.5" value="${s.maille ?? ''}" data-maille="${s.id}" placeholder="—" aria-label="Maille ${esc(s.name)}"> cm
      ${counts[s.name] ? '' : `<button class="link danger" data-del-species="${s.id}">✕</button>`}
    </li>`).join('');

  renderRegulation();
  const spotCounts = {};
  state.catches.forEach(c => c.spotId && (spotCounts[c.spotId] = (spotCounts[c.spotId] || 0) + 1));
  $('#spot-list').innerHTML = state.spots.map(s => `
    <li>
      <span class="grow">${esc(s.name)} <small>${spotCounts[s.id] ? spotCounts[s.id] + ' prise(s)' : ''}</small></span>
      <small>${s.lat != null ? s.lat.toFixed(5) + ', ' + s.lng.toFixed(5) : 'pas de coordonnées'}</small>
    </li>`).join('');
}

function renderRegulation() {
  const fmtR = rs => (rs || []).map(([a, b]) => `${a.split('-').reverse().join('/')} → ${b.split('-').reverse().join('/')}`).join(', ');
  const rows = Object.entries(REGULATION.species).map(([name, r]) => {
    const mine = speciesByName(name)?.maille;
    const official = r.maille;
    const differs = official && mine && typeof official === 'number' && mine !== official;
    return `<tr><td><b>${esc(name)}</b></td>
      <td class="num">${official ? official + ' cm' : '–'}${differs ? `<br><small class="bad">toi : ${mine} cm</small>` : ''}</td>
      <td class="num">${r.quota ? r.quota + '/jour' : '–'}</td>
      <td>${[r.closed && 'Fermé ' + fmtR(r.closed), r.mark && 'Marquage'].filter(Boolean).join(' · ') || '–'}</td></tr>
      ${r.note ? `<tr class="note"><td colspan="4">${esc(r.note)}</td></tr>` : ''}`;
  }).join('');
  $('#regulation').innerHTML = `
    <p class="hint">${esc(REGULATION.zone)}. Vérifié en ${REGULATION.updated}. Les règles changent souvent : vérifie auprès de la DIRM avant de partir.</p>
    <div class="scroll"><table class="stats reg"><thead><tr><th>Espèce</th><th class="num">Maille</th><th class="num">Quota</th><th>Règles</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint">L'app t'alerte à la saisie si une espèce est fermée, si le quota du jour est atteint, et te rappelle le marquage.</p>
    <ul class="sources">${REGULATION.sources.map(([t, u]) => `<li><a href="${u}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ul>`;
}

function setupSettings() {
  $('#species-list').addEventListener('change', async e => {
    const id = e.target.dataset.maille;
    if (!id) return;
    const s = await DB.get('species', id);
    s.maille = e.target.value ? Number(e.target.value) : null;
    await DB.put('species', s);
    await load(); updateMailleInfo(); renderJournal();
    toast('Maille mise à jour');
  });
  $('#species-list').addEventListener('click', async e => {
    const id = e.target.dataset.delSpecies;
    if (!id) return;
    await DB.remove('species', id);
    await load(); fillSelects(); renderSettings(); resetForm();
  });
  $('#species-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, name = f.name.value.trim();
    if (!name || speciesByName(name)) return toast('Espèce déjà présente');
    await DB.put('species', { name, maille: f.maille.value ? Number(f.maille.value) : null });
    f.reset();
    await load(); fillSelects(); renderSettings(); resetForm();
    toast(name + ' ajoutée');
  });

  $('#btn-export').addEventListener('click', async () => {
    const photos = await Promise.all((await DB.all('photos')).map(async p => ({
      id: p.id, updatedAt: p.updatedAt,
      data: await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(p.blob); }),
    })));
    const data = { app: 'carnet-csm', version: 1, exportedAt: new Date().toISOString(),
      catches: await DB.all('catches'), spots: await DB.all('spots'), species: await DB.all('species'),
      outings: await DB.all('outings'), photos };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = `carnet-chasse-${today()}.json`;
    a.click();
  });

  $('#import-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'carnet-csm') throw new Error();
      // Fusion : pour un même id, la version la plus récente gagne.
      for (const store of ['catches', 'spots', 'species', 'outings']) {
        const local = Object.fromEntries((await DB.all(store, true)).map(r => [r.id, r]));
        await DB.bulkPut(store, (data[store] || []).filter(r => !local[r.id] || r.updatedAt > local[r.id].updatedAt).map(r => ({ ...r, _dirty: true })));
      }
      const photos = [];
      for (const p of data.photos || []) photos.push({ id: p.id, updatedAt: p.updatedAt, blob: await (await fetch(p.data)).blob(), _dirty: true });
      await DB.bulkPut('photos', photos);
      await load(); fillSelects(); renderJournal(); renderSettings(); resetForm(); Outings.home();
      backfillConditions();
      if (typeof Sync !== 'undefined') Sync.soon();
      toast('Import terminé');
    } catch { toast('Fichier non reconnu'); }
    e.target.value = '';
  });
}

setupForm();
setupJournal();
setupSettings();
init();
