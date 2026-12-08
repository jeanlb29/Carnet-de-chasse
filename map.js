'use strict';
// Étape 2 : carte marine des spots (Leaflet + OpenStreetMap + balisage OpenSeaMap).

const mapState = { map: null, layer: null, markers: {}, selected: null, mode: null, temp: null, tileErrors: 0, tileOk: 0 };
const HOME = [47.80, -3.97]; // Concarneau / Glénan, si aucun spot n'est placé

function initMap() {
  const map = L.map('map', { zoomControl: true, attributionControl: true }).setView(HOME, 11);
  const plan = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap',
  });
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19, attribution: 'Imagerie © Esri',
  });
  const seamarks = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: '© OpenSeaMap',
  });
  plan.addTo(map); seamarks.addTo(map);
  L.control.layers({ 'Plan': plan, 'Satellite': sat }, { 'Balisage marin': seamarks }, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  for (const t of [plan, sat]) {
    t.on('tileerror', () => { mapState.tileErrors++; updateTileNote(); });
    t.on('tileload', () => { mapState.tileOk++; updateTileNote(); });
  }

  map.on('click', e => {
    if (mapState.mode) placeAt(e.latlng);
    else selectSpot(null);
  });
  mapState.layer = L.layerGroup().addTo(map);
  mapState.map = map;
}

// Trace GPS d'une sortie (fichier GPX importé)
function showTrack(outing) {
  if (!mapState.map) initMap();
  hideTrack();
  mapState.track = L.polyline(outing.track, { color: '#f6c453', weight: 4, opacity: .9 }).addTo(mapState.map);
  setTimeout(() => { mapState.map.invalidateSize(); mapState.map.fitBounds(mapState.track.getBounds(), { padding: [30, 30] }); }, 50);
  const info = $('#track-info');
  info.hidden = false;
  info.innerHTML = `🧭 Trace du ${fmtDate(outing.date)} · ${String(outing.trackKm).replace('.', ',')} km <button class="link" id="btn-hide-track">Masquer</button>`;
  $('#btn-hide-track').onclick = hideTrack;
}
function hideTrack() {
  if (mapState.track) mapState.map.removeLayer(mapState.track);
  mapState.track = null;
  $('#track-info').hidden = true;
}

function updateTileNote() {
  $('#map-note').hidden = !(mapState.tileErrors > 4 && mapState.tileOk === 0);
}

/* ---------- Statistiques par spot ---------- */

function spotStats(speciesFilter) {
  const stats = {};
  for (const s of state.spots) stats[s.id] = { spot: s, n: 0, weight: 0, last: null, species: {} };
  for (const c of state.catches) {
    if (!c.spotId || !stats[c.spotId]) continue;
    if (speciesFilter && c.species !== speciesFilter) continue;
    const st = stats[c.spotId];
    st.n++; st.weight += c.weight || 0;
    if (!st.last || c.date > st.last) st.last = c.date;
    const sp = st.species[c.species] || (st.species[c.species] = { name: c.species, n: 0, best: 0 });
    sp.n++; sp.best = Math.max(sp.best, c.weight || 0);
  }
  return stats;
}

/* ---------- Affichage ---------- */

function markerIcon(st, selected) {
  const size = Math.round(18 + Math.min(26, Math.sqrt(st.n) * 7));
  return L.divIcon({
    className: '',
    html: `<div class="spot-dot${st.n ? '' : ' none'}${selected ? ' sel' : ''}" style="width:${size}px;height:${size}px">${st.n || ''}</div>`,
    iconSize: [size, size], iconAnchor: [size / 2, size / 2],
  });
}

function renderMap() {
  if (!mapState.map) initMap();
  const map = mapState.map;
  setTimeout(() => map.invalidateSize(), 0);

  const sel = $('#map-species');
  const cur = sel.value;
  sel.innerHTML = '<option value="">Toutes les espèces</option>' +
    [...new Set(state.catches.map(c => c.species))].sort((a, b) => a.localeCompare(b, 'fr'))
      .map(n => `<option>${esc(n)}</option>`).join('');
  sel.value = cur;

  const filter = sel.value;
  const stats = spotStats(filter);
  mapState.layer.clearLayers();
  mapState.markers = {};
  const placed = [];
  for (const st of Object.values(stats)) {
    const s = st.spot;
    if (s.lat == null || s.lng == null) continue;
    if (filter && !st.n) continue;
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(st, mapState.selected === s.id), draggable: false })
      .bindTooltip(esc(s.name), { permanent: true, direction: 'right', offset: [10, 0], className: 'spot-label' })
      .on('click', e => { L.DomEvent.stopPropagation(e); if (!mapState.mode) selectSpot(s.id); })
      .on('dragend', e => moveSpot(s.id, e.target.getLatLng()));
    m.addTo(mapState.layer);
    mapState.markers[s.id] = m;
    placed.push([s.lat, s.lng]);
  }
  if (!mapState.fitted && placed.length && !mapState.track) {
    map.fitBounds(placed, { padding: [40, 40], maxZoom: 13 });
    mapState.fitted = true;
  }

  renderStatsTable(stats, filter);
  renderUnplaced();
  renderSpotPanel();
}

function renderStatsTable(stats, filter) {
  const rows = Object.values(stats).filter(st => st.n).sort((a, b) => b.n - a.n || b.weight - a.weight);
  if (!rows.length) {
    $('#spot-stats').innerHTML = `<tr><td class="empty">${filter ? 'Aucune prise de ' + esc(filter) + ' pour l\'instant.' : 'Aucune prise rattachée à un spot pour l\'instant.'}</td></tr>`;
    return;
  }
  $('#spot-stats').innerHTML = `<thead><tr><th>Spot</th><th class="num">Prises</th><th class="num">Poids</th><th>${filter ? 'Meilleure' : 'Espèces'}</th></tr></thead><tbody>` +
    rows.map(st => {
      const sp = Object.values(st.species).sort((a, b) => b.n - a.n);
      const right = filter ? (sp[0]?.best ? fmtWeight(sp[0].best) : '–')
        : sp.map(x => `${esc(x.name)}${x.n > 1 ? ' ×' + x.n : ''}`).join(', ');
      return `<tr data-spot="${st.spot.id}"><td><b>${esc(st.spot.name)}</b></td><td class="num">${st.n}</td>
        <td class="num">${(st.weight / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} kg</td><td>${right}</td></tr>`;
    }).join('') + '</tbody>';
}

function renderUnplaced() {
  const list = state.spots.filter(s => s.lat == null || s.lng == null);
  $('#unplaced').innerHTML = list.length ? `<h2>Spots sans position</h2><ul class="list compact">` +
    list.map(s => `<li><span class="grow">${esc(s.name)}</span><button class="link" data-place="${s.id}">Placer sur la carte</button></li>`).join('') +
    '</ul>' : '';
}

function renderSpotPanel() {
  const panel = $('#spot-panel');
  const s = mapState.selected && spotById(mapState.selected);
  if (!s) { panel.hidden = true; return; }
  const st = spotStats('')[s.id];
  const species = Object.values(st.species).sort((a, b) => b.n - a.n);
  const max = Math.max(1, ...species.map(x => x.n));
  panel.hidden = false;
  panel.innerHTML = `
    <div class="panel-head">
      <h3 id="panel-name">${esc(s.name)}</h3>
      <button class="link" data-close aria-label="Fermer">✕</button>
    </div>
    <div class="catch-sub">${s.lat != null ? s.lat.toFixed(5) + ', ' + s.lng.toFixed(5) : 'Pas de position'}${st.last ? ' · dernière prise le ' + fmtDate(st.last) : ''}</div>
    <div class="summary mini">
      <div><b>${st.n}</b><span>prise${st.n > 1 ? 's' : ''}</span></div>
      <div><b>${(st.weight / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}</b><span>kg</span></div>
      <div><b>${species.length}</b><span>espèce${species.length > 1 ? 's' : ''}</span></div>
    </div>
    ${species.length ? `<ul class="bars">${species.map(x => `
      <li><span class="bar-label">${esc(x.name)}</span>
        <span class="bar"><i style="width:${(x.n / max) * 100}%"></i></span>
        <span class="bar-val">${x.n}${x.best ? ' · max ' + fmtWeight(x.best) : ''}</span></li>`).join('')}</ul>`
      : '<p class="hint">Aucune prise ici pour l\'instant.</p>'}
    ${spotSheetHTML(s, st)}
    <div class="panel-actions">
      ${st.n ? `<button class="secondary" data-journal>Voir les prises</button>` : ''}
      <button class="secondary" data-sheet>Fiche du spot</button>
      <button class="secondary" data-rename>Renommer</button>
      <button class="secondary" data-move>${mapState.mode?.type === 'drag' ? 'Terminer' : 'Déplacer'}</button>
      ${st.n ? '' : '<button class="secondary danger" data-delete>Supprimer</button>'}
    </div>
    <form id="rename-form" class="inline two" hidden>
      <input name="name" value="${esc(s.name)}" required aria-label="Nouveau nom">
      <button class="secondary">OK</button>
    </form>
    ${spotSheetForm(s)}`;
  if (s.photoId) DB.get('photos', s.photoId).then(ph => { const img = $('#spot-photo'); if (img && ph && !ph.deleted) img.src = URL.createObjectURL(ph.blob); });
}

/* ---------- Fiche spot ---------- */

const BOTTOMS = ['Roche', 'Roche et sable', 'Herbier', 'Laminaires', 'Sable', 'Épave'];
const ACCESS = ['Du bord', 'Bateau', 'Kayak'];
const WIND8 = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

function spotSheetHTML(s, st) {
  const cs = state.catches.filter(c => c.spotId === s.id);
  const tides = {};
  cs.forEach(c => { if (c.tide) tides[c.tide] = (tides[c.tide] || 0) + 1; });
  const bestTide = Object.entries(tides).sort((a, b) => b[1] - a[1])[0];
  const coefs = cs.map(c => c.coef).filter(Boolean);
  const items = [
    s.depth && ['Profondeur', esc(s.depth) + ' m'],
    s.bottom && ['Fond', esc(s.bottom)],
    s.access && ['Accès', esc(s.access)],
    s.shelter && s.shelter.length && ['Abrité du', s.shelter.join(', ')],
    bestTide && ['Meilleure marée', `${esc(bestTide[0])} (${bestTide[1]} prise${bestTide[1] > 1 ? 's' : ''})`],
    coefs.length && ['Coef moyen des prises', Math.round(coefs.reduce((a, b) => a + b, 0) / coefs.length)],
  ].filter(Boolean);
  if (!items.length && !s.notes && !s.photoId) return '';
  return `<div class="sheet">
    ${s.photoId ? '<img id="spot-photo" alt="Photo du spot">' : ''}
    ${items.length ? `<dl>${items.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}
    ${s.notes ? `<p class="catch-notes">${esc(s.notes)}</p>` : ''}
  </div>`;
}

function spotSheetForm(s) {
  return `<form id="sheet-form" hidden>
    <div class="row">
      <label>Profondeur (m) <input name="depth" value="${esc(s.depth || '')}" placeholder="ex. 4-12"></label>
      <label>Accès <select name="access"><option value="">—</option>${ACCESS.map(a => `<option ${s.access === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
    </div>
    <label>Fond <select name="bottom"><option value="">—</option>${BOTTOMS.map(a => `<option ${s.bottom === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
    <fieldset class="winds"><legend>Abrité des vents de</legend>
      ${WIND8.map(w => `<label><input type="checkbox" name="shelter" value="${w}" ${s.shelter && s.shelter.includes(w) ? 'checked' : ''}>${w}</label>`).join('')}
    </fieldset>
    <label>Photo du spot <input type="file" name="photo" accept="image/*"></label>
    <label>Notes <textarea name="notes" rows="3" placeholder="Repères, courant, mouillage…">${esc(s.notes || '')}</textarea></label>
    <button class="primary">Enregistrer la fiche</button>
  </form>`;
}

/* ---------- Actions ---------- */

function selectSpot(id) {
  if (mapState.mode?.type === 'drag') endDrag();
  mapState.selected = id;
  renderMap();
  if (id) {
    const s = spotById(id);
    if (s.lat != null) mapState.map.panTo([s.lat, s.lng]);
  }
}

function banner(text) {
  const b = $('#map-banner');
  b.hidden = !text;
  b.innerHTML = text ? `${text} <button class="link" id="btn-cancel-mode">Annuler</button>` : '';
  if (text) $('#btn-cancel-mode').onclick = cancelMode;
  $('#map').classList.toggle('picking', !!text && mapState.mode?.type !== 'drag');
}

function cancelMode() {
  if (mapState.mode?.type === 'drag') return endDrag();
  mapState.mode = null;
  if (mapState.temp) { mapState.temp.remove(); mapState.temp = null; }
  banner('');
}

function startAdd() {
  selectSpot(null);
  mapState.mode = { type: 'add' };
  banner('Touche la carte à l\'endroit du nouveau spot.');
}

function startPlace(id) {
  mapState.mode = { type: 'place', id };
  banner(`Touche la carte pour placer « ${esc(spotById(id).name)} ».`);
  $('#map-wrap').scrollIntoView({ behavior: 'smooth' });
}

async function placeAt(latlng) {
  const mode = mapState.mode;
  const lat = +latlng.lat.toFixed(5), lng = +latlng.lng.toFixed(5);
  if (mode.type === 'place') {
    const s = await DB.get('spots', mode.id);
    s.lat = lat; s.lng = lng;
    await DB.put('spots', s);
    cancelMode();
    await refreshAfterSpotChange(s.id);
    toast('Spot placé');
  } else if (mode.type === 'add') {
    if (mapState.temp) mapState.temp.remove();
    mapState.temp = L.marker([lat, lng], { icon: markerIcon({ n: 0 }, true) }).addTo(mapState.map);
    mapState.mode.latlng = { lat, lng };
    const b = $('#map-banner');
    b.hidden = false;
    b.innerHTML = `<form id="new-spot-form" class="inline two">
      <input name="name" placeholder="Nom du spot" required aria-label="Nom du spot">
      <button class="primary">Créer</button></form>
      <button class="link" id="btn-cancel-mode">Annuler</button>`;
    $('#btn-cancel-mode').onclick = cancelMode;
    $('#new-spot-form input').focus();
    $('#new-spot-form').onsubmit = async e => {
      e.preventDefault();
      const name = e.target.name.value.trim();
      if (!name) return;
      const s = await DB.put('spots', { name, ...mapState.mode.latlng });
      cancelMode();
      await refreshAfterSpotChange(s.id);
      toast(`Spot « ${name} » créé`);
    };
  }
}

function startDrag(id) {
  const m = mapState.markers[id];
  if (!m) return;
  mapState.mode = { type: 'drag', id };
  m.dragging.enable();
  banner('Fais glisser le point du spot à sa nouvelle position.');
  renderSpotPanel();
}

function endDrag() {
  const id = mapState.mode?.id;
  mapState.markers[id]?.dragging.disable();
  mapState.mode = null;
  banner('');
  renderSpotPanel();
}

async function moveSpot(id, latlng) {
  const s = await DB.get('spots', id);
  s.lat = +latlng.lat.toFixed(5); s.lng = +latlng.lng.toFixed(5);
  await DB.put('spots', s);
  await load();
  renderSettings();
  renderSpotPanel();
  toast('Position mise à jour');
}

async function refreshAfterSpotChange(selectId) {
  await load();
  fillSelects(); renderSettings(); renderJournal();
  mapState.selected = selectId ?? mapState.selected;
  renderMap();
}

function setupMap() {
  $('#btn-add-spot').addEventListener('click', startAdd);
  $('#map-species').addEventListener('change', () => { mapState.selected = null; renderMap(); });
  $('#unplaced').addEventListener('click', e => { if (e.target.dataset.place) startPlace(e.target.dataset.place); });
  $('#spot-stats').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-spot]');
    if (tr) { selectSpot(tr.dataset.spot); $('#map-wrap').scrollIntoView({ behavior: 'smooth' }); }
  });

  $('#spot-panel').addEventListener('click', async e => {
    const d = e.target.dataset, id = mapState.selected;
    if ('close' in d) selectSpot(null);
    if ('journal' in d) {
      $('#filter-species').value = ''; $('#filter-spot').value = id;
      renderJournal(); show('journal');
    }
    if ('sheet' in d) { const f = $('#sheet-form'); f.hidden = !f.hidden; if (!f.hidden) f.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    if ('rename' in d) { const f = $('#rename-form'); f.hidden = !f.hidden; if (!f.hidden) f.name.select(); }
    if ('move' in d) mapState.mode?.type === 'drag' ? endDrag() : startDrag(id);
    if ('delete' in d) {
      if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Confirmer'; return; }
      await DB.remove('spots', id);
      mapState.selected = null;
      await refreshAfterSpotChange(null);
      toast('Spot supprimé');
    }
  });
  $('#spot-panel').addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.id === 'sheet-form') {
      const f = e.target, s = await DB.get('spots', mapState.selected);
      s.depth = f.depth.value.trim() || null; s.access = f.access.value || null; s.bottom = f.bottom.value || null;
      s.shelter = $$('input[name=shelter]:checked', f).map(x => x.value);
      s.notes = f.notes.value.trim() || null;
      if (f.photo.files[0]) {
        const ph = await DB.put('photos', { id: s.photoId || undefined, blob: await compressImage(f.photo.files[0]) });
        s.photoId = ph.id;
      }
      await DB.put('spots', s);
      await refreshAfterSpotChange(s.id);
      return toast('Fiche enregistrée');
    }
    const name = e.target.name.value.trim();
    if (!name) return;
    const s = await DB.get('spots', mapState.selected);
    s.name = name;
    await DB.put('spots', s);
    await refreshAfterSpotChange(s.id);
    toast('Spot renommé');
  });
}

setupMap();
