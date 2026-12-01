/*
  FurnishDeck - product extractor.
  The same file runs in two places:
   1) inside the site, on HTML fetched through a reader proxy (live = false)
   2) inside the browser button (bookmarklet), on the open product page (live = true)
  Rules for this file: no single-line comments and end every statement with a semicolon,
  so it keeps working when packed into a bookmarklet.
*/
function farshExtract(doc, html, pageUrl, live, shopifyJson) {
  var out = {
    v: 1, url: pageUrl, site: '', title: '', price: '', priceValue: null, currency: '',
    description: '', specs: [], images: [], extraImages: [], brand: '', sku: '',
    shopify: false, sources: []
  };
  var base = null;
  try { base = new URL(pageUrl); } catch (e) { base = null; }
  out.site = base ? base.hostname.replace(/^www\./, '') : '';
  html = html || '';

  var JUNK = /(logo|icon|sprite|favicon|avatar|placeholder|loader|loading|spinner|badge|flag|payment|visa|master-?card|paypal|social|facebook|twitter|instagram|whatsapp|tiktok|youtube|pinterest|snapchat|linkedin|rating|stars?[-_.]|arrow|chevron|close|cart|basket|search|blank|pixel|tracking|1x1|transparent|emoji|app-?store|google-?play|qr-?code|captcha|newsletter|delivery-|shipping-|truck|warranty-icon|trustpilot)/i;
  var GALLERY = /(gallery|product[-_]?(image|img|media|photo|slider|carousel|thumb|zoom)|pdp|main[-_]?(image|img)|zoom|swiper|slick|carousel|fotorama|lightbox|media-gallery|image-gallery|imageblock|altimages|landingimage)/i;

  function clean(s) {
    if (s == null) return '';
    return String(s).replace(/ /g, ' ').replace(/[ \t\r\f\v]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function decodeEntities(s) {
    var map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', times: '×', deg: '°', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (m, g) {
      if (g.charAt(0) === '#') {
        var n = g.charAt(1).toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
        try { return String.fromCodePoint(n); } catch (e) { return m; }
      }
      var k = g.toLowerCase();
      return map.hasOwnProperty(k) ? map[k] : m;
    });
  }
  function stripHtml(s) {
    if (s == null) return '';
    s = String(s);
    s = s.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ');
    s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '\n• ').replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|table)>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');
    return clean(decodeEntities(s));
  }
  function abs(u) {
    if (!u) return '';
    u = String(u).trim().replace(/\\\//g, '/').replace(/\\u002[fF]/g, '/').replace(/&amp;/g, '&');
    if (/^data:|^blob:|^javascript:/i.test(u)) return '';
    if (u.indexOf('//') === 0) u = 'https:' + u;
    try {
      var x = new URL(u, pageUrl);
      if (x.protocol !== 'http:' && x.protocol !== 'https:') return '';
      return x.href;
    } catch (e) { return ''; }
  }
  function upgrade(u) {
    if (!u) return '';
    var x;
    try { x = new URL(u); } catch (e) { return u; }
    var h = x.hostname, p = x.pathname;
    if (/shopify|\/cdn\/shop\//i.test(h + p)) {
      p = p.replace(/_(\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large|grande|original|master)(_crop_[a-z]+)?(@\dx)?(?=\.[a-z]{3,4}$)/i, '');
      x.searchParams.delete('width'); x.searchParams.delete('height'); x.searchParams.delete('crop');
    }
    if (/media-amazon\.com|images-amazon\.com|ssl-images-amazon/i.test(h)) {
      p = p.replace(/\._[^\/]*_\.(jpe?g|png|webp)$/i, '.$1');
    }
    if (/ikea\.com/i.test(h)) {
      p = p.replace(/_s\d\.(jpe?g|png|webp|avif)$/i, '_s5.$1');
      x.searchParams.delete('f');
    }
    if (/\/media\/catalog\/product\/cache\/[^\/]+\//i.test(p)) {
      p = p.replace(/\/cache\/[^\/]+\//i, '/');
    }
    if (/\/wp-content\/uploads\//i.test(p)) {
      p = p.replace(/-\d{2,4}x\d{2,4}(?=\.(jpe?g|png|webp)$)/i, '').replace(/-scaled(?=\.(jpe?g|png|webp)$)/i, '');
    }
    if (/nooncdn\.com/i.test(h)) {
      x.searchParams.delete('width');
    }
    if (/\/image\/upload\//.test(p) && /cloudinary/i.test(h + p)) {
      /* Every size of a Cloudinary image becomes one large version of the same file. */
      p = p.replace(/\/image\/upload\/(?:[^\/]+\/)*?(v\d+\/)/, '/image/upload/c_limit,w_2400/$1');
      x.searchParams.delete('_a');
    }
    ['w', 'width', 'h', 'height', 'resize', 'imwidth', 'im_w', 'size', 'sw', 'sh'].forEach(function (k) {
      var val = x.searchParams.get(k);
      if (val != null && /^\d+(x\d+)?$/.test(val)) x.searchParams.delete(k);
    });
    x.pathname = p;
    return x.href;
  }
  function isJunk(u) {
    if (!u) return true;
    var path;
    try { path = new URL(u).pathname; } catch (e) { return true; }
    if (/\.(svg|gif|ico)(\?|$)/i.test(path)) return true;
    if (JUNK.test(path.split('/').slice(-2).join('/'))) return true;
    return false;
  }
  function keyOf(u) {
    try {
      var x = new URL(u);
      /* Same file with or without an extension (".png" vs none on Cloudinary) is one image. */
      var hasExt = /\.[a-z]{3,4}$/i.test(x.pathname);
      var base = (x.hostname + x.pathname.replace(/\.[a-z]{3,4}$/i, '')).toLowerCase();
      return hasExt || !x.search ? base : base + x.search.toLowerCase();
    } catch (e) { return u; }
  }
  var seen = {};
  function addImg(list, u, src) {
    u = upgrade(abs(u));
    if (!u || isJunk(u)) return;
    var k = keyOf(u);
    if (seen[k]) return;
    seen[k] = 1;
    list.push(u);
    if (src && out.sources.indexOf(src) < 0) out.sources.push(src);
  }
  function bestFromSrcset(ss) {
    if (!ss) return '';
    var best = '', bw = -1;
    String(ss).split(/,\s+(?=\S)/).forEach(function (part) {
      var bits = part.trim().split(/\s+/);
      var w = bits[1] ? parseFloat(bits[1]) : 1;
      if (bits[1] && /x$/i.test(bits[1])) w = w * 1000;
      if (w > bw) { bw = w; best = bits[0]; }
    });
    return best;
  }
  function q(sel) { try { return doc.querySelector(sel); } catch (e) { return null; } }
  function qa(sel) { try { return Array.prototype.slice.call(doc.querySelectorAll(sel)); } catch (e) { return []; } }
  function meta(name) {
    var el = q('meta[property="' + name + '"]') || q('meta[name="' + name + '"]') || q('meta[itemprop="' + name + '"]');
    return el ? clean(el.getAttribute('content') || '') : '';
  }
  function textOf(el) {
    if (!el) return '';
    if (live && typeof el.innerText === 'string') return clean(el.innerText);
    var c = el.cloneNode(true);
    Array.prototype.slice.call(c.querySelectorAll('script,style,noscript,svg,button')).forEach(function (n) { n.parentNode.removeChild(n); });
    return clean(c.textContent || '');
  }
  /*
    A class or id marks a junk area only when the keyword is the first or last part of a short name,
    e.g. "footer", "site-footer", "related-products", "product-recommendations".
    Long utility classes such as "margin-top-with-desktop-and-mobile-navbar-height" are ignored.
  */
  var JUNK_WORD = /^(footer|header|navbar|nav|menu|megamenu|breadcrumbs?|related|recommend\w*|similar|upsells?|crosssells?|recently|newsletter|cookies?|reviews?)$/;
  function junkToken(tok) {
    var parts = tok.split(/[-_]+/).filter(Boolean);
    if (!parts.length || parts.length > 3) return false;
    var a = parts[0], z = parts[parts.length - 1];
    if (z === 'header' && /product|pdp|item/.test(tok)) return false;
    return JUNK_WORD.test(a) || JUNK_WORD.test(z) || /^cross-?sell/.test(tok) || /^(you-may|also-bought)/.test(tok);
  }
  function insideJunkArea(el) {
    var n = el, depth = 0;
    while (n && n.nodeType === 1 && depth < 25) {
      var tag = n.tagName;
      if (tag === 'FOOTER' || tag === 'NAV' || tag === 'HEADER') {
        var inMain = n.closest ? n.closest('main, article, [role="main"]') : null;
        if (!inMain) return true;
      }
      var toks = ((n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '')).toLowerCase().split(/\s+/);
      for (var ti = 0; ti < toks.length; ti++) if (toks[ti] && junkToken(toks[ti])) return true;
      n = n.parentNode; depth++;
    }
    return false;
  }
  function inGallery(el) {
    var n = el, depth = 0;
    while (n && n.nodeType === 1 && depth < 8) {
      var cid = ((n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '') + ' ' + (n.getAttribute && (n.getAttribute('data-testid') || n.getAttribute('aria-label') || '') || ''));
      if (GALLERY.test(cid)) return true;
      n = n.parentNode; depth++;
    }
    return false;
  }
  var specKeys = {};
  function addSpec(k, v) {
    k = clean(stripHtml(k)).replace(/[:：]\s*$/, '');
    k = k.charAt(0).toUpperCase() + k.slice(1);
    v = clean(stripHtml(v));
    if (!k || !v || k.length > 60 || v.length > 400 || k === v) return;
    var kk = k.toLowerCase();
    if (specKeys[kk]) return;
    specKeys[kk] = 1;
    if (out.specs.length < 40) out.specs.push({ k: k, v: v });
  }
  function qv(v) {
    if (v == null) return '';
    if (typeof v === 'object') {
      if (Array.isArray(v)) return v.map(qv).filter(Boolean).join(', ');
      var val = v.value != null ? v.value : (v.name || '');
      var unit = v.unitText || v.unitCode || '';
      unit = ({ CMT: 'cm', MMT: 'mm', MTR: 'm', KGM: 'kg', GRM: 'g', INH: 'in' })[unit] || unit;
      return clean(val + (unit ? ' ' + unit : ''));
    }
    return clean(String(v));
  }

  /* ---------- 1) JSON-LD ---------- */
  var products = [];
  function walk(o, depth) {
    if (!o || typeof o !== 'object' || depth > 6) return;
    if (Array.isArray(o)) { for (var i = 0; i < o.length; i++) walk(o[i], depth + 1); return; }
    var t = [].concat(o['@type'] || []).join(' ');
    if (/(^|\s)(Product|ProductGroup|IndividualProduct|ProductModel)(\s|$)/i.test(t)) products.push(o);
    if (o['@graph']) walk(o['@graph'], depth + 1);
    if (o.mainEntity) walk(o.mainEntity, depth + 1);
    if (o.mainEntityOfPage && typeof o.mainEntityOfPage === 'object') walk(o.mainEntityOfPage, depth + 1);
  }
  qa('script[type="application/ld+json"]').forEach(function (s) {
    var raw = (s.textContent || '').trim();
    if (!raw) return;
    try { walk(JSON.parse(raw), 0); } catch (e) {
      try { walk(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, ' ')), 0); } catch (e2) { }
    }
  });
  var ld = null;
  if (products.length) {
    ld = products[0];
    for (var pi = 0; pi < products.length; pi++) {
      if (products[pi].offers || products[pi].hasVariant) { ld = products[pi]; break; }
    }
    out.sources.push('json-ld');
  }
  var primary = [];
  var extra = [];
  function ldImages(img) {
    if (!img) return;
    if (Array.isArray(img)) { img.forEach(ldImages); return; }
    if (typeof img === 'string') { addImg(primary, img, 'json-ld'); return; }
    if (typeof img === 'object') addImg(primary, img.contentUrl || img.url || img.thumbnailUrl || '', 'json-ld');
  }
  function ldOffer(of) {
    if (!of) return null;
    if (Array.isArray(of)) { for (var i = 0; i < of.length; i++) { var r = ldOffer(of[i]); if (r) return r; } return null; }
    var price = of.price != null ? of.price : (of.lowPrice != null ? of.lowPrice : null);
    var cur = of.priceCurrency || '';
    if (price == null && of.priceSpecification) {
      var ps = [].concat(of.priceSpecification)[0] || {};
      price = ps.price; cur = cur || ps.priceCurrency || '';
    }
    if (price == null && of.offers) return ldOffer(of.offers);
    if (price == null) return null;
    return { price: price, currency: cur };
  }
  if (ld) {
    out.title = clean(stripHtml(ld.name || ''));
    out.description = stripHtml(ld.description || '');
    ldImages(ld.image);
    if (ld.hasVariant) [].concat(ld.hasVariant).slice(0, 30).forEach(function (vr) { if (vr) ldImages(vr.image); });
    var off = ldOffer(ld.offers) || (ld.hasVariant ? ldOffer([].concat(ld.hasVariant).map(function (x) { return x && x.offers; }).filter(Boolean)) : null);
    if (off) {
      var pv = parseFloat(String(off.price).replace(/[^\d.]/g, ''));
      if (!isNaN(pv)) out.priceValue = pv;
      out.currency = String(off.currency || '').toUpperCase();
    }
    var b = ld.brand;
    out.brand = clean(b && typeof b === 'object' ? (b.name || '') : (b || ''));
    out.sku = clean(ld.sku || ld.mpn || ld.productID || '');
    var map = [['brand', 'Brand'], ['color', 'Color'], ['material', 'Material'], ['width', 'Width'], ['depth', 'Depth'], ['height', 'Height'], ['weight', 'Weight'], ['size', 'Size'], ['model', 'Model'], ['pattern', 'Pattern'], ['category', 'Category']];
    map.forEach(function (m) {
      var val = m[0] === 'brand' ? out.brand : qv(ld[m[0]]);
      if (val && typeof val === 'string' && !/^https?:/.test(val)) addSpec(m[1], val);
    });
    [].concat(ld.additionalProperty || []).forEach(function (ap) {
      if (ap && ap.name) addSpec(ap.name, qv(ap.value != null ? ap : ap.value) || qv(ap.value));
    });
    if (out.sku) addSpec('SKU', out.sku);
  }

  /* ---------- 2) Shopify ---------- */
  var path = base ? base.pathname : '';
  var looksShopify = /cdn\.shopify\.com|\/cdn\/shop\/|Shopify\.(theme|shop)/.test(html);
  if (looksShopify && /\/products\/[^\/?#]+/.test(path)) {
    out.shopify = true;
    var sj = shopifyJson || null;
    if (!sj && live) {
      try {
        var xhr = new XMLHttpRequest();
        var jsPath = path.replace(/\/$/, '').match(/^.*\/products\/[^\/?#]+/)[0] + '.js';
        xhr.open('GET', jsPath, false);
        xhr.send(null);
        if (xhr.status === 200) sj = JSON.parse(xhr.responseText);
      } catch (e) { sj = null; }
    }
    if (sj && sj.title) {
      out.sources.push('shopify');
      if (!out.title) out.title = clean(sj.title);
      var sd = stripHtml(sj.description || '');
      if (sd && sd.length > out.description.length) out.description = sd;
      var simgs = [];
      [].concat(sj.images || []).forEach(function (u) { simgs.push(typeof u === 'string' ? u : (u && (u.src || u.url))); });
      [].concat(sj.media || []).forEach(function (m) { if (m && m.media_type === 'image') simgs.push(m.src); });
      simgs.forEach(function (u) { addImg(primary, u, 'shopify'); });
      if (sj.price != null && out.priceValue == null) out.priceValue = Number(sj.price) / 100;
      if (sj.vendor && !out.brand) { out.brand = clean(sj.vendor); addSpec('Brand', out.brand); }
      if (sj.options && sj.options.length) {
        sj.options.forEach(function (o) {
          if (o && o.name && o.values && !/^title$/i.test(o.name)) addSpec(o.name, [].concat(o.values).join(', '));
        });
      }
    }
    var cm = html.match(/Shopify\.currency\s*=\s*\{[^}]*"active"\s*:\s*"([A-Z]{3})"/);
    if (cm && !out.currency) out.currency = cm[1];
  }

  /* ---------- 3) Amazon ---------- */
  if (/(^|\.)amazon\./i.test(out.site)) {
    out.sources.push('amazon');
    var at = q('#productTitle');
    if (at) out.title = textOf(at) || out.title;
    var ap = q('#corePrice_feature_div .a-offscreen') || q('#corePriceDisplay_desktop_feature_div .a-offscreen') || q('#apex_desktop .a-offscreen') || q('.a-price .a-offscreen') || q('#priceblock_ourprice');
    if (ap && out.priceValue == null) {
      var atx = textOf(ap);
      var an = parseFloat(atx.replace(/[^\d.]/g, ''));
      if (!isNaN(an)) out.priceValue = an;
      var ac = atx.match(/[A-Z]{3}/);
      if (ac) out.currency = ac[0];
    }
    var re = /"hiRes"\s*:\s*"(https:[^"]+)"/g, mm;
    while ((mm = re.exec(html))) addImg(primary, mm[1], 'amazon');
    re = /"large"\s*:\s*"(https:[^"]+)"/g;
    while ((mm = re.exec(html))) addImg(primary, mm[1], 'amazon');
    var li = q('#landingImage') || q('#imgBlkFront');
    if (li) {
      try {
        var dyn = JSON.parse(li.getAttribute('data-a-dynamic-image') || '{}');
        Object.keys(dyn).forEach(function (u) { addImg(primary, u, 'amazon'); });
      } catch (e) { }
      addImg(primary, li.getAttribute('data-old-hires') || '', 'amazon');
    }
    var bullets = qa('#feature-bullets li').map(textOf).filter(function (s) { return s && s.length > 2; });
    if (bullets.length) out.description = '• ' + bullets.join('\n• ');
    qa('#productOverview_feature_div tr, #productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr, #technicalSpecifications_section_1 tr').forEach(function (tr) {
      var c = tr.querySelectorAll('th,td');
      if (c.length === 2) addSpec(textOf(c[0]), textOf(c[1]));
    });
    qa('#detailBullets_feature_div li').forEach(function (l) {
      var t = textOf(l).replace(/[‎‏]/g, '');
      var m2 = t.match(/^([^:]{2,50})\s*:\s*(.+)$/);
      if (m2) addSpec(m2[1], m2[2]);
    });
  }

  /* ---------- 4) Meta / microdata ---------- */
  if (!out.title) {
    var ip = q('[itemtype*="schema.org/Product"] [itemprop="name"]');
    out.title = (ip && (ip.getAttribute('content') || textOf(ip))) || '';
  }
  if (!out.title) out.title = meta('og:title') || meta('twitter:title');
  if (!out.title) { var h1 = q('h1'); out.title = h1 ? textOf(h1) : ''; }
  if (!out.title) { var tt = q('title'); out.title = tt ? clean(tt.textContent) : ''; }
  out.title = out.title.replace(/\s*[|\-–—]\s*[^|\-–—]{2,40}$/, function (m) {
    return out.site && m.toLowerCase().indexOf(out.site.split('.')[0].toLowerCase()) > -1 ? '' : m;
  }).trim();

  if (out.priceValue == null) {
    var mp = meta('product:price:amount') || meta('og:price:amount') || meta('price');
    var ipp = q('[itemprop="price"]');
    var pt = mp || (ipp && (ipp.getAttribute('content') || textOf(ipp))) || '';
    var pn = parseFloat(String(pt).replace(/,/g, '').replace(/[^\d.]/g, ''));
    if (!isNaN(pn) && pn > 0) out.priceValue = pn;
    out.currency = out.currency || (meta('product:price:currency') || meta('og:price:currency') || meta('priceCurrency') || '').toUpperCase();
    if (!out.currency) { var ic = q('[itemprop="priceCurrency"]'); if (ic) out.currency = (ic.getAttribute('content') || '').toUpperCase(); }
  }
  if (out.priceValue == null) {
    var cands = qa('[class*="price" i], [id*="price" i], [data-testid*="price" i]').slice(0, 40);
    for (var ci = 0; ci < cands.length; ci++) {
      if (insideJunkArea(cands[ci])) continue;
      var ctext = textOf(cands[ci]);
      if (!ctext || ctext.length > 40) continue;
      var cnum = ctext.replace(/,/g, '').match(/\d+(\.\d+)?/);
      if (cnum && parseFloat(cnum[0]) > 0) {
        out.priceValue = parseFloat(cnum[0]);
        if (!out.currency) {
          if (/EGP|ج\.?\s?م|جنيه|L\.?E/i.test(ctext)) out.currency = 'EGP';
          else if (/SAR|ر\.?\s?س|ريال/i.test(ctext)) out.currency = 'SAR';
          else if (/AED|د\.?\s?إ|درهم/i.test(ctext)) out.currency = 'AED';
          else if (/\$|USD/.test(ctext)) out.currency = 'USD';
        }
        out.sources.push('price-guess');
        break;
      }
    }
  }
  if (out.priceValue != null) {
    out.price = Number(out.priceValue).toLocaleString('en-US', { maximumFractionDigits: 2 }) + (out.currency ? ' ' + out.currency : '');
  }

  if (!out.description) out.description = stripHtml(meta('og:description') || meta('description') || meta('twitter:description'));
  var descEl = q('[itemprop="description"]') || q('#description') || q('#product-description') || q('.product-description') || q('[class*="product-description" i]') || q('[class*="product__description" i]') || q('[data-testid*="description" i]');
  if (descEl && !insideJunkArea(descEl)) {
    var dt = textOf(descEl);
    if (dt && dt.length > out.description.length && dt.length < 4000) out.description = dt;
  }
  if (out.description.length > 3000) out.description = out.description.slice(0, 3000) + '…';

  qa('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"]').forEach(function (m) {
    addImg(primary, m.getAttribute('content'), 'meta');
  });
  qa('[itemprop="image"]').forEach(function (el) {
    addImg(primary, el.getAttribute('content') || el.getAttribute('src') || el.getAttribute('href'), 'microdata');
  });

  /* ---------- 5) Page images ---------- */
  var ATTRS = ['data-zoom-image', 'data-large-image', 'data-large_image', 'data-zoom', 'data-full', 'data-hires', 'data-original', 'data-lazy-src', 'data-src', 'data-image', 'src'];
  qa('img, picture source').forEach(function (el) {
    if (insideJunkArea(el)) return;
    var list = inGallery(el) ? primary : extra;
    if (live && el.tagName === 'IMG' && el.naturalWidth && el.naturalWidth < 140 && !inGallery(el)) return;
    if (!live && el.tagName === 'IMG') {
      var wa = parseInt(el.getAttribute('width') || '0', 10);
      if (wa && wa < 120 && list === extra) return;
    }
    var ss = bestFromSrcset(el.getAttribute('data-srcset') || el.getAttribute('srcset'));
    if (ss) addImg(list, ss, 'page');
    for (var ai = 0; ai < ATTRS.length; ai++) {
      var av = el.getAttribute(ATTRS[ai]);
      if (av && !/^data:/.test(av)) { addImg(list, av, 'page'); break; }
    }
    if (live && el.currentSrc) addImg(list, el.currentSrc, 'page');
  });
  qa('a[href]').forEach(function (a) {
    var hr = a.getAttribute('href') || '';
    if (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(hr) && !insideJunkArea(a)) addImg(inGallery(a) ? primary : extra, hr, 'page');
  });
  if (primary.length + extra.length < 4) {
    var rx = /https?:(?:\\?\/){2}[^"'\s<>()\\]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'\s<>()\\]*)?/gi, rm, cnt = 0;
    var hh = html.replace(/\\u002[fF]/g, '/');
    while ((rm = rx.exec(hh)) && cnt < 200) { cnt++; addImg(extra, rm[0], 'html-scan'); }
  }

  /* ---------- 6) Spec tables ---------- */
  qa('table').slice(0, 12).forEach(function (t) {
    if (insideJunkArea(t)) return;
    Array.prototype.slice.call(t.querySelectorAll('tr')).slice(0, 40).forEach(function (tr) {
      var c = tr.querySelectorAll('th,td');
      if (c.length === 2) addSpec(textOf(c[0]), textOf(c[1]));
    });
  });
  qa('dl').slice(0, 10).forEach(function (dl) {
    if (insideJunkArea(dl)) return;
    var dts = dl.querySelectorAll('dt');
    for (var i = 0; i < dts.length && i < 30; i++) {
      var dd = dts[i].nextElementSibling;
      if (dd && dd.tagName === 'DD') addSpec(textOf(dts[i]), textOf(dd));
    }
  });
  qa('[class*="spec" i] li, [class*="dimension" i] li, [class*="attribute" i] li, [class*="feature" i] li, [id*="spec" i] li, [class*="detail" i] li').slice(0, 60).forEach(function (l) {
    if (insideJunkArea(l)) return;
    var t = textOf(l);
    var m3 = t.match(/^([^:\n]{2,40})\s*[:：]\s*([^\n]{1,200})$/);
    if (m3) addSpec(m3[1], m3[2]);
  });

  out.images = primary.slice(0, 40);
  out.extraImages = extra.slice(0, 40);
  if (out.images.length === 0 && out.extraImages.length) {
    out.images = out.extraImages.slice(0, 8);
    out.extraImages = out.extraImages.slice(8);
  }
  out.title = out.title.slice(0, 200);
  return out;
}
/*
  True when the page is a bot check / security checkpoint instead of the product,
  e.g. Vercel Security Checkpoint, Cloudflare "Just a moment", Amazon robot check, DataDome, PerimeterX, Incapsula.
*/
function farshIsBlockedPage(html, title) {
  var head = String(html || '').slice(0, 40000);
  var t = String(title || '');
  var m = head.match(/<title[^>]*>([^<]*)<\/title>/i);
  if (m) t = t + ' ' + m[1];
  if (/security checkpoint|just a moment|attention required|access denied|are you a robot|robot check|verify you are human|checking your browser|pardon our interruption|request unsuccessful|ddos protection|captcha/i.test(t)) return true;
  if (String(html || '').length < 80000 && /vercel-challenge|_vercel\/security|cf-chl-|challenge-platform|px-captcha|captcha-delivery\.com|_Incapsula_Resource|geo\.captcha|Please enable JS and disable any ad blocker/i.test(head)) return true;
  return false;
}
if (typeof window !== 'undefined') { window.farshExtract = farshExtract; window.farshIsBlockedPage = farshIsBlockedPage; }
