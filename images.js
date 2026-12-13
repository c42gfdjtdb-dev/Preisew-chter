/* PreisWächter – unabhängige Produkbild-Suche
   Liest Produktbilder aus Open-Graph-, Twitter-, JSON-LD- und Produkt-Metadaten.
   Die HTML-Seite wird über öffentliche CORS-Proxys geladen, weil GitHub Pages
   keine fremden Produktseiten direkt aus dem Browser auslesen darf. */
(() => {
  "use strict";

  const PROXIES = [
    url => "https://api.allorigins.win/raw?url=" + encodeURIComponent(url),
    url => "https://corsproxy.io/?" + encodeURIComponent(url)
  ];
  const MAX_PARALLEL = 2;
  const REQUEST_TIMEOUT = 12000;
  const RETRY_AFTER = 7 * 24 * 60 * 60 * 1000;
  const queue = [];
  const queued = new Set();
  let active = 0;
  let onUpdate = () => {};

  function validImage(value, pageUrl) {
    if (typeof value !== "string") return null;
    let candidate = value.trim().replace(/&amp;/g, "&");
    if (!candidate || candidate.startsWith("data:") || candidate.startsWith("blob:")) return null;
    try {
      const parsed = new URL(candidate, pageUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) return null;
      if (/\.(svg)(?:$|\?)/i.test(parsed.href)) return null;
      if (/logo|icon|avatar|sprite|placeholder|payment|badge/i.test(parsed.pathname)) return null;
      return parsed.href;
    } catch {
      return null;
    }
  }

  function collectJsonImages(value, pageUrl, output, depth = 0) {
    if (depth > 8 || value == null) return;
    if (typeof value === "string") {
      const image = validImage(value, pageUrl);
      if (image && /\.(?:jpe?g|png|webp|avif)(?:[?#]|$)/i.test(image)) output.push(image);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(item => collectJsonImages(item, pageUrl, output, depth + 1));
      return;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (/^(image|images|thumbnailurl|contenturl)$/i.test(key)) {
          if (typeof child === "object" && child !== null && !Array.isArray(child)) {
            for (const imageKey of ["url", "contentUrl", "thumbnailUrl", "@id"]) {
              if (typeof child[imageKey] === "string") collectJsonImages(child[imageKey], pageUrl, output, depth + 1);
            }
          }
          collectJsonImages(child, pageUrl, output, depth + 1);
        } else if (child && typeof child === "object") {
          collectJsonImages(child, pageUrl, output, depth + 1);
        }
      }
    }
  }

  function extractImages(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const candidates = [];
    const add = value => {
      const image = validImage(value, pageUrl);
      if (image) candidates.push(image);
    };

    const metaSelectors = [
      'meta[property="og:image"]',
      'meta[property="og:image:secure_url"]',
      'meta[name="twitter:image"]',
      'meta[name="twitter:image:src"]',
      'meta[itemprop="image"]',
      'link[rel="image_src"]'
    ];
    metaSelectors.forEach(selector => {
      doc.querySelectorAll(selector).forEach(node => add(node.content || node.href));
    });

    doc.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
      try {
        collectJsonImages(JSON.parse(script.textContent), pageUrl, candidates);
      } catch {}
    });

    doc.querySelectorAll('img[src], img[srcset], img[data-src], img[data-original], source[srcset]').forEach(node => {
      const raw = node.getAttribute("src") ||
        node.getAttribute("data-src") ||
        node.getAttribute("data-original") ||
        node.getAttribute("srcset")?.split(",")[0]?.trim().split(/\s+/)[0];
      add(raw);
    });

    const unique = [...new Set(candidates)];
    return unique.sort((a, b) => score(b) - score(a));
  }

  function score(url) {
    let points = 0;
    if (/product|artikel|pdp|item|media|image|\/p\//i.test(url)) points += 3;
    if (/\.(?:jpe?g|webp|png|avif)(?:[?#]|$)/i.test(url)) points += 2;
    if (/small|thumb|thumbnail|swatch|logo|icon/i.test(url)) points -= 5;
    if (/1x1|pixel|tracking/i.test(url)) points -= 10;
    return points;
  }

  async function fetchText(url, proxyBuilder) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetch(proxyBuilder(url), {
        signal: controller.signal,
        headers: { "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" },
        cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const text = await response.text();
      if (!text || text.length < 100) throw new Error("Leere Produktseite");
      return text;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function lookup(product) {
    let lastError = null;
    for (const proxy of PROXIES) {
      try {
        const html = await fetchText(product.url, proxy);
        const images = extractImages(html, product.url);
        if (images.length) return images[0];
        lastError = new Error("Auf der Produktseite wurde kein Bild gefunden.");
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Bildsuche fehlgeschlagen.");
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
    queue.push({ product, force });
    processQueue();
  }

  async function processQueue() {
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
      update(product, {
        imageUrl,
        imageStatus: "found",
        imageCheckedAt: Date.now(),
        imageError: ""
      });
    } catch (error) {
      update(product, {
        imageUrl: "",
        imageStatus: "not-found",
        imageCheckedAt: Date.now(),
        imageError: String(error?.message || "Unbekannter Fehler").slice(0, 180)
      });
    }
  }

  function start(products, callback) {
    onUpdate = typeof callback === "function" ? callback : () => {};
    (Array.isArray(products) ? products : []).forEach(product => enqueue(product));
  }

  function search(product, callback) {
    if (typeof callback === "function") onUpdate = callback;
    product.imageCheckedAt = 0;
    enqueue(product, true);
  }

  function setManual(product, url, callback) {
    if (typeof callback === "function") onUpdate = callback;
    const imageUrl = validImage(url, product.url);
    if (!imageUrl) throw new Error("Bitte gib eine gültige Bild-URL ein.");
    update(product, {
      imageUrl,
      imageStatus: "manual",
      imageCheckedAt: Date.now(),
      imageError: ""
    });
  }

  window.ProductImages = { start, search, setManual };
})();