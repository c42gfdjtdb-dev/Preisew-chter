"use strict";

const STORAGE_KEY = "preiswaechter-data-v1";
const IMAGE_LOOKUP_ENDPOINT = "https://api.microlink.io/";

// Verifiziertes Produktfoto für einen Artikel mit fehlerhaften Shop-Metadaten.
const PRODUCT_IMAGE_OVERRIDES = {
  "JR2222": "https://assets.adidas.com/images/w_500%2Cf_auto%2Cq_auto/c80d1b93f8bd432ab6617fe2d19e24f5_9366/VL_Court_3.0_Schuh_Beige_JR2222_HM1.jpg"
};

function createId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));

    if (
      saved &&
      Array.isArray(saved.categories) &&
      Array.isArray(saved.products)
    ) {
      return saved;
    }
  } catch (error) {
    console.warn("Gespeicherte Daten konnten nicht gelesen werden.", error);
  }

  return {
    categories: [{ id: createId(), name: "Allgemein" }],
    products: [],
    selectedCategoryId: "all",
    selectedProductId: null
  };
}

const state = loadData();

const categoryList = document.querySelector("#categoryList");
const categoryForm = document.querySelector("#categoryForm");
const categoryNameInput = document.querySelector("#categoryName");
const productForm = document.querySelector("#productForm");
const productCategorySelect = document.querySelector("#productCategory");
const productList = document.querySelector("#productList");
const emptyProducts = document.querySelector("#emptyProducts");
const productCount = document.querySelector("#productCount");
const chartContainer = document.querySelector("#chartContainer");
const chartSubtitle = document.querySelector("#chartSubtitle");

function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    alert("Speichern im Browser ist fehlgeschlagen. Prüfe den verfügbaren Speicher.");
    console.error(error);
  }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const replacements = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    };
    return replacements[character];
  });
}

function formatPrice(value) {
  return new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: "EUR"
  }).format(value);
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unbekanntes Datum";

  return new Intl.DateTimeFormat("de-DE", {
    year: "numeric",
    month: "short",
    day: "numeric"
  }).format(date);
}

function getCategoryName(categoryId) {
  return state.categories.find((category) => category.id === categoryId)?.name
    ?? "Ohne Kategorie";
}

function getFilteredProducts() {
  if (state.selectedCategoryId === "all") {
    return state.products;
  }

  return state.products.filter(
    (product) => product.categoryId === state.selectedCategoryId
  );
}

function renderCategories() {
  const allCount = state.products.length;
  const rows = [
    `<div class="category-row">
      <button class="category-button ${state.selectedCategoryId === "all" ? "active" : ""}"
              data-action="filter-category" data-id="all">
        Alle Produkte <span class="category-count">${allCount}</span>
      </button>
    </div>`
  ];

  for (const category of state.categories) {
    const count = state.products.filter(
      (product) => product.categoryId === category.id
    ).length;

    rows.push(`
      <div class="category-row">
        <button class="category-button ${state.selectedCategoryId === category.id ? "active" : ""}"
                data-action="filter-category" data-id="${escapeHTML(category.id)}">
          ${escapeHTML(category.name)}
          <span class="category-count">${count}</span>
        </button>
        <button class="category-action" type="button" title="Kategorie umbenennen"
                aria-label="Kategorie ${escapeHTML(category.name)} umbenennen"
                data-action="edit-category" data-id="${escapeHTML(category.id)}">✎</button>
        <button class="category-action" type="button" title="Kategorie löschen"
                aria-label="Kategorie ${escapeHTML(category.name)} löschen"
                data-action="delete-category" data-id="${escapeHTML(category.id)}">×</button>
      </div>
    `);
  }

  categoryList.innerHTML = rows.join("");

  productCategorySelect.innerHTML = state.categories
    .map((category) =>
      `<option value="${escapeHTML(category.id)}">${escapeHTML(category.name)}</option>`
    )
    .join("");
}

function renderProducts() {
  const products = getFilteredProducts();

  productCount.textContent = `${products.length} ${
    products.length === 1 ? "Produkt" : "Produkte"
  }`;

  emptyProducts.hidden = products.length > 0;

  productList.innerHTML = products.map((product) => {
    const latestEntry = getLatestPrice(product);
    const priceText = latestEntry
      ? `<div class="product-price">${formatPrice(latestEntry.price)}</div>
         <div class="product-date">Stand: ${formatDate(latestEntry.date)}</div>`
      : `<div class="product-price no-price">Noch kein Preis</div>`;

    const categoryOptions = state.categories.map((category) => `
      <option value="${escapeHTML(category.id)}"
        ${product.categoryId === category.id ? "selected" : ""}>
        ${escapeHTML(category.name)}
      </option>
    `).join("");

    return `
      <article class="product-card ${state.selectedProductId === product.id ? "selected" : ""}">
        <div class="product-image-wrap">
          ${product.imageUrl
            ? `<img class="product-image" src="${escapeHTML(product.imageUrl)}" alt="${escapeHTML(product.name)}" loading="lazy" referrerpolicy="no-referrer"
                    onerror="this.hidden=true; this.nextElementSibling.hidden=false">
               <div class="product-image-placeholder" hidden>Kein Bild</div>`
            : `<div class="product-image-placeholder">${(product.imageLoading || product.imageQueued) ? "Bild wird gesucht …" : "Bild folgt"}</div>`}
        </div>
        <div class="product-info">
          <button class="product-name link-button" type="button"
                  data-action="select-product" data-id="${escapeHTML(product.id)}">
            ${escapeHTML(product.name)}
          </button>
          <a class="product-link" href="${escapeHTML(product.url)}"
             target="_blank" rel="noopener noreferrer"
             title="${escapeHTML(product.url)}">
            ${escapeHTML(product.url)}
          </a>
        </div>

        <div>${priceText}</div>

        <div class="product-category-label muted small-text">
          ${escapeHTML(getCategoryName(product.categoryId))}
        </div>

        <div class="product-controls">
          <select class="move-category" aria-label="Kategorie ändern"
                  data-action="move-product" data-id="${escapeHTML(product.id)}">
            ${categoryOptions}
          </select>
          <button class="secondary-button" type="button"
                  data-action="add-price" data-id="${escapeHTML(product.id)}">
            Preis eintragen
          </button>
          <button class="secondary-button" type="button"
                  data-action="edit-product" data-id="${escapeHTML(product.id)}">
            Bearbeiten
          </button>
          <button class="danger-button" type="button"
                  data-action="delete-product" data-id="${escapeHTML(product.id)}">
            Löschen
          </button>
        </div>
      </article>
    `;
  }).join("");

  if (!state.selectedProductId || !state.products.some(
    (product) => product.id === state.selectedProductId
  )) {
    state.selectedProductId = products[0]?.id ?? state.products[0]?.id ?? null;
  }

  renderChart();
}

async function findProductImage(product) {
  if (!product || product.imageUrl || product.imageLoading) return;

  // Fehlgeschlagene Bildsuchen nach 10 Minuten erneut versuchen.
  // So bleiben vorübergehende Ausfälle nicht einen ganzen Tag bestehen.
  const imageRetryDelay = 10 * 60 * 1000;
  if (
    product.imageLookupAt &&
    Date.now() - product.imageLookupAt < imageRetryDelay
  ) return;

  const productSku = product.url.match(/\/([A-Z0-9]+)\.html(?:[?#]|$)/i)?.[1]?.toUpperCase();
  if (productSku && PRODUCT_IMAGE_OVERRIDES[productSku]) {
    product.imageUrl = PRODUCT_IMAGE_OVERRIDES[productSku];
    product.imageLookupAttempted = true;
    saveData();
    renderProducts();
    return;
  }

  product.imageLoading = true;
  renderProducts();

  try {
    const productUrl = new URL(product.url);
    const isAdidasProduct = /(^|\.)adidas\.de$/i.test(productUrl.hostname);
    const params = new URLSearchParams({ url: product.url });

    // Produktbilder gezielt aus der Produktgalerie bzw. den Produkt-Metadaten
    // auslesen. Bei adidas zuerst die eigentlichen CDN-Galeriebilder versuchen.
    const imageSelectors = [
      ...(isAdidasProduct ? [
        { selector: 'img[src*="assets.adidas.com"]', attr: "src" },
        { selector: 'meta[property="og:image"]', attr: "content" }
      ] : [
        { selector: 'meta[property="og:image"]', attr: "content" }
      ]),
      { selector: 'meta[name="twitter:image"]', attr: "content" },
      { selector: '[itemprop="image"]', attr: "src" },
      { selector: '[itemprop="image"]', attr: "content" }
    ];

    imageSelectors.forEach((rule, index) => {
      params.set(`data.productImage.${index}.selector`, rule.selector);
      params.set(`data.productImage.${index}.attr`, rule.attr);
      params.set(`data.productImage.${index}.type`, "image");
    });

    const controller = new AbortController();
    // Langsame Anfragen früh abbrechen, damit die Queue nicht blockiert.
    const timeoutId = setTimeout(() => controller.abort(), 9000);
    let response;
    try {
      response = await fetch(`${IMAGE_LOOKUP_ENDPOINT}?${params.toString()}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      throw new Error(`Bildsuche fehlgeschlagen: ${response.status}`);
    }

    const result = await response.json();
    let imageUrl = result?.data?.productImage?.url;

    // Die allgemeine Vorschau ist nur ein Fallback. Bei Adidas wird sie
    // nur akzeptiert, wenn sie vom Produktbild-CDN stammt – kein Shop-Logo.
    if (!imageUrl && !isAdidasProduct) {
      imageUrl = result?.data?.image?.url;
    }

    if (
      typeof imageUrl === "string" &&
      /^https?:\/\//i.test(imageUrl) &&
      (!isAdidasProduct || /(^|\.)assets\.adidas\.com$/i.test(new URL(imageUrl).hostname))
    ) {
      product.imageUrl = imageUrl;
    }
  } catch (error) {
    console.warn(`Kein Produktbild für „${product.name}“ gefunden.`, error);
  } finally {
    product.imageLoading = false;
    // Erfolgreiche Bilder bleiben gespeichert. Fehlversuche erhalten eine
    // kurze Pause, damit vorübergehende Dienst-Ausfälle später erneut geprüft werden.
    product.imageLookupAttempted = Boolean(product.imageUrl);
    product.imageLookupAt = Date.now();
    saveData();
    renderProducts();
  }
}
function getLatestPrice(product) {
  if (!Array.isArray(product.priceHistory) || product.priceHistory.length === 0) {
    return null;
  }

  return [...product.priceHistory].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  )[0];
}

function renderChart() {
  const product = state.products.find(
    (item) => item.id === state.selectedProductId
  );

  if (!product) {
    chartSubtitle.textContent = "Wähle ein Produkt aus der Liste.";
    chartContainer.innerHTML =
      '<p class="empty-state">Noch keine Preisdaten vorhanden.</p>';
    return;
  }

  const history = [...(product.priceHistory ?? [])].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  chartSubtitle.textContent = `${product.name} · ${history.length} ${
    history.length === 1 ? "Preiseintrag" : "Preiseinträge"
  }`;

  if (history.length === 0) {
    chartContainer.innerHTML =
      '<p class="empty-state">Für dieses Produkt gibt es noch keine Preisdaten. Trage einen Preis ein, um den Verlauf zu starten.</p>';
    return;
  }

  const width = 720;
  const height = 250;
  const padding = { top: 24, right: 24, bottom: 45, left: 70 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;

  const prices = history.map((entry) => Number(entry.price));
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const spread = maxPrice - minPrice;
  const rangePadding = spread === 0 ? Math.max(maxPrice * 0.08, 1) : spread * 0.12;
  const low = Math.max(0, minPrice - rangePadding);
  const high = maxPrice + rangePadding;

  const points = history.map((entry, index) => {
    const x = history.length === 1
      ? padding.left + chartWidth / 2
      : padding.left + (index / (history.length - 1)) * chartWidth;
    const y = padding.top + ((high - Number(entry.price)) / (high - low)) * chartHeight;

    return { x, y, entry };
  });

  const path = points.map((point, index) =>
    `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`
  ).join(" ");

  const gridLines = [0, 1, 2, 3].map((step) => {
    const y = padding.top + (step / 3) * chartHeight;
    const price = high - (step / 3) * (high - low);

    return `
      <line class="chart-grid" x1="${padding.left}" y1="${y}"
            x2="${width - padding.right}" y2="${y}"></line>
      <text class="chart-label" x="${padding.left - 10}" y="${y + 4}"
            text-anchor="end">${escapeHTML(formatPrice(price))}</text>
    `;
  }).join("");

  const circles = points.map((point) => `
    <circle class="chart-dot" cx="${point.x}" cy="${point.y}" r="5">
      <title>${escapeHTML(formatPrice(point.entry.price))} · ${escapeHTML(formatDate(point.entry.date))}</title>
    </circle>
  `).join("");

  const firstDate = formatDate(history[0].date);
  const lastDate = formatDate(history[history.length - 1].date);

  chartContainer.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img"
         aria-label="Preisentwicklung für ${escapeHTML(product.name)}">
      ${gridLines}
      <path class="chart-line" d="${path}"></path>
      ${circles}
      <text class="chart-label" x="${padding.left}" y="${height - 12}">
        ${escapeHTML(firstDate)}
      </text>
      <text class="chart-label" x="${width - padding.right}" y="${height - 12}"
            text-anchor="end">${escapeHTML(lastDate)}</text>
    </svg>
  `;
}

function render() {
  renderCategories();
  renderProducts();
}

function isValidProductUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

categoryForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const name = categoryNameInput.value.trim();
  if (!name) return;

  const alreadyExists = state.categories.some(
    (category) => category.name.toLocaleLowerCase() === name.toLocaleLowerCase()
  );

  if (alreadyExists) {
    alert("Diese Kategorie gibt es bereits.");
    return;
  }

  state.categories.push({ id: createId(), name });
  categoryNameInput.value = "";
  saveData();
  render();
});

productForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const name = document.querySelector("#productName").value.trim();
  const url = document.querySelector("#productUrl").value.trim();
  const categoryId = productCategorySelect.value;
  const rawPrice = document.querySelector("#productPrice").value.trim();

  if (!isValidProductUrl(url)) {
    alert("Bitte gib eine gültige URL mit http:// oder https:// ein.");
    return;
  }

  const product = {
    id: createId(),
    name,
    url,
    categoryId,
    priceHistory: []
  };

  if (rawPrice !== "") {
    const price = Number(rawPrice);

    if (!Number.isFinite(price) || price < 0) {
      alert("Bitte gib einen gültigen Preis ab 0 € ein.");
      return;
    }

    product.priceHistory.push({
      price,
      date: new Date().toISOString()
    });
  }

  state.products.unshift(product);
  state.selectedCategoryId = "all";
  state.selectedProductId = product.id;

  productForm.reset();
  saveData();
  render();
  enqueueProductImage(product);
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;

  const { action, id } = button.dataset;

  if (action === "filter-category") {
    state.selectedCategoryId = id;
    render();
    return;
  }

  if (action === "select-product") {
    state.selectedProductId = id;
    render();
    return;
  }

  const product = state.products.find((item) => item.id === id);

  if (action === "add-price" && product) {
    const input = prompt(`Neuen Preis für „${product.name}“ in Euro eingeben:`);
    if (input === null || input.trim() === "") return;

    const price = Number(input.replace(",", "."));
    if (!Number.isFinite(price) || price < 0) {
      alert("Bitte gib einen gültigen Preis ab 0 € ein.");
      return;
    }

    product.priceHistory ??= [];
    product.priceHistory.push({
      price,
      date: new Date().toISOString()
    });
    state.selectedProductId = product.id;
    saveData();
    render();
    return;
  }

  if (action === "edit-product" && product) {
    const newName = prompt("Produktname:", product.name);
    if (newName === null || !newName.trim()) return;

    const newUrl = prompt("Produkt-URL:", product.url);
    if (newUrl === null || !isValidProductUrl(newUrl.trim())) {
      if (newUrl !== null) alert("Bitte gib eine gültige http://- oder https://-URL ein.");
      return;
    }

    product.name = newName.trim();
    product.url = newUrl.trim();
    saveData();
    render();
    return;
  }

  if (action === "delete-product" && product) {
    if (!confirm(`„${product.name}“ und den Preisverlauf löschen?`)) return;

    state.products = state.products.filter((item) => item.id !== product.id);
    if (state.selectedProductId === product.id) {
      state.selectedProductId = state.products[0]?.id ?? null;
    }
    saveData();
    render();
    return;
  }

  if (action === "edit-category") {
    const category = state.categories.find((item) => item.id === id);
    if (!category) return;

    const newName = prompt("Neuer Kategoriename:", category.name);
    if (newName === null || !newName.trim()) return;

    const duplicate = state.categories.some(
      (item) => item.id !== id &&
        item.name.toLocaleLowerCase() === newName.trim().toLocaleLowerCase()
    );

    if (duplicate) {
      alert("Eine Kategorie mit diesem Namen gibt es bereits.");
      return;
    }

    category.name = newName.trim();
    saveData();
    render();
    return;
  }

  if (action === "delete-category") {
    const category = state.categories.find((item) => item.id === id);
    if (!category) return;

    if (!confirm(`Kategorie „${category.name}“ löschen? Zugeordnete Produkte werden verschoben.`)) {
      return;
    }

    const remainingCategories = state.categories.filter((item) => item.id !== id);

    if (remainingCategories.length === 0) {
      alert("Es muss mindestens eine Kategorie vorhanden sein.");
      return;
    }

    const fallbackCategory = remainingCategories[0];
    state.products.forEach((item) => {
      if (item.categoryId === id) item.categoryId = fallbackCategory.id;
    });

    state.categories = remainingCategories;
    if (state.selectedCategoryId === id) state.selectedCategoryId = "all";

    saveData();
    render();
  }
});

document.addEventListener("change", (event) => {
  const select = event.target.closest('[data-action="move-product"]');
  if (!select) return;

  const product = state.products.find((item) => item.id === select.dataset.id);
  if (!product) return;

  product.categoryId = select.value;
  saveData();
  render();
});

render();

// Ein gemeinsamer Bilder-Queue für neue und bereits gespeicherte Produkte.
// Vier parallele Anfragen sind ein guter Kompromiss: schnell, ohne den
// externen Bilddienst mit zu vielen gleichzeitigen Anfragen zu überlasten.
const productImageQueue = [];
let activeImageLookups = 0;
const MAX_PARALLEL_IMAGE_LOOKUPS = 4;

function enqueueProductImage(product) {
  if (!product || product.imageUrl || product.imageLoading || product.imageQueued) return;

  const retryDelay = 10 * 60 * 1000;
  if (product.imageLookupAt && Date.now() - product.imageLookupAt < retryDelay) return;

  product.imageQueued = true;
  productImageQueue.push(product);
  renderProducts();
  processProductImageQueue();
}

function processProductImageQueue() {
  while (activeImageLookups < MAX_PARALLEL_IMAGE_LOOKUPS && productImageQueue.length > 0) {
    const product = productImageQueue.shift();
    product.imageQueued = false;
    activeImageLookups += 1;

    findProductImage(product).finally(() => {
      activeImageLookups -= 1;
      processProductImageQueue();
    });
  }
}

// Wenn eine gespeicherte Bilddatei nicht mehr erreichbar ist, wird sie
// aus dem Cache entfernt und automatisch neu gesucht.
productList.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains("product-image")) return;

  const card = image.closest(".product-card");
  const nameButton = card?.querySelector('[data-action="select-product"]');
  const product = state.products.find((item) => item.id === nameButton?.dataset.id);
  if (!product) return;

  product.imageUrl = null;
  product.imageLookupAt = 0;
  product.imageLookupAttempted = false;
  saveData();
  renderProducts();
  enqueueProductImage(product);
}, true);

// Bereits gespeicherte Produkte verwenden denselben Queue wie neu hinzugefügte.
function loadMissingProductImages(products) {
  products.forEach((product) => {
    let isAdidasProduct = false;
    try {
      isAdidasProduct = /(^|\.)adidas\.de$/i.test(new URL(product.url).hostname);
    } catch {
      // Ungültige oder alte URLs überspringen.
    }

    const sku = product.url.match(/\/([A-Z0-9]+)\.html(?:[?#]|$)/i)?.[1]?.toUpperCase();
    if (sku && PRODUCT_IMAGE_OVERRIDES[sku]) {
      product.imageUrl = PRODUCT_IMAGE_OVERRIDES[sku];
      product.imageLookupAttempted = true;
      return;
    }

    if (
      isAdidasProduct &&
      product.imageUrl &&
      !/https?:\/\/assets\.adidas\.com\//i.test(product.imageUrl)
    ) {
      product.imageUrl = null;
      product.imageLookupAttempted = false;
    }

    enqueueProductImage(product);
  });

  saveData();
  renderProducts();
}

loadMissingProductImages(state.products);
