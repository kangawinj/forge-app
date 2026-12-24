// Phone layout helpers (screens up to 700px). The rules themselves are in style.css, under "Phone".
// 1. List tables become cards: every cell carries its own column heading (data-label), so nothing is left off-screen.
// 2. A table that still scrolls sideways says so.
// 3. "Pages" opens the whole menu at once instead of sliding along the tab bar.
const PHONE = window.matchMedia('(max-width:700px)');
const CARD_TABLES = '.material-table, .dash-projects-table, .proj-overview-table, .ssub-sample-grid, .ssub-customs-table, .memo-table, .flavor-table-edit';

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
function refresh(){
  if(!PHONE.matches) return;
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
  panel.replaceChildren(...[...tabs.querySelectorAll('.nav-tab')].filter(t => getComputedStyle(t).display !== 'none').map(tab => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'phone-page-item' + (tab.classList.contains('active') ? ' active' : '');
    item.textContent = tab.textContent.trim();
    item.addEventListener('click', () => { setPagesOpen(false); tab.click(); });
    return item;
  }));
}
if(tabs && openBtn && panel){
  openBtn.addEventListener('click', e => { e.stopPropagation(); setPagesOpen(panel.hidden); });
  document.addEventListener('click', e => { if(!panel.hidden && !panel.contains(e.target)) setPagesOpen(false); });
  document.addEventListener('keydown', e => { if(e.key === 'Escape' && !panel.hidden){ setPagesOpen(false); openBtn.focus(); } });
}
refresh();
