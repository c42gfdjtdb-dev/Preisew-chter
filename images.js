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
  const RETRY_AFTER = 24 * 60 * 60 * 1000;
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
      ['meta[property="og:image"]', 30],
      ['meta[property="og:image:secure_url"]', 29],
      ['meta[name="twitter:image"]', 26],
      ['meta[name="twitter:image:src"]', 25],
      ['meta[itemprop="image"]', 24],
      ['link[rel="image_src"]', 22],
      ['meta[property="product:image"]', 22]
    ];
    meta.forEach(([selector, weight]) => doc.querySelectorAll(selector).forEach(n =>
      addCandidate(list, n.content || n.href, pageUrl, weight)));

    doc.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
      try { collectJson(JSON.parse(script.textContent), pageUrl, list); } catch {}
    });

    const selectors = [
      '[itemprop="image"]', '[data-testid*="product"] img', '[class*="product"] img',
      '[id*="product"] img', 'main img', 'article img', 'img'
    ];
    const seen = new Set();
    selectors.forEach((selector, index) => {
      doc.querySelectorAll(selector).forEach(node => {
        if (seen.has(node)) return;
        seen.add(node);
        const srcset = node.getAttribute("srcset") || node.getAttribute("data-srcset") || "";
        const bestSet = srcset.split(",").map(x => x.trim().split(/\s+/))
          .map(parts => ({ url: parts[0], width: parseInt(parts[1], 10) || 0 }))
          .sort((a,b) => b.width - a.width)[0]?.url;
        const raw = node.getAttribute("data-zoom-image") ||
          node.getAttribute("data-large-image") ||
          node.getAttribute("data-original") ||
          node.getAttribute("data-src") ||
          bestSet ||
          node.getAttribute("src") ||
          node.getAttribute("content");
        const alt = (node.getAttribute("alt") || "").toLowerCase();
        const weight = (index === 0 ? 13 : index === 1 ? 10 : index === 2 ? 8 : index === 3 ? 7 : index === 4 ? 5 : 0) +
          (/product|produkt|artikel|shoe|schuh/i.test(alt) ? 5 : 0);
        addCandidate(list, raw, pageUrl, weight);
      });
    });

    // Manche Shops hinterlegen Bilder nur in HTML-Attributen oder Inline-JSON.
    const rawMatches = html.match(/https?:\\?\/\\?\/[^"'\\s<>]+?\.(?:jpg|jpeg|png|webp|avif)(?:\?[^"'\\s<>]*)?/gi) || [];
    rawMatches.slice(0, 100).forEach(url => addCandidate(list, url.replace(/\\\//g, "/"), pageUrl, 1));
    return list.sort((a,b) => b.score - a.score).map(x => x.url).slice(0, 35);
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

  function imageLoads(url) {
    return new Promise(resolve => {
      const img = new Image();
      let done = false;
      const finish = ok => { if (done) return; done = true; clearTimeout(timer); img.onload = img.onerror = null; resolve(ok); };
      const timer = setTimeout(() => finish(false), IMAGE_TIMEOUT);
      img.referrerPolicy = "no-referrer";
      img.onload = () => finish(img.naturalWidth > 40 && img.naturalHeight > 40);
      img.onerror = () => finish(false);
      img.src = url;
    });
  }

  async function lookup(product) {
    let lastError = null;
    const candidates = [];
    for (const proxy of PROXIES) {
      try {
        const html = await fetchText(product.url, proxy);
        extractImages(html, product.url).forEach(url => {
          if (!candidates.includes(url)) candidates.push(url);
        });
        // Sobald valide Produktbilder gefunden wurden, trotzdem zuerst alle Kandidaten testen.
        if (candidates.length >= 12) break;
      } catch (error) { lastError = error; }
    }

    for (const candidate of candidates.slice(0, 25)) {
      if (await imageLoads(candidate)) return candidate;
    }
    throw new Error(candidates.length
      ? "Bilder gefunden, aber die Bildserver blockieren den Abruf."
      : (lastError ? "Produktseite konnte nicht gelesen werden: " + lastError.message : "Auf der Produktseite wurden keine Bilder gefunden."));
  }

  function update(product, patch) {
    Object.assign(product, patch);
    try { onUpdate(product); } catch (error) { console.error(error); }
  }

  function enqueue(product, force = false) {
    if (!product || !product.id || !product.url || queued.has(product.id)) return;
    if (!force && product.imageUrl) return;
    if (!force && product.imageCheckedAt && Date.now() - product.imageCheckedAt < RETRY_AFTER) return;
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