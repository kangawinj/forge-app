import {
  escapeHtml, icon, requestAuthConfirm,
  DELETE_APPROVER_EMAIL, approverProductsCol, logActivityEvent, currentUser, uid,
  diffMainFields, snapshotMainFields, playContentTransition, resizeImageFile,
  formatActivityDateTime, mainFeatureView, currentId, recipesLoaded, renderMain,
  productsCol, showCloudError, isCurrentUserAdmin, db, metaLists, metaItemName, autoGrowTextarea,
  moveToTrash, bangkokTodayStr
} from './app.js';
import { companyTypes } from './reflists-company-profile.js';
import { allergenCellHtml, openAllergenPopover, closeAllergenPopover } from './sampleSubmissions-allergens.js';
import {
  onSnapshot, setDoc, doc, deleteDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { recordPanelHtml, wireRecordPanel, wireRecordRows, LIST_BESIDE } from './app-shared-render.js';
import { exportProductsToExcel } from './products-excel.js';
import { openRecipeFromDashboard } from './app-dashboard.js';
import { renderRecipeLinkForm, linkedRecipeId, linkStatus, recipeLinkPanelHtml, acknowledgeRecipe, completeLinkRows, refreshAdjustedNote } from './products-recipe-link.js';

export let productList = [];
let unsubscribeProducts = null;
let productsLoaded = false;
let editingProductId = null;
let editingRmImage = null; // staged photo as a data URL, or null for no photo
let editingIdeaMenuImage = null;

// Composition (Approx.) -- a table of rows instead of free text, per the
// user's request: each row is one composition item, optionally broken
// down into up to 2 further sub-ingredient levels (e.g. Main="Sauce Mix",
// Sub 1="Soy Sauce", Sub 2="Dark Soy Sauce", %=15), plus its own %. Staged
// in this array while the add/edit form is open, same "editing draft"
// pattern as editingRmImage/editingIdeaMenuImage above -- there's only
// ever one Product form on screen at a time (materials.js's "always-open
// single form" pattern), so one module-level array is enough.
let compositionRowsEditing = [];
function blankCompositionRow(){
  return { id: uid(), main: '', sub1: '', sub2: '', pct: '' };
}
// A product saved before Composition became a table has it as a plain
// string -- carried forward as a single row's Main Ingredient (with Sub
// 1/Sub 2/% left blank) rather than dropped, same treatment Sample
// Submissions' Docs and Projects' Certificate give their own
// pre-checklist/table values.
function getComposition(comp){
  if(Array.isArray(comp)){
    return comp.length ? comp.map(r => ({ id: r?.id || uid(), main: r?.main || '', sub1: r?.sub1 || '', sub2: r?.sub2 || '', pct: r?.pct ?? '', ...(r?.src ? { src: r.src, ...(r.level ? { level: r.level } : {}), ...(r.base != null ? { base: r.base, auto: r.auto } : {}) } : {}) })) : [blankCompositionRow()];
  }
  if(typeof comp === 'string' && comp.trim()) return [{ id: uid(), main: comp, sub1: '', sub2: '', pct: '' }];
  return [blankCompositionRow()];
}
// Plain-text summary for the read-only detail modal.
const compositionPath = r => [r.main, r.sub1, r.sub2].filter(Boolean);
// is row a sub-ingredient of the line "above" (its names lead with that line's names)
const isUnder = (row, above) => {
  const own = compositionPath(row), head = compositionPath(above);
  return head.length > 0 && own.length > head.length && head.every((n, i) => own[i] === n);
};
// One ingredient per text line; a sub-ingredient is indented with a dash under its main one. The indent is an em space, which
// is kept in tables, print-outs and Excel alike. A main name that has no line of its own is written once as a heading.
function compositionSummaryText(comp){
  const out = [];
  let open = [];   // the names the lines written so far sit under
  const write = (depth, text) => out.push(depth ? `${'\u2003'.repeat(depth)}– ${text}` : text);
  getComposition(comp)
    .filter(r => r.main || r.sub1 || r.sub2 || r.pct !== '')
    .forEach(r => {
      const path = compositionPath(r);
      const depth = Math.max(0, path.length - 1);
      for(let d = 0; d < depth; d++){
        if(open[d] === path[d]) continue;
        write(d, path[d]);
        open = path.slice(0, d + 1);
      }
      const name = path[depth] || '';
      write(depth, r.pct !== '' && r.pct != null ? `${name} ${r.pct}%`.trim() : name);
      open = path;
    });
  return out.join('\n');
}
function updateCompositionTotal(){
  refreshAdjustedNote(compositionRowsEditing);
  const cell = document.getElementById('pf-compositionTotal');
  if(!cell) return;
  // a sub-ingredient's figure is already inside the line above it, so only lines with no figure above them are added up
  const top = compositionRowsEditing.filter(r => !compositionRowsEditing.some(o => String(o.pct) !== '' && isUnder(r, o)));
  const figures = top.map(r => parseFloat(r.pct)).filter(n => !Number.isNaN(n));
  cell.textContent = figures.length ? `${Math.round(figures.reduce((a, b) => a + b, 0) * 100) / 100}%` : '-';
}
function renderCompositionRows(){
  const body = document.getElementById('pf-compositionRows');
  if(!body) return;
  body.innerHTML = compositionRowsEditing.map(row => `
    <tr data-row-id="${escapeHtml(row.id)}">
      <td><input type="text" class="pf-comp-field" data-field="main" value="${escapeHtml(row.main)}" placeholder="e.g. Sauce Mix"></td>
      <td><input type="text" class="pf-comp-field" data-field="sub1" value="${escapeHtml(row.sub1)}" placeholder="e.g. Soy Sauce"></td>
      <td><input type="text" class="pf-comp-field" data-field="sub2" value="${escapeHtml(row.sub2)}" placeholder="optional"></td>
      <td><input type="number" class="pf-comp-field" data-field="pct" value="${escapeHtml(row.pct)}" min="0" max="100" step="any" placeholder="%"></td>
      <td>${compositionRowsEditing.length > 1 ? `<button type="button" class="icon-btn" data-role="remove-composition-row" title="Remove this row">${icon('x')}</button>` : ''}</td>
    </tr>
  `).join('');
  body.querySelectorAll('.pf-comp-field').forEach(el => {
    el.addEventListener('change', () => {
      const row = compositionRowsEditing.find(r => r.id === el.closest('tr').dataset.rowId);
      if(row) row[el.dataset.field] = el.value.trim();
      updateCompositionTotal();   // the names decide which lines are sub-ingredients
    });
    if(el.dataset.field === 'pct') el.addEventListener('input', () => {
      const row = compositionRowsEditing.find(r => r.id === el.closest('tr').dataset.rowId);
      if(row) row.pct = el.value.trim();
      if(row?.src) acknowledgeRecipe(compositionRowsEditing);
      updateCompositionTotal();
    });
  });
  updateCompositionTotal();
  body.querySelectorAll('[data-role="remove-composition-row"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const rowId = btn.closest('tr').dataset.rowId;
      compositionRowsEditing = compositionRowsEditing.filter(r => r.id !== rowId);
      if(!compositionRowsEditing.length) compositionRowsEditing = [blankCompositionRow()];
      renderCompositionRows();
    });
  });
}

// Allergens -- a search + multi-tick picker sourced from the Food
// Allergens reference chart's 25 categories (see FOOD_ALLERGEN_COLUMNS
// in reflists.js), plus free text for anything not on that list. Kept
// as a comma-joined string on save -- the same shape this field always
// saved as, so nothing downstream that reads p.allergens as plain text
// (Sample Submissions' spec table, the product detail view) needs to
// change. Staged the same "editing draft" way as compositionRowsEditing.
let allergensEditing = [];
function getAllergens(allergens){
  if(Array.isArray(allergens)) return allergens.filter(Boolean);
  if(typeof allergens === 'string' && allergens.trim()) return allergens.split(',').map(a => a.trim()).filter(Boolean);
  return [];
}
// The same Allergen picker as the Sample Submissions table (sampleSubmissions-allergens.js): chips with an x, and a "+ Add" button
// that opens the list of Food Allergens categories to tick (several at once) and keep open until OK; anything else can be typed in
// the list's search box and added with Enter.
function renderAllergenChips(){
  const wrap = document.getElementById('pf-allergenChips');
  if(!wrap) return;
  wrap.innerHTML = allergenCellHtml(allergensEditing.join(', '), true);
  wrap.querySelector('.ssub-allergen-add')?.addEventListener('click', e => openAllergenPopover(e.currentTarget, () => allergensEditing, list => { allergensEditing = list; renderAllergenChips(); }));
  wrap.querySelectorAll('.ssub-chip-x').forEach(b => b.addEventListener('click', () => {
    allergensEditing = allergensEditing.filter(a => a !== b.dataset.name);
    renderAllergenChips();
  }));
}

const PRODUCT_FORM_FIELD_IDS = [
  'pf-name', 'pf-sampleCode', 'pf-productType', 'pf-ideaMenuName', 'pf-description',
  'pf-cookingInstruction', 'pf-processedArea',
  'pf-factory', 'pf-size', 'pf-packingStyle', 'pf-moq', 'pf-exwPrice', 'pf-exwPriceVat', 'pf-salesPrice', 'pf-remarks'
];
// composition is deliberately not in PRODUCT_DIFF_FIELDS -- it's a
// structured array of rows now (see getComposition below), and
// diffMainFields' generic String(before) !== String(after) comparison
// would just show "[object Object]" for it, same reasoning as Sample
// Submissions leaving its own checklist-shaped docs field out of its diff.
const PRODUCT_DIFF_FIELDS = {
  name: 'Product Name', sampleCode: 'Sample Code', productType: 'Product Type',
  ideaMenuName: 'Product (Idea Menu)', description: 'Description', cookingInstruction: 'Cooking Instruction',
  allergens: 'Allergens', processedArea: 'Processed Area', factory: 'Factory',
  size: 'Size', packingStyle: 'Standards/Packing Style', moq: 'MOQ', exwPrice: 'EXW Price (THB) - Not Included VAT 7%', exwPriceVat: 'EXW Price (THB) - Included VAT 7%',
  salesPrice: 'Sales Price', remarks: 'Remarks'
};
let productEditSnapshotBefore = null;

/* Product's own display code, PL<year>-<number> (e.g. "PL26-01"): the number starts again at 01 each year (Thailand date).
   Frozen on the doc at creation, never recomputed later, so it stays stable even after other products are added/removed
   (same reasoning as a Recipe's own recipeSeq). Non-atomic (reads the in-memory list, no transaction) -- same accepted
   race as suggestNextRecipeSeq elsewhere in this app; this is an admin-curated list, not a high-concurrency one. */
const OLD_CODE = /^PD(\d+)$/;   // the format used before PL; all of those were issued in 2026
const plCode = (yy, n) => `PL${yy}-${String(n).padStart(2, '0')}`;

function nextProductCode(){
  const yy = bangkokTodayStr().slice(2, 4);
  let max = 0;
  productList.forEach(p => {
    const match = new RegExp(`^PL${yy}-(\\d+)$`).exec(p.code || '') || (yy === '26' && OLD_CODE.exec(p.code || ''));
    if(match) max = Math.max(max, parseInt(match[1], 10));
  });
  return plCode(yy, max + 1);
}

// One-time change of the PD codes to PL26-, keeping each number (admin button on the list, shown only while PD codes remain)
async function renameOldProductCodes(){
  const old = productList.filter(p => OLD_CODE.test(p.code || '')).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  if(!old.length) return;
  const taken = new Set(productList.map(p => p.code));
  const plan = old.map(p => {
    let to = plCode('26', Number(OLD_CODE.exec(p.code)[1]));
    for(let n = 1; taken.has(to); n++) to = plCode('26', n);
    taken.add(to);
    return { id: p.id, from: p.code, to };
  });
  const line = x => `${x.from}  ->  ${x.to}`;
  const shown = plan.length > 6 ? [...plan.slice(0, 3).map(line), '...', ...plan.slice(-3).map(line)] : plan.map(line);
  if(!confirm(`Change the code of ${plan.length} product(s)?\n\n${shown.join('\n')}\n\nThe old code is kept on each product. Anything already printed or sent still shows the old code.`)) return;
  try{
    for(let i = 0; i < plan.length; i += 450){
      const batch = writeBatch(db);
      plan.slice(i, i + 450).forEach(x => batch.update(doc(productsCol, x.id), { code: x.to, prevCode: x.from }));
      await batch.commit();
    }
    logActivityEvent('updated', 'product', `Changed ${plan.length} product code(s) from PD to PL26`);
    alert(`Done: ${plan.length} product code(s) changed.`);
  }catch(e){
    console.error('Forge: product code change failed', e);
    showCloudError(e);
    alert('Could not change the codes: ' + e.message);
  }
}

export function productLabel(p){
  return p.code ? `${p.code} — ${p.name}` : (p.name || 'Untitled product');
}

function saveProductToCloud(p){
  return setDoc(doc(productsCol, p.id), p);
}

export function attachProductsListener(){
  unsubscribeProducts = onSnapshot(productsCol, snapshot => {
    productList = snapshot.docs.map(d => d.data());
    productsLoaded = true;
    if(mainFeatureView === 'productList') renderProductTable();
    if(!currentId && !mainFeatureView && recipesLoaded) renderMain();
  }, err => {
    console.error('Forge: products listener error', err);
    showCloudError('Failed to load the product list from Firebase: ' + err.message);
  });
}

let selectedProductId = null;   // the product shown in the panel on the right
const baht = v => v !== '' && v != null ? `฿${v}` : '';
function showProductSide(){
  const panel = document.getElementById('productSide');
  const p = productList.find(x => x.id === selectedProductId);
  if(!panel) return;
  document.querySelectorAll('[data-view-product]').forEach(tr => tr.setAttribute('aria-selected', String(tr.dataset.viewProduct === selectedProductId)));
  panel.innerHTML = p ? recordPanelHtml({
    code: p.code, title: p.name, record: p,
    photos: [{ src: p.rmImage, alt: 'Raw material' }, { src: p.ideaMenuImage, alt: 'Idea menu' }],
    groups: [
      ['Identification', [['Sample code', p.sampleCode, '#pf-sampleCode'], ['Type', p.productType, '#pf-productType'], ['Idea menu', p.ideaMenuName, '#pf-ideaMenuName'], ['Allergens', getAllergens(p.allergens).join(', '), '#pf-allergenChips button']]],
      ['Production', [['Factory', p.factory, '#pf-factory'], ['Processed area', p.processedArea, '#pf-processedArea'], ['Size', p.size, '#pf-size'], ['Packing style', p.packingStyle, '#pf-packingStyle'], ['MOQ', p.moq, '#pf-moq']]],
      ['Price', [['EXW, before VAT', baht(p.exwPrice), '#pf-exwPrice'], ['EXW, with VAT 7%', baht(p.exwPriceVat), '#pf-exwPriceVat'], ['Sales price', p.salesPrice, '#pf-salesPrice']]],
      ['Notes', [['Description', p.description, '#pf-description'], ['Cooking', p.cookingInstruction, '#pf-cookingInstruction'], ['Composition', compositionSummaryText(p.composition), '#btnAddCompositionRow'], ['Remarks', p.remarks, '#pf-remarks']]]
    ],
    extraHtml: recipeLinkPanelHtml(p)
  }) : '';
  if(p) wireRecordPanel(panel, { edit: () => startEditProduct(p), copy: () => { fillProductForm(p); startCopyProduct(p); } });
  panel.querySelector('[data-role="recipe-update"]')?.addEventListener('click', () => updateFromRecipe(p));
}
// ---- Filters (the panel on the left): one choice each for Factory, Type and Missing info, combined with the search box. ----
// The numbers count what a click would leave, so they follow the other choices. Not saved: the page always opens with every product.
const productFilters = { factory: null, type: null, missing: null };
const filledIn = v => v !== '' && v != null;
const PRODUCT_MISSING = [
  ['exw', 'No EXW price', p => !filledIn(p.exwPrice) && !filledIn(p.exwPriceVat)],
  ['moq', 'No MOQ', p => !filledIn(p.moq)],
  ['photo', 'No photo', p => !p.rmImage && !p.ideaMenuImage]
];
const PRODUCT_FILTER_GROUPS = [
  { key: 'factory', title: 'Factory', none: 'No factory yet', of: p => String(p.factory || '').trim() },
  { key: 'type', title: 'Type', none: 'No type yet', of: p => String(p.productType || '').trim() },
  { key: 'missing', title: 'Missing info' }
];
function productMatches(p, q, skip){
  if(q && ![p.code, p.name, p.sampleCode, p.productType, p.factory, p.ideaMenuName].some(v => (v || '').toLowerCase().includes(q))) return false;
  return PRODUCT_FILTER_GROUPS.every(g => {
    const want = productFilters[g.key];
    if(want === null || g.key === skip) return true;
    return g.of ? g.of(p) === want : PRODUCT_MISSING.find(m => m[0] === want)[2](p);
  });
}
function productFilterLabel(g){
  const v = productFilters[g.key];
  return g.of ? (v || g.none) : PRODUCT_MISSING.find(m => m[0] === v)[1];
}
function setProductFilter(key, value){
  if(key) productFilters[key] = productFilters[key] === value ? null : value;
  else Object.keys(productFilters).forEach(k => { productFilters[k] = null; });
  renderProductTable();
  const q = productSearchText(), chosen = productList.find(x => x.id === selectedProductId);
  if(chosen && !productMatches(chosen, q)){   // the panel on the right shows a product that is still in the list
    const first = document.querySelector('[data-view-product]');
    if(first){ selectedProductId = first.dataset.viewProduct; showProductSide(); }
  }
}
const productSearchText = () => (document.getElementById('productSearchInput').value || '').trim().toLowerCase();
function renderProductFilters(shown){
  const box = document.getElementById('productFilterList');
  if(!box) return;
  const q = productSearchText();
  const active = PRODUCT_FILTER_GROUPS.filter(g => productFilters[g.key] !== null);
  const row = (key, value, label, n, on) => `<button type="button" class="pfl-item" data-filter="${key}" data-value="${escapeHtml(value)}" aria-pressed="${on}" title="${escapeHtml(label)}"><span>${escapeHtml(label)}</span><span class="pfl-n">${n}</span></button>`;
  const focused = document.activeElement?.closest?.('.pfl-item');
  const focusKey = focused && [focused.dataset.filter, focused.dataset.value];
  box.innerHTML = row('', '', 'All products', productList.length, !active.length) + PRODUCT_FILTER_GROUPS.map(g => {
    const pool = productList.filter(p => productMatches(p, q, g.key));
    let rows;
    if(g.of){
      const counts = new Map();
      productList.forEach(p => counts.set(g.of(p), 0));
      pool.forEach(p => counts.set(g.of(p), counts.get(g.of(p)) + 1));
      rows = [...counts].sort((a, b) => (a[0] === '') - (b[0] === '') || b[1] - a[1] || a[0].localeCompare(b[0])).map(([v, n]) => [v, v || g.none, n]);
    }else rows = PRODUCT_MISSING.map(([v, label, test]) => [v, label, pool.filter(test).length]);
    rows = rows.filter(([v, , n]) => n || productFilters[g.key] === v);
    return rows.length ? `<section><h3>${g.title}</h3>${rows.map(([v, label, n]) => row(g.key, v, label, n, productFilters[g.key] === v)).join('')}</section>` : '';
  }).join('') + `<button type="button" class="btn btn-primary pfl-done">Show ${shown} product${shown === 1 ? '' : 's'}</button>`;   // phones: the list is below the panel
  box.querySelector('.pfl-done').addEventListener('click', () => {
    document.getElementById('btnProductFilters').click();
    document.getElementById('productSearchInput').scrollIntoView({ block: 'center' });
  });
  box.querySelectorAll('.pfl-item').forEach(b => {
    b.addEventListener('click', () => setProductFilter(b.dataset.filter, b.dataset.value));
    if(focusKey && b.dataset.filter === focusKey[0] && b.dataset.value === focusKey[1]) b.focus();
  });
  // what is being filtered stays visible above the table, also while the panel is folded
  const bar = document.getElementById('productFilterBar');
  document.getElementById('libPage').classList.toggle('filtering', active.length > 0);
  bar.innerHTML = active.length ? `<span aria-live="polite">${shown} of ${productList.length} products</span>`
    + active.map(g => `<button type="button" class="pfl-chip" data-key="${g.key}" title="Remove this filter">${g.title}: <b>${escapeHtml(productFilterLabel(g))}</b> <span aria-hidden="true">×</span></button>`).join('')
    + (active.length > 1 ? '<button type="button" class="pfl-clear">Clear all</button>' : '') : '';
  bar.querySelectorAll('.pfl-chip').forEach(b => b.addEventListener('click', () => setProductFilter(b.dataset.key, productFilters[b.dataset.key])));
  bar.querySelector('.pfl-clear')?.addEventListener('click', () => setProductFilter());
}
// The panel folds to a thin strip like the lists on Recipes and Sample Submissions. Folded until opened; remembered on this device.
function wireProductFilterPanel(){
  const page = document.getElementById('libPage'), btn = document.getElementById('btnProductFilters');
  const apply = open => {
    page.classList.toggle('filters-open', open);
    btn.title = open ? 'Hide the filters' : 'Show the filters';
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => {
    const open = !page.classList.contains('filters-open');
    if(LIST_BESIDE.matches) try{ localStorage.setItem('forgeProductFiltersOpen', open ? '1' : '0'); }catch(e){}
    apply(open);
  });
  let saved = null;
  try{ saved = localStorage.getItem('forgeProductFiltersOpen'); }catch(e){}
  apply(saved === '1' && LIST_BESIDE.matches);
  // the column names stay right under the bar of filters, however many lines it takes
  new ResizeObserver(([e]) => page.style.setProperty('--pfl-bar-h', e.target.offsetHeight + 'px')).observe(document.getElementById('productFilterBar'));
}

export function renderProductTable(){
  const body = document.getElementById('productTableBody');
  if(!body) return;
  const renameBtn = document.getElementById('btnRenameProductCodes');
  if(renameBtn) renameBtn.style.display = isCurrentUserAdmin() && productList.some(p => OLD_CODE.test(p.code || '')) ? '' : 'none';
  const q = productSearchText();
  const filtered = productList.filter(p => productMatches(p, q));
  renderProductFilters(filtered.length);
  // Most recently added first, same reasoning as the Ingredient Library
  // (ids are "r" + a base36 timestamp + random suffix, so sorting ids
  // descending sorts by creation time).
  filtered.sort((a, b) => (b.id || '').localeCompare(a.id || ''));

  if(filtered.length === 0){
    body.innerHTML = `<tr><td colspan="8"><div class="material-empty">${productList.length === 0 ? 'No products in the list yet — add the first one above' : 'No matching products found'}</div></td></tr>`;
    document.getElementById('productCount').textContent = '';
    return;
  }

  body.innerHTML = filtered.map(p => `
    <tr data-view-product="${escapeHtml(p.id)}">
      <td>${p.rmImage ? `<img src="${escapeHtml(p.rmImage)}" class="material-thumb" alt="${escapeHtml(p.name)}">` : '<div class="material-thumb material-thumb-empty"></div>'}</td>
      <td style="white-space:nowrap;">${escapeHtml(p.code || '-')}</td>
      <td>${escapeHtml(p.name)}${linkStatus(p)?.outdated ? ' <span class="prl-badge">Recipe changed</span>' : ''}</td>
      <td>${escapeHtml(p.sampleCode || '-')}</td>
      <td>${escapeHtml(p.productType || '-')}</td>
      <td>${escapeHtml(p.factory || '-')}</td>
      <td>${p.exwPrice !== '' && p.exwPrice != null ? '฿' + escapeHtml(String(p.exwPrice)) : '-'}</td>
      <td>
        <button class="icon-btn" data-edit-product="${escapeHtml(p.id)}" title="Edit this product">${icon('pencil')}</button>
      </td>
    </tr>
  `).join('');

  body.querySelectorAll('[data-edit-product]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-product');
      const p = productList.find(x => x.id === id);
      if(p) startEditProduct(p);
    });
  });
  document.getElementById('productCount').textContent = `${filtered.length} product${filtered.length === 1 ? '' : 's'}, newest first`;
  wireRecordRows(body, 'data-view-product', id => {
    selectedProductId = id;
    if(LIST_BESIDE.matches) showProductSide();
    else openProductDetail(productList.find(x => x.id === id));
  });
  // Double-click a row to edit it (on narrow screens the first click already opens the detail pop-up)
  body.querySelectorAll('[data-view-product]').forEach(tr => tr.addEventListener('dblclick', e => {
    const p = productList.find(x => x.id === tr.getAttribute('data-view-product'));
    if(!p || e.target.closest('button')) return;
    window.getSelection()?.removeAllRanges();
    startEditProduct(p);
  }));
  if(!productList.some(x => x.id === selectedProductId)) selectedProductId = filtered[0].id;   // nothing chosen yet (or it was deleted)
  showProductSide();
}

// Factory: ONE list. The companies of the Company Directory marked as a Factory (all companies when none is marked yet); a company with
// several factories / locations is split into one entry per location, written "Company - Location".
function productFactoryChoices(){
  const all = metaLists.customers || [];
  const factories = all.filter(c => companyTypes(c).includes('Factory'));
  const choices = [];
  (factories.length ? factories : all).forEach(c => {
    const name = metaItemName(c);
    const locs = (c.locations || []).map((kind, i) => ({ kind: String(kind || '').trim(), addr: String((c.locationAddresses || [])[i] || '').trim() })).filter(l => l.kind || l.addr);
    const sites = locs.filter(l => /factory/i.test(l.kind));
    const use = sites.length ? sites : locs;
    if(use.length < 2){ choices.push({ value: name, company: c }); return; }
    use.forEach(l => {
      const dup = use.filter(x => x.kind === l.kind).length > 1;   // two sites with the same name: tell them apart by address
      choices.push({ value: `${name} - ${l.kind || l.addr}${dup && l.kind && l.addr ? ` (${l.addr})` : ''}`, company: c });
    });
  });
  return choices;
}
function productFactoryOptionsHtml(){
  return productFactoryChoices().map(ch => `<option value="${escapeHtml(ch.value)}"></option>`).join('');
}
// Picking a company as the Factory fills Processed Area with that company's country, when the Directory has one
function fillProcessedAreaFromFactory(){
  const name = document.getElementById('pf-factory').value.trim();
  if(!name) return;
  const company = (productFactoryChoices().find(ch => ch.value === name) || {}).company || (metaLists.customers || []).find(c => metaItemName(c) === name);
  const country = company && String(company.country || '').trim();
  if(country) document.getElementById('pf-processedArea').value = country;
}

export function mountProductsView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  main.innerHTML = `
    <div class="card lib-page" id="libPage">
      <div class="material-search" style="display:flex;gap:8px;align-items:center;">
        <h1 class="page-title">Product List</h1>
        <input type="text" id="productSearchInput" placeholder="Search name, code, type, factory..." style="flex:1;">
        <button type="button" class="btn btn-sm" id="btnRenameProductCodes" style="display:none;" title="Change the PD codes to PL26-">Change codes to PL</button>
        <button type="button" class="btn btn-sm" id="btnExportProductsExcel">${icon('download', 14)} Export Excel</button>
        <button type="button" class="btn btn-primary btn-sm" id="btnShowAddProduct">${icon('plus', 14)} Add Product</button>
      </div>
      <div class="material-add-form" id="productAddForm" style="display:none;">
        <div class="card-title" id="productFormTitle" style="font-size:13px;margin-bottom:10px;">+ Add New Product</div>
        <div class="grid-3">
          <div class="field">
            <label>1. Product Name*</label>
            <input type="text" id="pf-name" placeholder="e.g. Tom Yum Goong (Shrimp)">
          </div>
          <div class="field">
            <label>2. Sample Code</label>
            <input type="text" id="pf-sampleCode" placeholder="e.g. BVC26-N087/375-01">
          </div>
          <div class="field">
            <label>3. Product Type</label>
            <input type="text" id="pf-productType" list="productListTypeDatalist" placeholder="e.g. Existing Product">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>4. Product (Idea Menu)</label>
            <input type="text" id="pf-ideaMenuName" placeholder="e.g. Appetizer">
          </div>
          <div class="field">
            <label>5. Factory</label>
            <input type="text" id="pf-factory" list="pfFactoryDatalist" placeholder="e.g. KF Food">
            <datalist id="pfFactoryDatalist">${productFactoryOptionsHtml()}</datalist>
          </div>
          <div class="field">
            <label>6. Processed Area</label>
            <input type="text" id="pf-processedArea" list="worldCountriesDatalist" placeholder="e.g. Thailand">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>7. Size</label>
            <input type="text" id="pf-size" placeholder="e.g. 160g/bag">
          </div>
          <div class="field">
            <label>8. Standards/Packing Style</label>
            <input type="text" id="pf-packingStyle" placeholder="e.g. 160g./bag x 36bags/carton">
          </div>
          <div class="field">
            <label>9. MOQ</label>
            <input type="text" id="pf-moq" placeholder="e.g. about 200ctn">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>10. EXW Price (THB) — Not Included VAT 7%</label>
            <input type="number" id="pf-exwPrice" min="0" step="0.01" placeholder="0.00">
          </div>
          <div class="field">
            <label>11. EXW Price (THB) — Included VAT 7%</label>
            <input type="number" id="pf-exwPriceVat" min="0" step="0.01" placeholder="0.00">
          </div>
          <div class="field">
            <label>12. Sales Price</label>
            <input type="text" id="pf-salesPrice" placeholder="e.g. 120">
          </div>
        </div>
        <div class="grid-2-photos">
          <div class="field">
            <label>13. Photo — Raw Material (optional)</label>
            <input type="file" id="pf-rmImage" accept="image/*">
            <div class="material-photo-preview-row">
              <img id="pf-rmImagePreview" style="display:none;width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">
              <button type="button" class="btn btn-sm" id="btnRemoveRmImage" style="display:none;">Remove photo</button>
            </div>
          </div>
          <div class="field">
            <label>14. Photo — Idea Menu (optional)</label>
            <input type="file" id="pf-ideaMenuImage" accept="image/*">
            <div class="material-photo-preview-row">
              <img id="pf-ideaMenuImagePreview" style="display:none;width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">
              <button type="button" class="btn btn-sm" id="btnRemoveIdeaMenuImage" style="display:none;">Remove photo</button>
            </div>
          </div>
        </div>
        <div class="field">
          <label>15. Description</label>
          <textarea id="pf-description" rows="2" placeholder="e.g. A classic Thai hot and sour soup with succulent shrimp..."></textarea>
        </div>
        <div class="field">
          <label>16. Cooking Instruction</label>
          <input type="text" id="pf-cookingMethodPick" list="cookingMethodDatalist" placeholder="Pick a Cooking Method (Reference Lists) to fill in its Steps below" style="margin-bottom:6px;">
          <textarea id="pf-cookingInstruction" rows="2" placeholder="e.g. Boil from frozen for 10-15 minutes, no thawing needed"></textarea>
        </div>
        <div class="field">
          <label>17. Composition (Approx.)</label>
          <div class="prl" id="pf-recipeLink"></div>
          <div style="overflow-x:auto;">
            <table class="compare-table pf-composition-table">
              <thead><tr><th>Main Ingredient</th><th>Sub 1</th><th>Sub 2</th><th id="pf-compPctHead">%</th><th></th></tr></thead>
              <tbody id="pf-compositionRows"></tbody>
              <tfoot><tr class="pf-comp-total"><td colspan="3">Sum Total</td><td id="pf-compositionTotal"></td><td></td></tr></tfoot>
            </table>
          </div>
          <button type="button" class="btn btn-sm add-row-btn" id="btnAddCompositionRow" style="margin-top:6px;">+ Add Row</button>
        </div>
        <div class="field">
          <label>18. Allergens</label>
          <div class="pf-allergen-picker">
            <div class="pf-allergen-chips" id="pf-allergenChips"></div>
          </div>
        </div>
        <div class="field">
          <label>19. Remarks</label>
          <textarea id="pf-remarks" rows="2" placeholder="Anything else worth noting"></textarea>
        </div>
        <div class="lib-form-actions">
        <button class="btn btn-primary btn-sm" id="btnAddProduct">+ Add to Product List</button>
        <button class="btn btn-sm" id="btnCancelEditProduct" style="display:none;">Cancel</button>
        <button type="button" class="btn btn-sm" id="btnCopyProduct" style="display:none;">${icon('copy', 14)} Copy as new</button>
        <button type="button" class="btn btn-sm btn-danger" id="btnDeleteProduct" style="display:none;">${icon('x', 14)} Delete</button>
        <span class="ing-hint" id="productFormError"></span>
        </div>
      </div>

      <div class="lib-body">
      <aside class="pfl" aria-label="Filters">
        <button type="button" class="pfl-head" id="btnProductFilters" aria-controls="productFilterList"><span>Filters</span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/><path class="pfl-in" d="M16 9.500l-2.500 2.500 2.500 2.500"/><path class="pfl-out" d="M13.500 9.500l2.500 2.500-2.500 2.500"/></svg></button>
        <div class="pfl-list" id="productFilterList"></div>
      </aside>
      <div class="lib-list">
        <div class="pfl-bar" id="productFilterBar"></div>
        <table class="material-table">
          <thead>
            <tr>
              <th>Photo</th>
              <th>No.</th>
              <th>Product Name</th>
              <th>Sample Code</th>
              <th>Type</th>
              <th>Factory</th>
              <th>EXW Price (฿)</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="productTableBody"></tbody>
        </table>
        <p class="lib-count" id="productCount"></p>
      </div>
      <aside class="lib-side" id="productSide" aria-label="Selected product"></aside>
      </div>
    </div>
    <datalist id="productListTypeDatalist">
      <option value="Existing Product">
      <option value="New Development">
    </datalist>
  `;

  document.getElementById('productSearchInput').addEventListener('input', renderProductTable);
  document.getElementById('btnRenameProductCodes').addEventListener('click', renameOldProductCodes);
  document.getElementById('btnExportProductsExcel').addEventListener('click', () => exportProductsToExcel(productList));
  document.getElementById('btnCancelEditProduct').addEventListener('click', cancelEditProduct);
  document.getElementById('btnCopyProduct').addEventListener('click', () => {
    const p = productList.find(x => x.id === editingProductId);
    if(p) startCopyProduct(p);
  });
  document.getElementById('btnDeleteProduct').addEventListener('click', () => {
    const p = productList.find(x => x.id === editingProductId);
    if(p) deleteProduct(p);
  });
  document.getElementById('btnShowAddProduct').addEventListener('click', () => {
    setProductFormOpen(true);
    document.getElementById('pf-name').scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('pf-name').focus();
  });
  document.getElementById('btnAddCompositionRow').addEventListener('click', () => {
    compositionRowsEditing.push(blankCompositionRow());
    renderCompositionRows();
  });
  // Cooking Method quick-fill -- picking a method that has Steps on file
  // (Reference Lists) fills them into Cooking Instruction as a starting
  // point, same idea as Projects' Cooking Guidelines autofill. It's just a
  // one-shot helper, not a saved field, so it's not in
  // PRODUCT_FORM_FIELD_IDS/PRODUCT_DIFF_FIELDS -- cancelEditProduct clears
  // it manually instead.
  // the Company Directory may load after this form was drawn, so the Factory list is refreshed whenever the box is used
  const refreshFactoryList = () => { document.getElementById('pfFactoryDatalist').innerHTML = productFactoryOptionsHtml(); };
  ['focus', 'mousedown'].forEach(ev => document.getElementById('pf-factory').addEventListener(ev, refreshFactoryList));
  ['input', 'change'].forEach(ev => document.getElementById('pf-factory').addEventListener(ev, fillProcessedAreaFromFactory));
  document.getElementById('pf-cookingMethodPick').addEventListener('change', e => {
    const picked = e.target.value.trim();
    const match = metaLists.cookingMethods.find(m => metaItemName(m) === picked);
    if(match && (match.steps || []).length){
      const instrEl = document.getElementById('pf-cookingInstruction');
      instrEl.value = match.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
      // Setting .value directly doesn't fire 'input', so it wouldn't
      // trigger the app-wide autoGrowTextarea listener on its own -- grow
      // it explicitly instead of leaving the filled-in Steps clipped to
      // the textarea's default 2 rows.
      autoGrowTextarea(instrEl);
    }
  });
  document.getElementById('pf-rmImage').addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    const errEl = document.getElementById('productFormError');
    try{
      setProductImagePreview('rm', await resizeImageFile(file, 600));
      errEl.textContent = '';
    }catch(err){
      errEl.textContent = err.message || 'Could not read that image file';
    }
  });
  document.getElementById('btnRemoveRmImage').addEventListener('click', () => {
    document.getElementById('pf-rmImage').value = '';
    setProductImagePreview('rm', null);
  });
  document.getElementById('pf-ideaMenuImage').addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    const errEl = document.getElementById('productFormError');
    try{
      setProductImagePreview('ideaMenu', await resizeImageFile(file, 600));
      errEl.textContent = '';
    }catch(err){
      errEl.textContent = err.message || 'Could not read that image file';
    }
  });
  document.getElementById('btnRemoveIdeaMenuImage').addEventListener('click', () => {
    document.getElementById('pf-ideaMenuImage').value = '';
    setProductImagePreview('ideaMenu', null);
  });
  document.getElementById('btnAddProduct').addEventListener('click', () => {
    const name = document.getElementById('pf-name').value.trim();
    const errEl = document.getElementById('productFormError');
    if(!name){
      errEl.textContent = 'Please enter the product name';
      return;
    }
    errEl.textContent = '';
    completeLinkRows(compositionRowsEditing);
    const existing = editingProductId ? productList.find(p => p.id === editingProductId) : null;
    const productAfter = {
      id: editingProductId || uid(),
      code: existing?.code || nextProductCode(),
      ...(existing?.prevCode ? { prevCode: existing.prevCode } : {}),
      name,
      sampleCode: document.getElementById('pf-sampleCode').value.trim(),
      productType: document.getElementById('pf-productType').value.trim(),
      ideaMenuName: document.getElementById('pf-ideaMenuName').value.trim(),
      description: document.getElementById('pf-description').value.trim(),
      cookingInstruction: document.getElementById('pf-cookingInstruction').value.trim(),
      composition: compositionRowsEditing
        .filter(r => r.main || r.sub1 || r.sub2 || r.pct !== '')
        .map(r => ({ main: r.main, sub1: r.sub1, sub2: r.sub2, pct: r.pct, ...(r.src && linkedRecipeId() ? { src: r.src, ...(r.level ? { level: r.level } : {}), ...(r.base != null ? { base: r.base, auto: r.auto } : {}) } : {}) })),
      recipeId: linkedRecipeId(),
      allergens: allergensEditing.join(', '),
      processedArea: document.getElementById('pf-processedArea').value.trim(),
      factory: document.getElementById('pf-factory').value.trim(),
      size: document.getElementById('pf-size').value.trim(),
      packingStyle: document.getElementById('pf-packingStyle').value.trim(),
      moq: document.getElementById('pf-moq').value.trim(),
      exwPrice: document.getElementById('pf-exwPrice').value.trim(),
      exwPriceVat: document.getElementById('pf-exwPriceVat').value.trim(),
      salesPrice: document.getElementById('pf-salesPrice').value.trim(),
      remarks: document.getElementById('pf-remarks').value.trim(),
      rmImage: editingRmImage || '',
      ideaMenuImage: editingIdeaMenuImage || '',
      createdBy: existing?.createdBy || currentUser?.email || '',
      createdAt: existing?.createdAt || Date.now(),
      updatedBy: currentUser?.email || '',
      updatedAt: Date.now()
    };
    saveProductToCloud(productAfter);
    selectedProductId = productAfter.id;
    if(!productMatches(productAfter, productSearchText())) Object.keys(productFilters).forEach(k => { productFilters[k] = null; });   // what was just saved must not be hidden by a filter
    logActivityEvent(existing ? 'updated' : 'created', 'product', productLabel(productAfter), existing ? diffMainFields(productEditSnapshotBefore, productAfter, PRODUCT_DIFF_FIELDS) : []);
    cancelEditProduct();
    renderProductTable();
    document.querySelector(`[data-view-product="${CSS.escape(selectedProductId)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  document.getElementById('libPage').addEventListener('click', openRecipeClicked);
  Object.keys(productFilters).forEach(k => { productFilters[k] = null; });
  wireProductFilterPanel();
  cancelEditProduct();
  renderProductTable();
  playContentTransition(main);
}

export function openProductDetail(p){
  const body = document.getElementById('productDetailBody');
  const rows = [
    ['Sample Code', p.sampleCode],
    ['Product Type', p.productType],
    ['Product (Idea Menu)', p.ideaMenuName],
    ['Factory', p.factory],
    ['Processed Area', p.processedArea],
    ['Size', p.size],
    ['Standards/Packing Style', p.packingStyle],
    ['MOQ', p.moq],
    ['EXW Price (THB) - Not Included VAT 7%', p.exwPrice !== '' && p.exwPrice != null ? `฿${p.exwPrice}` : ''],
    ['EXW Price (THB) - Included VAT 7%', p.exwPriceVat !== '' && p.exwPriceVat != null ? `฿${p.exwPriceVat}` : ''],
    ['Sales Price', p.salesPrice],
    ['Allergens', p.allergens]
  ].map(([label, value]) => `
    <dt>${escapeHtml(label)}</dt>
    <dd>${escapeHtml(value || '-')}</dd>
  `).join('');

  const notesBlock = (label, value) => value ? `
    <div class="material-detail-notes-label">${escapeHtml(label)}</div>
    <div class="material-detail-notes">${escapeHtml(value)}</div>
  ` : '';

  body.innerHTML = `
    <div class="product-detail-photos">
      <div class="material-detail-photo">
        ${p.rmImage ? `<img src="${escapeHtml(p.rmImage)}" alt="${escapeHtml(p.name)} - RM">` : '<div class="material-detail-photo-empty"></div>'}
      </div>
      <div class="material-detail-photo">
        ${p.ideaMenuImage ? `<img src="${escapeHtml(p.ideaMenuImage)}" alt="${escapeHtml(p.name)} - Idea Menu">` : '<div class="material-detail-photo-empty"></div>'}
      </div>
    </div>
    <div class="material-detail-title">${escapeHtml(p.code || '')} ${escapeHtml(p.name)}</div>
    ${document.getElementById('productTableBody') ? `<button type="button" class="btn btn-primary btn-sm" data-role="edit-from-detail" style="margin-bottom:12px;">${icon('pencil', 14)} Edit</button>` : ''}
    <dl class="material-detail-list">${rows}</dl>
    ${notesBlock('Description', p.description)}
    ${notesBlock('Cooking Instruction', p.cookingInstruction)}
    ${notesBlock('Composition (Approx.)', compositionSummaryText(p.composition))}
    ${recipeLinkPanelHtml(p)}
    ${notesBlock('Remarks', p.remarks)}
    <div class="material-detail-activity">
      ${p.createdBy ? `<div>Created by ${escapeHtml(p.createdBy)}${p.createdAt ? ' · ' + escapeHtml(formatActivityDateTime(p.createdAt)) : ''}</div>` : ''}
      ${p.updatedBy ? `<div>Last edited by ${escapeHtml(p.updatedBy)}${p.updatedAt ? ' · ' + escapeHtml(formatActivityDateTime(p.updatedAt)) : ''}</div>` : ''}
    </div>
  `;
  body.querySelector('[data-role="recipe-update"]')?.addEventListener('click', () => { const after = updateFromRecipe(p); if(after) openProductDetail(after); });
  body.querySelector('[data-role="open-recipe"]')?.addEventListener('click', openRecipeClicked);
  body.querySelector('[data-role="edit-from-detail"]')?.addEventListener('click', () => { closeProductDetail(); startEditProduct(p); });
  document.getElementById('productDetailModalOverlay').classList.add('open');
}

export function closeProductDetail(){
  document.getElementById('productDetailModalOverlay').classList.remove('open');
}

function setProductImagePreview(which, dataUrl){
  const img = document.getElementById(which === 'rm' ? 'pf-rmImagePreview' : 'pf-ideaMenuImagePreview');
  const removeBtn = document.getElementById(which === 'rm' ? 'btnRemoveRmImage' : 'btnRemoveIdeaMenuImage');
  if(which === 'rm') editingRmImage = dataUrl || null;
  else editingIdeaMenuImage = dataUrl || null;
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

// The recipe picker above the composition table (products-recipe-link.js)
function drawRecipeLink(recipeId){
  renderRecipeLinkForm(document.getElementById('pf-recipeLink'), recipeId, () => compositionRowsEditing, rows => {
    compositionRowsEditing = rows.length ? rows : [blankCompositionRow()];
    renderCompositionRows();
  });
}
// The button shown when the linked recipe's proportions have changed
function updateFromRecipe(p){
  const st = linkStatus(p);
  if(!st?.outdated) return null;
  if(!confirm(`Update the composition of "${productLabel(p)}" from the recipe?\n\n${st.adjusted ? 'The figures you adjusted by hand will be replaced. ' : ''}Sample Submissions that use this product will show the new figures.`)) return null;
  const after = { ...p, composition: st.rows, updatedBy: currentUser?.email || '', updatedAt: Date.now() };
  saveProductToCloud(after);
  const i = productList.findIndex(x => x.id === p.id);
  if(i >= 0) productList[i] = after;
  logActivityEvent('updated', 'product', productLabel(after), []);
  if(document.getElementById('productTableBody')){ renderProductTable(); showProductSide(); }
  return after;
}

// What the open form holds, to tell whether leaving it would lose anything
let formAsOpened = '';
const formState = () => JSON.stringify([
  PRODUCT_FORM_FIELD_IDS.map(id => document.getElementById(id).value),
  compositionRowsEditing.map(r => [r.main, r.sub1, r.sub2, String(r.pct), r.src || '']),
  allergensEditing, linkedRecipeId(), editingRmImage || '', editingIdeaMenuImage || ''
]);
// "Open recipe" (in the form, the side panel and the detail pop-up)
function openRecipeClicked(e){
  const btn = e.target.closest('[data-role="open-recipe"]');
  if(!btn) return;
  const form = document.getElementById('productAddForm');
  const unsaved = form && form.style.display !== 'none' && formState() !== formAsOpened;
  if(unsaved && !confirm('Open the recipe? Changes to this product that you have not saved will be lost.')) return;
  closeProductDetail();
  openRecipeFromDashboard(btn.dataset.recipe);
}

function fillProductForm(p){
  document.getElementById('pf-cookingMethodPick').value = '';
  document.getElementById('pf-name').value = p.name || '';
  document.getElementById('pf-sampleCode').value = p.sampleCode || '';
  document.getElementById('pf-productType').value = p.productType || '';
  document.getElementById('pf-ideaMenuName').value = p.ideaMenuName || '';
  document.getElementById('pf-description').value = p.description || '';
  document.getElementById('pf-cookingInstruction').value = p.cookingInstruction || '';
  compositionRowsEditing = getComposition(p.composition);
  renderCompositionRows();
  drawRecipeLink(p.recipeId);
  allergensEditing = getAllergens(p.allergens);
  renderAllergenChips();
  closeAllergenPopover();
  document.getElementById('pf-processedArea').value = p.processedArea || '';
  document.getElementById('pf-factory').value = p.factory || '';
  document.getElementById('pf-size').value = p.size || '';
  document.getElementById('pf-packingStyle').value = p.packingStyle || '';
  document.getElementById('pf-moq').value = p.moq || '';
  document.getElementById('pf-exwPrice').value = p.exwPrice || '';
  document.getElementById('pf-exwPriceVat').value = p.exwPriceVat || '';
  document.getElementById('pf-salesPrice').value = p.salesPrice || '';
  document.getElementById('pf-remarks').value = p.remarks || '';
  document.getElementById('pf-rmImage').value = '';
  document.getElementById('pf-ideaMenuImage').value = '';
  setProductImagePreview('rm', p.rmImage || null);
  setProductImagePreview('ideaMenu', p.ideaMenuImage || null);
  // Setting .value directly above doesn't fire 'input', so it wouldn't
  // trigger the app-wide autoGrowTextarea listener on its own -- grow
  // each textarea explicitly so a long saved value isn't clipped to its
  // default 2 rows when editing an existing product.
  ['pf-description', 'pf-cookingInstruction', 'pf-remarks'].forEach(id => autoGrowTextarea(document.getElementById(id)));
}

// The add / edit form is folded away until "Add Product" (or Edit on a row) opens it, and folds again after Save or Cancel
function setProductFormOpen(open){
  const form = document.getElementById('productAddForm');
  if(form) form.style.display = open ? '' : 'none';
  document.getElementById('libPage')?.classList.toggle('form-open', open);   // the form has the page to itself
  const btn = document.getElementById('btnShowAddProduct');
  if(btn) btn.style.display = open ? 'none' : '';
  if(open) document.getElementById('btnCancelEditProduct').style.display = 'inline-flex';
}

// Copy and Delete only show while an existing product is being edited
function showEditProductActions(show){
  ['btnCopyProduct', 'btnDeleteProduct'].forEach(id => { document.getElementById(id).style.display = show ? '' : 'none'; });
}

function deleteProduct(p){
  const id = p.id;
  if(!confirm(`Permanently remove "${productLabel(p)}" from the product list?`)) return;
  requestAuthConfirm(
    'Confirm Deletion',
    `Enter the approver's email and password to permanently remove "${productLabel(p)}" from the product list`,
    () => {},
    {
      requireEmail: DELETE_APPROVER_EMAIL,
      approverAction: () => moveToTrash('productList', id, p, productLabel(p))
        .then(() => deleteDoc(doc(approverProductsCol, id)))
        .then(() => logActivityEvent('deleted', 'product', productLabel(p)))
        .then(() => { if(editingProductId === id && document.getElementById('productAddForm')) cancelEditProduct(); })
    }
  );
}

function startEditProduct(p){
  showEditProductActions(true);
  setProductFormOpen(true);
  editingProductId = p.id;
  productEditSnapshotBefore = snapshotMainFields(p, PRODUCT_DIFF_FIELDS);
  fillProductForm(p);
  document.getElementById('productFormTitle').innerHTML = `${icon('pencil')} Editing: ${escapeHtml(productLabel(p))}`;
  document.getElementById('btnAddProduct').textContent = 'Save Changes';
  document.getElementById('btnCancelEditProduct').style.display = 'inline-flex';
  document.getElementById('productFormError').textContent = '';
  document.getElementById('pf-name').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('pf-name').focus();
  formAsOpened = formState();
}

function startCopyProduct(p){
  formAsOpened = '';   // a copy is not saved anywhere yet
  setProductFormOpen(true);
  showEditProductActions(false);
  editingProductId = null;
  productEditSnapshotBefore = null;
  document.getElementById('pf-sampleCode').value = '';
  document.getElementById('productFormTitle').innerHTML = `${icon('copy')} Copy of "${escapeHtml(productLabel(p))}" — review and add as new`;
  document.getElementById('btnAddProduct').textContent = '+ Add to Product List';
  document.getElementById('btnCancelEditProduct').style.display = 'inline-flex';
  document.getElementById('productFormError').textContent = '';
  document.getElementById('pf-name').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('pf-name').focus();
}

function cancelEditProduct(){
  showEditProductActions(false);
  editingProductId = null;
  productEditSnapshotBefore = null;
  PRODUCT_FORM_FIELD_IDS.forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('pf-cookingMethodPick').value = '';
  compositionRowsEditing = [blankCompositionRow()];
  renderCompositionRows();
  drawRecipeLink('');
  allergensEditing = [];
  renderAllergenChips();
  closeAllergenPopover();
  document.getElementById('pf-rmImage').value = '';
  document.getElementById('pf-ideaMenuImage').value = '';
  setProductImagePreview('rm', null);
  setProductImagePreview('ideaMenu', null);
  document.getElementById('productFormTitle').textContent = '+ Add New Product';
  document.getElementById('btnAddProduct').textContent = '+ Add to Product List';
  document.getElementById('btnCancelEditProduct').style.display = 'none';
  document.getElementById('productFormError').textContent = '';
  setProductFormOpen(false);
}

// Tears down the products Firestore listener and resets all Product List
// state to empty — called from the shared sign-out handler in app.js, same
// pattern as resetMaterialsState.
export function resetProductsState(){
  if(unsubscribeProducts){ unsubscribeProducts(); unsubscribeProducts = null; }
  productsLoaded = false;
  productList = [];
}

export { unsubscribeProducts, compositionSummaryText };
