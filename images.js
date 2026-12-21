/* PreisWächter – Produktsuche über Bildersuchmaschinen
   Sucht anhand des Produktnamens (nicht über die Produkt-URL). */
(() => {
  "use strict";

  const PROXIES = [
    url => "https://api.allorigins.win/raw?url=" + encodeURIComponent(url),
    url => "https://corsproxy.io/?" + encodeURIComponent(url),
    url => "https://r.jina.ai/http://" + url.replace(/^https?:\/\//i, "")
  ];
  const SEARCH_ENGINES = [
    query => "https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(query),
    query => "https://www.bing.com/images/search?q=" + encodeURIComponent(query)
  ];
  const MAX_PARALLEL = 2;
  const REQUEST_TIMEOUT = 16000;
  const IMAGE_TIMEOUT = 9000;
  const RETRY_AFTER_SUCCESS = 24 * 60 * 60 * 1000;
  const RETRY_AFTER_FAILURE = 10 * 60 * 1000;
  const queue = [];
  const queued = new Set();
  let active = 0;
  let onUpdate = () => {};

  function decode(value) {
    let result = String(value || "").replace(/&amp;/g, "&").replace(/\\u0026/g, "&").replace(/\\\\u0026/g, "&");
    for (let i = 0; i < 2; i++) {
      try { result = decodeURIComponent(result.replace(/\\\\x3d/gi, "=").replace(/\\\\x26/gi, "&")); } catch {}
    }
    return result;
  }

  function validImage(value) {
    if (typeof value !== "string") return null;
    const candidate = decode(value).trim().replace(/^['"]|['"]$/g, "");
    if (!candidate || /^(data|blob|javascript):/i.test(candidate)) return null;
    try {
      const parsed = new URL(candidate);
      if (!["http:", "https:"].includes(parsed.protocol)) return null;
      if (/\.svg(?:$|\?)/i.test(parsed.href)) return null;
      if (/logo|icon|avatar|sprite|placeholder|payment|badge|spinner|favicon/i.test(parsed.pathname)) return null;
      if (/google\.com|bing\.com|microsoft\.com/i.test(parsed.hostname)) return null;
      return parsed.href;
    } catch { return null; }
  }

  function score(url) {
    let points = 0;
    if (/product|artikel|pdp|item|media|image|\/p\//i.test(url)) points += 4;
    if (/\.(?:jpe?g|webp|png|avif)(?:[?#]|$)/i.test(url)) points += 3;
    if (/large|zoom|original|master|800|1000/i.test(url)) points += 2;
    if (/small|thumb|thumbnail|swatch|logo|icon/i.test(url)) points -= 5;
    if (/1x1|pixel|tracking/i.test(url)) points -= 10;
    return points;
  }

  function searchTerms(name) {
    return String(name || "").toLocaleLowerCase("de")
      .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
      .split(/[^a-z0-9]+/).filter(word => word.length >= 3 &&
        !["und","oder","mit","für","the","and","produkt","artikel","neu","set"].includes(word));
  }

  function extractCandidates(html, productName) {
    const terms = searchTerms(productName);
    const relevance = text => {
      const normalized = String(text || "").toLocaleLowerCase("de")
        .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "");
      const matches = terms.filter(term => normalized.includes(term));
      return matches.length;
    };
    const list = [];
    const seen = new Set();
    const add = (value, weight = 0, context = "") => {
      const url = validImage(value);
      if (!url || seen.has(url)) return;
      const matched = relevance(context + " " + url);
      // Do not accept anonymous image URLs: a result must carry product-name
      // evidence in its title, alt text, nearby text, or filename.
      if (terms.length && matched === 0) return;
      seen.add(url);
      list.push({ url, score: weight + score(url) + matched * 14 });
    };

    // Google Images places the original image URL in imgurl= parameters.
    const decoded = decode(html).replace(/\\\//g, "/").replace(/\u003d/g, "=").replace(/\u0026/g, "&");
    for (const match of decoded.matchAll(/[?&](?:imgurl|mediaurl|murl)=([^&"'<> \t\r\n]+)/gi)) {
      add(match[1], 24);
    }

    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("img").forEach(img => {
      const alt = (img.getAttribute("alt") || "").toLowerCase();
      const nearby = img.parentElement?.parentElement?.textContent || img.parentElement?.textContent || "";
      const context = [alt, img.getAttribute("title"), img.getAttribute("aria-label"), nearby.slice(0, 500)].join(" ");
      const matched = relevance(context);
      const weight = matched ? 10 + matched * 14 : 0;
      ["data-src","data-iurl","data-original","data-lazy-src","src"].forEach((attr, i) =>
        add(img.getAttribute(attr), weight + (i < 2 ? 3 : 0), context));
    });
    doc.querySelectorAll("a[href]").forEach(a => {
      const href = decode(a.getAttribute("href") || "");
      try {
        const u = new URL(href, "https://www.google.com");
        for (const key of ["imgurl","mediaurl","murl"]) {
          const value = u.searchParams.get(key);
          if (value) add(value, 24, a.textContent + " " + a.getAttribute("aria-label") + " " + a.getAttribute("title"));
        }
      } catch {}
    });

    // Search pages sometimes embed original image URLs in serialized JSON.
    const raw = decoded.match(/https?:\/\/[^"' \t\r\n<>]+?\.(?:jpg|jpeg|png|webp|avif)(?:\?[^"' \t\r\n<>]*)?/gi) || [];
    // URLs without matching result text are intentionally not trusted.
    raw.slice(0, 180).forEach(url => add(url, 2, ""));
    return list.sort((a,b) => b.score - a.score).map(x => x.url).slice(0, 100);
  }

  async function fetchText(url, proxyBuilder) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetch(proxyBuilder(url), {
        signal: controller.signal,
        headers: { "Accept": "text/html,application/xhtml+xml,text/plain,*/*" },
        cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const body = await response.text();
      if (!body || body.length < 80) throw new Error("Keine Suchergebnisse erhalten");
      return body;
    } finally { clearTimeout(timeout); }
  }

  function inspectImage(url) {
    return new Promise(resolve => {
      const img = new Image();
      let done = false;
      const finish = result => { if (done) return; done = true; clearTimeout(timer); img.onload = img.onerror = null; resolve(result); };
      const timer = setTimeout(() => finish(null), IMAGE_TIMEOUT);
      img.referrerPolicy = "no-referrer";
      img.onload = () => finish(img.naturalWidth > 100 && img.naturalHeight > 100
        ? { width: img.naturalWidth, height: img.naturalHeight } : null);
      img.onerror = () => finish(null);
      img.src = url;
    });
  }

  async function lookup(product) {
    const query = product.name.trim() + " Produktbild";
    const candidates = [];
    const errors = [];

    // Search image engines by product name; product.url is deliberately never requested.
    for (const makeSearchUrl of SEARCH_ENGINES) {
      const searchUrl = makeSearchUrl(query);
      let found = false;
      for (const proxy of PROXIES) {
        try {
          const html = await fetchText(searchUrl, proxy);
          extractCandidates(html, product.name).forEach(url => {
            if (!candidates.includes(url)) candidates.push(url);
          });
          found = true;
          if (candidates.length >= 12) break;
        } catch (error) { errors.push(error); }
      }
      if (found && candidates.length >= 12) break;
    }

    if (!candidates.length) {
      throw new Error(errors.length
        ? "Die Bildersuche konnte nicht erreicht werden. Bitte später erneut versuchen."
        : "Für diesen Produktnamen wurden keine Bildkandidaten gefunden.");
    }

    const tested = [];
    const pool = candidates.slice(0, 60);
    for (let offset = 0; offset < pool.length; offset += 8) {
      const batch = await Promise.all(pool.slice(offset, offset + 8).map(async url => {
        const info = await inspectImage(url);
        if (!info) return null;
        const pixels = info.width * info.height;
        const ratio = info.width / info.height;
        let quality = score(url);
        quality += Math.min(12, Math.log10(Math.max(1, pixels)) * 2);
        if (pixels >= 300000) quality += 5;
        if (pixels >= 900000) quality += 4;
        if (ratio > 0.55 && ratio < 1.8) quality += 3;
        if (ratio > 3 || ratio < 0.25) quality -= 8;
        if (info.width < 220 || info.height < 220) quality -= 8;
        if (/logo|icon|avatar|sprite|placeholder|payment|badge|spinner|banner/i.test(url)) quality -= 30;
        return { url, quality, pixels };
      }));
      tested.push(...batch.filter(Boolean));
    }
    const ranked = tested.sort((a,b) => b.quality - a.quality || b.pixels - a.pixels);
    if (ranked.length) return ranked[0].url;
    throw new Error("Die Bildersuche lieferte Treffer, aber keines der Bilder ließ sich laden.");
  }

  function update(product, patch) {
    Object.assign(product, patch);
    try { onUpdate(product); } catch (error) { console.error(error); }
  }

  function enqueue(product, force = false) {
    if (!product || !product.id || !product.name || queued.has(product.id)) return;
    if (!force && product.imageUrl) return;
    if (!force && product.imageCheckedAt) {
      const retryDelay = product.imageStatus === "not-found" ? RETRY_AFTER_FAILURE : RETRY_AFTER_SUCCESS;
      if (Date.now() - product.imageCheckedAt < retryDelay) return;
    }
    queued.add(product.id);
    queue.push({ product });
    processQueue();
  }

  function processQueue() {
    while (active < MAX_PARALLEL && queue.length) {
      const item = queue.shift();
      active++;
      run(item).finally(() => {
        active--;
        queued.delete(item.product.id);
        processQueue();
      });
    }
  }

  async function run({ product }) {
    update(product, { imageStatus: "searching", imageError: "" });
    try {
      const imageUrl = await lookup(product);
      update(product, { imageUrl, imageStatus: "found", imageCheckedAt: Date.now(), imageError: "" });
    } catch (error) {
      update(product, { imageUrl: "", imageStatus: "not-found", imageCheckedAt: Date.now(), imageError: String(error?.message || "Unbekannter Fehler").slice(0, 180) });
    }
  }

  function start(products, callback) {
    onUpdate = typeof callback === "function" ? callback : () => {};
    (Array.isArray(products) ? products : []).forEach(product => enqueue(product));
  }
  function search(product, callback) {
    if (typeof callback === "function") onUpdate = callback;
    if (!product) return;
    product.imageCheckedAt = 0;
    enqueue(product, true);
  }
  function setManual(product, url, callback) {
    if (typeof callback === "function") onUpdate = callback;
    let cleaned = String(url ?? "").trim().replace(/^<|>$/g, "").replace(/^["']|["']$/g, "").replace(/&amp;/g, "&");
    let parsed;
    try { parsed = new URL(cleaned); } catch {}
    if (!parsed || !["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error("Bitte füge eine vollständige Bildadresse mit https:// oder http:// ein.");
    }
    const imageUrl = parsed.href;
    update(product, { imageUrl, manualImageUrl: imageUrl, imageStatus: "manual", imageCheckedAt: Date.now(), imageError: "" });
  }

  window.ProductImages = { start, search, setManual };
})();
