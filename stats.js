'use strict';
// Étape 3 : tableau de bord (reprend et prolonge l'onglet "Tableau de Bord" du Sheet).

const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const kg = g => (g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

function fillPeriods() {
  const sel = $('#stats-period');
  const cur = sel.value;
  const years = [...new Set(state.catches.map(c => c.date.slice(0, 4)))].sort().reverse();
  sel.innerHTML = '<option value="">Depuis le début</option>' +
    years.map(y => `<option value="${y}">Saison ${y}</option>`).join('');
  sel.value = years.includes(cur) ? cur : '';
}

function barList(items, cls = 'wide') {
  const max = Math.max(1, ...items.map(x => x.n));
  return `<ul class="bars ${cls}">${items.map(x => `
    <li><span class="bar-label">${esc(x.label)}</span>
      <span class="bar"><i style="width:${(x.n / max) * 100}%"></i></span>
      <span class="bar-val">${x.n}${x.extra ? ' · ' + x.extra : ''}</span></li>`).join('')}</ul>`;
}

function countBy(list, key) {
  const m = {};
  for (const c of list) {
    const k = typeof key === 'function' ? key(c) : c[key];
    if (k == null || k === '') continue;
    (m[k] = m[k] || []).push(c);
  }
  return m;
}

function renderStats() {
  fillPeriods();
  const year = $('#stats-period').value;
  const list = state.catches.filter(c => !year || c.date.startsWith(year));
  const out = $('#stats');
  if (!list.length) {
    out.innerHTML = '<p class="empty">Pas encore de prise sur cette période.</p>';
    return;
  }

  const total = list.reduce((s, c) => s + (c.weight || 0), 0);
  const outings = new Set(list.map(c => c.date)).size;
  const top = [...list].filter(c => c.weight).sort((a, b) => b.weight - a.weight).slice(0, 3);

  // Records par espèce
  const bySpecies = Object.entries(countBy(list, 'species')).map(([name, cs]) => {
    const best = cs.reduce((b, c) => (c.weight || 0) > (b.weight || 0) ? c : b, cs[0]);
    const maxLen = Math.max(0, ...cs.map(c => c.length || 0));
    return { name, n: cs.length, weight: cs.reduce((s, c) => s + (c.weight || 0), 0), best, maxLen };
  }).sort((a, b) => b.n - a.n || b.weight - a.weight);

  // Par mois (toutes années confondues, ou la saison choisie)
  const months = Array(12).fill(0);
  list.forEach(c => months[Number(c.date.slice(5, 7)) - 1]++);
  const mMax = Math.max(1, ...months);

  // Par spot
  const bySpot = Object.entries(countBy(list, 'spotId'))
    .map(([id, cs]) => ({ label: spotById(id)?.name || 'Spot supprimé', n: cs.length, extra: kg(cs.reduce((s, c) => s + (c.weight || 0), 0)) + ' kg' }))
    .sort((a, b) => b.n - a.n).slice(0, 6);

  // Conditions (seulement si renseignées)
  const byTide = Object.entries(countBy(list, 'tide')).map(([label, cs]) => ({ label, n: cs.length })).sort((a, b) => b.n - a.n);
  const coefBand = c => c.coef == null ? null : c.coef < 50 ? 'Morte-eau (< 50)' : c.coef < 80 ? 'Moyen (50-79)' : 'Vive-eau (≥ 80)';
  const byCoef = Object.entries(countBy(list, coefBand)).map(([label, cs]) => ({ label, n: cs.length })).sort((a, b) => b.n - a.n);
  const vis = list.filter(c => c.visibility != null);
  const underCount = list.filter(underMaille).length;

  out.innerHTML = `
    <div class="summary four">
      <div><b>${list.length}</b><span>prise${list.length > 1 ? 's' : ''}</span></div>
      <div><b>${kg(total)}</b><span>kg au total</span></div>
      <div><b>${outings}</b><span>sortie${outings > 1 ? 's' : ''} avec prise</span></div>
      <div><b>${top[0] ? fmtWeight(top[0].weight) : '–'}</b><span>record absolu</span></div>
    </div>

    <h2>Top 3</h2>
    <ul class="podium">${top.map((c, i) => `
      <li><span class="rank">${['🥇', '🥈', '🥉'][i]}</span>
        <span><b>${esc(c.species)}</b><small>${fmtDate(c.date)}${spotById(c.spotId) ? ' · ' + esc(spotById(c.spotId).name) : ''}</small></span>
        <span class="w">${fmtWeight(c.weight)}${c.length ? ' · ' + c.length + ' cm' : ''}</span></li>`).join('')}
    </ul>

    <h2>Records par espèce</h2>
    <div class="scroll"><table class="stats">
      <thead><tr><th>Espèce</th><th class="num">Prises</th><th class="num">Record</th><th class="num">Taille max</th></tr></thead>
      <tbody>${bySpecies.map(s => `<tr><td><b>${esc(s.name)}</b></td><td class="num">${s.n}</td>
        <td class="num">${s.best.weight ? fmtWeight(s.best.weight) : '–'}</td><td class="num">${s.maxLen ? s.maxLen + ' cm' : '–'}</td></tr>`).join('')}
      </tbody></table></div>

    <h2>Prises par mois</h2>
    <div class="months">${months.map((n, i) => `
      <div><b>${n || ''}</b><i class="${n ? '' : 'zero'}" style="height:${(n / mMax) * 100}%"></i><span>${MONTHS[i]}</span></div>`).join('')}
    </div>

    <h2>Meilleurs spots</h2>
    ${bySpot.length ? barList(bySpot) : '<p class="hint">Aucune prise rattachée à un spot.</p>'}

    ${sessionsBlock(year)}

    <h2>Conditions</h2>
    ${byTide.length || byCoef.length || vis.length ? `
      ${byTide.length ? '<p class="section-note">Prises selon la marée</p>' + barList(byTide) : ''}
      ${byCoef.length ? '<p class="section-note">Prises selon le coefficient</p>' + barList(byCoef) : ''}
      ${vis.length ? `<p class="section-note">Visibilité moyenne lors des prises : <b>${(vis.reduce((s, c) => s + c.visibility, 0) / vis.length).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} m</b> (sur ${vis.length} prise${vis.length > 1 ? 's' : ''})</p>` : ''}`
      : '<p class="hint">Renseigne la marée, le coefficient ou la visibilité dans « Plus de détails » pour voir ici dans quelles conditions tu prends le plus de poissons.</p>'}

    ${underCount ? `<p class="warn">${underCount} prise${underCount > 1 ? 's' : ''} sous la maille sur cette période.</p>` : ''}
  `;
}

function sessionsBlock(year) {
  const ss = Outings.allSessions().filter(s => !year || s.date.startsWith(year));
  if (!ss.length) return '';
  const ok = ss.filter(s => s.catches.length).length;
  const perSpot = Object.entries(countBy(ss, 'spotId')).map(([id, xs]) => {
    const w = xs.filter(s => s.catches.length).length;
    return { name: spotById(id)?.name || 'Spot supprimé', n: xs.length, rate: Math.round(w / xs.length * 100), fish: xs.reduce((n, s) => n + s.catches.length, 0) };
  }).sort((a, b) => b.n - a.n);
  const gear = Object.entries(countBy(ss.filter(s => s.real), 'wetsuit')).map(([name, xs]) => {
    const t = xs.map(s => s.conditions?.waterTemp).filter(v => v != null);
    return { name, n: xs.length, temp: t.length ? (t.reduce((a, b) => a + b, 0) / t.length).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' °C' : '–' };
  });
  const guns = Object.entries(countBy(ss.filter(s => s.real), 'speargun')).map(([name, xs]) => {
    const fish = xs.reduce((n, s) => n + s.catches.length, 0);
    return { label: name, n: fish, extra: `${xs.length} sortie${xs.length > 1 ? 's' : ''}` };
  });
  return `
    <h2>Sorties et réussite</h2>
    <p class="section-note">${ss.length} sortie${ss.length > 1 ? 's' : ''}, dont ${ok} avec prise (${Math.round(ok / ss.length * 100)} %)</p>
    <div class="scroll"><table class="stats">
      <thead><tr><th>Spot</th><th class="num">Sorties</th><th class="num">Réussite</th><th class="num">Prises</th></tr></thead>
      <tbody>${perSpot.map(r => `<tr><td><b>${esc(r.name)}</b></td><td class="num">${r.n}</td><td class="num">${r.rate} %</td><td class="num">${r.fish}</td></tr>`).join('')}</tbody>
    </table></div>
    ${gear.length ? `<h2>Matériel</h2>
      <p class="section-note">Combinaison selon la température de l'eau</p>
      <div class="scroll"><table class="stats"><thead><tr><th>Combinaison</th><th class="num">Sorties</th><th class="num">Eau moyenne</th></tr></thead>
      <tbody>${gear.map(g => `<tr><td>${esc(g.name)}</td><td class="num">${g.n}</td><td class="num">${g.temp}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${guns.length ? '<p class="section-note">Prises par arbalète</p>' + barList(guns) : ''}`;
}

$('#stats-period').addEventListener('change', renderStats);

/* ---------- Bilan de saison : PDF (impression) et Excel (CSV) ---------- */

function downloadCSV(name, header, rows) {
  const cell = v => {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = '\ufeff' + [header, ...rows].map(r => r.map(cell).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
}

$('#btn-csv').addEventListener('click', () => {
  const year = $('#stats-period').value;
  const list = state.catches.filter(c => !year || c.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date));
  const recs = recordIds();
  downloadCSV(`prises-${year || 'tout'}.csv`,
    ['Date', 'Heure', 'Espèce', 'Poids (g)', 'Taille (cm)', 'Spot', 'Latitude', 'Longitude', 'Marée', 'Coefficient', 'Météo', 'Vent', 'Houle (m)', 'Visibilité (m)', 'Eau (°C)', 'Profondeur (m)', 'Record', 'Sous maille', 'Notes'],
    list.map(c => { const s = spotById(c.spotId); return [c.date, c.time, c.species, c.weight, c.length, s?.name, s?.lat, s?.lng, c.tide, c.coef, c.weather, c.wind, c.swell, c.visibility, c.waterTemp, c.depth, recs.has(c.id) ? 'oui' : '', underMaille(c) ? 'oui' : '', c.notes]; }));
});

$('#btn-csv-outings').addEventListener('click', () => {
  const year = $('#stats-period').value;
  const list = Outings.allSessions().filter(s => !year || s.date.startsWith(year)).reverse();
  downloadCSV(`sorties-${year || 'tout'}.csv`,
    ['Date', 'Début', 'Fin', 'Spot', 'Prises', 'Espèces', 'Vent', 'Houle (m)', 'Eau (°C)', 'Coefficient', 'Visibilité (m)', 'Arbalète', 'Combinaison', 'Trace (km)', 'Notes'],
    list.map(s => { const k = s.conditions || {}; return [s.date, s.start, s.end, spotById(s.spotId)?.name, s.catches.length, [...new Set(s.catches.map(c => c.species))].join(', '), k.wind, k.swell, k.waterTemp, k.coef, s.visibility, s.speargun, s.wetsuit, s.trackKm, s.notes]; }));
});

$('#btn-print').addEventListener('click', () => {
  document.body.dataset.printTitle = 'Bilan ' + ($('#stats-period').value ? 'saison ' + $('#stats-period').value : 'depuis le début');
  try { window.print(); } catch { toast('Impression indisponible ici'); }
});
