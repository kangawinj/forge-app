/* ---------- Export Excel for Compare Recipes / Compare Trials ----------
   Builds ONE worksheet ("Compare") from what the Compare page is showing right now (the
   selected recipes, "show codes"/"also show weight" choices, Part grouping):
     1. Ingredients     -- recipe info (name, code, date, total weight, customer, note ...)
                           on top, then % of recipe (and g) per recipe grouped by Part / Sub-part
     2. Costing         -- weight x library Price/kg per recipe, same grouping (skipped when its eye is off)
     3. Process Steps   -- every recipe's processes side by side (skipped when its eye is off)
   Ingredients and Costing use Excel's own row outline, so every Part row has a
   +/- button to fold or unfold what is inside it (and 1 2 3 level buttons for
   the whole sheet), like a pivot table. Those two sheets deliberately don't use
   "fit to page" -- ExcelJS writes that setting ahead of the outline setting,
   an order Excel rejects as a corrupt sheet. */
import { splitStepLanguages } from './step-text.js';
import { datedFileName } from './file-names.js';
import { fullCode, recipeDisplayLabel, allIngredientsInRecipe, formatWeight } from './app.js';
import { tell } from './dialogs.js';

const C = {
  header: 'FF16294A', headerText: 'FFFFFFFF', group: 'FFE8ECF5', groupText: 'FF0C1830',
  border: 'FFDFE3EA', dim: 'FF6B7280', text: 'FF1C2333', diff: 'FFFFF1E0'
};
const FONT = 'Leelawadee UI';
const thin = () => ({ style: 'thin', color: { argb: C.border } });
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const MAX_LEVEL = 7;
// ExcelJS's Row.collapsed is read-only and derived from the outline level (it would flag every deepest
// row), but Excel needs the "collapsed" mark on the SUMMARY row of a folded group to draw its button as
// "+". So every row gets an explicit value: false, except the group rows that start folded.
function markFolded(row){ Object.defineProperty(row, 'collapsed', { get: () => true, configurable: true }); }
function clearCollapsedMarks(ws, foldedRows){
  ws.eachRow(row => {
    if(foldedRows.has(row.number)) return;
    Object.defineProperty(row, 'collapsed', { get: () => false, configurable: true });
  });
}

function titleBar(ws, text, span){
  ws.mergeCells(1, 1, 1, span);
  const cell = ws.getCell(1, 1);
  cell.value = text;
  cell.font = { name: FONT, bold: true, size: 13, color: { argb: C.headerText } };
  cell.fill = fill(C.header);
  cell.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 26;
}
function noteRow(ws, text, span){
  ws.mergeCells(2, 1, 2, span);
  const cell = ws.getCell(2, 1);
  cell.value = text;
  cell.font = { name: FONT, italic: true, size: 9, color: { argb: C.dim } };
  cell.alignment = { vertical: 'middle', indent: 1, wrapText: true };
  // merged cells don't auto-fit: size the row from the text and the merged width
  let width = 0;
  for(let c = 1; c <= span; c++) width += ws.getColumn(c).width || 9;
  ws.getRow(2).height = Math.max(18, Math.ceil(text.length * 1.05 / Math.max(width, 20)) * 13 + 6);
}
const totalOf = r => allIngredientsInRecipe(r).reduce((s, i) => s + (parseFloat(i.weight) || 0), 0);

// Recipes that are actually picked, in slot order.
function pickedRecipes(d){
  return d.ids.map(id => d.selected.find(r => r.id === id)).filter(Boolean);
}
function recipeHeader(r){
  return `${r.name || 'Untitled recipe'}\n${fullCode(r) || recipeDisplayLabel(r)}`;
}

function styleHeaderCell(cell){
  cell.font = { name: FONT, bold: true, color: { argb: C.headerText } };
  cell.fill = fill(C.header);
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
}

/* ----- recipe info block (top of the Ingredients sheet) ----- */
// Each recipe's value is merged across that recipe's own column(s) so the info lines up with
// the table underneath. Merged cells don't auto-fit their height, so it is estimated from the text.
function addInfoBlock(ws, d, recipes, per){
  const chars = per === 1 ? 26 : 28;                   // roughly how many characters fit in one recipe's width
  const mergeAcross = row => { if(per === 2) recipes.forEach((r, i) => ws.mergeCells(row.number, 2 + i * 2, row.number, 3 + i * 2)); };
  const fan = vals => vals.flatMap(v => per === 2 ? [v, ''] : [v]);
  const head = ws.addRow(['', ...fan(recipes.map(r => r.name || 'Untitled recipe'))]);
  head.eachCell((cell, c) => { if(c > 1) styleHeaderCell(cell); });
  mergeAcross(head);
  head.height = 30;
  const line = (label, fn) => {
    const vals = recipes.map(fn);
    const row = ws.addRow([label, ...fan(vals)]);
    mergeAcross(row);
    const lines = Math.max(...vals.map(v => String(v).split('\n').reduce((s, p) => s + Math.max(1, Math.ceil(p.length / (chars * 0.9))), 0)));
    row.height = Math.max(21, lines * 15 + 6);
    row.getCell(1).font = { name: FONT, bold: true, color: { argb: C.text } };
    row.getCell(1).alignment = { vertical: 'top' };
    for(let c = 1; c <= 1 + recipes.length * per; c++){
      const cell = row.getCell(c);
      if(c > 1){ cell.font = { name: FONT, color: { argb: C.text } }; cell.alignment = { vertical: 'top', wrapText: true }; }
      cell.border = { bottom: thin() };
    }
  };
  line('Code', r => fullCode(r) || '-');
  line('Date', r => r.date || '-');
  line('Total weight', r => formatWeight(totalOf(r)));
  if(recipes.some(r => r.customerName)) line('Customer', r => r.customerName || '');
  if(recipes.some(r => r.destinationCountry)) line('Destination country', r => r.destinationCountry || '');
  if(recipes.some(r => r.salesRep)) line('Sales rep', r => r.salesRep || '');
  line('Description', r => {
    const pts = (r.description || []).filter(p => (p || '').trim() !== '');
    return pts.length ? pts.map((p, i) => `${i + 1}. ${p}`).join('\n') : '-';
  });
  if(recipes.some(r => (r.cookingGuideline || []).some(s => (s || '').trim() !== '') || (r.cookingMethod || '').trim())){
    line('Cooking Guideline', r => {
      const steps = (r.cookingGuideline || []).filter(s => (s || '').trim() !== '');
      const head = (r.cookingMethod || '').trim();
      const body = steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
      return [head, body].filter(Boolean).join('\n') || '-';
    });
  }
  if(d.notes && recipes.some(r => (d.notes[r.id] || '').trim() !== '')) line('Note', r => d.notes[r.id] || '');
  const gap = ws.addRow([]);
  gap.height = 12;
}

/* ----- 1. Ingredients (recipe info on top, then the Part-grouped table) ----- */
function buildIngredients(wb, d, recipes){
  const ws = wb.addWorksheet('Ingredients');
  const per = d.showWeights ? 2 : 1;
  const span = 1 + recipes.length * per;
  ws.columns = [{ width: 46 }, ...recipes.flatMap(() => Array.from({ length: per }, () => ({ width: per === 1 ? 26 : 14 })))];
  titleBar(ws, `${d.title} — Compare Ingredients (% of recipe)`, span);
  noteRow(ws, 'Use the + / − buttons beside the row numbers (or the 1 2 3 buttons at the top left) to fold or unfold each Part (Parts folded on the Compare page start folded). Orange rows = ingredient not used in every recipe.', span);

  addInfoBlock(ws, d, recipes, per);

  const h1 = ws.addRow(['Ingredient', ...recipes.flatMap(r => d.showWeights ? [recipeHeader(r), ''] : [recipeHeader(r)])]);
  h1.eachCell(styleHeaderCell);
  h1.height = 34;
  if(d.showWeights){
    recipes.forEach((r, i) => ws.mergeCells(h1.number, 2 + i * 2, h1.number, 3 + i * 2));
    const h2 = ws.addRow(['', ...recipes.flatMap(() => ['%', 'g'])]);
    h2.eachCell(styleHeaderCell);
    ws.mergeCells(h1.number, 1, h2.number, 1);
  }
  const headerRows = d.showWeights ? 2 : 1;
  let maxLevel = 0;
  const foldedRows = new Set();
  const level = (row, n) => { row.outlineLevel = Math.min(n, MAX_LEVEL); maxLevel = Math.max(maxLevel, row.outlineLevel); };

  function totals(section){
    const t = {};
    recipes.forEach(r => { t[r.id] = { pct: 0, wt: 0 }; });
    section.rows.forEach(row => recipes.forEach(r => { t[r.id].pct += row.values[r.id] || 0; t[r.id].wt += row.weights[r.id] || 0; }));
    (section.subSections || []).forEach(sub => { const s = totals(sub); recipes.forEach(r => { t[r.id].pct += s[r.id].pct; t[r.id].wt += s[r.id].wt; }); });
    return t;
  }

  // A Part folded on the Compare page opens folded in the file too: its group row is marked
  // collapsed and everything inside it (nested Parts included) is hidden until the + is clicked.
  function addSection(section, depth, hiddenBy){
    const t = totals(section);
    const folded = !!(d.collapsed && d.collapsed[section.path]);
    const group = ws.addRow([section.label, ...recipes.flatMap(r => d.showWeights ? [t[r.id].pct, t[r.id].wt] : [t[r.id].pct])]);
    level(group, depth);
    if(hiddenBy) group.hidden = true;
    if(folded){ markFolded(group); foldedRows.add(group.number); }
    for(let c = 1; c <= span; c++){
      const cell = group.getCell(c);
      cell.font = { name: FONT, bold: true, color: { argb: C.groupText } };
      cell.fill = fill(C.group);
      cell.border = { bottom: thin() };
      cell.alignment = c === 1 ? { indent: depth, vertical: 'middle' } : { horizontal: 'right', vertical: 'middle' };
      if(c > 1) cell.numFmt = (d.showWeights && c % 2 === 1) ? '#,##0.00' : '0.00"%"';
    }
    section.rows.forEach(row => {
      const present = recipes.filter(r => row.values[r.id] !== undefined).length;
      const diff = present > 0 && present < recipes.length;
      const cells = recipes.flatMap(r => {
        const v = row.values[r.id];
        if(v === undefined) return d.showWeights ? ['— Not used —', ''] : ['— Not used —'];
        return d.showWeights ? [v, row.weights[r.id] || 0] : [v];
      });
      const ingRow = ws.addRow([d.labelOf(row), ...cells]);
      level(ingRow, depth + 1);
      if(hiddenBy || folded) ingRow.hidden = true;
      for(let c = 1; c <= span; c++){
        const cell = ingRow.getCell(c);
        cell.font = { name: FONT, color: { argb: C.text } };
        cell.border = { bottom: thin() };
        if(diff) cell.fill = fill(C.diff);
        cell.alignment = c === 1 ? { indent: depth + 1, vertical: 'middle', wrapText: true } : { horizontal: 'right', vertical: 'middle' };
        if(c > 1) cell.numFmt = (d.showWeights && c % 2 === 1) ? '#,##0.00' : '0.00"%"';
      }
      if(d.showWeights){
        recipes.forEach((r, i) => {
          if(row.values[r.id] === undefined){
            ws.mergeCells(ingRow.number, 2 + i * 2, ingRow.number, 3 + i * 2);
            const cell = ingRow.getCell(2 + i * 2);
            cell.font = { name: FONT, italic: true, color: { argb: C.dim } };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          }
        });
      }else{
        recipes.forEach((r, i) => {
          if(row.values[r.id] === undefined){
            const cell = ingRow.getCell(2 + i);
            cell.font = { name: FONT, italic: true, color: { argb: C.dim } };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          }
        });
      }
    });
    (section.subSections || []).forEach(sub => addSection(sub, depth + 1, hiddenBy || folded));
  }
  d.partSections.forEach(section => addSection(section, 0, false));

  const total = ws.addRow(['Recipe total', ...recipes.flatMap(r => { const w = totalOf(r); return d.showWeights ? [w > 0 ? 100 : 0, w] : [w > 0 ? 100 : 0]; })]);
  for(let c = 1; c <= span; c++){
    const cell = total.getCell(c);
    cell.font = { name: FONT, bold: true, color: { argb: C.text } };
    cell.border = { top: { style: 'medium', color: { argb: C.text } } };
    cell.alignment = c === 1 ? { vertical: 'middle' } : { horizontal: 'right', vertical: 'middle' };
    if(c > 1) cell.numFmt = (d.showWeights && c % 2 === 1) ? '#,##0.00' : '0.00"%"';
  }
  clearCollapsedMarks(ws, foldedRows);
  ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  ws.properties.outlineLevelRow = maxLevel;
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', scale: 70 };
  // Only the ingredient-name column stays put: the recipe info above the table is too tall to freeze with a header row.
  ws.views = [{ state: 'frozen', xSplit: 1, showGridLines: false }];
}

/* ----- 3. Costing ----- */
function buildCosting(wb, d, recipes){
  const ws = wb.addWorksheet('Costing');
  const span = 1 + recipes.length * 2;           // every recipe gets two columns: the cost (฿) and its share of the recipe's total cost (%)
  ws.columns = [{ width: 46 }, ...recipes.flatMap(() => [{ width: 14 }, { width: 10 }])];
  titleBar(ws, `Compare Costing (weight × Price/kg from the Ingredient Library) — ${d.title}`, span);
  noteRow(ws, 'Use the + / − buttons beside the row numbers (or the 1 2 3 buttons at the top left) to fold or unfold each Part (Parts folded on the Compare page start folded). * = a total that leaves out ingredients with no price on file. % = share of the recipe\'s Total Cost.', span);
  const h = ws.addRow(['Ingredient', ...recipes.flatMap(r => [recipeHeader(r), ''])]);
  h.eachCell(styleHeaderCell);
  h.height = 34;
  recipes.forEach((r, i) => ws.mergeCells(h.number, 2 + i * 2, h.number, 3 + i * 2));
  const h2 = ws.addRow(['', ...recipes.flatMap(() => ['฿', '% of total'])]);
  h2.eachCell(styleHeaderCell);
  ws.mergeCells(h.number, 1, h2.number, 1);
  let maxLevel = 0;
  const foldedRows = new Set();
  const level = (row, n) => { row.outlineLevel = Math.min(n, MAX_LEVEL); maxLevel = Math.max(maxLevel, row.outlineLevel); };
  const baht = '"฿"#,##0.00', pctFmt = '0.0"%"';

  // Total cost of each whole recipe (priced ingredients only): the base every % is taken from.
  const totalCost = {}, unpricedAll = {};
  recipes.forEach(r => { totalCost[r.id] = 0; unpricedAll[r.id] = false; });
  d.rows.forEach(row => {
    const price = d.priceOf(row.label);
    recipes.forEach(r => {
      const wt = row.weights[r.id];
      if(wt === undefined) return;
      if(price === null){ unpricedAll[r.id] = true; return; }
      totalCost[r.id] += (wt / 1000) * price;
    });
  });
  const share = (r, cost) => totalCost[r.id] > 0 ? cost / totalCost[r.id] * 100 : 0;

  function costs(section){
    const t = {};
    recipes.forEach(r => { t[r.id] = { cost: 0, unpriced: false }; });
    section.rows.forEach(row => {
      const price = d.priceOf(row.label);
      recipes.forEach(r => {
        const wt = row.weights[r.id];
        if(wt === undefined) return;
        if(price === null){ t[r.id].unpriced = true; return; }
        t[r.id].cost += (wt / 1000) * price;
      });
    });
    (section.subSections || []).forEach(sub => { const s = costs(sub); recipes.forEach(r => { t[r.id].cost += s[r.id].cost; t[r.id].unpriced = t[r.id].unpriced || s[r.id].unpriced; }); });
    return t;
  }
  function addSection(section, depth, hiddenBy){
    const t = costs(section);
    const folded = !!(d.collapsed && d.collapsed['cost:' + section.path]);   // Costing keeps its own fold state
    const group = ws.addRow([section.label, ...recipes.flatMap(r => [t[r.id].cost, share(r, t[r.id].cost)])]);
    if(hiddenBy) group.hidden = true;
    if(folded){ markFolded(group); foldedRows.add(group.number); }
    // numbers with a trailing * when something under the Part has no price
    recipes.forEach((r, i) => {
      group.getCell(2 + i * 2).numFmt = t[r.id].unpriced ? '"฿"#,##0.00" *"' : baht;
      group.getCell(3 + i * 2).numFmt = pctFmt;
    });
    level(group, depth);
    for(let c = 1; c <= span; c++){
      const cell = group.getCell(c);
      cell.font = { name: FONT, bold: true, color: { argb: C.groupText } };
      cell.fill = fill(C.group);
      cell.border = { bottom: thin() };
      cell.alignment = c === 1 ? { indent: depth, vertical: 'middle' } : { horizontal: 'right', vertical: 'middle' };
    }
    section.rows.forEach(row => {
      const price = d.priceOf(row.label);
      const cells = recipes.flatMap(r => {
        const wt = row.weights[r.id];
        if(wt === undefined) return ['— Not used —', ''];
        if(price === null) return ['No price set', ''];
        const cost = (wt / 1000) * price;
        return [cost, share(r, cost)];
      });
      const ingRow = ws.addRow([d.labelOf(row), ...cells]);
      level(ingRow, depth + 1);
      if(hiddenBy || folded) ingRow.hidden = true;
      for(let c = 1; c <= span; c++){
        const cell = ingRow.getCell(c);
        cell.font = { name: FONT, color: { argb: C.text } };
        cell.border = { bottom: thin() };
        cell.alignment = c === 1 ? { indent: depth + 1, vertical: 'middle', wrapText: true } : { horizontal: 'right', vertical: 'middle' };
        if(c > 1) cell.numFmt = c % 2 === 0 ? baht : pctFmt;
      }
      recipes.forEach((r, i) => {
        const missing = typeof ingRow.getCell(2 + i * 2).value !== 'number';
        if(!missing) return;
        ws.mergeCells(ingRow.number, 2 + i * 2, ingRow.number, 3 + i * 2);
        const cell = ingRow.getCell(2 + i * 2);
        cell.font = { name: FONT, italic: true, color: { argb: C.dim } };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });
    });
    (section.subSections || []).forEach(sub => addSection(sub, depth + 1, hiddenBy || folded));
  }
  d.partSections.forEach(section => addSection(section, 0, false));

  // Grand totals over the whole recipe (same figures the page shows).
  const totalRow = ws.addRow(['Total Cost', ...recipes.flatMap(r => [totalCost[r.id], totalCost[r.id] > 0 ? 100 : 0])]);
  const perKgRow = ws.addRow(['Cost / kg of product', ...recipes.flatMap(r => [(r.batchWeight ? totalCost[r.id] / (r.batchWeight / 1000) : 'No batch weight'), ''])]);
  const per100Row = ws.addRow(['Cost / 100 g of product', ...recipes.flatMap(r => [(r.batchWeight ? totalCost[r.id] / (r.batchWeight / 1000) / 10 : 'No batch weight'), ''])]);
  // Cost / serving = Cost / kg x the recipe's Amount per Serving (g); only when at least one recipe has a serving size
  const anyServing = recipes.some(r => parseFloat(r.servingSizeG) > 0);
  const perServingRow = !anyServing ? null : ws.addRow(['Cost / serving', ...recipes.flatMap(r => {
    const serving = parseFloat(r.servingSizeG) || 0;
    if(serving <= 0) return ['No serving size', ''];
    if(!r.batchWeight) return ['No batch weight', ''];
    return [totalCost[r.id] / (r.batchWeight / 1000) * serving / 1000, ''];
  })]);
  [totalRow, perKgRow, per100Row, perServingRow].filter(Boolean).forEach(row => {
    for(let c = 1; c <= span; c++){
      const cell = row.getCell(c);
      cell.font = { name: FONT, bold: true, color: { argb: C.text } };
      cell.border = row === totalRow ? { top: { style: 'medium', color: { argb: C.text } } } : {};
      cell.alignment = c === 1 ? { vertical: 'middle' } : { horizontal: 'right', vertical: 'middle' };
    }
    recipes.forEach((r, i) => {
      const cell = row.getCell(2 + i * 2);
      if(typeof cell.value === 'number') cell.numFmt = unpricedAll[r.id] ? '"฿"#,##0.00" *"' : baht;
      if(row === totalRow) row.getCell(3 + i * 2).numFmt = pctFmt;
      else ws.mergeCells(row.number, 2 + i * 2, row.number, 3 + i * 2);   // Cost / kg and Cost / serving have no % of their own
    });
  });
  clearCollapsedMarks(ws, foldedRows);
  ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  ws.properties.outlineLevelRow = maxLevel;
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', scale: 70 };
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4, showGridLines: false }];
}

/* ----- 4. Process Steps ----- */
function buildSteps(wb, d, recipes){
  const ws = wb.addWorksheet('Process Steps');
  ws.columns = [{ width: 4 }, ...recipes.map(() => ({ width: 52 }))];
  titleBar(ws, `Compare Process Steps — ${d.title}`, recipes.length + 1);
  const h = ws.addRow(['', ...recipes.map(r => recipeDisplayLabel(r))]);
  h.eachCell((cell, c) => { if(c > 1) styleHeaderCell(cell); });
  h.height = 28;
  const lines = recipes.map(r => {
    const out = [];
    (r.processes || []).filter(p => (p.title || '').trim() !== '' || (p.steps || []).some(s => (s || '').trim() !== '')).forEach(p => {
      out.push({ text: p.title || 'Untitled process', head: true });
      const steps = (p.steps || []).map((s, i) => ({ s, ctl: ((p.stepControls || [])[i] || '').trim() })).filter(x => (x.s || '').trim() !== '');
      if(steps.length) steps.forEach((x, i) => out.push((() => {
        const { en, th } = splitStepLanguages(x.s);
        const main = `${i + 1}. ${en}${th ? `\n    ${th}` : ''}`;
        if(!x.ctl) return { text: main };
        const ctl = `\nControl: ${x.ctl}`;
        return { text: main + ctl, rich: { richText: [{ text: main, font: { name: FONT, color: { argb: C.text } } }, { text: ctl, font: { name: FONT, bold: true, color: { argb: 'FFC0392B' } } }] } };
      })()));
      else out.push({ text: 'No steps yet', dim: true });
    });
    if(!out.length) out.push({ text: 'No processes yet', dim: true });
    return out;
  });
  const n = Math.max(...lines.map(l => l.length));
  for(let i = 0; i < n; i++){
    const row = ws.addRow(['', ...lines.map(l => (l[i] ? (l[i].rich || l[i].text) : ''))]);
    lines.forEach((l, c) => {
      const cell = row.getCell(2 + c);
      const item = l[i];
      cell.alignment = { vertical: 'top', wrapText: true };
      cell.font = { name: FONT, bold: !!(item && item.head), italic: !!(item && item.dim), color: { argb: item && item.dim ? C.dim : C.text } };
      if(item && item.head) cell.fill = fill(C.group);
    });
  }
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', scale: 70 };
  ws.views = [{ state: 'frozen', ySplit: 2, showGridLines: false }];
}

// A NaN / Infinity in a cell makes Excel offer to "repair" the file -- blank them.
function stripNonFinite(wb){
  const bad = v => typeof v === 'number' && !isFinite(v);
  wb.worksheets.forEach(ws => ws.eachRow(row => row.eachCell(cell => { if(bad(cell.value)) cell.value = null; })));
}

// All sections on ONE worksheet ("Compare"): the Ingredients table first, then Costing, then Process Steps underneath, each
// with its own dark title bar. The three sections are built as before (in a scratch workbook) and then copied down the one
// sheet; every recipe keeps the same column(s) all the way down (a recipe is 2 columns wide, % and g, when the weights are
// shown -- Costing and Process Steps then merge those two columns), so a recipe reads straight down the page.
const colNum = s => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function assembleOneSheet(wb, tmp, d, recipes){
  const per = 2, n = recipes.length;   // Costing always has two columns per recipe (฿ and %), so every section is laid out on pairs
  const ws = wb.addWorksheet('Compare');
  ws.columns = [{ width: 46 }, ...recipes.flatMap(() => Array.from({ length: per }, () => ({ width: 20 })))];
  const foldedRows = new Set();
  let maxLevel = 0, offset = 0;
  tmp.worksheets.forEach((src, si) => {
    const kind = src.name === 'Ingredients' ? 'ing' : (src.name === 'Costing' ? 'cost' : 'steps');
    const own = kind === 'cost' || (kind === 'ing' && d.showWeights);   // sections already built on two columns per recipe keep their columns; the others are merged across a pair
    const mapCol = c => own ? [c, c] : (c === 1 ? [1, 1] : [2 + (c - 2) * per, 2 + (c - 2) * per + per - 1]);
    if(si > 0){ ws.getRow(offset + 1).height = 16; offset += 1; }   // a blank row between the sections
    // cells covered by a merge in the source (the title bar, the note): copied as merges, not paired up below
    const merges = (src.model.merges || []).map(m => { const [a, b] = m.split(':'), pa = /^([A-Z]+)(\d+)$/.exec(a), pb = /^([A-Z]+)(\d+)$/.exec(b); return { c1: colNum(pa[1]), r1: +pa[2], c2: colNum(pb[1]), r2: +pb[2] }; });
    const covered = new Set();
    merges.forEach(m => { for(let r = m.r1; r <= m.r2; r++) for(let c = m.c1; c <= m.c2; c++) covered.add(`${r},${c}`); });
    src.eachRow({ includeEmpty: true }, (row, rn) => {
      const tr = ws.getRow(offset + rn);
      if(row.height) tr.height = row.height;
      if(row.outlineLevel){ tr.outlineLevel = row.outlineLevel; maxLevel = Math.max(maxLevel, row.outlineLevel); }
      if(row.hidden) tr.hidden = true;
      if(row.collapsed){ markFolded(tr); foldedRows.add(tr.number); }
      let stepsLines = 1;
      row.eachCell({ includeEmpty: false }, (cell, cn) => {
        const [c1, c2] = mapCol(cn);
        const tc = tr.getCell(c1);
        tc.value = cell.value;
        tc.style = JSON.parse(JSON.stringify(cell.style || {}));
        for(let c = c1 + 1; c <= c2; c++) tr.getCell(c).style = JSON.parse(JSON.stringify(cell.style || {}));   // the second half of a pair keeps the fill / border
        if(c2 > c1 && !covered.has(`${rn},${cn}`)) ws.mergeCells(offset + rn, c1, offset + rn, c2);
        const plain = typeof cell.value === 'string' ? cell.value : (cell.value && cell.value.richText ? cell.value.richText.map(r => r.text).join('') : '');
        if(kind === 'steps' && per === 2 && cn >= 2 && plain){
          // merged cells do not auto-fit their height: estimate it from the text
          stepsLines = Math.max(stepsLines, plain.split('\n').reduce((s, p) => s + Math.max(1, Math.ceil(p.length / 36)), 0));
        }
      });
      if(kind === 'steps' && per === 2 && stepsLines > 1) tr.height = Math.max(tr.height || 15, stepsLines * 15 + 4);
    });
    merges.forEach(m => {
      const [a] = mapCol(m.c1), [, b] = mapCol(m.c2);
      try{ ws.mergeCells(offset + m.r1, a, offset + m.r2, b); }catch(e){ /* overlapping merge in the source: skip */ }
    });
    offset += src.rowCount;
  });
  clearCollapsedMarks(ws, foldedRows);
  ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  ws.properties.outlineLevelRow = maxLevel;
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', scale: 70 };
  ws.views = [{ state: 'frozen', xSplit: 1, showGridLines: false }];
  return ws;
}

export async function exportCompareToExcel(d){
  if(!window.ExcelJS){
    tell('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const recipes = pickedRecipes(d);
  if(recipes.length < 2){
    tell('Select at least 2 recipes to compare before exporting.');
    return;
  }
  // the sections are built one by one in a scratch workbook, then laid out together on one worksheet
  const tmp = new window.ExcelJS.Workbook();
  buildIngredients(tmp, d, recipes);
  if(d.showCosting !== false) buildCosting(tmp, d, recipes);   // sections hidden with their eye button stay out of the file
  if(d.showSteps !== false) buildSteps(tmp, d, recipes);
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();
  assembleOneSheet(wb, tmp, d, recipes);
  stripNonFinite(wb);

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  // File name: what is being compared + the product name (once, even when the recipes share it --
  // a trailing "(05D)" style suffix is ignored for that) + every compared code in brackets + the
  // download date, e.g. "Compare Trials - AU26-BRE05 Shrimp stick katsu with Tartar Sauce
  // (AU26-BRE05-T01, AU26-BRE05-T07, AU26-BRE05-T08) 2026-10-17.xlsx"
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const names = [...new Set(recipes.map(r => (r.name || '').replace(/\s*\([^()]*\)\s*$/, '').trim()).filter(Boolean))].join(' + ');
  const shortNames = names.length > 90 ? names.slice(0, 87) + '...' : names;
  const codes = [...new Set(recipes.map(r => fullCode(r)).filter(Boolean))].join(', ');
  a.download = datedFileName([d.title, shortNames, codes ? `(${codes})` : '', dateStr].filter(Boolean).join(' ').replace(/\s*—\s*/g, ' - ').replace(/[\\/:*?"<>|]/g, '-') + '.xlsx');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
