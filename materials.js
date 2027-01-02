import { EMPTY,
  escapeHtml, icon, formatMoq, materialLabel, extractMoqNumber, requestAuthConfirm,
  DELETE_APPROVER_EMAIL, approverMaterialsCol, logActivityEvent, currentUser, uid,
  diffMainFields, snapshotMainFields, playContentTransition, resizeImageFile,
  formatActivityDateTime, mainFeatureView, currentId, recipesLoaded, renderMain,
  materialsCol, showCloudError, trialStringListHtml, moveToTrash, recipes, relinkRecipeRows, hasModuleAccess
} from './app.js';
import {
  onSnapshot, setDoc, updateDoc, doc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { recordPanelHtml, wireRecordPanel, wireRecordRows, keepCellFocus, LIST_BESIDE, recordFilters, filterPanelHtml } from './app-shared-render.js';
import { wireTableColumns } from './col-resize.js';
import { exportMaterialsToExcel } from './materials-excel.js';
import { allergenCellHtml, openAllergenPopover, closeAllergenPopover } from './sampleSubmissions-allergens.js';
import { refreshDataCheck } from './data-check.js';
import { wireBrandBox, resetBrandBox, brandForSave } from './materials-brand.js';
import { askConfirm } from './dialogs.js';

let ingredientMaster = [];
let unsubscribeMaterials = null;
let materialsLoaded = false;
let editingMaterialId = null;
// Which ingredient the read-only "Ingredient Details" popup (openMaterialDetail)
// is currently showing -- lets its Edit button jump straight into editing
// that same ingredient without the caller (any page that can open this
// popup: Recipe Overview, Materials list, etc.) needing to pass it back.
let materialDetailCurrentId = null;
let editingMaterialImage = null; // staged photo as a data URL, or null for no photo
// This ingredient's own composition, e.g. "Curry Powder" made of Turmeric,
// Coriander, ... -- a plain array on the material doc (same deferred-shape
// idea as a Project's requirements), edited inline in the form (no separate
// Edit toggle per row, just Add/Copy/Delete -- everything is a live input).
let editingSubIngredients = [];
function blankSubIngredient(){
  return { id: uid(), type: '', size: '', sizeUnit: '', cooking: '', yieldPct: '' };
}
// Factories/companies that use this ingredient -- a plain string list, same
// add/remove/edit shape as Test Participants (see trialStringListHtml),
// just re-rendered into its own container instead of triggering a full
// page re-render, matching how editingSubIngredients above stays local
// until "+ Add to Library"/"Save Changes" actually commits it.
let editingFactories = [];
// Allergens -- the same picker as Products and the Sample Submissions table (sampleSubmissions-allergens.js): chips with an
// x, and a "+ Add" button that opens the list to tick several at once; it stays open until OK or Cancel. Anything not on the
// list can be typed in its search box and added with Enter. Saved as a comma-joined string.
let allergensEditing = [];
function getAllergens(allergens){
  if(Array.isArray(allergens)) return allergens.filter(Boolean);
  if(typeof allergens === 'string' && allergens.trim()) return allergens.split(',').map(a => a.trim()).filter(Boolean);
  return [];
}
// Read-only views: nothing recorded ("Not checked") is not the same as "None" (checked, no allergen)
const NO_ALLERGEN = /^(non|none|no allergens?|-)$/i;
function allergenViewHtml(m, withChoose){
  const list = getAllergens(m.allergens);
  if(list.length) return list.every(a => NO_ALLERGEN.test(a)) ? '<span class="alg-view">None <span class="alg-badge ok">Checked</span></span>' : escapeHtml(list.join(', '));
  const buttons = hasModuleAccess('materials')
    ? `<button type="button" class="btn btn-sm" data-allergen-none="${escapeHtml(m.id)}">No allergens</button>${withChoose ? '<button type="button" class="btn btn-sm" data-rec="add" data-target="#mf-allergenChips .ssub-allergen-add">Choose…</button>' : ''}`
    : '';
  return `<span class="alg-view"><span class="alg-badge">Not checked</span>${buttons}</span>`;
}
function markNoAllergens(id){
  saveMaterialFields(id, { allergens: 'None' });
  if(editingMaterialId === id){ allergensEditing = ['None']; renderAllergenChips(); }   // an open form must not save the old blank back
  renderMaterialTable();
  showMaterialSide();
}
function renderAllergenChips(){
  const wrap = document.getElementById('mf-allergenChips');
  if(!wrap) return;
  wrap.innerHTML = allergenCellHtml(allergensEditing.join(', '), true);
  wrap.querySelector('.ssub-allergen-add')?.addEventListener('click', e => openAllergenPopover(e.currentTarget, () => allergensEditing, list => { allergensEditing = list; renderAllergenChips(); }));
  wrap.querySelectorAll('.ssub-chip-x').forEach(b => b.addEventListener('click', () => {
    allergensEditing = allergensEditing.filter(a => a !== b.dataset.name);
    renderAllergenChips();
  }));
}

const MATERIAL_FORM_FIELD_IDS = ['mf-nameEn','mf-nameTh','mf-vendorCode','mf-vendorName','mf-manufacturer','mf-price','mf-moq','mf-usageNotes','mf-insNumber','mf-brand'];
const MATERIAL_DIFF_FIELDS = { nameEn: 'Name (EN)', nameTh: 'Name (TH)', vendorCode: 'Vendor Code', vendorName: 'Vendor Name', manufacturer: 'Manufacturer', price: 'Price', priceIsIdea: 'Idea Price', moq: 'MOQ', usageNotes: 'Usage Notes', insNumber: 'E-Number', brand: 'Brand', allergens: 'Allergens' };
let materialEditSnapshotBefore = null;
// The form field only ever holds the digits after "INS-" (that prefix is a
// fixed, non-editable label next to the input, see the "10. E-Number / INS"
// field) -- this is what turns "211" into the stored "INS-211", stripping
// a redundant "INS-"/"ins-" if someone types it anyway so it's never
// doubled up.
function formatInsNumber(raw){
  const digits = (raw || '').trim().replace(/^ins-?/i, '').trim();
  return digits ? `INS-${digits}` : '';
}

function saveMaterialToCloud(m){
  return setDoc(doc(materialsCol, m.id), m);
}

export function attachMaterialsListener(){
  unsubscribeMaterials = onSnapshot(materialsCol, snapshot => {
    ingredientMaster = snapshot.docs.map(d => d.data());
    materialsLoaded = true;
    relinkRecipeRows(recipes);
    document.dispatchEvent(new Event('forge:allergen-inputs'));
    if(mainFeatureView === 'materials') renderMaterialTable();
    if(mainFeatureView === 'dataCheck') refreshDataCheck();
    if(!currentId && !mainFeatureView && recipesLoaded) renderMain();
  }, err => {
    console.error('Forge: materials listener error', err);
    showCloudError('Failed to load the ingredient library from Firebase: ' + err.message);
  });
}

// Price / Allergens filled in from the Incomplete data page: only those fields are written
export function saveMaterialFields(id, changes){
  const existing = ingredientMaster.find(m => m.id === id);
  if(!existing) return;
  const data = { ...changes, updatedBy: currentUser?.email || '', updatedAt: Date.now() };
  if('price' in changes){
    const priceHistory = withPriceChange(existing, changes.price, data.updatedBy);
    if(priceHistory.length) data.priceHistory = priceHistory;
  }
  const after = { ...existing, ...data };
  logActivityEvent('updated', 'material', materialLabel(after), diffMainFields(existing, after, MATERIAL_DIFF_FIELDS));
  Object.assign(existing, data);    // shown at once; the listener brings the same back
  updateDoc(doc(materialsCol, id), data).catch(err => {
    console.error('Forge: failed to save the ingredient', err);
    showCloudError('Failed to save the ingredient to Firebase: ' + err.message);
  });
}

let selectedMaterialId = null;   // the ingredient shown in the panel on the right
function showMaterialSide(){
  const panel = document.getElementById('materialSide');
  const m = ingredientMaster.find(x => x.id === selectedMaterialId);
  if(!panel) return;
  document.querySelectorAll('[data-view-material]').forEach(tr => tr.setAttribute('aria-selected', String(tr.dataset.viewMaterial === selectedMaterialId)));
  panel.innerHTML = m ? recordPanelHtml({
    code: m.vendorCode, title: m.nameEn, subtitle: m.nameTh, record: m,
    photos: [{ src: m.image, alt: m.nameEn }],
    groups: [
      ['Supply', [['Brand', m.brand, '#mf-brand'], ['Vendor', m.vendorName, '#mf-vendorName'], ['Vendor code', m.vendorCode, '#mf-vendorCode'], ['Manufacturer', m.manufacturer, '#mf-manufacturer'],
        ['Price/kg', m.price !== '' && m.price != null ? `฿${m.price}${m.priceIsIdea ? ' (idea price, not confirmed)' : ''}` : '', '#mf-price'], ['MOQ', formatMoq(m.moq), '#mf-moq']]],
      ['Use', [['E-Number', m.insNumber, '#mf-insNumber'], ['Allergens', '', '', allergenViewHtml(m, true)], ['Used by', (m.factories || []).join(', '), '#materialFactoriesRows input, #materialFactoriesRows button'], ['Usage notes', m.usageNotes, '#mf-usageNotes'],
        ...((m.subIngredients || []).length ? [] : [['Sub ingredients', '', '#btnAddSubIngredient']])]]
    ],
    extraHtml: subIngredientsHtml(m)
  }) : '';
  if(m) wireRecordPanel(panel, { edit: () => startEditMaterial(m), copy: () => { fillMaterialForm(m); startCopyMaterial(m); } });
  panel.querySelector('[data-allergen-none]')?.addEventListener('click', () => markNoAllergens(m.id));
}
// ---- Columns: the ones that are mostly empty start hidden; the choice is kept in this browser ----
const OPTIONAL_COLS = { 'Code': 4, 'Vendor': 5, 'Manufacturer': 6, 'Price/kg (฿)': 7, 'MOQ': 8 };   // heading -> column number
const COLS_KEY = 'forgeIngredientCols';
function wireColumnPicker(table, pick){
  let shown = ['Price/kg (฿)'];
  try{ const saved = JSON.parse(localStorage.getItem(COLS_KEY)); if(Array.isArray(saved)) shown = saved; }catch(e){ /* unreadable: the usual columns */ }
  const heads = [...table.tHead.rows[0].cells];
  const show = () => Object.entries(OPTIONAL_COLS).forEach(([name, n]) => {
    heads[n - 1].style.display = shown.includes(name) ? '' : 'none';
    table.classList.toggle('mc-no-' + n, !shown.includes(name));
  });
  show();
  const resize = wireTableColumns(table, 'materials', {
    name: th => th.textContent.trim(),
    fixed: th => th === heads[0] ? '64px' : th === heads[heads.length - 1] ? '56px' : null
  });
  const menu = pick.querySelector('.col-pick-menu');
  menu.innerHTML = Object.keys(OPTIONAL_COLS).map(name =>
    `<label><input type="checkbox" value="${name}"${shown.includes(name) ? ' checked' : ''}> ${name}</label>`).join('');
  menu.addEventListener('change', () => {
    shown = [...menu.querySelectorAll('input:checked')].map(i => i.value);
    try{ localStorage.setItem(COLS_KEY, JSON.stringify(shown)); }catch(e){ /* storage blocked: lasts until reload */ }
    show();
    resize();
  });
}
document.addEventListener('click', e => { document.querySelectorAll('.col-pick[open]').forEach(d => { if(!d.contains(e.target)) d.open = false; }); });
document.addEventListener('keydown', e => { if(e.key === 'Escape') document.querySelectorAll('.col-pick[open]').forEach(d => { d.open = false; }); });

// ---- Filters (the panel on the left): Vendor, Manufacturer, Brand, Allergen, Used by and Missing info ----
const trimmed = v => String(v || '').trim();
const materialFilters = recordFilters({
  noun: 'ingredient',
  searchId: 'materialSearchInput', listId: 'materialFilterList', barId: 'materialFilterBar', toggleId: 'btnMaterialFilters', openKey: 'forgeMaterialFiltersOpen',
  records: () => ingredientMaster,
  matchesText: (m, q) => [m.nameEn, m.nameTh, m.vendorCode, m.vendorName, m.manufacturer, m.usageNotes].some(v => (v || '').toLowerCase().includes(q)),
  groups: [
    { key: 'vendor', title: 'Vendor', none: 'No vendor yet', of: m => trimmed(m.vendorName) },
    { key: 'maker', title: 'Manufacturer', none: 'No manufacturer yet', of: m => trimmed(m.manufacturer) },
    { key: 'brand', title: 'Brand', none: 'No brand yet', of: m => trimmed(m.brand) },
    { key: 'allergen', title: 'Allergen', of: m => getAllergens(m.allergens) },
    { key: 'usedBy', title: 'Used by', of: m => (m.factories || []).map(trimmed).filter(Boolean) }
  ],
  missing: [
    ['price', 'No price', m => m.price === '' || m.price == null],
    ['allergens', 'No allergen info', m => !getAllergens(m.allergens).length],
    ['photo', 'No photo', m => !m.image]
  ],
  render: () => renderMaterialTable()
});

export function renderMaterialTable(){
  const body = document.getElementById('materialTableBody');
  if(!body) return;
  const filtered = ingredientMaster.filter(m => materialFilters.matches(m));
  materialFilters.draw(filtered.length);
  // Most recently added first — ids are generated as "r" + a base36 timestamp
  // + random suffix, so sorting ids descending sorts by creation time.
  filtered.sort((a, b) => (b.id || '').localeCompare(a.id || ''));

  if(filtered.length === 0){
    const search = document.getElementById('materialSearchInput'), q = search.value.trim();
    const none = q ? `No ingredients match "${escapeHtml(q)}"` : 'No ingredients match the selected filters';
    body.innerHTML = `<tr><td colspan="9"><div class="material-empty">${ingredientMaster.length === 0 ? 'No ingredients in the library yet — add the first one above' : `${none}<div><button type="button" class="btn btn-sm" data-clear-search>Clear search and filters</button></div>`}</div></td></tr>`;
    body.querySelector('[data-clear-search]')?.addEventListener('click', () => {
      search.value = '';
      materialFilters.reset();
      renderMaterialTable();
      search.focus();
    });
    document.getElementById('materialCount').textContent = '';
    const side = document.getElementById('materialSide');
    if(side) side.innerHTML = '<div class="material-empty">No ingredient selected</div>';
    return;
  }

  const refocus = keepCellFocus(body, 'data-view-material');
  body.innerHTML = filtered.map(m => `
    <tr data-view-material="${escapeHtml(m.id)}">
      <td>${m.image ? `<img src="${escapeHtml(m.image)}" class="material-thumb" alt="${escapeHtml(m.nameEn)}">` : '<div class="material-thumb material-thumb-empty"></div>'}</td>
      <td>${escapeHtml(m.nameEn)}${getAllergens(m.allergens).length ? '' : '<span class="alg-badge">Allergen not checked</span>'}</td>
      <td>${escapeHtml(m.nameTh)}</td>
      <td${m.vendorCode ? '' : ' class="no-code"'}>${escapeHtml(m.vendorCode) || EMPTY}</td>
      <td>${escapeHtml(m.vendorName) || EMPTY}</td>
      <td>${escapeHtml(m.manufacturer) || EMPTY}</td>
      <td>${m.price !== '' && m.price != null ? '฿' + escapeHtml(String(m.price)) + (m.priceIsIdea ? ' <span class="mu-badge" title="Estimated price, not yet confirmed with the vendor">IDEA</span>' : '') : EMPTY}</td>
      <td>${escapeHtml(formatMoq(m.moq)) || EMPTY}</td>
      <td>
        <button class="icon-btn" data-edit-material="${escapeHtml(m.id)}" title="Edit this ingredient">${icon('pencil')}</button>
      </td>
    </tr>
  `).join('');

  body.querySelectorAll('[data-edit-material]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-material');
      const m = ingredientMaster.find(x => x.id === id);
      if(m) startEditMaterial(m);
    });
  });
  document.getElementById('materialCount').textContent = `${filtered.length} ingredient${filtered.length === 1 ? '' : 's'}, newest first`;
  wireRecordRows(body, 'data-view-material', id => {
    selectedMaterialId = id;
    if(LIST_BESIDE.matches) showMaterialSide();
    else openMaterialDetail(ingredientMaster.find(x => x.id === id));
  }, id => {
    const item = ingredientMaster.find(x => x.id === id);
    if(item) startEditMaterial(item);
  });
  refocus();
  // Double-click a row to edit it (on narrow screens the first click already opens the detail pop-up)
  body.querySelectorAll('[data-view-material]').forEach(tr => tr.addEventListener('dblclick', e => {
    const m = ingredientMaster.find(x => x.id === tr.getAttribute('data-view-material'));
    if(!m || e.target.closest('button')) return;
    window.getSelection()?.removeAllRanges();
    startEditMaterial(m);
  }));
  if(!filtered.some(x => x.id === selectedMaterialId)) selectedMaterialId = filtered[0].id;   // the panel only shows what is in the list
  showMaterialSide();
}

export function mountMaterialsView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  main.innerHTML = `
    <div class="card lib-page page-flat" id="libPage">
      <div class="material-search page-bar" style="display:flex;gap:8px;align-items:center;">
        <h1 class="page-title">Ingredients</h1>
        <input type="search" id="materialSearchInput" aria-label="Search ingredients" placeholder="Search name, code, vendor, usage notes…" style="flex:1;">
        <details class="col-pick" id="materialColPick"><summary class="btn btn-sm">Columns ${icon('chevron-down', 12)}</summary><div class="col-pick-menu"></div></details>
        <button type="button" class="btn btn-sm" id="btnMaterialDataCheck">Incomplete data</button>
        <button type="button" class="btn btn-sm" id="btnExportMaterialsExcel">${icon('download', 14)} Export Excel</button>
        <button type="button" class="btn btn-primary btn-sm page-new" id="btnShowAddMaterial">${icon('plus', 14)} <span class="page-new-long">New Ingredient</span><span class="page-new-short">New</span></button>
      </div>
      <div class="material-add-form" id="materialAddForm" style="display:none;">
        <div class="card-title" id="materialFormTitle" style="font-size:13px;margin-bottom:10px;">New Ingredient</div>
        <details class="form-sec" open><summary>Basics</summary><div class="form-sec-body">
        <div class="grid-3">
          <div class="field">
            <label>1. Ingredient Name (English)*</label>
            <input type="text" id="mf-nameEn" placeholder="e.g. Vegan Mayonnaise">
          </div>
          <div class="field">
            <label>2. Ingredient Name (Thai)*</label>
            <input type="text" id="mf-nameTh" placeholder="Thai name">
          </div>
          <div class="field">
            <label>3. Brand (optional)</label>
            <div class="brand-wrap">
              <input type="text" id="mf-brand" placeholder="e.g. Kite" autocomplete="off">
              <div class="ing-suggestions" id="brandSuggest"></div>
            </div>
            <div id="brandHint"></div>
          </div>
        </div>
        </div></details>
        <details class="form-sec"><summary>Supplier, price and photo</summary><div class="form-sec-body">
        <div class="grid-3">
          <div class="field">
            <label>4. Vendor Code (from supplier)</label>
            <input type="text" id="mf-vendorCode" placeholder="e.g. RM-00123">
          </div>
          <div class="field">
            <label>5. Vendor Name</label>
            <input type="text" id="mf-vendorName" list="customerDatalist" placeholder="e.g. ABC Co., Ltd.">
          </div>
          <div class="field">
            <label>6. Manufacturer Name (if any)</label>
            <input type="text" id="mf-manufacturer" list="customerDatalist" placeholder="e.g. XYZ Manufacturing">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>7. Price/kg (฿)</label>
            <input type="number" id="mf-price" min="0" step="0.01" placeholder="0.00">
            <label class="mu-autocreate-label" style="margin-top:6px;" title="Mark this as an estimated price, not yet confirmed with the vendor">
              <input type="checkbox" id="mf-priceIsIdea"> Idea Price (not confirmed)
            </label>
          </div>
          <div class="field">
            <label>8. MOQ/kg (if any)</label>
            <input type="number" id="mf-moq" min="0" step="0.01" placeholder="e.g. 25">
          </div>
          <div class="field">
            <label>9. Photo (optional)</label>
            <input type="file" id="mf-image" accept="image/*">
            <div style="display:flex;align-items:center;gap:10px;margin-top:6px;">
              <img id="mf-imagePreview" style="display:none;width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">
              <button type="button" class="btn btn-sm" id="btnRemoveMaterialImage" style="display:none;">Remove photo</button>
            </div>
          </div>
        </div>
        </div></details>
        <details class="form-sec"><summary>Notes, allergens and sub ingredients</summary><div class="form-sec-body">
        <div class="field">
          <label>10. Usage Notes (optional)</label>
          <textarea id="mf-usageNotes" rows="2" placeholder="e.g. Hydrate for 10 min before mixing; max 2% of batch weight"></textarea>
        </div>
        <div class="field">
          <label>11. E-Number / INS (optional)</label>
          <div class="ins-number-row">
            <span class="ins-number-prefix">INS-</span>
            <input type="text" id="mf-insNumber" placeholder="e.g. 211">
          </div>
        </div>
        <div class="field">
          <label>12. Allergens (optional)</label>
          <div class="pf-allergen-picker">
            <div class="pf-allergen-chips" id="mf-allergenChips"></div>
          </div>
        </div>
        <div class="field">
          <label>13. Factories/Companies Using This Material (optional)</label>
          <div id="materialFactoriesRows"></div>
        </div>
        <div class="field">
          <label>14. Sub Ingredients (optional)</label>
          <div class="flavor-table-scroll">
            <table class="flavor-table" id="subIngredientsTable">
              <thead><tr><th>Type</th><th>Size</th><th>Unit</th><th>Cooking</th><th>% Yield</th><th></th></tr></thead>
              <tbody id="subIngredientsBody"></tbody>
            </table>
          </div>
          <button class="btn btn-sm add-row-btn" type="button" id="btnAddSubIngredient">+ Add Sub Ingredient</button>
        </div>
        </div></details>
        <div class="lib-form-actions">
        <button class="btn btn-primary btn-sm" id="btnAddMaterial">+ Add to Library</button>
        <button class="btn btn-sm" id="btnCancelEditMaterial" style="display:none;">Cancel</button>
        <button type="button" class="btn btn-sm" id="btnCopyMaterial" style="display:none;">${icon('copy', 14)} Copy as new</button>
        <button type="button" class="btn btn-sm btn-danger" id="btnDeleteMaterial" style="display:none;">${icon('x', 14)} Delete</button>
        <span class="ing-hint" id="materialFormError"></span>
        </div>
      </div>

      <div class="lib-body">
      ${filterPanelHtml('btnMaterialFilters', 'materialFilterList')}
      <div class="lib-list">
        <div class="pfl-bar" id="materialFilterBar"></div>
        <table class="material-table">
          <thead>
            <tr>
              <th>Photo</th>
              <th>English</th>
              <th>Thai</th>
              <th>Code</th>
              <th>Vendor</th>
              <th>Manufacturer</th>
              <th>Price/kg (฿)</th>
              <th>MOQ</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="materialTableBody"></tbody>
        </table>
        <p class="lib-count" id="materialCount"></p>
      </div>
      <aside class="lib-side" id="materialSide" aria-label="Selected ingredient"></aside>
      </div>
    </div>
  `;

  wireColumnPicker(document.getElementById('materialTableBody').closest('table'), document.getElementById('materialColPick'));
  document.getElementById('materialSearchInput').addEventListener('input', renderMaterialTable);
  document.getElementById('btnExportMaterialsExcel').addEventListener('click', () => exportMaterialsToExcel(ingredientMaster));
  document.getElementById('btnCancelEditMaterial').addEventListener('click', cancelEditMaterial);
  document.getElementById('btnCopyMaterial').addEventListener('click', () => {
    const m = ingredientMaster.find(x => x.id === editingMaterialId);
    if(m) startCopyMaterial(m);
  });
  document.getElementById('btnDeleteMaterial').addEventListener('click', () => {
    const m = ingredientMaster.find(x => x.id === editingMaterialId);
    if(m) deleteMaterial(m);
  });
  document.getElementById('btnShowAddMaterial').addEventListener('click', () => {
    setMaterialFormOpen(true);
    document.getElementById('mf-nameEn').scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('mf-nameEn').focus();
  });
  document.getElementById('mf-image').addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    const errEl = document.getElementById('materialFormError');
    try{
      setMaterialImagePreview(await resizeImageFile(file, 200));
      errEl.textContent = '';
    }catch(err){
      errEl.textContent = err.message || 'Could not read that image file';
    }
  });
  document.getElementById('btnRemoveMaterialImage').addEventListener('click', () => {
    document.getElementById('mf-image').value = '';
    setMaterialImagePreview(null);
  });
  document.getElementById('btnAddSubIngredient').addEventListener('click', () => {
    editingSubIngredients.push(blankSubIngredient());
    renderSubIngredientsTable();
  });
  document.getElementById('btnAddMaterial').addEventListener('click', () => {
    const nameEn = document.getElementById('mf-nameEn').value.trim();
    const nameTh = document.getElementById('mf-nameTh').value.trim();
    const errEl = document.getElementById('materialFormError');
    if(!nameEn || !nameTh){
      errEl.textContent = 'Please enter both the English and Thai ingredient names';
      return;
    }
    errEl.textContent = '';
    const brandPick = brandForSave();
    const existing = editingMaterialId ? ingredientMaster.find(m => m.id === editingMaterialId) : null;
    const priceHistory = withPriceChange(existing, document.getElementById('mf-price').value.trim(), currentUser?.email || '');
    const materialAfter = {
      id: editingMaterialId || uid(),
      nameEn,
      nameTh,
      vendorCode: document.getElementById('mf-vendorCode').value.trim(),
      vendorName: document.getElementById('mf-vendorName').value.trim(),
      manufacturer: document.getElementById('mf-manufacturer').value.trim(),
      price: document.getElementById('mf-price').value.trim(),
      priceIsIdea: document.getElementById('mf-priceIsIdea').checked,
      moq: document.getElementById('mf-moq').value.trim(),
      usageNotes: document.getElementById('mf-usageNotes').value.trim(),
      insNumber: formatInsNumber(document.getElementById('mf-insNumber').value),
      brand: brandPick.brand,
      allergens: allergensEditing.join(', '),
      factories: editingFactories.map(f => (f || '').trim()).filter(Boolean),
      subIngredients: editingSubIngredients.map(si => ({...si})),
      image: editingMaterialImage || '',
      ...(priceHistory.length ? { priceHistory } : {}),
      createdBy: existing?.createdBy || currentUser?.email || '',
      createdAt: existing?.createdAt || Date.now(),
      updatedBy: currentUser?.email || '',
      updatedAt: Date.now()
    };
    saveMaterialToCloud(materialAfter);
    brandPick.addToCompanies();
    selectedMaterialId = materialAfter.id;
    if(!materialFilters.matches(materialAfter)) materialFilters.reset();   // what was just saved must not be hidden by a filter
    logActivityEvent(existing ? 'updated' : 'created', 'material', materialLabel(materialAfter), existing ? diffMainFields(materialEditSnapshotBefore, materialAfter, MATERIAL_DIFF_FIELDS) : []);
    cancelEditMaterial();
    renderMaterialTable();
    document.querySelector(`[data-view-material="${CSS.escape(selectedMaterialId)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  wireBrandBox(() => editingMaterialId);
  cancelEditMaterial();
  materialFilters.wire();
  renderMaterialTable();
  playContentTransition(main);
}

// Price per kg of what is left after a Sub Ingredient's yield: the library Price/kg divided by (% Yield / 100) -- e.g. ฿250 at 90%
// yield is ฿277.78 per kg of the prepared ingredient. "-" when there is no price or no usable yield.
export function subIngredientPrice(m, si){
  const price = parseFloat(m && m.price), y = parseFloat(si && si.yieldPct);
  if(!(price >= 0) || !(y > 0)) return '-';
  return '฿' + (price / (y / 100)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function subIngredientsHtml(m){
  return (m.subIngredients || []).length ? `
      <div class="material-detail-notes-label">Sub Ingredients</div>
      <div class="flavor-table-scroll">
      <table class="flavor-table">
        <thead><tr><th>Type</th><th>Size</th><th>Unit</th><th>Cooking</th><th>% Yield</th><th title="Price/kg divided by the % Yield">Price/kg (after yield)</th></tr></thead>
        <tbody>${m.subIngredients.map(si => `
          <tr>
            <td>${escapeHtml(si.type) || EMPTY}</td>
            <td>${escapeHtml(si.size) || EMPTY}</td>
            <td>${escapeHtml(si.sizeUnit) || EMPTY}</td>
            <td>${escapeHtml(si.cooking) || EMPTY}</td>
            <td>${si.yieldPct !== '' && si.yieldPct != null ? escapeHtml(si.yieldPct) + '%' : EMPTY}</td>
            <td>${escapeHtml(subIngredientPrice(m, si))}</td>
          </tr>
        `).join('')}</tbody>
      </table>
      </div>
    ` : '';
}
export function openMaterialDetail(m){
  materialDetailCurrentId = m.id;
  const body = document.getElementById('materialDetailBody');
  const rows = [
    ['Brand', m.brand],
    ['Vendor Code', m.vendorCode],
    ['Vendor Name', m.vendorName],
    ['Manufacturer', m.manufacturer],
    ['Price/kg', (m.price !== '' && m.price != null) ? `฿${m.price}${m.priceIsIdea ? ' (Idea Price — not confirmed)' : ''}` : ''],
    ['MOQ', formatMoq(m.moq)],
    ['E-Number', m.insNumber]
  ].map(([label, value]) => `
    <dt>${escapeHtml(label)}</dt>
    <dd>${escapeHtml(value) || EMPTY}</dd>
  `).join('');

  body.innerHTML = `
    <div class="material-detail-photo">
      ${m.image ? `<img src="${escapeHtml(m.image)}" alt="${escapeHtml(m.nameEn)}">` : '<div class="material-detail-photo-empty"></div>'}
    </div>
    <div class="material-detail-title">${escapeHtml(m.nameEn)} / ${escapeHtml(m.nameTh)}</div>
    <dl class="material-detail-list">${rows}</dl>
    ${m.usageNotes ? `
      <div class="material-detail-notes-label">Usage Notes</div>
      <div class="material-detail-notes">${escapeHtml(m.usageNotes)}</div>
    ` : ''}
    <div class="material-detail-notes-label">Allergens</div>
    <div class="material-detail-notes">${allergenViewHtml(m)}</div>
    ${(m.factories || []).length ? `
      <div class="material-detail-notes-label">Factories/Companies Using This Material</div>
      <div class="material-detail-notes">${m.factories.map(f => escapeHtml(f)).join(', ')}</div>
    ` : ''}
    ${subIngredientsHtml(m)}
    <div class="material-detail-activity">
      ${m.createdBy ? `<div>Created by ${escapeHtml(m.createdBy)}${m.createdAt ? ' · ' + escapeHtml(formatActivityDateTime(m.createdAt)) : ''}</div>` : ''}
      ${m.updatedBy ? `<div>Last edited by ${escapeHtml(m.updatedBy)}${m.updatedAt ? ' · ' + escapeHtml(formatActivityDateTime(m.updatedAt)) : ''}</div>` : ''}
    </div>
  `;
  body.querySelector('[data-allergen-none]')?.addEventListener('click', () => { markNoAllergens(m.id); openMaterialDetail(m); });
  document.getElementById('materialDetailModalOverlay').classList.add('open');
}

export function closeMaterialDetail(){
  document.getElementById('materialDetailModalOverlay').classList.remove('open');
}

// Called after the caller has already navigated to the Ingredient Library
// view (mounting its form) and closed this popup -- loads whichever
// ingredient the popup was showing into that form for editing, same as
// clicking its row's own pencil icon would.
export function editMaterialFromDetail(){
  const m = ingredientMaster.find(x => x.id === materialDetailCurrentId);
  if(m) startEditMaterial(m);
}

function setMaterialImagePreview(dataUrl){
  const img = document.getElementById('mf-imagePreview');
  const removeBtn = document.getElementById('btnRemoveMaterialImage');
  editingMaterialImage = dataUrl || null;
  if(dataUrl){
    img.src = dataUrl;
    img.style.display = 'block';
    removeBtn.style.display = 'inline-flex';
  } else {
    img.src = '';
    img.style.display = 'none';
    removeBtn.style.display = 'none';
  }
}

function fillMaterialForm(m){
  document.getElementById('mf-nameEn').value = m.nameEn || '';
  document.getElementById('mf-nameTh').value = m.nameTh || '';
  document.getElementById('mf-vendorCode').value = m.vendorCode || '';
  document.getElementById('mf-vendorName').value = m.vendorName || '';
  document.getElementById('mf-manufacturer').value = m.manufacturer || '';
  document.getElementById('mf-price').value = m.price || '';
  document.getElementById('mf-priceIsIdea').checked = !!m.priceIsIdea;
  document.getElementById('mf-moq').value = extractMoqNumber(m.moq);
  document.getElementById('mf-usageNotes').value = m.usageNotes || '';
  document.getElementById('mf-insNumber').value = (m.insNumber || '').replace(/^INS-/i, '');
  document.getElementById('mf-brand').value = m.brand || '';
  resetBrandBox();
  document.getElementById('mf-image').value = '';
  setMaterialImagePreview(m.image || null);
  editingSubIngredients = (m.subIngredients || []).map(si => ({...si}));
  renderSubIngredientsTable();
  editingFactories = Array.isArray(m.factories) ? [...m.factories] : [];
  renderMaterialFactoriesList();
  allergensEditing = getAllergens(m.allergens);
  renderAllergenChips();
  closeAllergenPopover();
}

function subIngredientRowHtml(si){
  return `
    <tr data-sub-id="${escapeHtml(si.id)}">
      <td><input type="text" class="sub-ing-type" value="${escapeHtml(si.type||'')}" placeholder="e.g. Dice"></td>
      <td><input type="text" class="sub-ing-size" value="${escapeHtml(si.size||'')}" placeholder="e.g. 2-3"></td>
      <td><input type="text" class="sub-ing-sizeUnit" list="unitsDatalist" value="${escapeHtml(si.sizeUnit||'')}" placeholder="e.g. g"></td>
      <td><input type="text" class="sub-ing-cooking" list="cookingMethodDatalist" value="${escapeHtml(si.cooking||'')}" placeholder="e.g. Deep Fry, Steam, Microwave…"></td>
      <td><input type="number" class="sub-ing-yield" value="${escapeHtml(si.yieldPct||'')}" step="any" min="0" max="100" placeholder="e.g. 92"></td>
      <td>
        <button type="button" class="icon-btn" title="Copy this row" data-role="copy-sub-ingredient">${icon('copy')}</button>
        <button type="button" class="icon-btn" title="Delete this row" data-role="remove-sub-ingredient">${icon('x')}</button>
      </td>
    </tr>
  `;
}

function renderSubIngredientsTable(){
  const body = document.getElementById('subIngredientsBody');
  if(!body) return;
  body.innerHTML = editingSubIngredients.length
    ? editingSubIngredients.map(subIngredientRowHtml).join('')
    : `<tr><td colspan="6"><div class="overview-empty">No sub ingredients yet</div></td></tr>`;
  body.querySelectorAll('tr[data-sub-id]').forEach(row => {
    const si = editingSubIngredients.find(x => x.id === row.dataset.subId);
    if(!si) return;
    row.querySelector('.sub-ing-type').addEventListener('change', e => { si.type = e.target.value.trim(); });
    row.querySelector('.sub-ing-size').addEventListener('change', e => { si.size = e.target.value.trim(); });
    row.querySelector('.sub-ing-sizeUnit').addEventListener('change', e => { si.sizeUnit = e.target.value.trim(); });
    row.querySelector('.sub-ing-cooking').addEventListener('change', e => { si.cooking = e.target.value.trim(); });
    row.querySelector('.sub-ing-yield').addEventListener('change', e => { si.yieldPct = e.target.value.trim(); });
    row.querySelector('[data-role="copy-sub-ingredient"]').addEventListener('click', () => {
      editingSubIngredients.splice(editingSubIngredients.indexOf(si) + 1, 0, { ...si, id: uid() });
      renderSubIngredientsTable();
    });
    row.querySelector('[data-role="remove-sub-ingredient"]').addEventListener('click', () => {
      editingSubIngredients = editingSubIngredients.filter(x => x.id !== si.id);
      renderSubIngredientsTable();
    });
  });
}

function renderMaterialFactoriesList(){
  const wrap = document.getElementById('materialFactoriesRows');
  if(!wrap) return;
  wrap.innerHTML = trialStringListHtml(editingFactories, true, 'mf-factory-input', 'material-factory', 'e.g. ABC Co., Ltd.', 'customerDatalist');
  wrap.querySelector('[data-role="add-material-factory"]')?.addEventListener('click', () => {
    editingFactories.push('');
    renderMaterialFactoriesList();
  });
  wrap.querySelectorAll('[data-role="remove-material-factory"]').forEach(btn => {
    btn.addEventListener('click', () => {
      editingFactories.splice(parseInt(btn.dataset.idx, 10), 1);
      renderMaterialFactoriesList();
    });
  });
  wrap.querySelectorAll('.mf-factory-input').forEach((input, idx) => {
    input.addEventListener('change', () => { editingFactories[idx] = input.value.trim(); });
  });
}

// The last price changes of an ingredient, kept on it so the Home page can say which recipes they affect
function withPriceChange(existing, price, by){
  const history = existing?.priceHistory || [];
  const from = parseFloat(existing?.price), to = parseFloat(price);
  if(!isFinite(from) || !isFinite(to) || from === to) return history;
  return [...history, { from: String(existing.price), to: price, at: Date.now(), by }].slice(-10);
}

// The add / edit form is folded away until "Add Ingredient" (or Edit on a row) opens it, and folds again after Save or Cancel
function setMaterialFormOpen(open){
  const form = document.getElementById('materialAddForm');
  if(form) form.style.display = open ? '' : 'none';
  document.getElementById('libPage')?.classList.toggle('form-open', open);   // the form has the page to itself
  const btn = document.getElementById('btnShowAddMaterial');
  if(btn) btn.style.display = open ? 'none' : '';
  if(open) document.getElementById('btnCancelEditMaterial').style.display = 'inline-flex';
}

// Copy and Delete only show while an existing ingredient is being edited
function showEditMaterialActions(show){
  ['btnCopyMaterial', 'btnDeleteMaterial'].forEach(id => { document.getElementById(id).style.display = show ? '' : 'none'; });
}

async function deleteMaterial(m){
  const id = m.id;
  if(!await askConfirm(`Permanently remove "${materialLabel(m)}" from the ingredient library?`, { title: 'Remove ingredient?', ok: 'Remove', danger: true })) return;
  requestAuthConfirm(
    'Confirm Deletion',
    `Enter the approver's email and password to permanently remove "${materialLabel(m)}" from the ingredient library`,
    () => {},
    {
      requireEmail: DELETE_APPROVER_EMAIL,
      approverAction: () => moveToTrash('ingredientMaster', id, m, materialLabel(m))
        .then(() => deleteDoc(doc(approverMaterialsCol, id)))
        .then(() => logActivityEvent('deleted', 'material', materialLabel(m)))
        .then(() => { if(editingMaterialId === id && document.getElementById('materialAddForm')) cancelEditMaterial(); })
    }
  );
}

function startEditMaterial(m){
  showEditMaterialActions(true);
  setMaterialFormOpen(true);
  editingMaterialId = m.id;
  materialEditSnapshotBefore = snapshotMainFields(m, MATERIAL_DIFF_FIELDS);
  fillMaterialForm(m);
  document.getElementById('materialFormTitle').innerHTML = `${icon('pencil')} Editing: ${escapeHtml(materialLabel(m))}`;
  document.getElementById('btnAddMaterial').textContent = 'Save Changes';
  document.getElementById('btnCancelEditMaterial').style.display = 'inline-flex';
  document.getElementById('materialFormError').textContent = '';
  document.getElementById('mf-nameEn').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('mf-nameEn').focus();
}

function startCopyMaterial(m){
  setMaterialFormOpen(true);
  showEditMaterialActions(false);
  editingMaterialId = null;
  materialEditSnapshotBefore = null;
  document.getElementById('materialFormTitle').innerHTML = `${icon('copy')} Copy of "${escapeHtml(materialLabel(m))}" — review and add as new`;
  document.getElementById('btnAddMaterial').textContent = '+ Add to Library';
  document.getElementById('btnCancelEditMaterial').style.display = 'inline-flex';
  document.getElementById('materialFormError').textContent = '';
  document.getElementById('mf-nameEn').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('mf-nameEn').focus();
}

function cancelEditMaterial(){
  showEditMaterialActions(false);
  editingMaterialId = null;
  materialEditSnapshotBefore = null;
  MATERIAL_FORM_FIELD_IDS.forEach(id => { document.getElementById(id).value = ''; });
  resetBrandBox();
  document.getElementById('mf-priceIsIdea').checked = false;
  document.getElementById('mf-image').value = '';
  setMaterialImagePreview(null);
  editingSubIngredients = [];
  renderSubIngredientsTable();
  editingFactories = [];
  renderMaterialFactoriesList();
  allergensEditing = [];
  renderAllergenChips();
  closeAllergenPopover();
  document.getElementById('materialFormTitle').textContent = 'New Ingredient';
  document.getElementById('btnAddMaterial').textContent = '+ Add to Library';
  document.getElementById('btnCancelEditMaterial').style.display = 'none';
  document.getElementById('materialFormError').textContent = '';
  setMaterialFormOpen(false);
}

// Tears down the materials Firestore listener and resets all Materials
// state to empty — called from the shared sign-out handler in app.js, kept
// here so that handler doesn't need write access to bindings this module
// owns (same pattern as trials.js's resetTrialsState).
export function resetMaterialsState(){
  if(unsubscribeMaterials){ unsubscribeMaterials(); unsubscribeMaterials = null; }
  materialsLoaded = false;
  ingredientMaster = [];
}

export { ingredientMaster, unsubscribeMaterials };
