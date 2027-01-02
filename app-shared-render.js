// Read-only ingredient-tree/process renderers (shared by Print, Version
// Preview, and Compare) plus the Prepare-weight/costing math they and the
// live editor both depend on. Split out of app.js -- see app.js's own
// top-of-file comment for the overall file split.
import { stepTextHtml } from './step-text.js';
import { escapeHtml, icon, formatActivityDateTime } from './app.js';
import { formatWeight, allIngredientsInPart, partTotalWeight, partSubParts } from './recipes-data.js';

// Finds a Part anywhere in the recipe's tree (including nested Sub-parts)
// by name -- a local copy of recipes.js's own findPartByName (not shared
// directly since recipes.js already imports things FROM this file, and
// the reverse would be circular). Used below to look up what's actually
// inside a Process Step's Component when that Component is a whole Part
// added as one lumped entry, same idea as the live editor's own Process
// Steps Components table (see renderComponentRows in recipes.js).
function findPartByNameForProcessView(parts, name){
  for(const part of (parts || [])){
    if((part.name || '').trim() === name) return part;
    const found = findPartByNameForProcessView(partSubParts(part), name);
    if(found) return found;
  }
  return null;
}

// Shared by the print view and the Version Preview modal — a process list
// (title + optional components table + numbered steps) rendered read-only,
// fed from either the live recipe or a frozen version snapshot. `parts` is
// the recipe/snapshot's own ingredient tree, only needed for the Part-
// based Component ingredient breakdown below — optional so any other
// caller that doesn't have it handy can just omit it.
export function readOnlyProcessesHtml(processes, parts){
  const list = (processes || []).filter(p =>
    (p.title||'').trim() !== '' ||
    (p.steps||[]).some(s => (s||'').trim() !== '') ||
    (p.components||[]).length > 0
  );
  if(list.length === 0) return '<div class="compare-missing">No processes yet</div>';
  // Each Process Step (Cutting/Weighing/Mixing 1/...) gets its own bordered
  // white block instead of just flowing straight into the next one -- on
  // the parent .compare-steps-col's own gray background, that's the only
  // thing that actually reads as "here's where one Step ends and the next
  // begins" when there can be many of them stacked in a row.
  // Always rendered, filled in or not -- printed as a blank template a
  // production run can jot real measurements onto by hand, then have
  // someone key in afterward. A rep only shows an actual number once it
  // holds one; blank slots print as "—" so there's still a labeled spot to
  // write each one in on paper.
  const fmtReps = (arr) => (arr || []).map(v => { const n = parseFloat(v); return isFinite(n) ? n.toFixed(2) : null; });
  const avgOf = (nums) => nums.length ? (nums.reduce((s,n)=>s+n,0) / nums.length).toFixed(2) : null;

  return list.map(p => {
    // each step keeps its control value (stored parallel to p.steps), also after empty steps are dropped
    const steps = (p.steps || []).map((s, i) => ({ s, ctl: ((p.stepControls || [])[i] || '').trim() })).filter(x => (x.s || '').trim() !== '');
    const components = p.components || [];

    const wtBefore = parseFloat(p.weightBefore);
    const wtAfter = parseFloat(p.weightAfter);
    const actualYieldPct = (isFinite(wtBefore) && wtBefore > 0 && isFinite(wtAfter)) ? (wtAfter / wtBefore * 100).toFixed(2) + '%' : '—';

    const qcRows = ['brix','salt','ph'].map(field => {
      const reps = fmtReps(Array.isArray(p[field]) ? p[field] : [null, null, null]);
      const validReps = reps.filter(v => v != null);
      const label = field === 'brix' ? '°Brix' : field === 'salt' ? '%Salt' : 'pH';
      return `<tr><td>${label}</td><td>${reps.map(v => v != null ? v : '—').join(', ')}</td><td>Avg ${avgOf(validReps.map(Number)) || '—'}</td></tr>`;
    }).join('');

    // Photos sit to the left of the Weight/Yield/QC table (same idea as the
    // live edit page's own photos-then-fields row) instead of their own row
    // above it, so the data reads right where a glance at the photo lands.
    const photosHtml = (p.photos && p.photos.length) ? `
      <div class="trial-photos-row">${p.photos.map((photo, idx) => `
        <div class="trial-photo-thumb"><img src="${escapeHtml(photo)}" alt="Process photo ${idx+1}"></div>
      `).join('')}</div>
    ` : '';

    const actualYieldHtml = `
      <div class="process-view-yield-title">Trial Results Section</div>
      <div class="process-view-yield-row">
        ${photosHtml}
        <table class="compare-table process-view-yield-table">
          <tbody>
            <tr><td>Weight Before / After</td><td>${isFinite(wtBefore) ? formatWeight(wtBefore) : '—'} → ${isFinite(wtAfter) ? formatWeight(wtAfter) : '—'}</td><td>Yield ${actualYieldPct}</td></tr>
            ${qcRows}
          </tbody>
        </table>
      </div>
    `;

    return `
      <div class="process-view-step-block">
        <div class="compare-process-title">${escapeHtml(p.title || 'Untitled process')}</div>
        ${components.length ? `
          <table class="compare-table process-view-comp-table" style="margin-bottom:10px;">
            <thead><tr><th>#</th><th>Component</th><th>Weight (g)</th><th>Tolerance</th><th>Range</th><th>%</th></tr></thead>
            <tbody>${components.map((c, cIdx) => {
              const wt = parseFloat(c.weight) || 0;
              const tol = parseFloat(c.tolerance) || 0;
              const mainRow = `<tr><td>${cIdx+1}</td><td>${escapeHtml(c.name||'')}</td><td>${formatWeight(wt)}</td><td>±${tol}</td><td>${(wt-tol).toFixed(2)}-${(wt+tol).toFixed(2)} g</td><td>${(parseFloat(c.percent)||0).toFixed(2)}%</td></tr>`;
              // If this Component is a whole Part (not a single
              // ingredient), show what's actually inside it underneath --
              // same read-only, one-row-per-ingredient breakdown as the
              // live editor's own Components table.
              const matchedPart = findPartByNameForProcessView(parts, (c.name || '').trim());
              const innerIngredients = matchedPart
                ? allIngredientsInPart(matchedPart).filter(i => (i.name||'').trim() !== '')
                : [];
              const subRows = innerIngredients.map(ing => `
                <tr class="comp-sublist-row">
                  <td></td>
                  <td class="comp-sublist-name">${escapeHtml(ing.name)}</td>
                  <td class="comp-sublist-num">${formatWeight(parseFloat(ing.weight) || 0)}</td>
                  <td></td>
                  <td></td>
                  <td class="comp-sublist-num">${(parseFloat(ing.percent) || 0).toFixed(2)}%</td>
                </tr>
              `).join('');
              return mainRow + subRows;
            }).join('')}</tbody>
            <tfoot><tr class="total-row">
              <td></td><td>Total</td>
              <td>${formatWeight(components.reduce((s,c)=>s+(parseFloat(c.weight)||0),0))}</td>
              <td></td><td></td>
              <td>${components.reduce((s,c)=>s+(parseFloat(c.percent)||0),0).toFixed(2)}%</td>
            </tr></tfoot>
          </table>
        ` : ''}
        ${p.showActualYield === false ? '' : actualYieldHtml}
        ${steps.length ? `<ol>${steps.map(x => `<li>${stepTextHtml(x.s, escapeHtml)}${x.ctl ? ` <span class="step-control-badge">Control: ${escapeHtml(x.ctl)}</span>` : ''}</li>`).join('')}</ol>` : '<div class="compare-missing">No steps yet</div>'}
      </div>
    `;
  }).join('');
}


// ---------- Ingredient Preparation Yield ----------
// Shared by Recipe Overview, the Components/Process ingredient row, the
// Print ingredient table, and Version Preview -- one place for "Prepare
// (gross) weight = Formula (net) weight / (Yield% / 100)" so it's never
// re-derived slightly differently in four places. An invalid/empty/zero/
// negative yield is always silently treated as 100% here (never NaN or
// Infinity) -- the Yield input's own validation state (see
// isValidYieldPct) is what actually surfaces a problem to the user; this
// function's job is just to never crash regardless of what's in the data.
export function computePrepareWeight(formulaWeight, yieldPct){
  const fw = parseFloat(formulaWeight) || 0;
  const y = parseFloat(yieldPct);
  const effectiveYield = (isFinite(y) && y > 0) ? y : 100;
  return fw / (effectiveYield / 100);
}
// Ingredient cost is now based on Prepare (gross) weight, not Formula
// weight -- the Price/kg in the Library is the as-purchased price, so the
// amount actually bought (and paid for) is the gross amount, not the net
// amount that ends up in the batch after trimming/draining loss.
export function computeIngredientCost(prepareWeight, pricePerKg){
  return pricePerKg != null ? (prepareWeight / 1000) * pricePerKg : null;
}
// Only for the Yield input's own error-state styling/message -- never
// gates computePrepareWeight, which always falls back safely regardless.
// Empty/null passes (an empty field just means "not set yet", not invalid).
export function isValidYieldPct(v){
  if(v === '' || v == null) return true;
  const y = parseFloat(v);
  return isFinite(y) && y >= 0.01 && y <= 999.99;
}
// Same recursive shape as partTotalWeight (recipes.js) but summing each
// ingredient's Prepare (gross) weight instead of its Formula weight, then
// dividing by the Part's OWN Yield too -- so a Part/Sub-part can carry its
// own independent prep loss (e.g. the finished sub-assembly itself gets
// strained/reduced) on top of whatever its individual ingredients already
// lose. Compounds naturally through nesting since each level's own division
// happens after summing children that have already had theirs applied.
// Shared by the live editor (recipes.js), Print (recipes.js), and this
// file's own read-only tree -- one place so all three always agree.
export function partPrepareWeight(part){
  const childrenSum = (part.items || []).reduce((s,item) =>
    s + (item.kind === 'part' ? partPrepareWeight(item) : computePrepareWeight(item.weight, item.prepYieldPct)), 0);
  return computePrepareWeight(childrenSum, part.prepYieldPct);
}

// Shared by the Version Preview modal and Printing — the same Parts ->
// Sub-parts -> Ingredients hierarchy as the live editable form (see
// renderParts/renderPartNode), but as a compact read-only table (name,
// prefixed with box-drawing tree-connector characters, plus %/g as two
// neighboring columns) instead of the on-screen card layout — dense enough
// that a deep recipe still fits on a printed page or in the preview modal,
// while still visually reading as a tree the way the on-screen elbow-line
// artwork does. Recursive so nested Sub-parts show up too, not just each
// top-level Part's direct ingredients.
export function readOnlyIngredientTreeHtml(parts, totalWeight){
  const namedParts = (parts || []).filter(part => allIngredientsInPart(part).some(i => (i.name||'').trim() !== ''));
  if(namedParts.length === 0) return '<div class="overview-empty">No ingredients</div>';
  const totalPrepareWeight = namedParts.reduce((s,p)=>s+partPrepareWeight(p), 0);
  const rootRow = `
    <tr class="ro-tree-row ro-tree-root">
      <td class="ro-tree-name">Formula Total</td>
      <td class="ro-tree-note"></td>
      <td class="ro-tree-pct">100.00%</td>
      <td class="ro-tree-wt">${fmtNum(totalWeight)}</td>
      <td class="ro-tree-yield"></td>
      <td class="ro-tree-wt">${fmtNum(totalPrepareWeight)}</td>
      <td class="ro-tree-pct">100.00%</td>
    </tr>
  `;
  const bodyRows = namedParts.map((part, idx) =>
    readOnlyPartBranchRows(part, false, totalWeight, totalWeight, [], idx === namedParts.length - 1, 1)
  ).join('');
  return `
    <table class="ro-tree-table">
      <thead><tr><th class="ro-tree-name">Component</th><th class="ro-tree-note">Note</th><th class="ro-tree-pct">%</th><th class="ro-tree-wt">Formula (g)</th><th class="ro-tree-yield">Yield</th><th class="ro-tree-wt">Prepare (g)</th><th class="ro-tree-pct">% of Recipe</th></tr></thead>
      <tbody>${rootRow}${bodyRows}</tbody>
    </table>
  `;
}

// Plain number, no unit suffix — the table's own "g" column header carries
// the unit once instead of repeating it on every row (see formatWeight,
// which is used everywhere else that a weight stands alone).
export function fmtNum(n){
  return (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Box-drawing tree connector for one row: one "│  "/"   " segment per
// ancestor level (drawn only when that ancestor still has more siblings
// below it, so the vertical line doesn't dangle past where a branch
// actually ends), then this row's own "├─ " (more siblings follow) or
// "└─ " (last child at this level) elbow.
export function treeGuideHtml(ancestorContinues, isLast){
  const guide = ancestorContinues.map(cont => cont ? '│  ' : '   ').join('') + (isLast ? '└─ ' : '├─ ');
  return `<span class="ro-tree-guide">${guide}</span>`;
}

// One Part's row (name/%/weight) plus, recursively, a row for every named
// child item (ingredient OR Sub-part) nested inside it, all as siblings in
// the same table, in `part.items`' own order (matching the on-screen order
// -- interleaved, not "ingredients first") so "last child at this level"
// — and therefore whether this branch's own connector lines keep running
// down past it — is computed against that same real order. `ancestorContinues`
// is one boolean per ancestor level, carried down and extended by each level
// as it recurses; `isLast` says whether THIS node is the last among its
// own siblings. `parentTotal` is the immediate parent's own total weight
// (the recipe root's total for a top-level Part, or the containing Part's
// total for a nested Sub-part) — % is always computed fresh from the
// actual weights rather than trusting a stored .percent, since older
// versions saved before Sub-parts existed never had one on their Part
// objects.
export function readOnlyPartBranchRows(part, isNested, parentTotal, grandTotal, ancestorContinues, isLast, ancestorMultiplier){
  const namedItems = (part.items||[]).filter(item =>
    item.kind === 'part' ? allIngredientsInPart(item).some(i => (i.name||'').trim() !== '') : (item.name||'').trim() !== ''
  );
  const label = (part.name||'').trim() || 'Unnamed part';
  const partWeight = partTotalWeight(part);
  const partPct = parentTotal > 0 ? (partWeight / parentTotal * 100) : 0;
  const partPctOfRecipe = grandTotal > 0 ? (partWeight / grandTotal * 100) : 0;
  // A Part can now carry its own Yield too (on top of any of its
  // ingredients' own) -- shown here, and its Prepare column is this Part's
  // own local rollup (partPrepareWeight), not further multiplied by any
  // ancestor Part's yield -- that further loss shows on the ANCESTOR's own
  // row instead, the same way %-of-Part and %-of-Recipe already coexist as
  // two distinct, both-correct figures for the same row.
  const ownMultiplier = computePrepareWeight(1, part.prepYieldPct);
  const py = parseFloat(part.prepYieldPct);
  const partYieldDisplay = (isFinite(py) && py > 0) ? py : 100;
  const partRow = `
    <tr class="ro-tree-row ro-tree-part">
      <td class="ro-tree-name">${treeGuideHtml(ancestorContinues, isLast)}${escapeHtml(label)}</td>
      <td class="ro-tree-note"></td>
      <td class="ro-tree-pct">${partPct.toFixed(2)}%</td>
      <td class="ro-tree-wt">${fmtNum(partWeight)}</td>
      <td class="ro-tree-yield">${partYieldDisplay.toFixed(2)}%</td>
      <td class="ro-tree-wt">${fmtNum(partPrepareWeight(part))}</td>
      <td class="ro-tree-pct">${partPctOfRecipe.toFixed(2)}%</td>
    </tr>
  `;
  const childAncestorContinues = [...ancestorContinues, !isLast];
  const childCount = namedItems.length;
  const childMultiplier = ancestorMultiplier * ownMultiplier;
  const childRows = namedItems.map((item, idx) => {
    const childIsLast = idx === childCount - 1;
    if(item.kind === 'part'){
      return readOnlyPartBranchRows(item, true, partWeight, grandTotal, childAncestorContinues, childIsLast, childMultiplier);
    }
    const ing = item;
    const formulaWt = parseFloat(ing.weight) || 0;
    const y = parseFloat(ing.prepYieldPct);
    const yieldDisplay = (isFinite(y) && y > 0) ? y : 100;
    const pctOfRecipe = grandTotal > 0 ? (formulaWt / grandTotal * 100) : 0;
    return `
      <tr class="ro-tree-row ro-tree-ing">
        <td class="ro-tree-name">${treeGuideHtml(childAncestorContinues, childIsLast)}${escapeHtml(ing.name)}</td>
        <td class="ro-tree-note">${escapeHtml(ing.note || '')}</td>
        <td class="ro-tree-pct">${(parseFloat(ing.percent)||0).toFixed(2)}%</td>
        <td class="ro-tree-wt">${fmtNum(formulaWt)}</td>
        <td class="ro-tree-yield">${yieldDisplay.toFixed(2)}%</td>
        <td class="ro-tree-wt">${fmtNum(computePrepareWeight(formulaWt, ing.prepYieldPct) * childMultiplier)}</td>
        <td class="ro-tree-pct">${pctOfRecipe.toFixed(2)}%</td>
      </tr>
    `;
  }).join('');
  return partRow + childRows;
}

// ---- Products and Ingredients on a computer: the list on the left, the chosen record on the right ----
// (on narrower screens the panel is hidden and a click opens the same details in a pop-up)
export const LIST_BESIDE = window.matchMedia('(min-width:1101px)');
// groups: [[heading, [[label, value, selector of the form's own input]]]] -- an empty value shows "Add", which opens the form there
export function recordPanelHtml({ code, title, subtitle, photos, groups, extraHtml, record, copyLabel = 'Copy as new', actionsHtml = '' }){
  const activity = ['created', 'updated'].filter(k => record[k + 'By']).map(k => `${k === 'created' ? 'Created' : 'Last edited'} by ${escapeHtml(record[k + 'By'])}${record[k + 'At'] ? ' · ' + escapeHtml(formatActivityDateTime(record[k + 'At'])) : ''}`);
  return `
    <div class="rec-actions">
      <span class="rec-code">${escapeHtml(code || '')}</span>
      <button type="button" class="btn btn-primary" data-rec="edit">${icon('pencil', 14)} Edit</button>
      <button type="button" class="btn" data-rec="copy">${icon('copy', 14)} ${copyLabel}</button>
      ${actionsHtml}
    </div>
    ${photos.some(p => p.src) ? `<div class="rec-photos">${photos.filter(p => p.src).map(p => `<img src="${escapeHtml(p.src)}" alt="${escapeHtml(p.alt)}">`).join('')}</div>` : ''}
    <h2>${escapeHtml(title)}</h2>
    ${subtitle ? `<p class="rec-sub">${escapeHtml(subtitle)}</p>` : ''}
    ${groups.map(([heading, rows]) => `
      <section class="project-detail-group">
        <h3>${escapeHtml(heading)}</h3>
        <dl>${rows.map(([label, value, selector, html]) => `<div><dt>${escapeHtml(label)}</dt><dd>${html ? html : value ? escapeHtml(value) : `<button type="button" class="project-add" data-rec="add" data-target="${selector}" aria-label="Add ${escapeHtml(label)}">+ Add</button>`}</dd></div>`).join('')}</dl>
      </section>`).join('')}
    ${extraHtml || ''}
    ${activity.length ? `<p class="project-side-meta">${activity.join('<br>')}</p>` : ''}`;
}
// Edit / Copy / Add in the panel
export function wireRecordPanel(panel, { edit, copy }){
  panel.querySelector('[data-rec="edit"]')?.addEventListener('click', edit);
  panel.querySelector('[data-rec="copy"]')?.addEventListener('click', copy);
  panel.querySelectorAll('[data-rec="add"]').forEach(btn => btn.addEventListener('click', () => {
    edit();
    const field = document.querySelector(btn.dataset.target);
    field?.scrollIntoView({ block: 'center' });
    field?.focus({ preventScroll: true });
  }));
}
// ---- The Filters panel on the left of a list (Products, Ingredient Library): groups that open and close, any number of ticks, ----
// applied with a button and combined with the search box. Within a group any tick is enough; every group with a tick must match.
// The numbers count what a tick would find, so they follow the other groups. Not saved: the page always opens with every record.
// groups: { key, title, none, of(record) -> a value or a list of values }; missing: [key, label, test] under "Missing info".
export function recordFilters({ noun, groups, missing, records, matchesText, searchId, listId, barId, toggleId, openKey, render, unit = r => r }){
  const chosen = new Map(), draft = new Map();   // group -> Set of values: what filters the list, and what is ticked in the panel
  const opened = new Set(), full = new Set(), queries = new Map();
  const all = [...groups, { key: 'missing', title: 'Missing info' }];
  const LONG = 8;   // a group longer than this has its own search box and starts with the first few
  const valuesOf = (g, r) => { const v = g.of(r); return !Array.isArray(v) ? [v] : v.length ? v : ['']; };
  const has = (g, r, v) => g.of ? valuesOf(g, r).includes(v) : missing.find(m => m[0] === v)[2](r);
  const picked = (map, key) => map.get(key) || new Set();
  const tick = (map, key, value, on) => {
    const set = map.get(key) || new Set();
    if(on) set.add(value); else set.delete(value);
    if(set.size) map.set(key, set); else map.delete(key);
  };
  const text = () => (document.getElementById(searchId).value || '').trim().toLowerCase();
  const matches = (r, skip) => {
    const q = text();
    if(q && !matchesText(r, q)) return false;
    return all.every(g => g.key === skip || !chosen.has(g.key) || [...chosen.get(g.key)].some(v => has(g, r, v)));
  };
  const reset = () => { chosen.clear(); draft.clear(); };
  const changed = () => all.some(g => { const a = picked(chosen, g.key), b = picked(draft, g.key); return a.size !== b.size || [...a].some(v => !b.has(v)); });
  const count = records => new Set(records.map(unit)).size;
  const nameOf = (g, v) => g.of ? (v || g.none) : missing.find(m => m[0] === v)[1];
  // badges and buttons follow the ticks without redrawing the panel
  const states = box => {
    box.querySelectorAll('section').forEach(sec => {
      const n = picked(draft, sec.dataset.group).size, badge = sec.querySelector('.pfl-badge');
      badge.textContent = n || '';
      badge.hidden = !n;
    });
    box.querySelector('.pfl-apply').disabled = !changed();
    box.querySelector('.pfl-reset').disabled = !draft.size && !chosen.size;
  };
  const narrow = sec => {
    const key = sec.dataset.group, q = (queries.get(key) || '').trim().toLowerCase(), rows = [...sec.querySelectorAll('.pfl-item')];
    const short = !q && !full.has(key) && rows.length > LONG;
    rows.forEach((row, i) => { row.hidden = q ? !row.dataset.name.includes(q) : short && i >= LONG - 2 && !row.querySelector('input').checked; });
    const more = sec.querySelector('.pfl-more');
    if(more){
      more.hidden = !!q;
      more.textContent = full.has(key) ? 'Show fewer' : `Show all (${rows.length})`;
    }
  };
  const draw = shown => {
    const box = document.getElementById(listId);
    if(!box) return;
    const list = records();
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.focus : '';
    box.innerHTML = all.map(g => {
      const pool = list.filter(r => matches(r, g.key));
      let rows;
      if(g.of){
        const counts = new Map();
        list.forEach(r => valuesOf(g, r).forEach(v => counts.set(v, new Set())));
        pool.forEach(r => valuesOf(g, r).forEach(v => counts.get(v).add(unit(r))));
        draft.get(g.key)?.forEach(v => counts.has(v) || counts.set(v, new Set()));
        if(!g.none) counts.delete('');
        rows = [...counts].sort((a, b) => (a[0] === '') - (b[0] === '') || b[1].size - a[1].size || a[0].localeCompare(b[0])).map(([v, units]) => [v, nameOf(g, v), units.size]);
      }else rows = missing.map(([v, label, test]) => [v, label, count(pool.filter(test))]);
      rows = rows.filter(([v, , n]) => n || picked(chosen, g.key).has(v) || picked(draft, g.key).has(v));
      if(!rows.length) return '';
      const id = `${listId}-${g.key}`, long = rows.length > LONG;
      return `<section data-group="${g.key}">
        <h3><button type="button" class="pfl-group" data-focus="${g.key}" aria-expanded="${opened.has(g.key)}" aria-controls="${id}">${icon('chevron-down', 12)}<span class="pfl-title">${g.title}</span><span class="pfl-badge" hidden></span></button></h3>
        <div class="pfl-opts" id="${id}"${opened.has(g.key) ? '' : ' hidden'}>
          ${long ? `<input type="search" class="pfl-q" data-focus="q:${g.key}" value="${escapeHtml(queries.get(g.key) || '')}" placeholder="Search ${g.title.toLowerCase()}…" aria-label="Search ${g.title}">` : ''}
          ${rows.map(([v, label, n]) => `<label class="pfl-item" data-name="${escapeHtml(label.toLowerCase())}" title="${escapeHtml(label)}"><input type="checkbox" value="${escapeHtml(v)}" data-focus="${g.key}:${escapeHtml(v)}"${picked(draft, g.key).has(v) ? ' checked' : ''}><span>${escapeHtml(label)}</span><span class="pfl-n">${n}</span></label>`).join('')}
          ${long ? `<button type="button" class="pfl-more" data-focus="more:${g.key}"></button>` : ''}
        </div>
      </section>`;
    }).join('') + '<div class="pfl-foot"><button type="button" class="btn btn-primary pfl-apply" data-focus="apply">Apply filters</button><button type="button" class="btn pfl-reset" data-focus="clear">Clear</button></div>';
    box.querySelectorAll('section').forEach(sec => {
      const key = sec.dataset.group, head = sec.querySelector('.pfl-group');
      head.addEventListener('click', () => {
        const show = !opened.has(key);
        if(show) opened.add(key); else opened.delete(key);
        head.setAttribute('aria-expanded', String(show));
        sec.querySelector('.pfl-opts').hidden = !show;
      });
      sec.querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', () => { tick(draft, key, cb.value, cb.checked); states(box); }));
      sec.querySelector('.pfl-q')?.addEventListener('input', e => { queries.set(key, e.target.value); narrow(sec); });
      sec.querySelector('.pfl-more')?.addEventListener('click', () => { if(full.has(key)) full.delete(key); else full.add(key); narrow(sec); });
      narrow(sec);
    });
    box.querySelector('.pfl-apply').addEventListener('click', () => {
      chosen.clear();
      draft.forEach((set, key) => chosen.set(key, new Set(set)));
      render();
      if(!LIST_BESIDE.matches){   // phones: the list is below the panel, so fold it and go there
        document.getElementById(toggleId).click();
        document.getElementById(searchId).scrollIntoView({ block: 'center' });
      }
    });
    box.querySelector('.pfl-reset').addEventListener('click', () => { reset(); render(); });
    states(box);
    if(focused){
      const el = [...box.querySelectorAll('[data-focus]')].find(x => x.dataset.focus === focused);
      (el?.disabled ? box.querySelector('.pfl-group') : el)?.focus({ preventScroll: true });
    }
    // what is being filtered stays visible above the table, also while the panel is folded
    const active = all.flatMap(g => [...picked(chosen, g.key)].map(v => [g, v]));
    const bar = document.getElementById(barId);
    document.getElementById('libPage').classList.toggle('filtering', active.length > 0);
    bar.innerHTML = active.length ? `<span aria-live="polite">${shown} of ${count(list)} ${noun}s</span>`
      + active.map(([g, v]) => `<button type="button" class="pfl-chip" data-key="${g.key}" data-value="${escapeHtml(v)}" title="Remove this filter">${g.title}: <b>${escapeHtml(nameOf(g, v))}</b> <span aria-hidden="true">×</span></button>`).join('')
      + (active.length > 1 ? '<button type="button" class="pfl-clear">Clear all</button>' : '') : '';
    bar.querySelectorAll('.pfl-chip').forEach(chip => chip.addEventListener('click', () => {
      tick(chosen, chip.dataset.key, chip.dataset.value, false);
      tick(draft, chip.dataset.key, chip.dataset.value, false);
      render();
    }));
    bar.querySelector('.pfl-clear')?.addEventListener('click', () => { reset(); render(); });
  };
  // beside the list the panel ends at the bottom of the window, so Apply and Clear are on screen before the page is scrolled too
  let fit;
  // The panel folds to a thin strip like the lists on Recipes and Sample Submissions. Folded until opened; remembered on this device.
  const wire = () => {
    reset();
    opened.clear();
    full.clear();
    queries.clear();
    const page = document.getElementById('libPage'), btn = document.getElementById(toggleId);
    const apply = open => {
      page.classList.toggle('filters-open', open);
      btn.title = open ? 'Hide the filters' : 'Show the filters';
      btn.setAttribute('aria-expanded', String(open));
    };
    btn.addEventListener('click', () => {
      const open = !page.classList.contains('filters-open');
      if(LIST_BESIDE.matches) try{ localStorage.setItem(openKey, open ? '1' : '0'); }catch(e){}
      apply(open);
    });
    let saved = null;
    try{ saved = localStorage.getItem(openKey); }catch(e){}
    apply(saved === '1' && LIST_BESIDE.matches);
    const side = btn.closest('.pfl');
    removeEventListener('scroll', fit, true);
    removeEventListener('resize', fit);
    fit = () => { if(side.isConnected) side.style.setProperty('--pfl-top', Math.max(0, side.parentElement.getBoundingClientRect().top) + 'px'); };
    addEventListener('scroll', fit, { capture: true, passive: true });
    addEventListener('resize', fit);
    requestAnimationFrame(fit);
    // the column names stay right under the bar of filters, however many lines it takes
    new ResizeObserver(([e]) => page.style.setProperty('--pfl-bar-h', e.target.offsetHeight + 'px')).observe(document.getElementById(barId));
  };
  return { matches, reset, draw, wire };
}
// The panel's markup, placed before .lib-list
export function filterPanelHtml(toggleId, listId){
  return `<aside class="pfl" aria-label="Filters">
        <button type="button" class="pfl-head" id="${toggleId}" aria-controls="${listId}"><span>Filters</span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/><path class="pfl-in" d="M16 9.500l-2.500 2.500 2.500 2.500"/><path class="pfl-out" d="M13.500 9.500l2.500 2.500-2.500 2.500"/></svg></button>
        <div class="pfl-list" id="${listId}"></div>
      </aside>`;
}
// Rows can be walked with the arrow keys; choose(id) shows that record. With edit(id) the cells also work like a spreadsheet:
// arrows and Tab / Shift+Tab move from cell to cell, Enter / F2 open the record to edit, Esc lets go, Ctrl+C copies the cell.
export function wireRecordRows(body, attr, choose, edit){
  body.querySelectorAll(`[${attr}]`).forEach(tr => {
    tr.tabIndex = 0;
    if(edit) [...tr.cells].forEach(td => { if(!td.querySelector('button')){ td.tabIndex = -1; td.dataset.cell = ''; } });
    tr.addEventListener('click', e => { if(!e.target.closest('button')) choose(tr.getAttribute(attr)); });
    tr.addEventListener('keydown', e => {
      const td = e.target.closest('td[data-cell]');
      if((e.target !== tr && e.target !== td) || e.ctrlKey || e.metaKey || e.altKey) return;
      const cells = row => [...row.querySelectorAll(':scope > td[data-cell]')].filter(c => c.getClientRects().length);
      const col = td ? cells(tr).indexOf(td) : -1;
      const show = row => { if(LIST_BESIDE.matches) choose(row.getAttribute(attr)); };
      const go = (row, i) => {
        const to = cells(row)[i];
        if(!to) return;
        to.focus();
        to.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if(row !== tr) show(row);
      };
      const used = () => { e.preventDefault(); e.stopPropagation(); };
      if(e.key === 'Enter' || (e.key === 'F2' && edit)){
        used();
        // on narrow screens Enter opens the detail pop-up first, as a click does
        if(edit && (e.key === 'F2' || LIST_BESIDE.matches)){ e.target.blur(); edit(tr.getAttribute(attr)); }
        else choose(tr.getAttribute(attr));
        return;
      }
      if(e.key === 'Escape' && td){ used(); td.blur(); return; }
      const up = tr.previousElementSibling, down = tr.nextElementSibling;
      if(e.key === 'ArrowUp' || e.key === 'ArrowDown'){
        const next = e.key === 'ArrowUp' ? up : down;
        if(td || next) used();
        if(!next) return;
        if(td) go(next, col);
        else{ next.focus(); show(next); }
        return;
      }
      if(e.key === 'ArrowLeft' || e.key === 'ArrowRight'){
        if(!edit) return;
        used();
        if(td) go(tr, col + (e.key === 'ArrowLeft' ? -1 : 1));
        else if(e.key === 'ArrowRight') go(tr, 0);
        return;
      }
      if(!td) return;
      if(e.key === 'Home' || e.key === 'End'){ used(); go(tr, e.key === 'Home' ? 0 : cells(tr).length - 1); return; }
      if(e.key !== 'Tab') return;
      let row = tr, i = col + (e.shiftKey ? -1 : 1);
      if(i < 0){ row = up; i = row ? cells(row).length - 1 : 0; }
      else if(i >= cells(tr).length){ row = down; i = 0; }
      if(row){ used(); go(row, i); }   // at either end of the table Tab leaves it as usual
    });
  });
}
// A list that is drawn again (a filter, a change from another device) keeps the cell that had the focus. Call before replacing
// the rows; run what it returns afterwards.
export function keepCellFocus(body, attr){
  const td = document.activeElement?.closest?.('td[data-cell]');
  if(!td || !body.contains(td)) return () => {};
  const id = td.parentElement.getAttribute(attr), i = td.cellIndex;
  return () => body.querySelector(`[${attr}="${CSS.escape(id)}"]`)?.cells[i]?.focus({ preventScroll: true });
}
document.addEventListener('copy', e => {
  const td = document.activeElement?.closest?.('td[data-cell]');
  if(!td || !window.getSelection().isCollapsed) return;
  const copy = td.cloneNode(true);
  copy.querySelectorAll('.prl-badge, .mu-badge').forEach(x => x.remove());   // "Recipe changed", "IDEA": notes, not the value
  e.clipboardData.setData('text/plain', copy.textContent.trim());
  e.preventDefault();
  td.classList.add('cell-copied');
  setTimeout(() => td.classList.remove('cell-copied'), 600);
});
