"use strict";

const STORAGE_KEY = "preiswaechter-data-v1";
const $ = (selector) => document.querySelector(selector);
const state = loadState();
let toastTimer;

function id() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function loadState() {
  const fallback = { categories: [{ id: id(), name: "Allgemein" }], priorities: [{id:id(),name:"Weihnachten"},{id:id(),name:"Geburtstag"},{id:id(),name:"Ostern"}], products: [], selectedCategoryId: "all", selectedPriorityId: "all", selectedProductId: null };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!raw || !Array.isArray(raw.categories) || !Array.isArray(raw.products)) return fallback;
    const categories = raw.categories.filter(c => c && typeof c.name === "string").map(c => ({ id: String(c.id || id()), name: c.name.trim().slice(0,40) || "Kategorie" }));
    if (!categories.length) categories.push(fallback.categories[0]);
    const priorities = Array.isArray(raw.priorities)
      ? raw.priorities.filter(p => p && typeof p.name === "string").map(p => ({id:String(p.id || id()),name:p.name.trim().slice(0,40) || "Priorität"}))
      : [{id:id(),name:"Weihnachten"},{id:id(),name:"Geburtstag"},{id:id(),name:"Ostern"}];
    const validPriorityIds = new Set(priorities.map(p => p.id));
    const validIds = new Set(categories.map(c => c.id));
    const products = raw.products.filter(p => p && typeof p.name === "string" && typeof p.url === "string").map(p => {
      const { imageLoading, imageQueued, ...clean } = p;
      return {
      ...clean, id: String(p.id || id()), name: p.name, url: p.url,
      categoryId: validIds.has(String(p.categoryId)) ? String(p.categoryId) : categories[0].id,
      priorityId: validPriorityIds.has(String(p.priorityId)) ? String(p.priorityId) : "",
      priceHistory: Array.isArray(p.priceHistory) ? p.priceHistory.filter(e => Number.isFinite(Number(e.price)) && e.date).map(e => ({ price: Number(e.price), date: e.date })) : []
      };
    });
    return { categories, priorities, products, selectedCategoryId: raw.selectedCategoryId === "all" || validIds.has(raw.selectedCategoryId) ? raw.selectedCategoryId : "all", selectedPriorityId: raw.selectedPriorityId === "all" || validPriorityIds.has(raw.selectedPriorityId) ? raw.selectedPriorityId : "all", selectedProductId: raw.selectedProductId || null };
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
function priorityName(priorityId) {
  return state.priorities.find(p => p.id === priorityId)?.name || "";
}
function latestPrice(product) {
  const entries = product.priceHistory || [];
  return entries.reduce((latest, entry) => !latest || new Date(entry.date) > new Date(latest.date) ? entry : latest, null);
}
function filteredProducts() {
  const query = $("#productSearch").value.trim().toLocaleLowerCase("de");
  return state.products.filter(p =>
    (state.selectedCategoryId === "all" || p.categoryId === state.selectedCategoryId) &&
    (state.selectedPriorityId === "all" || p.priorityId === state.selectedPriorityId) &&
    (!query || p.name.toLocaleLowerCase("de").includes(query) || p.url.toLocaleLowerCase("de").includes(query))
  );
}
function renderCategories() {
  const allCount = state.products.length;
  const totalFor = products => products.reduce((sum, p) => {
    const price = latestPrice(p);
    return sum + (price && Number.isFinite(Number(price.price)) ? Number(price.price) : 0);
  }, 0);
  const rows = [`<div class="category-row"><button class="category-button ${state.selectedCategoryId === "all" ? "active" : ""}" data-action="filter" data-id="all"><span class="category-name">Alle Produkte</span><span class="category-total">${money(totalFor(state.products))}</span><span class="category-count">${allCount}</span></button></div>`];
  state.categories.forEach(c => {
    const categoryProducts = state.products.filter(p => p.categoryId === c.id);
    const count = categoryProducts.length;
    rows.push(`<div class="category-row"><button class="category-button ${state.selectedCategoryId === c.id ? "active" : ""}" data-action="filter" data-id="${esc(c.id)}"><span class="category-name">${esc(c.name)}</span><span class="category-total">${money(totalFor(categoryProducts))}</span><span class="category-count">${count}</span></button><span class="category-actions"><button class="category-action" title="Umbenennen" data-action="rename-category" data-id="${esc(c.id)}">✎</button><button class="category-action" title="Löschen" data-action="delete-category" data-id="${esc(c.id)}">×</button></span></div>`);
  });
  $("#categoryList").innerHTML = rows.join("");
  const priorityRows = [`<div class="category-row"><button class="category-button ${state.selectedPriorityId === "all" ? "active" : ""}" data-action="filter-priority" data-id="all"><span class="category-name">Alle Prioritäten</span><span class="category-count">${state.products.filter(p => p.priorityId).length}</span></button></div>`];
  state.priorities.forEach(priority => {
    const count = state.products.filter(p => p.priorityId === priority.id).length;
    priorityRows.push(`<div class="category-row"><button class="category-button ${state.selectedPriorityId === priority.id ? "active" : ""}" data-action="filter-priority" data-id="${esc(priority.id)}"><span class="category-name">${esc(priority.name)}</span><span class="category-count">${count}</span></button><span class="category-actions"><button class="category-action" title="Umbenennen" data-action="rename-priority" data-id="${esc(priority.id)}">✎</button><button class="category-action" title="Löschen" data-action="delete-priority" data-id="${esc(priority.id)}">×</button></span></div>`);
  });
  $("#priorityList").innerHTML = priorityRows.join("");
  $("#productCategory").innerHTML = state.categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  $("#productCategory").value = state.categories[0]?.id || "";
  $("#productPriority").innerHTML = '<option value="">Keine Priorität</option>' + state.priorities.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
}
function renderProducts() {
  if (!state.selectedProductId || !state.products.some(p => p.id === state.selectedProductId)) {
    state.selectedProductId = state.products[0]?.id || null;
  }
  const products = filteredProducts();
  const titleParts = [];
  if (state.selectedCategoryId !== "all") titleParts.push(categoryName(state.selectedCategoryId));
  if (state.selectedPriorityId !== "all") titleParts.push(priorityName(state.selectedPriorityId));
  $("#listTitle").textContent = titleParts.length ? titleParts.join(" · ") : "Alle Produkte";
  $("#productCount").textContent = `${state.products.length} ${state.products.length === 1 ? "Produkt" : "Produkte"}`;
  $("#summaryProducts").textContent = state.products.length;
  $("#summaryCategories").textContent = state.categories.length;
  const priced = state.products.map(latestPrice).filter(Boolean);
  $("#summaryLowest").textContent = priced.length ? money(Math.min(...priced.map(p => p.price))) : "–";
  $("#emptyProducts").classList.toggle("visible", products.length === 0);
  $("#productList").innerHTML = products.map(p => {
    const price = latestPrice(p);
    const imageMarkup = p.imageUrl
      ? `<img class="product-image" src="${esc(p.imageUrl)}" alt="${esc(p.name)}" data-product-id="${esc(p.id)}" data-original-url="${esc(p.manualImageUrl || p.imageUrl)}" data-fallback-index="0" loading="lazy" referrerpolicy="no-referrer">`
      : `<div class="product-image-placeholder ${p.imageStatus === "searching" ? "is-searching" : ""}">${p.imageStatus === "searching" ? "Suche…" : p.imageStatus === "not-found" ? "Kein Bild" : "Bild"}</div>`;
    return `<article class="product-card ${state.selectedProductId === p.id ? "selected" : ""}">
      <div class="product-image-wrap">${imageMarkup}</div>
      <div class="product-info">
        <button class="product-name" type="button" data-action="select-product" data-id="${esc(p.id)}">${esc(p.name)}</button>
        <span class="product-category">${esc(categoryName(p.categoryId))}${p.priorityId && priorityName(p.priorityId) ? ` · <span class="priority-tag">${esc(priorityName(p.priorityId))}</span>` : ""}</span>
        <strong class="product-price">${price ? money(price.price) : "Preis fehlt"}</strong>
        <span class="product-date">${price ? "Aktualisiert: " + dateText(price.date) : "Noch kein Preiseintrag"}</span>
        <a class="product-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.url)}</a>
      </div>
      <div class="product-actions">
        <select aria-label="Kategorie ändern" data-action="move-product" data-id="${esc(p.id)}">${state.categories.map(c => `<option value="${esc(c.id)}" ${p.categoryId === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
        <select aria-label="Priorität ändern" data-action="move-priority" data-id="${esc(p.id)}"><option value="">Keine Priorität</option>${state.priorities.map(pr => `<option value="${esc(pr.id)}" ${p.priorityId === pr.id ? "selected" : ""}>${esc(pr.name)}</option>`).join("")}</select>
        <button type="button" data-action="add-price" data-id="${esc(p.id)}">＋ Preis</button>
        <button type="button" data-action="retry-image" data-id="${esc(p.id)}">Bild suchen</button>
        <button type="button" data-action="manual-image" data-id="${esc(p.id)}">Bild-URL</button>
        <button type="button" data-action="edit-product" data-id="${esc(p.id)}">Bearbeiten</button>
        <button type="button" class="delete-product" data-action="delete-product" data-id="${esc(p.id)}">Löschen</button>
      </div>
    </article>`;
  }).join("");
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
$("#priorityForm").addEventListener("submit", e => {
  e.preventDefault();
  const name=$("#priorityName").value.trim();
  if (!name) return;
  if (state.priorities.some(p=>p.name.toLocaleLowerCase("de")===name.toLocaleLowerCase("de"))) return notify("Diese Priorität gibt es bereits.");
  state.priorities.push({id:id(),name});
  $("#priorityName").value="";
  save();render();notify("Priorität hinzugefügt.");
});
$("#productForm").addEventListener("submit", e => {
  e.preventDefault();
  const name=$("#productName").value.trim(),url=$("#productUrl").value.trim(),categoryId=$("#productCategory").value,priorityId=$("#productPriority").value,raw=$("#productPrice").value;
  if (!name) return notify("Bitte gib einen Produktnamen ein.");
  if (!validUrl(url)) return notify("Bitte gib eine gültige http://- oder https://-URL ein.");
  const price=priceFromInput(raw);
  if (Number.isNaN(price)) return notify("Bitte gib einen gültigen Preis ein.");
  const p={id:id(),name,url,categoryId,priorityId,imageUrl:"",imageStatus:"pending",imageCheckedAt:0,priceHistory:price===null?[]:[{price,date:new Date().toISOString()}]};
  state.products.unshift(p);state.selectedCategoryId="all";state.selectedProductId=p.id;
  e.target.reset();save();render();notify("Produkt wurde gespeichert. Bildsuche gestartet.");
  window.ProductImages?.search(p, imageUpdate);
});
$("#productSearch").addEventListener("input",renderProducts);
$("#searchAllImages")?.addEventListener("click",()=>{state.products.forEach(p=>{if(!p.imageUrl)window.ProductImages?.search(p,imageUpdate);});notify("Die Bildsuche für alle Produkte wurde gestartet.");});
$("#jumpToAdd").addEventListener("click",()=>{$("#addPanel").scrollIntoView({behavior:"smooth",block:"center"});$("#productName").focus({preventScroll:true});});
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-action]");if(!b)return;
  const {action,id:targetId}=b.dataset;
  if(action==="filter"){state.selectedCategoryId=targetId;state.selectedPriorityId="all";render();return;}
  if(action==="filter-priority"){state.selectedPriorityId=targetId;state.selectedCategoryId="all";render();return;}
  if(action==="select-product"){state.selectedProductId=targetId;renderProducts();return;}
  const p=state.products.find(x=>x.id===targetId);
  if(action==="add-price"&&p){
    const value=prompt(`Neuen Preis für „${p.name}“ in Euro eingeben:`,latestPrice(p)?.price ?? "");
    if(value===null)return;const price=priceFromInput(value);
    if(price===null||Number.isNaN(price))return notify("Bitte gib einen gültigen Preis ab 0 € ein.");
    p.priceHistory??=[];p.priceHistory.push({price,date:new Date().toISOString()});state.selectedProductId=p.id;save();render();notify("Preisverlauf aktualisiert.");return;
  }
  if(action==="edit-product"&&p){
    const name=prompt("Produktname:",p.name);if(name===null||!name.trim())return;
    const url=prompt("Produkt-URL:",p.url);if(url===null)return;if(!validUrl(url.trim()))return notify("Die URL ist ungültig.");
    const changedUrl = p.url !== url.trim();
    p.name=name.trim();
    p.url=url.trim();
    if(changedUrl){p.imageUrl="";p.imageStatus="pending";p.imageCheckedAt=0;}
    save();render();notify("Produkt aktualisiert.");
    if(changedUrl)window.ProductImages?.search(p,imageUpdate);
    return;
  }
  if(action==="retry-image"&&p){
    window.ProductImages?.search(p,imageUpdate);notify("Bildsuche gestartet.");return;
  }
  if(action==="manual-image"&&p){
    const value=prompt("Direkte Bild-URL eingeben (https://…):",p.manualImageUrl||p.imageUrl||"");
    if(value===null)return;
    try{window.ProductImages?.setManual(p,value,imageUpdate);save();renderProducts();notify("Produktbild gespeichert.");}
    catch(error){notify(error.message||"Ungültige Bild-URL.");}
    return;
  }
  if(action==="delete-product"&&p){
    if(!confirm(`„${p.name}“ und den Preisverlauf wirklich löschen?`))return;
    state.products=state.products.filter(x=>x.id!==p.id);if(state.selectedProductId===p.id)state.selectedProductId=state.products[0]?.id||null;save();render();notify("Produkt gelöscht.");return;
  }
  if(action==="rename-priority"){
    const priority=state.priorities.find(x=>x.id===targetId);if(!priority)return;
    const name=prompt("Neue Priorität:",priority.name);if(name===null||!name.trim())return;
    if(state.priorities.some(x=>x.id!==priority.id&&x.name.toLocaleLowerCase("de")===name.trim().toLocaleLowerCase("de")))return notify("Diese Priorität gibt es bereits.");
    priority.name=name.trim();save();render();notify("Priorität umbenannt.");return;
  }
  if(action==="delete-priority"){
    const priority=state.priorities.find(x=>x.id===targetId);if(!priority)return;
    if(!confirm(`Priorität „${priority.name}“ löschen? Die Produkte bleiben in ihren bisherigen Hauptkategorien und erhalten keine Priorität mehr.`))return;
    state.products.forEach(x=>{if(x.priorityId===priority.id)x.priorityId="";});
    state.priorities=state.priorities.filter(x=>x.id!==priority.id);
    if(state.selectedPriorityId===priority.id)state.selectedPriorityId="all";
    save();render();notify("Priorität gelöscht.");return;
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
  const s=e.target.closest('[data-action="move-product"],[data-action="move-priority"]');if(!s)return;
  const p=state.products.find(x=>x.id===s.dataset.id);if(!p)return;
  if(s.dataset.action==="move-product"){p.categoryId=s.value;save();render();notify("Hauptkategorie geändert.");}
  else {p.priorityId=s.value;save();render();notify("Priorität geändert. Die Hauptkategorie bleibt unverändert.");}
});

document.addEventListener("error", e => {
  const img = e.target.closest?.("img.product-image");
  if (!img) return;
  const product = state.products.find(p => p.id === img.dataset.productId);
  if (!product) return;

  // Manuell eingetragene Bilder zuerst direkt und danach über zwei Bild-Proxys laden.
  // So funktionieren auch Bildserver, die direkte Einbettungen oder Referrer blockieren.
  if (product.imageStatus === "manual") {
    const original = img.dataset.originalUrl || product.manualImageUrl || product.imageUrl;
    product.manualImageUrl = original;
    const fallbacks = [
      "https://images.weserv.nl/?url=" + encodeURIComponent(original),
      "https://wsrv.nl/?url=" + encodeURIComponent(original)
    ];
    const next = Number(img.dataset.fallbackIndex || 0);
    if (next < fallbacks.length) {
      img.dataset.fallbackIndex = String(next + 1);
      img.src = fallbacks[next];
      return;
    }
  }

  if (product.imageStatus === "manual") product.manualImageUrl = img.dataset.originalUrl || product.manualImageUrl || product.imageUrl;
  product.imageUrl = "";
  product.imageStatus = "not-found";
  product.imageError = "Das Bild konnte auch über alternative Bildserver nicht geladen werden. Prüfe, ob die Adresse direkt auf eine Bilddatei verweist.";
  save();
  renderProducts();
}, true);
function imageUpdate() { save(); renderProducts(); }
function exportBackup() {
  const payload={format:"PreisWächter-Backup",version:2,exportedAt:new Date().toISOString(),data:{categories:state.categories,priorities:state.priorities,products:state.products,selectedCategoryId:state.selectedCategoryId,selectedPriorityId:state.selectedPriorityId,selectedProductId:state.selectedProductId}};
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
      const cleanPriorities=Array.isArray(data.priorities)?data.priorities.filter(p=>p&&typeof p.name==="string").map(p=>({id:String(p.id||id()),name:p.name})):state.priorities;
      const valid=new Set(cleanCategories.map(c=>c.id)),validPriorities=new Set(cleanPriorities.map(p=>p.id));
      const cleanProducts=data.products.filter(p=>p&&typeof p.name==="string"&&typeof p.url==="string").map(p=>({...p,id:String(p.id||id()),categoryId:valid.has(String(p.categoryId))?String(p.categoryId):cleanCategories[0].id,priorityId:validPriorities.has(String(p.priorityId))?String(p.priorityId):"",priceHistory:Array.isArray(p.priceHistory)?p.priceHistory:[]}));
      state.categories.splice(0,state.categories.length,...cleanCategories);state.priorities.splice(0,state.priorities.length,...cleanPriorities);state.products.splice(0,state.products.length,...cleanProducts);state.selectedCategoryId="all";state.selectedPriorityId="all";state.selectedProductId=cleanProducts[0]?.id||null;save();render();window.ProductImages?.start(state.products,imageUpdate);notify("Backup importiert. Fehlende Bilder werden gesucht.");
    }catch(err){console.error(err);notify("Diese Backup-Datei ist ungültig.");}
  };
  reader.readAsText(file);
}
$("#exportButton").addEventListener("click",exportBackup);
$("#importButton").addEventListener("click",()=>$("#importFile").click());
$("#importFile").addEventListener("change",e=>{importBackup(e.target.files?.[0]);e.target.value="";});

render();
window.ProductImages?.start(state.products, imageUpdate);
