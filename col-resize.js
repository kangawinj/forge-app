// Drag the right edge of a column heading to change its width (a mouse, on screens wide enough for a table); double-click the
// edge to go back to the normal width. The widths are kept in this browser only.
const KEY = 'forgeColWidths';
let saved = {};
try{ saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }catch(e){ /* unreadable: normal widths */ }
function store(){ try{ localStorage.setItem(KEY, JSON.stringify(saved)); }catch(e){ /* storage blocked: widths last until reload */ } }

export const colWidth = (table, col, fallback) => saved[table]?.[col] ?? fallback;
export function setColWidth(table, col, width){
  const widths = saved[table] ||= {};
  if(width == null) delete widths[col];
  else widths[col] = width;
}
export const clampWidth = (w, min, max) => Math.round(Math.min(max, Math.max(min, w)));

// start() is called on press and returns move(dx); reset() on double-click
export function addGrip(cell, { start, reset }){
  if(cell.querySelector(':scope > .col-grip')) return;
  const grip = document.createElement('span');
  grip.className = 'col-grip';
  grip.title = 'Drag to change the width, double-click to reset';
  grip.setAttribute('aria-hidden', 'true');
  grip.addEventListener('pointerdown', e => {
    if(e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x = e.clientX, scale = cell.getBoundingClientRect().width / cell.offsetWidth || 1;   // the Projects table can be zoomed
    const move = start();
    let moved = false;
    const drag = ev => {
      if(!(ev.buttons & 1)){ done(); return; }   // released outside the window
      moved = true;
      move((ev.clientX - x) / scale);
    };
    const done = () => {
      window.removeEventListener('pointermove', drag);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      document.body.classList.remove('col-resizing');
      if(moved) store();
    };
    window.addEventListener('pointermove', drag);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    document.body.classList.add('col-resizing');
  });
  grip.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
  grip.addEventListener('dblclick', e => { e.stopPropagation(); reset(); store(); });
  cell.appendChild(grip);
}

// An ordinary <table> that fills its place: dragging moves the border between two columns, so the table stays as wide as before.
// The first column (the photo) and the last two (nothing to their right to give or take from) keep their edges.
export function wireTableColumns(table, key){
  const heads = [...table.tHead.rows[0].cells];
  const name = th => th.textContent.trim();
  const wide = window.matchMedia('(min-width:1101px)');   // narrower screens lay these lists out their own way
  const apply = () => {
    const widths = wide.matches && saved[key];
    table.style.tableLayout = widths ? 'fixed' : '';
    table.classList.toggle('cols-set', !!widths);   // a narrowed cell is cut off with "...", as in a spreadsheet
    heads.forEach((th, i) => { th.style.width = !widths ? '' : i === 0 ? '64px' : widths[name(th)] ? `${widths[name(th)]}%` : ''; });
  };
  heads.slice(1, -2).forEach(th => addGrip(th, {
    start: () => {
      const shown = heads.filter(h => h.offsetWidth > 0), i = shown.indexOf(th);
      const px = shown.map(h => h.offsetWidth), total = table.offsetWidth, pair = px[i] + px[i + 1];
      return dx => {
        const now = [...px];
        now[i] = clampWidth(px[i] + dx, 48, pair - 48);
        now[i + 1] = pair - now[i];
        shown.forEach((h, n) => { if(h !== heads[0] && name(h)) setColWidth(key, name(h), +(now[n] / total * 100).toFixed(3)); });
        apply();
      };
    },
    reset: () => { delete saved[key]; apply(); }
  }));
  wide.addEventListener('change', () => { if(table.isConnected) apply(); });
  apply();
}
