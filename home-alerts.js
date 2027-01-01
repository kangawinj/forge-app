// Home page reminders worked out from data Forge already has. Drawn into #homeFollowUp and #homeAlerts, and drawn again on their own when
// that data arrives or changes (the rest of the Home page is left alone).
import {
  escapeHtml, icon, currentUser, hasModuleAccess, sampleSubmissionsCol, bangkokTodayStr,
  setMainFeatureView, renderMain, renderSidebar, ingredientMaster, findMaterialByLabel, materialLabel, openMaterialDetail,
  computeIngredientCost
} from './app.js';
import { recipes } from './recipes.js';
import { recipeDisplayLabel, collectIngredientsWithPrepareWeight, factoryPriceFromShares, overheadPctFromMultiplier } from './recipes-data.js';
import { openRecipeFromDashboard } from './app-dashboard.js';
import { dataGapCardHtml } from './data-check.js';
import { inScopeSubmission } from './home-layout.js';
import { setDoc, doc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { submissions, showSubmission } from './sampleSubmissions.js';
import { askConfirm, tell } from './dialogs.js';

export const FOLLOW_UP_AFTER_DAYS = 7;     // remind once this many days have passed since the samples were presented
export const FOLLOW_UP_MAX_DAYS = 180;     // older than this is history, not a reminder
const SHOWN = 6;
let showAllFollowUps = false;

const DATE = /^\d{4}-\d{2}-\d{2}/;
const dmy = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// Submissions whose samples went out a while ago with nothing from the customer written down: no comment on any sample
// and not marked as followed up. Counted from Present. Date, or from Expected receipt when that is empty.
export function followUpDue(list, today){
  return (list || []).map(s => {
    const since = String(s.presentDate || s.expectedReceipt || '');
    if(!DATE.test(since) || s.followUpDoneAt || !(s.samples || []).length) return null;
    const days = Math.round((Date.parse(today) - Date.parse(since.slice(0, 10))) / 86400000);
    if(days < FOLLOW_UP_AFTER_DAYS || days > FOLLOW_UP_MAX_DAYS) return null;
    if(s.samples.some(r => [r.customerComment, r.feedback, r.decision].some(v => String(v || '').trim()))) return null;
    return { s, since: since.slice(0, 10), days, presented: !!s.presentDate };
  }).filter(Boolean).sort((a, b) => a.days - b.days);
}

export function followUpCardHtml(){
  if(!hasModuleAccess('sampleSubmissions')) return '';
  const due = followUpDue(submissions.filter(inScopeSubmission), bangkokTodayStr());
  if(!due.length) return '';
  const rows = (showAllFollowUps ? due : due.slice(0, SHOWN)).map(({ s, since, days, presented }) => `
    <div class="ha-row">
      <div class="ha-what">
        <div class="ha-title">${escapeHtml(s.customer || 'No customer')} <span class="ha-dim">${escapeHtml(s.formNo || '')}</span></div>
        <div class="ha-dim">${presented ? 'Presented' : 'Expected'} ${dmy(since)} · <b>${days} days ago</b> · ${s.samples.length} sample${s.samples.length === 1 ? '' : 's'}</div>
      </div>
      <button type="button" class="btn btn-sm" data-ha-open-submission="${escapeHtml(s.id)}">Open</button>
      <button type="button" class="btn btn-sm" data-ha-followed="${escapeHtml(s.id)}" title="Stop reminding about this one">${icon('check', 12)} Followed up</button>
    </div>`).join('');
  return `
    <div class="dash-card ha-card">
      <div class="dash-card-title">Sample follow-up <span class="ha-count">${due.length}</span></div>
      <div class="ha-note">Presented ${FOLLOW_UP_AFTER_DAYS} days ago or more, with no customer comment written in.</div>
      ${rows}
      ${due.length > SHOWN ? `<button type="button" class="btn btn-sm" data-ha-all>${showAllFollowUps ? 'Show fewer' : `Show all ${due.length}`}</button>` : ''}
    </div>`;
}

export const PRICE_WINDOW_DAYS = 30;
const RECIPES_SHOWN = 4;
const openPriceRows = new Set();     // ingredients whose whole recipe list is showing

// Ingredients whose Price/kg moved in the last weeks: what it was before the first of those changes, and what it is now
export function priceChanges(materials, now){
  return (materials || []).map(m => {
    const recent = (m.priceHistory || []).filter(h => now - h.at <= PRICE_WINDOW_DAYS * 86400000).sort((a, b) => a.at - b.at);
    if(!recent.length) return null;
    const from = parseFloat(recent[0].from), to = parseFloat(m.price);
    if(!isFinite(from) || !isFinite(to) || from === to) return null;
    return { m, from, to, at: recent[recent.length - 1].at };
  }).filter(Boolean).sort((a, b) => b.at - a.at);
}

const materialOf = ing => (ing.materialId ? ingredientMaster.find(x => x.id === ing.materialId) : null) || findMaterialByLabel(ing.name || '');

// Cost of a recipe per kg with the changed ingredient at its old and at its new price, the same sums as Recipe Overview.
// null when the recipe does not use the ingredient.
export function recipeImpact(r, change){
  const lines = (r.parts || []).flatMap(part => collectIngredientsWithPrepareWeight(part));
  let weight = 0, before = 0, after = 0, uses = false, partial = false;
  lines.forEach(({ ing, prepareWt }) => {
    if(!(ing.name || '').trim()) return;
    weight += parseFloat(ing.weight) || 0;
    const m = materialOf(ing);
    const mine = !!m && m.id === change.m.id;
    const price = m && m.price !== '' && m.price != null ? parseFloat(m.price) : null;
    const costNow = computeIngredientCost(prepareWt, price);
    const costThen = mine ? computeIngredientCost(prepareWt, change.from) : costNow;
    if(mine && prepareWt > 0) uses = true;
    if(costNow == null) partial = true;
    after += costNow || 0;
    before += costThen || 0;
  });
  if(!uses || !(weight > 0)) return null;
  const perKg = v => v / weight * 1000;
  // Factory selling price of one serving, when the recipe has an Amount per Serving (rounded up to 0.05 as on the recipe)
  const serving = parseFloat(r.servingSizeG) || 0;
  const overhead = parseFloat(overheadPctFromMultiplier(r.overheadMultiplier));
  const margin = parseFloat(r.factoryMarginMin);
  const factory = total => {
    if(!(serving > 0)) return null;
    const v = factoryPriceFromShares(total / weight * serving, isFinite(overhead) ? overhead : null, isFinite(margin) ? margin : 0);
    return v == null ? null : Math.ceil(v / 0.05) * 0.05;
  };
  return { r, before: perKg(before), after: perKg(after), factoryBefore: factory(before), factoryAfter: factory(after), partial };
}

const baht = v => '฿' + v.toFixed(2);
const percent = (from, to) => from > 0 ? `${to >= from ? '+' : ''}${((to - from) / from * 100).toFixed(1)}%` : '';

function priceCardHtml(){
  if(!hasModuleAccess('materials')) return '';
  const changes = priceChanges(ingredientMaster, Date.now());
  if(!changes.length) return '';
  const rows = changes.map(c => {
    const hits = hasModuleAccess('recipes')
      ? recipes.map(r => recipeImpact(r, c)).filter(Boolean).sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before)) : [];
    const all = openPriceRows.has(c.m.id);
    const d = new Date(c.at);
    const date = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    return `
    <div class="ha-price">
      <div class="ha-row ha-head">
        <div class="ha-what">
          <div class="ha-title">${escapeHtml(materialLabel(c.m))}</div>
          <div class="ha-dim">${baht(c.from)} → <b class="${c.to > c.from ? 'ha-up' : 'ha-down'}">${baht(c.to)} per kg (${percent(c.from, c.to)})</b> · changed ${date}</div>
        </div>
        <button type="button" class="btn btn-sm" data-ha-open-material="${escapeHtml(c.m.id)}">Ingredient</button>
      </div>
      ${(all ? hits : hits.slice(0, RECIPES_SHOWN)).map(h => `
      <div class="ha-row ha-recipe">
        <div class="ha-what">
          <div>${escapeHtml(recipeDisplayLabel(h.r))}</div>
          <div class="ha-dim">Cost per kg ${baht(h.before)} → <b>${baht(h.after)}</b> (${percent(h.before, h.after)})${h.factoryAfter != null ? ` · Factory price per serving ${baht(h.factoryBefore)} → <b>${baht(h.factoryAfter)}</b>` : ''}${h.partial ? ' · some ingredients have no price' : ''}</div>
        </div>
        <button type="button" class="btn btn-sm" data-ha-open-recipe="${escapeHtml(h.r.id)}">Open</button>
      </div>`).join('')}
      ${hits.length > RECIPES_SHOWN ? `<button type="button" class="btn btn-sm" data-ha-recipes="${escapeHtml(c.m.id)}">${all ? 'Show fewer recipes' : `Show all ${hits.length} recipes`}</button>` : ''}
      ${!hits.length && hasModuleAccess('recipes') ? '<div class="ha-dim ha-recipe">No recipe uses it.</div>' : ''}
    </div>`;
  }).join('');
  return `
    <div class="dash-card ha-card">
      <div class="dash-card-title">Ingredient price changes <span class="ha-count">${changes.length}</span></div>
      <div class="ha-note">Last ${PRICE_WINDOW_DAYS} days, with what they do to the recipes that use them.</div>
      ${rows}
    </div>`;
}

export function homeAlertsHtml(){
  return priceCardHtml() + dataGapCardHtml();
}

export function refreshHomeAlerts(){
  const box = document.getElementById('homeAlerts');
  if(box) box.innerHTML = homeAlertsHtml();
  const follow = document.getElementById('homeFollowUp');
  if(follow) follow.innerHTML = followUpCardHtml();
}

// one listener for the whole page: the cards are redrawn often
document.addEventListener('click', async e => {
  const box = e.target.closest?.('#homeAlerts, #homeFollowUp');
  if(!box) return;
  const open = e.target.closest('[data-ha-open-submission]');
  if(open){
    setMainFeatureView('sampleSubmissions');
    renderMain();
    renderSidebar();
    showSubmission(open.dataset.haOpenSubmission);
    return;
  }
  const done = e.target.closest('[data-ha-followed]');
  if(done){
    const s = submissions.find(x => x.id === done.dataset.haFollowed);
    if(!s || !await askConfirm(`Mark "${s.customer || s.formNo}" as followed up? It leaves this list for everyone.`, { title: 'Mark as followed up?', ok: 'Mark' })) return;
    s.followUpDoneAt = Date.now();
    s.followUpDoneBy = currentUser?.email || '';
    setDoc(doc(sampleSubmissionsCol, s.id), { followUpDoneAt: s.followUpDoneAt, followUpDoneBy: s.followUpDoneBy }, { merge: true })
      .catch(err => tell('Could not save: ' + err.message));
    refreshHomeAlerts();
    return;
  }
  const material = e.target.closest('[data-ha-open-material]');
  if(material){
    const m = ingredientMaster.find(x => x.id === material.dataset.haOpenMaterial);
    if(m) openMaterialDetail(m);
    return;
  }
  const recipe = e.target.closest('[data-ha-open-recipe]');
  if(recipe){ openRecipeFromDashboard(recipe.dataset.haOpenRecipe); return; }
  const more = e.target.closest('[data-ha-recipes]');
  if(more){
    const id = more.dataset.haRecipes;
    if(openPriceRows.has(id)) openPriceRows.delete(id); else openPriceRows.add(id);
    refreshHomeAlerts();
    return;
  }
  if(e.target.closest('[data-ha-all]')){ showAllFollowUps = !showAllFollowUps; refreshHomeAlerts(); }
});
