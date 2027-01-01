// Excel-like range selection in Projects by Status (List): drag with the mouse (or Shift+click, Shift+arrows) to select a block of
// cells, Ctrl+C copies it as tab-separated text (pastes straight into Excel), Ctrl+V pastes into the editable cells.
// The anchor is the table's own cell cursor; this file only keeps the opposite corner. What the cells mean (their text, and how a
// pasted value is saved) stays in projects.js and comes in through `d`.

let d = null;          // { cursor(), setCursor(id), cellId(cell), cellOf(id), cellText(cell), reveal(cell), paste(pairs), note(msg) }
let end = null;        // { at: the opposite corner, anchor: the cursor it belongs to }
let drag = null;

const keyOf = at => at ? `${at.id}|${at.month || at.idx}` : '';
const shown = el => el.getClientRects().length > 0;
const allRows = () => [...document.querySelectorAll('.proj-xl-row')].filter(shown);
// the cell (direct child of a row) that holds an element; the No. cell is not selectable
function cellAt(el){
  const row = el?.closest?.('.proj-xl-row');
  if(!row) return null;
  while(el && el.parentElement !== row) el = el.parentElement;
  return el && el !== row.firstElementChild ? el : null;
}
function corners(){
  const a = d.cellOf(d.cursor());
  if(!a || !shown(a)) return null;
  const b = (end && end.anchor === keyOf(d.cursor()) && d.cellOf(end.at)) || a;
  const rows = allRows(), at = c => [rows.indexOf(c.parentElement), [...c.parentElement.children].indexOf(c)];
  const [ar, ac] = at(a), [br, bc] = at(b);
  if(ar < 0 || br < 0) return null;
  return { rows, r1: Math.min(ar, br), r2: Math.max(ar, br), c1: Math.min(ac, bc), c2: Math.max(ac, bc) };
}
const block = q => q.rows.slice(q.r1, q.r2 + 1).map(row => [...row.children].slice(q.c1, q.c2 + 1).filter(shown));

export function paintProjRange(){
  if(!d) return;
  document.querySelectorAll('.proj-xl-row > .pl-range').forEach(c => c.classList.remove('pl-range'));
  if(end && end.anchor !== keyOf(d.cursor())) end = null;
  const q = end && corners();
  if(q) block(q).flat().forEach(c => c.classList.add('pl-range'));
}
export function clearProjRange(){ end = null; paintProjRange(); }
function extendTo(at){ end = { at, anchor: keyOf(d.cursor()) }; paintProjRange(); }

// true when a key or clipboard event belongs to the table (nothing being typed, no window on top of it)
function idle(e){
  if(e.target.closest?.('input, textarea, select, [contenteditable="true"], .pl-inline')) return false;
  return !document.querySelector('.modal-overlay.open, .pcf-pop, .ask-overlay');
}

const quote = v => /[\t\r\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
// Excel's clipboard text: tabs between cells, new lines between rows, a cell with new lines or quotes wrapped in quotes
export function parseTsv(text){
  const rows = [[]];
  let v = '', quoted = false;
  for(let i = 0; i < text.length; i++){
    const ch = text[i];
    if(quoted){
      if(ch !== '"') v += ch;
      else if(text[i + 1] === '"'){ v += '"'; i++; }
      else quoted = false;
    }else if(ch === '"' && v === '') quoted = true;
    else if(ch === '\t'){ rows.at(-1).push(v); v = ''; }
    else if(ch === '\n'){ rows.at(-1).push(v); v = ''; rows.push([]); }
    else if(ch !== '\r') v += ch;
  }
  rows.at(-1).push(v);
  if(rows.length > 1 && rows.at(-1).length === 1 && rows.at(-1)[0] === '') rows.pop();   // Excel ends with a new line
  return rows;
}

export function wireProjRange(deps){
  if(d) return;
  d = deps;
  let mx = 0, my = 0, timer = null;
  const over = () => {
    const cell = cellAt(document.elementFromPoint(mx, my));
    if(!cell) return;
    const at = d.cellId(cell);
    if(!drag.on){
      if(keyOf(at) === keyOf(drag.from)) return;   // still inside the first cell: a click, or selecting its text
      drag.on = true;
      d.setCursor(drag.from);
      document.body.classList.add('pl-ranging');
      timer = setInterval(edgeScroll, 60);
    }
    window.getSelection().removeAllRanges();
    extendTo(at);
  };
  // dragging near an edge scrolls, so the block can be longer than the window
  function edgeScroll(){
    const box = document.querySelector('.proj-mu-hscroll');
    if(!box) return;
    const r = box.getBoundingClientRect();
    const dx = mx > Math.min(r.right, innerWidth) - 40 ? 30 : mx < r.left + 40 ? -30 : 0;
    const dy = my > innerHeight - 50 ? 30 : my < 110 ? -30 : 0;
    if(dx) box.scrollLeft += dx;
    if(dy) window.scrollBy(0, dy);
    if(dx || dy) over();
  }
  const stop = () => {
    if(!drag) return;
    if(drag.on){
      // the click that follows the drag must not move the cursor or open anything
      const eat = e => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', eat, true);
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
    }
    clearInterval(timer);
    document.body.classList.remove('pl-ranging');
    drag = null;
  };
  const own = e => {   // the cell a mouse press may start a selection in
    const cell = cellAt(e.target);
    if(!cell || e.target.closest('input, select, textarea, .pl-inline')) return null;
    const btn = e.target.closest('button');
    return btn && !btn.matches('.proj-gallery-list-identity') ? null : cell;
  };
  document.addEventListener('pointerdown', e => {
    if(e.button !== 0 || e.pointerType !== 'mouse' || e.shiftKey) return;
    const cell = own(e);
    if(cell) drag = { from: d.cellId(cell), on: false };
  });
  document.addEventListener('pointermove', e => {
    if(!drag) return;
    if(!(e.buttons & 1)){ stop(); return; }
    mx = e.clientX; my = e.clientY;
    over();
  });
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);
  document.addEventListener('dragstart', e => { if(drag) e.preventDefault(); });   // a photo must not be dragged away
  document.addEventListener('mousedown', e => { if(e.shiftKey && d.cursor() && own(e)) e.preventDefault(); });
  document.addEventListener('click', e => {
    const cell = own(e);
    if(!cell || !d.cursor()) return;
    if(e.shiftKey){ e.preventDefault(); e.stopPropagation(); extendTo(d.cellId(cell)); return; }
    if(!end) return;
    const onAnchor = keyOf(d.cellId(cell)) === keyOf(d.cursor());
    clearProjRange();
    if(onAnchor && !e.target.closest('button')) e.stopPropagation();   // back to one cell instead of clearing the cursor
  }, true);

  document.addEventListener('keydown', e => {
    if(!idle(e) || !d.cursor()) return;
    if(e.key === 'Escape' && end){ e.stopImmediatePropagation(); e.preventDefault(); clearProjRange(); return; }
    const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    if(!move || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    const from = (end && end.anchor === keyOf(d.cursor()) && d.cellOf(end.at)) || d.cellOf(d.cursor());
    if(!from) return;
    e.preventDefault(); e.stopImmediatePropagation();
    let row = from.parentElement, col = [...row.children].indexOf(from);
    if(move[0]){ const rows = allRows(); row = rows[rows.indexOf(row) + move[0]]; }
    else do{ col += move[1]; }while(col > 0 && row.children[col] && !shown(row.children[col]));
    const to = col > 0 && row?.children[col];
    if(!to) return;
    extendTo(d.cellId(to));
    d.reveal(to);
  }, true);

  document.addEventListener('copy', e => {
    if(!idle(e) || !window.getSelection().isCollapsed || !d.cursor()) return;
    const q = corners();
    if(!q) return;
    const cells = block(q);
    e.clipboardData.setData('text/plain', cells.map(r => r.map(c => quote(d.cellText(c))).join('\t')).join('\r\n'));
    e.preventDefault();
    const n = cells.flat().length;
    d.note(n === 1 ? 'Cell copied' : `${n} cells copied`);
  });
  document.addEventListener('paste', e => {
    if(!idle(e) || !d.cursor()) return;
    const q = corners(), text = e.clipboardData.getData('text/plain');
    if(!q || !text) return;
    e.preventDefault();
    const grid = parseTsv(text), pairs = [];
    if(grid.length === 1 && grid[0].length === 1){
      block(q).flat().forEach(c => pairs.push([c, grid[0][0]]));   // one value fills the whole selection
    }else{
      grid.forEach((line, i) => {
        const row = q.rows[q.r1 + i];
        if(!row) return;
        const cells = [...row.children].slice(q.c1).filter(shown);
        line.forEach((v, j) => { if(cells[j]) pairs.push([cells[j], v]); });
      });
    }
    d.paste(pairs);
  });
}
