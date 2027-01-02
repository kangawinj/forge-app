// Recipes list views -- the full-page grid (category tiles → drilled list)
// and the sidebar's compact accordion. Split out of recipes.js (which grew
// past 5,200 lines) -- see recipes.js's own top-of-file comment for the
// overall file split.
import { askText } from './dialogs.js';
import {
  escapeHtml, icon, EMPTY, formatActivityDateTime, mainFeatureView, setMainFeatureView, logActivityEvent,
  playContentTransition, renderSidebar, renderMain, guardNavigation, setCompareSeriesPrefilter
} from './app.js';
import { blankRecipe, saveRecipeToCloud, fullCode, recipeDisplayLabel, allIngredientsInRecipe, seriesKeyDisplay } from './recipes-data.js';
// Circular import back to core recipes.js -- safe, see trials-wizard.js's
// own comment on this same pattern.
import { recipes, currentId, openRecipe, registerNewRecipe } from './recipes.js';
import { recordFilters, filterPanelHtml } from './app-shared-render.js';
import { recipeAllergens } from './recipes-overview.js';

// The filters panel of the full-page view, the same one as Ingredients and Products. Made on first use.
let recipeFilters = null;
const recipeOf = r => r.seriesId || r.id;
const makeRecipeFilters = () => recordFilters({
  noun: 'recipe',
  searchId: 'recipesListSearchInput', listId: 'recipeFilterList', barId: 'recipeFilterBar', toggleId: 'btnRecipeFilters', openKey: 'forgeRecipeFiltersOpen',
  records: () => recipes,
  matchesText: (r, q) => (r.name || 'Untitled').toLowerCase().includes(q),
  groups: [
    { key: 'type', title: 'Product type', none: 'Uncategorized', of: r => (r.productType || '').trim() },
    { key: 'status', title: 'Status', of: r => r.devStatus || 'In Development' },
    { key: 'customer', title: 'Customer', none: 'No customer yet', of: r => (r.customerName || '').trim() },
    { key: 'destination', title: 'Destination', none: 'No destination yet', of: r => (r.destinationCountry || '').trim() },
    { key: 'sales', title: 'Sales', none: 'No sales person yet', of: r => (r.salesRep || '').trim() },
    { key: 'allergen', title: 'Allergen', of: r => recipeAllergens(allIngredientsInRecipe(r)).allergens.map(a => a.name) }
  ],
  missing: [],
  unit: recipeOf,   // a recipe and its Trials count once
  render: () => renderRecipesListGrid()
});

// One recipe row (used by both the flat/filtered list below and the
// sidebar's category accordion) -- same markup, same click-to-open
// behavior, just built once so neither place has to duplicate it.
function appendRecipeItemEl(container, r){
  const div = document.createElement('div');
  div.className = 'recipe-item' + (r.id === currentId ? ' active' : '');
  const allIngredients = allIngredientsInRecipe(r);
  // % is always weight / totalWeight, so it's exactly 100% by construction
  // whenever there's any weight at all (ing.percent is now per-part, so it
  // can't be summed directly to check this).
  const hasWeight = allIngredients.some(i => (parseFloat(i.weight)||0) > 0);
  const totalPct = hasWeight ? 100 : 0;
  const codeDisplay = fullCode(r);
  div.innerHTML = `
    <div class="r-name">${escapeHtml(recipeDisplayLabel(r))}</div>
    <div class="r-meta">${codeDisplay ? escapeHtml(codeDisplay)+' · ' : ''}${totalPct.toFixed(1)}% · ${allIngredients.length} ingredients</div>
  `;
  div.addEventListener('click', () => openFromList(r.id));
  container.appendChild(div);
}
function openFromList(id){
  guardNavigation(() => {
    openRecipe(id);
    setMainFeatureView(null);
    renderMain();
    renderSidebar();
  });
}

// under the category tiles: the recipes worked on last, so the usual one is a single press away
const RECENT_SHOWN = 10;
function renderRecentRecipes(box){
  const recent = [...recipes].sort((a,b) => (b.updatedAt||0) - (a.updatedAt||0)).slice(0, RECENT_SHOWN);
  box.innerHTML = recent.length ? `
    <h2 class="rcp-recent-title">Recently edited</h2>
    <table class="rcp-recent">
      <thead><tr><th>Recipe</th><th class="rcp-recent-cat">Category</th><th class="rcp-recent-by">Edited by</th><th>Edited</th></tr></thead>
      <tbody>${recent.map(r => `
        <tr data-id="${escapeHtml(r.id)}">
          <td><button type="button" class="rcp-recent-open">${escapeHtml(recipeDisplayLabel(r))}</button></td>
          <td class="rcp-recent-cat">${escapeHtml((r.productType||'').trim() || 'Uncategorized')}</td>
          <td class="rcp-recent-by">${escapeHtml((r.updatedBy || r.createdBy || '').split('@')[0]) || EMPTY}</td>
          <td class="rcp-recent-at">${escapeHtml(formatActivityDateTime(r.updatedAt || r.createdAt)) || EMPTY}</td>
        </tr>`).join('')}
      </tbody>
    </table>` : '';
  box.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openFromList(tr.dataset.id)));
}

// Flat (optionally category-filtered) list — used by the full-page Recipes
// view (shown from the "Recipes" tab) to show one Product Type's recipes
// at a time (see recipeCategoryTilesHtml/renderRecipesListGrid below), and
// by the sidebar accordion below as its search-mode fallback.
export function renderRecipeCards(container, query, category){
  if(!container) return;
  const q = (query || '').trim().toLowerCase();
  const sorted = [...recipes].sort((a,b)=>b.updatedAt-a.updatedAt);
  container.innerHTML = '';
  sorted.filter(r => !q || (r.name||'Untitled').toLowerCase().includes(q))
    .filter(r => !category || ((r.productType||'').trim() || 'Uncategorized') === category)
    .forEach(r => appendRecipeItemEl(container, r));
}

// Which Product Type categories are currently expanded in the sidebar's
// compact list -- an accordion rather than the full-page view's separate
// tile screen, since the sidebar's single narrow column has no room for
// two screens. Persists across re-renders (renderSidebar runs constantly,
// on every edit) so toggling a category open doesn't collapse again on
// the next keystroke elsewhere in the app.
let sidebarExpandedCategories = new Set();
// Which Recipe Series sub-groups are expanded within the sidebar — same
// persists-across-re-renders reasoning as sidebarExpandedCategories, one
// level deeper (only Series-enabled recipes ever get this second level;
// legacy recipes render as flat items exactly as before this existed).
let sidebarExpandedSeries = new Set();
let sidebarAutoExpandedFor = null;   // id of the recipe whose group was last auto-opened
let recipesListAutoExpandedFor = null;

// Groups a flat recipe list into "entries" -- either a bare legacy recipe,
// or one collapsed Series entry per distinct seriesId holding every Trial
// that belongs to it (latest Trial first). Shared by the sidebar's
// Product-Type accordion (one call per category) and the full-page
// Recipes view's own category-drilled list below -- both need the exact
// same "group Trials of the same Series together" behavior, just nested
// under a different outer container.
function groupRecipesBySeries(recipeList){
  const entries = [];
  [...recipeList].sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).forEach(r => {
    if(r.seriesId){
      let entry = entries.find(e => e.kind === 'series' && e.seriesId === r.seriesId);
      if(!entry){
        entry = { kind: 'series', seriesId: r.seriesId, seriesKey: r.seriesKey, trials: [], updatedAt: 0 };
        entries.push(entry);
      }
      entry.trials.push(r);
      if((r.updatedAt||0) > entry.updatedAt) entry.updatedAt = r.updatedAt || 0;
    } else {
      entries.push({ kind: 'legacy', recipe: r, updatedAt: r.updatedAt || 0 });
    }
  });
  entries.sort((a,b) => b.updatedAt - a.updatedAt);
  entries.forEach(e => { if(e.kind === 'series') e.trials.sort((a,b) => (b.trialNo||0) - (a.trialNo||0)); });
  return entries;
}

export function renderSidebarRecipeCards(container, query){
  if(!container) return;
  const q = (query || '').trim();
  if(q){
    renderRecipeCards(container, q, null);
    return;
  }
  // The currently open recipe's own category (and Series sub-group, if
  // any) always shows expanded, so switching to it (from a link elsewhere,
  // or reopening the app) never leaves it hidden behind a collapsed group.
  // Done once per opened recipe -- re-adding it on every render meant the group of the
  // recipe you are looking at could never be collapsed (the click removed it, the redraw put it back).
  const current = recipes.find(r => r.id === currentId);
  if(current && sidebarAutoExpandedFor !== current.id){
    sidebarAutoExpandedFor = current.id;
    sidebarExpandedCategories.add((current.productType||'').trim() || 'Uncategorized');
    if(current.seriesId) sidebarExpandedSeries.add(current.seriesId);
  }

  // Each category's entries are either a bare legacy recipe, or one
  // collapsed "series" entry per distinct seriesId holding every Trial
  // that belongs to it — purely an in-memory regrouping of the same
  // `recipes` array every other view already reads fully into memory via
  // onSnapshot, so this adds no new Firestore read pattern.
  const byCategory = new Map();
  recipes.forEach(r => {
    const cat = (r.productType||'').trim() || 'Uncategorized';
    if(!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(r);
  });
  const groups = new Map([...byCategory.entries()].map(([cat, list]) => [cat, groupRecipesBySeries(list)]));
  const sortedCats = [...groups.keys()].sort((a,b) => a.localeCompare(b, undefined, {sensitivity:'base'}));

  container.innerHTML = '';
  sortedCats.forEach(cat => {
    const entries = groups.get(cat);
    // One count per distinct recipe -- a Series (however many Trials it
    // has) counts as 1, same as the category tile counts on the full-page
    // Recipes view, not "however many Trial documents exist."
    const totalCount = entries.length;
    const expanded = sidebarExpandedCategories.has(cat);
    const group = document.createElement('div');
    group.className = 'recipe-category-group';
    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'recipe-category-header' + (expanded ? ' open' : '');
    header.innerHTML = `
      ${icon(expanded ? 'chevron-down' : 'chevron-right', 14)}
      <span class="recipe-category-header-name">${escapeHtml(cat)}</span>
      <span class="recipe-category-header-count">${totalCount}</span>
    `;
    header.addEventListener('click', () => {
      if(sidebarExpandedCategories.has(cat)) sidebarExpandedCategories.delete(cat); else sidebarExpandedCategories.add(cat);
      renderSidebarRecipeCards(container, query);
    });
    group.appendChild(header);
    if(expanded){
      const itemsWrap = document.createElement('div');
      itemsWrap.className = 'recipe-category-items';
      entries.forEach(entry => {
        if(entry.kind === 'legacy'){
          appendRecipeItemEl(itemsWrap, entry.recipe);
          return;
        }
        const seriesExpanded = sidebarExpandedSeries.has(entry.seriesId);
        const seriesGroup = document.createElement('div');
        seriesGroup.className = 'recipe-series-group';
        const seriesHeader = document.createElement('button');
        seriesHeader.type = 'button';
        seriesHeader.className = 'recipe-series-header' + (seriesExpanded ? ' open' : '');
        seriesHeader.innerHTML = `
          ${icon(seriesExpanded ? 'chevron-down' : 'chevron-right', 13)}
          <span class="recipe-series-header-name">${escapeHtml(entry.trials[0]?.name || 'Untitled recipe')}</span>
          <span class="recipe-series-header-meta">${escapeHtml(seriesKeyDisplay(entry.seriesKey, entry.trials[0]))} · ${entry.trials.length} Trial${entry.trials.length === 1 ? '' : 's'}</span>
        `;
        seriesHeader.addEventListener('click', () => {
          if(sidebarExpandedSeries.has(entry.seriesId)) sidebarExpandedSeries.delete(entry.seriesId); else sidebarExpandedSeries.add(entry.seriesId);
          renderSidebarRecipeCards(container, query);
        });
        seriesGroup.appendChild(seriesHeader);
        if(seriesExpanded){
          const seriesItemsWrap = document.createElement('div');
          seriesItemsWrap.className = 'recipe-series-items';
          entry.trials.forEach(t => appendRecipeItemEl(seriesItemsWrap, t));
          seriesGroup.appendChild(seriesItemsWrap);
        }
        itemsWrap.appendChild(seriesGroup);
      });
      group.appendChild(itemsWrap);
    }
    container.appendChild(group);
  });
}

export async function createNewRecipe(){
  let name = await askText('Name of the new recipe', '', { title: 'New recipe', ok: 'Create' });
  while(name !== null && !name.trim()) name = await askText('Type a name to create the recipe', '', { title: 'New recipe', ok: 'Create' });
  if(name === null) return;
  const r = blankRecipe();
  r.name = name.trim();
  registerNewRecipe(r);
  setMainFeatureView(null);
  saveRecipeToCloud(r);
  logActivityEvent('created', 'recipe', r.name || 'Untitled recipe');
  renderSidebar();
  renderMain();
}


// Which Product Type category the full-page Recipes view is currently
// drilled into, or null to show the category tiles themselves -- reset on
// every fresh mount (leaving the tab and coming back starts over at the
// top level, same as everything else in this file that opens a full-page
// view). Typing a search query bypasses categories entirely (shows a flat
// filtered list across every recipe) since search already says exactly
// what the user is looking for.
let recipesListCategoryFilter = null;

// Which Series are expanded in the full-page Recipes view's own
// category-drilled list -- same idea as sidebarExpandedSeries, kept
// separate since the two views have entirely different DOM/lifetimes, and
// reset alongside recipesListCategoryFilter on every fresh mount.
let recipesListExpandedSeries = new Set();

// Series-grouped version of renderRecipeCards for the full-page Recipes
// view's own category-drilled list (query-free, one category at a time) --
// mirrors renderSidebarRecipeCards' inner per-category rendering, just
// without the outer Product-Type accordion layer (this list is already
// scoped to one category by the time it's called).
function renderCategoryRecipeList(container, category, keep = () => true){
  if(!container) return;
  const current = recipes.find(r => r.id === currentId);
  if(current && current.seriesId && recipesListAutoExpandedFor !== current.id && ((current.productType||'').trim() || 'Uncategorized') === category){
    recipesListAutoExpandedFor = current.id;
    recipesListExpandedSeries.add(current.seriesId);
  }
  const categoryRecipes = recipes.filter(r => (!category || ((r.productType||'').trim() || 'Uncategorized') === category) && keep(r));
  const entries = groupRecipesBySeries(categoryRecipes);

  container.innerHTML = '';
  entries.forEach(entry => {
    if(entry.kind === 'legacy'){
      appendRecipeItemEl(container, entry.recipe);
      return;
    }
    const seriesExpanded = recipesListExpandedSeries.has(entry.seriesId);
    const seriesGroup = document.createElement('div');
    seriesGroup.className = 'recipe-series-group';
    const seriesHeader = document.createElement('button');
    seriesHeader.type = 'button';
    seriesHeader.className = 'recipe-series-header' + (seriesExpanded ? ' open' : '');
    seriesHeader.innerHTML = `
      ${icon(seriesExpanded ? 'chevron-down' : 'chevron-right', 13)}
      <span class="recipe-series-header-name">${escapeHtml(entry.trials[0]?.name || 'Untitled recipe')}</span>
      <span class="recipe-series-header-meta">${escapeHtml(seriesKeyDisplay(entry.seriesKey, entry.trials[0]))} · ${entry.trials.length} Trial${entry.trials.length === 1 ? '' : 's'}</span>
    `;
    seriesHeader.addEventListener('click', () => {
      if(recipesListExpandedSeries.has(entry.seriesId)) recipesListExpandedSeries.delete(entry.seriesId); else recipesListExpandedSeries.add(entry.seriesId);
      renderCategoryRecipeList(container, category, keep);
    });
    seriesGroup.appendChild(seriesHeader);
    if(seriesExpanded){
      const seriesItemsWrap = document.createElement('div');
      seriesItemsWrap.className = 'recipe-series-items';
      entry.trials.forEach(t => appendRecipeItemEl(seriesItemsWrap, t));
      seriesGroup.appendChild(seriesItemsWrap);
    }
    container.appendChild(seriesGroup);
  });
}

export function mountRecipesListView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  recipesListCategoryFilter = null;
  recipesListExpandedSeries = new Set();
  recipesListAutoExpandedFor = null;   // a fresh visit opens the current recipe's group once again
  main.innerHTML = `
    <div class="card lib-page page-flat" id="libPage">
      <div class="recipes-list-toolbar material-search page-bar" style="display:flex;gap:8px;align-items:center;">
        <h1 class="page-title">Recipes</h1>
        <input type="search" id="recipesListSearchInput" aria-label="Search recipes" placeholder="Search product name…" style="flex:1;">
        <button class="btn btn-sm" id="btnCompareFromRecipesList">${icon('scale', 14)} Compare Recipes</button>
        <button class="btn btn-primary btn-sm page-new" id="btnNewFromRecipesList">${icon('plus', 14)} <span class="page-new-long">New Recipe</span><span class="page-new-short">New</span></button>
      </div>
      <div class="rcp-body">
        ${filterPanelHtml('btnRecipeFilters', 'recipeFilterList')}
        <div class="rcp-main">
          <div class="pfl-bar" id="recipeFilterBar"></div>
          <div class="rcp-content">
            <div id="recipesListCategoryHeader"></div>
            <div class="recipe-category-grid" id="recipesListCategoryGrid"></div>
            <div id="recipesListRecent"></div>
            <div class="recipe-list" id="recipesListGrid"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btnNewFromRecipesList').addEventListener('click', createNewRecipe);
  document.getElementById('btnCompareFromRecipesList').addEventListener('click', () => {
    setCompareSeriesPrefilter(null); // plain "Compare Recipes" entry — unfiltered, unlike "Compare Trials"
    setMainFeatureView('compare');
    renderMain();
    renderSidebar();
  });
  document.getElementById('recipesListSearchInput').addEventListener('input', renderRecipesListGrid);

  (recipeFilters ||= makeRecipeFilters()).wire();
  renderRecipesListGrid();
  playContentTransition(main);
}

// Product Type tiles (one per distinct r.productType, "Uncategorized" for
// blank) with a recipe count each -- clicking one drills into that
// category's own filtered recipe list via renderRecipeCards.
function recipeCategoryTilesHtml(){
  // A count here means "distinct recipes," not "documents" -- every Trial
  // of the same Series is one recipe, not one each, so this groups by
  // Series (same as the list itself does once drilled in) before counting,
  // instead of just counting every recipe document in the category.
  const byCategory = new Map();
  recipes.forEach(r => {
    const cat = (r.productType||'').trim() || 'Uncategorized';
    if(!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(r);
  });
  const counts = new Map([...byCategory.entries()].map(([cat, list]) => [cat, groupRecipesBySeries(list).length]));
  const sorted = [...counts.entries()].sort((a,b) => a[0].localeCompare(b[0], undefined, {sensitivity:'base'}));
  return sorted.map(([cat, count]) => `
    <button type="button" class="recipe-category-tile" data-category="${escapeHtml(cat)}">
      <div class="recipe-category-tile-name">${escapeHtml(cat)}</div>
      <div class="recipe-category-tile-count">${count} recipe${count === 1 ? '' : 's'}</div>
    </button>
  `).join('');
}

// the recipe page's breadcrumb: open the list already inside one Product Type
export function showRecipeCategory(category){
  recipesListCategoryFilter = category;
  renderRecipesListGrid();
}

export function renderRecipesListGrid(){
  const query = document.getElementById('recipesListSearchInput')?.value || '';
  const q = query.trim();
  const headerEl = document.getElementById('recipesListCategoryHeader');
  const catGridEl = document.getElementById('recipesListCategoryGrid');
  const listEl = document.getElementById('recipesListGrid');

  const matching = recipes.filter(r => recipeFilters.matches(r));
  recipeFilters.draw(new Set(matching.map(recipeOf)).size);
  const filtering = document.getElementById('libPage').classList.contains('filtering');
  const showingCategoryTiles = !q && !filtering && !recipesListCategoryFilter;
  catGridEl.style.display = showingCategoryTiles ? '' : 'none';
  listEl.style.display = showingCategoryTiles ? 'none' : '';
  const recentEl = document.getElementById('recipesListRecent');
  recentEl.style.display = showingCategoryTiles ? '' : 'none';

  if(showingCategoryTiles){
    headerEl.innerHTML = '';
    catGridEl.innerHTML = recipeCategoryTilesHtml();
    catGridEl.querySelectorAll('.recipe-category-tile').forEach(btn => {
      btn.addEventListener('click', () => {
        recipesListCategoryFilter = btn.dataset.category;
        renderRecipesListGrid();
      });
    });
    renderRecentRecipes(recentEl);
    return;
  }

  headerEl.innerHTML = (!q && recipesListCategoryFilter) ? `
    <button type="button" class="btn btn-sm" id="btnBackToRecipeCategories" style="margin-bottom:10px;">${icon('chevron-left', 14)} All Categories</button>
    <div class="recipe-category-current">${escapeHtml(recipesListCategoryFilter)}</div>
  ` : '';
  const backBtn = document.getElementById('btnBackToRecipeCategories');
  if(backBtn) backBtn.addEventListener('click', () => { recipesListCategoryFilter = null; renderRecipesListGrid(); });

  // Typing a search query stays a flat filtered list across every recipe
  // (matches the sidebar's own search behavior). Inside a category, and whenever
  // filters are on, recipes are grouped by Series -- one entry per recipe, as the
  // numbers count them -- and a Series' Trials can be drilled into one at a time.
  const inCategory = !q && recipesListCategoryFilter;
  if(filtering || inCategory){
    renderCategoryRecipeList(listEl, inCategory || null, r => recipeFilters.matches(r));
  } else {
    listEl.innerHTML = '';
    [...matching].sort((x, y) => y.updatedAt - x.updatedAt).forEach(r => appendRecipeItemEl(listEl, r));
  }
  if(!listEl.children.length && (q || filtering)){
    const none = q ? `No recipes match "${escapeHtml(q)}"` : 'No recipes match the selected filters';
    listEl.innerHTML = `<div class="search-none">${none}<div><button type="button" class="btn btn-sm">${filtering ? 'Clear search and filters' : 'Clear search'}</button></div></div>`;
    listEl.querySelector('button').addEventListener('click', () => {
      const input = document.getElementById('recipesListSearchInput');
      input.value = '';
      recipeFilters.reset();
      renderRecipesListGrid();
      input.focus();
    });
  }
}
