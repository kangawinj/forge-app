// Allergen Statement cell of the samples table: chips for what is selected, and a "+ Add" button that opens a list of the
// Food Allergens categories to tick (several at once) -- anything else can be typed in and added with Enter. The value is kept as
// a comma-joined string, the same shape the Product List uses.
import { escapeHtml, icon, FOOD_ALLERGEN_COLUMNS } from './app.js';

export const splitAllergens = v => String(v || '').split(',').map(a => a.trim()).filter(Boolean);
export function allergenCellHtml(value, editing){
  const list = splitAllergens(value);
  return `<div class="ssub-chips">${list.map(a => `<span class="ssub-chip">${escapeHtml(a)}${editing ? `<button type="button" class="ssub-chip-x" data-name="${escapeHtml(a)}" title="Remove">${icon('x', 11)}</button>` : ''}</span>`).join('')}${list.length || editing ? '' : '-'}${editing ? '<button type="button" class="ssub-allergen-add">+ Add</button>' : ''}</div>`;
}
export function closeAllergenPopover(){ document.getElementById('ssubAllergenPop')?.remove(); }

// anchor: the "+ Add" button; getList/setList read and write the selected names (array). The ticks are only a draft: they are
// saved with OK, and the list stays open until OK (or Cancel / Esc) is pressed.
export function openAllergenPopover(anchor, getList, setList){
  closeAllergenPopover();
  const pop = document.createElement('div');
  pop.id = 'ssubAllergenPop';
  pop.className = 'ssub-allergen-pop';
  const has = (list, a) => list.some(x => x.toLowerCase() === a.toLowerCase());
  // "None" (no allergen) stands alone: ticking it clears the others, ticking another one clears it
  const isNone = a => /^(non|none)$/i.test(a);
  let draft = getList().map(a => isNone(a) ? 'None' : a);
  const add = name => { if(!has(draft, name)) draft = isNone(name) ? ['None'] : [...draft.filter(a => !isNone(a)), name]; };
  const build = (keepSearch) => {
    const sel = draft;
    const known = ['None', ...FOOD_ALLERGEN_COLUMNS];
    const all = [...known, ...sel.filter(a => !has(known, a))];
    pop.innerHTML = `<input type="text" class="ssub-allergen-search" value="${escapeHtml(keepSearch || '')}" placeholder="Search, or type your own and press Enter" autocomplete="off">
      <div class="ssub-allergen-list">${all.map(a => `<label class="ssub-allergen-opt" data-name="${escapeHtml(a.toLowerCase())}"><input type="checkbox" value="${escapeHtml(a)}"${has(sel, a) ? ' checked' : ''}> ${escapeHtml(a)}</label>`).join('')}</div>
      <div class="ssub-allergen-foot"><button type="button" class="btn btn-sm" data-role="allergen-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-role="allergen-ok">OK</button></div>`;
    const search = pop.querySelector('.ssub-allergen-search');
    const filter = () => { const q = search.value.trim().toLowerCase(); pop.querySelectorAll('.ssub-allergen-opt').forEach(l => { l.style.display = !q || l.dataset.name.includes(q) ? '' : 'none'; }); };
    search.addEventListener('input', filter);
    search.addEventListener('keydown', e => {
      if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closeAllergenPopover(); return; }
      if(e.key !== 'Enter') return;
      e.preventDefault();
      const v = search.value.trim();
      if(!v) return;
      add(isNone(v) ? 'None' : all.find(a => a.toLowerCase() === v.toLowerCase()) || v);
      build('');
      pop.querySelector('.ssub-allergen-search').focus();
    });
    pop.querySelectorAll('.ssub-allergen-opt input').forEach(cb => cb.addEventListener('change', () => {
      if(cb.checked) add(cb.value); else draft = draft.filter(a => a.toLowerCase() !== cb.value.toLowerCase());
      pop.querySelectorAll('.ssub-allergen-opt input').forEach(c => { c.checked = has(draft, c.value); });
    }));
    pop.querySelector('[data-role="allergen-ok"]').addEventListener('click', () => { closeAllergenPopover(); setList(draft); });
    pop.querySelector('[data-role="allergen-cancel"]').addEventListener('click', closeAllergenPopover);
    filter();
  };
  build('');
  document.body.appendChild(pop);
  const place = () => {
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(4, Math.min(r.left, window.innerWidth - 270)) + 'px';
    const below = window.innerHeight - r.bottom;
    pop.style.top = pop.style.bottom = '';
    if(below < 360 && r.top > below){ pop.style.bottom = (window.innerHeight - r.top + 4) + 'px'; } else { pop.style.top = (r.bottom + 4) + 'px'; }
  };
  place();
  pop.querySelector('.ssub-allergen-search').focus();
  // scrolling the table moves the list with its cell; Esc cancels; clicking elsewhere does NOT close it -- only OK / Cancel do
  const follow = e => { if(!document.body.contains(pop)){ window.removeEventListener('scroll', follow, true); return; } if(!anchor.isConnected){ closeAllergenPopover(); return; } if(!pop.contains(e.target)) place(); };
  window.addEventListener('scroll', follow, true);
  pop.addEventListener('keydown', e => { if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closeAllergenPopover(); } });
}
