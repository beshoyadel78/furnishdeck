/* FurnishDeck — page logic */
(() => {
  'use strict';

  const JSZIP_URL = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
  const PPTX_URL = 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js';
  const LS = { items: 'fd.items.v1', deck: 'fd.deck.v1', key: 'fd.jinaKey', title: 'fd.deckTitle', client: 'fd.deckClient' };
  const MAX_ITEMS = 40;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  /* ============ Helpers ============ */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  /* Static, trusted SVG paths only. */
  const ICONS = {
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    text: '<path d="M5 6h14M5 11h14M5 16h9"/>',
    plus: '<path d="M12 5v14M5 12h14"/>'
  };
  function icon(name) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name] || '';
    return s;
  }
  function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } }
  function save(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch { toast('Browser storage is full. Clear old products in Advanced settings.'); }
  }
  const uid = () => Math.random().toString(36).slice(2, 10);
  const pad = n => String(n).padStart(2, '0');
  function safeUrl(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } }
  function slug(s) {
    return String(s || '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'product';
  }
  const hasArabic = s => /[؀-ۿ]/.test(s || '');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
  async function copyText(text, done = 'Copied') {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(done);
  }
  const scripts = {};
  function loadScript(src) {
    if (!scripts[src]) scripts[src] = new Promise((res, rej) => {
      const s = h('script', { src }); s.onload = res; s.onerror = () => { delete scripts[src]; rej(new Error('script')); };
      document.head.append(s);
    });
    return scripts[src];
  }
  function fetchT(url, opts = {}, ms = 30000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    return fetch(url, { ...opts, signal: ctl.signal }).finally(() => clearTimeout(timer));
  }
  function saveBlob(blob, name) {
    const u = URL.createObjectURL(blob);
    const a = h('a', { href: u, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }
  async function pool(list, n, fn) {
    const out = new Array(list.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) { const k = i++; try { out[k] = await fn(list[k], k); } catch { out[k] = null; } }
    }));
    return out;
  }

  /* ============ Fetching the product page ============ */
  const PROXIES = [
    {
      name: 'jina', ms: 70000,
      url: u => 'https://r.jina.ai/' + u,
      opts: () => {
        const headers = { 'X-Return-Format': 'html' };
        const k = localStorage.getItem(LS.key);
        if (k) headers.Authorization = 'Bearer ' + k;
        return { headers };
      }
    },
    { name: 'allorigins', ms: 25000, url: u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u) },
    { name: 'codetabs', ms: 25000, url: u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u) }
  ];
  async function fetchHtml(url, onStatus) {
    const errors = [];
    for (const p of PROXIES) {
      try {
        onStatus(p.name === 'jina' ? 'Opening the product page… this can take up to 20 seconds' : 'Trying another route…');
        const r = await fetchT(p.url(url), p.opts ? p.opts() : {}, p.ms);
        if (r.status === 429) { errors.push('rate'); continue; }
        if (!r.ok) { errors.push(p.name + ' ' + r.status); continue; }
        const html = await r.text();
        if (html.length < 500 || !/<(html|head|body|meta|div)[\s>]/i.test(html)) { errors.push(p.name + ' empty'); continue; }
        /* A security checkpoint blocks every outside reader the same way, so stop here. */
        if (window.farshIsBlockedPage(html)) { errors.push('blocked'); break; }
        return { html, via: p.name };
      } catch (e) {
        errors.push(p.name + ' ' + (e.name === 'AbortError' ? 'timeout' : 'network'));
      }
    }
    const err = new Error('fetch-failed'); err.details = errors; throw err;
  }

  async function fetchShopifyJson(url) {
    let u; try { u = new URL(url); } catch { return null; }
    const m = u.pathname.match(/^.*\/products\/[^/?#]+/);
    if (!m) return null;
    const jsUrl = u.origin + m[0] + '.js';
    try {
      const r = await fetchT(jsUrl, { credentials: 'omit' }, 12000);
      if (r.ok) return await r.json();
    } catch { }
    try {
      const r = await fetchT('https://r.jina.ai/' + jsUrl, { headers: { 'X-Return-Format': 'text' } }, 30000);
      if (r.ok) {
        const t = await r.text(); const a = t.indexOf('{'), b = t.lastIndexOf('}');
        if (a > -1 && b > a) return JSON.parse(t.slice(a, b + 1));
      }
    } catch { }
    return null;
  }

  /* ============ Images ============ */
  const wsrv = (u, w) => 'https://wsrv.nl/?url=' + encodeURIComponent(u) + (w ? '&w=' + w : '') + '&output=jpg&q=90&we';
  const blobCache = new Map();
  function imageBlob(u) {
    if (blobCache.has(u)) return blobCache.get(u);
    const p = (async () => {
      try {
        const r = await fetchT(u, { referrerPolicy: 'no-referrer', credentials: 'omit' }, 20000);
        if (r.ok) {
          const b = await r.blob();
          if (b.type.startsWith('image/') || (b.size > 3000 && !/text|html|json/.test(b.type))) return b;
        }
      } catch { }
      const r = await fetchT(wsrv(u), {}, 45000);
      if (!r.ok) throw new Error('img ' + r.status);
      return r.blob();
    })();
    blobCache.set(u, p);
    p.catch(() => blobCache.delete(u));
    return p;
  }
  async function bitmapOf(blob) {
    if (window.createImageBitmap) { try { return await createImageBitmap(blob); } catch { } }
    return await new Promise((res, rej) => {
      const i = new Image(); const ou = URL.createObjectURL(blob);
      i.onload = () => { res(i); setTimeout(() => URL.revokeObjectURL(ou), 1000); };
      i.onerror = () => { URL.revokeObjectURL(ou); rej(new Error('decode')); };
      i.src = ou;
    });
  }
  async function render(blob, { type = 'image/jpeg', max = 0, quality = 0.9 } = {}) {
    const bmp = await bitmapOf(blob);
    const W = bmp.naturalWidth || bmp.width, H = bmp.naturalHeight || bmp.height;
    const sc = max && Math.max(W, H) > max ? max / Math.max(W, H) : 1;
    const w = Math.max(1, Math.round(W * sc)), hh = Math.max(1, Math.round(H * sc));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const ctx = c.getContext('2d');
    if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hh); }
    ctx.drawImage(bmp, 0, 0, w, hh);
    if (bmp.close) bmp.close();
    const out = await new Promise(r => c.toBlob(r, type, quality));
    return { blob: out, w, h: hh, canvas: c };
  }
  async function portable(blob) {
    if (blob.type === 'image/jpeg') return { blob, ext: 'jpg' };
    if (blob.type === 'image/png') return { blob, ext: 'png' };
    const r = await render(blob, { type: 'image/jpeg', quality: 0.92 });
    return { blob: r.blob, ext: 'jpg' };
  }
  function blobToDataUrl(blob) {
    return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
  }

  /* The product's colour card */
  function rgbToHex(r, g, b) { return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(); }
  async function paletteOf(u) {
    const blob = await imageBlob(u);
    const { canvas } = await render(blob, { type: 'image/png', max: 72 });
    const W = canvas.width, H = canvas.height;
    const { data } = canvas.getContext('2d').getImageData(0, 0, W, H);
    const keyAt = i => (data[i] >> 4) << 8 | (data[i + 1] >> 4) << 4 | (data[i + 2] >> 4);
    /* The colour that fills the photo's border is usually the backdrop, not the product. */
    const border = new Map(); let bn = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x > 2 && y > 2 && x < W - 3 && y < H - 3) continue;
      const k = keyAt((y * W + x) * 4); border.set(k, (border.get(k) || 0) + 1); bn++;
    }
    const backdrop = new Set([...border].filter(([, n]) => n / bn > 0.12).map(([k]) => k));
    const buckets = new Map(); let total = 0;
    const collect = skipLight => {
      buckets.clear(); total = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 200) continue;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 510;
        const s = mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255));
        if (skipLight && l > 0.9 && s < 0.3) continue;
        const key = keyAt(i);
        const dx = (x / W - 0.5) * 2, dy = (y / H - 0.5) * 2;
        let wgt = 1 + 2 * Math.max(0, 1 - Math.hypot(dx, dy));
        if (skipLight && backdrop.has(key)) wgt *= 0.2;
        const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
        e.n += wgt; e.r += r * wgt; e.g += g * wgt; e.b += b * wgt; buckets.set(key, e); total += wgt;
      }
    };
    collect(true);
    if (total < 40) collect(false);
    const sorted = [...buckets.values()].sort((a, b) => b.n - a.n);
    const picks = [];
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (const e of sorted) {
      const c = [Math.round(e.r / e.n), Math.round(e.g / e.n), Math.round(e.b / e.n)];
      if (e.n / total < 0.025 && picks.length >= 2) break;
      const near = picks.find(p => dist(p.c, c) < 48);
      if (near) { near.n += e.n; continue; }
      picks.push({ c, n: e.n });
      if (picks.length >= 5) break;
    }
    const sum = picks.reduce((a, p) => a + p.n, 0) || 1;
    return picks.map(p => ({ hex: rgbToHex(...p.c), share: +(p.n / sum).toFixed(3) }));
  }
  function readableOn(hex) {
    const n = parseInt(hex.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6 ? '#18201C' : '#FFFFFF';
  }

  /* ============ State ============ */
  const state = { items: load(LS.items, []), deck: load(LS.deck, []) };
  const persistItems = () => save(LS.items, state.items.slice(0, MAX_ITEMS));
  const persistDeck = () => save(LS.deck, state.deck);

  function composeDetails(d) {
    /* Specs first: if a slide has to trim, it trims the marketing copy, not the dimensions. */
    const parts = [];
    if (d.specs && d.specs.length) parts.push(d.specs.map(s => `• ${s.k}: ${s.v}`).join('\n'));
    const desc = (d.description || '').trim();
    if (desc) parts.push(desc.length > 1400 ? desc.slice(0, 1400) + '…' : desc);
    return parts.join('\n\n');
  }
  function sanitize(d) {
    const str = (v, n) => String(v == null ? '' : v).slice(0, n);
    const imgs = a => (Array.isArray(a) ? a : []).map(safeUrl).filter(Boolean).slice(0, 40);
    return {
      url: safeUrl(d.url) || '',
      site: str(d.site, 80),
      title: str(d.title, 200),
      price: str(d.price, 60),
      priceValue: typeof d.priceValue === 'number' && isFinite(d.priceValue) ? d.priceValue : null,
      currency: str(d.currency, 8),
      description: str(d.description, 3200),
      specs: (Array.isArray(d.specs) ? d.specs : []).slice(0, 40).map(s => ({ k: str(s && s.k, 60), v: str(s && s.v, 400) })).filter(s => s.k && s.v),
      images: imgs(d.images),
      extraImages: imgs(d.extraImages)
    };
  }
  function makeItem(raw, via) {
    const d = sanitize(raw);
    return {
      id: uid(), via, url: d.url, site: d.site, title: d.title, price: d.price,
      priceValue: d.priceValue, currency: d.currency,
      details: composeDetails(d),
      images: [
        ...d.images.map(u => ({ u, sel: true, extra: false })),
        ...d.extraImages.map(u => ({ u, sel: false, extra: true }))
      ],
      palette: null, at: Date.now()
    };
  }
  function itemText(it) {
    return [it.title, it.price ? 'Price: ' + it.price : '', it.details, it.url ? 'Product link: ' + it.url : '']
      .filter(Boolean).join('\n\n');
  }
  function parsePrice(text) {
    const m = String(text || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/,/g, '').match(/\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }

  /* ============ Product card ============ */
  const results = $('#results');

  function swatchEl(it) {
    const wrap = h('div', { class: 'swatch' + (it.palette ? '' : ' is-pending'), role: 'group', 'aria-label': 'Product colours — click a colour to copy its hex code' });
    (it.palette || []).forEach(p => {
      wrap.append(h('button', {
        type: 'button', class: 'chip', title: 'Copy ' + p.hex, 'aria-label': 'Copy colour ' + p.hex,
        style: `background:${p.hex};color:${readableOn(p.hex)};flex-grow:${Math.max(0.6, p.share * 5).toFixed(2)}`,
        onclick: () => copyText(p.hex, 'Copied colour ' + p.hex)
      }, h('span', { text: p.hex })));
    });
    return wrap;
  }

  function tileEl(it, img, idx, card) {
    const fig = h('figure', { class: 'tile' + (img.sel ? ' is-selected' : '') });
    const im = h('img', { alt: `${it.title || 'Product'} — photo ${idx + 1}`, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    const res = h('span', { class: 'res' });
    im.addEventListener('load', () => {
      const w = im.naturalWidth, hh = im.naturalHeight;
      if (img.extra && !im.dataset.proxied && (w < 150 || hh < 150)) { img.sel = false; fig.remove(); updateCounts(it, card); return; }
      if (!im.dataset.proxied) { res.textContent = `${w}×${hh}`; res.classList.toggle('low', Math.max(w, hh) < 600); res.title = Math.max(w, hh) < 600 ? 'Low resolution' : ''; }
    });
    im.addEventListener('error', () => {
      if (!im.dataset.proxied) { im.dataset.proxied = '1'; im.src = wsrv(img.u, 900); }
      else { fig.classList.add('is-broken'); if (img.sel) { img.sel = false; changed(it, card); } else updateCounts(it, card); }
    });
    im.src = img.u;
    const tick = h('input', { type: 'checkbox', class: 'tick', 'aria-label': `Select photo ${idx + 1}` });
    tick.checked = img.sel;
    const setSel = (v, quiet) => { img.sel = v; tick.checked = v; fig.classList.toggle('is-selected', v); if (!quiet) changed(it, card); };
    fig._set = setSel;
    tick.addEventListener('change', () => setSel(tick.checked));
    fig.addEventListener('click', e => { if (e.target.closest('button, input')) return; setSel(!img.sel); });
    fig.append(im, tick, res, h('div', { class: 'tools' },
      h('button', { type: 'button', title: 'Download photo', 'aria-label': `Download photo ${idx + 1}`, onclick: () => downloadOne(it, img.u, idx) }, icon('download')),
      h('button', { type: 'button', title: 'Copy photo, then paste in PowerPoint', 'aria-label': `Copy photo ${idx + 1}`, onclick: () => copyImage(img.u) }, icon('copy')),
      h('button', { type: 'button', title: 'Open photo in a new tab', 'aria-label': `Open photo ${idx + 1}`, onclick: () => window.open(img.u, '_blank', 'noopener') }, icon('open'))
    ));
    return fig;
  }

  function updateCounts(it, card) {
    const sel = it.images.filter(i => i.sel).length;
    const shown = $$('.tile:not(.is-broken)', card).length || it.images.length;
    const c = $('.count', card); if (c) c.textContent = `${sel} of ${plural(shown, 'photo')} selected`;
    const z = $('.dl-zip span', card); if (z) z.textContent = sel > 1 ? `Download ${sel} photos (ZIP)` : 'Download photo';
    const addBtn = $('.add-deck', card); if (addBtn) syncAddBtn(it, addBtn);
  }
  let saveTimer;
  function changed(it, card) {
    updateCounts(it, card);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { persistItems(); syncDeckFrom(it); }, 300);
  }
  function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
  function setAll(it, card, v) {
    if (!v) it.images.forEach(i => { i.sel = false; });
    const scope = v ? $$('.gallery.main .tile', card) : $$('.tile', card);
    scope.forEach(f => { if (!f.classList.contains('is-broken') && f._set) f._set(v, true); });
    changed(it, card);
  }

  function cardEl(it) {
    const card = h('article', { class: 'product', 'data-id': it.id });
    const main = it.images.filter(i => !i.extra), extra = it.images.filter(i => i.extra);

    const title = h('textarea', { class: 'title-input', rows: 1, dir: 'auto', 'aria-label': 'Product name', placeholder: 'Product name' });
    title.value = it.title || '';
    title.addEventListener('input', () => { it.title = title.value; autoGrow(title); changed(it, card); });
    const price = h('input', { class: 'price-input', type: 'text', dir: 'auto', placeholder: 'No price found — type it here', 'aria-label': 'Price' });
    price.value = it.price || '';
    price.addEventListener('input', () => { it.price = price.value; it.priceValue = parsePrice(price.value); changed(it, card); });
    const details = h('textarea', { class: 'details-input', dir: 'auto', 'aria-label': 'Product details' });
    details.value = it.details || '';
    details.addEventListener('input', () => { it.details = details.value; changed(it, card); });
    const link = h('input', { type: 'text', readOnly: true, 'aria-label': 'Product page link' });
    link.value = it.url;
    link.addEventListener('focus', () => link.select());

    const addBtn = h('button', { type: 'button', class: 'btn btn-primary add-deck', onclick: () => toggleDeck(it, addBtn) });

    const gal = h('div', { class: 'gallery main' });
    main.forEach((img, i) => gal.append(tileEl(it, img, i, card)));
    const galWrap = h('div', { class: 'gallery-wrap' },
      h('div', { class: 'gallery-bar' },
        h('span', { class: 'count' }),
        h('div', { class: 'links' },
          h('button', { type: 'button', class: 'linklike', onclick: () => setAll(it, card, true) }, 'Select all'),
          h('button', { type: 'button', class: 'linklike', onclick: () => setAll(it, card, false) }, 'Clear selection'))),
      main.length ? gal : h('p', { class: 'no-images', text: 'No main product photos found. Check “More images from the page” below, or try the browser button.' }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn dl-zip', onclick: () => downloadSelected(it) }, icon('download'), h('span')))
    );
    if (extra.length) {
      const eg = h('div', { class: 'gallery' });
      extra.forEach((img, i) => eg.append(tileEl(it, img, main.length + i, card)));
      galWrap.append(h('details', { class: 'extra', open: !main.length || undefined },
        h('summary', { text: `More images from the page (${extra.length}) — may include other products` }), eg));
    }

    const info = h('div', { class: 'info' },
      h('div', { class: 'meta-line' },
        h('span', { class: 'site', text: it.site || 'store' }),
        it.url ? h('a', { href: it.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open product page ↗' }) : null,
        it.via === 'bookmarklet' ? h('span', { class: 'via', text: 'via browser button' }) : null
      ),
      h('div', null, title),
      h('div', null, h('label', { class: 'field-label', text: 'Price' }), price),
      h('div', null, h('label', { class: 'field-label', text: 'Details — edit before copying' }), details),
      h('div', null,
        h('label', { class: 'field-label', text: 'Product link' }),
        h('div', { class: 'link-row' }, link,
          h('button', { type: 'button', class: 'btn', onclick: () => copyText(it.url, 'Link copied') }, icon('copy'), 'Copy link'))),
      h('div', { class: 'actions' },
        addBtn,
        h('button', { type: 'button', class: 'btn', onclick: () => copyText(itemText(it), 'Copied name, price, details and link') }, icon('text'), 'Copy all text'),
        h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => removeItem(it.id) }, 'Remove'))
    );

    card.append(swatchEl(it), h('div', { class: 'product-body' }, galWrap, info));
    syncAddBtn(it, addBtn);
    updateCounts(it, card);
    requestAnimationFrame(() => autoGrow(title));
    if (!it.palette) computePalette(it, card);
    return card;
  }
  async function computePalette(it, card) {
    const first = it.images.find(i => i.sel) || it.images[0];
    if (!first) { it.palette = []; return; }
    try { it.palette = await paletteOf(first.u); } catch { it.palette = []; }
    const old = $('.swatch', card);
    if (old) old.replaceWith(swatchEl(it));
    persistItems(); syncDeckFrom(it);
  }

  function loadingEl(url) {
    const status = h('span', { text: 'Opening the product page…' });
    const card = h('article', { class: 'product is-loading', 'aria-busy': 'true' },
      h('div', { class: 'swatch is-pending' }),
      h('div', { class: 'product-body' },
        h('div', null,
          h('div', { class: 'loading-line' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), status),
          h('div', { class: 'loading-line' }, h('span', { class: 'url', text: url })),
          h('div', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))));
    card.setStatus = t => { status.textContent = t; };
    return card;
  }
  function errorEl(url, e) {
    const d = e.details || [];
    const msg = e.message === 'no-data'
      ? 'The page opened, but no product was found on it. Make sure the link points to a single product, not a category or search page.'
      : d.includes('rate') ? 'You reached the limit of about 20 links a minute. Wait a minute and try again, or add a Jina key in Advanced settings.'
        : d.includes('blocked') ? 'This store has a security check that only lets a real browser in, so it can’t be read from here. Open the product page, wait for it to load, then click FurnishDeck in your bookmarks bar — the product will open here.'
          : 'This store did not respond. Open the product page in your browser and click the FurnishDeck button in your bookmarks bar, or try again in a moment.';
    const card = h('article', { class: 'product is-error' },
      h('div', { class: 'swatch' }),
      h('div', { class: 'product-body' },
        h('div', { class: 'err' },
          h('h3', { text: d.includes('blocked') ? 'This store needs the browser button' : 'Couldn’t fetch this product' }),
          h('p', { text: msg }),
          h('div', { class: 'url', text: url }),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { card.remove(); grab(url); } }, 'Try again'),
            h('a', { class: 'btn', href: safeUrl(url) || '#', target: '_blank', rel: 'noopener noreferrer' }, 'Open the page ↗'),
            h('a', { class: 'btn', href: '#bookmarklet' }, 'How the browser button works'),
            h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => { card.remove(); refreshEmpty(); } }, 'Dismiss')))));
    return card;
  }

  function addItem(it, replaceEl) {
    state.items.unshift(it);
    if (state.items.length > MAX_ITEMS) state.items.length = MAX_ITEMS;
    persistItems();
    const card = cardEl(it);
    if (replaceEl && replaceEl.isConnected) replaceEl.replaceWith(card); else results.prepend(card);
    refreshEmpty();
    return card;
  }
  function removeItem(id) {
    state.items = state.items.filter(i => i.id !== id);
    persistItems();
    const c = results.querySelector(`[data-id="${CSS.escape(id)}"]`); if (c) c.remove();
    refreshEmpty();
  }
  function refreshEmpty() { $('#emptyState').hidden = results.children.length > 0; }

  /* ============ Fetch queue ============ */
  let queue = Promise.resolve();
  function grab(url) {
    const card = loadingEl(url);
    results.prepend(card); refreshEmpty();
    queue = queue.then(async () => {
      try {
        const { html } = await fetchHtml(url, t => card.setStatus(t));
        card.setStatus('Finding photos and details…');
        const doc = new DOMParser().parseFromString(html, 'text/html');
        let sj = null;
        if (/cdn\.shopify\.com|\/cdn\/shop\/|Shopify\.(theme|shop)/.test(html) && /\/products\//.test(url)) {
          card.setStatus('Getting every photo from the store…');
          sj = await fetchShopifyJson(url);
        }
        const data = window.farshExtract(doc, html, url, false, sj);
        if (window.farshIsBlockedPage(html, data.title)) { const be = new Error('fetch-failed'); be.details = ['blocked']; throw be; }
        if (!data.title && !data.images.length) throw new Error('no-data');
        addItem(makeItem(data, 'link'), card);
      } catch (e) {
        console.warn('[FurnishDeck]', url, e, e.details);
        card.replaceWith(errorEl(url, e));
      }
    });
    return queue;
  }
  function parseUrls(text) {
    const found = String(text).match(/(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi) || [];
    const uniq = [];
    found.forEach(u => {
      u = u.replace(/[),.]+$/, '');
      if (!/^https?:/i.test(u)) u = 'https://' + u;
      if (safeUrl(u) && !uniq.includes(u)) uniq.push(u);
    });
    return uniq;
  }

  /* ============ Download and copy ============ */
  async function downloadOne(it, u, idx) {
    toast('Preparing photo…', 8000);
    try {
      const p = await portable(await imageBlob(u));
      saveBlob(p.blob, `${slug(it.title)}-${pad(idx + 1)}.${p.ext}`);
      toast('Photo downloaded');
    } catch {
      toast('The store blocks downloading this photo. Opening it in a new tab — right-click it and choose Save image.', 5000);
      window.open(u, '_blank', 'noopener');
    }
  }
  async function copyImage(u) {
    if (!navigator.clipboard || !window.ClipboardItem) { toast('This browser can’t copy images. Download the photo instead.'); return; }
    try {
      const png = imageBlob(u).then(b => render(b, { type: 'image/png', max: 2400 })).then(r => r.blob);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      toast('Photo copied — press Ctrl+V in PowerPoint');
    } catch {
      toast('Couldn’t copy this photo. Try downloading it.');
    }
  }
  async function downloadSelected(it) {
    const sel = it.images.map((img, i) => ({ img, i })).filter(x => x.img.sel);
    if (!sel.length) { toast('Select at least one photo'); return; }
    if (sel.length === 1) return downloadOne(it, sel[0].img.u, sel[0].i);
    toast(`Preparing ${sel.length} photos…`, 60000);
    try { await loadScript(JSZIP_URL); } catch { toast('The ZIP tool didn’t load. Check your connection and try again.'); return; }
    const zip = new window.JSZip();
    const base = slug(it.title);
    let done = 0;
    const files = await pool(sel, 4, async (x, k) => {
      const p = await portable(await imageBlob(x.img.u));
      done++; toast(`Preparing photos ${done}/${sel.length}…`, 60000);
      return { name: `${base}-${pad(k + 1)}.${p.ext}`, blob: p.blob };
    });
    const ok = files.filter(Boolean);
    if (!ok.length) { toast('The store blocks downloading these photos. Open each one and use Save image.', 5000); return; }
    ok.forEach(f => zip.file(f.name, f.blob));
    zip.file('details.txt', '﻿' + itemText(it));
    saveBlob(await zip.generateAsync({ type: 'blob' }), base + '.zip');
    const fail = sel.length - ok.length;
    toast(fail ? `Downloaded ${plural(ok.length, 'photo')}. The store blocked ${fail}.` : `Downloaded ${plural(ok.length, 'photo')} and details.txt`, 4000);
  }

  /* ============ Deck ============ */
  const deckDlg = $('#deck');
  function snapshot(it) {
    return {
      id: it.id, url: it.url, site: it.site, title: it.title, price: it.price,
      priceValue: it.priceValue != null ? it.priceValue : parsePrice(it.price), currency: it.currency,
      details: it.details, images: it.images.filter(i => i.sel).map(i => i.u).slice(0, 10),
      palette: it.palette || []
    };
  }
  const inDeck = id => state.deck.some(d => d.id === id);
  function syncAddBtn(it, btn) {
    const on = inDeck(it.id);
    btn.textContent = '';
    btn.append(icon(on ? 'x' : 'plus'), on ? 'In deck — remove' : 'Add to deck');
    btn.classList.toggle('btn-primary', !on);
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function toggleDeck(it, btn) {
    if (inDeck(it.id)) {
      state.deck = state.deck.filter(d => d.id !== it.id);
      toast('Removed from deck');
    } else {
      if (!it.images.some(i => i.sel)) { toast('Select at least one photo before adding'); return; }
      state.deck.push(snapshot(it));
      toast('Added to deck');
      const b = $('#deckBtn'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
    }
    persistDeck(); syncAddBtn(it, btn); renderDeck();
  }
  function syncDeckFrom(it) {
    const i = state.deck.findIndex(d => d.id === it.id);
    if (i < 0) return;
    state.deck[i] = snapshot(it); persistDeck(); renderDeck();
  }
  function totalLine() {
    if (state.deck.length < 2) return '';
    const vals = state.deck.map(d => d.priceValue);
    if (vals.some(v => v == null)) return '';
    const curs = [...new Set(state.deck.map(d => d.currency || ''))];
    if (curs.length > 1) return '';
    const sum = vals.reduce((a, b) => a + b, 0);
    return `${sum.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${curs[0] || ''}`.trim();
  }
  function renderDeck() {
    $('#deckCount').textContent = state.deck.length;
    const list = $('#deckList'); list.textContent = '';
    state.deck.forEach((d, i) => {
      const mini = h('div', { class: 'mini', 'aria-hidden': 'true' }, (d.palette || []).map(p => h('i', { style: `background:${p.hex}` })));
      list.append(h('li', { class: 'deck-item' },
        d.images[0] ? h('img', { src: d.images[0], alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' }) : h('span'),
        h('div', null, h('div', { class: 't', dir: 'auto', text: d.title || 'Untitled product' }), h('div', { class: 'p', text: d.price || '' }), mini),
        h('div', { class: 'ops' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0, onclick: () => moveDeck(i, -1) }, icon('up')),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move down', disabled: i === state.deck.length - 1, onclick: () => moveDeck(i, 1) }, icon('down')),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove from deck', onclick: () => { state.deck.splice(i, 1); persistDeck(); renderDeck(); refreshAddBtns(); } }, icon('x')))));
    });
    $('#deckEmpty').hidden = state.deck.length > 0;
    const t = totalLine();
    $('#deckTotal').textContent = t ? 'Estimated total: ' + t : '';
    $('#exportBtn').disabled = !state.deck.length;
  }
  function moveDeck(i, dir) {
    const j = i + dir; if (j < 0 || j >= state.deck.length) return;
    [state.deck[i], state.deck[j]] = [state.deck[j], state.deck[i]];
    persistDeck(); renderDeck();
  }
  function refreshAddBtns() {
    $$('.product[data-id]').forEach(card => {
      const it = state.items.find(x => x.id === card.dataset.id);
      const b = $('.add-deck', card); if (it && b) syncAddBtn(it, b);
    });
  }

  /* ============ PowerPoint ============ */
  const C = { ink: '18201C', ink2: '505C56', bottle: '21443A', brass: '9A7226', brassSoft: 'F2E8CF', frame: 'F3F4F0', line: 'D5DAD3' };
  const FONT = 'Segoe UI';
  const SW = 13.333, SH = 7.5;

  async function prepImage(u) {
    const r = await render(await imageBlob(u), { type: 'image/jpeg', max: 1600, quality: 0.88 });
    return { data: await blobToDataUrl(r.blob), w: r.w, h: r.h };
  }
  function contain(img, box) {
    const s = Math.min(box.w / img.w, box.h / img.h);
    const w = img.w * s, hh = img.h * s;
    return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - hh) / 2, w, h: hh };
  }
  function textOpts(text, extra) {
    const ar = hasArabic(text);
    return Object.assign({ fontFace: FONT, align: ar ? 'right' : 'left', rtlMode: ar, lang: ar ? 'ar-EG' : 'en-US', margin: 0, valign: 'top' }, extra);
  }
  /* PowerPoint does not shrink text on open, so estimate the wrapped height ourselves. */
  function textHeight(s, size, wIn, lineH = 1.3) {
    const cpl = Math.max(8, Math.floor(wIn * 72 / (size * 0.47)));
    const paras = String(s).split('\n');
    const lines = paras.reduce((n, p) => n + Math.max(1, Math.ceil(p.length / cpl)), 0);
    return (lines * size * lineH + paras.length * 3) / 72;
  }
  function fitText(text, wIn, hIn, sizes) {
    let t = String(text || '').trim();
    for (const size of sizes) if (textHeight(t, size, wIn) <= hIn) return { t, size };
    const size = sizes[sizes.length - 1];
    while (t.length > 20 && textHeight(t + '…', size, wIn) > hIn) t = t.slice(0, Math.floor(t.length * 0.94)).replace(/\s+\S*$/, '');
    return { t: t + '…', size };
  }
  function topRule(pptx, s) {
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: SW, h: 0.12, fill: { color: C.bottle }, line: { color: C.bottle, width: 0 } });
  }

  async function exportPptx() {
    if (!state.deck.length) { toast('The deck is empty. Add products first.'); return; }
    const btn = $('#exportBtn'), prog = $('#deckProgress');
    btn.disabled = true;
    try {
      prog.textContent = 'Loading the PowerPoint tool…';
      await loadScript(PPTX_URL);
      const title = ($('#deckTitle').value || '').trim() || 'Furnishing proposal';
      const client = ($('#deckClient').value || '').trim();

      const all = [];
      state.deck.forEach(d => d.images.forEach(u => { if (!all.includes(u)) all.push(u); }));
      let done = 0;
      const prepared = new Map();
      await pool(all, 4, async u => {
        try { prepared.set(u, await prepImage(u)); } catch { prepared.set(u, null); }
        done++; prog.textContent = `Preparing photos ${done}/${all.length}…`;
      });
      prog.textContent = 'Building slides…';

      const pptx = new window.PptxGenJS();
      pptx.layout = 'LAYOUT_WIDE';
      pptx.title = title; pptx.author = 'Beshoy Mesaha'; pptx.company = 'FurnishDeck';

      /* Cover */
      const cover = pptx.addSlide();
      cover.background = { color: C.bottle };
      cover.addText('FURNISHING PROPOSAL', { x: 0.9, y: 1.7, w: 11.5, h: 0.4, fontFace: FONT, fontSize: 14, bold: true, color: 'C9A24B', charSpacing: 4, margin: 0 });
      const ct = fitText(title, 11.5, 1.6, [44, 36, 30]);
      const cH = Math.min(1.6, textHeight(ct.t, ct.size, 11.5, 1.15));
      cover.addText(ct.t, textOpts(ct.t, { x: 0.9, y: 2.15, w: 11.5, h: cH, fontSize: ct.size, bold: true, color: 'FFFFFF' }));
      let cy = 2.15 + cH + 0.2;
      if (client) { cover.addText(client, textOpts(client, { x: 0.9, y: cy, w: 11.5, h: 0.55, fontSize: 24, color: 'E2C98F' })); cy += 0.7; }
      const sub = `${plural(state.deck.length, 'piece')} · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
      cover.addText(sub, { x: 0.9, y: cy, w: 11.5, h: 0.45, fontFace: FONT, fontSize: 16, color: 'C9D6CE', margin: 0 });
      state.deck.map(d => d.palette && d.palette[0] && d.palette[0].hex).filter(Boolean).slice(0, 14).forEach((hex, i) => {
        cover.addShape(pptx.ShapeType.rect, { x: 0.9 + i * 0.62, y: 6.3, w: 0.52, h: 0.52, fill: { color: hex.slice(1) }, line: { color: 'FFFFFF', width: 1 } });
      });

      /* One slide per piece: photos left, text right */
      state.deck.forEach((d, n) => {
        const imgs = d.images.map(u => prepared.get(u)).filter(Boolean);
        const s = pptx.addSlide();
        s.background = { color: 'FFFFFF' };
        topRule(pptx, s);

        const area = { x: 0.45, y: 0.5, w: 7.0, h: 6.55 };
        if (!imgs.length) {
          s.addShape(pptx.ShapeType.rect, { ...area, fill: { color: C.frame }, line: { color: C.line, width: 0.75 } });
          s.addText('No photos', { ...area, fontFace: FONT, align: 'center', valign: 'middle', fontSize: 18, color: C.ink2 });
        } else {
          const thumbs = imgs.slice(1, 5);
          const mainBox = thumbs.length ? { x: area.x, y: area.y, w: area.w, h: 4.95 } : area;
          s.addShape(pptx.ShapeType.rect, { ...mainBox, fill: { color: C.frame }, line: { color: C.frame, width: 0 } });
          s.addImage({ data: imgs[0].data, ...contain(imgs[0], { x: mainBox.x + 0.15, y: mainBox.y + 0.15, w: mainBox.w - 0.3, h: mainBox.h - 0.3 }) });
          const gap = 0.15, tw = (area.w - gap * 3) / 4, th = area.h - 4.95 - gap;
          thumbs.forEach((im, i) => {
            const box = { x: area.x + i * (tw + gap), y: area.y + 4.95 + gap, w: tw, h: th };
            s.addShape(pptx.ShapeType.rect, { ...box, fill: { color: C.frame }, line: { color: C.frame, width: 0 } });
            s.addImage({ data: im.data, ...contain(im, { x: box.x + 0.08, y: box.y + 0.08, w: box.w - 0.16, h: box.h - 0.16 }) });
          });
        }

        const X = 7.85, W = 5.03;
        s.addText(`${pad(n + 1)}  ·  ${(d.site || '').toUpperCase()}`, { x: X, y: 0.5, w: W, h: 0.35, fontFace: FONT, fontSize: 12, bold: true, color: C.brass, charSpacing: 1, margin: 0 });
        const ft = fitText(d.title || 'Product', W, 1.5, [26, 22, 18, 16]);
        const tH = Math.min(1.5, textHeight(ft.t, ft.size, W, 1.2)) + 0.05;
        s.addText(ft.t, textOpts(ft.t, { x: X, y: 0.9, w: W, h: tH, fontSize: ft.size, bold: true, color: C.ink, lineSpacingMultiple: 0.95 }));
        let y = 0.9 + tH + 0.12;
        if (d.price) {
          s.addText(d.price, textOpts(d.price, { x: X, y, w: W, h: 0.5, fontSize: 22, bold: true, color: C.brass }));
          y += 0.6;
        }
        s.addShape(pptx.ShapeType.line, { x: X, y: y + 0.04, w: W, h: 0, line: { color: C.line, width: 1 } });
        y += 0.2;
        const bottom = 6.55;
        const fd = fitText(d.details, W, bottom - y, [16, 14, 12, 11]);
        if (fd.t) s.addText(fd.t, textOpts(fd.t, { x: X, y, w: W, h: bottom - y, fontSize: fd.size, color: C.ink2, paraSpaceAfter: 3 }));

        /* Bottom row: buy link on the left, the product's colours on the right */
        if (d.url) {
          s.addText([{ text: 'Open product page ↗', options: { hyperlink: { url: d.url, tooltip: d.url }, color: C.bottle, underline: { style: 'sng' } } }],
            { x: X, y: 6.72, w: 3.0, h: 0.4, fontFace: FONT, fontSize: 14, bold: true, margin: 0, valign: 'middle' });
        }
        (d.palette || []).slice(0, 5).forEach((p, i) => {
          s.addShape(pptx.ShapeType.rect, { x: X + W - (i + 1) * 0.4 + 0.06, y: 6.76, w: 0.32, h: 0.32, fill: { color: p.hex.slice(1) }, line: { color: C.line, width: 0.5 } });
        });

        const rest = imgs.slice(5, 11);
        if (rest.length) {
          const g = pptx.addSlide();
          g.background = { color: 'FFFFFF' };
          topRule(pptx, g);
          const gt = `${(d.title || 'Product').slice(0, 90)} — more photos`;
          g.addText(gt, textOpts(gt, { x: 0.45, y: 0.4, w: 12.43, h: 0.6, fontSize: 20, bold: true, color: C.ink }));
          const gw = (12.43 - 0.4) / 3, gh = (6.55 - 0.8) / 2;
          rest.forEach((im, i) => {
            const r = Math.floor(i / 3), c = i % 3;
            const box = { x: 0.45 + c * (gw + 0.2), y: 1.15 + r * (gh + 0.2), w: gw, h: gh };
            g.addShape(pptx.ShapeType.rect, { ...box, fill: { color: C.frame }, line: { color: C.frame, width: 0 } });
            g.addImage({ data: im.data, ...contain(im, { x: box.x + 0.1, y: box.y + 0.1, w: box.w - 0.2, h: box.h - 0.2 }) });
          });
        }
      });

      /* Summary: pieces and prices */
      if (state.deck.length >= 2) {
        const rowsPer = 11;
        for (let start = 0; start < state.deck.length; start += rowsPer) {
          const s = pptx.addSlide();
          s.background = { color: 'FFFFFF' };
          topRule(pptx, s);
          s.addText('Pieces and prices', { x: 0.6, y: 0.4, w: 12.1, h: 0.7, fontFace: FONT, fontSize: 28, bold: true, color: C.ink, margin: 0 });
          const hdr = { bold: true, color: 'FFFFFF', fill: { color: C.bottle }, fontFace: FONT, fontSize: 14 };
          const rows = [[
            { text: '#', options: { ...hdr, align: 'center' } }, { text: 'Piece', options: hdr }, { text: 'Store', options: hdr }, { text: 'Price', options: { ...hdr, align: 'right' } }
          ]];
          state.deck.slice(start, start + rowsPer).forEach((d, i) => {
            const cell = (text, o = {}) => ({ text: text || '—', options: { fontFace: FONT, fontSize: 13, color: C.ink, ...o } });
            const name = (d.title || '').slice(0, 90);
            rows.push([
              cell(String(start + i + 1), { align: 'center', color: C.ink2 }),
              cell(name, { ...(d.url ? { hyperlink: { url: d.url } } : {}), ...(hasArabic(name) ? { rtlMode: true, align: 'right' } : {}) }),
              cell(d.site, { color: C.ink2 }),
              cell(d.price, { bold: true, color: C.brass, align: 'right' })
            ]);
          });
          const tl = totalLine();
          if (tl && start + rowsPer >= state.deck.length) {
            const tot = { bold: true, color: C.bottle, fontFace: FONT, fontSize: 15, fill: { color: C.brassSoft } };
            rows.push([{ text: 'Estimated total', options: { ...tot, colspan: 3 } }, { text: tl, options: { ...tot, align: 'right' } }]);
          }
          s.addTable(rows, { x: 0.6, y: 1.3, w: 12.13, colW: [0.6, 6.33, 3.0, 2.2], border: { type: 'solid', pt: 0.75, color: C.line }, rowH: 0.42, valign: 'middle', margin: 0.08 });
        }
      }

      const missing = [...prepared.values()].filter(v => !v).length;
      prog.textContent = 'Saving the file…';
      await pptx.writeFile({ fileName: slug(title) + '.pptx' });
      prog.textContent = '';
      toast(missing ? `PowerPoint downloaded. ${plural(missing, 'photo')} blocked by the store left out.` : 'PowerPoint downloaded', 4500);
    } catch (e) {
      console.error('[FurnishDeck] pptx', e);
      prog.textContent = '';
      toast('Something went wrong while building the file. Check your connection and try again.', 4500);
    } finally {
      btn.disabled = !state.deck.length;
    }
  }

  /* ============ Browser button (bookmarklet) ============ */
  async function buildBookmarklet() {
    const link = $('#bmLink'), note = $('#bmNote');
    link.addEventListener('click', e => { e.preventDefault(); toast('Drag this tag to your bookmarks bar — clicking it here does nothing.', 3500); });
    try {
      const src = await (await fetch('assets/js/extractor.js', { cache: 'no-cache' })).text();
      const app = location.origin + location.pathname.replace(/index\.html$/, '');
      const code = '(function(){try{' + src +
        '\nvar d=farshExtract(document,document.documentElement.outerHTML,location.href,true);' +
        'var s=JSON.stringify(d),by=new TextEncoder().encode(s),bin="";for(var i=0;i<by.length;i++)bin+=String.fromCharCode(by[i]);' +
        'var u=' + JSON.stringify(app) + '+"#p="+btoa(bin).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");' +
        'var w=window.open(u,"_blank");if(!w)location.href=u;}catch(e){alert("FurnishDeck: "+e.message);}})();';
      link.href = 'javascript:' + encodeURIComponent(code);
    } catch {
      note.textContent = 'Not ready — open the site from its GitHub Pages link.';
    }
  }
  function readHash() {
    const m = location.hash.match(/^#p=([A-Za-z0-9_-]+)$/);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      let b = m[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      const bytes = Uint8Array.from(atob(b), c => c.charCodeAt(0));
      const data = JSON.parse(new TextDecoder().decode(bytes));
      if (!data || (!data.title && !(data.images || []).length)) { toast('No product found on that page. Open a single product page and try again.', 4500); return; }
      const card = addItem(makeItem(data, 'bookmarklet'));
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('Product received from the browser button');
    } catch (e) {
      console.warn('[FurnishDeck] hash', e);
      toast('The data from the browser button was incomplete. Click it again.');
    }
  }

  /* ============ Start ============ */
  function init() {
    state.items.forEach(it => results.append(cardEl(it)));
    refreshEmpty();
    renderDeck();
    readHash();
    window.addEventListener('hashchange', readHash);
    buildBookmarklet();

    const input = $('#urlInput');
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 220) + 'px'; };
    input.addEventListener('input', grow);
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#grabForm').requestSubmit(); } });
    $('#grabForm').addEventListener('submit', e => {
      e.preventDefault();
      const urls = parseUrls(input.value);
      if (!urls.length) { toast('Paste a product page link — it starts with https://'); input.focus(); return; }
      urls.forEach(grab);
      input.value = ''; grow();
      if (urls.length > 1) toast(`Fetching ${urls.length} products, one after another`);
    });

    $('#deckBtn').addEventListener('click', () => { renderDeck(); deckDlg.showModal(); });
    deckDlg.addEventListener('click', e => { if (e.target === deckDlg) deckDlg.close(); });
    const dt = $('#deckTitle'), dc = $('#deckClient');
    dt.value = localStorage.getItem(LS.title) || '';
    dc.value = localStorage.getItem(LS.client) || '';
    dt.addEventListener('input', () => localStorage.setItem(LS.title, dt.value));
    dc.addEventListener('input', () => localStorage.setItem(LS.client, dc.value));
    $('#exportBtn').addEventListener('click', exportPptx);
    $('#clearDeck').addEventListener('click', () => {
      if (!state.deck.length) return;
      state.deck = []; persistDeck(); renderDeck(); refreshAddBtns(); toast('Deck cleared');
    });

    const key = $('#jinaKey');
    key.value = localStorage.getItem(LS.key) || '';
    $('#saveKey').addEventListener('click', () => {
      const v = key.value.trim();
      if (v) localStorage.setItem(LS.key, v); else localStorage.removeItem(LS.key);
      toast(v ? 'Key saved' : 'Key removed');
    });
    $('#clearItems').addEventListener('click', () => {
      state.items = []; persistItems(); results.textContent = ''; refreshEmpty(); toast('All products cleared from this page');
    });
  }
  init();
})();
