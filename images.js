/* PreisWächter – robuste Produkbild-Suche
   Sucht mehrere Bildkandidaten über unabhängige Abrufwege und prüft,
   ob ein Bild tatsächlich geladen werden kann. */
(() => {
  "use strict";

  const PROXIES = [
    url => "https://api.allorigins.win/raw?url=" + encodeURIComponent(url),
    url => "https://corsproxy.io/?" + encodeURIComponent(url),
    url => "https://r.jina.ai/http://" + url.replace(/^https?:\/\//i, "")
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

  function validImage(value, pageUrl) {
    if (typeof value !== "string") return null;
    let candidate = value.trim().replace(/&amp;/g, "&").replace(/^['"]|['"]$/g, "");
    if (!candidate || /^(data|blob|javascript):/i.test(candidate)) return null;
    try {
      const parsed = new URL(candidate, pageUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) return null;
      if (/\.svg(?:$|\?)/i.test(parsed.href)) return null;
      if (/logo|icon|avatar|sprite|placeholder|payment|badge|spinner/i.test(parsed.pathname)) return null;
      return parsed.href;
    } catch { return null; }
  }

  function addCandidate(list, value, pageUrl, weight = 0) {
    const url = validImage(value, pageUrl);
    if (!url) return;
    const old = list.find(x => x.url === url);
    if (old) old.score = Math.max(old.score, weight + score(url));
    else list.push({ url, score: weight + score(url) });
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

  function collectJson(value, pageUrl, list, depth = 0) {
    if (depth > 12 || value == null) return;
    if (typeof value === "string") {
      if (/^https?:|^\//i.test(value)) addCandidate(list, value, pageUrl, 8);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(v => collectJson(v, pageUrl, list, depth + 1));
      return;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (/^(image|images|thumbnailurl|contenturl|primaryimageofpage)$/i.test(key)) {
          collectJson(child, pageUrl, list, 18);
        } else if (child && typeof child === "object") {
          collectJson(child, pageUrl, list, depth + 1);
        }
      }
    }
  }

  function extractImages(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const list = [];
    const meta = [
      ['meta[property="og:image"]', 25],
      ['meta[property="og:image:secure_url"]', 24],
      ['meta[name="twitter:image"]', 22],
      ['meta[name="twitter:image:src"]', 21],
      ['meta[itemprop="image"]', 24],
      ['link[rel="image_src"]', 20],
      ['meta[property="product:image"]', 24]
    ];
    meta.forEach(([selector, weight]) => doc.querySelectorAll(selector).forEach(n =>
      addCandidate(list, n.content || n.href, pageUrl, weight)));

    doc.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
      try { collectJson(JSON.parse(script.textContent), pageUrl, list); } catch {}
    });

    // Product galleries and lazy-loaded image attributes used by many large shops.
    const selectors = [
      '[itemprop="image"]', '[data-testid*="product"] img', '[data-testid*="gallery"] img',
      '[class*="product"] img', '[class*="gallery"] img', '[class*="carousel"] img',
      '[id*="product"] img', 'main img', 'article img', 'img'
    ];
    const seen = new Set();
    selectors.forEach((selector, index) => {
      doc.querySelectorAll(selector).forEach(node => {
        if (seen.has(node)) return;
        seen.add(node);
        const attrs = [
          "data-zoom-image", "data-large-image", "data-original", "data-full",
          "data-image", "data-src", "data-lazy-src", "data-original-src",
          "data-hi-res-src", "src", "content"
        ];
        const weight = (index === 0 ? 17 : index <= 2 ? 15 : index <= 5 ? 12 : index <= 7 ? 8 : index === 8 ? 5 : 0);
        attrs.forEach((attr, attrIndex) => {
          const value = node.getAttribute(attr);
          if (value) addCandidate(list, value, pageUrl, weight + (attrIndex < 4 ? 4 : 0));
        });
        ["srcset", "data-srcset", "data-lazy-srcset"].forEach(attr => {
          const srcset = node.getAttribute(attr) || "";
          srcset.split(",").forEach(entry => {
            const parts = entry.trim().split(/\s+/);
            if (parts[0]) {
              const width = parseInt(parts[1], 10) || 0;
              addCandidate(list, parts[0], pageUrl, weight + Math.min(12, width / 160));
            }
          });
        });
        const alt = (node.getAttribute("alt") || "").toLowerCase();
        if (/product|produkt|artikel|shoe|schuh|front|ansicht/i.test(alt)) {
          const src = node.getAttribute("src") || node.getAttribute("data-src");
          if (src) addCandidate(list, src, pageUrl, 8);
        }
      });
    });

    // CSS background images often contain the actual product gallery pictures.
    doc.querySelectorAll("[style*='background']").forEach(node => {
      const style = node.getAttribute("style") || "";
      for (const match of style.matchAll(/url\((?:["']?)(.*?)(?:["']?)\)/gi)) {
        addCandidate(list, match[1], pageUrl, 7);
      }
    });

    // Some shops keep gallery URLs in inline scripts or serialized page state.
    const normalizedHtml = html.replace(/\\\//g, "/");
    const rawMatches = normalizedHtml.match(/https?:\/\/[^"' \t\r\n<>]+?\.(?:jpg|jpeg|png|webp|avif)(?:\?[^"' \t\r\n<>]*)?/gi) || [];
    rawMatches.slice(0, 250).forEach(url => addCandidate(list, url, pageUrl, 2));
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
      if (!body || body.length < 80) throw new Error("Leere Produktseite");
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
      img.onload = () => finish(img.naturalWidth > 80 && img.naturalHeight > 80
        ? { width: img.naturalWidth, height: img.naturalHeight } : null);
      img.onerror = () => finish(null);
      img.src = url;
    });
  }

  async function lookup(product) {
    const candidates = [];
    const failures = [];
    // Read every independent page representation; do not stop after the first few images.
    for (const proxy of PROXIES) {
      try {
        const html = await fetchText(product.url, proxy);
        extractImages(html, product.url).forEach(url => {
          if (!candidates.includes(url)) candidates.push(url);
        });
      } catch (error) { failures.push(error); }
    }

    if (!candidates.length) {
      throw new Error(failures.length
        ? "Produktseite konnte über die verfügbaren Abrufwege nicht gelesen werden."
        : "Auf der Produktseite wurden keine Bildadressen gefunden.");
    }

    // Test a broad set and rank by resolution plus product-image signals instead of
    // accepting whichever URL happens to load first.
    const tested = [];
    const pool = candidates.slice(0, 70);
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
        if (info.width < 180 || info.height < 180) quality -= 8;
        if (/logo|icon|avatar|sprite|placeholder|payment|badge|spinner|banner/i.test(url)) quality -= 30;
        return { url, quality, pixels };
      }));
      tested.push(...batch.filter(Boolean));
    }
    const ranked = tested.sort((a,b) => b.quality - a.quality || b.pixels - a.pixels);
    if (ranked.length) return ranked[0].url;
    throw new Error("Die Produktseite wurde durchsucht, aber keines der gefundenen Bilder ließ sich laden.");
  }

  function update(product, patch) {
    Object.assign(product, patch);
    try { onUpdate(product); } catch (error) { console.error(error); }
  }

  function enqueue(product, force = false) {
    if (!product || !product.id || !product.url || queued.has(product.id)) return;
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
    // Manuelle URLs werden bewusst weniger streng geprüft als automatisch gefundene
    // Kandidaten: auch SVGs, CDN-URLs ohne Dateiendung und Query-Parameter sind erlaubt.
    let cleaned = String(url ?? "").trim()
      .replace(/^<|>$/g, "")
      .replace(/^["']|["']$/g, "")
      .replace(/&amp;/g, "&");
    let parsed;
    try { parsed = new URL(cleaned, product?.url); } catch {}
    if (!parsed || !["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error("Bitte füge eine vollständige Bildadresse mit https:// oder http:// ein.");
    }
    const imageUrl = parsed.href;
    update(product, {
      imageUrl,
      manualImageUrl: imageUrl,
      imageStatus: "manual",
      imageCheckedAt: Date.now(),
      imageError: ""
    });
  }

  window.ProductImages = { start, search, setManual };
})();