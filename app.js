"use strict";

const STORAGE_KEY = "preiswaechter-data-v1";
const IMAGE_API = "https://api.microlink.io/";
const PRODUCT_IMAGE_OVERRIDES = {
  "JR2222": "https://assets.adidas.com/images/w_500%2Cf_auto%2Cq_auto/c80d1b93f8bd432ab6617fe2d19e24f5_9366/VL_Court_3.0_Schuh_Beige_JR2222_HM1.jpg"
};
const $ = (selector) => document.querySelector(selector);
const state = loadState();
let toastTimer;
let imageQueue = [];
let imageWorkers = 0;
const MAX_IMAGE_WORKERS = 2;

function id() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function loadState() {
  const fallback = { categories: [{ id: id(), name: "Allgemein" }], products: [], selectedCategoryId: "all", selectedProductId: null };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw || !Array.isArray(raw.categories) || !Array.isArray(raw.products)) return fallback;
    const categories = raw.categories.filter(c => c && typeof c.name === "string").map(c => ({ id: String(c.id || id()), name: c.name.trim().slice(0,40) || "Kategorie" }));
    if (!categories.length) categories.push(fallback.categories[0]);
    const validIds = new Set(categories.map(c => c.id));
    const products = raw.products.filter(p => p && typeof p.name === "string" && typeof p.url === "string").map(p => ({
      ...p, id: String(p.id || id()), name: p.name, url: p.url,
      categoryId: validIds.has(String(p.categoryId)) ? String(p.categoryId) : categories[0].id,
      priceHistory: Array.isArray(p.priceHistory) ? p.priceHistory.filter(e => Number.isFinite(Number(e.price)) && e.date).map(e => ({ price: Number(e.price), date: e.date })) : [],
      imageLoading: false, imageQueued: false
    }));
    return { categories, products, selectedCategoryId: raw.selectedCategoryId === "all" || validIds.has(raw.selectedCategoryId) ? raw.selectedCategoryId : "all", selectedProductId: raw.selectedProductId || null };
  } catch (e) {
    console.warn("Gespeicherte Daten konnten nicht gelesen werden.", e);
    return fallback;
  }
}
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.error(e);
    notify("Speichern fehlgeschlagen – bitte exportiere ein Backup.");
    return false;
  }
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" })[c]);
}
function money(value) {
  return new Intl.NumberFormat("de-DE", { style:"currency", currency:"EUR" }).format(Number(value));
}
function dateText(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "–" : new Intl.DateTimeFormat("de-DE", { day:"2-digit", month:"2-digit", year:"numeric" }).format(d);
}
function notify(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}
function categoryName(categoryId) {
  return state.categories.find(c => c.id === categoryId)?.name || "Ohne Kategorie";
}
function latestPrice(product) {
  const entries = product.priceHistory || [];
  return entries.reduce((latest, entry) => !latest || new Date(entry.date) > new Date(latest.date) ? entry : latest, null);
}
function filteredProducts() {
  const query = $("#productSearch").value.trim().toLocaleLowerCase("de");
  return state.products.filter(p => (state.selectedCategoryId === "all" || p.categoryId === state.selectedCategoryId) &&
    (!query || p.name.toLocaleLowerCase("de").includes(query) || p.url.toLocaleLowerCase("de").includes(query)));
}
function renderCategories() {
  const allCount = state.products.length;
  const rows = [`<div class="category-row"><button class="category-button ${state.selectedCategoryId === "all" ? "active" : ""}" data-action="filter" data-id="all">Alle Produkte <span class="category-count">${allCount}</span></button></div>`];
  state.categories.forEach(c => {
    const count = state.products.filter(p => p.categoryId === c.id).length;
    rows.push(`<div class="category-row"><button class="category-button ${state.selectedCategoryId === c.id ? "active" : ""}" data-action="filter" data-id="${esc(c.id)}">${esc(c.name)}<span class="category-count">${count}</span></button><span class="category-actions"><button class="category-action" title="Umbenennen" data-action="rename-category" data-id="${esc(c.id)}">✎</button><button class="category-action" title="Löschen" data-action="delete-category" data-id="${esc(c.id)}">×</button></span></div>`);
  });
  $("#categoryList").innerHTML = rows.join("");
  $("#productCategory").innerHTML = state.categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  $("#productCategory").value = state.categories[0]?.id || "";
}
function renderProducts() {
  if (!state.selectedProductId || !state.products.some(p => p.id === state.selectedProductId)) {
    state.selectedProductId = state.products[0]?.id || null;
  }
  const products = filteredProducts();
  $("#listTitle").textContent = state.selectedCategoryId === "all" ? "Alle Produkte" : categoryName(state.selectedCategoryId);
  $("#productCount").textContent = `${state.products.length} ${state.products.length === 1 ? "Produkt" : "Produkte"}`;
  $("#summaryProducts").textContent = state.products.length;
  $("#summaryCategories").textContent = state.categories.length;
  const priced = state.products.map(latestPrice).filter(Boolean);
  $("#summaryLowest").textContent = priced.length ? money(Math.min(...priced.map(p => p.price))) : "–";
  $("#emptyProducts").classList.toggle("visible", products.length === 0);
  $("#productList").innerHTML = products.map(p => {
    const price = latestPrice(p);
    let image = p.imageUrl
      ? `<img class="product-image" data-image-id="${esc(p.id)}" src="${esc(p.imageUrl)}" alt="${esc(p.name)}" loading="lazy" referrerpolicy="no-referrer"><div class="product-image-placeholder" hidden>Kein Bild verfügbar</div>`
      : `<div class="product-image-placeholder">${p.imageLoading || p.imageQueued ? "Bild wird gründlich gesucht …" : `Kein Bild gefunden<br><button type="button" class="retry-image-button" data-action="retry-image" data-id="${esc(p.id)}">↻ Erneut suchen</button>`}</div>`;
    return `<article class="product-card ${state.selectedProductId === p.id ? "selected" : ""}">
      <div class="product-image-wrap">${image}<button class="image-upload-button" ${p.imageSearchExhausted || p.manualImage || p.imageUrl ? "" : "hidden"} type="button" data-action="choose-image" data-id="${esc(p.id)}">${p.manualImage || p.imageUrl ? "Bild ändern" : "＋ Eigenes Bild als letzte Lösung"}</button><input type="file" accept="image/*" hidden data-action="manual-image-file" data-id="${esc(p.id)}"></div>
      <div class="product-info">
        <button class="product-name" type="button" data-action="select-product" data-id="${esc(p.id)}">${esc(p.name)}</button>
        <span class="product-category">${esc(categoryName(p.categoryId))}</span>
        <strong class="product-price">${price ? money(price.price) : "Preis fehlt"}</strong>
        <span class="product-date">${price ? "Aktualisiert: " + dateText(price.date) : "Noch kein Preiseintrag"}</span>
        <a class="product-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.url)}</a>
      </div>
      <div class="product-actions">
        <select aria-label="Kategorie ändern" data-action="move-product" data-id="${esc(p.id)}">${state.categories.map(c => `<option value="${esc(c.id)}" ${p.categoryId === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
        <button type="button" data-action="add-price" data-id="${esc(p.id)}">＋ Preis</button>
        <button type="button" data-action="edit-product" data-id="${esc(p.id)}">Bearbeiten</button>
        <button type="button" class="delete-product" data-action="delete-product" data-id="${esc(p.id)}">Löschen</button>
      </div>
    </article>`;
  }).join("");
  $("#productList").querySelectorAll(".product-image").forEach(img => {
    img.addEventListener("error", () => {
      const failedProduct = state.products.find(product => product.id === img.dataset.imageId);
      if (failedProduct && !failedProduct.manualImage) {
        failedProduct.imageUrl = null;
        failedProduct.imageSearchExhausted = true;
        failedProduct.imageSearchVersion = 2;
        save();
        renderProducts();
        return;
      }
      img.hidden = true;
      if (img.nextElementSibling) img.nextElementSibling.hidden = false;
    }, { once:true });
  });
  renderChart();
}
function renderChart() {
  const product = state.products.find(p => p.id === state.selectedProductId);
  if (!product) {
    $("#chartSubtitle").textContent = "Wähle ein Produkt aus deiner Liste.";
    $("#chartContainer").innerHTML = '<div class="chart-empty">Noch keine Preisdaten vorhanden.</div>';
    return;
  }
  const history = [...(product.priceHistory || [])].sort((a,b) => new Date(a.date) - new Date(b.date));
  $("#chartSubtitle").textContent = `${product.name} · ${history.length} ${history.length === 1 ? "Eintrag" : "Einträge"}`;
  if (!history.length) {
    $("#chartContainer").innerHTML = '<div class="chart-empty">Trage einen Preis ein, um den Preisverlauf zu starten.</div>';
    return;
  }
  const w=760,h=240,pad={l:76,r:22,t:20,b:42},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
  const vals=history.map(e=>Number(e.price)),min=Math.min(...vals),max=Math.max(...vals),spread=max-min,extra=spread ? spread*.14 : Math.max(max*.1,1),lo=Math.max(0,min-extra),hi=max+extra;
  const pts=history.map((e,i)=>({x:history.length===1?pad.l+cw/2:pad.l+i*cw/(history.length-1),y:pad.t+(hi-e.price)/(hi-lo||1)*ch,e}));
  const path=pts.map((p,i)=>(i?"L":"M")+p.x.toFixed(1)+" "+p.y.toFixed(1)).join(" ");
  const area=path+` L ${pts[pts.length-1].x} ${pad.t+ch} L ${pts[0].x} ${pad.t+ch} Z`;
  const grid=[0,1,2,3].map(i=>{const y=pad.t+i*ch/3,v=hi-i*(hi-lo)/3;return `<line class="chart-grid" x1="${pad.l}" y1="${y}" x2="${w-pad.r}" y2="${y}"/><text class="chart-label" x="${pad.l-10}" y="${y+4}" text-anchor="end">${esc(money(v))}</text>`;}).join("");
  const dots=pts.map(p=>`<circle class="chart-dot" cx="${p.x}" cy="${p.y}" r="5"><title>${esc(money(p.e.price))} · ${esc(dateText(p.e.date))}</title></circle>`).join("");
  $("#chartContainer").innerHTML=`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Preisverlauf für ${esc(product.name)}"><defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#8174ef" stop-opacity=".2"/><stop offset="100%" stop-color="#8174ef" stop-opacity="0"/></linearGradient></defs>${grid}<path class="chart-area" d="${area}"/><path class="chart-line" d="${path}"/>${dots}<text class="chart-label" x="${pad.l}" y="${h-10}">${esc(dateText(history[0].date))}</text><text class="chart-label" x="${w-pad.r}" y="${h-10}" text-anchor="end">${esc(dateText(history[history.length-1].date))}</text></svg>`;
}
function render() {
  renderCategories();
  renderProducts();
}
function validUrl(value) {
  try { const u=new URL(value); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}
function priceFromInput(value) {
  const normalized=String(value).trim().replace(",", ".");
  if (!normalized) return null;
  const n=Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

$("#categoryForm").addEventListener("submit", e => {
  e.preventDefault();
  const name=$("#categoryName").value.trim();
  if (!name) return;
  if (state.categories.some(c=>c.name.toLocaleLowerCase("de")===name.toLocaleLowerCase("de"))) return notify("Diese Kategorie gibt es bereits.");
  state.categories.push({id:id(),name});
  $("#categoryName").value="";
  save();render();notify("Kategorie hinzugefügt.");
});
$("#productForm").addEventListener("submit", e => {
  e.preventDefault();
  const name=$("#productName").value.trim(),url=$("#productUrl").value.trim(),categoryId=$("#productCategory").value,raw=$("#productPrice").value;
  if (!name) return notify("Bitte gib einen Produktnamen ein.");
  if (!validUrl(url)) return notify("Bitte gib eine gültige http://- oder https://-URL ein.");
  const price=priceFromInput(raw);
  if (Number.isNaN(price)) return notify("Bitte gib einen gültigen Preis ein.");
  const p={id:id(),name,url,categoryId,priceHistory:price===null?[]:[{price,date:new Date().toISOString()}],imageUrl:null,imageLookupAt:0,imageSearchVersion:0};
  state.products.unshift(p);state.selectedCategoryId="all";state.selectedProductId=p.id;
  e.target.reset();save();render();notify("Produkt wurde gespeichert.");enqueueImage(p);
});
$("#productSearch").addEventListener("input",renderProducts);
$("#jumpToAdd").addEventListener("click",()=>{$("#addPanel").scrollIntoView({behavior:"smooth",block:"center"});$("#productName").focus({preventScroll:true});});
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-action]");if(!b)return;
  const {action,id:targetId}=b.dataset;
  if(action==="filter"){state.selectedCategoryId=targetId;render();return;}
  if(action==="select-product"){state.selectedProductId=targetId;renderProducts();return;}
  const p=state.products.find(x=>x.id===targetId);
  if(action==="choose-image"&&p){
    const fileInput=[...document.querySelectorAll('[data-action="manual-image-file"]')].find(input=>input.dataset.id===p.id);
    fileInput?.click();
    return;
  }
  if(action==="retry-image"&&p){
    p.imageLookupAt=0;p.imageSearchExhausted=false;
    enqueueImage(p, true);
    notify("Wir suchen erneut nach einem Produktbild …");
    return;
  }
  if(action==="add-price"&&p){
    const value=prompt(`Neuen Preis für „${p.name}“ in Euro eingeben:`,latestPrice(p)?.price ?? "");
    if(value===null)return;const price=priceFromInput(value);
    if(price===null||Number.isNaN(price))return notify("Bitte gib einen gültigen Preis ab 0 € ein.");
    p.priceHistory??=[];p.priceHistory.push({price,date:new Date().toISOString()});state.selectedProductId=p.id;save();render();notify("Preisverlauf aktualisiert.");return;
  }
  if(action==="edit-product"&&p){
    const name=prompt("Produktname:",p.name);if(name===null||!name.trim())return;
    const url=prompt("Produkt-URL:",p.url);if(url===null)return;if(!validUrl(url.trim()))return notify("Die URL ist ungültig.");
    p.name=name.trim();
    const oldUrl=p.url;
    p.url=url.trim();
    if(!p.manualImage && oldUrl!==p.url){p.imageUrl=null;p.imageLookupAt=0;p.imageSearchVersion=0;p.imageSearchExhausted=false;}
    save();render();if(!p.manualImage)enqueueImage(p);notify("Produkt aktualisiert.");return;
  }
  if(action==="delete-product"&&p){
    if(!confirm(`„${p.name}“ und den Preisverlauf wirklich löschen?`))return;
    state.products=state.products.filter(x=>x.id!==p.id);if(state.selectedProductId===p.id)state.selectedProductId=state.products[0]?.id||null;save();render();notify("Produkt gelöscht.");return;
  }
  if(action==="rename-category"){
    const c=state.categories.find(x=>x.id===targetId);if(!c)return;
    const name=prompt("Neuer Kategoriename:",c.name);if(name===null||!name.trim())return;
    if(state.categories.some(x=>x.id!==c.id&&x.name.toLocaleLowerCase("de")===name.trim().toLocaleLowerCase("de")))return notify("Diese Kategorie gibt es bereits.");
    c.name=name.trim();save();render();notify("Kategorie umbenannt.");return;
  }
  if(action==="delete-category"){
    const c=state.categories.find(x=>x.id===targetId);if(!c)return;
    if(state.categories.length===1)return notify("Mindestens eine Kategorie muss bestehen bleiben.");
    if(!confirm(`Kategorie „${c.name}“ löschen? Die Produkte werden in eine andere Kategorie verschoben.`))return;
    const fallback=state.categories.find(x=>x.id!==c.id);state.products.forEach(x=>{if(x.categoryId===c.id)x.categoryId=fallback.id;});
    state.categories=state.categories.filter(x=>x.id!==c.id);if(state.selectedCategoryId===c.id)state.selectedCategoryId="all";save();render();notify("Kategorie gelöscht.");return;
  }
});
document.addEventListener("change",e=>{
  const fileInput=e.target.closest('[data-action="manual-image-file"]');
  if(fileInput){
    const p=state.products.find(x=>x.id===fileInput.dataset.id);
    const file=fileInput.files?.[0];
    fileInput.value="";
    if(p&&file) setManualProductImage(p,file);
    return;
  }
  const s=e.target.closest('[data-action="move-product"]');if(!s)return;
  const p=state.products.find(x=>x.id===s.dataset.id);if(!p)return;p.categoryId=s.value;save();render();notify("Kategorie geändert.");
});

async function setManualProductImage(product,file) {
  if(!file.type.startsWith("image/")) return notify("Bitte wähle eine Bilddatei aus.");
  notify("Bild wird vorbereitet …");
  try {
    const dataUrl=await compressImage(file);
    const previous={imageUrl:product.imageUrl,manualImage:product.manualImage,imageLookupAt:product.imageLookupAt};
    product.imageUrl=dataUrl;
    product.manualImage=true;
    product.imageLookupAt=Date.now();
    if(!save()){
      product.imageUrl=previous.imageUrl;
      product.manualImage=previous.manualImage;
      product.imageLookupAt=previous.imageLookupAt;
      return;
    }
    renderProducts();
    notify("Eigenes Produktbild wurde gespeichert.");
  } catch(error) {
    console.error("Bild konnte nicht verarbeitet werden:",error);
    notify("Das Bild konnte nicht geladen werden. Bitte wähle ein anderes Bild.");
  }
}
function compressImage(file) {
  return new Promise((resolve,reject)=>{
    const objectUrl=URL.createObjectURL(file);
    const image=new Image();
    image.onload=()=>{
      try {
        const maxSize=520;
        const scale=Math.min(1,maxSize/Math.max(image.naturalWidth,image.naturalHeight));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
        const context=canvas.getContext("2d");
        if(!context) throw new Error("Canvas nicht verfügbar");
        context.fillStyle="#ffffff";
        context.fillRect(0,0,canvas.width,canvas.height);
        context.drawImage(image,0,0,canvas.width,canvas.height);
        canvas.toBlob(blob=>{
          URL.revokeObjectURL(objectUrl);
          if(!blob) return reject(new Error("Bildkomprimierung fehlgeschlagen"));
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result);
          reader.onerror=()=>reject(new Error("Bild konnte nicht gelesen werden"));
          reader.readAsDataURL(blob);
        },"image/jpeg",0.78);
      } catch(error) {
        URL.revokeObjectURL(objectUrl);
        reject(error);
      }
    };
    image.onerror=()=>{URL.revokeObjectURL(objectUrl);reject(new Error("Bildformat wird nicht unterstützt"));};
    image.src=objectUrl;
  });
}

// Neue Bildersuche: Microlink-Metadaten plus wenige gezielte Produktbild-Felder.
async function requestProductImage(productUrl, prerender = false) {
  const params = new URLSearchParams({
    url: productUrl,
    prerender: prerender ? "true" : "auto",
    "meta.image": "true",
    "meta.logo": "false",
    "data.ogImage.selector": 'meta[property="og:image"]',
    "data.ogImage.attr": "content",
    "data.ogImage.type": "image",
    "data.twitterImage.selector": 'meta[name="twitter:image"]',
    "data.twitterImage.attr": "content",
    "data.twitterImage.type": "image",
    "data.itempropImage.selector": 'meta[itemprop="image"]',
    "data.itempropImage.attr": "content",
    "data.itempropImage.type": "image",
    "data.productImages.selectorAll": '.product-gallery img, .product-detail img, .product-media img, [data-testid*="product"] img, .swiper-slide img, img[itemprop="image"]',
    "data.productImages.attr": "src",
    "data.productImages.type": "image",
    "data.lazyImages.selectorAll": "img[data-src]",
    "data.lazyImages.attr": "data-src",
    "data.lazyImages.type": "image"
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(IMAGE_API + "?" + params.toString(), {
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error("Bilddienst antwortet mit HTTP " + response.status);
    const result = await response.json();
    if (result.status && result.status !== "success") {
      throw new Error(result.message || result.status);
    }
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

function collectImageUrls(value, output = []) {
  if (!value) return output;
  if (Array.isArray(value)) {
    value.forEach(item => collectImageUrls(item, output));
  } else if (typeof value === "string") {
    output.push(value);
  } else if (typeof value === "object") {
    if (typeof value.url === "string") output.push(value.url);
    else if (typeof value.src === "string") output.push(value.src);
  }
  return output;
}

function isUsableProductImage(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    const file = (url.hostname + url.pathname).toLowerCase();
    if (/logo|favicon|sprite|avatar|placeholder|tracking|pixel|icon|badge|spinner/.test(file)) return false;
    if (/\.svg(?:$|[?#])/.test(file)) return false;
    return true;
  } catch {
    return false;
  }
}

function verifyProductImage(url) {
  return new Promise(resolve => {
    const image = new Image();
    let finished = false;
    const finish = result => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      resolve(result);
    };
    const timeout = setTimeout(() => finish(false), 9000);
    image.onload = () => finish(image.naturalWidth >= 120 && image.naturalHeight >= 90);
    image.onerror = () => finish(false);
    image.src = url;
  });
}

async function findImageInResult(result) {
  const data = result?.data || {};
  // Reihenfolge: erkanntes Hauptbild, Open Graph/Twitter, strukturierte Daten,
  // danach Bilder aus der eigentlichen Produktgalerie.
  const values = [
    data.image,
    data.ogImage,
    data.twitterImage,
    data.itempropImage,
    data.productImages,
    data.lazyImages
  ];
  const urls = [...new Set(values.flatMap(value => collectImageUrls(value)).filter(isUsableProductImage))];
  for (const url of urls) {
    if (await verifyProductImage(url)) return url;
  }
  return null;
}

async function lookupImage(product) {
  if (!product || product.imageUrl || product.manualImage || product.imageLoading) return;
  const filename = (() => {
    try {
      const part = new URL(product.url).pathname.split("/").pop() || "";
      return part.replace(/\.html?$/i, "").toUpperCase();
    } catch { return ""; }
  })();
  if (filename && PRODUCT_IMAGE_OVERRIDES[filename]) {
    product.imageUrl = PRODUCT_IMAGE_OVERRIDES[filename];
    product.imageSearchVersion = 2;
    product.imageSearchExhausted = false;
    save();
    renderProducts();
    return;
  }

  product.imageLoading = true;
  product.imageSearchExhausted = false;
  renderProducts();
  try {
    let result = await requestProductImage(product.url, false);
    let imageUrl = await findImageInResult(result);
    // Zweiter Durchlauf rendert Shops mit JavaScript-Galerien vollständig.
    if (!imageUrl) {
      result = await requestProductImage(product.url, true);
      imageUrl = await findImageInResult(result);
    }
    if (imageUrl) product.imageUrl = imageUrl;
  } catch (error) {
    console.warn("Produktbild konnte nicht ermittelt werden:", product.name, error);
  } finally {
    product.imageLoading = false;
    product.imageSearchVersion = 2;
    product.imageSearchExhausted = !product.imageUrl;
    product.imageLookupAt = Date.now();
    save();
    renderProducts();
  }
}

function enqueueImage(product, force = false) {
  if (!product || product.imageUrl || product.manualImage || product.imageLoading || product.imageQueued) return;
  if (!force && Number(product.imageSearchVersion) >= 2) return;
  product.imageQueued = true;
  product.imageSearchExhausted = false;
  imageQueue.push(product);
  renderProducts();
  runImageQueue();
}

function runImageQueue() {
  while (imageWorkers < MAX_IMAGE_WORKERS && imageQueue.length) {
    const product = imageQueue.shift();
    product.imageQueued = false;
    imageWorkers++;
    lookupImage(product).finally(() => {
      imageWorkers--;
      runImageQueue();
    });
  }
}
function exportBackup() {
  const payload={format:"PreisWächter-Backup",version:1,exportedAt:new Date().toISOString(),data:{categories:state.categories,products:state.products,selectedCategoryId:state.selectedCategoryId,selectedProductId:state.selectedProductId}};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`preiswaechter-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(url);notify("Backup wurde exportiert.");
}
function importBackup(file) {
  if(!file)return;
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const payload=JSON.parse(reader.result),data=payload.data||payload;
      if(!Array.isArray(data.categories)||!Array.isArray(data.products))throw new Error("Ungültiges Backup");
      if(!confirm("Das aktuelle PreisWächter-Set wird durch das Backup ersetzt. Vorher am besten ein Backup exportieren. Fortfahren?"))return;
      const cleanCategories=data.categories.filter(c=>c&&typeof c.name==="string").map(c=>({id:String(c.id||id()),name:c.name}));
      if(!cleanCategories.length)throw new Error("Keine Kategorien gefunden");
      const valid=new Set(cleanCategories.map(c=>c.id));
      const cleanProducts=data.products.filter(p=>p&&typeof p.name==="string"&&typeof p.url==="string").map(p=>({...p,id:String(p.id||id()),categoryId:valid.has(String(p.categoryId))?String(p.categoryId):cleanCategories[0].id,priceHistory:Array.isArray(p.priceHistory)?p.priceHistory:[],imageLoading:false,imageQueued:false}));
      state.categories.splice(0,state.categories.length,...cleanCategories);state.products.splice(0,state.products.length,...cleanProducts);state.selectedCategoryId="all";state.selectedProductId=cleanProducts[0]?.id||null;save();render();notify("Backup erfolgreich importiert.");
    }catch(err){console.error(err);notify("Diese Backup-Datei ist ungültig.");}
  };
  reader.readAsText(file);
}
$("#exportButton").addEventListener("click",exportBackup);
$("#importButton").addEventListener("click",()=>$("#importFile").click());
$("#importFile").addEventListener("change",e=>{importBackup(e.target.files?.[0]);e.target.value="";});

render();
// Bestehende Produkte werden einmal mit der neuen Suchroutine neu geprüft.
state.products.forEach(p=>{if(!p.imageUrl && !p.manualImage && Number(p.imageSearchVersion)<2)enqueueImage(p);});
