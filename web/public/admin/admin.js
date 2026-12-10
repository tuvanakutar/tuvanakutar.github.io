/* Tuvana atelier panel — edits the site's content files on GitHub.
   Everything lives in the repo: web/src/content/*.json and web/public/uploads/.
   "YAYINLA" makes one commit; the GitHub workflow then rebuilds the site. */
(() => {
  'use strict';
  const CONTENT = 'web/src/content/';
  const UPLOADS = 'web/public/uploads/';
  const FILES = ['settings', 'posts', 'projects', 'shop', 'maps', 'favorites', 'moodboard', 'qa', 'series'];
  const KEY = 'tuvana-admin';

  const $ = (s, r = document) => r.querySelector(s);
  const app = $('#app');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let cfg = load() || {};
  let data = {};          // settings, posts, projects, shop
  let orig = {};          // JSON text as loaded, to detect changes
  let pending = {};       // uploads not yet published: '/uploads/x.jpg' -> { b64, url }
  let tab = 'settings';
  let editing = null;     // { kind: 'post'|'project'|'shop', index }
  let pinItem = 0;

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} }

  /* ---------- GitHub ---------- */
  async function gh(path, opts = {}) {
    const res = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}${path}`, {
      cache: 'no-store',
      ...opts,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(res.status === 401 ? 'Anahtar (token) geçersiz ya da süresi dolmuş.' : res.status === 404 ? 'Depo bulunamadı ya da anahtarın bu depoya izni yok.' : `GitHub ${res.status}: ${t.slice(0, 160)}`);
    }
    return res.status === 204 ? null : res.json();
  }
  const b64ToText = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));
  const textToB64 = (txt) => { const b = new TextEncoder().encode(txt); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

  async function loadAll() {
    for (const f of FILES) {
      let txt = '[]';
      try {
        const r = await gh(`/contents/${CONTENT}${f}.json?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`);
        txt = r.content ? b64ToText(r.content) : await (await fetch(r.download_url, { cache: 'no-store' })).text();
      } catch (e) { if (!['maps', 'favorites', 'moodboard', 'qa', 'series'].includes(f)) throw e; }
      data[f] = JSON.parse(txt);
      orig[f] = ser(data[f]);
    }
    data.settings.texts ||= {};
    data.settings.sections ||= {};
    data.settings.currently ||= {};
    data.settings.instagramPhotos ||= [];
    initLists(data.settings);
    orig.settings = ser(data.settings);
  }

  // Menu, footer, find me and currently are editable lists (older files get them filled in once).
  function initLists(st) {
    const ORDER = ['intro', 'about', 'journal', 'shop', 'instagram', 'qa', 'contact'];
    st.sectionOrder = (st.sectionOrder || []).filter((k) => ORDER.includes(k));
    // new sections go in their default place (before the ones that follow them)
    ORDER.forEach((k, i) => { if (st.sectionOrder.includes(k)) return; const next = ORDER.slice(i + 1).find((x) => st.sectionOrder.includes(x)); next ? st.sectionOrder.splice(st.sectionOrder.indexOf(next), 0, k) : st.sectionOrder.push(k); });
    const t = st.texts || {};
    const ig = st.instagram ? `https://instagram.com/${st.instagram}` : '';
    st.navLinks ||= [
      { label: t.navPortfolio || 'Portfolio', url: '/portfolio/' },
      { label: t.navJournal || 'Journal', url: '/#journal' },
      { label: t.navShop || 'Shop', url: '/#shop' },
      { label: t.navAbout || 'About', url: '/#about' },
      { label: t.navContact || 'Contact', url: '/#contact' },
      ...(ig ? [{ label: t.navInstagram || 'Instagram', url: ig }] : []),
    ];
    st.footerLinks ||= [
      ...(ig ? [{ label: 'Instagram', url: ig }] : []),
      ...(st.pinterest ? [{ label: 'Pinterest', url: `https://pinterest.com/${st.pinterest}` }] : []),
      { label: t.navContact || 'Contact', url: '/#contact' },
    ];
    st.socialLinks ||= [
      ...(ig ? [{ label: 'Instagram', text: '@' + st.instagram, url: ig }] : []),
      ...(st.pinterest ? [{ label: 'Pinterest', text: '@' + st.pinterest, url: `https://pinterest.com/${st.pinterest}` }] : []),
      { label: t.emailRibbon || 'Email', text: st.email || '', url: st.email ? `mailto:${st.email}` : '/#contact' },
    ];
    const c = st.currently || {};
    st.currentlyItems ||= [
      { label: t.labelReading || 'Reading', value: c.reading || '', url: '' },
      { label: t.labelSewing || 'Sewing', value: c.sewing || '', url: '' },
      { label: t.labelWearing || 'Wearing', value: c.wearing || '', url: '' },
      { label: t.labelListening || 'Listening', value: c.listening || '', url: '' },
    ];
  }

  const ser = (v, sp) => JSON.stringify(v, (k, x) => (k.startsWith('_') ? undefined : x), sp);
  const changedFiles = () => FILES.filter((f) => ser(data[f]) !== orig[f]);
  const isDirty = () => changedFiles().length > 0 || Object.keys(pending).length > 0;

  async function publish() {
    const files = changedFiles();
    const uploads = Object.entries(pending);
    if (!files.length && !uploads.length) return;
    setStatus('yayınlanıyor…');
    $('#publish').disabled = true;
    try {
      const ref = await gh(`/git/ref/heads/${cfg.branch}`);
      const base = await gh(`/git/commits/${ref.object.sha}`);
      const tree = [];
      for (const [src, u] of uploads) {
        const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: u.b64, encoding: 'base64' }) });
        tree.push({ path: 'web/public' + src, mode: '100644', type: 'blob', sha: blob.sha });
      }
      for (const f of files) {
        const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: textToB64(ser(data[f], 2) + '\n'), encoding: 'base64' }) });
        tree.push({ path: `${CONTENT}${f}.json`, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const newTree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: base.tree.sha, tree }) });
      const names = { settings: 'ayarlar', posts: 'journal', projects: 'portfolyo', shop: 'shop', maps: 'city maps', favorites: 'things I love', moodboard: 'moodboard', qa: 'q&a', series: 'seriler' };
      const msg = `Panel: ${[...files.map((f) => names[f]), uploads.length ? `${uploads.length} dosya` : ''].filter(Boolean).join(', ')} güncellendi`;
      const commit = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message: msg, tree: newTree.sha, parents: [ref.object.sha] }) });
      await gh(`/git/refs/heads/${cfg.branch}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
      for (const f of files) orig[f] = ser(data[f]);
      qaAfterPublish();
      // keep showing local previews until the new site is live
      for (const [src, u] of uploads) shown[src] = u.url;
      pending = {};
      setStatus('');
      toast('Yayınlandı. Site 1–2 dakika içinde güncellenir.');
    } catch (e) {
      setStatus('');
      toast('Yayınlanamadı: ' + e.message);
    }
    refreshPublish();
  }

  /* ---------- images ---------- */
  const shown = {};
  const imgUrl = (src) => (pending[src]?.url || shown[src] || src || '');
  const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

  async function readImage(file, max = 1800) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    // Keep see-through backgrounds: PNG/WebP/GIF with transparent pixels stay transparent (WebP, or PNG where WebP isn't supported).
    let alpha = false;
    if (!/jpe?g/i.test(file.type)) {
      const px = ctx.getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < px.length; i += 16) if (px[i] < 250) { alpha = true; break; }
    }
    let blob = await new Promise((r) => c.toBlob(r, alpha ? 'image/webp' : 'image/jpeg', alpha ? 0.9 : 0.86));
    if (alpha && (!blob || blob.type !== 'image/webp')) blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
    const b64 = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    const d = new Date();
    const src = `/uploads/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${slugify(file.name.replace(/\.[^.]+$/, '')) || 'foto'}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    pending[src] = { b64, url: URL.createObjectURL(blob) };
    return src;
  }

  /* External images (e.g. imported from the old Wix blog) -> copy into /uploads/ */
  const EXT_RE = /https?:\/\/[^\s)"']+\.(?:jpe?g|png|webp|gif)/gi;
  function extUrls() {
    const set = new Set();
    for (const p of data.posts || []) {
      if (/^https?:/.test(p.cover || '')) set.add(p.cover);
      for (const m of String(p.body || '').match(EXT_RE) || []) set.add(m);
    }
    return [...set];
  }
  const extCount = () => extUrls().length;
  async function importExternal(btn) {
    const urls = extUrls(); let done = 0, fail = 0;
    for (const u of urls) {
      btn.textContent = `Kopyalanıyor… ${done + fail + 1}/${urls.length}`;
      try {
        const res = await fetch(u, { cache: 'no-store' });
        if (!res.ok) throw new Error(res.status);
        const blob = await res.blob();
        const name = (u.split('/').pop() || 'foto').replace(/~mv2/, '').replace(/^[a-z0-9]+_/, 'blog-').slice(0, 30);
        const src = await readImage(new File([blob], name, { type: blob.type }));
        for (const p of data.posts) {
          if (p.cover === u) p.cover = src;
          if (p.body && p.body.includes(u)) p.body = p.body.split(u).join(src);
        }
        done++;
      } catch { fail++; }
    }
    render(); refreshPublish();
    toast(fail ? `${done} görsel kopyalandı, ${fail} tanesi alınamadı. Yayınla'ya bas.` : `${done} görsel kopyalandı. Şimdi Yayınla'ya bas.`);
  }

  /* ---------- path helpers ---------- */
  function getPath(path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), data); }
  function setPath(path, val) {
    const ks = path.split('.'); const last = ks.pop();
    const o = ks.reduce((o, k) => (o[k] ??= {}), data);
    o[last] = val;
  }

  /* ---------- UI bits ---------- */
  function setStatus(t) { $('#status').textContent = t; }
  function refreshPublish() {
    const d = isDirty();
    $('#publish').disabled = !d;
    if (!$('#status').textContent || $('#status').textContent === 'kaydedilmemiş değişiklik var') setStatus(d ? 'kaydedilmemiş değişiklik var' : '');
  }
  let toastT;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 4200); }

  const field = (label, path, { type = 'text', hint = '', wide = false, rows = 3 } = {}) => {
    const v = getPath(path) ?? '';
    const input = type === 'textarea'
      ? `<textarea data-bind="${path}" rows="${rows}">${esc(v)}</textarea>`
      : `<input type="${type}" data-bind="${path}" value="${esc(v)}"${type === 'number' ? ' data-num step="any"' : ''}>`;
    return `<label class="field${wide ? ' wide' : ''}"><span>${esc(label)}</span>${input}${hint ? `<small class="hint">${esc(hint)}</small>` : ''}</label>`;
  };
  const photo = (label, path) => {
    const v = getPath(path);
    return `<div class="photo"><span class="field"><span>${esc(label)}</span></span>
      <div class="photo-frame">${v ? `<img src="${esc(imgUrl(v))}" alt="">` : '<span class="ph"></span>'}</div>
      <div class="photo-actions">
        <span class="btn small file-btn">${v ? 'Değiştir' : 'Fotoğraf yükle'}<input type="file" accept="image/*" data-photo="${path}" aria-label="${esc(label)}"></span>
        ${v ? `<button class="btn small quiet" data-clear="${path}">Kaldır</button>` : ''}
      </div></div>`;
  };
  const toggle = (label, key, hint) => {
    const on = data.settings.sections[key] !== false;
    return `<label class="row" style="cursor:pointer"><span class="row-main"><span class="row-title">${esc(label)}</span><br><span class="row-sub">${esc(hint)}</span></span>
      <span class="btn small ${on ? 'primary' : ''}" aria-hidden="true">${on ? 'AÇIK' : 'KAPALI'}</span>
      <input type="checkbox" data-toggle="${key}" ${on ? 'checked' : ''} style="width:22px;height:22px"></label>`;
  };

  // An editable list: each row has the given fields, plus up/down/delete; "+ add" at the end.
  const listEditor = (path, cols, addLabel, blank) => {
    const arr = getPath(path) || [];
    return `<div class="list">${arr.map((_, i) => `
      <div class="item">
        <div class="item-head"><span class="num">${i + 1}</span>
          <span style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn small" data-lmove="${path}:${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-lmove="${path}:${i}:1" ${i === arr.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <button class="btn small danger" data-ldel="${path}:${i}">Sil</button>
          </span></div>
        <div class="grid2">${cols.map(([k, l, type, hint]) => field(l, `${path}.${i}.${k}`, { type: type || 'text', hint: hint || '' })).join('')}</div>
      </div>`).join('')}
      <button class="btn" data-ladd="${path}" data-blank='${esc(JSON.stringify(blank))}'>+ ${esc(addLabel)}</button></div>`;
  };
  const URL_HINT = 'Tam adres (https://…), e-posta için mailto:adres, sitedeki bir bölüm için /#journal gibi';

  /* ---------- Instagram (previews only; the site itself uses INSTAGRAM_TOKEN on GitHub) ---------- */
  const codeOf = (url = '') => (url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || '';
  const igCache = {};      // code -> { state: 'loading'|'ok'|'missing'|'error', slides: [thumbUrl], msg }
  let igAll = null;        // the account's posts, fetched once
  async function igPosts() {
    if (igAll) return igAll;
    const fields = 'id,media_type,media_url,thumbnail_url,permalink,children{media_type,media_url,thumbnail_url}';
    const tk = encodeURIComponent(cfg.igToken);
    let base = 'https://graph.instagram.com/me/media';
    const probe = await fetch(`https://graph.instagram.com/me?fields=id&access_token=${tk}`, { cache: 'no-store' });
    if (!probe.ok) {
      // newer "Unified login" keys live on graph.facebook.com
      const r = await fetch(`https://graph.facebook.com/v26.0/me/assigned_instagram_accounts?access_token=${tk}`, { cache: 'no-store' });
      const id = r.ok ? (await r.json()).data?.[0]?.id : null;
      if (!id) throw new Error('Instagram anahtarı geçersiz ya da hesabın bu anahtarla paylaşılmamış.');
      base = `https://graph.facebook.com/v26.0/${id}/media`;
    }
    let next = `${base}?fields=${encodeURIComponent(fields)}&limit=50&access_token=${tk}`;
    const all = [];
    for (let i = 0; next && i < 20; i++) {
      const r = await fetch(next, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 400 || r.status === 190 ? 'Instagram anahtarı geçersiz ya da süresi dolmuş.' : `Instagram ${r.status}`);
      const b = await r.json();
      all.push(...(b.data || []));
      next = b.paging?.next;
    }
    return (igAll = all);
  }
  // Pictures the site already downloaded (GitHub saves every slide of each pasted link at publish time)
  let igSite = null;
  async function igSiteIndex() {
    if (igSite) return igSite;
    try { const r = await fetch('/ig/index.json?t=' + Date.now(), { cache: 'no-store' }); igSite = r.ok ? await r.json() : { byCode: {} }; }
    catch { igSite = { byCode: {} }; }
    return igSite;
  }
  function igLookup(url) {
    const code = codeOf(url);
    if (!code) return null;
    if (igCache[code]) return igCache[code];
    igCache[code] = { state: 'loading', slides: [] };
    const viaApi = () => igPosts().then((all) => {
      const m = all.find((x) => codeOf(x.permalink) === code);
      if (!m) return false;
      const list = m.children?.data?.length ? m.children.data : [m];
      igCache[code] = { state: 'ok', slides: list.map((c) => (c.media_type === 'VIDEO' ? c.thumbnail_url : c.media_url)) };
      return true;
    }).catch(() => false);
    igSiteIndex().then(async (idx) => {
      const hit = idx.byCode?.[code];
      if (hit && hit.slides) {
        const n = Math.max(hit.count || 0, ...Object.keys(hit.slides).map(Number));
        igCache[code] = { state: 'ok', slides: Array.from({ length: n }, (_, i) => hit.slides[i + 1] || '') };
      } else if (!(cfg.igToken && (await viaApi()))) {
        igCache[code] = { state: 'pending', slides: [] };
      }
      render();
    });
    return igCache[code];
  }
  // Slides of one Instagram link: the photos you upload for it (or ones GitHub managed to download).
  // multi: pick several (shop) or one (Instagram section).
  function slidesOf(obj) {
    if (obj.photos?.length) return obj.photos.map((src) => imgUrl(src));
    const hit = codeOf(obj.url) ? igLookup(obj.url) : null;
    return hit && hit.state === 'ok' ? hit.slides : [];
  }
  function slidePicker(path, multi) {
    const obj = getPath(path) || {};
    const pick = obj.pick || [];
    if (obj.url && !codeOf(obj.url)) return '<p class="err">Bu bir Instagram gönderi linki değil (instagram.com/p/… olmalı).</p>';
    const slides = slidesOf(obj);
    const on = (n) => (pick.length ? pick.includes(n) : n === 1);
    const upload = `<span class="btn small file-btn">${obj.photos?.length ? 'Fotoğrafları değiştir' : 'Fotoğrafları yükle'}<input type="file" accept="image/*" multiple data-igphotos="${path}" aria-label="Gönderinin fotoğrafları"></span>`;
    return `<p class="hint">Gönderinin fotoğraflarını telefonuna indirip buraya yükle. Slideshow ise karelerin hepsini sırasıyla bir kerede seçebilirsin.</p>
      <div class="photo-actions" style="margin:8px 0 12px">${upload}${obj.photos?.length ? `<button class="btn small quiet" data-clear="${path}.photos">Fotoğrafları kaldır</button>` : ''}</div>
      ${slides.length ? `<p class="hint">${slides.length > 1 ? (multi ? 'Sitede görünecek kareleri seç:' : 'Gösterilecek kareyi seç:') : ''}</p>
      <div class="ig-grid">${slides.map((src, i) => `
        <label class="photo" style="cursor:pointer">
          <span class="photo-frame" style="transform:none;${on(i + 1) ? 'outline:3px solid var(--rose)' : 'opacity:.55'}">${src ? `<img src="${esc(src)}" alt="Kare ${i + 1}">` : '<span class="ph"></span>'}</span>
          ${slides.length > 1 ? `<span><input type="${multi ? 'checkbox' : 'radio'}" name="pk-${esc(path)}" data-pick="${path}:${i + 1}" ${on(i + 1) ? 'checked' : ''}> Kare ${i + 1}</span>` : ''}
        </label>`).join('')}</div>` : ''}`;
  }
  const igThumb = (url, n = 1, obj) => (obj?.photos?.[n - 1] ? imgUrl(obj.photos[n - 1]) : igCache[codeOf(url)]?.slides?.[n - 1] || '');

  /* ---------- screens ---------- */
  function renderLogin(err = '') {
    $('#topActions').hidden = true;
    app.innerHTML = `
      <div class="card login">
        <p class="script">welcome back</p>
        <h1>Atelier paneli</h1>
        <p class="muted">Panel, sitenin içeriklerini GitHub deponda değiştirir. Bir kez giriş yaparsın; bilgiler sadece bu tarayıcıda saklanır.</p>
        ${err ? `<p class="err">${esc(err)}</p>` : ''}
        <form id="login" class="grid2" style="margin-top:20px">
          <label class="field"><span>GitHub kullanıcı adın</span><input name="owner" value="${esc(cfg.owner || '')}" required autocomplete="username"></label>
          <label class="field"><span>Depo adı</span><input name="repo" value="${esc(cfg.repo || 'tuvana-site')}" required></label>
          <label class="field wide"><span>Anahtar (token)</span><input name="token" type="password" value="" required autocomplete="current-password"></label>
          <div class="field wide"><button class="btn stamp" type="submit">GİRİŞ</button></div>
        </form>
        <p class="section-title">Anahtar nasıl alınır?</p>
        <ol>
          <li>GitHub → profil fotoğrafın → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
          <li>Repository access: <b>Only select repositories</b> → depon.</li>
          <li>Permissions → Repository → <b>Contents: Read and write</b>.</li>
          <li>Oluşan anahtarı buraya yapıştır.</li>
        </ol>
      </div>`;
    $('#login').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      cfg = { owner: f.get('owner').trim(), repo: f.get('repo').trim(), token: f.get('token').trim() };
      try {
        app.innerHTML = '<p class="loading">Açılıyor…</p>';
        const repo = await gh('');
        cfg.branch = repo.default_branch || 'main';
        await loadAll();
        save();
        render();
      } catch (er) { renderLogin(er.message); }
    };
  }

  const TABS = [
    ['settings', 'Hakkımda'], ['links', 'Menü & linkler'], ['texts', 'Metinler'], ['sections', 'Bölümler'],
    ['journal', 'Journal'], ['portfolio', 'Portfolyo'], ['shop', 'Shop the post'], ['instagram', 'Instagram'], ['maps', 'City maps'], ['favorites', 'Things I love'], ['moodboard', 'Moodboard'], ['qa', 'Q&A'], ['stats', 'İstatistik'],
  ];

  function render() {
    $('#topActions').hidden = false;
    const tabs = `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button class="tab" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>`;
    const body = { settings: vSettings, links: vLinks, texts: vTexts, sections: vSections, journal: vJournal, portfolio: vPortfolio, shop: vShop, instagram: vInstagram, maps: vMaps, favorites: vFavs, moodboard: vMood, qa: vQA, stats: () => vStats() + vVisitors() }[tab]();
    app.innerHTML = tabs + body;
    afterRender();
    refreshPublish();
  }

  function vSettings() {
    const S = 'settings.';
    return `<p class="script">hello</p><h1>Hakkımda</h1>
      <div class="card" style="margin-top:28px"><div class="grid2">
        ${field('Ad soyad', S + 'name')}${field('Occupation (unvan)', S + 'occupation', { hint: 'Boş bırakırsan bu satır gizlenir.' })}
        ${field('Born in', S + 'bornIn')}${field('Lives in', S + 'livesIn')}
        ${field('Loves', S + 'loves', { wide: true })}
      </div>
      <p class="section-title">İki fotoğraf</p>
      <label class="field"><span>Düzen</span>
        <select data-bind="settings.photoLayout" data-rerender>${[['two', 'İki fotoğraf'], ['one', 'Tek fotoğraf (ortada)'], ['note', '1 fotoğraf + el yazısı not'], ['quote', '1 fotoğraf + alıntı'], ['receipt', '1 fotoğraf + fiş (favoriler listesi)']].map(([v, l]) => `<option value="${v}"${(data.settings.photoLayout || 'two') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${data.settings.photoLayout === 'note' ? `${field('Not (her satır yeni satır)', S + 'noteText', { type: 'textarea', rows: 4 })}${field('İmza', S + 'noteSign', { hint: 'örn. xo Tuvana' })}` : ''}
      ${data.settings.photoLayout === 'quote' ? `${field('Alıntı', S + 'quoteText', { type: 'textarea', rows: 4 })}${field('Kimin sözü', S + 'quoteBy')}` : ''}
      ${data.settings.photoLayout === 'receipt' ? `${field('Fiş başlığı', S + 'receiptTitle', { hint: "Boşsa: TODAY'S FAVORITES" })}${listEditor('settings.receiptItems', [['label', 'Ne (örn. Coffee)'], ['value', 'Favorim (örn. Iced latte)']], 'Satır ekle', { label: '', value: '' })}${field('Toplam satırı', S + 'receiptTotal', { hint: 'Boşsa: TOTAL' })}${field('Alttaki el yazısı', S + 'receiptThanks', { hint: 'Boşsa: thank you, come again' })}` : ''}
      <p class="hint">Tek fotoğraflı düzenlerde Fotoğraf 1 kullanılır, polaroid olarak görünür.</p>
      <label class="field"><span>Fotoğraf görünümü (iki fotoğraf düzeni için)</span>
        <select data-bind="settings.photoStyle">${[['polaroid', 'Polaroid (bant + ataş)'], ['film', 'Film şeridi'], ['booth', 'Fotoğraf kabini şeridi'], ['stamp', 'Pul + posta damgası'], ['clipping', 'Yırtık dergi kupürü']].map(([v, l]) => `<option value="${v}"${(data.settings.photoStyle || 'polaroid') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="grid2">
        <div>${photo('Fotoğraf 1', S + 'heroPhoto')}${field('Altyazı', S + 'heroCaption')}</div>
        <div>${photo('Fotoğraf 2', S + 'atelierPhoto')}${field('Altyazı', S + 'atelierCaption')}</div>
      </div>
      <p class="section-title">Currently kartı</p>
      ${listEditor('settings.currentlyItems', [['label', 'Başlık (örn. Listening)'], ['value', 'Yazı (örn. playlist adı)'], ['url', 'Link (isteğe bağlı)', 'url', 'örn. Spotify playlist linkin']], 'Satır ekle', { label: '', value: '', url: '' })}
      <p class="hint">Yazısı boş olan satır kartta görünmez. Linki olan satır tıklanabilir olur.</p>
      <p class="section-title">İletişim ve Instagram</p>
      <div class="grid2">
        ${field('E-posta', S + 'email', { type: 'email', hint: 'İletişim formu mesajları bu adrese yazılır' })}
        ${field('Instagram kullanıcı adı', S + 'instagram', { hint: '@ olmadan — Instagram akışı bölümü için' })}
        ${field('Contact kısa yazı', S + 'contactIntro', { type: 'textarea', rows: 2 })}
        ${field('Footer satırı', S + 'footerLine')}
      </div></div>`;
  }

  function vLinks() {
    return `<p class="script">links</p><h1>Menü &amp; linkler</h1>
      <p class="muted">Sıralamayı oklarla değiştirirsin. Kapattığın bir bölüme giden link (örn. /#shop) menüden kendiliğinden gizlenir.</p>
      <div class="card"><h2>Menü</h2><p class="hint">Sol baştaki isim etiketi her zaman ana sayfaya gider.</p>
        ${listEditor('settings.navLinks', [['label', 'Yazı'], ['url', 'Link', 'text', URL_HINT]], 'Menüye link ekle', { label: '', url: '' })}</div>
      <div class="card"><h2>Find me</h2><p class="hint">Saten kurdeleler: solda ad, sağda küçük yazı (örn. @kullaniciadi).</p>
        ${listEditor('settings.socialLinks', [['label', 'Ad (örn. TikTok)'], ['text', 'Küçük yazı (örn. @tuvanakutar)'], ['url', 'Link', 'text', URL_HINT]], 'Kurdele ekle', { label: '', text: '', url: '' })}</div>
      <div class="card"><h2>Footer</h2>
        ${listEditor('settings.footerLinks', [['label', 'Yazı'], ['url', 'Link', 'text', URL_HINT]], 'Footer’a link ekle', { label: '', url: '' })}</div>`;
  }

  const TEXTS = [
    ['Genel', [['siteTitle', 'Sekme başlığı (Google’da görünen ad)'], ['siteDescription', 'Site açıklaması (Google’da görünen)']]],
    ['Giriş', [['introTitle', 'Büyük başlık'], ['labelName', 'Form: Name'], ['labelOccupation', 'Form: Occupation'], ['labelBornIn', 'Form: Born in'], ['labelLivesIn', 'Form: Lives in'], ['labelLoves', 'Form: Loves']]],
    ['Find me ve Currently', [['findMe', 'Find me el yazısı başlık'], ['currentlyTitle', 'Currently kart başlığı']]],
    ['Journal', [['journalScript', 'El yazısı başlık'], ['journalTitle', 'Ana sayfa başlığı'], ['journalAll', 'Tüm yazılar linki'], ['journalPageTitle', 'Journal sayfası başlığı'], ['journalBack', 'Yazıdan geri dönüş linki'], ['cardIssue', 'Kart: ISSUE'], ['cardTitle', 'Kart: Title'], ['cardTopic', 'Kart: Topic'], ['cardDate', 'Kart: Date'], ['cardRead', 'Kart: Read'], ['prevIssue', 'Yazı sonu: önceki'], ['nextIssue', 'Yazı sonu: sonraki'], ['relatedScript', 'Önerilenler el yazısı'], ['relatedTitle', 'Önerilenler başlığı']]],
    ['City maps', [['mapsTitle', 'Sekme/sayfa adı'], ['mapsScript', 'El yazısı başlık'], ['mapsPageTitle', 'Sayfa başlığı'], ['mapsIntro', 'Sayfa kısa yazısı'], ['mapsPlaces', '“places” kelimesi'], ['mapsBeen', '“been there” yazısı'], ['mapsAll', 'Filtre: All'], ['mapsBeenChip', 'Filtre: Been there'], ['mapsLocal', 'Rozet: local pick'], ['mapsBack', 'Geri dönüş linki']]],
    ['Q&A', [['qaTitle', 'Sekme adı'], ['qaScript', 'El yazısı başlık'], ['qaPageTitle', 'Sayfa başlığı'], ['qaIntro', 'Kısa yazı'], ['qaDear', 'Mektup başı'], ['qaPlaceholder', 'Soru kutusundaki silik yazı'], ['qaNameLabel', 'İsim satırı başı'], ['qaNamePlaceholder', 'İsim kutusundaki silik yazı'], ['qaSend', 'Gönder butonu'], ['qaListTitle', 'Cevaplar başlığı'], ['qaSign', 'Cevap altı imza'], ['qaEnvTo', 'Zarfın üstündeki yazı'], ['qaOpen', 'Zarfı açma butonu'], ['qaThanks', 'Gönderince zarftaki etiket'], ['qaHomeIntro', 'Ana sayfa: kısa yazı'], ['qaHomeLink', 'Ana sayfa: cevaplar linki']]],
    ['Moodboard', [['moodTitle', 'Sekme adı'], ['moodScript', 'El yazısı başlık'], ['moodPageTitle', 'Sayfa başlığı'], ['moodIntro', 'Kısa yazı'], ['moodSoft', 'Kolajdaki etiket: italik kelime (ikisini de silersen etiket kalkar)'], ['moodBold', 'Kolajdaki etiket: kalın kelime'], ['moodEmpty', 'Boşken yazı']]],
    ['Things I love', [['favTitle', 'Sekme/sayfa adı'], ['favScript', 'El yazısı başlık'], ['favPageTitle', 'Sayfa başlığı'], ['favIntro', 'Sayfa kısa yazısı'], ['favAll', 'Filtre: All'], ['favShop', 'Shop butonu'], ['favEmpty', 'Liste boşken yazı']]],
    ['Portfolyo', [['portfolioSeriesScript', 'Seri sayfası el yazısı'], ['portfolioPieces', 'Seri kapağı: “pieces”'], ['portfolioBack', 'Seri sayfası: geri linki'], ['portfolioScript', 'El yazısı başlık (silersen gizlenir)'], ['portfolioTitle', 'Sayfa başlığı'], ['portfolioIntro', 'Kısa yazı'], ['labelStyle', 'Kart: Style'], ['labelSample', 'Kart: Sample #'], ['labelYear', 'Kart: Date']]],
    ['Shop the post', [['shopScript', 'Shop sayfası el yazısı başlık (silersen gizlenir)'], ['shopPrev', 'Gönderi sayfası: önceki'], ['shopNext', 'Gönderi sayfası: sonraki'], ['shopBack', 'Gönderi sayfası: tümüne dön'], ['shopTitle', 'Ana sayfa başlığı'], ['shopHomeButton', 'Ana sayfa butonu'], ['shopPageTitle', 'Shop sayfası başlığı (boşsa: Shop the post.)'], ['shopButton', 'Buton'], ['shopNote', 'Alt not']]],
    ['Instagram', [['instagramButton', 'Takip butonu']]],
    ['Contact', [['contactScript', 'El yazısı başlık'], ['contactTitle', 'Başlık'], ['labelEmail', 'Form: Email'], ['labelSubject', 'Form: Subject'], ['labelMessage', 'Form: Message'], ['contactSend', 'Gönder butonu'], ['contactNoEmail', 'E-posta yoksa çıkan not'], ['contactOpening', 'Gönderince çıkan not']]],
    ['Footer', [['footerLabel', 'Etiket alt satırı'], ['footerScript', 'El yazısı satır'], ['footerCopy', 'Telif satırı']]],
  ];
  function vTexts() {
    return `<p class="script">every word</p><h1>Metinler</h1><p class="muted">Sitede görünen bütün başlık, buton ve etiketler.</p>
      ${TEXTS.map(([g, list]) => `<div class="card"><p class="section-title" style="margin-top:0">${esc(g)}</p><div class="grid2">
        ${list.map(([k, l]) => field(l, 'settings.texts.' + k)).join('')}</div></div>`).join('')}`;
  }

  const SECTION_NAMES = { intro: 'Giriş (Hello + polaroidler)', about: 'Find me + Currently', journal: 'Journal', shop: 'Shop the post', instagram: 'Instagram akışı', qa: 'Q&A zarfı', contact: 'Contact' };
  function vSections() {
    return `<p class="script">on · off</p><h1>Bölümler</h1>
      <p class="muted">Kapattığın bölüm sitede ve menüde görünmez; kalanlar boşluk bırakmadan yerleşir. İstediğin zaman geri açabilirsin.</p>
      <div class="card" style="margin-top:24px"><h2>Ana sayfadaki sıra</h2>
        <p class="hint">Oklarla bölümlerin ana sayfadaki yerini değiştir. Menü ve footer her zaman en üstte ve en altta kalır.</p>
        <div class="list" style="margin-top:14px">${data.settings.sectionOrder.map((k, n, a) => `
          <div class="row"><span class="num">${n + 1}</span><span class="row-main"><span class="row-title">${esc(SECTION_NAMES[k])}</span></span>
            <span class="row-actions">
              <button class="btn small" data-lmove="settings.sectionOrder:${n}:-1" ${n === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
              <button class="btn small" data-lmove="settings.sectionOrder:${n}:1" ${n === a.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            </span></div>`).join('')}</div>
      </div>
      <h2 style="margin-top:36px">Aç / kapat</h2>
      <div class="list" style="margin-top:24px">
        ${toggle('Giriş: başlık ve kimlik formu', 'intro', '“Hello, I’m Tuvana.” ve form')}
        ${toggle('Giriş: iki fotoğraf', 'introPhotos', 'Kapalıyken form tüm genişliğe yayılır')}
        ${toggle('Find me (sosyal medya kurdeleleri)', 'socials', 'Instagram, Pinterest, Email')}
        ${toggle('Currently kartı', 'currently', 'Reading, Sewing, Wearing, Listening')}
        ${toggle('Journal', 'journal', 'Ana sayfadaki son 3 yazı ve menü linki')}
        ${toggle('Shop the post', 'shop', 'Ana sayfadaki gönderi ve menü linki')}
        ${toggle('Portfolyo', 'portfolio', 'Menüdeki Portfolio linki')}
        ${toggle('Instagram akışı', 'instagram', 'Polaroid ızgarası')}
        ${toggle('Q&A', 'qa', 'Q&A sayfası, menü linki ve ana sayfadaki zarf (kapalıyken yayından kalkar)')}
        ${toggle('Q&A zarfı ana sayfada', 'qaHome', 'Ana sayfada açılıp kapanan soru zarfı')}
        ${toggle('Contact', 'contact', 'İletişim formu ve menü linki')}
        ${toggle('Footer el yazısı satırı', 'footerScript', '“made by hand, by Tuvana”')}
      </div>`;
  }

  /* --- journal --- */
  function vJournal() {
    if (editing?.kind === 'post') return vPost(editing.index);
    const posts = data.posts;
    return `<div class="bar"><div><p class="script">Tuvana's Journal</p><h1>Journal</h1></div><div class="row-actions">${extCount() ? `<button class="btn small" data-import-ext>Dış görselleri siteye kopyala (${extCount()})</button>` : ''}<button class="btn primary" data-new="post">+ Yeni yazı</button></div></div>
      <div class="list">${posts.length ? posts.map((p, i) => `
        <div class="row">${p.cover ? `<img src="${esc(imgUrl(p.cover))}" alt="">` : '<span class="ph"></span>'}
          <div class="row-main"><div class="row-title">${esc(p.title || 'Başlıksız')}</div><div class="row-sub">Issue ${esc(p.issue)} · ${esc(p.date)} · ${esc(p.topic)}</div></div>
          <div class="row-actions"><button class="btn small" data-edit="post:${i}">Düzenle</button><button class="btn small danger" data-del="posts:${i}">Sil</button></div>
        </div>`).join('') : '<p class="muted">Henüz yazı yok.</p>'}</div>`;
  }
  function vPost(i) {
    const P = `posts.${i}.`;
    const p = data.posts[i];
    return `<div class="bar"><button class="btn quiet" data-back>← Yazılar</button><button class="btn small danger" data-del="posts:${i}">Yazıyı sil</button></div>
      <div class="card"><div class="grid2">
        ${field('Başlık', P + 'title', { wide: true })}
        ${field('Link (otomatik)', P + 'slug', { hint: 'Adres: /journal/' + (p.slug || '…') })}
        ${field('Issue numarası', P + 'issue', { type: 'number' })}
        ${field('Konu', P + 'topic')}${field('Tarih', P + 'date', { type: 'date' })}
        ${field('Okuma süresi', P + 'readTime')}
        ${field('Kısa özet', P + 'excerpt', { type: 'textarea', rows: 2, wide: true })}
        <div>${photo('Kapak fotoğrafı', P + 'cover')}</div>
      </div>
      <p class="section-title">Yazı</p>
      <div class="md-tools">
        <button class="btn small" data-md="**|**">Kalın</button><button class="btn small" data-md="_|_">İtalik</button>
        <button class="btn small" data-md="\n## |">Ara başlık</button><button class="btn small" data-md="\n> |">Alıntı</button>
        <button class="btn small" data-md="[|](https://)">Link</button>
        <span class="btn small file-btn">Fotoğraf ekle<input type="file" accept="image/*" data-mdimg="${P}body"></span>
      </div>
      <div class="md-split">
        <label class="field"><span>Yazı</span><textarea data-bind="${P}body" id="mdtext" rows="18">${esc(p.body)}</textarea></label>
        <div><span class="field"><span>Önizleme</span></span><div class="preview" id="mdprev"></div></div>
      </div></div>`;
  }

  /* --- portfolio --- */
  function vPortfolio() {
    if (editing?.kind === 'project') return vProject(editing.index);
    if (editing?.kind === 'series') return vSeries(editing.index);
    data.series = Array.isArray(data.series) ? data.series : [];
    const sname = (id) => data.series.find((x) => x.id === id)?.name;
    return `<div class="bar"><div><p class="script">atelier</p><h1>Portfolyo</h1></div><div class="row-actions"><button class="btn small" data-new="series">+ Yeni seri</button><button class="btn primary" data-new="project">+ Yeni iş</button></div></div>
      <p class="section-title">Seriler</p>
      <p class="hint">Sitede önce seri kapakları çıkar; tıklayınca o serinin bütün işleri açılır. Bir işi seriye koymak için işi açıp "Seri" kısmından seç.</p>
      <div class="list">${data.series.map((x, i) => {
        const n = data.projects.filter((p) => p.series === x.id).length;
        const cov = x.cover || data.projects.find((p) => p.series === x.id)?.image;
        return `<div class="row">${cov ? `<img src="${esc(imgUrl(cov))}" alt="">` : '<span class="ph"></span>'}
          <div class="row-main"><div class="row-title">${esc(x.name || 'İsimsiz seri')}</div><div class="row-sub">${n} iş${n ? '' : ' · içinde iş olmayan seri sitede görünmez'}</div></div>
          <div class="row-actions">
            <button class="btn small" data-move="series:${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-move="series:${i}:1" ${i === data.series.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <button class="btn small" data-edit="series:${i}">Düzenle</button><button class="btn small danger" data-del="series:${i}">Sil</button>
          </div></div>`;
      }).join('') || '<p class="muted">Henüz seri yok.</p>'}</div>
      <p class="section-title">İşler</p>
      <div class="list">${data.projects.map((p, i) => `
        <div class="row">${p.image ? `<img src="${esc(imgUrl(p.image))}" alt="">` : '<span class="ph"></span>'}
          <div class="row-main"><div class="row-title">${esc(p.title || 'İsimsiz')}</div><div class="row-sub">Sample ${esc(p.sample)} · ${esc(p.year)}${sname(p.series) ? ' · seri: ' + esc(sname(p.series)) : ''}</div></div>
          <div class="row-actions">
            <button class="btn small" data-move="projects:${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-move="projects:${i}:1" ${i === data.projects.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <button class="btn small" data-edit="project:${i}">Düzenle</button><button class="btn small danger" data-del="projects:${i}">Sil</button>
          </div></div>`).join('') || '<p class="muted">Henüz iş yok.</p>'}</div>`;
  }
  function vSeries(i) {
    const P = `series.${i}.`;
    return `<div class="bar"><button class="btn quiet" data-back>← Portfolyo</button><button class="btn small danger" data-del="series:${i}">Seriyi sil</button></div>
      <div class="card"><div class="grid2">
        <div>${photo('Seri kapağı (boşsa ilk işin fotoğrafı)', P + 'cover')}</div>
        <div class="grid2" style="align-content:start">
          ${field('Seri adı', P + 'name', { wide: true })}
          ${field('Kısa yazı (seri sayfasında)', P + 'intro', { type: 'textarea', rows: 3, wide: true })}
        </div></div></div>`;
  }
  function vProject(i) {
    const P = `projects.${i}.`;
    return `<div class="bar"><button class="btn quiet" data-back>← Portfolyo</button><button class="btn small danger" data-del="projects:${i}">İşi sil</button></div>
      <div class="card"><div class="grid2">
        <div>${photo('Fotoğraf', P + 'image')}</div>
        <div class="grid2" style="align-content:start">
          ${field('Style (iş adı)', P + 'title', { wide: true })}${field('Sample #', P + 'sample')}${field('Date (yıl)', P + 'year')}
          <label class="field wide"><span>Seri</span><select data-bind="${P}series"><option value="">Seri yok (tek başına)</option>${(data.series || []).map((x) => `<option value="${esc(x.id)}"${data.projects[i].series === x.id ? ' selected' : ''}>${esc(x.name || 'İsimsiz seri')}</option>`).join('')}</select></label>
          ${field('Kalem notu', P + 'note', { hint: 'örn. draping is key! (boş olabilir)', wide: true })}
          ${field('Link', P + 'link', { type: 'url', hint: 'İsteğe bağlı: kart tıklanınca gideceği adres', wide: true })}
        </div>
      </div>
      <p class="section-title">Video (isteğe bağlı)</p>
      ${videoBox(P + 'video')}
      </div>`;
  }

  /* video: an uploaded file or a YouTube / Vimeo / Instagram / TikTok link */
  function videoBox(path) {
    const v = getPath(path) || '';
    const isFile = /^\/uploads\/.+\.(mp4|webm|mov|m4v)$/i.test(v);
    return `<div class="grid2">
      <div>${isFile ? `<video src="${esc(imgUrl(v))}" muted loop autoplay playsinline style="width:100%;max-width:280px;display:block;background:#eee"></video>` : '<p class="muted" style="margin:0 0 8px">Telefondan video yükle (en fazla 45 MB) ya da yanına link yapıştır.</p>'}
        <div class="photo-actions" style="margin-top:10px"><span class="btn small file-btn">${isFile ? 'Videoyu değiştir' : 'Video yükle'}<input type="file" accept="video/mp4,video/webm,video/quicktime,video/*" data-video="${path}" aria-label="Video yükle"></span>
        ${v ? `<button class="btn small danger" data-clear="${path}">Videoyu kaldır</button>` : ''}</div></div>
      <div>${field('…ya da video linki', path, { type: 'url', hint: 'YouTube, Vimeo, Instagram reel veya TikTok linki. Video varsa kartta fotoğraf yerine o oynar; fotoğraf kapak olur.' })}</div>
    </div>`;
  }
  async function readVideo(file) {
    if (file.size > 45 * 1024 * 1024) { toast(`Video çok büyük (${Math.round(file.size / 1048576)} MB). 45 MB altına küçült ya da YouTube/Instagram linki kullan.`); return null; }
    const b64 = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(file); });
    const ext = (file.name.match(/\.(mp4|webm|mov|m4v)$/i) || [, file.type === 'video/webm' ? 'webm' : file.type === 'video/quicktime' ? 'mov' : 'mp4'])[1].toLowerCase();
    const d = new Date();
    const src = `/uploads/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${slugify(file.name.replace(/\.[^.]+$/, '')) || 'video'}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    pending[src] = { b64, url: URL.createObjectURL(file) };
    return src;
  }

  /* --- Q&A: questions arrive in the Cloudflare inbox; answering moves them onto the site --- */
  let inbox = null;           // { state, items, msg }
  const qaDone = new Set();   // inbox ids answered or deleted, removed from the inbox after publishing
  const qaApi = (path, opt = {}) => fetch(String(data.settings.qaEndpoint || '').replace(/\/$/, '') + path, { ...opt, headers: { Authorization: 'Bearer ' + (cfg.qaKey || ''), ...(opt.headers || {}) } });
  function loadInbox(force) {
    if (inbox && !force) return inbox;
    if (!data.settings.qaEndpoint || !cfg.qaKey) return (inbox = { state: 'setup', items: [] });
    inbox = { state: 'loading', items: [] };
    qaApi('/questions').then(async (r) => {
      if (r.status === 401) throw new Error('Yönetici anahtarı yanlış.');
      if (!r.ok) throw new Error('Kutuya ulaşılamadı (' + r.status + ').');
      inbox = { state: 'ok', items: (await r.json()).items || [] };
    }).catch((e) => { inbox = { state: 'error', items: [], msg: e.message }; }).finally(render);
    return inbox;
  }
  function qaAfterPublish() {
    for (const id of [...qaDone]) qaApi('/questions/' + id, { method: 'DELETE' }).then((r) => { if (r.ok) qaDone.delete(id); });
  }
  /* --- statistics: Cloudflare Web Analytics, read through the Q&A worker (keeps the API token off the site) --- */
  let stats = null; // { days, state, d, msg }
  function loadStats(days, force) {
    days = days || stats?.days || 7;
    if (stats && stats.days === days && !force) return stats;
    if (!data.settings.qaEndpoint || !cfg.qaKey) return (stats = { days, state: 'setup' });
    stats = { days, state: 'loading' };
    qaApi('/stats?days=' + days).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) throw new Error('Yönetici anahtarı yanlış (Q&A sekmesindeki).');
      if (j.error === 'setup') return (stats = { days, state: 'cfsetup' });
      if (!r.ok) throw new Error(j.error ? 'Cloudflare: ' + j.error : 'İstatistiklere ulaşılamadı (' + r.status + '). Worker kodunu güncelledin mi?');
      if (!j.total || !j.daily) throw new Error('İstatistikler okunamadı. Worker kodunu son haline güncelledin mi?');
      stats = { days, state: 'ok', d: j };
    }).catch((e) => { stats = { days, state: 'error', msg: e.message }; }).finally(render);
    return stats;
  }
  /* --- visitor log (IP, city, first page), from the Q&A worker --- */
  let visitors = null;
  function loadVisitors(force) {
    if (visitors && !force) return visitors;
    if (!data.settings.qaEndpoint || !cfg.qaKey) return (visitors = { state: 'setup', items: [] });
    visitors = { state: 'loading', items: [] };
    qaApi('/visitors?limit=200').then(async (r) => {
      if (r.status === 401) throw new Error('Yönetici anahtarı yanlış.');
      if (!r.ok) throw new Error('Ziyaretçi listesine ulaşılamadı (' + r.status + '). Worker kodunu güncelledin mi?');
      visitors = { state: 'ok', items: (await r.json()).items || [] };
    }).catch((e) => { visitors = { state: 'error', items: [], msg: e.message }; }).finally(render);
    return visitors;
  }
  function vVisitors() {
    const on = !!data.settings.visitorLog;
    let me = false; try { me = !!localStorage.getItem('tv-notrack'); } catch {}
    const v = on ? loadVisitors() : { state: 'off', items: [] };
    const when = (iso) => { try { return new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
    const dev = { desktop: 'Bilgisayar', mobile: 'Telefon', tablet: 'Tablet' };
    const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
    return `<div class="card" style="margin-top:28px"><div class="bar" style="margin:0 0 10px"><h2 style="margin:0">Ziyaretçiler</h2>
        ${on ? `<button class="btn small" data-visreload>Yenile</button>` : ''}</div>
      <label class="row" style="cursor:pointer"><span class="row-main"><span class="row-title">Ziyaretçi kaydı</span><br><span class="row-sub">Her ziyaretin IP adresi, şehri, internet sağlayıcısı, cihazı, ilk açtığı sayfa ve nereden geldiği. 30 gün sonra kendiliğinden silinir.</span></span>
        <span class="btn small ${on ? 'primary' : ''}" aria-hidden="true">${on ? 'AÇIK' : 'KAPALI'}</span>
        <input type="checkbox" data-check="settings.visitorLog" ${on ? 'checked' : ''} style="width:22px;height:22px"></label>
      <p class="hint" style="margin:10px 0 14px">Bu cihazdan girişlerin ${me ? '<b>sayılmıyor</b>' : 'sayılıyor'}. <button class="btn small quiet" data-notrack>${me ? 'Beni de say' : 'Beni sayma'}</button></p>
      ${v.state === 'setup' ? '<p class="hint">Önce Q&amp;A sekmesinde Worker adresini ve yönetici anahtarını gir.</p>' : ''}
      ${v.state === 'loading' ? '<p class="hint">Getiriliyor…</p>' : ''}
      ${v.state === 'error' ? `<p class="err">${esc(v.msg)}</p>` : ''}
      ${v.state === 'ok' && !v.items.length ? '<p class="hint">Henüz kayıt yok. Açtıktan sonra Yayınla\'ya bas; yeni ziyaretler buraya düşer.</p>' : ''}
      ${v.state === 'ok' && v.items.length ? `<div class="vis-wrap"><table class="vis"><thead><tr><th>Zaman</th><th>IP</th><th>Yer</th><th>Sağlayıcı</th><th>Cihaz</th><th>Sayfa</th><th>Nereden</th></tr></thead><tbody>
        ${v.items.map((x) => `<tr><td>${esc(when(x.at))}</td><td class="mono">${esc(x.ip)}</td><td>${esc([x.city, x.country].filter(Boolean).join(', '))}</td><td>${esc(x.isp)}</td><td>${esc((dev[x.device] || x.device) + ' · ' + x.browser)}</td><td>${esc(x.path)}</td><td>${esc(x.ref ? host(x.ref) : '—')}</td></tr>`).join('')}
        </tbody></table></div>` : ''}
    </div>`;
  }
  function vStats() {
    const st = loadStats();
    const n = (x) => Number(x || 0).toLocaleString('tr-TR');
    const head = `<div class="bar"><div><p class="script">who came by</p><h1>İstatistik</h1></div>
      <div class="row-actions">${[1, 7, 30].map((d) => `<button class="btn small${st.days === d ? ' primary' : ''}" data-statdays="${d}">${d === 1 ? 'Bugün' : 'Son ' + d + ' gün'}</button>`).join('')}<button class="btn small" data-statreload>Yenile</button></div></div>`;
    if (st.state === 'setup') return head + '<div class="card"><p class="hint">Önce Q&amp;A sekmesinde Worker adresini ve yönetici anahtarını gir.</p></div>';
    if (st.state === 'cfsetup') return head + `<div class="card"><h2>Bir kerelik ayar</h2><p class="hint">Worker'a Cloudflare istatistiklerini okuma izni vermen gerekiyor:</p>
      <ol class="hint" style="line-height:1.7"><li>Cloudflare → sağ üstte profil → <b>My Profile → API Tokens → Create Token → Create Custom Token</b></li>
      <li>İsim: <b>panel istatistik</b>. Permissions: <b>Account → Account Analytics → Read</b>. Continue → Create Token, çıkan uzun yazıyı kopyala.</li>
      <li>Worker (tuvana) → <b>Settings → Variables and Secrets → Add</b>: Type <b>Secret</b>, Name <b>CF_API_TOKEN</b>, Value: kopyaladığın token. Deploy.</li>
      <li>Bir tane daha Add: Type <b>Text</b>, Name <b>ACCOUNT_ID</b>, Value: Cloudflare adres çubuğunda dash.cloudflare.com/ sonrasındaki uzun kod. Deploy.</li></ol></div>`;
    if (st.state === 'loading') return head + '<div class="card"><p class="hint">Getiriliyor…</p></div>';
    if (st.state === 'error') return head + `<div class="card"><p class="err">${esc(st.msg)}</p></div>`;
    const d = st.d;
    const list = (title, rows, fmt = (k) => k) => {
      const max = Math.max(1, ...rows.map((r) => r.views));
      return `<div class="card st-card"><h2>${title}</h2>${rows.length ? rows.map((r) => `<div class="st-row"><span class="st-bar" style="width:${(r.views / max) * 100}%"></span><span class="st-k">${esc(fmt(r.key) || '—')}</span><b>${n(r.views)}</b></div>`).join('') : '<p class="hint">Henüz veri yok.</p>'}</div>`;
    };
    const days = [];
    for (let i = st.days - 1; i >= 0; i--) { const t = new Date(Date.now() - i * 864e5); days.push(t.toISOString().slice(0, 10)); }
    const byDay = Object.fromEntries(d.daily.map((r) => [r.key, r]));
    const dmax = Math.max(1, ...d.daily.map((r) => r.views));
    const chart = st.days > 1 ? `<div class="card"><h2>Günlük</h2><div class="st-chart">${days.map((k) => { const r = byDay[k] || { views: 0, visits: 0 }; const dt = new Date(k + 'T12:00:00'); return `<div class="st-col" title="${dt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}: ${n(r.visits)} ziyaret, ${n(r.views)} sayfa"><span style="height:${(r.views / dmax) * 100}%"><i style="height:${r.views ? (r.visits / r.views) * 100 : 0}%"></i></span><small>${st.days <= 7 ? dt.toLocaleDateString('tr-TR', { weekday: 'short' }) : (dt.getDate() % 5 === 1 ? dt.getDate() : '')}</small></div>`; }).join('')}</div>
      <p class="hint"><span class="st-key st-key-v"></span> ziyaret &nbsp; <span class="st-key"></span> görüntülenen sayfa</p></div>` : '';
    const dev = { desktop: 'Bilgisayar', mobile: 'Telefon', tablet: 'Tablet' };
    return head + `<div class="st-tops"><div class="card st-big"><b>${n(d.total.visits)}</b><span>ziyaret</span></div><div class="card st-big"><b>${n(d.total.views)}</b><span>görüntülenen sayfa</span></div>
      <div class="card st-big"><b>${d.total.visits ? (d.total.views / d.total.visits).toFixed(1).replace('.', ',') : '0'}</b><span>ziyaret başına sayfa</span></div></div>
      ${chart}
      <div class="st-grid">${list('En çok bakılan sayfalar', d.pages)}${list('Nereden gelmişler', d.refs.filter((r) => r.key), (k) => k.replace(/^www\./, ''))}
      ${list('Ülkeler', d.countries)}${list('Cihaz', d.devices, (k) => dev[k] || k)}${list('Tarayıcı', d.browsers)}</div>
      <p class="hint">Cloudflare Web Analytics'ten. Ziyaretçilerin kim olduğu görünmez, sadece sayılar. Son birkaç dakika gecikmeli gelebilir.</p>`;
  }
  // extra pieces under an answer, in any order: more text, a photo, a link shown as a pink ribbon
  function qaBlocks(n) {
    const P = `qa.${n}.blocks`, arr = data.qa[n].blocks || [];
    const name = { text: 'Yazı', image: 'Görsel', link: 'Link (kurdele)' };
    return `<div class="qa-blocks">${arr.map((bl, k) => `
      <div class="item" style="margin-top:10px;background:var(--white)"><div class="item-head"><b style="flex:1;font-size:12px;letter-spacing:.14em;text-transform:uppercase">${name[bl.type] || bl.type}</b>
        <button class="btn small" data-lmove="${P}:${k}:-1" ${k === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
        <button class="btn small" data-lmove="${P}:${k}:1" ${k === arr.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
        <button class="btn small danger" data-ldel="${P}:${k}">Sil</button></div>
        ${bl.type === 'text' ? field('Yazı', `${P}.${k}.text`, { type: 'textarea', rows: 3, wide: true }) : ''}
        ${bl.type === 'image' ? `<div class="grid2">${photo('Görsel', `${P}.${k}.src`)}<div>${field('Alt yazı (isteğe bağlı)', `${P}.${k}.caption`)}${field('Tıklayınca gideceği link (isteğe bağlı)', `${P}.${k}.url`, { type: 'url' })}</div></div>` : ''}
        ${bl.type === 'link' ? `<div class="grid2">${field('Kurdele yazısı', `${P}.${k}.label`, { hint: 'örn. Shop the lip combo' })}${field('Link', `${P}.${k}.url`, { type: 'url', hint: URL_HINT })}${field('Sağdaki küçük yazı (isteğe bağlı)', `${P}.${k}.text`, { hint: 'örn. Sephora' })}</div>` : ''}
      </div>`).join('')}
      <div class="photo-actions" style="margin-top:10px">
        <button class="btn small" data-ladd="${P}" data-blank='{"type":"text","text":""}'>+ Yazı</button>
        <button class="btn small" data-ladd="${P}" data-blank='{"type":"image","src":"","caption":"","url":""}'>+ Görsel</button>
        <button class="btn small" data-ladd="${P}" data-blank='{"type":"link","label":"","url":"","text":""}'>+ Link (kurdele)</button>
      </div></div>`;
  }
  function vQA() {
    data.qa = Array.isArray(data.qa) ? data.qa : [];
    const box = loadInbox();
    const waiting = box.items.filter((q) => !qaDone.has(q.id));
    const when = (iso) => { try { return new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
    return `<div class="bar"><div><p class="script">talk to me baby</p><h1>Q&amp;A</h1></div><button class="btn small" data-qareload>Yenile</button></div>
      <p class="muted">Sitede /qa/ adresinde. Menüye eklemek için <b>Menü &amp; linkler</b> sekmesinde adres olarak <b>/qa/</b> yaz.</p>
      <div class="list" style="margin-top:16px">${toggle('Q&A yayında', 'qa', 'Kapatırsan Q&A sayfası, menü linki ve ana sayfadaki zarf siteden kalkar. Sorular ve cevaplar silinmez.')}${toggle('Ana sayfada zarf', 'qaHome', 'Ana sayfada açılıp kapanan soru zarfı (yeri: Bölümler sekmesindeki sıra)')}${data.settings.sections.qaHome !== false ? toggle('Zarf kapalı başlasın', 'qaHomeClosed', 'Kapalıysa zarf ana sayfada direkt açık durur, kart içinden çıkmış olur') + (data.settings.sections.qaHomeClosed !== false ? toggle('OPEN ME etiketi', 'qaOpenMe', 'Kapalı zarfın üstündeki etiket (kapatırsan zarfa dokununca yine açılır)') : '') : ''}</div>
      <div class="card" style="margin-top:16px">
        <h2>Gelen sorular ${waiting.length ? `(${waiting.length})` : ''}</h2>
        ${box.state === 'setup' ? '<p class="hint">Önce aşağıdan Cloudflare kutusunun adresini ve yönetici anahtarını gir.</p>' : ''}
        ${box.state === 'loading' ? '<p class="hint">Sorular getiriliyor…</p>' : ''}
        ${box.state === 'error' ? `<p class="err">${esc(box.msg)}</p>` : ''}
        ${box.state === 'ok' && !waiting.length ? '<p class="hint">Yeni soru yok ♡</p>' : ''}
        <div class="list">${waiting.map((q) => `
          <div class="item">
            <p style="margin:0;font-size:18px">${esc(q.question)}</p>
            <p class="hint" style="margin:6px 0 10px">${esc(q.name || 'isimsiz')} · ${esc(when(q.at))}${q.country ? ' · ' + esc(q.country) : ''}</p>
            <label class="field"><span>Cevabın</span><textarea rows="2" id="ans-${esc(q.id)}"></textarea></label>
            <div class="photo-actions" style="margin-top:8px"><button class="btn small primary" data-qaanswer="${esc(q.id)}">Cevapla</button><button class="btn small danger" data-qadel="${esc(q.id)}">Sil</button></div>
          </div>`).join('')}</div>
        ${qaDone.size ? `<p class="hint">${qaDone.size} soru cevaplandı; <b>Yayınla</b>'ya bastığında sitede görünür ve kutudan kalkar.</p>` : ''}
      </div>
      <div class="card">
        <h2>Sitede görünen cevaplar</h2>
        <div class="list">${data.qa.map((q, n) => `
          <div class="item"${q.hidden ? ' style="opacity:.55"' : ''}><div class="item-head" style="gap:8px"><b style="flex:1">${esc((q.question || '').slice(0, 70))}${(q.question || '').length > 70 ? '…' : ''}</b>
            <button class="btn small" data-lmove="qa:${n}:-1" ${n === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-lmove="qa:${n}:1" ${n === data.qa.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <label class="btn small${q.hidden ? '' : ' primary'}" style="cursor:pointer;display:inline-flex;gap:6px;align-items:center"><input type="checkbox" data-check="qa.${n}.hidden" data-invert ${q.hidden ? '' : 'checked'} style="width:16px;height:16px;margin:0">${q.hidden ? 'Gizli' : 'Yayında'}</label>
            <button class="btn small danger" data-ldel="qa:${n}">Sil</button></div>
            <div class="grid2" style="margin-top:8px">${field('Soru', `qa.${n}.question`, { type: 'textarea', rows: 2 })}${field('Cevap', `qa.${n}.answer`, { type: 'textarea', rows: 3, hint: 'Boş satır bırakırsan yeni paragraf olur' })}${field('İsim', `qa.${n}.name`)}${field('Tarih', `qa.${n}.date`, { type: 'date' })}</div>
            ${qaBlocks(n)}
          </div>`).join('') || '<p class="muted">Henüz cevap yok.</p>'}</div>
      </div>
      <div class="card">
        <h2>Cloudflare ayarları</h2>
        <div class="grid2">
          ${field('Soru kutusunun adresi (Worker)', 'settings.qaEndpoint', { type: 'url', hint: 'örn. https://tuvana-qa.KULLANICI.workers.dev' })}
          <label class="field"><span>Yönetici anahtarı</span><input type="password" data-qakey value="${esc(cfg.qaKey || '')}" autocomplete="off"><small class="hint">Sadece bu cihazda saklanır, siteye yazılmaz.</small></label>
          <label class="field"><span>Soru kartı görünümü</span><select data-bind="settings.qaStyle"><option value="card"${data.settings.qaStyle !== 'envelope' ? ' selected' : ''}>Pembe kart</option><option value="envelope"${data.settings.qaStyle === 'envelope' ? ' selected' : ''}>Zarfın içinde kart</option></select></label>
          <label class="field"><span>Gönderince zarfta</span><select data-bind="settings.qaThanksStyle"><option value="label"${data.settings.qaThanksStyle !== 'hand' ? ' selected' : ''}>Pembe etiket (OPEN ME gibi)</option><option value="hand"${data.settings.qaThanksStyle === 'hand' ? ' selected' : ''}>El yazısı (zarfın altında)</option></select></label>
          ${field('Cloudflare Web Analytics token', 'settings.cfAnalyticsToken', { hint: 'İstatistikler için. Cloudflare → Web Analytics → Add a site → JS snippet içindeki "token".' })}
        </div>
      </div>`;
  }

  /* --- moodboard --- */
  let pinSite = null;
  function loadPins() {
    if (pinSite) return pinSite;
    pinSite = { loading: true, pins: {}, latest: [] };
    fetch('/pins/index.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).then((j) => { pinSite = { pins: j.pins || {}, latest: j.latest || [] }; render(); }).catch(() => { pinSite = { pins: {}, latest: [] }; render(); });
    return pinSite;
  }
  function vMood() {
    const M = data.moodboard && !Array.isArray(data.moodboard) ? data.moodboard : (data.moodboard = { pinterestAuto: true, pinterestUser: '', pinterestCount: 24, items: [], hidden: [] });
    M.items ||= []; M.hidden ||= [];
    const ps = loadPins();
    const hidden = new Set(M.hidden);
    return `<div class="bar"><div><p class="script">collage</p><h1>Moodboard</h1></div></div>
      <p class="muted">Sitede /moodboard/ adresinde. Menüye eklemek için <b>Menü &amp; linkler</b> sekmesinde adres olarak <b>/moodboard/</b> yaz.</p>
      <div class="card" style="margin-top:16px">
        <h2>Pinterest</h2>
        <label style="display:flex;gap:8px;align-items:center;margin:8px 0 12px"><input type="checkbox" data-check="moodboard.pinterestAuto" ${M.pinterestAuto !== false ? 'checked' : ''}> Pinterest'ten pinler otomatik gelsin</label>
        ${field('Pano linki (isteğe bağlı)', 'moodboard.pinterestBoard', { type: 'url', hint: 'Bir panonu göstermek için linkini yapıştır, örn. pinterest.com/kedilita/pink/. Boşsa en yeni pinlerin gelir.' })}
        <div class="grid2">${field('Pinterest kullanıcı adı', 'moodboard.pinterestUser', { hint: `Boşsa: ${data.settings.pinterest || ''}` })}${field('Sayfada en fazla kaç pin', 'moodboard.pinterestCount', { type: 'number', hint: 'En yeni pinlerinden bu kadarı görünür (en fazla 60). Senin eklediklerin buna dahil değil.' })}</div>
        <p class="hint">Pinler her yayında ve her gece GitHub tarafından Pinterest'ten alınır. Görünmesini istemediğin pine dokun, gizlenir.</p>
        ${ps.loading ? '<p class="hint">Pinler yükleniyor…</p>' : (ps.latest.length ? `<div class="ig-grid" style="margin-top:12px">${ps.latest.map((id) => `
          <label class="photo" style="cursor:pointer"><span class="photo-frame" style="transform:none;${hidden.has(id) ? 'opacity:.3' : ''}"><img src="${esc(ps.pins[id]?.src || '')}" alt=""></span>
          <span><input type="checkbox" data-pinhide="${esc(id)}" ${hidden.has(id) ? '' : 'checked'}> Göster</span></label>`).join('')}</div>` : '<p class="hint">Henüz pin yok. Yayınla\'ya bastıktan 1–2 dakika sonra burada görünür.</p>')}
      </div>
      <div class="card">
        <h2>Senin eklediklerin</h2>
        <p class="hint">Fotoğraf yükle ya da tek bir pinin linkini yapıştır. Bunlar kolajda Pinterest pinlerinin arasına yerleşir.</p>
        <div class="photo-actions" style="margin:10px 0 16px">
          <span class="btn small file-btn">Fotoğraf yükle<input type="file" accept="image/*" multiple data-moodadd></span>
          <button class="btn small" data-ladd="moodboard.items" data-blank='{"type":"pin","url":"","caption":""}'>+ Pin linki ekle</button>
        </div>
        <div class="list">${M.items.map((it, n) => `
          <div class="item"><div class="item-head" style="gap:10px">
            ${it.type === 'photo' ? `<img src="${esc(imgUrl(it.image))}" alt="" style="width:64px;height:64px;object-fit:cover">` : `<span class="ph" style="width:64px;height:64px;display:block">${ps.pins?.[pinKey(it.url)] ? `<img src="${esc(ps.pins[pinKey(it.url)].src)}" alt="" style="width:64px;height:64px;object-fit:cover">` : ''}</span>`}
            <span style="flex:1"></span>
            <button class="btn small" data-lmove="moodboard.items:${n}:-1" ${n === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-lmove="moodboard.items:${n}:1" ${n === M.items.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <button class="btn small danger" data-ldel="moodboard.items:${n}">Sil</button></div>
            <div class="grid2" style="margin-top:8px">
              ${it.type === 'pin' ? field('Pin linki', `moodboard.items.${n}.url`, { type: 'url', hint: 'Pinterest\'te pin → Paylaş → Bağlantıyı kopyala' }) : field('Link (isteğe bağlı)', `moodboard.items.${n}.link`, { type: 'url' })}
              ${field('Küçük yazı (isteğe bağlı)', `moodboard.items.${n}.caption`)}
            </div></div>`).join('') || '<p class="muted">Henüz yok.</p>'}</div>
      </div>`;
  }
  const pinKey = (url = '') => (url.match(/pin\/(?:[^/]*--)?(\d+)/) || [])[1] || (/pin\.it\/|pinterest\./.test(url) ? (() => { let h = 0; for (const c of url.split('?')[0]) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 'u' + h.toString(36); })() : '');

  /* --- things I love --- */
  function vFavs() {
    if (editing?.kind === 'fav') return vFav(editing.index);
    const F = data.favorites;
    return `<div class="bar"><div><p class="script">little obsessions</p><h1>Things I love</h1></div><button class="btn primary" data-new="fav">+ Yeni ürün</button></div>
      <p class="muted">Sitede /things-i-love/ adresinde. Menüye eklemek için <b>Menü &amp; linkler</b> sekmesinde adres olarak <b>/things-i-love/</b> yaz.</p>
      <div class="card" style="margin:14px 0 20px"><p style="margin:0 0 10px"><b>Eski siteden aktar:</b> Wix'teki Things I Love listesindeki tüm ürünleri fotoğraflarıyla buraya çeker. Sonra <b>Yayınla</b>'ya bas.</p>
        <button class="btn" data-favimport>Eski Things I Love'ı içe aktar</button></div>
      <div class="list">${F.map((f, i) => `
        <div class="row">${f.image ? `<img src="${esc(imgUrl(f.image))}" alt="">` : '<span class="ph"></span>'}
          <div class="row-main"><div class="row-title">${esc(f.name || 'İsimsiz')}</div><div class="row-sub">${esc([f.category, f.brand, f.price].filter(Boolean).join(' · '))}</div></div>
          <div class="row-actions">
            <button class="btn small" data-move="favorites:${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-move="favorites:${i}:1" ${i === F.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <button class="btn small" data-edit="fav:${i}">Düzenle</button><button class="btn small danger" data-del="favorites:${i}">Sil</button>
          </div></div>`).join('') || '<p class="muted">Henüz ürün yok.</p>'}</div>`;
  }
  function vFav(i) {
    const P = `favorites.${i}.`;
    const cats = [...new Set(data.favorites.map((f) => f.category).filter(Boolean))];
    return `<div class="bar"><button class="btn quiet" data-back>← Things I love</button><button class="btn small danger" data-del="favorites:${i}">Ürünü sil</button></div>
      <div class="card"><div class="grid2">
        <div>${photo('Fotoğraf', P + 'image')}</div>
        <div class="grid2" style="align-content:start">
          <label class="field wide"><span>Kategori</span><input data-bind="${P}category" value="${esc(data.favorites[i].category || '')}" list="favcats"><datalist id="favcats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><small class="hint">Var olanlardan seç ya da yenisini yaz. Sitede filtre olur.</small></label>
          ${field('Ürün adı', P + 'name', { wide: true })}${field('Marka', P + 'brand')}${field('Fiyat', P + 'price', { hint: 'örn. $42 (boş olabilir)' })}
          ${field('Not (el yazısıyla)', P + 'note', { wide: true })}
          ${field('Link', P + 'link', { type: 'url', hint: 'Ürün sayfası (Shop → butonu)', wide: true })}
        </div></div></div>`;
  }
  const OLD_DB = ['https://vtzdqmeqtsrmfgthhmgi.supabase.co', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ0emRxbWVxdHNybWZndGhobWdpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM3NDYwODQsImV4cCI6MjA4OTMyMjA4NH0.ZhrsMvowbSoHizLJNd6tjXq9tYIGBpVtOLJs12LiiEU'];
  async function importFavs(btn) {
    btn.disabled = true; btn.textContent = 'Liste alınıyor…';
    let rows;
    try {
      const r = await fetch(`${OLD_DB[0]}/rest/v1/favorites?published=eq.true&order=created_at.desc`, { headers: { apikey: OLD_DB[1], Authorization: 'Bearer ' + OLD_DB[1] }, cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 540 || r.status >= 500 ? 'eski veritabanı uykuda olabilir — supabase.com\'dan projeyi bir kez “Restore” et' : 'HTTP ' + r.status);
      rows = await r.json();
    } catch (e) { btn.disabled = false; btn.textContent = 'Eski Things I Love\'ı içe aktar'; toast('Alınamadı: ' + e.message); return; }
    const have = new Set(data.favorites.map((f) => (f.name + '|' + f.brand).toLowerCase()));
    let n = 0, imgFail = 0;
    for (const row of rows) {
      if (have.has(((row.name || '') + '|' + (row.brand || '')).toLowerCase())) continue;
      btn.textContent = `Aktarılıyor… ${++n}/${rows.length}`;
      let image = '';
      if (row.image_url) {
        try { const b = await (await fetch(row.image_url, { cache: 'no-store' })).blob(); image = await readImage(new File([b], slugify(row.name || 'urun') + '.jpg', { type: b.type }), 1200); }
        catch { image = row.image_url; imgFail++; }
      }
      data.favorites.push({ id: 'f' + Date.now() + n, category: row.category || '', name: row.name || '', brand: row.brand || '', note: row.note || '', price: row.price || '', link: row.link || '', image });
    }
    render();
    toast(n ? `${n} ürün aktarıldı${imgFail ? ` (${imgFail} fotoğraf eski adresinden gösterilecek)` : ''}. Şimdi Yayınla'ya bas.` : 'Aktarılacak yeni ürün yok.');
  }

  /* --- city maps --- */
  let openPlace = -1;
  function vMaps() {
    if (editing?.kind === 'city') return vCity(editing.index);
    return `<div class="bar"><div><p class="script">Tuvana's</p><h1>City maps</h1></div><button class="btn primary" data-new="city">+ Yeni şehir</button></div>
      <p class="muted">Sitede /city-maps/ adresinde. Menüye eklemek için <b>Menü &amp; linkler</b> sekmesinde link adresine <b>/city-maps/</b> yaz.</p>
      <div class="list">${data.maps.map((c, i) => {
        const been = (c.places || []).filter((p) => p.been).length;
        return `<div class="row">${c.cover ? `<img src="${esc(imgUrl(c.cover))}" alt="">` : '<span class="ph"></span>'}
          <div class="row-main"><div class="row-title">${esc(c.city || 'İsimsiz şehir')}</div><div class="row-sub">${(c.places || []).length} yer · ♥ ${been} gittiğin · /city-maps/${esc(c.slug)}/</div></div>
          <div class="row-actions">
            <button class="btn small" data-move="maps:${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
            <button class="btn small" data-move="maps:${i}:1" ${i === data.maps.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
            <button class="btn small" data-edit="city:${i}">Düzenle</button><button class="btn small danger" data-del="maps:${i}">Sil</button>
          </div></div>`;
      }).join('') || '<p class="muted">Henüz şehir yok.</p>'}</div>`;
  }
  function vCity(ci) {
    const c = data.maps[ci], P = `maps.${ci}.`;
    c.categories ||= []; c.places ||= [];
    const cats = c.categories;
    const catSel = (pi, v) => `<label class="field"><span>Kategori</span><select data-bind="${P}places.${pi}.category">${cats.map((k) => `<option value="${esc(k.name)}"${k.name === v ? ' selected' : ''}>${esc((k.emoji || '') + ' ' + (k.label || k.name))}</option>`).join('')}</select></label>`;
    const been = c.places.filter((p) => p.been).length;
    const rows = c.places.map((p, pi) => {
      const k = cats.find((x) => x.name === p.category) || {};
      const open = openPlace === pi;
      return `<div class="item place-row${p.been ? ' is-been' : ''}" data-pname="${esc((p.name + ' ' + (p.area || '')).toLowerCase())}" data-pcat="${esc(p.category)}" data-pbeen="${p.been ? 1 : ''}">
        <div class="item-head" style="gap:10px">
          <label class="been-toggle" title="Gittim"><input type="checkbox" data-check="${P}places.${pi}.been" ${p.been ? 'checked' : ''}><span>♥</span></label>
          <span style="flex:1;min-width:0"><b>${esc(p.name || 'Yeni yer')}</b><br><span class="row-sub">${esc((k.emoji || '') + ' ' + (k.label || p.category || ''))}${p.area ? ' · ' + esc(p.area) : ''}${(p.lat && p.lng) ? '' : ' · <span style="color:#c0392b">konum yok</span>'}</span></span>
          <button class="btn small" data-popen="${pi}">${open ? 'Kapat' : 'Düzenle'}</button>
        </div>
        ${open ? `<div class="grid2" style="margin-top:12px">
          ${field('Ad', `${P}places.${pi}.name`)}${catSel(pi, p.category)}
          ${field('Semt', `${P}places.${pi}.area`)}${field('Adres', `${P}places.${pi}.address`)}
          ${field('Not', `${P}places.${pi}.note`, { type: 'textarea', rows: 3, wide: true })}
          ${field('Tip (el yazısıyla görünür)', `${P}places.${pi}.tip`, { wide: true })}
          ${field('Enlem (lat)', `${P}places.${pi}.lat`, { type: 'number' })}${field('Boylam (lng)', `${P}places.${pi}.lng`, { type: 'number' })}
          <div class="wide" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <button class="btn small" data-geocode="${ci}:${pi}">📍 Konumu adresten bul</button>
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-check="${P}places.${pi}.local" ${p.local ? 'checked' : ''}> local pick</label>
            <button class="btn small danger" data-ldel="${P}places:${pi}" style="margin-left:auto">Yeri sil</button>
          </div></div>` : ''}
      </div>`;
    }).join('');
    return `<div class="bar"><button class="btn quiet" data-back>← City maps</button><button class="btn small danger" data-del="maps:${ci}">Şehri sil</button></div>
      <div class="card"><div class="grid2">
        <div>${photo('Pul fotoğrafı (isteğe bağlı)', P + 'cover')}</div>
        <div class="grid2" style="align-content:start">
          ${field('Şehir', P + 'city')}${field('Ülke', P + 'country')}
          ${field('Adres (slug)', P + 'slug', { hint: 'örn. london → /city-maps/london/' })}
          ${field('Kısa yazı', P + 'intro', { type: 'textarea', rows: 3, wide: true })}
        </div></div>
      <p class="section-title">Kategoriler</p>
      <details><summary class="muted" style="cursor:pointer">${cats.length} kategori — düzenlemek için aç</summary>
        ${listEditor(P + 'categories', [['name', 'Kod adı (değiştirme)'], ['label', 'Görünen ad'], ['emoji', 'Emoji'], ['intro', 'Seçilince çıkan el yazısı']], 'Kategori ekle', { name: '', label: '', emoji: '', intro: '' })}
      </details></div>
      <div class="card" style="margin-top:20px">
        <div class="bar" style="margin:0 0 12px"><div><p class="section-title" style="margin:0">Yerler</p><p class="muted" style="margin:4px 0 0">${c.places.length} yer · ♥ ${been} gittiğin. Kalbe dokun: sitede yanında kalp çıkar.</p></div>
          <button class="btn primary" data-padd="${ci}">+ Yer ekle</button></div>
        <div class="grid2" style="margin-bottom:14px">
          <label class="field"><span>Ara</span><input type="search" id="psearch" placeholder="örn. Sketch"></label>
          <label class="field"><span>Göster</span><select id="pfilter"><option value="">Hepsi</option><option value="__been">♥ Gittiklerim</option>${cats.map((k) => `<option value="${esc(k.name)}">${esc((k.emoji || '') + ' ' + (k.label || k.name))}</option>`).join('')}</select></label>
        </div>
        <div class="list">${rows || '<p class="muted">Henüz yer yok.</p>'}</div>
      </div>`;
  }
  function filterPlaces() {
    const q = ($('#psearch')?.value || '').toLowerCase().trim(), f = $('#pfilter')?.value || '';
    document.querySelectorAll('.place-row').forEach((r) => {
      const ok = (!q || r.dataset.pname.includes(q)) && (!f || (f === '__been' ? r.dataset.pbeen : r.dataset.pcat === f));
      r.hidden = !ok;
    });
  }
  async function geocode(btn, ci, pi) {
    const c = data.maps[ci], p = c.places[pi];
    btn.disabled = true; btn.textContent = 'Aranıyor…';
    const tries = [[p.name, p.address, c.city], [p.address, c.city], [p.name, c.city]].map((a) => a.filter(Boolean).join(', '));
    for (const q of tries) {
      try {
        const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`)).json();
        if (r[0]) { p.lat = Math.round(+r[0].lat * 1e5) / 1e5; p.lng = Math.round(+r[0].lon * 1e5) / 1e5; render(); toast('Konum bulundu: ' + r[0].display_name.split(',').slice(0, 3).join(',')); return; }
      } catch {}
    }
    btn.disabled = false; btn.textContent = '📍 Konumu adresten bul';
    toast('Bulunamadı. Google Maps\'te yere sağ tıkla, çıkan sayıları enlem/boylam olarak yaz.');
  }

  /* --- shop --- */
  function vShop() {
    if (editing?.kind === 'shop') return vShopPost(editing.index);
    return `<div class="bar"><div><p class="script">shop the post</p><h1>Shop the post</h1></div><button class="btn primary" data-new="shop">+ Yeni gönderi</button></div>
      <p class="muted">Sitede bu sırayla görünür; ↑ ↓ ile değiştir. Her gönderinin kendi sayfası var: /shop/altyazı-adı/. Ana sayfada en üstteki 3 gönderinin fotoğrafı çıkar, ürünler ve etiketler butonla açılan /shop sayfasında.</p>
      <div class="list">${data.shop.map((p, i) => `
        <div class="row">${shopPics(p)[0]?.src ? `<img src="${esc(shopPics(p)[0].src)}" alt="" referrerpolicy="no-referrer">` : '<span class="ph"></span>'}
          <div class="row-main"><div class="row-title">${esc(p.caption || 'Altyazısız')}</div><div class="row-sub">${esc(p.date)} · ${p.items?.length || 0} ürün</div></div>
          <div class="row-actions"><button class="btn small" data-move="shop:${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button><button class="btn small" data-move="shop:${i}:1" ${i === data.shop.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button><button class="btn small" data-edit="shop:${i}">Düzenle</button><button class="btn small danger" data-del="shop:${i}">Sil</button></div>
        </div>`).join('') || '<p class="muted">Henüz gönderi yok.</p>'}</div>`;
  }
  // The pictures a shop post shows, in order: picked Instagram slides, else uploaded photos.
  function shopPics(p) {
    if (p.ig?.url) {
      const picks = p.ig.pick?.length ? p.ig.pick : [1];
      return picks.map((n) => ({ src: igThumb(p.ig.url, n, p.ig), label: `Kare ${n}` }));
    }
    const list = [p.image, ...(p.images || [])].filter(Boolean);
    return (list.length ? list : ['']).map((src, n) => ({ src: imgUrl(src), label: `Fotoğraf ${n + 1}` }));
  }
  let pinSlide = 1;
  function vShopPost(i) {
    const P = `shop.${i}.`;
    const p = data.shop[i];
    p.items ||= [];
    if (pinItem >= p.items.length) pinItem = 0;
    const useIg = p.source === 'ig' || (!!p.ig?.url && p.source !== 'upload');
    const pics = shopPics(p);
    if (pinSlide > pics.length) pinSlide = 1;
    const cur = pics[pinSlide - 1] || { src: '' };
    return `<div class="bar"><button class="btn quiet" data-back>← Gönderiler</button><button class="btn small danger" data-del="shop:${i}">Gönderiyi sil</button></div>
      <div class="card">
        <p class="section-title" style="margin-top:0">Fotoğraflar nereden gelsin?</p>
        <div class="photo-actions">
          <button class="btn small ${useIg ? 'primary' : ''}" data-src="${i}:ig">Instagram gönderisi</button>
          <button class="btn small ${useIg ? '' : 'primary'}" data-src="${i}:upload">Fotoğraf yükle</button>
        </div>
        ${useIg ? `
          <div class="grid2" style="margin-top:14px">${field('Instagram gönderi linki', P + 'ig.url', { type: 'url', hint: 'Gönderide ⋯ → Bağlantıyı kopyala' })}</div>
          ${slidePicker(P + 'ig', true)}` : `
          <div class="ig-grid" style="margin-top:14px">
            ${[p.image, ...(p.images || [])].filter(Boolean).map((src, n) => `<div class="photo"><div class="photo-frame"><img src="${esc(imgUrl(src))}" alt=""></div><button class="btn small quiet" data-rmpic="${i}:${n}">Kaldır</button></div>`).join('')}
            <div class="photo"><div class="photo-frame"><span class="ph"></span></div><span class="btn small file-btn">Fotoğraf ekle<input type="file" accept="image/*" multiple data-shopadd="${i}"></span></div>
          </div><p class="hint">Birden fazla fotoğraf eklersen sitede kaydırmalı slideshow olur.</p>`}
      </div>
      <div class="card"><div class="grid2">
        <div>
          <span class="field"><span>Etiketler — önce sağdan ürünü seç, sonra fotoğrafa tıkla</span></span>
          ${pics.length > 1 ? `<div class="photo-actions" style="margin:6px 0">${pics.map((pc, n) => `<button class="btn small ${n + 1 === pinSlide ? 'primary' : ''}" data-slide="${n + 1}">${esc(pc.label)}</button>`).join('')}</div>` : ''}
          <div class="pinboard" id="pinboard" data-shop="${i}">
            ${cur.src ? `<img src="${esc(cur.src)}" alt="" draggable="false" referrerpolicy="no-referrer">` : '<span class="ph"></span>'}
            ${p.items.map((it, n) => ((+it.slide || 1) === pinSlide ? `<span class="pin${n === pinItem ? ' on' : ''}" style="left:calc(10px + (100% - 20px) * ${(+it.x || 50) / 100});top:calc(10px + (100% - 20px) * ${(+it.y || 50) / 100})">${n + 1}</span>` : '')).join('')}
          </div>
          <div class="grid2" style="margin-top:16px">${field('Altyazı', P + 'caption')}${field('Sayfa adresi', P + 'slug', { hint: `Boşsa altyazıdan: /shop/${esc(slugify(p.slug || p.caption || '') || p.id)}/` })}${field('Tarih', P + 'date', { type: 'date', hint: 'Sıralama için kullanılır' })}</div>
          <label class="row" style="cursor:pointer;margin-top:12px"><span class="row-main"><span class="row-title">Tarih sitede görünsün</span><br><span class="row-sub">Kapalıyken altyazının yanında tarih yazmaz</span></span>
            <input type="checkbox" data-check="${P}hideDate" data-invert ${p.hideDate ? '' : 'checked'} style="width:22px;height:22px"></label>
        </div>
        <div class="list">
          ${p.items.map((it, n) => `
            <div class="item${n === pinItem ? ' on' : ''}">
              <div class="item-head"><span class="num">${n + 1}</span>
                <span style="display:flex;gap:6px;flex-wrap:wrap">${pics.length > 1 ? `<span class="row-sub">${esc((pics[(+it.slide || 1) - 1] || {}).label || '')}</span>` : ''}<button class="btn small" data-pick-item="${n}">${n === pinItem ? 'Seçili' : 'Etiketini yerleştir'}</button><button class="btn small danger" data-delitem="${i}:${n}" aria-label="Ürünü sil">Sil</button></span></div>
              <div class="grid2">${field('Marka', `${P}items.${n}.brand`)}${field('Ürün adı', `${P}items.${n}.name`)}${field('Fiyat', `${P}items.${n}.price`)}${field('Link', `${P}items.${n}.url`, { type: 'url' })}</div>
            </div>`).join('')}
          <button class="btn" data-additem="${i}">+ Ürün ekle</button>
        </div>
      </div></div>`;
  }

  /* --- instagram --- */
  function vInstagram() {
    const S = 'settings.';
    data.settings.instagramPosts ||= [];
    const list = data.settings.instagramPhotos;
    return `<p class="script">@${esc(data.settings.instagram)}</p><h1>Instagram</h1>
      <div class="card" style="margin-top:24px">
        <h2>Nasıl çalışır?</h2>
        <p class="hint">Gönderinin linkini yapıştır, sonra fotoğraflarını yükle. Sitede fotoğrafın görünür, tıklayan gönderine gider. Shop the post'taki Instagram gönderileri de aynı şekilde çalışır.</p>
      </div>
      <div class="card">
        <h2>Sitede görünecek gönderiler</h2>
        <p class="hint">Linkini yapıştırdığın gönderiler sırayla görünür (en fazla 6). Boş bırakırsan aşağıdaki yedek fotoğraflar görünür.</p>
        <div class="list" style="margin-top:14px">
          ${data.settings.instagramPosts.map((ip, n) => `
            <div class="item">
              <div class="item-head"><span class="num">${n + 1}</span>
                <span style="display:flex;gap:6px">
                  <button class="btn small" data-lmove="settings.instagramPosts:${n}:-1" ${n === 0 ? 'disabled' : ''} aria-label="Yukarı">↑</button>
                  <button class="btn small" data-lmove="settings.instagramPosts:${n}:1" ${n === data.settings.instagramPosts.length - 1 ? 'disabled' : ''} aria-label="Aşağı">↓</button>
                  <button class="btn small danger" data-ldel="settings.instagramPosts:${n}">Sil</button></span></div>
              ${field('Gönderi linki', `${S}instagramPosts.${n}.url`, { type: 'url', hint: 'Gönderide ⋯ → Bağlantıyı kopyala' })}
              ${slidePicker(`${S}instagramPosts.${n}`, false)}
            </div>`).join('')}
          ${data.settings.instagramPosts.length < 6 ? `<button class="btn" data-ladd="settings.instagramPosts" data-blank='{"url":"","pick":[1]}'>+ Gönderi linki ekle</button>` : ''}
        </div>
      </div>
      <div class="card">
        <h2>Yedek fotoğraflar</h2>
        <p class="hint">Hiç gönderi linki yoksa bunlar gösterilir (en fazla 6).</p>
        <div class="ig-grid" style="margin-top:14px">
          ${list.map((src, n) => `<div class="photo"><div class="photo-frame"><img src="${esc(imgUrl(src))}" alt=""></div><button class="btn small quiet" data-igdel="${n}">Kaldır</button></div>`).join('')}
          ${list.length < 6 ? `<div class="photo"><div class="photo-frame"><span class="ph"></span></div><span class="btn small file-btn">Ekle<input type="file" accept="image/*" multiple data-igadd></span></div>` : ''}
        </div>
      </div>`;
  }

  /* ---------- events ---------- */
  function afterRender() {
    $('#psearch')?.addEventListener('input', filterPlaces);
    $('#pfilter')?.addEventListener('change', filterPlaces);
    const t = $('#mdtext');
    if (t) {
      const upd = () => { const h = window.marked ? window.marked.parse(t.value || '') : esc(t.value); $('#mdprev').innerHTML = h.replace(/src="(\/uploads\/[^"]+)"/g, (m, s) => `src="${esc(imgUrl(s))}"`); };
      t.addEventListener('input', upd); upd();
    }
  }

  app.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.bind) {
      let v = el.value;
      if (el.dataset.num !== undefined) v = v === '' ? '' : Number(v);
      setPath(el.dataset.bind, v);
      if (/^maps\.\d+\.city$/.test(el.dataset.bind)) {
        const c = data.maps[+el.dataset.bind.split('.')[1]];
        if (!c._slugTouched && (!c.slug || c._autoSlug)) { c.slug = slugify(v); c._autoSlug = true; const sl = $(`[data-bind="maps.${data.maps.indexOf(c)}.slug"]`); if (sl) sl.value = c.slug; }
      }
      if (/^maps\.\d+\.slug$/.test(el.dataset.bind)) data.maps[+el.dataset.bind.split('.')[1]]._slugTouched = true;
      if (/^posts\.\d+\.title$/.test(el.dataset.bind)) {
        const i = +el.dataset.bind.split('.')[1];
        const p = data.posts[i];
        if (!p._slugTouched) { p.slug = slugify(v) || p.slug; const s = $(`[data-bind="posts.${i}.slug"]`); if (s) s.value = p.slug; }
      }
      if (/^posts\.\d+\.slug$/.test(el.dataset.bind)) data.posts[+el.dataset.bind.split('.')[1]]._slugTouched = true;
      refreshPublish();
    }
  });

  app.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.rerender !== undefined) { render(); return; }
    if (el.dataset.bind && /\.url$/.test(el.dataset.bind) && /instagram/.test(el.value)) { render(); return; }
    if (el.dataset.picks) { setPath(el.dataset.picks + '.pick', el.value.split(/[^0-9]+/).filter(Boolean).map(Number)); refreshPublish(); return; }
    if (el.dataset.pick) {
      const k = el.dataset.pick.lastIndexOf(':'); const path = el.dataset.pick.slice(0, k); const n = +el.dataset.pick.slice(k + 1);
      const o = getPath(path); const multi = el.type === 'checkbox';
      let pk = multi ? [...(o.pick?.length ? o.pick : [1])] : [];
      if (el.checked) { if (!pk.includes(n)) pk.push(n); } else pk = pk.filter((x) => x !== n);
      o.pick = pk.sort((a, b) => a - b); render(); return;
    }
    if (el.dataset.shopadd) {
      const p = data.shop[+el.dataset.shopadd];
      for (const f of el.files) { const src = await readImage(f); if (!p.image) p.image = src; else (p.images ||= []).push(src); }
      render(); return;
    }
    if (el.dataset.check) {
      setPath(el.dataset.check, el.dataset.invert !== undefined ? !el.checked : el.checked);
      if (/^qa\.\d+\.hidden$|^settings\.visitorLog$/.test(el.dataset.check)) { render(); return; }
      const row = el.closest('.place-row'); if (row && /\.been$/.test(el.dataset.check)) { row.classList.toggle('is-been', el.checked); row.dataset.pbeen = el.checked ? '1' : ''; }
      refreshPublish(); return;
    }
    if (el.dataset.toggle) { data.settings.sections[el.dataset.toggle] = el.checked; render(); return; }
    if (el.dataset.video && el.files[0]) { const src = await readVideo(el.files[0]); if (src) { setPath(el.dataset.video, src); render(); } return; }
    if (el.dataset.photo && el.files[0]) { setPath(el.dataset.photo, await readImage(el.files[0])); render(); return; }
    if (el.dataset.qakey !== undefined) { cfg.qaKey = el.value.trim(); save(); inbox = null; return; }
    if (el.dataset.moodadd !== undefined && el.files.length) {
      toast('Fotoğraflar hazırlanıyor…');
      for (const f of [...el.files].slice(0, 30)) data.moodboard.items.unshift({ type: 'photo', image: await readImage(f, 1400), caption: '', link: '' });
      render(); return;
    }
    if (el.dataset.pinhide) {
      const id = el.dataset.pinhide, h = new Set(data.moodboard.hidden || []);
      el.checked ? h.delete(id) : h.add(id); data.moodboard.hidden = [...h]; render(); return;
    }
    if (el.dataset.igphotos && el.files.length) {
      const path = el.dataset.igphotos, list = [];
      toast('Fotoğraflar hazırlanıyor…');
      for (const f of [...el.files].slice(0, 20)) list.push(await readImage(f, 1400));
      setPath(path + '.photos', list);
      const o = getPath(path); if (!o.pick?.length || o.pick.some((n) => n > list.length)) o.pick = [1];
      render(); return;
    }
    if (el.dataset.igadd !== undefined) {
      for (const f of [...el.files].slice(0, 6 - data.settings.instagramPhotos.length)) data.settings.instagramPhotos.push(await readImage(f, 900));
      render(); return;
    }
    if (el.dataset.mdimg && el.files[0]) {
      const src = await readImage(el.files[0]);
      const t = $('#mdtext');
      const ins = `\n\n![${el.files[0].name.replace(/\.[^.]+$/, '')}](${src})\n\n`;
      t.setRangeText(ins, t.selectionStart, t.selectionEnd, 'end');
      t.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });

  app.addEventListener('click', (e) => {
    const b = e.target.closest('button, #pinboard');
    if (!b) return;
    const d = b.dataset;
    if (d.popen !== undefined) { openPlace = openPlace === +d.popen ? -1 : +d.popen; const keep = [$('#psearch')?.value, $('#pfilter')?.value]; render(); if ($('#psearch')) { $('#psearch').value = keep[0] || ''; $('#pfilter').value = keep[1] || ''; filterPlaces(); } return; }
    if (d.padd !== undefined) { const c = data.maps[+d.padd]; c.places.unshift({ name: '', category: (c.categories[0] || {}).name || '', area: '', address: '', lat: '', lng: '', note: '', tip: '', local: false, been: false }); openPlace = 0; render(); return; }
    if (d.qareload !== undefined) { loadInbox(true); render(); return; }
    if (d.statdays !== undefined) { loadStats(+d.statdays, true); render(); return; }
    if (d.visreload !== undefined) { loadVisitors(true); render(); return; }
    if (d.notrack !== undefined) { try { localStorage.getItem('tv-notrack') ? localStorage.removeItem('tv-notrack') : localStorage.setItem('tv-notrack', '1'); } catch {} render(); return; }
    if (d.statreload !== undefined) { loadStats(stats?.days, true); render(); return; }
    if (d.qaanswer) {
      const q = inbox.items.find((x) => x.id === d.qaanswer), a = ($('#ans-' + d.qaanswer)?.value || '').trim();
      if (!a) { toast('Önce cevabını yaz.'); return; }
      data.qa.unshift({ id: q.id, name: q.name || '', question: q.question, answer: a, date: new Date().toISOString().slice(0, 10) });
      qaDone.add(q.id); render(); refreshPublish(); toast('Cevap eklendi. Yayınla\'ya basınca sitede görünür.'); return;
    }
    if (d.qadel) {
      b.disabled = true;
      qaApi('/questions/' + d.qadel, { method: 'DELETE' }).then((r) => { if (!r.ok) throw 0; inbox.items = inbox.items.filter((x) => x.id !== d.qadel); render(); })
        .catch(() => { b.disabled = false; toast('Silinemedi, tekrar dene.'); });
      return;
    }
    if (d.favimport !== undefined) { importFavs(b); return; }
    if (d.geocode) { const [ci, pi] = d.geocode.split(':').map(Number); geocode(b, ci, pi); return; }
    if (d.importExt !== undefined) { b.disabled = true; importExternal(b); return; }
    if (d.tab) { tab = d.tab; editing = null; render(); return; }
    if (d.back !== undefined) { editing = null; render(); return; }
    if (d.edit) { const [kind, i] = d.edit.split(':'); editing = { kind, index: +i }; openPlace = -1; pinItem = 0; pinSlide = 1; render(); window.scrollTo(0, 0); return; }
    if (d.new) {
      const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      if (d.new === 'post') {
        const next = Math.max(0, ...data.posts.map((p) => +p.issue || 0)) + 1;
        data.posts.unshift({ slug: `issue-${next}`, title: '', issue: next, topic: '', date: iso, readTime: '', excerpt: '', cover: '', body: '' });
        editing = { kind: 'post', index: 0 };
      } else if (d.new === 'series') {
        data.series = Array.isArray(data.series) ? data.series : [];
        data.series.push({ id: 's' + Date.now(), name: '', cover: '', intro: '' });
        editing = { kind: 'series', index: data.series.length - 1 };
      } else if (d.new === 'project') {
        data.projects.push({ id: 'p' + Date.now(), title: '', sample: String(data.projects.length + 1).padStart(2, '0'), year: String(today.getFullYear()), note: '', image: '', link: '' });
        editing = { kind: 'project', index: data.projects.length - 1 };
      } else {
        if (d.new === 'fav') {
          data.favorites.unshift({ id: 'f' + Date.now(), category: '', name: '', brand: '', note: '', price: '', link: '', image: '' });
          editing = { kind: 'fav', index: 0 }; render(); return;
        }
        if (d.new === 'city') {
          const tpl = data.maps[0]?.categories || [];
          data.maps.push({ slug: '', city: '', country: '', intro: '', cover: '', categories: tpl.map((k) => ({ ...k })), places: [] });
          editing = { kind: 'city', index: data.maps.length - 1 }; openPlace = -1; render(); return;
        }
        data.shop.unshift({ id: 's' + Date.now(), source: 'ig', ig: { url: '', pick: [1] }, image: '', caption: '', date: iso, items: [{ brand: '', name: '', price: '', url: '', x: 50, y: 50 }] });
        editing = { kind: 'shop', index: 0 };
      }
      pinItem = 0; render(); return;
    }
    if (d.del) {
      const [list, i] = d.del.split(':');
      if (!confirmInline(b)) return;
      data[list].splice(+i, 1); editing = null; render(); return;
    }
    if (d.move) { const [list, i, dir] = d.move.split(':'); const a = data[list]; const j = +i + +dir; [a[+i], a[j]] = [a[j], a[+i]]; render(); return; }
    if (d.clear) { setPath(d.clear, ''); render(); return; }
    if (d.ladd) { if (!getPath(d.ladd)) setPath(d.ladd, []); getPath(d.ladd).push(JSON.parse(d.blank)); render(); return; }
    if (d.ldel) { const k = d.ldel.lastIndexOf(':'); if (!confirmInline(b)) return; getPath(d.ldel.slice(0, k)).splice(+d.ldel.slice(k + 1), 1); render(); return; }
    if (d.lmove) { const [path, i, dir] = d.lmove.split(':'); const a = getPath(path); const j = +i + +dir; [a[+i], a[j]] = [a[j], a[+i]]; render(); return; }
    if (d.igdel !== undefined) { data.settings.instagramPhotos.splice(+d.igdel, 1); render(); return; }
    if (d.pickItem !== undefined) { pinItem = +d.pickItem; const it = data.shop[editing.index].items[pinItem]; pinSlide = +it.slide || 1; render(); return; }
    if (d.slide) { pinSlide = +d.slide; render(); return; }
    if (d.src) { const [i, v] = d.src.split(':'); const p = data.shop[+i]; p.source = v; if (v === 'ig') p.ig ||= { url: '', pick: [1] }; pinSlide = 1; render(); return; }
    if (d.rmpic) { const [i, n] = d.rmpic.split(':').map(Number); const p = data.shop[i]; const all = [p.image, ...(p.images || [])].filter(Boolean); all.splice(n, 1); p.image = all[0] || ''; p.images = all.slice(1); render(); return; }
    if (d.igforget !== undefined) { delete cfg.igToken; igAll = null; for (const k in igCache) delete igCache[k]; save(); render(); return; }
    if (d.additem) { const p = data.shop[+d.additem]; p.items.push({ brand: '', name: '', price: '', url: '', x: 50, y: 50 }); pinItem = p.items.length - 1; render(); return; }
    if (d.delitem) { const [i, n] = d.delitem.split(':').map(Number); if (!confirmInline(b)) return; data.shop[i].items.splice(n, 1); pinItem = 0; render(); return; }
    if (d.md) {
      const t = $('#mdtext'); const [a, z] = d.md.split('|');
      const sel = t.value.slice(t.selectionStart, t.selectionEnd);
      t.setRangeText(a + sel + z, t.selectionStart, t.selectionEnd, 'end');
      t.focus(); t.dispatchEvent(new Event('input', { bubbles: true })); return;
    }
    if (b.id === 'pinboard') {
      const p = data.shop[+b.dataset.shop];
      if (!p.items.length) return;
      const r = b.getBoundingClientRect();
      const x = Math.round(((e.clientX - r.left - 10) / (r.width - 20)) * 100);
      const y = Math.round(((e.clientY - r.top - 10) / (r.height - 20)) * 100);
      p.items[pinItem].x = Math.max(0, Math.min(100, x));
      p.items[pinItem].y = Math.max(0, Math.min(100, y));
      p.items[pinItem].slide = pinSlide;
      render();
    }
  });

  // Delete needs a second click on the same button: no browser dialogs.
  function confirmInline(btn) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = '1';
    const txt = btn.textContent;
    btn.textContent = 'Emin misin? Tekrar bas';
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = txt; } }, 3000);
    return false;
  }

  app.addEventListener('submit', (e) => {
    if (e.target.id !== 'igtok') return;
    e.preventDefault();
    const v = new FormData(e.target).get('t').trim();
    if (v && !v.startsWith('•')) { cfg.igToken = v; igAll = null; for (const k in igCache) delete igCache[k]; save(); toast('Instagram anahtarı bu tarayıcıya kaydedildi.'); render(); }
  });

  $('#publish').onclick = publish;
  $('#logout').onclick = () => {
    if (isDirty() && !$('#logout').dataset.armed) { $('#logout').dataset.armed = '1'; toast('Yayınlanmamış değişiklikler var. Çıkmak için tekrar bas.'); return; }
    localStorage.removeItem(KEY); cfg = {}; data = {}; pending = {}; renderLogin();
  };
  window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- start ---------- */
  (async () => {
    if (!cfg.token) return renderLogin();
    try { await loadAll(); render(); } catch (e) { renderLogin(e.message); }
  })();
})();
