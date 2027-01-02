// "Incomplete data" page: ingredients with no Price/kg or no Allergens, and recipe lines that are not linked to the
// Ingredient Library. Costing and the allergen summary are only as good as these. Prices and allergens can be filled in here.
import {
  escapeHtml, icon, hasModuleAccess, ingredientMaster, findMaterialByLabel, materialLabel, openMaterialDetail,
  mainFeatureView, setMainFeatureView, renderMain, renderSidebar
} from './app.js';
import { recipes } from './recipes.js';
import { allIngredientsInRecipe, recipeDisplayLabel } from './recipes-data.js';
import { saveMaterialFields } from './materials.js';
import { openAllergenPopover, splitAllergens } from './sampleSubmissions-allergens.js';
import { openRecipeFromDashboard } from './app-dashboard.js';
import { metaLists, renameBrandInCompanies, markBrandsNotSame } from './reflists.js';
import { similarBrandPairs } from './brands.js';
import { askConfirm } from './dialogs.js';

const RECIPES_SHOWN = 4;
const TABS = [['price', 'No price'], ['allergen', 'No allergens'], ['unlinked', 'Not linked'], ['brand', 'Similar brands']];
let tab = 'price', query = '', usedOnly = false;
const priceDrafts = new Map();     // typed but not saved yet, kept across redraws
const ideaDrafts = new Map();      // same for the Idea Price tick
const keepPicks = new Map();       // brand pair -> the spelling chosen to keep
let brandPairs = [];               // the pairs on screen

const hasPrice = m => isFinite(parseFloat(m.price));
const hasAllergens = m => splitAllergens(Array.isArray(m.allergens) ? m.allergens.join(',') : m.allergens).length > 0;

// Lists what is missing. `match` finds the library ingredient a recipe line is linked to by its text.
export function dataGaps(materials, recipeList, match){
  const usedIn = new Map();        // ingredient id -> ids of the recipes using it
  const unlinked = new Map();      // lower-case line text -> { name, recipes }
  (recipeList || []).forEach(r => allIngredientsInRecipe(r).forEach(i => {
    const name = (i.name || '').trim();
    if(!name) return;
    const m = (i.materialId ? materials.find(x => x.id === i.materialId) : null) || match(name);
    if(m){
      if(!usedIn.has(m.id)) usedIn.set(m.id, new Set());
      usedIn.get(m.id).add(r.id);
    }else{
      const key = name.toLowerCase();
      if(!unlinked.has(key)) unlinked.set(key, { name, recipes: new Map() });
      unlinked.get(key).recipes.set(r.id, r);
    }
  }));
  const list = missing => materials.filter(missing).map(m => ({ m, used: usedIn.get(m.id)?.size || 0 }))
    .sort((a, b) => b.used - a.used || String(a.m.nameEn || '').localeCompare(String(b.m.nameEn || '')));
  return {
    price: list(m => !hasPrice(m)),
    allergen: list(m => !hasAllergens(m)),
    unlinked: [...unlinked.values()].map(u => {
      const low = u.name.toLowerCase();
      const same = materials.find(m => [m.nameEn, m.nameTh].some(n => (n || '').trim().toLowerCase() === low));
      return { name: u.name, recipes: [...u.recipes.values()], same: same || null };
    }).sort((a, b) => b.recipes.length - a.recipes.length || a.name.localeCompare(b.name))
  };
}

// What this person may see; a page they have no access to counts as nothing missing
function gaps(){
  const g = dataGaps(ingredientMaster, hasModuleAccess('recipes') ? recipes : [], findMaterialByLabel);
  if(!hasModuleAccess('materials')) return { price: [], allergen: [], unlinked: g.unlinked, brand: [] };
  return { ...g, brand: similarBrandPairs(metaLists.customers, ingredientMaster, metaLists.brandNotSame) };
}

export function dataGapCardHtml(){
  if(!ingredientMaster.length) return '';
  const g = gaps();
  const parts = [
    g.price.length ? `${g.price.length} without a price` : '',
    g.allergen.length ? `${g.allergen.length} without allergens` : '',
    g.unlinked.length ? `${g.unlinked.length} recipe names not linked` : ''
  ].filter(Boolean);
  if(!parts.length) return '';
  return `
    <div class="dash-card ha-card">
      <div class="ha-row ha-head">
        <div class="ha-what">
          <div class="dash-card-title">Incomplete data</div>
          <div class="ha-note">Ingredients: ${escapeHtml(parts.join(' · '))}</div>
        </div>
        <button type="button" class="btn btn-sm" data-dc-open>Check</button>
      </div>
    </div>`;
}

const usedText = n => n ? `used in ${n} recipe${n === 1 ? '' : 's'}` : 'not used in a recipe';

function ingredientRow({ m, used }){
  const id = escapeHtml(m.id);
  const control = tab === 'price'
    ? `<input type="number" class="dc-price" min="0" step="any" placeholder="฿ / kg" aria-label="Price per kg of ${escapeHtml(m.nameEn || '')}" data-id="${id}" value="${escapeHtml(priceDrafts.get(m.id) || '')}">
       <label class="dc-idea" title="Estimated price, not yet confirmed with the vendor"><input type="checkbox" data-id="${id}"${(ideaDrafts.get(m.id) ?? m.priceIsIdea) ? ' checked' : ''}> Idea Price</label>
       <button type="button" class="btn btn-primary btn-sm" data-dc-save="${id}">Save</button>`
    : `<button type="button" class="btn btn-primary btn-sm" data-dc-allergens="${id}">+ Allergens</button>`;
  return `
    <div class="dc-row">
      <div class="dc-what">
        <div class="dc-title">${escapeHtml(materialLabel(m))}</div>
        <div class="dc-dim">${escapeHtml([m.vendorName, usedText(used)].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="dc-actions">${control}<button type="button" class="btn btn-sm" data-dc-material="${id}">Ingredient</button></div>
    </div>`;
}

function unlinkedRow(u){
  const more = u.recipes.length - RECIPES_SHOWN;
  return `
    <div class="dc-row">
      <div class="dc-what">
        <div class="dc-title">${escapeHtml(u.name)}</div>
        <div class="dc-dim">${u.same ? `In the library as <b>${escapeHtml(materialLabel(u.same))}</b>: open the recipe and pick it on that line.` : 'Not in the Ingredient Library.'}</div>
        <div class="dc-recipes">${u.recipes.slice(0, RECIPES_SHOWN).map(r => `<button type="button" class="btn btn-sm" data-dc-recipe="${escapeHtml(r.id)}">${escapeHtml(recipeDisplayLabel(r))}</button>`).join('')}${more > 0 ? `<span class="dc-dim">+${more} more</span>` : ''}</div>
      </div>
      <div class="dc-actions">${!u.same && hasModuleAccess('materials') ? `<button type="button" class="btn btn-sm" data-dc-add="${escapeHtml(u.name)}">Add to library</button>` : ''}</div>
    </div>`;
}

function brandRow(p, i){
  const keep = keepPicks.get(p.id) || p.a.name;
  const pick = x => `<label class="dc-pick"><input type="radio" name="dcBrand${i}" value="${escapeHtml(x.name)}" data-pair="${i}"${x.name === keep ? ' checked' : ''}> ${escapeHtml(x.name)} <span class="dc-dim">(${x.n})</span></label>`;
  return `
    <div class="dc-row">
      <div class="dc-picks">${pick(p.a)}${pick(p.b)}</div>
      <div class="dc-actions"><button type="button" class="btn btn-primary btn-sm" data-dc-merge="${i}">Merge</button><button type="button" class="btn btn-sm" data-dc-notsame="${i}">Not the same</button></div>
    </div>`;
}

async function mergeBrands(pair){
  const keep = keepPicks.get(pair.id) || pair.a.name;
  const drop = keep === pair.a.name ? pair.b.name : pair.a.name;
  const using = ingredientMaster.filter(m => String(m.brand || '').trim() === drop);
  const listed = metaLists.customers.some(c => [...(c.makerBrands || []), ...(c.distributorBrands || [])].some(b => b.trim() === drop));
  const what = `${using.length} ingredient${using.length === 1 ? '' : 's'}${listed ? ' and in Company Directory' : ''}`;
  if(!await askConfirm(`Change "${drop}" to "${keep}" in ${what}? There is no undo button.`, { title: 'Merge brands?', ok: 'Merge' })) return;
  using.forEach(m => saveMaterialFields(m.id, { brand: keep }));
  renameBrandInCompanies(drop, keep);
  status(`"${drop}" is now "${keep}" (${what}).`);
  refreshDataCheck();
}

export function refreshDataCheck(){
  const list = document.getElementById('dcList');
  if(!list || document.getElementById('ssubAllergenPop')) return;     // an open list keeps its button
  const typing = document.activeElement?.classList.contains('dc-price') ? document.activeElement.dataset.id : null;
  const g = gaps();
  if(!g[tab].length && tab !== 'unlinked' && !hasModuleAccess('materials')) tab = 'unlinked';
  if(!g[tab]) tab = 'price';
  document.getElementById('dcTabs').innerHTML = TABS.filter(([k]) => k === 'unlinked' ? hasModuleAccess('recipes') : hasModuleAccess('materials'))
    .map(([k, label]) => `<button type="button" class="btn btn-sm${k === tab ? ' btn-primary' : ''}" aria-pressed="${k === tab}" data-dc-tab="${k}">${label} (${g[k].length})</button>`).join('');
  document.getElementById('dcUsedOnlyLabel').hidden = tab === 'unlinked' || tab === 'brand' || !hasModuleAccess('recipes');
  const q = query.trim().toLowerCase();
  brandPairs = tab === 'brand' ? g.brand.filter(p => !q || `${p.a.name} ${p.b.name}`.toLowerCase().includes(q)) : [];
  const rows = tab === 'brand' ? brandPairs : tab === 'unlinked'
    ? g.unlinked.filter(u => !q || [u.name, ...u.recipes.map(recipeDisplayLabel)].join(' ').toLowerCase().includes(q))
    : g[tab].filter(({ m, used }) => (!usedOnly || used) && (!q || [m.nameEn, m.nameTh, m.vendorCode, m.vendorName].join(' ').toLowerCase().includes(q)));
  list.innerHTML = rows.length ? (tab === 'brand' ? '<div class="dc-dim">Pick the spelling to keep.</div>' : '') + rows.map(tab === 'brand' ? brandRow : tab === 'unlinked' ? unlinkedRow : ingredientRow).join('')
    : `<div class="material-empty">${g[tab].length ? 'Nothing matches.' : 'Nothing is missing here.'}</div>`;
  if(typing) list.querySelector(`.dc-price[data-id="${CSS.escape(typing)}"]`)?.focus({ preventScroll: true });
}

export function mountDataCheckView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  main.innerHTML = `
    <div class="card dc-page page-flat">
      <div class="dc-head page-bar">
        <h1 class="page-title">Incomplete data</h1>
        <input type="search" id="dcSearch" placeholder="Search…" aria-label="Search the list" value="${escapeHtml(query)}">
        ${hasModuleAccess('materials') ? '<button type="button" class="btn btn-sm" id="dcLibrary">Ingredient Library</button>' : ''}
      </div>
      <div class="dc-tabs" id="dcTabs"></div>
      <label class="dc-used" id="dcUsedOnlyLabel"><input type="checkbox" id="dcUsedOnly"${usedOnly ? ' checked' : ''}> Only ingredients used in a recipe</label>
      <div id="dcStatus" class="dc-dim" role="status"></div>
      <div id="dcList"></div>
    </div>`;
  main.querySelector('#dcSearch').addEventListener('input', e => { query = e.target.value; refreshDataCheck(); });
  main.querySelector('#dcUsedOnly').addEventListener('change', e => { usedOnly = e.target.checked; refreshDataCheck(); });
  refreshDataCheck();
}

function goTo(view){
  setMainFeatureView(view);
  renderMain();
  renderSidebar();
}
const status = text => { const el = document.getElementById('dcStatus'); if(el) el.textContent = text; };

function savePrice(id){
  const input = document.querySelector(`.dc-price[data-id="${CSS.escape(id)}"]`);
  const m = ingredientMaster.find(x => x.id === id);
  if(!input || !m) return;
  const value = input.value.trim();
  if(!(parseFloat(value) >= 0)){ status('Type a price per kg first.'); input.focus(); return; }
  const priceIsIdea = document.querySelector(`.dc-idea input[data-id="${CSS.escape(id)}"]`).checked;
  priceDrafts.delete(id);
  ideaDrafts.delete(id);
  input.blur();
  saveMaterialFields(id, { price: value, priceIsIdea });
  status(`Saved ฿${value}${priceIsIdea ? ' (Idea Price)' : ''} for ${materialLabel(m)}.`);
  refreshDataCheck();
}

document.addEventListener('click', e => {
  if(e.target.closest?.('[data-dc-open], #btnMaterialDataCheck')){ goTo('dataCheck'); return; }
  if(mainFeatureView !== 'dataCheck') return;
  const hit = sel => e.target.closest?.(sel);
  let el;
  if((el = hit('[data-dc-tab]'))){ tab = el.dataset.dcTab; status(''); refreshDataCheck(); }
  else if((el = hit('[data-dc-save]'))) savePrice(el.dataset.dcSave);
  else if((el = hit('[data-dc-allergens]'))){
    const id = el.dataset.dcAllergens;
    const current = () => splitAllergens(ingredientMaster.find(x => x.id === id)?.allergens);
    openAllergenPopover(el, current, list => {
      if(!list.length) return;
      saveMaterialFields(id, { allergens: list.join(', ') });
      status(`Saved ${list.join(', ')}.`);
      refreshDataCheck();
    });
  }
  else if((el = hit('[data-dc-merge]'))) mergeBrands(brandPairs[el.dataset.dcMerge]);
  else if((el = hit('[data-dc-notsame]'))){ markBrandsNotSame(brandPairs[el.dataset.dcNotsame].id); status(''); refreshDataCheck(); }
  else if((el = hit('[data-dc-material]'))){ const m = ingredientMaster.find(x => x.id === el.dataset.dcMaterial); if(m) openMaterialDetail(m); }
  else if((el = hit('[data-dc-recipe]'))) openRecipeFromDashboard(el.dataset.dcRecipe);
  else if((el = hit('[data-dc-add]'))){
    const name = el.dataset.dcAdd;
    goTo('materials');
    document.getElementById('btnShowAddMaterial').click();
    document.getElementById(/[฀-๿]/.test(name) ? 'mf-nameTh' : 'mf-nameEn').value = name;
  }
  else if(hit('#dcLibrary')) goTo('materials');
});
document.addEventListener('input', e => { if(e.target.classList?.contains('dc-price')) priceDrafts.set(e.target.dataset.id, e.target.value); });
document.addEventListener('change', e => { if(e.target.closest?.('.dc-pick')) keepPicks.set(brandPairs[e.target.dataset.pair].id, e.target.value); });
document.addEventListener('change', e => { if(e.target.closest?.('.dc-idea')) ideaDrafts.set(e.target.dataset.id, e.target.checked); });
document.addEventListener('keydown', e => { if(e.key === 'Enter' && e.target.classList?.contains('dc-price')){ e.preventDefault(); savePrice(e.target.dataset.id); } });
