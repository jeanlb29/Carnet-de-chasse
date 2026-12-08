'use strict';
// Conditions automatiques via Open-Meteo (gratuit, sans compte) :
// météo, vent, houle, température de l'eau, hauteur d'eau (marée), coefficient estimé, indice de clarté.

const Cond = (() => {
  const BREST = [48.33, -4.60];      // port de référence des coefficients
  const UNIT_BREST = 6.10;           // 2 × unité de hauteur de Brest (3,05 m) → coef = marnage / 6,10 × 100
  const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  const cache = new Map();

  const dirName = deg => deg == null ? '' : DIRS[Math.round(((deg % 360) / 22.5)) % 16];
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return localISO(x); };
  const localISO = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const daysAgo = d => Math.round((Date.now() - new Date(d + 'T12:00:00')) / 864e5);

  function weatherLabel(code) {
    if (code == null) return null;
    if (code <= 1) return '☀️ Soleil';
    if (code === 2) return '⛅ Nuageux';
    if (code === 3) return '☁️ Couvert';
    if (code === 45 || code === 48) return '🌫️ Brume';
    return '🌧️ Pluie';
  }

  async function getJSON(url) {
    if (cache.has(url)) return cache.get(url);
    const p = fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    cache.set(url, p);
    p.catch(() => cache.delete(url));
    return p;
  }

  function marineURL(lat, lng, start, end) {
    return `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lng}` +
      `&hourly=sea_level_height_msl,wave_height,swell_wave_height,wave_period,sea_surface_temperature` +
      `&timezone=Europe%2FParis&start_date=${start}&end_date=${end}&cell_selection=sea`;
  }
  function weatherURL(lat, lng, start, end) {
    const host = daysAgo(end) > 80 ? 'historical-forecast-api.open-meteo.com' : 'api.open-meteo.com';
    return `https://${host}/v1/forecast?latitude=${lat}&longitude=${lng}` +
      `&hourly=weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,temperature_2m` +
      `&wind_speed_unit=kn&timezone=Europe%2FParis&start_date=${start}&end_date=${end}`;
  }

  // Pleines et basses mers trouvées sur la courbe horaire (affinées par interpolation parabolique).
  function extremes(times, h) {
    const out = [];
    for (let i = 1; i < h.length - 1; i++) {
      const a = h[i - 1], b = h[i], c = h[i + 1];
      if (a == null || b == null || c == null) continue;
      const isMax = b >= a && b > c, isMin = b <= a && b < c;
      if (!isMax && !isMin) continue;
      const den = a - 2 * b + c;
      const off = den ? 0.5 * (a - c) / den : 0;
      const t = new Date(times[i]); t.setMinutes(t.getMinutes() + Math.round(off * 60));
      out.push({ type: isMax ? 'PM' : 'BM', time: t, h: b - 0.25 * (a - c) * off });
    }
    return out;
  }

  function coefFor(ext, date) {
    let best = null;
    for (let i = 1; i < ext.length; i++) {
      if (localISO(ext[i].time) !== date && localISO(ext[i - 1].time) !== date) continue;
      const range = Math.abs(ext[i].h - ext[i - 1].h);
      if (best == null || range > best) best = range;
    }
    return best == null ? null : Math.max(20, Math.min(120, Math.round(best / UNIT_BREST * 100)));
  }

  function tideState(ext, when) {
    const prev = [...ext].reverse().find(e => e.time <= when);
    const next = ext.find(e => e.time > when);
    if (!prev || !next) return null;
    const near = e => Math.abs(e.time - when) < 45 * 60000;
    if (near(prev) || near(next)) {
      const e = near(prev) ? prev : next;
      return e.type === 'PM' ? 'Étale de pleine mer' : 'Étale de basse mer';
    }
    return prev.type === 'BM' ? 'Montante' : 'Descendante';
  }

  // Indice maison : la houle, la pluie (ruissellement) et le vent récents troublent l'eau.
  function clarity({ waveMax48, rain72, windMax24, coef }) {
    let s = 100;
    if (waveMax48 != null) s -= Math.min(55, waveMax48 * 25);
    if (rain72 != null) s -= Math.min(30, rain72 * 1.5);
    if (windMax24 != null) s -= Math.max(0, windMax24 - 12) * 2;
    if (coef != null && coef >= 95) s -= 10;
    s = Math.max(0, Math.round(s));
    return { score: s, label: s >= 70 ? 'Bonne' : s >= 40 ? 'Moyenne' : 'Mauvaise' };
  }

  // lat/lng du spot, date "AAAA-MM-JJ", heure "HH:MM" (midi par défaut)
  async function get(lat, lng, date, time = '12:00') {
    const start = addDays(date, -3), end = addDays(date, 1);
    const [mar, wx, brest] = await Promise.all([
      getJSON(marineURL(lat, lng, start, end)),
      getJSON(weatherURL(lat, lng, start, end)),
      getJSON(marineURL(BREST[0], BREST[1], start, end)).catch(() => null),
    ]);
    const when = new Date(`${date}T${time}`);
    const key = `${date}T${time.slice(0, 2)}:00`;
    const mi = mar.hourly.time.indexOf(key), wi = wx.hourly.time.indexOf(key);
    const pick = (o, k, i) => (i >= 0 ? o.hourly[k][i] : null);
    const win = (o, k, from, to) => o.hourly[k].filter((v, i) => {
      const t = new Date(o.hourly.time[i]); return v != null && t > from && t <= to;
    });
    const hrs = n => new Date(when - n * 3600e3);

    const ext = extremes(mar.hourly.time, mar.hourly.sea_level_height_msl);
    const bExt = brest ? extremes(brest.hourly.time, brest.hourly.sea_level_height_msl) : [];
    let coef = coefFor(bExt, date);
    if (coef == null) { const c = coefFor(ext, date); coef = c && Math.min(120, Math.round(c / 0.8)); }

    const waveMax48 = Math.max(...win(mar, 'wave_height', hrs(48), when), 0);
    const rain72 = win(wx, 'precipitation', hrs(72), when).reduce((s, v) => s + v, 0);
    const windMax24 = Math.max(...win(wx, 'wind_speed_10m', hrs(24), when), 0);
    const windKn = pick(wx, 'wind_speed_10m', wi), windDeg = pick(wx, 'wind_direction_10m', wi);

    return {
      source: 'open-meteo',
      weather: weatherLabel(pick(wx, 'weather_code', wi)),
      wind: windKn == null ? null : `${dirName(windDeg)} ${Math.round(windKn)} nds`,
      windKn, windDeg, gustKn: pick(wx, 'wind_gusts_10m', wi),
      airTemp: pick(wx, 'temperature_2m', wi),
      swell: pick(mar, 'wave_height', mi) != null ? Math.round(pick(mar, 'wave_height', mi) * 10) / 10 : null,
      wavePeriod: pick(mar, 'wave_period', mi),
      waterTemp: pick(mar, 'sea_surface_temperature', mi) != null ? Math.round(pick(mar, 'sea_surface_temperature', mi) * 2) / 2 : null,
      tide: tideState(ext, when),
      coef,
      tides: ext.filter(e => localISO(e.time) === date)
        .map(e => ({ type: e.type, time: e.time.toTimeString().slice(0, 5) })),
      rain72: Math.round(rain72 * 10) / 10, waveMax48, windMax24,
      clarity: clarity({ waveMax48, rain72, windMax24, coef }),
    };
  }

  return { get, dirName, clarity, today: () => localISO(new Date()) };
})();
