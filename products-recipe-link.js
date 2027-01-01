// A product's Composition can be linked to a recipe. Each linked row remembers the recipe line it came from (row.src), that
// line's share of the recipe at the time (row.base) and the % filled in from it (row.auto). "Recipe changed" means the share in
// the recipe is no longer row.base; a % that is no longer row.auto was adjusted by the user. Nothing changes until Update is
// pressed, because Sample Submissions read the composition from the product. A line picked under another picked line is its
// sub-ingredient: it goes in Sub 1 / Sub 2, and row.level says which of the three name boxes holds the line's own name.
import { escapeHtml, uid, recipes, recipesLoaded, ingredientMaster } from './app.js';
import { itemWeight, allIngredientsInRecipe } from './recipes-data.js';
import { recipeAllergens } from './recipes-overview.js';
import { splitAllergens } from './sampleSubmissions-allergens.js';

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

const blank = v => v === '' || v == null;
const differs = (a, b) => blank(a) !== blank(b) || (!blank(a) && Math.abs(Number(a) - Number(b)) >= 0.001);

const NAME_FIELDS = ['main', 'sub1', 'sub2'];

// Puts each linked row's name in the column that matches how it sits under the other picked lines, behind their names
export function nestRows(recipe, rows){
  const bySrc = new Map(rows.filter(r => r.src).map(r => [r.src, r]));
  const moved = new Map();
  const walk = (nodes, above) => nodes.forEach(({ key, kids }) => {
    const row = bySrc.get(key);
    let path = above;
    if(row){
      const level = row.level || 0;
      const name = row[NAME_FIELDS[level]];
      const names = [...above.slice(0, 2), name];
      const byHand = !level && (row.sub1 || row.sub2);   // the user filled the sub columns themselves: left as it is
      if(!byHand && (level || above.length)) moved.set(row, { ...row, main: names[0], sub1: names[1] || '', sub2: names[2] || '', level: names.length - 1 });
      path = [...above, name];
    }
    walk(kids, path);
  });
  walk(keyedTree(topItems(recipe)), []);
  return rows.map(r => moved.get(r) || r);
}

// Columns sorted out, and the figures the user has not changed worked out again
function tidyRows(recipe, rows){
  const fresh = new Map(compositionFrom(recipe, rows).rows.map(f => [f.src, f]));
  return nestRows(recipe, rows).map(r => {
    const f = fresh.get(r.src);
    return f && r.pct === r.auto ? { ...r, pct: f.pct, auto: f.pct, base: f.base } : r;
  });
}

const rowName = r => [r.main, r.sub1, r.sub2].filter(Boolean).join(' > ');

// The rows with their % worked out from the recipe as it is now. A line's % is all of it; the lines picked under it are part
// of that figure, not added to it. Returns the rows that still exist, and the ones that do not.
export function compositionFrom(recipe, rows){
  const scale = 10;   // one decimal
  const picked = new Set(rows.map(r => r.src).filter(Boolean));
  // the picked lines as a tree of their own: each with the picked lines nearest below it
  const walk = ({ item, key, kids }) => {
    const below = kids.flatMap(walk);
    return picked.has(key) ? [{ key, weight: itemWeight(item), below }] : below;
  };
  const tree = keyedTree(topItems(recipe));
  const total = tree.reduce((sum, n) => sum + itemWeight(n.item), 0);
  const units = new Map(), gross = new Map();
  // a figure (in tenths of a %) is shared out among the lines under it and what is not listed, so every level adds up
  const share = (nodes, amount, weight) => {
    const parts = [...nodes.map(n => n.weight), Math.max(0, weight - nodes.reduce((sum, n) => sum + n.weight, 0))];
    const exact = parts.map(w => weight > 0 ? w / weight * amount : 0);
    const out = exact.map(Math.floor);
    let left = weight > 0 ? amount - out.reduce((x, y) => x + y, 0) : 0;
    exact.map((v, i) => [v - out[i], i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]).forEach(([, i]) => { if(left > 0){ out[i]++; left--; } });
    nodes.forEach((n, i) => { units.set(n.key, out[i]); gross.set(n.key, n.weight); share(n.below, out[i], n.weight); });
  };
  share(tree.flatMap(walk), 100 * scale, total);
  return {
    rows: rows.filter(r => units.has(r.src)).map(r => {
      const pct = String(units.get(r.src) / scale);
      return { ...r, pct, auto: pct, base: total > 0 ? Math.round(gross.get(r.src) / total * 100000) / 1000 : 0 };
    }),
    gone: rows.filter(r => r.src && !units.has(r.src))
  };
}

// Has the user put their own figures in? (a linked % changed, or a line with a % added by hand)
function isAdjusted(rows, fresh){
  if(!rows.some(r => r.src)) return false;
  const now = new Map(fresh.rows.map(r => [r.src, r.pct]));
  return rows.some(r => r.src ? now.has(r.src) && differs(r.pct, r.auto ?? now.get(r.src)) : !blank(r.pct));
}

// null = not linked, or the recipes have not arrived yet
export function linkStatus(product){
  if(!product?.recipeId || !recipesLoaded) return null;
  const recipe = recipes.find(r => r.id === product.recipeId);
  if(!recipe) return { recipe: null };
  const current = Array.isArray(product.composition) ? product.composition : [];
  const fresh = compositionFrom(recipe, current);
  const old = r => current.find(c => c.src === r.src);
  const moved = fresh.rows.some(r => old(r).base != null && Math.abs(r.base - old(r).base) >= 0.05);
  const changes = moved ? fresh.rows.map(r => ({ name: rowName(r), was: old(r).pct, now: r.pct })).filter(c => differs(c.was, c.now)) : [];
  // updated composition: rows typed by hand stay, rows whose recipe line is gone are dropped
  const rows = nestRows(recipe, current.flatMap(c => !c.src ? [c] : fresh.rows.filter(r => r.src === c.src)));
  return { recipe, rows, changes, gone: fresh.gone, outdated: changes.length > 0 || fresh.gone.length > 0, adjusted: isAdjusted(current, fresh) };
}

// each line of the recipe by the id a composition row remembers (row.src)
export function recipeLines(recipe){
  const out = new Map();
  const walk = nodes => nodes.forEach(({ item, key, kids }) => { out.set(key, item); walk(kids); });
  walk(keyedTree(topItems(recipe)));
  return out;
}

/* ---- allergens: what the linked recipe contains (as recorded in the Ingredient Library) against what the product lists ---- */
const NO_ALLERGEN = /^(non|none|no allergens?|-)$/i;
export const listedAllergens = v => splitAllergens(Array.isArray(v) ? v.join(',') : v);
// null = not linked, or the recipes / the Ingredient Library have not arrived
export function allergenStatus(recipeId, listed){
  if(!recipeId || !recipesLoaded || !ingredientMaster.length) return null;
  const recipe = recipes.find(r => r.id === recipeId);
  if(!recipe) return null;
  const found = recipeAllergens(allIngredientsInRecipe(recipe));
  const have = new Set(listed.map(a => a.toLowerCase()));
  const inRecipe = new Set(found.allergens.map(a => a.name.toLowerCase()));
  return {
    missing: found.allergens.filter(a => !have.has(a.name.toLowerCase())),
    extra: listed.filter(a => !NO_ALLERGEN.test(a) && !inRecipe.has(a.toLowerCase())),
    unchecked: [...found.blank, ...found.unlinked]   // unknown is never reported as free of allergens
  };
}
// "None" cannot stay beside a real allergen
export const withRecipeAllergens = (listed, missing) => [...listed.filter(a => !NO_ALLERGEN.test(a)), ...missing.map(a => a.name)];
export function allergenCheckHtml(st){
  if(!st) return '';
  return (st.missing.length ? `<div class="prl-warn"><b>In the recipe but not on this product:</b>
      <ul>${st.missing.map(a => `<li><b>${escapeHtml(a.name)}</b> (${escapeHtml(a.from.join(', '))})</li>`).join('')}</ul>
      <button type="button" class="btn btn-primary btn-sm" data-role="recipe-allergens">Add to Allergens</button></div>` : '')
    + (st.unchecked.length ? `<div class="prl-warn"><b>Not checked (${st.unchecked.length}): allergens may be missing.</b> No allergen information in the Ingredient Library for: ${escapeHtml(st.unchecked.join(', '))}</div>` : '')
    + (!st.missing.length && !st.unchecked.length ? '<p class="prl-ok">Allergens include everything recorded for the recipe.</p>' : '')
    + (st.extra.length ? `<p class="prl-hint">On the product but not from the recipe: ${escapeHtml(st.extra.join(', '))}</p>` : '');
}

// goes to the recipe's own page (the click is handled in products.js)
const openButton = recipe => `<button type="button" class="btn btn-sm" data-role="open-recipe" data-recipe="${escapeHtml(recipe.id)}">Open recipe →</button>`;

export function recipeLinkPanelHtml(product){
  const st = linkStatus(product);
  if(!st) return '';
  if(!st.recipe) return '<section class="project-detail-group prl-status"><h3>Recipe link</h3><p class="prl-warn">The linked recipe no longer exists. Choose another one in Edit.</p></section>';
  const pct = v => (v === '' || v == null) ? 'no %' : `${v}%`;
  const allergens = allergenCheckHtml(allergenStatus(product.recipeId, listedAllergens(product.allergens)));
  return `<section class="project-detail-group prl-status">
    <h3>Recipe link</h3>
    <p>${escapeHtml(st.recipe.name || 'Untitled recipe')}</p>
    <p>${openButton(st.recipe)}</p>
    ${st.outdated ? `
    <div class="prl-warn"><b>The composition no longer matches the recipe.</b>
      <ul>${st.changes.map(c => `<li>${escapeHtml(c.name)}: ${escapeHtml(pct(c.was))} → ${escapeHtml(pct(c.now))}</li>`).join('')}${st.gone.map(g => `<li>${escapeHtml(rowName(g))}: no longer in the recipe</li>`).join('')}</ul>
      <button type="button" class="btn btn-primary btn-sm" data-role="recipe-update">Update composition</button>
    </div>` : (product.composition || []).some?.(c => c.src) ? (st.adjusted ? '<p><span class="prl-adjusted">*Ratio adjusted by user</span></p>' : '<p class="prl-ok">Matches the recipe.</p>') : '<p class="prl-ok">No composition line is linked. Tick recipe lines in Edit.</p>'}
    ${allergens ? `<h3>Allergen check</h3>${allergens}` : ''}
  </section>`;
}

/* ---- the picker in the product form ---- */
let formRecipeId = '';
export const linkedRecipeId = () => formRecipeId;

const formRecipe = () => recipes.find(r => r.id === formRecipeId);

// The user typed a %: they have seen the recipe as it is now, so from here on their figures are compared with that
export function acknowledgeRecipe(rows){
  const recipe = formRecipe();
  if(!recipe) return;
  compositionFrom(recipe, rows).rows.forEach(f => Object.assign(rows.find(r => r.src === f.src), { base: f.base, auto: f.auto }));
}
// Linked rows saved before base / auto existed get them when the product is saved
export function completeLinkRows(rows){
  const recipe = formRecipe();
  if(!recipe) return;
  compositionFrom(recipe, rows).rows.forEach(f => {
    const row = rows.find(r => r.src === f.src);
    if(row.base == null) Object.assign(row, { base: f.base, auto: f.auto });
  });
  nestRows(recipe, rows).forEach((n, i) => { if(rows[i].level) Object.assign(rows[i], n); });   // a renamed line renames it above its sub-lines too
}
const formAdjusted = rows => !!formRecipe() && isAdjusted(rows, compositionFrom(formRecipe(), rows));
export function refreshAdjustedNote(rows){
  const note = document.querySelector('#pf-recipeLink .prl-adjusted');
  const adjusted = formAdjusted(rows);
  if(note) note.hidden = !adjusted;
  const head = document.getElementById('pf-compPctHead');   // the % column is starred to go with the note
  const text = adjusted ? '%*' : '%';
  if(head && head.textContent !== text) head.textContent = text;
}

// box: where the picker is drawn. getRows / setRows: the composition table being edited in the form.
export function renderRecipeLinkForm(box, recipeId, getRows, setRows, allergens){
  formRecipeId = recipeId || '';
  if(!box) return;
  // the recipe lines are folded away after Confirm, and stay folded when an already linked product is opened
  let open = !getRows().some(r => r.src);
  // what Cancel goes back to: the recipe and the rows as they were before the first change made in the open picker
  let before = null;
  const remember = () => { if(!before) before = { recipeId: formRecipeId, rows: getRows().map(r => ({ ...r })), allergens: [...allergens.get()], added: [] }; };
  // picking a recipe (or confirming its lines) puts its allergens on the product; nothing the user listed is taken away
  const addAllergens = () => {
    const missing = allergenStatus(formRecipeId, allergens.get())?.missing || [];
    if(missing.length) before?.added.push(...missing.map(a => a.name));
    allergens.set(missing.length ? withRecipeAllergens(allergens.get(), missing) : allergens.get());
  };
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
      ${recipe && open ? '<button type="button" class="btn btn-sm" data-role="recipe-cancel">Cancel</button>' : ''}
      ${recipe ? openButton(recipe) : ''}
      ${recipe ? `<span class="prl-adjusted"${formAdjusted(getRows()) ? '' : ' hidden'}>*Ratio adjusted by user</span>` : ''}
      </div>
      ${recipe && open ? `
      <p class="prl-hint">Tick the recipe lines that each make one composition line. A line ticked under another goes into Sub 1 / Sub 2; the line above keeps its full % and Sum Total counts it once. Rename them in the table below.</p>
      <div class="prl-pick">${recipeNodes(recipe).map(n => `<label style="padding-left:${8 + n.depth * 20}px"><input type="checkbox" data-node="${escapeHtml(n.id)}"${picked.has(n.id) ? ' checked' : ''}><span class="${n.isPart ? 'prl-part' : ''}">${escapeHtml(n.name)}</span><small>${+n.weight.toFixed(2)} g</small></label>`).join('')}</div>` : ''}`;
    refreshAdjustedNote(getRows());
    box.querySelector('[data-role="recipe-lines"]')?.addEventListener('click', () => {
      if(open){   // Confirm: keep what is there now
        if(recipe) setRows(tidyRows(recipe, getRows()));
        addAllergens();
        before = null;
      } else remember();
      open = !open;
      draw();
    });
    box.querySelector('[data-role="recipe-cancel"]')?.addEventListener('click', () => {
      if(before){
        formRecipeId = before.recipeId;
        setRows(before.rows);
        const kept = allergens.get().filter(a => !before.added.includes(a));   // Cancel takes back what was added here
        allergens.set(before.added.length && !kept.length ? before.allergens : kept);
        before = null;
      }
      open = false;
      draw();
    });
    box.querySelector('select').addEventListener('change', e => {
      remember();
      formRecipeId = e.target.value;
      open = true;
      const next = recipes.find(r => r.id === formRecipeId);
      if(next) fill(next, new Set(recipeNodes(next).filter(n => n.depth === 0).map(n => n.id)));
      else setRows(getRows().map(({ src, ...row }) => row));   // unlinked: the figures stay, as typed ones
      addAllergens();
      draw();
    });
    box.querySelectorAll('[data-node]').forEach(cb => cb.addEventListener('change', () => {
      const scroll = box.querySelector('.prl-pick').scrollTop;
      remember();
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
    setRows([...nestRows(recipe, compositionFrom(recipe, rows).rows), ...typed]);
  };
  draw();
  box.onfocusin = () => {   // the recipes may arrive after the form was drawn
    const sel = box.querySelector('select');
    if(sel && sel.options.length < recipes.length + 1) draw();
  };
}
