// BD Pricing Workspace -- the screen. Pure maths lives in bd-pricing-calc.js
// (unit-tested on its own); this file only collects inputs, shows the
// results, and saves/loads proposals.
//
// Rendering model: renderAll() rebuilds the page (used when the structure
// changes: scenario/mode/recipe/currency switches, extra-cost rows added or
// removed); every plain keystroke only calls refresh(), which rewrites the
// computed cells in place, so typing never loses focus.
import {
  escapeHtml, icon, recipes, recipeDisplayLabel, currentUser, uid, wireModalOverlayClose,
  bdProposalsCol, canAccessBdPricing, formatActivityDateTime, playContentTransition
} from './app.js';
import { doc, setDoc, deleteDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { computeRecipeOverviewData } from './recipes-excel.js';
import { TIER_KEYS, TIER_LABELS, isNum, calcChain, calcReverse } from './bd-pricing-calc.js';
import { askConfirm, tell } from './dialogs.js';

const DRAFT_KEY = 'forge_bdWorkspaceDraft';
const CHANNELS = ['Restaurant', 'Retail / Supermarket', 'Food Service', 'Export', 'Online', 'Other'];
// Drafts and proposals saved while this page was in Thai carry these built-in values: show them in English. Names people typed stay as typed.
const OLD_THAI_VALUES = {
  'ร้านอาหาร': 'Restaurant', 'ค้าปลีก / ซูเปอร์มาร์เก็ต': 'Retail / Supermarket', 'ส่งออก': 'Export', 'ออนไลน์': 'Online', 'อื่นๆ': 'Other',
  'ราคาปกติ': 'Standard price', 'ราคาต่อรอง': 'Negotiated price', 'ยอดสั่งซื้อสูง': 'High volume'
};
function inEnglish(w){
  w.channel = OLD_THAI_VALUES[w.channel] || w.channel;
  w.scenarios.forEach(s => { s.name = OLD_THAI_VALUES[s.name] || s.name; });
  return w;
}
const CURRENCIES = ['THB', 'USD', 'JPY', 'CNY', 'EUR'];
const STEP_OPTIONS = [
  { v: 0.05, l: '0.05' }, { v: 0.01, l: '0.01' }, { v: 0.1, l: '0.10' },
  { v: 0.5, l: '0.50' }, { v: 1, l: '1.00' }, { v: 0, l: 'No rounding' }
];
const TIER_ICONS = { factory: '1', company: '2', customer: '3' };

let ws = null;                 // the workspace being edited
let proposals = [];            // saved proposals (Firestore, live)
let unsubscribeProposals = null;
let currentProposalId = null;  // set once the workspace has been saved / loaded from a saved one
let draftTimer = null;
const bdpCollapsed = new Set();   // which cards (by number) are folded; kept across redraws, starts empty = all open

/* ---------- model ---------- */
function blankScenario(name){
  return {
    id: uid(), name,
    mode: 'cost',              // 'cost' = start from cost, 'target' = start from the target price
    materialOverride: null,    // null = use the recipe's cost; a number = typed by hand
    tiers: [{ o: 30, m: 10, w: null }, { o: 10, m: 10, w: null }, { o: 55, m: 10, w: null }],   // starting values (same as a new recipe's Costing card): expense % / target profit %, per tier, of THAT tier's selling price
    extras: [],                // { id, name, tier, unit: 'amount' | 'percent', value }
    targetPrice: null,
    targetRef: 'customer',     // which price the target means: 'company' (company -> customer) or 'customer' (customer's resale)
    qty: 10000
  };
}
function blankWorkspace(){
  const scenarios = [blankScenario('Standard price'), blankScenario('Negotiated price'), blankScenario('High volume')];
  return {
    customer: '', project: '', recipeId: '', channel: CHANNELS[0],
    currency: 'THB', exchangeRate: null, servingG: null,
    step: 0.05, minMarginPct: 10,
    scenarios, activeScenarioId: scenarios[0].id
  };
}
const clone = o => JSON.parse(JSON.stringify(o));
function activeScenario(){
  return ws.scenarios.find(s => s.id === ws.activeScenarioId) || ws.scenarios[0];
}
function loadDraft(){
  try{
    const raw = localStorage.getItem(DRAFT_KEY);
    if(!raw) return null;
    const d = JSON.parse(raw);
    return (d && Array.isArray(d.scenarios) && d.scenarios.length >= 3) ? d : null;
  }catch(e){ return null; }
}
function saveDraftSoon(){
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    try{ localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...ws, _proposalId: currentProposalId })); }catch(e){ /* storage off -- skip */ }
  }, 400);
}

/* ---------- money / numbers ---------- */
function money(v){
  if(!isNum(v)) return '—';
  const n = v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return ws.currency === 'THB' ? `฿${n}` : `${n} ${ws.currency}`;
}
const pctText = v => isNum(v) ? `${(v * 100).toFixed(1)}%` : '—';
const val = v => (v == null || v === '') ? '' : v;
const stepValue = () => isNum(Number(ws.step)) ? Number(ws.step) : 0.05;
const rateOk = () => ws.currency === 'THB' || (isNum(ws.exchangeRate) && ws.exchangeRate > 0);

// Material cost per serving in the workspace currency, with every reason it
// might be missing or incomplete spelled out (never invented).
function materialInfo(sc){
  const warns = [];
  if(isNum(sc.materialOverride)) return { cost: sc.materialOverride, source: 'manual', warns };
  const recipe = ws.recipeId ? recipes.find(r => r.id === ws.recipeId) : null;
  if(!recipe) return { cost: null, source: 'none', warns };
  const ov = computeRecipeOverviewData(recipe);
  if(!ov.hasCost){
    warns.push('This recipe has no ingredient prices yet, so its cost cannot be calculated');
    return { cost: null, source: 'recipe', warns };
  }
  if(ov.costSuffix === '*') warns.push('Some ingredients have no price yet, so the total cost is incomplete (lower than the real cost)');
  if(!(isNum(ws.servingG) && ws.servingG > 0)){
    return { cost: null, source: 'recipe', warns: [...warns, 'Enter the serving size (g) to calculate the cost per serving'] };
  }
  const thb = (ov.totalCost / ov.totalRecipeWeight) * ws.servingG;
  if(ws.currency !== 'THB'){
    if(!rateOk()) return { cost: null, source: 'recipe', warns: [...warns, 'No exchange rate yet, so the cost cannot be converted to this currency'] };
    return { cost: thb / ws.exchangeRate, source: 'recipe', warns };
  }
  return { cost: thb, source: 'recipe', warns };
}

// Something simply not filled in yet is not a mistake: it is listed quietly, and red is kept for what is wrong.
const blank = v => v == null || v === '';
function notFilledYet(msg, sc){
  if(msg === 'Serving size must be above 0 g') return blank(ws.servingG);
  if(msg === 'No starting cost yet' || msg === 'Fix the tier before this one first') return true;
  if(msg === 'Enter a target price (above 0)') return blank(sc.targetPrice);
  if(msg.includes('needs an exchange rate')) return blank(ws.exchangeRate);
  return false;
}
// Everything that must be fixed before a price can be trusted.
function globalErrors(sc){
  const errs = [];
  if(!(isNum(ws.servingG) && ws.servingG > 0)) errs.push('Serving size must be above 0 g');
  if(!rateOk()) errs.push(`${ws.currency} needs an exchange rate (1 ${ws.currency} = ? THB). Forge does not fill one in`);
  if(sc.qty != null && (!isNum(sc.qty) || sc.qty < 0)) errs.push('Sales volume must be a number of 0 or more');
  if(isNum(sc.materialOverride) && sc.materialOverride < 0) errs.push('Material cost cannot be negative');
  sc.extras.forEach(e => {
    if(e.value != null && e.value !== '' && (!isNum(e.value) || e.value < 0)) errs.push(`Extra cost "${e.name || 'Unnamed'}" must be a number of 0 or more`);
  });
  const seen = new Map();
  sc.extras.forEach(e => {
    const n = (e.name || '').trim().toLowerCase();
    if(!n) return;
    const key = e.tier + '|' + n;
    if(seen.has(key)) errs.push(`Extra cost "${e.name.trim()}" is a duplicate in the ${TIER_LABELS[e.tier]} tier. Remove or merge it so it is not counted twice`);
    seen.set(key, true);
  });
  if(sc.mode === 'target' && !(isNum(sc.targetPrice) && sc.targetPrice > 0)) errs.push('Enter a target price (above 0)');
  return errs;
}
function duplicateAcrossTiers(sc){
  const byName = new Map();
  sc.extras.forEach(e => {
    const n = (e.name || '').trim().toLowerCase();
    if(!n) return;
    if(!byName.has(n)) byName.set(n, new Set());
    byName.get(n).add(e.tier);
  });
  return [...byName.entries()].filter(([, tiers]) => tiers.size > 1).map(([n]) => n);
}

// Full result for one scenario.
function compute(sc){
  const material = materialInfo(sc);
  const errors = globalErrors(sc);
  const chain = calcChain(sc, material.cost, stepValue());
  const out = { sc, material, errors, chain, ok: !errors.length && chain.every(t => t.ok) };
  if(sc.mode === 'target' && isNum(sc.targetPrice) && sc.targetPrice > 0){
    const refIdx = sc.targetRef === 'company' ? 1 : 2;
    out.refIdx = refIdx;
    out.reverse = calcReverse(sc, sc.targetPrice, refIdx, stepValue());
    out.gap = chain[refIdx].ok ? chain[refIdx].price - sc.targetPrice : null;   // > 0: calculated price is above the target
  }
  if(chain[1].ok){
    out.monthlyProfit = isNum(sc.qty) ? Math.round(chain[1].profit * sc.qty) : null;   // full-precision profit x servings, rounded only at the end
    out.marginOk = chain[1].margin * 100 >= ws.minMarginPct - 1e-9;
  }
  return out;
}

/* ---------- page ---------- */
export function mountBdPricingView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('trials-a4-width');
  main.classList.add('main-wide');
  if(!canAccessBdPricing()){
    main.innerHTML = `
      <div class="main-header"><div class="section-title-display">BD Pricing Workspace</div></div>
      <div class="card"><div class="overview-empty">This page is for the Business Development team. Ask an administrator for access</div></div>`;
    return;
  }
  if(!ws){
    const draft = loadDraft();
    if(draft){ currentProposalId = draft._proposalId || null; delete draft._proposalId; ws = inEnglish(draft); }
    else ws = blankWorkspace();
  }
  if(!unsubscribeProposals){
    unsubscribeProposals = onSnapshot(bdProposalsCol, snap => {
      proposals = snap.docs.map(d => d.data());
      const btn = document.getElementById('bdpSavedBtn');
      if(btn) btn.textContent = `Saved proposals (${proposals.length})`;
      if(document.getElementById('bdModalOverlay')?.dataset.view === 'saved') renderSavedModal();
    }, err => console.error('Forge: BD proposals listener error', err));
  }
  renderAll();
  playContentTransition(main);
}

export function resetBdPricingState(){
  if(unsubscribeProposals){ unsubscribeProposals(); unsubscribeProposals = null; }
  proposals = [];
  ws = null;
  currentProposalId = null;
  bdpCollapsed.clear();
}

function fieldNum(path, extra = ''){
  return `<input type="number" step="any" data-bd="${path}" data-type="num" ${extra}>`;
}

function renderAll(){
  const main = document.getElementById('mainArea');
  const sc = activeScenario();
  const recipeOptions = [...recipes].sort((a, b) => recipeDisplayLabel(a).localeCompare(recipeDisplayLabel(b), undefined, { sensitivity: 'base', numeric: true }));
  main.innerHTML = `
    <h1 class="visually-hidden">BD Pricing</h1>
    <div class="bdp-header">
      <div>
        <div class="section-title-display">BD Pricing Workspace</div>
        <div class="bdp-sub">Plan prices and profit for customer proposals</div>
      </div>
      <div class="bdp-header-actions">
        <button type="button" class="btn btn-sm" id="bdpSavedBtn">Saved proposals (${proposals.length})</button>
        <button type="button" class="btn bdp-btn-primary" id="bdpSaveBtn">${icon('save', 16)} Save proposal</button>
      </div>
    </div>
    <div class="bdp-layout">
      <div class="bdp-main">

        <section class="bdp-card">
          <div class="bdp-card-title"><span class="bdp-num">1</span> Opportunity</div>
          <div class="bdp-grid bdp-grid-4">
            <label class="bdp-field"><span>Customer</span><input type="text" data-bd="ws.customer" data-type="text" value="${escapeHtml(ws.customer)}" placeholder="e.g. Customer A"></label>
            <label class="bdp-field"><span>Project name</span><input type="text" data-bd="ws.project" data-type="text" value="${escapeHtml(ws.project)}" placeholder="e.g. New Sauce"></label>
            <label class="bdp-field"><span>Product or recipe</span>
              <select data-bd="ws.recipeId" data-type="recipe">
                <option value="">— No recipe (enter the cost yourself) —</option>
                ${recipeOptions.map(r => `<option value="${escapeHtml(r.id)}" ${r.id === ws.recipeId ? 'selected' : ''}>${escapeHtml(recipeDisplayLabel(r))}</option>`).join('')}
              </select>
            </label>
            <label class="bdp-field"><span>Sales channel</span>
              <select data-bd="ws.channel" data-type="text">
                ${CHANNELS.map(c => `<option ${c === ws.channel ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
            </label>
            <label class="bdp-field"><span>Currency</span>
              <select data-bd="ws.currency" data-type="currency">
                ${CURRENCIES.map(c => `<option ${c === ws.currency ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </label>
            <label class="bdp-field" id="bdpRateField" style="${ws.currency === 'THB' ? 'display:none;' : ''}"><span>Exchange rate (1 ${escapeHtml(ws.currency)} = ? THB)</span>${fieldNum('ws.exchangeRate', `value="${escapeHtml(val(ws.exchangeRate))}" min="0" placeholder="e.g. 36.50"`)}</label>
            <label class="bdp-field"><span>Serving size</span><div class="bdp-unit-input">${fieldNum('ws.servingG', `value="${escapeHtml(val(ws.servingG))}" min="0" placeholder="e.g. 162"`)}<em>g</em></div></label>
            <label class="bdp-field"><span>Expected servings per month <small>(${escapeHtml(sc.name)})</small></span><div class="bdp-unit-input">${fieldNum('sc.qty', `value="${escapeHtml(val(sc.qty))}" min="0" placeholder="e.g. 10,000"`)}<em>/ month</em></div></label>
          </div>
          <div class="bdp-material-row" id="bdpMaterialRow"></div>
        </section>

        <section class="bdp-card">
          <div class="bdp-card-title"><span class="bdp-num">2</span> Pricing method</div>
          <div class="bdp-mode-row">
            <div class="bdp-mode-btns">
              <button type="button" class="bdp-mode-btn ${sc.mode === 'cost' ? 'active' : ''}" data-act="mode" data-mode="cost">Start from cost</button>
              <button type="button" class="bdp-mode-btn ${sc.mode === 'target' ? 'active' : ''}" data-act="mode" data-mode="target">Start from target price</button>
            </div>
            <div class="bdp-target-box" style="${sc.mode === 'target' ? '' : 'display:none;'}">
              <label class="bdp-field"><span>Target price</span><div class="bdp-unit-input">${fieldNum('sc.targetPrice', `value="${escapeHtml(val(sc.targetPrice))}" min="0" placeholder="e.g. 89.00"`)}<em>${ws.currency === 'THB' ? '฿' : escapeHtml(ws.currency)} / Serving</em></div></label>
              <label class="bdp-field"><span>This target price is</span>
                <select data-bd="sc.targetRef" data-type="text-refresh">
                  <option value="company" ${sc.targetRef === 'company' ? 'selected' : ''}>Company's price to the customer</option>
                  <option value="customer" ${sc.targetRef === 'customer' ? 'selected' : ''}>Customer's resale price</option>
                </select>
              </label>
            </div>
          </div>
          <div class="bdp-settings-row">
            <label class="bdp-field"><span>Round selling prices up to the next</span>
              <select data-bd="ws.step" data-type="num-select">
                ${STEP_OPTIONS.map(o => `<option value="${o.v}" ${Number(ws.step) === o.v ? 'selected' : ''}>${o.l}${o.v ? ' ' + ws.currency : ''}</option>`).join('')}
              </select>
            </label>
            <label class="bdp-field"><span>Company minimum margin (% of selling price)</span><div class="bdp-unit-input">${fieldNum('ws.minMarginPct', `value="${escapeHtml(val(ws.minMarginPct))}" min="0" max="99"`)}<em>%</em></div></label>
          </div>
        </section>

        <section class="bdp-card">
          <div class="bdp-card-title"><span class="bdp-num">3</span> Cost and price by tier</div>
          <div class="bdp-table" id="bdpTable">
            <div class="bdp-tr bdp-th">
              <div>Tier</div>
              <div>Starting cost<small>(${ws.currency === 'THB' ? '฿' : escapeHtml(ws.currency)} / Serving and % of selling price)</small></div>
              <div>Extra costs<small>(฿ / Serving)</small></div>
              <div>Expenses<small>(% of selling price)</small></div>
              <div>Target profit<small>(% of selling price)</small></div>
              <div>Selling price<small>(rounded)</small></div>
              <div>Actual expenses<small>(฿ / Serving)</small></div>
              <div>Actual profit<small>(฿ / Serving, %)</small></div>
            </div>
            ${TIER_KEYS.map((key, i) => `
              <div class="bdp-tr" data-tier="${i}">
                <div class="bdp-tier-name" data-label="Tier"><span class="bdp-num bdp-num-sm">${TIER_ICONS[key]}</span> ${TIER_LABELS[key]}</div>
                <div data-label="Starting cost">${i === 0
                  ? fieldNum('material', `id="bdpMaterialInput" aria-label="Material cost, ${TIER_LABELS[key]} tier" min="0"`)
                  : `<div class="bdp-out" id="bdp-base-${i}">—</div>`}
                  <div class="bdp-share" title="${i === 0 ? 'Material cost' : 'Product cost (price of the tier before)'} as a % of this tier's selling price. When filled in, price = cost ÷ this %, and target profit is whatever is left (blank = not used)">
                    ${fieldNum(`sc.tiers.${i}.w`, `aria-label="Cost as % of selling price, ${TIER_LABELS[key]} tier" value="${escapeHtml(val(sc.tiers[i].w))}" min="0" max="99.99" placeholder="% cost"`)}<em>%</em>
                  </div>
                  <small class="bdp-hint" id="bdp-w-${i}"></small></div>
                <div data-label="Extra costs (฿ / Serving)"><div class="bdp-out" id="bdp-fixed-${i}">—</div></div>
                <div data-label="Expenses (% of selling price)">${fieldNum(`sc.tiers.${i}.o`, `aria-label="Expenses %, ${TIER_LABELS[key]} tier" value="${escapeHtml(val(sc.tiers[i].o))}" min="0" max="99"`)}<small class="bdp-hint" id="bdp-oextra-${i}"></small></div>
                <div data-label="Target profit (% of selling price)">${fieldNum(`sc.tiers.${i}.m`, `aria-label="Target profit %, ${TIER_LABELS[key]} tier" value="${escapeHtml(val(sc.tiers[i].m))}" min="0" max="99"`)}<small class="bdp-hint" id="bdp-mnote-${i}"></small></div>
                <div data-label="Selling price"><div class="bdp-out bdp-out-price" id="bdp-price-${i}">—</div><small class="bdp-hint" id="bdp-raw-${i}"></small></div>
                <div data-label="Actual expenses (฿ / Serving)"><div class="bdp-out" id="bdp-exp-${i}">—</div></div>
                <div data-label="Actual profit"><div class="bdp-out" id="bdp-profit-${i}">—</div><small class="bdp-hint" id="bdp-margin-${i}"></small></div>
                <div class="bdp-tr-error" id="bdp-err-${i}"></div>
              </div>`).join('')}
          </div>
          <div class="bdp-extras" id="bdpExtras"></div>
          <div class="bdp-note" id="bdpTableNote"></div>
        </section>

        <section class="bdp-card">
          <div class="bdp-card-title"><span class="bdp-num">4</span> Compare proposals</div>
          <div class="bdp-scenarios" id="bdpScenarios"></div>
        </section>
      </div>

      <aside class="bdp-summary" id="bdpSummary"></aside>
    </div>`;
  wirePage();
  wireCollapsibleCards(main);
  renderExtras();
  refresh();
}

// Click a card's title to fold / unfold it. Nothing is removed from the page, only hidden, so every value still counts in the calculation.
function wireCollapsibleCards(main){
  main.querySelectorAll('.bdp-main > .bdp-card').forEach(card => {
    const title = card.querySelector('.bdp-card-title');
    const key = title.querySelector('.bdp-num')?.textContent.trim() || '';
    title.insertAdjacentHTML('beforeend', `<span class="bdp-card-chevron">${icon('chevron-down', 18)}</span>`);
    title.setAttribute('role', 'button');
    title.setAttribute('tabindex', '0');
    const apply = () => {
      const folded = bdpCollapsed.has(key);
      card.classList.toggle('bdp-collapsed', folded);
      title.setAttribute('aria-expanded', String(!folded));
    };
    const toggle = () => { if(bdpCollapsed.has(key)) bdpCollapsed.delete(key); else bdpCollapsed.add(key); apply(); };
    title.addEventListener('click', toggle);
    title.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggle(); } });
    apply();
  });
}

/* ---------- extra costs ---------- */
function renderExtras(){
  const sc = activeScenario();
  const host = document.getElementById('bdpExtras');
  host.innerHTML = `
    <div class="bdp-extras-head">
      <b>Extra costs</b>
      <button type="button" class="bdp-btn-outline" data-act="add-extra">${icon('plus', 14)} Add cost</button>
    </div>
    ${sc.extras.length ? sc.extras.map((e, i) => `
      <div class="bdp-extra-row" data-extra="${i}">
        <input type="text" aria-label="Cost name" data-bd="sc.extras.${i}.name" data-type="text-refresh-soft" value="${escapeHtml(e.name)}" placeholder="Name, e.g. packaging, transport, selling cost">
        <select data-bd="sc.extras.${i}.tier" data-type="text-refresh" title="This cost is counted in one tier only">
          ${TIER_KEYS.map(k => `<option value="${k}" ${e.tier === k ? 'selected' : ''}>${TIER_LABELS[k]} tier</option>`).join('')}
        </select>
        <select aria-label="Unit of this cost" data-bd="sc.extras.${i}.unit" data-type="text-refresh">
          <option value="amount" ${e.unit === 'amount' ? 'selected' : ''}>${ws.currency === 'THB' ? '฿' : escapeHtml(ws.currency)} / Serving</option>
          <option value="percent" ${e.unit === 'percent' ? 'selected' : ''}>% of selling price</option>
        </select>
        ${fieldNum(`sc.extras.${i}.value`, `aria-label="Amount of this cost" value="${escapeHtml(val(e.value))}" min="0" placeholder="0"`)}
        <button type="button" class="icon-btn" data-act="remove-extra" data-i="${i}" title="Remove this cost">${icon('x', 14)}</button>
      </div>`).join('') : '<div class="bdp-empty">No extra costs yet, e.g. packaging, transport, selling cost (each is counted in one tier only)</div>'}
    <div class="bdp-warn" id="bdpExtrasWarn"></div>`;
  wireInputs(host);
  host.querySelector('[data-act="add-extra"]').addEventListener('click', () => {
    activeScenario().extras.push({ id: uid(), name: '', tier: 'factory', unit: 'amount', value: null });
    saveDraftSoon();
    renderExtras();
    refresh();
    const rows = document.querySelectorAll('.bdp-extra-row input[type="text"]');
    rows[rows.length - 1]?.focus();
  });
  host.querySelectorAll('[data-act="remove-extra"]').forEach(btn => btn.addEventListener('click', () => {
    activeScenario().extras.splice(Number(btn.dataset.i), 1);
    saveDraftSoon();
    renderExtras();
    refresh();
  }));
}

/* ---------- binding ---------- */
function resolve(path){
  const parts = path.split('.');
  let obj = parts[0] === 'sc' ? activeScenario() : ws;
  for(let i = 1; i < parts.length - 1; i++) obj = obj[parts[i]];
  return { obj, key: parts[parts.length - 1] };
}
function wirePage(){
  const main = document.getElementById('mainArea');
  wireInputs(main);
  main.querySelectorAll('[data-act="mode"]').forEach(btn => btn.addEventListener('click', () => {
    activeScenario().mode = btn.dataset.mode;
    saveDraftSoon();
    renderAll();
  }));
  document.getElementById('bdpSaveBtn').addEventListener('click', saveProposal);
  document.getElementById('bdpSavedBtn').addEventListener('click', openSavedModal);
}
function wireInputs(root){
  root.querySelectorAll('[data-bd]').forEach(el => {
    const path = el.dataset.bd;
    const type = el.dataset.type;
    if(path === 'material'){
      el.value = val(activeScenarioMaterialShown());
      el.addEventListener('input', () => {
        const sc = activeScenario();
        sc.materialOverride = el.value === '' ? null : parseFloat(el.value);
        if(sc.materialOverride != null && !isNum(sc.materialOverride)) sc.materialOverride = null;
        saveDraftSoon();
        refresh({ skipMaterialInput: true });
      });
      return;
    }
    const { obj, key } = resolve(path);
    const apply = () => {
      let v;
      if(type === 'num' || type === 'num-select') v = el.value === '' ? null : parseFloat(el.value);
      else v = el.value;
      if(isNum(v) === false && (type === 'num' || type === 'num-select')) v = null;
      obj[key] = v;
    };
    if(type === 'recipe'){
      el.addEventListener('change', () => {
        apply();
        const r = recipes.find(x => x.id === ws.recipeId);
        if(r && isNum(parseFloat(r.servingSizeG)) && !(isNum(ws.servingG) && ws.servingG > 0)) ws.servingG = parseFloat(r.servingSizeG);
        ws.scenarios.forEach(s => { s.materialOverride = null; });
        saveDraftSoon();
        renderAll();
      });
    }else if(type === 'currency'){
      el.addEventListener('change', () => { apply(); saveDraftSoon(); renderAll(); });
    }else if(type === 'text-refresh'){
      el.addEventListener('change', () => { apply(); saveDraftSoon(); renderExtras(); refresh(); });
    }else if(type === 'num-select'){
      el.addEventListener('change', () => { apply(); saveDraftSoon(); refresh(); });
    }else{
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
        apply();
        saveDraftSoon();
        refresh();
      });
    }
  });
}
function activeScenarioMaterialShown(){
  const sc = activeScenario();
  if(isNum(sc.materialOverride)) return sc.materialOverride;
  const info = materialInfo(sc);
  return info.cost != null ? +info.cost.toFixed(4) : null;
}

/* ---------- computed cells ---------- */
function setText(id, text, title){
  const el = document.getElementById(id);
  if(!el) return;
  el.textContent = text;
  if(title != null) el.title = title;
}
function refresh(opts = {}){
  const sc = activeScenario();
  const res = compute(sc);
  const matInput = document.getElementById('bdpMaterialInput');
  if(matInput && !opts.skipMaterialInput && document.activeElement !== matInput){
    matInput.value = val(activeScenarioMaterialShown());
  }
  const rateField = document.getElementById('bdpRateField');
  if(rateField) rateField.style.display = ws.currency === 'THB' ? 'none' : '';

  // material source line
  const matRow = document.getElementById('bdpMaterialRow');
  if(matRow){
    const recipe = ws.recipeId ? recipes.find(r => r.id === ws.recipeId) : null;
    const src = res.material.source;
    matRow.innerHTML = `
      <span class="bdp-badge ${src === 'recipe' ? 'bdp-badge-auto' : 'bdp-badge-manual'}">${src === 'recipe' ? 'Calculated from the recipe' : src === 'manual' ? 'Entered by hand' : 'Entered by hand (no recipe linked)'}</span>
      <span>Material cost / Serving: <b>${res.material.cost != null ? money(res.material.cost) : '—'}</b></span>
      ${recipe && src === 'manual' ? '<button type="button" class="bdp-link" data-act="use-auto">Use the recipe cost</button>' : ''}
      ${recipe && src !== 'manual' ? '<span class="bdp-muted">To enter it by hand, edit the cost box in section 3</span>' : ''}
      ${res.material.warns.map(w => `<span class="bdp-warn-inline">${icon('alert-triangle', 14)} ${escapeHtml(w)}</span>`).join('')}`;
    matRow.querySelector('[data-act="use-auto"]')?.addEventListener('click', () => {
      sc.materialOverride = null;
      saveDraftSoon();
      refresh();
    });
  }

  // table
  res.chain.forEach((t, i) => {
    const base = i === 0 ? null : (t.ok ? t.base : (res.chain[i - 1].ok ? res.chain[i - 1].price : null));
    if(i > 0) setText(`bdp-base-${i}`, base != null ? money(base) : '—');
    setText(`bdp-fixed-${i}`, money(t.fixedExtra));
    setText(`bdp-oextra-${i}`, t.oExtraPct ? `Total ${+(t.oBasePct + t.oExtraPct).toFixed(2)}% (including ${+t.oExtraPct.toFixed(2)}% extra costs)` : '');
    setText(`bdp-price-${i}`, t.ok ? money(t.price) : '—');
    setText(`bdp-raw-${i}`, t.ok ? `Before rounding ${money(t.raw)}` : '');
    setText(`bdp-exp-${i}`, t.ok ? money(t.expenses) : '—');
    setText(`bdp-profit-${i}`, t.ok ? money(t.profit) : '—');
    setText(`bdp-margin-${i}`, t.ok ? `${pctText(t.margin)} (target ${t.mPct}%)` : '');
    const wSet = isNum(sc.tiers[i].w);
    const mInput = document.querySelector(`[data-bd="sc.tiers.${i}.m"]`);
    if(mInput) mInput.disabled = wSet;
    setText(`bdp-mnote-${i}`, wSet ? (t.ok ? `From the cost share: ${+t.mPct.toFixed(2)}%` : 'Uses the cost share % instead') : '');
    setText(`bdp-w-${i}`, wSet && t.ok ? `After rounding ${+(t.baseShare * 100).toFixed(2)}%` : '');
    const err = document.getElementById(`bdp-err-${i}`);
    const waiting = !t.ok && res.chain.slice(0, i + 1).every(x => x.ok || x.errors.every(m => notFilledYet(m, sc)));
    if(err){
      err.textContent = t.ok ? '' : t.errors.map(m => waiting && m === 'Fix the tier before this one first' ? 'Waiting for the tier above' : m).join(' • ');
      err.style.display = t.ok ? 'none' : '';
    }
    const row = document.querySelector(`.bdp-tr[data-tier="${i}"]`);
    row?.classList.toggle('bdp-tr-bad', !t.ok && !waiting);
    row?.classList.toggle('bdp-tr-wait', waiting);
  });
  const dupAcross = duplicateAcrossTiers(sc);
  setText('bdpExtrasWarn', res.errors.some(e => e.includes('is a duplicate')) ? '' : (dupAcross.length ? `"${dupAcross.join('", "')}" appears in more than one tier. Check that it is not counted twice by mistake` : ''));
  const warnEl = document.getElementById('bdpExtrasWarn');
  if(warnEl) warnEl.style.display = warnEl.textContent ? '' : 'none';
  setText('bdpTableNote', `Expenses and profit are % of selling price • ${stepValue() > 0 ? `Rounded up to the next ${stepValue().toFixed(2)} ${ws.currency}` : 'No rounding'} • Each tier's rounded price is the next tier's cost`);

  renderScenarioCards();
  renderSummary(res);
  const ov = document.getElementById('bdModalOverlay');
  if(ov?.classList.contains('open')){
    if(ov.dataset.view === 'compare') renderCompareModal();
    else if(ov.dataset.view === 'detail') renderDetailModal();
  }
}

/* ---------- scenarios (section 4) ---------- */
function renderScenarioCards(){
  const host = document.getElementById('bdpScenarios');
  if(!host) return;
  const icons = ['file-text', 'tag', 'bar-chart-2'];
  host.innerHTML = ws.scenarios.map((s, i) => {
    const r = compute(s);
    const active = s.id === ws.activeScenarioId;
    return `
      <div class="bdp-scn ${active ? 'active' : ''}" data-scn="${escapeHtml(s.id)}" tabindex="0" role="group" aria-label="${escapeHtml('Proposal ' + s.name + (active ? ', in use' : ', press Enter to use it'))}">
        <label class="bdp-scn-top">
          <span class="bdp-scn-icon">${icon(icons[i] || 'file-text', 18)}</span>
          <input type="text" aria-label="Proposal name" class="bdp-scn-name" data-bd="ws.scenarios.${i}.name" data-type="text-scn" value="${escapeHtml(s.name)}">
          <input type="radio" name="bdpScenario" value="${escapeHtml(s.id)}" ${active ? 'checked' : ''} title="Edit this scenario">
        </label>
        <div class="bdp-scn-metrics">
          <div><span>Offer price</span><b>${r.chain[1].ok ? money(r.chain[1].price) : '—'}</b></div>
          <div><span>Profit / month</span><b>${r.monthlyProfit != null ? money(r.monthlyProfit) : '—'}</b></div>
        </div>
      </div>`;
  }).join('') + `
    <div class="bdp-scn-copy">
      <button type="button" class="bdp-link" data-act="copy-scenario">Copy the cost and price settings of "${escapeHtml(activeScenario().name)}" to all other scenarios</button>
      <span class="bdp-muted">(names and sales volumes are not copied; each scenario can still be changed on its own)</span>
    </div>`;
  host.querySelector('[data-act="copy-scenario"]').addEventListener('click', async () => {
    const src = activeScenario();
    if(!await askConfirm(`Replace the settings of all other scenarios with those of "${src.name}"? (pricing method, material cost, expenses and profit by tier, extra costs and target price)`, { title: 'Copy to all scenarios?', ok: 'Replace', danger: true })) return;
    ws.scenarios.forEach(s => {
      if(s.id === src.id) return;
      s.mode = src.mode;
      s.materialOverride = src.materialOverride;
      s.tiers = clone(src.tiers);
      s.extras = clone(src.extras).map(e => ({ ...e, id: uid() }));
      s.targetPrice = src.targetPrice;
      s.targetRef = src.targetRef;
    });
    saveDraftSoon();
    refresh();
  });
  host.querySelectorAll('input[type="radio"]').forEach(rb => rb.addEventListener('change', () => {
    ws.activeScenarioId = rb.value;
    saveDraftSoon();
    renderAll();
  }));
  host.querySelectorAll('.bdp-scn').forEach(card => card.addEventListener('click', e => {
    if(e.target.closest('input')) return;
    if(card.dataset.scn === ws.activeScenarioId) return;
    ws.activeScenarioId = card.dataset.scn;
    saveDraftSoon();
    renderAll();
  }));
  host.querySelectorAll('.bdp-scn').forEach(card => card.addEventListener('keydown', e => {
    if(e.target !== card || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    const id = card.dataset.scn;
    card.click();
    document.querySelector(`.bdp-scn[data-scn="${CSS.escape(id)}"]`)?.focus();   // the cards were redrawn
  }));
  host.querySelectorAll('.bdp-scn-name').forEach(inp => inp.addEventListener('input', () => {
    const { obj, key } = resolve(inp.dataset.bd);
    obj[key] = inp.value;
    saveDraftSoon();
  }));
}

/* ---------- summary panel ---------- */
function renderSummary(res){
  const sc = res.sc;
  const host = document.getElementById('bdpSummary');
  if(!host) return;
  const [f, c, u] = res.chain;
  let body;
  if(!res.ok){
    const failed = res.chain.filter(t => !t.ok);
    const waiting = [...res.errors, ...failed.flatMap(t => t.errors)].every(m => notFilledYet(m, sc));
    const msgs = [...res.errors, ...failed.flatMap(t => t.errors.filter(e => !(waiting && e === 'Fix the tier before this one first')).map(e => `${TIER_LABELS[t.key]}: ${e}`))];
    body = `
      <div class="bdp-sum-error${waiting ? ' bdp-sum-wait' : ''}">
        <div class="bdp-sum-error-title">${waiting ? 'Fill these in to see the price' : `${icon('alert-triangle', 18)} The price cannot be calculated yet`}</div>
        <ul>${[...new Set(msgs)].map(m => `<li>${escapeHtml(m)}</li>`).join('')}</ul>
      </div>`;
  }else{
    const targetBlock = (sc.mode === 'target' && res.gap != null) ? renderTargetBlock(res) : '';
    body = `
      <div class="bdp-sum-card">
        <div class="bdp-sum-label">Company offer price / Serving</div>
        <div class="bdp-sum-big">${money(c.price)}</div>
        <div class="bdp-sum-sub">Resale price (customer) / Serving <b>${money(u.price)}</b></div>
      </div>
      <div class="bdp-sum-card">
        <div class="bdp-sum-label">Company actual profit</div>
        <div class="bdp-sum-row">
          <div><span class="bdp-sum-profit">${money(c.profit)}</span> <span class="bdp-sum-unit">/ Serving</span></div>
          <div class="bdp-sum-pct ${res.marginOk ? '' : 'bad'}">${pctText(c.margin)}<small>actual margin</small></div>
        </div>
        <div class="bdp-sum-sub">Target ${c.mPct}% • Minimum ${ws.minMarginPct}%</div>
        <div class="bdp-pill ${res.marginOk ? 'ok' : 'bad'}">${res.marginOk ? '✓ Meets the minimum margin' : '✕ Below the minimum margin'}</div>
      </div>
      <div class="bdp-sum-card">
        <div class="bdp-sum-label">Estimated profit per month${isNum(sc.qty) ? ` (from ${Number(sc.qty).toLocaleString('en-US')} servings)` : ''}</div>
        <div class="bdp-sum-profit">${res.monthlyProfit != null ? money(res.monthlyProfit) : '—'}</div>
      </div>
      ${targetBlock}`;
  }
  host.innerHTML = `
    <div class="bdp-sum-title">Proposal summary <small>${escapeHtml(sc.name)}</small></div>
    ${body}
    <div class="bdp-sum-actions">
      <button type="button" class="bdp-btn-outline bdp-wide" id="bdpCompareBtn">${icon('file-text', 16)} Compare proposals</button>
      <button type="button" class="bdp-btn-outline bdp-wide" id="bdpDetailBtn">${icon('list', 16)} See the calculation</button>
    </div>`;
  document.getElementById('bdpCompareBtn').addEventListener('click', openCompareModal);
  document.getElementById('bdpDetailBtn').addEventListener('click', openDetailModal);
  host.querySelector('[data-act="toggle-budget"]')?.addEventListener('click', e => {
    host.querySelector('.bdp-budget')?.classList.toggle('open');
    e.currentTarget.classList.toggle('open');
  });
}

function renderTargetBlock(res){
  const sc = res.sc;
  const refLabel = sc.targetRef === 'company' ? 'Company\'s price to the customer' : 'Customer\'s resale price';
  const calcRef = res.chain[res.refIdx].price;
  const over = res.gap > 1e-9;
  const mat = res.material.cost;
  const rev = res.reverse;
  const matBudget = rev[0] && rev[0].ok ? rev[0].maxBase : null;
  let advice;
  if(matBudget == null){
    advice = `<div class="bdp-advice bad">This target price leaves no room for the material cost: the tiers' expenses, profit and extra costs use all of it. Lower the expenses or profit of a tier, or raise the target price</div>`;
  }else if(mat != null && mat > matBudget + 1e-9){
    advice = `<div class="bdp-advice bad">Material cost must come down by <b>${money(mat - matBudget)}</b> / Serving (from ${money(mat)} to <b>${money(matBudget)}</b> or less), or change the expenses and profit by tier in section 3</div>`;
  }else if(mat != null){
    advice = `<div class="bdp-advice ok">Material cost is within budget, with <b>${money(matBudget - mat)}</b> / Serving to spare (maximum ${money(matBudget)})</div>`;
  }else{
    advice = `<div class="bdp-advice">Highest material cost this price can carry: <b>${money(matBudget)}</b> / Serving</div>`;
  }
  const rows = [];
  for(let i = res.refIdx; i >= 0; i--){
    const b = rev[i];
    const actualBase = res.chain[i].ok ? res.chain[i].base : null;
    const diff = (b && b.ok && actualBase != null) ? actualBase - b.maxBase : null;
    rows.push(`<tr>
      <td>${TIER_LABELS[TIER_KEYS[i]]}</td>
      <td>${b && b.priceBudget != null ? money(b.priceBudget) : '—'}</td>
      <td>${b && b.ok ? money(b.maxBase) : 'Not possible'}</td>
      <td>${actualBase != null ? money(actualBase) : '—'}</td>
      <td class="${diff != null && diff > 1e-9 ? 'bad' : 'ok'}">${diff == null ? '—' : (diff > 1e-9 ? '+' + money(diff) + ' over' : money(-diff) + ' left')}</td>
    </tr>`);
  }
  return `
    <div class="bdp-target-card ${over ? 'over' : 'under'}">
      <div class="bdp-target-title">${over ? icon('alert-triangle', 20) + ' Above the target price' : '✓ Within the target price'}
        <b>${over ? money(res.gap) : money(-res.gap)}</b> <small>/ Serving${over ? '' : ' (below target)'}</small></div>
      <div class="bdp-target-cmp">
        <div><span>${escapeHtml(refLabel)} (calculated)</span><b>${money(calcRef)}</b></div>
        <div><span>Target price (${sc.targetRef === 'company' ? 'company → customer' : 'customer → end buyer'})</span><b>${money(sc.targetPrice)}</b></div>
      </div>
      ${advice}
    </div>
    <button type="button" class="bdp-tip" data-act="toggle-budget">${icon('lightbulb', 18)} <span>Try changing the cost or profit by tier</span><em>${icon('chevron-down', 16)}</em></button>
    <div class="bdp-budget">
      <div class="bdp-budget-note">Highest starting cost = price × (1 − expenses % − profit %) − extra costs. Prices between tiers are rounded down, and the material budget is rounded down to 0.01, so profit does not fall below its target</div>
      <table class="bdp-budget-table">
        <thead><tr><th>Tier</th><th>Highest price</th><th>Highest starting cost</th><th>Actual cost</th><th>Difference</th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    </div>`;
}

/* ---------- modals ---------- */
function ensureModalWired(){
  const ov = document.getElementById('bdModalOverlay');
  if(ov.dataset.wired) return ov;
  ov.dataset.wired = '1';
  const close = () => { ov.classList.remove('open'); ov.dataset.view = ''; };
  document.getElementById('btnCloseBdModal').addEventListener('click', close);
  wireModalOverlayClose('bdModalOverlay', close);
  return ov;
}
function openModal(view, title){
  const ov = ensureModalWired();
  ov.dataset.view = view;
  document.getElementById('bdModalTitle').textContent = title;
  ov.classList.add('open');
}
function openCompareModal(){ openModal('compare', 'Compare proposals'); renderCompareModal(); }
function openDetailModal(){ openModal('detail', 'Calculation details'); renderDetailModal(); }
function openSavedModal(){ openModal('saved', 'Saved proposals'); renderSavedModal(); }

function renderCompareModal(){
  const results = ws.scenarios.map(s => compute(s));
  const best = results.reduce((b, r, i) => (r.monthlyProfit != null && (b < 0 || r.monthlyProfit > results[b].monthlyProfit)) ? i : b, -1);
  const row = (label, fn) => `<tr><th>${label}</th>${results.map((r, i) => `<td class="${i === best && label === 'Total profit / month' ? 'best' : ''}">${fn(r)}</td>`).join('')}</tr>`;
  document.getElementById('bdModalBody').innerHTML = `
    <div class="bdp-compare-wrap"><table class="bdp-compare">
      <thead><tr><th></th>${results.map(r => `<th>${escapeHtml(r.sc.name)}${r.sc.id === ws.activeScenarioId ? ' <small>(editing)</small>' : ''}</th>`).join('')}</tr></thead>
      <tbody>
        ${row('Pricing method', r => r.sc.mode === 'target' ? `Start from target price ${isNum(r.sc.targetPrice) ? money(r.sc.targetPrice) : '—'}` : 'Start from cost')}
        ${row('Material cost / Serving', r => r.material.cost != null ? money(r.material.cost) : '—')}
        ${row('Offer price (company)', r => r.chain[1].ok ? money(r.chain[1].price) : '—')}
        ${row('Resale price (customer)', r => r.chain[2].ok ? money(r.chain[2].price) : '—')}
        ${row('Profit per unit (company)', r => r.chain[1].ok ? money(r.chain[1].profit) : '—')}
        ${row('Actual margin', r => r.chain[1].ok ? pctText(r.chain[1].margin) : '—')}
        ${row('Volume / month', r => isNum(r.sc.qty) ? Number(r.sc.qty).toLocaleString('en-US') + ' servings' : '—')}
        ${row('Total profit / month', r => r.monthlyProfit != null ? money(r.monthlyProfit) : '—')}
        ${row('Against target price', r => r.gap == null ? '—' : (r.gap > 1e-9 ? `<span class="bad">Above by ${money(r.gap)}</span>` : `<span class="ok">Within target (${money(-r.gap)} below)</span>`))}
        ${row('Minimum margin', r => r.monthlyProfit == null ? '—' : (r.marginOk ? '<span class="ok">Met</span>' : '<span class="bad">Not met</span>'))}
      </tbody>
    </table></div>
    <div class="bdp-note">Each scenario has its own price, volume and cost settings. A higher volume does not lower the unit cost by itself: for a volume discount, change the cost or expenses of that scenario</div>`;
}

function renderDetailModal(){
  const sc = activeScenario();
  const res = compute(sc);
  const step = stepValue();
  const parts = [];
  parts.push(`<div class="bdp-note">Scenario: <b>${escapeHtml(sc.name)}</b> • Currency ${ws.currency} • ${step > 0 ? `Rounded up to the next ${step}` : 'No rounding'} • Material cost ${res.material.cost != null ? money(res.material.cost) : '—'}</div>`);
  if(res.errors.length) parts.push(`<div class="bdp-sum-error${res.errors.every(m => notFilledYet(m, sc)) ? ' bdp-sum-wait' : ''}"><ul>${res.errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul></div>`);
  res.chain.forEach((t, i) => {
    const name = TIER_LABELS[TIER_KEYS[i]];
    if(!t.ok){
      parts.push(`<div class="bdp-detail"><h4>${i + 1}. ${name}</h4><div class="bdp-sum-error${t.errors.every(m => notFilledYet(m, sc)) ? ' bdp-sum-wait' : ''}"><ul>${t.errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul></div></div>`);
      return;
    }
    const o = t.oPct, m = t.mPct;
    parts.push(`
      <div class="bdp-detail">
        <h4>${i + 1}. ${name}</h4>
        <table class="bdp-budget-table"><tbody>
          <tr><th>C Starting cost</th><td>${money(t.base)}${i > 0 ? ` <small>(= ${TIER_LABELS[TIER_KEYS[i - 1]]} selling price)</small>` : ''}</td></tr>
          <tr><th>F Extra costs (amount)</th><td>${money(t.fixed)}</td></tr>
          <tr><th>o Expenses, % of selling price</th><td>${+o.toFixed(4)}%${t.oExtraPct ? ` (base ${t.oBasePct}% + extra costs ${+t.oExtraPct.toFixed(4)}%)` : ''}</td></tr>
          ${t.wPct != null ? `<tr><th>w Cost as % of selling price (entered by hand)</th><td>${t.wPct}% → price = C ÷ w</td></tr>` : ''}
          <tr><th>m Target profit, % of selling price</th><td>${+(+m).toFixed(4)}%${t.derivedM ? ' <small>(calculated: m = 1 − o − w × (C + F) ÷ C)</small>' : ''}</td></tr>
          <tr><th>Selling price before rounding = (C + F) ÷ (1 − o − m)</th><td>(${t.base.toFixed(4)} + ${t.fixed.toFixed(4)}) ÷ (1 − ${(o / 100).toFixed(4)} − ${(m / 100).toFixed(4)}) = <b>${t.raw.toFixed(6)}</b></td></tr>
          <tr><th>Selling price after rounding</th><td><b>${money(t.price)}</b></td></tr>
          <tr><th>Actual expenses = F + price × o</th><td>${t.fixed.toFixed(4)} + ${t.price.toFixed(2)} × ${(o / 100).toFixed(4)} = ${money(t.expenses)}</td></tr>
          <tr><th>Actual profit = price − C − F − price × o</th><td>${money(t.profit)} <small>(target before rounding ${money(t.raw * m / 100)})</small></td></tr>
          <tr><th>Actual margin = actual profit ÷ price</th><td>${pctText(t.margin)} <small>(target ${m}%)</small></td></tr>
        </tbody></table>
      </div>`);
  });
  if(res.monthlyProfit != null){
    parts.push(`<div class="bdp-note">Profit per month = company actual profit per serving (not rounded first: ${res.chain[1].profit.toFixed(6)}) × ${Number(sc.qty).toLocaleString('en-US')} servings = <b>${money(res.monthlyProfit)}</b> (rounded to a whole number for display only)</div>`);
  }
  document.getElementById('bdModalBody').innerHTML = parts.join('');
}

function renderSavedModal(){
  const sorted = [...proposals].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  document.getElementById('bdModalBody').innerHTML = sorted.length ? `
    <div class="bdp-saved-list">${sorted.map(p => `
      <div class="bdp-saved-row ${p.id === currentProposalId ? 'current' : ''}">
        <div class="bdp-saved-main">
          <b>${escapeHtml(p.name || 'Unnamed')}</b>
          <small>${escapeHtml([p.customer, p.project].filter(Boolean).join(' · '))}</small>
          <small>Last edited by ${escapeHtml(p.updatedBy || p.createdBy || '-')} · ${p.updatedAt ? escapeHtml(formatActivityDateTime(p.updatedAt)) : ''}</small>
        </div>
        <button type="button" class="btn btn-sm" data-act="open-saved" data-id="${escapeHtml(p.id)}">Open</button>
        <button type="button" class="btn btn-sm btn-danger" data-act="delete-saved" data-id="${escapeHtml(p.id)}">Delete</button>
      </div>`).join('')}</div>` : '<div class="overview-empty">No saved proposals yet. Press "Save proposal" to keep this one</div>';
  document.querySelectorAll('#bdModalBody [data-act="open-saved"]').forEach(btn => btn.addEventListener('click', async () => {
    const p = proposals.find(x => x.id === btn.dataset.id);
    if(!p) return;
    if(!await askConfirm('Open this proposal? It replaces what is on the page now', { title: 'Open this proposal?', ok: 'Open' })) return;
    ws = inEnglish(clone(p.ws));
    currentProposalId = p.id;
    saveDraftSoon();
    document.getElementById('bdModalOverlay').classList.remove('open');
    document.getElementById('bdModalOverlay').dataset.view = '';
    renderAll();
  }));
  document.querySelectorAll('#bdModalBody [data-act="delete-saved"]').forEach(btn => btn.addEventListener('click', async () => {
    const p = proposals.find(x => x.id === btn.dataset.id);
    if(!p || !await askConfirm(`Delete the proposal "${p.name || 'Unnamed'}"? This cannot be undone`, { title: 'Delete proposal?', ok: 'Delete', danger: true })) return;
    deleteDoc(doc(bdProposalsCol, p.id)).catch(err => tell('Could not delete: ' + err.message));
    if(currentProposalId === p.id) currentProposalId = null;
  }));
}

/* ---------- save ---------- */
async function saveProposal(){
  const btn = document.getElementById('bdpSaveBtn');
  const name = [ws.customer, ws.project].map(s => (s || '').trim()).filter(Boolean).join(' – ');
  if(!name){ tell('Enter a customer or project name before saving. It becomes the name of the proposal'); return; }
  const existing = proposals.find(p => p.id === currentProposalId);
  const id = existing ? existing.id : uid();
  const now = Date.now();
  const payload = {
    id, name, customer: ws.customer || '', project: ws.project || '',
    ws: clone(ws),
    createdBy: existing?.createdBy || currentUser?.email || '', createdAt: existing?.createdAt || now,
    updatedBy: currentUser?.email || '', updatedAt: now
  };
  btn.disabled = true;
  try{
    await setDoc(doc(bdProposalsCol, id), payload);
    currentProposalId = id;
    saveDraftSoon();
    btn.innerHTML = `${icon('check', 16)} Saved`;
  }catch(err){
    tell('Could not save: ' + err.message + '\n(check that this account has BD Pricing access)');
    btn.innerHTML = `${icon('save', 16)} Save proposal`;
    btn.disabled = false;
    return;
  }
  setTimeout(() => { if(document.getElementById('bdpSaveBtn') === btn){ btn.innerHTML = `${icon('save', 16)} Save proposal`; btn.disabled = false; } }, 1800);
}
