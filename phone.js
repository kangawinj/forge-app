// Phone layout helpers (screens up to 700px). The rules themselves are in style.css, under "Phone".
// 1. List tables become cards: every cell carries its own column heading (data-label), so nothing is left off-screen.
// 2. A table that still scrolls sideways says so.
// 3. One button in the top bar takes the place of the tab bar: it shows the name of the open page and lists every page.
const PHONE = window.matchMedia('(max-width:700px)');
const CARD_TABLES = '.material-table, .dash-projects-table, .proj-overview-table, .ssub-sample-grid, .ssub-customs-table, .flavor-table-edit, .pf-composition-table, #subIngredientsTable';

function headingText(th){
  return (th.querySelector('.proj-th-label') || th).textContent.trim();
}
function labelCells(table){
  const heads = [...(table.tHead?.rows[0]?.cells || [])].map(headingText);
  [...table.tBodies].forEach(body => [...body.rows].forEach(row => {
    if(row.cells.length !== heads.length) return;            // a full-width row (an open project, "nothing found")
    [...row.cells].forEach((cell, i) => {
      cell.dataset.label = heads[i];
      const box = cell.querySelector('input, select, textarea');
      const picture = cell.querySelector('img, svg, button, .material-thumb');
      // empty = a read-only box with nothing in it, or a cell with no content at all
      const empty = box ? (!box.value.trim() && (box.readOnly || box.disabled) && !picture) : (!cell.textContent.trim() && !picture);
      cell.toggleAttribute('data-empty', empty);
    });
  }));
}
function addProjectSortButton(){
  const table = document.querySelector('.proj-overview-table');
  if(!table || table.parentElement.querySelector('.phone-sort-btn')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn phone-sort-btn';
  btn.textContent = 'Sort and filter';
  btn.setAttribute('aria-expanded', String(sortOpen));
  table.classList.toggle('phone-sort-open', sortOpen);
  btn.addEventListener('click', () => {
    sortOpen = !sortOpen;
    table.classList.toggle('phone-sort-open', sortOpen);
    btn.setAttribute('aria-expanded', String(sortOpen));
  });
  table.before(btn);
}
let sortOpen = false;

// Compare Recipes squeezes every recipe into the width of the page. Give each column a readable width and let the table slide.
function widenCompareTables(){
  if(!document.getElementById('comparePickers')) return;
  document.querySelectorAll('#mainArea .compare-table').forEach(table => {
    if(!table.parentElement.classList.contains('phone-table-box')){
      const box = document.createElement('div');
      box.className = 'phone-table-box';
      table.replaceWith(box);
      box.append(table);
    }
    const cols = [...table.querySelectorAll('col')];
    const width = cols.reduce((sum, col, i) => sum + (i === 0 ? 116 : parseFloat(col.style.width) || 92), 0);
    table.style.setProperty('--phone-table-w', width + 'px');
  });
}
function markSideways(){
  widenCompareTables();
  document.querySelectorAll('#mainArea table').forEach(table => {
    const box = table.parentElement;
    if(!box || table.matches(CARD_TABLES)) return;
    const scrolls = /auto|scroll/.test(getComputedStyle(box).overflowX) && box.scrollWidth > box.clientWidth + 12;
    box.classList.toggle('phone-scrolls', scrolls);
  });
}
// A one-line box that is only being read cuts a long text off: show the whole text under its label instead.
function showFullText(){
  document.querySelectorAll('#mainArea input').forEach(box => {
    if(box.type !== 'text') return;
    const next = box.nextElementSibling;
    const shown = next?.classList.contains('phone-full-text') ? next : null;
    const reading = box.readOnly || box.disabled;
    if(shown && (!reading || shown.textContent !== box.value)){ shown.remove(); box.classList.remove('phone-has-full'); }
    if(!reading || box.classList.contains('phone-has-full')) return;
    if(box.clientWidth && box.scrollWidth > box.clientWidth + 1){
      const full = document.createElement('div');
      full.className = 'phone-full-text';
      full.textContent = box.value;
      box.after(full);
      box.classList.add('phone-has-full');
    }
  });
}
// Projects, months only: a card shows the newest update in two lines; "Show all" opens every month of that project.
const openCards = new Set();
function shortProjectCards(){
  document.querySelectorAll('#projPage:not(.mu-all) .proj-xl-row').forEach(row => {
    const updates = row.querySelectorAll(':scope > .proj-mu-cell:not(.proj-mu-cell-empty)');
    if(!updates.length || row.querySelector(':scope > .proj-mu-phone-actions')) return;
    const id = updates[0].dataset.projectId;
    const bar = document.createElement('div');
    bar.className = 'proj-mu-phone-actions';
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'btn btn-sm';
    const show = open => {
      row.classList.toggle('mu-open', open);
      all.textContent = open ? 'Show less' : `Show all (${updates.length})`;
      all.setAttribute('aria-expanded', String(open));
    };
    all.addEventListener('click', e => {
      e.stopPropagation();
      const open = !openCards.has(id);
      if(open) openCards.add(id); else openCards.delete(id);
      show(open);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn btn-sm';
    const latest = row.querySelector(':scope > .mu-latest');
    add.textContent = latest?.classList.contains('proj-mu-cell-empty') ? 'Add update' : 'Edit update';
    add.addEventListener('click', e => { e.stopPropagation(); latest?.querySelector('[data-role="proj-mu-edit"]')?.click(); });
    bar.append(all, add);
    bar.addEventListener('click', e => e.stopPropagation());
    row.append(bar);
    show(openCards.has(id));
  });
}
function refresh(){
  if(!PHONE.matches) return;
  shortProjectCards();
  showFullText();
  document.querySelectorAll(CARD_TABLES).forEach(labelCells);
  addProjectSortButton();
  markSideways();
}
let queued = false;
function queue(){
  if(queued || !PHONE.matches) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; refresh(); });
}
new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('click', () => setTimeout(queue, 50));
PHONE.addEventListener('change', queue);

// ---- Pages menu ----
const tabs = document.querySelector('.navbar-tabs');
const openBtn = document.getElementById('btnPhonePages');
const panel = document.getElementById('phonePages');
function setPagesOpen(open){
  panel.hidden = !open;
  openBtn.setAttribute('aria-expanded', String(open));
  if(!open) return;
  const home = document.getElementById('navbarBrand');
  const pages = [...tabs.querySelectorAll('.nav-tab')].filter(t => getComputedStyle(t).display !== 'none');
  const atHome = !pages.some(t => t.classList.contains('active'));
  panel.replaceChildren(...[home, ...pages].map(tab => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'phone-page-item' + ((tab === home ? atHome : tab.classList.contains('active')) ? ' active' : '');
    item.textContent = tab === home ? 'Home' : tab.textContent.trim();
    item.addEventListener('click', () => { setPagesOpen(false); tab.click(); });
    return item;
  }));
}
function showPageName(){
  const name = tabs.querySelector('.nav-tab.active')?.textContent.trim() || 'Home';
  if(openBtn.firstElementChild.textContent !== name) openBtn.firstElementChild.textContent = name;
  openBtn.setAttribute('aria-label', `Open another page (now on ${name})`);
}
if(tabs && openBtn && panel){
  showPageName();
  new MutationObserver(showPageName).observe(tabs, { attributes: true, attributeFilter: ['class'], subtree: true });
  let openedAt = 0;
  openBtn.addEventListener('click', e => {
    e.stopPropagation();
    if(!panel.hidden && Date.now() - openedAt < 450) return;     // a double tap: leave the list open
    setPagesOpen(panel.hidden);
    openedAt = Date.now();
  });
  document.addEventListener('click', e => { if(!panel.hidden && !panel.contains(e.target)) setPagesOpen(false); });
  document.addEventListener('keydown', e => { if(e.key === 'Escape' && !panel.hidden){ setPagesOpen(false); openBtn.focus(); } });
}
refresh();

// ---- Menu down the left side (computers): full width, or icons only. Without a choice of your own it is icons only below 1300px. ----
const miniBtn = document.getElementById('btnNavMini');
if(tabs && miniBtn){
  const narrow = window.matchMedia('(max-width:1299px)');
  const choice = () => { try{ return localStorage.getItem('forgeNavMini'); }catch(e){ return null; } };
  const apply = () => {
    const saved = choice(), mini = saved === null ? narrow.matches : saved === '1';
    document.body.classList.toggle('nav-mini', mini);
    miniBtn.textContent = mini ? '' : 'Collapse menu';
    miniBtn.setAttribute('aria-label', mini ? 'Expand menu' : 'Collapse menu');
    [...tabs.querySelectorAll('.nav-tab, .nav-home')].forEach(t => { t.title = mini ? t.textContent.trim() : ''; });
    window.dispatchEvent(new Event('resize'));   // tables that measure their width
  };
  miniBtn.addEventListener('click', () => {
    try{ localStorage.setItem('forgeNavMini', document.body.classList.contains('nav-mini') ? '0' : '1'); }catch(e){}
    apply();
  });
  narrow.addEventListener('change', apply);
  apply();
}

// ---- Recipe list beside an open recipe (computers): fold it to a thin strip so the recipe gets the whole width. Remembered on this device. ----
const listBtn = document.getElementById('btnListFold');
if(listBtn){
  const applyList = folded => {
    document.body.classList.toggle('list-folded', folded);
    listBtn.title = folded ? 'Show the recipe list' : 'Hide the recipe list';
    listBtn.setAttribute('aria-label', listBtn.title);
    listBtn.setAttribute('aria-expanded', String(!folded));
    window.dispatchEvent(new Event('resize'));   // tables that measure their width
  };
  listBtn.addEventListener('click', () => {
    const folded = !document.body.classList.contains('list-folded');
    try{ localStorage.setItem('forgeRecipeListFolded', folded ? '1' : '0'); }catch(e){}
    applyList(folded);
  });
  let saved = null;
  try{ saved = localStorage.getItem('forgeRecipeListFolded'); }catch(e){}
  applyList(saved === '1');
}
