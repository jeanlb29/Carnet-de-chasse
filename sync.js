'use strict';
// Synchronisation PC / téléphone via Supabase.
// Principe : chaque appareil garde tout en local (hors ligne OK). Quand il y a du réseau,
// on récupère ce qui a changé ailleurs, puis on envoie ce qui a changé ici. La version la plus récente gagne.

const Sync = (() => {
  const STORES = ['species', 'spots', 'outings', 'catches', 'photos'];
  const configured = typeof SUPABASE_URL === 'string' && SUPABASE_URL.startsWith('https://') && SUPABASE_KEY;
  const sb = configured && window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'carnet-auth' },
  }) : null;
  let user = null, running = false, again = false, timer = null;
  let status = { state: 'off', at: null, msg: '' };

  const meta = async (k, v) => {
    if (v === undefined) return (await DB.get('meta', k))?.value;
    await DB.put('meta', { id: k, value: v });
  };

  function setStatus(state, msg = '') {
    status = { state, msg, at: state === 'ok' ? new Date() : status.at };
    const pill = $('#sync-pill');
    if (pill) {
      pill.hidden = state === 'off';
      pill.className = 'pill sync ' + state;
      pill.textContent = { ok: '✓ Synchro', busy: '⟳ Synchro…', err: '⚠ Synchro', wait: '⏸ Synchro' }[state] || '';
      pill.title = msg || (status.at ? 'Dernière synchro ' + status.at.toLocaleTimeString('fr-FR') : '');
    }
    if (!$('#view-reglages').hidden) renderPanel();
  }

  /* ---------- Échanges avec le serveur ---------- */

  async function pull() {
    const since = (await meta('sync-pulled-' + user.id)) || '1970-01-01T00:00:00Z';
    let last = since, page = 0;
    for (;;) {
      const { data, error } = await sb.from('records').select('store,id,data,updated_at,server_ts')
        .gt('server_ts', since).order('server_ts').range(page * 500, page * 500 + 499);
      if (error) throw error;
      for (const store of STORES) {
        const rows = data.filter(r => r.store === store);
        if (!rows.length) continue;
        const local = Object.fromEntries((await DB.all(store, true)).map(r => [r.id, r]));
        const keep = [];
        for (const r of rows) {
          const l = local[r.id];
          if (l && l.updatedAt >= r.data.updatedAt) continue;   // la version locale est plus récente
          const obj = { ...r.data, _dirty: false };
          if (store === 'photos') {
            if (!obj.deleted) {
              const dl = await sb.storage.from('photos').download(`${user.id}/${r.id}.jpg`);
              if (dl.error) continue;
              obj.blob = dl.data;
            }
          }
          keep.push(obj);
        }
        if (keep.length) await DB.bulkPut(store, keep);
      }
      if (data.length) last = data[data.length - 1].server_ts;
      if (data.length < 500) break;
      page++;
    }
    await meta('sync-pulled-' + user.id, last);
  }

  async function push() {
    for (const store of STORES) {
      const dirty = (await DB.all(store, true)).filter(r => r._dirty);
      for (let i = 0; i < dirty.length; i += 200) {
        const chunk = dirty.slice(i, i + 200);
        const rows = [];
        for (const r of chunk) {
          const { _dirty, blob, ...data } = r;
          if (store === 'photos' && blob && !r.deleted) {
            const up = await sb.storage.from('photos').upload(`${user.id}/${r.id}.jpg`, blob, { upsert: true, contentType: 'image/jpeg' });
            if (up.error) throw up.error;
          }
          rows.push({ store, id: r.id, data, updated_at: r.updatedAt || new Date().toISOString() });
        }
        const { error } = await sb.from('records').upsert(rows, { onConflict: 'user_id,store,id' });
        if (error) throw error;
        // On ne retire le drapeau que si l'enregistrement n'a pas bougé pendant l'envoi.
        const fresh = await Promise.all(chunk.map(r => DB.get(store, r.id)));
        await DB.bulkPut(store, fresh.filter((f, k) => f && f.updatedAt === chunk[k].updatedAt).map(f => ({ ...f, _dirty: false })));
      }
    }
  }

  async function run() {
    if (!sb || !user) return;
    if (!navigator.onLine) return setStatus('wait', 'Hors ligne : la synchro reprendra avec le réseau');
    if (running) { again = true; return; }
    running = true;
    setStatus('busy');
    try {
      // Première synchro de ce compte sur cet appareil : tout ce qui existe ici doit partir.
      if (!(await meta('sync-init-' + user.id))) {
        for (const store of STORES) {
          const rows = await DB.all(store, true);
          await DB.bulkPut(store, rows.map(r => ({ ...r, _dirty: true })));
        }
        await meta('sync-init-' + user.id, true);
      }
      await pull();
      await push();
      setStatus('ok');
      await load(); fillSelects(); renderJournal(); renderSettings();
      if (!$('#sortie-home').hidden && !$('#view-saisie').hidden) Outings.home();
    } catch (e) {
      console.error(e);
      setStatus('err', e.message || String(e));
    } finally {
      running = false;
      if (again) { again = false; run(); }
    }
  }

  // Appelé après chaque modification locale : on regroupe sur 3 secondes.
  function soon() {
    if (!user) return;
    clearTimeout(timer);
    timer = setTimeout(run, 3000);
  }

  /* ---------- Compte ---------- */

  function renderPanel() {
    const box = $('#sync-panel');
    if (!box) return;
    if (!sb) {
      box.innerHTML = '<p class="hint">La synchro n\'est pas encore configurée.</p>';
      return;
    }
    if (!user) {
      box.innerHTML = `
        <p class="hint">Connecte-toi avec le même compte sur ton PC et ton téléphone : tes données s'échangent automatiquement.</p>
        <form id="sync-login">
          <label>E-mail <input type="email" name="email" autocomplete="username" required></label>
          <label>Mot de passe <input type="password" name="password" autocomplete="current-password" minlength="8" required></label>
          <div class="actions">
            <button class="primary" data-act="in">Se connecter</button>
            <button class="secondary" data-act="up">Créer mon compte (une seule fois)</button>
          </div>
        </form>`;
      return;
    }
    box.innerHTML = `
      <p>Connecté : <b>${esc(user.email)}</b></p>
      <p class="hint">${status.state === 'err' ? '⚠️ ' + esc(status.msg) : status.at ? 'Dernière synchro à ' + status.at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : 'Pas encore synchronisé.'}</p>
      <div class="actions">
        <button class="secondary" id="btn-sync-now">⟳ Synchroniser maintenant</button>
        <button class="secondary" id="btn-sync-out">Se déconnecter</button>
      </div>`;
    $('#btn-sync-now').onclick = run;
    $('#btn-sync-out').onclick = async () => { await sb.auth.signOut(); user = null; setStatus('off'); renderPanel(); };
  }

  async function onLogin(e) {
    e.preventDefault();
    const f = e.target, act = e.submitter?.dataset.act || 'in';
    const creds = { email: f.email.value.trim(), password: f.password.value };
    const res = act === 'up' ? await sb.auth.signUp({ ...creds, options: { emailRedirectTo: location.origin + location.pathname } }) : await sb.auth.signInWithPassword(creds);
    if (res.error) {
      const m = res.error.message || '';
      return toast(/confirm/i.test(m) ? 'Confirme d\'abord ton e-mail (lien reçu par mail)'
        : /invalid/i.test(m) ? 'E-mail ou mot de passe incorrect' : 'Erreur : ' + m, 4000);
    }
    if (act === 'up' && !res.data.session) {
      return toast('Compte créé. Clique sur le lien reçu par e-mail, puis reviens te connecter ici.', 6000);
    }
    user = res.data.user;
    toast('Connecté, synchronisation…');
    renderPanel();
    run();
  }

  async function init() {
    if (!sb) { renderPanel(); return; }
    const { data } = await sb.auth.getSession();
    user = data.session?.user || null;
    sb.auth.onAuthStateChange((_ev, session) => { user = session?.user || null; });
    document.addEventListener('submit', e => { if (e.target.id === 'sync-login') onLogin(e); });
    addEventListener('online', run);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); });
    setInterval(() => document.visibilityState === 'visible' && run(), 5 * 60e3);
    renderPanel();
    if (user) run();
  }

  return { init, soon, run, renderPanel, get user() { return user; } };
})();
