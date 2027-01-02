// Every box that can be typed into has a name: tapping its label puts the cursor in it, and a screen reader can say
// what it is. The pages are drawn from many templates, so this is done in one place, after each redraw.
const BOXES = 'input:not([type=hidden]),select,textarea';
// boxes in rows that have no label or column heading of their own
const KINDS = {
  'ing-wt': 'Weight (g)', 'ing-pct-display': 'Percent', 'part-wt-display': 'Part weight (g)', 'part-pct-display': 'Part percent',
  'part-yield-input': 'Yield %', 'proc-brix': 'Brix', 'proc-ph': 'pH', 'proc-salt': 'Salt %'
};
let count = 0;

const short = el => (el?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);

// the text sitting just before the box, or before the wrapper it is in, with no other box in between
function textBefore(box){
  for(let node = box, up = 0; node && up < 3; node = node.parentElement, up++){
    for(let s = node.previousElementSibling; s; s = s.previousElementSibling){
      if(s.matches(BOXES) || s.querySelector(BOXES)) return null;
      if(s.tagName === 'BUTTON') continue;
      if(/\p{L}/u.test(short(s))) return s;       // not a "/" between two boxes
    }
  }
  return null;
}

function cellName(box){
  const cell = box.closest('td');
  const heading = cell && cell.closest('table').tHead?.rows[0]?.cells[cell.cellIndex];
  if(!heading) return '';
  const name = short(heading.querySelector('.proj-th-label') || heading);
  return name && `${name}, row ${cell.parentElement.sectionRowIndex + 1}`;
}

function nameBox(box){
  if(box.labels?.length || box.hasAttribute('aria-label') || box.hasAttribute('aria-labelledby')) return;
  const before = textBefore(box);
  if(before?.tagName === 'LABEL' && !before.htmlFor && !before.control){
    if(!box.id) box.id = `fld-${++count}`;
    before.htmlFor = box.id;
    return;
  }
  const kind = Object.keys(KINDS).find(c => box.classList.contains(c));
  const group = box.closest('.field')?.querySelector(':scope > label');
  const hint = (box.placeholder || '').split('\n')[0].slice(0, 60);
  const name = cellName(box)
    || (kind && [KINDS[kind], hint].filter(Boolean).join(', '))
    || (before && short(before).length <= 40 && short(before))
    || (group && [short(group), hint].filter(Boolean).join(', '))
    || hint || box.title;
  if(name) box.setAttribute('aria-label', name);
}

let queued = false;
function queue(){
  if(queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; document.querySelectorAll(BOXES).forEach(nameBox); });
}
new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
queue();
