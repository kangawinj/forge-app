// One search box for the whole app (the Search button, or Ctrl+K). It looks through what is already loaded on this
// device, only in the pages this person is allowed to open, and opens the chosen item.
import {
  escapeHtml, icon, hasModuleAccess, productList, ingredientMaster,
  setMainFeatureView, renderMain, renderSidebar, guardNavigation, openMaterialDetail, materialLabel
} from './app.js';
import { recipes } from './recipes.js';
import { recipeDisplayLabel, allIngredientsInRecipe, fullCode } from './recipes-data.js';
import { searchableProjects, showProject } from './projects.js';
import { submissions, showSubmission } from './sampleSubmissions.js';
import { openProductDetail } from './products.js';
import { searchableMemos, showMemo } from './memos.js';
import { trials, trialExpandedIds, renderTrialsList } from './trials.js';
import { trialLabel } from './trials-data.js';
import { openRecipeFromDashboard } from './app-dashboard.js';

const PER_GROUP = 6;
const join = parts => parts.filter(Boolean).join(' · ');

function goTo(view){
  setMainFeatureView(view);
  renderMain();
  renderSidebar();
}

// Each source: the page it belongs to, its items, what a result shows, what is searched, and how to open one.
const SOURCES = [
  { key: 'projects', label: 'Projects', items: () => searchableProjects(),
    title: p => p.name || 'Untitled project',
    sub: p => join([p.customerName, p.destinationCountry, p.status]),
    more: p => [p.code, p.projectCode, p.factoryName, p.responsiblePerson, p.ownerSalesRep, p.overview, ...(p.products || []).map(x => x && x.name)],
    open: p => guardNavigation(() => { goTo('projects'); showProject(p.id); }) },
  { key: 'recipes', label: 'Recipes', items: () => recipes,
    title: r => recipeDisplayLabel(r),
    sub: r => join([r.customerName, r.productType]),
    more: r => [r.name, r.code, fullCode(r), ...allIngredientsInRecipe(r).map(i => i.name)],
    open: r => guardNavigation(() => openRecipeFromDashboard(r.id)) },
  { key: 'sampleSubmissions', label: 'Sample Submissions', items: () => submissions,
    title: s => s.customer || 'No customer',
    sub: s => join([s.formNo, s.destination]),
    more: s => [s.trackingNo, s.projectLead, s.coordinator, s.notes, ...(s.samples || []).map(x => x.manualProductName || (productList.find(p => p.id === x.productId) || {}).name)],
    open: s => guardNavigation(() => { goTo('sampleSubmissions'); showSubmission(s.id); }) },
  { key: 'productList', label: 'Products', items: () => productList,
    title: p => p.name || 'Untitled product',
    sub: p => join([p.code, p.sampleCode, p.factory]),
    more: p => [p.productType, p.ideaMenuName],
    open: p => openProductDetail(p) },
  { key: 'materials', label: 'Ingredients', items: () => ingredientMaster,
    title: m => materialLabel(m),
    sub: m => join([m.vendorName, m.manufacturer]),
    more: m => [m.nameEn, m.nameTh, m.vendorCode, m.brand, m.insNumber],
    open: m => openMaterialDetail(m) },
  { key: 'memos', label: 'Memo', items: () => searchableMemos(),
    title: m => m.topic || 'Untitled memo',
    sub: m => join([m.companyName, m.date]),
    more: m => [m.participants, m.author, m.detail],
    open: m => guardNavigation(() => { goTo('memos'); showMemo(m.id); }) },
  { key: 'trials', label: 'Sample Evaluation', items: () => trials,
    title: t => trialLabel(t),
    sub: () => '',
    more: t => [t.title, t.name, t.customerName],
    open: t => guardNavigation(() => { goTo('trials'); trialExpandedIds.add(t.id); renderTrialsList(); }) }
];

// Every word typed has to be somewhere in the item; items with the words in their title come first.
export function searchAll(query){
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if(!words.length) return [];
  return SOURCES.filter(src => hasModuleAccess(src.key)).map(src => {
    const hits = [];
    (src.items() || []).forEach(item => {
      const title = String(src.title(item) || ''), sub = String(src.sub(item) || '');
      const head = (title + ' ' + sub).toLowerCase();
      const all = head + ' ' + src.more(item).filter(Boolean).join(' ').toLowerCase();
      if(!words.every(w => all.includes(w))) return;
      hits.push({ item, title, sub, rank: words.every(w => title.toLowerCase().includes(w)) ? 0 : words.every(w => head.includes(w)) ? 1 : 2 });
    });
    hits.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
    return { src, total: hits.length, hits: hits.slice(0, PER_GROUP) };
  }).filter(g => g.total);
}

let shown = [];     // the results on screen, in order
let picked = 0;

function draw(){
  const box = document.getElementById('gsResults');
  if(!box) return;
  const query = document.getElementById('gsInput').value;
  const groups = searchAll(query);
  shown = [];
  box.innerHTML = !query.trim()
    ? '<div class="gs-empty">Type a customer, product, ingredient or code.</div>'
    : !groups.length ? '<div class="gs-empty">Nothing found.</div>'
    : groups.map(g => `
      <div class="gs-group">${escapeHtml(g.src.label)} <span>${g.total}</span></div>
      ${g.hits.map(h => {
        const n = shown.push({ src: g.src, item: h.item }) - 1;
        return `<button type="button" class="gs-item" data-gs="${n}" role="option"><span class="gs-title">${escapeHtml(h.title)}</span><span class="gs-sub">${escapeHtml(h.sub)}</span></button>`;
      }).join('')}
      ${g.total > g.hits.length ? `<div class="gs-more">${g.total - g.hits.length} more — type another word to narrow it down</div>` : ''}`).join('');
  picked = 0;
  mark();
}
function mark(){
  document.querySelectorAll('#gsResults .gs-item').forEach((el, i) => {
    el.classList.toggle('picked', i === picked);
    el.setAttribute('aria-selected', String(i === picked));
    if(i === picked) el.scrollIntoView({ block: 'nearest' });
  });
}
function choose(n){
  const hit = shown[n];
  if(!hit) return;
  closeSearch();
  hit.src.open(hit.item);
}

export function closeSearch(){ document.getElementById('gsOverlay')?.remove(); }

export function openSearch(){
  if(document.getElementById('gsOverlay')) return;
  const over = document.createElement('div');
  over.id = 'gsOverlay';
  over.innerHTML = `
    <div class="gs-box" role="dialog" aria-label="Search everything">
      <div class="gs-head">${icon('search', 16)}<input type="search" id="gsInput" placeholder="Search everything…" autocomplete="off" aria-label="Search everything">
        <button type="button" class="btn btn-sm" id="gsClose">Close</button></div>
      <div id="gsResults" role="listbox"></div>
    </div>`;
  document.body.appendChild(over);
  const input = over.querySelector('#gsInput');
  input.addEventListener('input', draw);
  over.addEventListener('mousedown', e => { if(e.target === over) closeSearch(); });
  over.querySelector('#gsClose').addEventListener('click', closeSearch);
  over.querySelector('#gsResults').addEventListener('click', e => { const b = e.target.closest('[data-gs]'); if(b) choose(+b.dataset.gs); });
  over.addEventListener('keydown', e => {
    if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closeSearch(); }
    else if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){
      e.preventDefault();
      picked = Math.max(0, Math.min(shown.length - 1, picked + (e.key === 'ArrowDown' ? 1 : -1)));
      mark();
    }else if(e.key === 'Enter' && e.target === input && !e.isComposing){ e.preventDefault(); choose(picked); }
  });
  draw();
  input.focus();
}

// only once signed in (the app is on screen)
const appShown = () => { const root = document.getElementById('appRoot'); return !!root && root.style.display !== 'none'; };
document.addEventListener('keydown', e => {
  if((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyK' && appShown()){ e.preventDefault(); openSearch(); }
});
document.addEventListener('click', e => {
  if(e.target.closest?.('#btnNavSearch, #btnSearchTop')) openSearch();
});
