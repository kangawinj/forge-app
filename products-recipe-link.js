// A product's Composition can be linked to a recipe. Each composition row remembers which recipe line it came from (row.src);
// when the recipe's proportions change, the product says so and offers to update. Nothing changes until that button is pressed,
// because Sample Submissions read the composition from the product.
import { escapeHtml, uid, recipes, recipesLoaded } from './app.js';
import { itemWeight } from './recipes-data.js';

// a recipe made of one top part (the dish itself) is listed from that part's own lines down
const topItems = r => ((r.parts || []).length === 1 ? (r.parts[0].items || []) : (r.parts || []));
const nodeName = n => String(n.name || '').split(' / ')[0].trim() || 'Unnamed';

// Ingredients have an id of their own. A recipe's parts have none, so a part is known by the names leading to it
// (renaming a part in the recipe therefore breaks its link, and the product says the line is gone).
function keyedTree(items, path = ''){
  const seen = new Map();
  return items.map(item => {
    const name = String(item.name || '').trim();
    seen.set(name, (seen.get(name) || 0) + 1);
    const at = `${path}/${name}${seen.get(name) > 1 ? `#${seen.get(name)}` : ''}`;
    return { item, key: item.id || `name:${at}`, kids: item.kind === 'part' ? keyedTree(item.items || [], at) : [] };
  });
}

export function recipeNodes(recipe){
  const out = [];
  const walk = (nodes, depth) => nodes.forEach(({ item, key, kids }) => {
    out.push({ id: key, name: nodeName(item), depth, weight: itemWeight(item), isPart: item.kind === 'part' });
    walk(kids, depth + 1);
  });
  walk(keyedTree(topItems(recipe)), 0);
  return out;
}

// The rows with their % worked out from the recipe as it is now. A row's weight leaves out the lines that are picked under it
// (Cheese picked inside Rolled Pork: Rolled Pork is what remains). Returns the rows that still exist, and the ones that do not.
export function compositionFrom(recipe, rows, decimals = 1){
  const scale = 10 ** decimals;
  const picked = new Set(rows.map(r => r.src).filter(Boolean));
  const own = new Map();
  const walk = ({ item, key, kids }) => {   // returns the weight here and below that picked lines have claimed
    let claimed = 0;
    kids.forEach(k => { claimed += walk(k); });
    if(!picked.has(key)) return claimed;
    own.set(key, Math.max(0, itemWeight(item) - claimed));
    return itemWeight(item);
  };
  let claimed = 0, total = 0;
  keyedTree(topItems(recipe)).forEach(n => { claimed += walk(n); total += itemWeight(n.item); });
  const kept = rows.filter(r => own.has(r.src));
  // the remainders are shared out so that a fully covered recipe adds up to 100
  const weights = [...kept.map(r => own.get(r.src)), Math.max(0, total - claimed)];
  const exact = weights.map(w => total > 0 ? w / total * 100 * scale : 0);
  const units = exact.map(Math.floor);
  let left = total > 0 ? 100 * scale - units.reduce((a, b) => a + b, 0) : 0;
  exact.map((v, i) => [v - units[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if(left > 0){ units[i]++; left--; } });
  return { rows: kept.map((r, i) => ({ ...r, pct: String(units[i] / scale) })), exact: exact.slice(0, kept.length).map(v => v / scale), gone: rows.filter(r => r.src && !own.has(r.src)) };
}

// null = not linked, or the recipes have not arrived yet
export function linkStatus(product){
  if(!product?.recipeId || !recipesLoaded) return null;
  const recipe = recipes.find(r => r.id === product.recipeId);
  if(!recipe) return { recipe: null };
  const current = Array.isArray(product.composition) ? product.composition : [];
  // A figure typed with fewer decimals is a rounding, not a change: 63 still stands for 62.7
  const blank = v => v === '' || v == null;
  const places = v => (String(v).split('.')[1] || '').length;
  const typed = current.filter(c => c.src && !blank(c.pct));
  const fresh = compositionFrom(recipe, current, typed.length ? Math.min(1, Math.max(...typed.map(c => places(c.pct)))) : 1);
  const compared = fresh.rows.map((r, i) => ({ name: r.main, was: current.find(c => c.src === r.src).pct, now: r.pct, exact: fresh.exact[i] }));
  const moved = compared.some(c => blank(c.was) || !(Math.abs(Number(c.was) - c.exact) < 10 ** -places(c.was)));
  const changes = moved ? compared.filter(c => blank(c.was) || Number(c.was) !== Number(c.now)) : [];
  // updated composition: rows typed by hand stay, rows whose recipe line is gone are dropped
  const rows = current.flatMap(c => !c.src ? [c] : fresh.rows.filter(r => r.src === c.src));
  return { recipe, rows, changes, gone: fresh.gone, outdated: changes.length > 0 || fresh.gone.length > 0 };
}

export function recipeLinkPanelHtml(product){
  const st = linkStatus(product);
  if(!st) return '';
  if(!st.recipe) return '<section class="project-detail-group prl-status"><h3>Recipe link</h3><p class="prl-warn">The linked recipe no longer exists. Choose another one in Edit.</p></section>';
  const pct = v => (v === '' || v == null) ? 'no %' : `${v}%`;
  return `<section class="project-detail-group prl-status">
    <h3>Recipe link</h3>
    <p>${escapeHtml(st.recipe.name || 'Untitled recipe')}</p>
    ${st.outdated ? `
    <div class="prl-warn"><b>The composition no longer matches the recipe.</b>
      <ul>${st.changes.map(c => `<li>${escapeHtml(c.name)}: ${escapeHtml(pct(c.was))} → ${escapeHtml(pct(c.now))}</li>`).join('')}${st.gone.map(g => `<li>${escapeHtml(g.main)}: no longer in the recipe</li>`).join('')}</ul>
      <button type="button" class="btn btn-primary btn-sm" data-role="recipe-update">Update composition</button>
    </div>` : (product.composition || []).some?.(c => c.src) ? '<p class="prl-ok">Matches the recipe.</p>' : '<p class="prl-ok">No composition line is linked. Tick recipe lines in Edit.</p>'}
  </section>`;
}

/* ---- the picker in the product form ---- */
let formRecipeId = '';
export const linkedRecipeId = () => formRecipeId;

// box: where the picker is drawn. getRows / setRows: the composition table being edited in the form.
export function renderRecipeLinkForm(box, recipeId, getRows, setRows){
  formRecipeId = recipeId || '';
  if(!box) return;
  // the recipe lines are folded away after Confirm, and stay folded when an already linked product is opened
  let open = !getRows().some(r => r.src);
  const draw = () => {
    const recipe = recipes.find(r => r.id === formRecipeId);
    const list = [...recipes].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    const picked = new Set(getRows().map(r => r.src).filter(Boolean));
    box.innerHTML = `
      <div class="prl-row">
      <select class="prl-select" aria-label="Recipe for this composition">
        <option value="">Not linked to a recipe</option>
        ${formRecipeId && !recipe ? `<option value="${escapeHtml(formRecipeId)}" selected>${recipesLoaded ? 'The linked recipe no longer exists' : 'Loading recipes…'}</option>` : ''}
        ${list.map(r => `<option value="${escapeHtml(r.id)}"${r.id === formRecipeId ? ' selected' : ''}>${escapeHtml(r.name || 'Untitled recipe')}</option>`).join('')}
      </select>
      ${recipe ? `<button type="button" class="btn btn-sm${open ? ' btn-primary' : ''}" data-role="recipe-lines">${open ? 'Confirm' : 'Change lines'}</button>` : ''}
      </div>
      ${recipe && open ? `
      <p class="prl-hint">Tick the recipe lines that each make one composition line. A line's % leaves out the lines ticked under it. Rename them in the table below.</p>
      <div class="prl-pick">${recipeNodes(recipe).map(n => `<label style="padding-left:${8 + n.depth * 20}px"><input type="checkbox" data-node="${escapeHtml(n.id)}"${picked.has(n.id) ? ' checked' : ''}><span class="${n.isPart ? 'prl-part' : ''}">${escapeHtml(n.name)}</span><small>${+n.weight.toFixed(2)} g</small></label>`).join('')}</div>` : ''}`;
    box.querySelector('[data-role="recipe-lines"]')?.addEventListener('click', () => { open = !open; draw(); });
    box.querySelector('select').addEventListener('change', e => {
      formRecipeId = e.target.value;
      open = true;
      const next = recipes.find(r => r.id === formRecipeId);
      if(next) fill(next, new Set(recipeNodes(next).filter(n => n.depth === 0).map(n => n.id)));
      else setRows(getRows().map(({ src, ...row }) => row));   // unlinked: the figures stay, as typed ones
      draw();
    });
    box.querySelectorAll('[data-node]').forEach(cb => cb.addEventListener('change', () => {
      const scroll = box.querySelector('.prl-pick').scrollTop;
      fill(recipe, new Set([...box.querySelectorAll('[data-node]:checked')].map(x => x.dataset.node)));
      draw();
      box.querySelector('.prl-pick').scrollTop = scroll;
    }));
  };
  const fill = (recipe, ids) => {
    const current = getRows();
    const rows = recipeNodes(recipe).filter(n => ids.has(n.id))
      .map(n => current.find(r => r.src === n.id) || { id: uid(), main: n.name, sub1: '', sub2: '', pct: '', src: n.id });
    // once linked, lines typed by hand stay; the first time, the recipe lines replace what was there
    const typed = current.some(r => r.src) ? current.filter(r => !r.src && (r.main || r.sub1 || r.sub2 || r.pct !== '')) : [];
    setRows([...compositionFrom(recipe, rows).rows, ...typed]);
  };
  draw();
  box.onfocusin = () => {   // the recipes may arrive after the form was drawn
    const sel = box.querySelector('select');
    if(sel && sel.options.length < recipes.length + 1) draw();
  };
}
