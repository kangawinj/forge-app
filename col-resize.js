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
// A table that hides columns passes its own names and says which headings have a fixed width: { name(th), fixed(th) -> '52px' or null }.
// Returns apply(), to be called again after a column is shown or hidden.
export function wireTableColumns(table, key, own){
  const heads = [...table.tHead.rows[0].cells];
  const name = own?.name || (th => th.textContent.trim());
  const fixed = own?.fixed || (th => th === heads[0] ? '64px' : null);
  const wide = window.matchMedia('(min-width:1101px)');   // narrower screens lay these lists out their own way
  const apply = () => {
    const widths = wide.matches && saved[key];
    table.style.tableLayout = widths ? 'fixed' : '';
    table.classList.toggle('cols-set', !!widths);   // a narrowed cell is cut off with "...", as in a spreadsheet
    // Where columns can be hidden, the shown ones are scaled to fill the table exactly, so the fixed ones do not stretch.
    // A column shown after the widths were set has none of its own yet: it gets a fair share (8), not nothing.
    let scale = 1;
    if(widths && own && table.offsetWidth){
      const on = heads.filter(th => th.style.display !== 'none');
      const fixedPx = on.reduce((s, th) => s + (parseFloat(fixed(th)) || 0), 0);
      const share = on.reduce((s, th) => s + (fixed(th) == null ? widths[name(th)] ?? 8 : 0), 0);
      if(share) scale = (100 - fixedPx / table.offsetWidth * 100) / share;
    }
    const pct = th => widths[name(th)] ?? (own ? 8 : null);
    heads.forEach(th => { th.style.width = !widths ? '' : fixed(th) ?? (pct(th) == null ? '' : `${pct(th) * scale}%`); });
    if(!own) return;
    // no edge to drag where the next column on screen cannot give or take width
    const shown = heads.filter(th => th.style.display !== 'none');
    shown.forEach((th, i) => {
      const grip = th.querySelector(':scope > .col-grip');
      if(grip) grip.style.display = shown[i + 1] && fixed(shown[i + 1]) == null ? '' : 'none';
    });
  };
  (own ? heads.filter(th => fixed(th) == null) : heads.slice(1, -2)).forEach(th => addGrip(th, {
    start: () => {
      const shown = heads.filter(h => h.offsetWidth > 0), i = shown.indexOf(th);
      const px = shown.map(h => h.offsetWidth), total = table.offsetWidth, pair = px[i] + px[i + 1];
      return dx => {
        const now = [...px];
        now[i] = clampWidth(px[i] + dx, 48, pair - 48);
        now[i + 1] = pair - now[i];
        shown.forEach((h, n) => { if(fixed(h) == null && name(h)) setColWidth(key, name(h), +(now[n] / total * 100).toFixed(3)); });
        apply();
      };
    },
    reset: () => { delete saved[key]; apply(); }
  }));
  wide.addEventListener('change', () => { if(table.isConnected) apply(); });
  apply();
  return apply;
}
