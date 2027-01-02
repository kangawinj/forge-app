// Test Results (trials) -- core module. Owns the trials array itself, the
// Firestore listener, and the main list/edit render pass (mountTrialsView/
// renderTrialsList). Everything else that used to live in this single file
// (it had grown past 2,600 lines, and its own size was directly
// responsible for a production incident -- a stray leftover tag deep in
// renderTrialsList broke the whole app, and was hard to spot precisely
// because the function was so large) has been split into:
//   - trials-data.js    -- pure data/model helpers, no DOM
//   - trials-wizard.js   -- the "Perform Evaluation" wizard overlay
//   - trials-summary.js  -- Summary Test modal, Summary Table, Excel export
//   - trials-share.js    -- Share External Evaluation + guest responses
// renderTrialsList's own body is intentionally left as one large function
// (unedited internally) rather than split further -- see trials-share.js/
// trials-wizard.js/trials-summary.js's own openX() helpers for the only
// changes this split required inside it: three inline state assignments
// became calls into those files' state instead, since an imported `let`
// binding is read-only to importers in ES modules.
import { datedFileName } from './file-names.js';
import { wireProjectMore } from './project-page.js';
import { EMPTY, formatDateShort,
  recipes, recipeDisplayLabel, uid, currentUser, escapeHtml, icon, logActivityEvent,
  playContentTransition, projects, findProjectForRecipe, fullCode, formatWeight,
  allIngredientsInRecipe, formatActivityDateTime, PROJECT_STAGES, mainFeatureView,
  recipesLoaded, diffMainFields, requestAuthConfirm, resizeImageFile, formatDateLong,
  trialStringListHtml, trialsCol, showCloudError,
  metaLists, metaItemName, getRequirements, certificateSummaryText, moveToTrash,
  canDeleteRecord, deleteNotAllowedMessage
} from './app.js';
import {
  onSnapshot, doc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  trialLabel, migrateTrial, getTrialProductData, normalizeTrialPhotos, TRIAL_PHOTO_MAX,
  TRIAL_MAX_PRODUCTS, getEvaluationCriteria, getCriteriaNotes,
  shortEvaluatorName, getMyEvaluation, registerEvaluationParticipant,
  improvementFieldValue,
  TRIAL_TEST_RESULT_OPTIONS, groupTrialsByProject, blankManualTrialProduct,
  scheduleTrialSave, saveTrialToCloud, wireTrialTranslateButton, trialEvalTargets, blankTrial
} from './trials-data.js';
import { renderEvaluationWizard, openEvalWizard } from './trials-wizard.js';
import { renderTrialSummaryModal, openTrialSummaryModal, renderTrialsSummaryTable, exportTrialsSummaryToExcel } from './trials-summary.js';
import { exportTrialToExcel, exportProjectTrialsToExcel } from './trials-excel.js';
import { trialSheetsHtml, wireTrialSheets, saveOpenSheet, leaveSheetEdit } from './trials-sheets.js';
import {
  renderTrialShareModal, renderShareResponsePreviewModal, openTrialShareModal,
  loadSharePendingCounts, trialSharePendingCounts, deleteTrialShareArtifacts
} from './trials-share.js';
import { askConfirm, tell } from './dialogs.js';

let trials = [];
let trialExpandedIds = new Set();
let trialEditingId = null;
let trialPrintIds = new Set();   // bulk print: these are drawn in full even though they are collapsed
// "List" (the default card-per-test view, with Edit/Perform Evaluation/
// Summary Test/Print/Delete) vs "table" (a read-only, scannable overview
// -- Project / PD / inline Summary Test per row, most-recently-updated
// first -- see renderTrialsSummaryTable). Kept as its own toggle rather
// than replacing the list outright, since the table has none of the
// list's own actions.
// Zoom of each test's Sensory Evaluation table (+ the product cards above it, which share its columns):
// { zoom: 0.3-1.5, fit: true to shrink the whole table to the available width }, kept per test for the session.
const trialEvalZoomState = {};
let trialsViewMode = 'list';
let unsubscribeTrials = null;
let trialsLoaded = false;
let trialsMigrated = false;
// One sticky scrollbar-proxy sync function per currently-expanded trial's
// own Sensory Evaluation table (see the "trial-scrollbar-proxy" wiring
// below) -- rebuilt from scratch on every renderTrialsList() call, since
// which trials are expanded (and how many products each has) changes on
// every re-render. A single resize listener (attached once, here at module
// scope, same pattern as app.js's own activeProjScrollbarProxySync) just
// replays whichever ones are current.
let trialScrollbarProxySyncs = [];
function registerTrialScrollbarProxySync(fn){ trialScrollbarProxySyncs.push(fn); }
window.addEventListener('resize', () => { trialScrollbarProxySyncs.forEach(fn => fn()); });
const TRIAL_DIFF_FIELDS = { label: 'Recipes / Products Compared' };
let trialEditSnapshotBefore = null;
// Bulk "Print" toolbar button -- lets someone print more than one Test
// Result in one go instead of one at a time via each row's own Print
// button (see printSelectedTrials/renderBulkPrintModal below).
let bulkPrintOpen = false;
let bulkPrintSelectedIds = new Set();

// Browsers default the "Save as PDF" filename to document.title -- same
// "<date> <page name> Forge <account>" convention already used by
// Compare/Recipes/Projects' own Print buttons (see compare.js). Date only,
// no time -- and just the account's local-part, no @domain -- per
// explicit request. Returns a restore function to call once printing is
// done (afterprint).
export function setPrintDocumentTitle(pageLabel){
  const originalTitle = document.title;
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const accountName = (currentUser?.email || '').split('@')[0];
  document.title = datedFileName(`${pageLabel} Forge ${accountName}`.replace(/[\\/:*?"<>|]/g, '-'));
  return () => { document.title = originalTitle; };
}

// A trial has no name of its own (see trialLabel, trials-data.js) -- this
// is the same "which recipes/manual products" join, just also covering
// manual products (trialLabel only covers linked recipes), for use as a
// human-readable page label in the print filename above.
function trialProductNames(t){
  const linkedRecipes = (t.recipeIds || []).map(id => recipes.find(r => r.id === id)).filter(Boolean);
  const manualProducts = t.manualProducts || [];
  const names = [...linkedRecipes.map(r => recipeDisplayLabel(r)), ...manualProducts.map(mp => mp.name || 'Untitled')];
  return names.length ? names.join(', ') : 'Untitled test';
}

function deleteTrialFromCloud(id){
  deleteTrialShareArtifacts(id);
  return deleteDoc(doc(trialsCol, id));
}

/* One-time, idempotent move of each recipe's embedded trialPhotos/
   trialEvaluation into a standalone Trial record linked back by recipeId -
   guarded by trialsMigrated so it only ever runs once per session, and by
   the "does a trial already reference this recipe" check so re-running it
   (e.g. after a reload) can never create duplicates. The old fields are
   left on the recipe untouched (unused, harmless) rather than stripped, so
   this migration can't destroy data if anything about it is ever wrong. */
export function migrateTrialsFromRecipes(){
  if(trialsMigrated || !recipesLoaded || !trialsLoaded) return;
  trialsMigrated = true;
  let migratedAny = false;
  recipes.forEach(r => {
    const hasPhotos = Array.isArray(r.trialPhotos) && r.trialPhotos.length > 0;
    const hasEval = Array.isArray(r.trialEvaluation) && r.trialEvaluation.length > 0;
    if(!hasPhotos && !hasEval) return;
    if(trials.some(t => (t.recipeIds || []).includes(r.id))) return;
    const now = Date.now();
    const t = {
      id: uid(),
      recipeIds: [r.id],
      photos: hasPhotos ? r.trialPhotos : [],
      evaluation: hasEval ? r.trialEvaluation : [],
      createdBy: r.createdBy || '',
      createdAt: r.createdAt || now,
      updatedBy: currentUser?.email || '',
      updatedAt: now
    };
    trials.push(t);
    saveTrialToCloud(t);
    migratedAny = true;
  });
  if(migratedAny && mainFeatureView === 'trials') renderTrialsList();
}

export function mountTrialsView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide');
  // Wider than the default .main (960px) -- the row header (date/product
  // list on the left, Save/Perform Evaluation/Share External Evaluation/
  // Summary Test/Print/Delete on the right) was cramped into a narrow
  // sliver at 960px with 5+ products' worth of buttons alongside it. Per
  // request, matches A4 landscape width specifically, not just reusing
  // .main-wide's 1300px (tuned for Compare/Projects, not this page).
  main.classList.add('trials-a4-width');
  main.innerHTML = `
    <div class="card page-flat">
      <div class="page-bar" style="display:flex;align-items:center;margin-bottom:16px;">
        <h1 class="page-title">Sample Evaluation</h1>
        <div class="view-mode-toggle" id="trialsViewToggle" style="margin-left:auto;">
          <button type="button" class="btn btn-sm view-mode-btn${trialsViewMode === 'list' ? ' active' : ''}" data-mode="list">${icon('list', 14)} List</button>
          <button type="button" class="btn btn-sm view-mode-btn${trialsViewMode === 'table' ? ' active' : ''}" data-mode="table">${icon('file-text', 14)} Summary Table</button>
        </div>
        <button type="button" class="btn btn-sm" id="btnExportTrialsSummary" style="margin-left:8px;${trialsViewMode === 'table' ? '' : 'display:none;'}">${icon('download', 14)} Export Excel</button>
        <button type="button" class="btn btn-sm" id="btnPrintTrials" style="margin-left:8px;">${icon('printer', 14)} Print</button>
        <button class="btn btn-primary btn-sm page-new" id="btnAddTrial" style="margin-left:8px;">${icon('plus', 14)} <span class="page-new-long">New Test</span><span class="page-new-short">New</span></button>
      </div>
      <div id="trialsList"></div>
    </div>
  `;

  document.getElementById('btnPrintTrials').addEventListener('click', () => {
    bulkPrintSelectedIds = new Set();
    bulkPrintOpen = true;
    renderTrialsList();
  });

  document.getElementById('trialsViewToggle').querySelectorAll('.view-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      trialsViewMode = btn.dataset.mode;
      renderTrialsList();
      document.querySelectorAll('#trialsViewToggle .view-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === trialsViewMode));
      const exportBtn = document.getElementById('btnExportTrialsSummary');
      if(exportBtn) exportBtn.style.display = trialsViewMode === 'table' ? '' : 'none';
    });
  });

  document.getElementById('btnExportTrialsSummary').addEventListener('click', () => {
    exportTrialsSummaryToExcel();
  });

  document.getElementById('btnAddTrial').addEventListener('click', async () => {
    if(!await leaveSheetEdit()) return;   // a changed table in the evaluation now open would be dropped
    const t = blankTrial();
    trials.push(t);
    saveTrialToCloud(t);
    logActivityEvent('created', 'trial', trialLabel(t));
    trialEditingId = t.id;
    trialExpandedIds.add(t.id);
    renderTrialsList();
    document.querySelector(`.part-block[data-trial-id="${t.id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  renderTrialsList();
  loadSharePendingCounts();
  playContentTransition(main);
}

// One test that cannot be drawn (odd data, a bug) must not blank the whole list: it gets a small notice with the reason instead.
function safeTrialCard(draw){
  return t => {
    try{ return draw(t); }
    catch(err){
      console.error('Forge: could not draw test', t && t.id, err);
      return `<div class="overview-empty" style="margin:8px 0;">This test could not be displayed (${escapeHtml(String((err && err.message) || err))}). Reload the page; if it stays, send this message to the admin. &nbsp;[id: ${escapeHtml(String(t && t.id || ''))}]</div>`;
    }
  };
}

export function renderTrialsList(){
  const container = document.getElementById('trialsList');
  if(!container) return;
  trialScrollbarProxySyncs = [];
  if(trials.length === 0){
    // until Firestore has answered, "no results" would be a lie (on a slow connection the answer can take a while)
    container.innerHTML = trialsLoaded
      ? '<div class="overview-empty">No test results yet — click "+ New Test" above to start one</div>'
      : '<div class="overview-empty">Loading test results&hellip; (on a slow connection this can take a little while)</div>';
    return;
  }
  // Most recent Tested date first (not last-edited timestamp) -- per user
  // feedback, "recent" here means when the test itself happened
  // (t.testDate, an ISO yyyy-mm-dd string from its own <input type="date">
  // so it already sorts correctly as plain text), not when the record was
  // last saved in Firestore, which can drift out of sync with that (e.g.
  // editing an OLDER test's Note today bumps its updatedAt past a newer
  // test nobody's touched since). Falls back to updatedAt only to break
  // ties between same-date (or both-blank-date) tests.
  // Tests with no Tested date yet (a brand-new "Untitled test" still being filled in) come first,
  // so a just-added test shows at the very top instead of sinking below the dated project groups.
  const sorted = [...trials].sort((a,b) => (a.testDate ? 1 : 0) - (b.testDate ? 1 : 0) || (b.testDate || '').localeCompare(a.testDate || '') || (b.updatedAt - a.updatedAt));
  if(trialsViewMode === 'table'){
    renderTrialsSummaryTable(container, sorted);
    renderEvaluationWizard();
    renderTrialSummaryModal();
    renderTrialShareModal();
    renderShareResponsePreviewModal();
    renderBulkPrintModal();
    return;
  }
  // Grouped by linked Project (see groupTrialsByProject, shared with the
  // Summary Table's own grouping) -- a header names the group when it has
  // one, tests inside it stay in the caller's own recency order (newest
  // first), same as before this was grouped. Untracked/unlinked tests
  // get no header, same as they always rendered.
  const groups = groupTrialsByProject(sorted);
  container.innerHTML = groups.map(g => {
    const groupProject = g.projectId ? projects.find(pr => pr.id === g.projectId) : null;
    const cardsHtml = g.trials.map(safeTrialCard(t => {
    const isEditing = t.id === trialEditingId;
    const isExpanded = isEditing || trialExpandedIds.has(t.id);
    // a collapsed test is only its header: drawing every body made the page ten times heavier
    const drawBody = isExpanded || trialPrintIds.has(t.id);
    // Migrated view used only for building this HTML string below — the
    // wiring block further down re-fetches the raw trial from `trials` and
    // guards each field defensively instead, same split used for Projects'
    // monthlyUpdates (see migrateMonthlyUpdate).
    const mt = migrateTrial(t);
    const linkedProject = mt.linkedProjectId ? projects.find(p => p.id === mt.linkedProjectId) : null;
    // The linked Project's own cover photo (p.image -- the same field the
    // Projects list/detail view itself shows, see .proj-row-photo-btn in
    // projects.js), not its separate Idea/Reference Images gallery, which
    // is inspiration material rather than "the project's own picture".
    const linkedProjectImage = linkedProject?.image || null;
    const linkedRecipes = (t.recipeIds || []).map(id => recipes.find(r => r.id === id)).filter(Boolean);
    const manualProducts = t.manualProducts || [];
    const combinedCount = (t.recipeIds || []).length + manualProducts.length;
    // The linked project's own name is already shown once, above this row,
    // via the .trial-project-group-header (see groupTrialsByProject) -- so
    // each row's own label leads with what's actually different per row:
    // the Tested date and which product(s) were tested that day.
    const productNames = combinedCount
      ? [...linkedRecipes.map(r => recipeDisplayLabel(r)), ...manualProducts.map(mp => mp.name || 'Untitled')]
      : [];
    const activity = [];
    if(t.createdBy) activity.push(`Created by ${escapeHtml(t.createdBy)}${t.createdAt ? ' · ' + escapeHtml(formatActivityDateTime(t.createdAt)) : ''}`);
    if(t.updatedBy && t.updatedAt !== t.createdAt) activity.push(`Last edited by ${escapeHtml(t.updatedBy)}${t.updatedAt ? ' · ' + escapeHtml(formatActivityDateTime(t.updatedAt)) : ''}`);

    const usedRecipeIds = new Set(t.recipeIds || []);
    const availableRecipes = recipes
      .filter(r => !usedRecipeIds.has(r.id))
      .sort((a,b) => (a.name||'').localeCompare(b.name||'', undefined, {sensitivity:'base'}));
    const atMax = combinedCount >= TRIAL_MAX_PRODUCTS;

    // A product's photos live per product now (not 3 shared across the
    // whole trial) — same idea as the read-only product cards below, built
    // once here and dropped into each card. No preset "Before/After
    // frying" categories -- just add up to TRIAL_PHOTO_MAX freely, each
    // with its own editable caption to say whatever it needs to. Reuses
    // the same thumbnail-grid-with-caption markup/CSS classes as Projects'
    // Idea / Reference Images gallery (proj-ref-image-*), just with
    // trial-specific data attributes on the interactive bits.
    const trialPhotosHtml = productId => {
      const pd = getTrialProductData(mt, productId);
      const photos = normalizeTrialPhotos(pd);
      const photosHtml = photos.map(photo => `
        <div class="proj-ref-image-item">
          <div class="proj-ref-image-thumb-wrap">
            <img src="${escapeHtml(photo.dataUrl)}" class="proj-ref-image-thumb" alt="${escapeHtml(photo.caption || 'Product photo')}">
            ${isEditing ? `<button type="button" class="proj-ref-image-remove" data-role="remove-trial-photo" data-product-id="${escapeHtml(productId)}" data-photo-id="${escapeHtml(photo.id)}" title="Remove">${icon('x', 12)}</button>` : ''}
          </div>
          ${isEditing
            ? `<input type="text" class="proj-ref-image-caption-input trial-photo-caption-input" data-product-id="${escapeHtml(productId)}" data-photo-id="${escapeHtml(photo.id)}" value="${escapeHtml(photo.caption || '')}" placeholder="Caption">`
            : (photo.caption ? `<div class="proj-ref-image-caption">${escapeHtml(photo.caption)}</div>` : '')}
        </div>
      `).join('');
      return `
        <div class="trial-photo-slot">
          ${photosHtml ? `<div class="proj-ref-images-grid">${photosHtml}</div>` : ''}
          ${isEditing && photos.length < TRIAL_PHOTO_MAX ? `<input type="file" class="trial-product-photo-input" data-product-id="${escapeHtml(productId)}" accept="image/*">` : ''}
        </div>
      `;
    };

    // Side-by-side product cards (same visual language as Compare Recipes'
    // info-grid) so every product being evaluated is visible at once,
    // instead of a click-to-reveal list — the whole point of a comparison.
    const recipeCardsHtml = (t.recipeIds || []).map(recipeId => {
      const r = recipes.find(x => x.id === recipeId);
      const removeBtn = isEditing ? `<button class="icon-btn" data-role="remove-trial-recipe" data-recipe-id="${escapeHtml(recipeId)}" title="Remove this product" style="margin-top:8px;">${icon('x')} Remove</button>` : '';
      if(!r){
        return `
          <div class="compare-info-col">
            <div class="ci-row" style="color:var(--danger);">Recipe not found (deleted?)</div>
            ${removeBtn}
          </div>
        `;
      }
      const totalWt = allIngredientsInRecipe(r).reduce((s,i) => s + (parseFloat(i.weight) || 0), 0);
      const link = findProjectForRecipe(r.id);
      return `
        <div class="compare-info-col">
          <div class="ci-name">${escapeHtml(recipeDisplayLabel(r))}</div>
          <div class="ci-row"><b>Code:</b> ${escapeHtml(fullCode(r)) || EMPTY}</div>
          <div class="ci-row trial-print-hide-detail"><b>Date:</b> ${escapeHtml(formatDateShort(r.date) || '—')}</div>
          <div class="ci-row trial-print-hide-detail"><b>Total weight:</b> ${escapeHtml(formatWeight(totalWt))}</div>
          ${link?.project.customerName ? `<div class="ci-row trial-print-hide-detail"><b>Customer:</b> ${escapeHtml(link.project.customerName)}</div>` : ''}
          ${link?.project.destinationCountry ? `<div class="ci-row trial-print-hide-detail"><b>Destination:</b> ${escapeHtml(link.project.destinationCountry)}</div>` : ''}
          ${link?.project.ownerSalesRep ? `<div class="ci-row trial-print-hide-detail"><b>Project Owner:</b> ${escapeHtml(link.project.ownerSalesRep)}</div>` : ''}
          ${link ? `<div class="ci-row trial-print-hide-detail"><b>Stage:</b> ${escapeHtml(link.product.stage) || EMPTY}</div>` : ''}
          ${trialPhotosHtml(r.id)}
          ${removeBtn}
        </div>
      `;
    }).join('');

    // A manually-typed product (not one of this app's Recipes) -- just a
    // name and a Code, both free text, plus its own before/after photos
    // (see trialPhotosHtml below). Date/Total weight/Customer/
    // Destination/Project Owner/Stage were dropped; the trial's own
    // Test Date field above already covers "when", and the rest only
    // made sense for a product that actually has a linked Project.
    const manualFieldRows = [
      ['code', 'Code', null]
    ];
    const manualCardsHtml = manualProducts.map(mp => {
      const removeBtn = isEditing ? `<button class="icon-btn" data-role="remove-trial-manual" data-manual-id="${escapeHtml(mp.id)}" title="Remove this product" style="margin-top:8px;">${icon('x')} Remove</button>` : '';
      // Duplicate copies this card (name, Code, photos) as a starting point
      // for a near-identical variant -- e.g. same product at a different
      // Code -- without retyping everything. Hidden once at the cap, same
      // as +Add above.
      const duplicateBtn = isEditing && !atMax ? `<button class="icon-btn" data-role="duplicate-trial-manual" data-manual-id="${escapeHtml(mp.id)}" title="Duplicate this product" style="margin-top:8px;">${icon('copy')} Duplicate</button>` : '';
      if(isEditing){
        return `
          <div class="compare-info-col" data-manual-id="${escapeHtml(mp.id)}">
            <input type="text" class="tmanual-field ci-name-input" data-field="name" value="${escapeHtml(mp.name)}" placeholder="Product name">
            ${manualFieldRows.map(([field, label, datalist]) => `
              <div class="ci-row"><b>${label}:</b> ${
                datalist === 'select'
                  ? `<select class="tmanual-field" data-field="${field}">
                      <option value="">—</option>
                      ${PROJECT_STAGES.map(s => `<option value="${escapeHtml(s)}" ${mp[field] === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                    </select>`
                  : `<input type="${field === 'date' ? 'date' : 'text'}" class="tmanual-field" data-field="${field}" value="${escapeHtml(mp[field] || '')}" placeholder="-" ${datalist ? `list="${datalist}"` : ''}>`
              }</div>
            `).join('')}
            ${trialPhotosHtml(mp.id)}
            ${duplicateBtn}
            ${removeBtn}
          </div>
        `;
      }
      return `
        <div class="compare-info-col">
          <div class="ci-name">${escapeHtml(mp.name || 'Untitled')} <span style="font-weight:400;color:var(--text-dim);">(manual)</span></div>
          ${manualFieldRows.map(([field, label]) => mp[field] ? `<div class="ci-row"><b>${label}:</b> ${escapeHtml(mp[field])}</div>` : '').join('')}
          ${trialPhotosHtml(mp.id)}
        </div>
      `;
    }).join('');

    const productCardsHtml = recipeCardsHtml + manualCardsHtml;

    // Leading 220px spacer matches the evaluation table's own combined
    // leading columns below (Criteria + the Comment/Improvement Guidelines
    // row label, see trialColgroup), and the trailing 180px placeholder
    // (left empty -- CSS Grid auto-placement just stops after the last
    // real product card, leaving this final column blank) matches that
    // same table's own trailing Note column. Each product column is now a
    // fixed width (see TRIAL_PRODUCT_COL_WIDTH, shared with trialColgroup
    // below) instead of splitting whatever's left evenly -- an even split
    // squeezed Comment/Improvement Guidelines into a sliver once there were
    // several products, wrapping every sentence to one word per line (per
    // request). A fixed width can outgrow the page, so this now scrolls
    // horizontally on its own -- still lines up with the table below since
    // both use the exact same leading/column/trailing widths, same
    // technique used on the Compare Recipes page.
    //
    // This card grid used to get its own independent overflow-x:auto
    // scrollbar, right alongside the table's own one below -- two separate
    // scrollbars for what's really one aligned block (per request, that
    // read as two disconnected sliders instead of one). Now this box is
    // overflow-x:hidden (no scrollbar of its own) and just mirrors the
    // table's own scrollLeft -- see the "trial-cards-scroll"/
    // "trial-eval-scroll" sync wiring further down -- so the table's
    // scrollbar is the only one you ever interact with, moving both.
    // On screen the Sensory Evaluation "page" is at least paper-sized: A4 portrait (794px at 96dpi) with one or two
    // samples, A4 landscape (1123px) from three up. Product columns are never narrower than 240px and the Note
    // column is a roomy 300px (long notes used to wrap in a narrow column and stretch the whole row), so with
    // several samples the table simply grows past the paper width and scrolls sideways instead of crowding.
    const TRIAL_NOTE_W = 300;
    const TRIAL_PAPER_W = combinedCount <= 2 ? 794 : 1123;
    const TRIAL_PRODUCT_COL_WIDTH = combinedCount ? Math.max(240, Math.floor((TRIAL_PAPER_W - 220 - TRIAL_NOTE_W) / combinedCount)) : 240;
    const TRIAL_TABLE_W = Math.max(TRIAL_PAPER_W, 220 + TRIAL_PRODUCT_COL_WIDTH * Math.max(1, combinedCount) + TRIAL_NOTE_W);
    // Print needs the OPPOSITE of the screen fix above: a physical page
    // can't horizontal-scroll, so per-product columns have to shrink to
    // fit it instead of staying a fixed 220px (which, printed, ran off the
    // page and threw Products Being Compared's cards out of alignment with
    // the table underneath -- per request). PRINT_CONTENT_WIDTH_PX is A4
    // landscape (297mm) minus @page's own 10mm margins on each side,
    // converted to px at 96dpi -- see @page in this file. Passed to both
    // the card grid and the table's <col>s below via a CSS custom
    // property, read only inside @media print (screen keeps the fixed
    // 220px), so both stay using the identical width and stay aligned.
    const PRINT_CONTENT_WIDTH_PX = 1047;
    const printProductColWidth = Math.round((PRINT_CONTENT_WIDTH_PX - 400) / Math.max(1, combinedCount || 1));
    const productCardsGrid = productCardsHtml
      ? `<div class="trial-cards-scroll" style="overflow-x:hidden;"><div class="compare-info-grid gap-via-margin trial-cards-grid" style="grid-template-columns:220px repeat(${combinedCount},${TRIAL_PRODUCT_COL_WIDTH}px) ${TRIAL_NOTE_W}px;--teval-grid-print:220px repeat(${combinedCount},${printProductColWidth}px) 180px;width:max-content;min-width:100%;"><div class="compare-info-spacer"></div>${productCardsHtml}</div></div>`
      : '<div class="overview-empty">No products added yet</div>';

    // Each row's score is per-product (columns matching the product cards
    // above) so every sample can be scored against the same criteria in one
    // glance, the same way Compare Recipes lines up ingredients per recipe.
    // Manual products score exactly like linked recipes — same map keyed by
    // the manual product's own id instead of a recipeId (see
    // getTrialProductData). Criteria rows (see getEvaluationCriteria) are
    // per-trial and user-editable now, replacing the old fixed/freeform
    // split -- add, rename, or remove a row from the Sensory Evaluation
    // table and Improvement Guidelines' rows follow, since both read from
    // the same list.
    const evalTargets = [
      // `name`/`code` are additive -- Sensory Evaluation's own header
      // below is the only consumer of either; `label` keeps its existing
      // code-only/name+code shape exactly as Improvement Guidelines'
      // header and every other consumer of evalTargets already expects.
      ...linkedRecipes.map(r => {
        const code = fullCode(r) || recipeDisplayLabel(r);
        return { id: r.id, name: r.name || 'Untitled recipe', code, label: code };
      }),
      // Two manual products can share the same name (e.g. duplicated as a
      // starting point for a variant, or just two samples of "Alfrado" at
      // different Codes) -- appending the Code keeps their evaluation
      // table columns distinguishable instead of both reading "ALFRADO".
      ...manualProducts.map(mp => ({ id: mp.id, name: mp.name || 'Untitled', code: mp.code || '', label: [mp.name || 'Untitled', mp.code].filter(Boolean).join(' ') }))
    ];
    // Shows the product name above its code (same convention as Compare
    // Recipes/Trials' own column headers, reusing its compare-th-name/
    // compare-th-code classes).
    const evalHeaderCells = evalTargets.map((p, i) => `<th class="${i > 0 ? 'recipe-boundary' : ''}"><div class="compare-th-name">${escapeHtml(p.name)}</div>${p.code ? `<div class="compare-th-code">${escapeHtml(p.code)}</div>` : ''}</th>`).join('');
    const evaluationCriteria = getEvaluationCriteria(mt);
    const sensoryCriteriaNotes = getCriteriaNotes(mt, 'criteriaNotes');
    const improvementCriteriaNotes = getCriteriaNotes(mt, 'criteriaImproveNotes');
    // A <textarea>'s own font-size doesn't reliably match a plain div's
    // during print in every browser (some print engines fall back toward
    // native form-control rendering for textareas regardless of CSS), even
    // with the exact same font-size rule applied to both -- this
    // plain-text mirror (real <br> line breaks, not a textarea) is what
    // actually prints, hidden on screen and swapped in for the textarea
    // only in print (see .teval-print-hide-scores/.print-only in
    // style.css), so this Note reads with pixel-identical formatting
    // whichever table it's used in (shared by both Sensory Evaluation's
    // and Improvement Guidelines' own Note column below).
    const printOnlyCriteriaNoteHtml = note => `<div class="teval-criteria-note-print print-only">${escapeHtml(note || '—').replace(/\n/g, '<br>')}</div>`;
    const fixedCriteriaRowsHtml = evaluationCriteria.map((c, ci) => {
      // Two real table rows per criteria now (Comment, then Improvement
      // Guidelines underneath) -- per request, replacing the earlier
      // attempt at stacking both inside one row's own cell, which could
      // only ever approximately line up given textarea heights are
      // dynamic (see the auto-grow script). A genuine rowspan + two real
      // <tr>s means the browser's own table layout keeps everything
      // correctly aligned regardless of how tall any one field grows.
      const criteriaNameCell = `
        <td rowspan="2" class="teval-sticky-1">${isEditing
          ? `<div style="display:flex;align-items:center;gap:6px;">
              <div style="display:flex;flex-direction:column;">
                <button type="button" class="icon-btn" data-role="move-trial-criteria-up" data-criteria-id="${escapeHtml(c.id)}" title="Move up" ${ci === 0 ? 'disabled' : ''}>${icon('chevron-up', 12)}</button>
                <button type="button" class="icon-btn" data-role="move-trial-criteria-down" data-criteria-id="${escapeHtml(c.id)}" title="Move down" ${ci === evaluationCriteria.length - 1 ? 'disabled' : ''}>${icon('chevron-down', 12)}</button>
              </div>
              <input type="text" class="trial-criteria-label-input" data-criteria-id="${escapeHtml(c.id)}" value="${escapeHtml(c.label)}" placeholder="Criteria name">
              <button type="button" class="icon-btn" data-role="remove-trial-criteria" data-criteria-id="${escapeHtml(c.id)}" title="Remove this criteria">${icon('x')}</button>
            </div>`
          : `<b>${escapeHtml(c.label)}</b>`}</td>
      `;
      // Comment -- a plain manually-typed field, also editable via the
      // "Perform Evaluation" wizard's own guided per-product page (see
      // sensoryFieldValue, trials-data.js; the old per-evaluator JAR
      // scoring system this replaced is gone entirely, see trials-data.js's
      // own top-of-file-area comment). Prints in full -- same print-only
      // plain-text mirror as Note already uses, needed for the same
      // textarea-vs-div print font-size inconsistency reason.
      const commentCellsHtml = evalTargets.map((p, i) => {
        const pd = getTrialProductData(mt, p.id);
        const comment = pd['sensory_' + c.id] || '';
        return `<td class="${i > 0 ? 'recipe-boundary' : ''}"><textarea class="teval-sensory" data-product-id="${escapeHtml(p.id)}" data-field="sensory_${escapeHtml(c.id)}" ${isEditing ? '' : 'readonly'} placeholder="-">${escapeHtml(comment)}</textarea>${printOnlyCriteriaNoteHtml(comment)}</td>`;
      }).join('');
      // Improvement Guidelines, merged in from what used to be a separate
      // table below.
      const improveCellsHtml = evalTargets.map((p, i) => {
        const pd = getTrialProductData(mt, p.id);
        const improve = improvementFieldValue(pd, c.id);
        return `<td class="${i > 0 ? 'recipe-boundary' : ''}"><textarea class="teval-improve" data-product-id="${escapeHtml(p.id)}" data-field="improve_${escapeHtml(c.id)}" ${isEditing ? '' : 'readonly'} placeholder="-">${escapeHtml(improve)}</textarea>${printOnlyCriteriaNoteHtml(improve)}</td>`;
      }).join('');
      return `
      <tr>
        ${criteriaNameCell}
        <td class="teval-row-type-label"><b>Comment</b></td>
        ${commentCellsHtml}
        <td class="recipe-boundary">
          <div class="mu-field-with-translate" style="width:auto;">
            <textarea class="teval-criteria-note" data-bucket="criteriaNotes" data-criteria-id="${escapeHtml(c.id)}" ${isEditing ? '' : 'readonly'} placeholder="-">${escapeHtml(sensoryCriteriaNotes[c.id] || '')}</textarea>
            ${isEditing ? `<button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>` : ''}
          </div>
          ${printOnlyCriteriaNoteHtml(sensoryCriteriaNotes[c.id])}
        </td>
      </tr>
      <tr>
        <td class="teval-row-type-label"><b>Improvement Guidelines</b></td>
        ${improveCellsHtml}
        <td class="recipe-boundary">
          <div class="mu-field-with-translate" style="width:auto;">
            <textarea class="teval-criteria-note" data-bucket="criteriaImproveNotes" data-criteria-id="${escapeHtml(c.id)}" ${isEditing ? '' : 'readonly'} placeholder="-">${escapeHtml(improvementCriteriaNotes[c.id] || '')}</textarea>
            ${isEditing ? `<button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>` : ''}
          </div>
          ${printOnlyCriteriaNoteHtml(improvementCriteriaNotes[c.id])}
        </td>
      </tr>
    `;
    }).join('');
    // Picking a name already on file (see Reference Lists' Evaluation
    // Criteria tab) keeps wording consistent across tests instead of
    // everyone retyping their own "Appearance" vs "Appearance (Interior)"
    // -- same idea as Cooking Method's own reference-list quick-fill on
    // the Products page. A topic with Sub-items (e.g. "Taste" -> Sweetness/
    // Salty/Sour) lists each sub under its parent, formatted as "Taste
    // (Sweetness)" -- matching the exact naming convention criteria rows
    // already use -- rather than the bare parent name. Typing a brand-new
    // name in the field below still works exactly as before if it isn't on
    // the list yet.
    const criteriaPickOptionsHtml = [...metaLists.evaluationCriteria]
      .sort((a,b) => metaItemName(a).localeCompare(metaItemName(b), undefined, { sensitivity: 'base', numeric: true }))
      .map(item => {
        const name = metaItemName(item);
        const subs = item.subs || [];
        return subs.length
          ? `<optgroup label="${escapeHtml(name)}">${subs.map(s => `<option value="${escapeHtml(`${name} (${s})`)}">${escapeHtml(s)}</option>`).join('')}</optgroup>`
          : `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
      }).join('');
    const addCriteriaBtnHtml = isEditing ? `
      ${criteriaPickOptionsHtml ? `
      <div class="project-add-row" style="margin-top:8px;">
        <select class="trial-criteria-pick-select">
          <option value="">Pick a Sensory Attribute (Reference Lists)…</option>
          ${criteriaPickOptionsHtml}
        </select>
      </div>
      ` : ''}
      <div class="project-add-row" style="margin-top:8px;">
        <input type="text" class="trial-add-criteria-input" list="evaluationCriteriaDatalist" placeholder="Or type a new name…">
        <button type="button" class="btn btn-sm" data-role="add-trial-criteria">+ Add Criteria</button>
      </div>
    ` : '';
    // Test Result is a per-evaluator pick now, same as the Sensory
    // Evaluation criteria above -- settable directly here (see mine below)
    // or from the "Perform Evaluation" wizard, both write the same
    // pd.evaluations[email].testResult.
    const testResultRowHtml = `
      <tr>
        <td colspan="2" class="teval-sticky-1 teval-sticky-wide"><b>Test Result</b></td>
        ${evalTargets.map((p, i) => {
          const pd = getTrialProductData(mt, p.id);
          const mine = currentUser?.email ? getMyEvaluation(pd) : null;
          // Own pick is a live radio right in this table (per request --
          // used to require opening "Perform Evaluation" to set it), same
          // TRIAL_TEST_RESULT_OPTIONS/CLASSES the old read-only view and
          // the wizard both already use. Other evaluators' own picks used
          // to list underneath this, removed per request.
          return `<td class="${i > 0 ? 'recipe-boundary' : ''}">
            <div class="trial-testresult-radios">${TRIAL_TEST_RESULT_OPTIONS.map(o => `
                <label class="trial-testresult-radio-label">
                  <input type="radio" name="teval-testresult-${escapeHtml(t.id)}-${escapeHtml(p.id)}" data-role="teval-testresult" data-product-id="${escapeHtml(p.id)}" value="${escapeHtml(o)}" ${mine?.testResult === o ? 'checked' : ''} ${mine ? '' : 'disabled'}>
                  ${o}
                </label>
              `).join('')}
              <label class="trial-testresult-radio-label trial-ref-sample-label" title="Keep this sample as a reference sample">
                <input type="checkbox" data-role="ref-sample" data-product-id="${escapeHtml(p.id)}" ${pd.referenceSample ? 'checked' : ''}>
                Keep as reference sample
              </label></div>
          </td>`;
        }).join('')}
        <td class="recipe-boundary"></td>
      </tr>
    `;
    // Comments + an optional reference photo are now one shared thing per
    // evaluator covering the whole test (see getMyEvaluatorComment/
    // evaluatorPhotos), not one of each per product -- doesn't fit as a
    // table row keyed by product any more, so it's a standalone block
    // below the table instead (one entry per evaluator who left either),
    // same idea as Test Result above just no longer per-product.
    const evaluatorCommentsHtml = (() => {
      const comments = (t.evaluatorComments && typeof t.evaluatorComments === 'object') ? t.evaluatorComments : {};
      const photosByEmail = (t.evaluatorPhotos && typeof t.evaluatorPhotos === 'object') ? t.evaluatorPhotos : {};
      const emails = [...new Set([...Object.keys(comments), ...Object.keys(photosByEmail)])]
        .filter(email => (comments[email] || '').trim() || (photosByEmail[email] || []).length);
      if(!emails.length) return '';
      return `
        <div class="teval-overall-comments">
          <div class="teval-overall-comments-title">Comments</div>
          ${emails.map(email => `
            <div class="teval-overall-entry">
              <div class="teval-overall-entry-text"><b>${escapeHtml(shortEvaluatorName(email))}:</b> ${escapeHtml((comments[email] || '').trim()) || EMPTY}</div>
              ${(photosByEmail[email] || []).length ? `
                <div class="proj-ref-images-grid" style="margin-top:6px;">
                  ${(photosByEmail[email] || []).map(ph => `
                    <div class="proj-ref-image-item">
                      <div class="proj-ref-image-thumb-wrap">
                        <img src="${escapeHtml(ph.dataUrl)}" class="proj-ref-image-thumb" alt="Reference photo">
                      </div>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
      `;
    })();
    // Leading 220px (140+80) matches the product-card grid's own 220px
    // spacer (see productCardsGrid above), and the trailing 180px matches
    // that same grid's own trailing 180px placeholder column -- with both
    // ends pinned to the identical widths on both, and the same N product
    // columns in between at the identical fixed TRIAL_PRODUCT_COL_WIDTH
    // (--teval-col-w-print in print, see printProductColWidth above), the
    // product columns land at the same X position in both places. (Two
    // narrow columns instead of one 220px one so there's still room for
    // the Comment/Improvement Guidelines row label -- Test Result/Continue
    // Development span both with colspan="2", having no need for that
    // second column themselves.)
    const trialColgroup = `<colgroup><col style="width:140px;"><col style="width:80px;">${`<col class="teval-col-product" style="width:${TRIAL_PRODUCT_COL_WIDTH}px;--teval-col-w-print:${printProductColWidth}px;">`.repeat(evalTargets.length)}<col class="teval-col-note"></colgroup>`;

    return `
      <div class="part-block${isExpanded ? '' : ' collapsed'}" data-trial-id="${escapeHtml(t.id)}">
        <div class="part-header" style="margin-bottom:12px;">
          <button type="button" class="part-toggle-btn${isExpanded ? ' open' : ''}" title="Expand / collapse this test">${icon('chevron-right')}</button>
          ${linkedProjectImage ? `<img src="${escapeHtml(linkedProjectImage)}" class="material-thumb trial-header-thumb" alt="${escapeHtml(linkedProject.name || 'Linked project')}" title="From linked project: ${escapeHtml(linkedProject.name || 'Untitled project')}">` : ''}
          <div class="trial-row-title-block">
            <span class="trial-row-date">${mt.testDate ? 'Tested ' + escapeHtml(formatDateLong(mt.testDate)) : 'Untitled test'}${combinedCount ? ` · ${combinedCount} product${combinedCount === 1 ? '' : 's'}` : ''}</span>
            <div class="trial-row-products">${productNames.length ? productNames.map(n => `<div>${escapeHtml(n)}</div>`).join('') : 'No products added yet'}</div>
          </div>
          <div class="trial-row-actions">
            ${isEditing ? `<button class="btn btn-sm" data-role="save-trial">${icon('save')} Save</button>` : `<button class="btn btn-sm" data-role="edit-trial" title="Edit">${icon('pencil')} Edit</button>`}
            <button class="btn btn-sm" data-role="export-trial-excel" title="Export Excel">${icon('download')} Export Excel</button>
            <div class="trial-more">
              <button type="button" class="btn btn-sm" data-role="project-more" title="More actions" aria-label="More actions" aria-haspopup="true" aria-expanded="false">${icon('ellipsis')}${combinedCount > 0 && trialSharePendingCounts[t.id] ? `<span class="trial-share-pending-badge">${trialSharePendingCounts[t.id]}</span>` : ''}</button>
              <div class="trial-more-menu" hidden>
                ${combinedCount > 0 ? `<button type="button" data-role="start-evaluation">${icon('clipboard-check')} Perform Evaluation</button>` : ''}
                ${combinedCount > 0 ? `<button type="button" data-role="open-trial-share">${icon('share-2')} Share External Evaluation${trialSharePendingCounts[t.id] ? `<span class="trial-share-pending-badge" title="${trialSharePendingCounts[t.id]} guest response${trialSharePendingCounts[t.id] === 1 ? '' : 's'} waiting for a decision">${trialSharePendingCounts[t.id]}</span>` : ''}</button>` : ''}
                <button type="button" data-role="open-trial-summary">${icon('file-text')} Summary Test</button>
                ${isExpanded ? `<button type="button" data-role="print-trial">${icon('printer')} Print</button>` : ''}
                ${isExpanded ? `<button type="button" class="danger" data-role="delete-trial">${icon('x')} Delete</button>` : ''}
              </div>
            </div>
          </div>
        </div>
        <div class="part-body">${!drawBody ? '' : `
          <div class="trial-part-title">Part 1</div>
          <div class="trial-header-row">
            <div class="field" style="margin-bottom:0;">
              <label>Project Name</label>
              <div class="trial-project-name-row">
                ${linkedProjectImage ? `<img src="${escapeHtml(linkedProjectImage)}" class="material-thumb print-only" alt="${escapeHtml(linkedProject.name || 'Linked project')}">` : ''}
                ${isEditing
                  ? `<select class="proj-select trial-linked-project">
                      <option value="">- Select a project -</option>
                      ${[...projects].sort((a,b) => (a.name||'').localeCompare(b.name||'', undefined, {sensitivity:'base'})).map(p => `<option value="${escapeHtml(p.id)}" ${p.id === mt.linkedProjectId ? 'selected' : ''}>${escapeHtml(p.name || 'Untitled project')}</option>`).join('')}
                    </select>`
                  : `<input type="text" value="${escapeHtml(linkedProject?.name || '')}" placeholder="-" readonly>`}
              </div>
            </div>
            <div class="field" style="margin-bottom:0;">
              <label>Customer</label>
              <input type="text" value="${escapeHtml(linkedProject?.customerName || '')}" placeholder="-" readonly title="Comes from the linked project above">
            </div>
          </div>
          ${linkedProject ? (() => {
            const req = getRequirements(linkedProject);
            return `
          <div class="compare-info-col" style="margin-bottom:16px;">
            <div class="trial-project-summary-grid">
              <div class="ci-row"><b>Destination:</b> ${escapeHtml(linkedProject.destinationCountry) || EMPTY}</div>
              <div class="ci-row"><b>Project Owner:</b> ${escapeHtml(linkedProject.ownerSalesRep) || EMPTY}</div>
              <div class="ci-row"><b>Responsible Person (PD):</b> ${escapeHtml(linkedProject.responsiblePerson) || EMPTY}</div>
              <div class="ci-row"><b>Factory:</b> ${escapeHtml(linkedProject.factoryName) || EMPTY}</div>
            </div>
            ${(() => { const certText = certificateSummaryText(req.certificate); return (req.composition || req.recipe || req.cookingCondition.some(g => g.method || g.steps.length) || req.packagingCondition || certText) ? `
            <div class="trial-project-summary-reqs">
              <div class="trial-project-summary-reqs-title">Requirements</div>
              ${req.composition ? `<div><div class="material-detail-notes-label">Composition</div><div class="material-detail-notes">${escapeHtml(req.composition)}</div></div>` : ''}
              ${req.recipe ? `<div><div class="material-detail-notes-label">Recipe</div><div class="material-detail-notes">${escapeHtml(req.recipe)}</div></div>` : ''}
              ${req.cookingCondition.filter(g => g.method || g.steps.length).map(g => `
              <div>
                <div class="material-detail-notes-label">Cooking Guidelines${g.method ? ` — ${escapeHtml(g.method)}` : ''}</div>
                ${g.steps.length ? `<ol class="cooking-steps-list">${g.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` : ''}
              </div>
              `).join('')}
              ${req.packagingCondition ? `<div><div class="material-detail-notes-label">Packaging condition</div><div class="material-detail-notes">${escapeHtml(req.packagingCondition)}</div></div>` : ''}
              ${certText ? `<div><div class="material-detail-notes-label">Certificate</div><div class="material-detail-notes">${escapeHtml(certText)}</div></div>` : ''}
            </div>
            ` : ''; })()}
          </div>
          `;
          })() : ''}
          <div class="trial-header-row">
            <div class="field" style="margin-bottom:0;">
              <label>Sample Prepared By</label>
              <input type="text" class="trial-sample-prepared-by" list="customerDatalist" value="${escapeHtml(mt.samplePreparedBy)}" placeholder="-" ${isEditing ? '' : 'readonly'}>
            </div>
            <div class="field" style="margin-bottom:0;">
              <label>Test Date</label>
              <input type="date" class="trial-test-date" value="${escapeHtml(mt.testDate)}" ${isEditing ? '' : 'readonly'}>
            </div>
            <div class="field" style="margin-bottom:0;">
              <label>Test Location</label>
              <input type="text" class="trial-test-location" list="customerDatalist" value="${escapeHtml(mt.testLocation)}" placeholder="-" ${isEditing ? '' : 'readonly'}>
            </div>
          </div>
          <div class="field" style="margin-bottom:0;margin-top:12px;">
            <label>Test Participants</label>
            <div class="trial-participants-list">${trialStringListHtml(mt.testParticipants, isEditing, 'trial-participant-input', 'test-participant', 'e.g. Yano', 'salesRepDatalist')}</div>
          </div>
          <div class="trial-part2-box">
            <div class="trial-part-title">Part 2</div>
            <div class="field">
              <label>Cooking Method</label>
              <input type="text" class="trial-cooking-method" list="cookingMethodDatalist" value="${escapeHtml(mt.cookingMethod)}" placeholder="e.g. Microwave" ${isEditing ? '' : 'readonly'}>
              <div style="margin-top:8px;">
                ${trialStringListHtml(mt.cookingMethodSteps, isEditing, 'trial-cooking-step-input', 'cooking-step', 'e.g. Deep Fry 170°C, 5 Mins.')}
              </div>
            </div>
            <div class="field">
              <label>Products Being Compared (up to ${TRIAL_MAX_PRODUCTS})</label>
              ${productCardsGrid}
              ${isEditing ? `
                <div class="project-add-row" style="margin-top:12px;">
                  <select class="trial-add-recipe-select" ${atMax ? 'disabled' : ''}>
                    <option value="">${atMax ? `Maximum ${TRIAL_MAX_PRODUCTS} products reached` : (availableRecipes.length ? 'Select a product to add…' : 'No more recipes available')}</option>
                    ${availableRecipes.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(recipeDisplayLabel(r))}</option>`).join('')}
                  </select>
                  <button class="btn btn-sm" data-role="add-trial-recipe" ${atMax ? 'disabled' : ''}>+ Add</button>
                </div>
                <div class="project-add-row" style="margin-top:8px;">
                  <input type="text" class="trial-add-manual-input" placeholder="Or type a product name manually (e.g. a competitor sample)…" maxlength="120" ${atMax ? 'disabled' : ''}>
                  <button class="btn btn-sm" data-role="add-trial-manual" ${atMax ? 'disabled' : ''}>+ Add</button>
                </div>
              ` : ''}
            </div>
            <div class="field">
              <div class="teval-head">
                <label>Sensory Evaluation</label>
                ${evalTargets.length ? `<div class="teval-zoom-bar" role="group" aria-label="Zoom the table">
                  <button type="button" class="btn btn-sm" data-role="teval-zoom-out" title="Zoom out">−</button>
                  <span class="teval-zoom-pct">100%</span>
                  <button type="button" class="btn btn-sm" data-role="teval-zoom-in" title="Zoom in">+</button>
                  <button type="button" class="btn btn-sm" data-role="teval-zoom-fit" title="Fit the whole table to the screen width">Fit</button>
                </div>` : ''}
              </div>
              ${evalTargets.length ? `
              <div class="trial-eval-scroll" style="overflow-x:auto;--teval-paper-w:${TRIAL_TABLE_W}px;" data-paper-w="${TRIAL_TABLE_W}">
                <table class="compare-table teval-print-hide-scores">
                  ${trialColgroup}
                  <thead><tr><th class="teval-sticky-1">Criteria</th><th class="teval-sticky-2"></th>${evalHeaderCells}<th class="recipe-boundary">Note</th></tr></thead>
                  <tbody>${fixedCriteriaRowsHtml}${testResultRowHtml}</tbody>
                </table>
              </div>
              <div class="trial-scrollbar-proxy"><div class="trial-scrollbar-proxy-inner"></div></div>
              ${evaluatorCommentsHtml}
              ${addCriteriaBtnHtml}
              ` : '<div class="overview-empty">Add a product above first</div>'}
            </div>

            ${trialSheetsHtml(t, isEditing)}

            <div class="field" style="margin-bottom:0;">
              <label>Note</label>
              <div class="mu-field-with-translate" style="width:auto;">
                <textarea class="trial-part2-note" ${isEditing ? '' : 'readonly'} placeholder="Anything else worth noting">${escapeHtml(mt.note)}</textarea>
                ${isEditing ? `<button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>` : ''}
              </div>
            </div>
            ${activity.length ? `<div class="reflist-item-meta" style="margin-top:10px;">${activity.join(' &nbsp;|&nbsp; ')}</div>` : ''}
          </div>`}
        </div>
      </div>
    `;
    })).join('');
    return groupProject ? `<div class="trial-project-group-header">${icon('folder', 14)} <span class="trial-project-group-name">${escapeHtml(groupProject.name || 'Untitled project')}</span><button type="button" class="btn btn-sm trial-project-export-btn" data-role="export-project-excel" data-project-id="${escapeHtml(groupProject.id)}" title="Export every test of this project into one Excel file (newest first)">${icon('download', 14)} Export Excel</button></div>${cardsHtml}` : cardsHtml;
  }).join('');

  container.querySelectorAll('[data-role="export-project-excel"]').forEach(btn => {
    btn.addEventListener('click', () => exportProjectTrialsToExcel(btn.dataset.projectId));
  });

  container.querySelectorAll('.part-block[data-trial-id]').forEach(block => {
    const id = block.dataset.trialId;
    const t = trials.find(x => x.id === id);
    if(!t) return;
    const isEditing = id === trialEditingId;

    block.querySelector('.part-toggle-btn').addEventListener('click', () => {
      if(trialExpandedIds.has(id)) trialExpandedIds.delete(id);
      else trialExpandedIds.add(id);
      renderTrialsList();
    });

    if(isEditing){
      // a formula being typed in a table redraws it when focus leaves, which would swallow the click: keep the focus
      block.querySelector('[data-role="save-trial"]')?.addEventListener('mousedown', e => e.preventDefault());
      block.querySelector('[data-role="save-trial"]')?.addEventListener('click', () => {
        if(!saveOpenSheet(t)) return;   // the table is saved with the evaluation; stay here if it cannot be
        trialEditingId = null;
        logActivityEvent('updated', 'trial', trialLabel(t), diffMainFields(trialEditSnapshotBefore, { label: trialLabel(t) }, TRIAL_DIFF_FIELDS));
        trialEditSnapshotBefore = null;
        renderTrialsList();
      });
    }else{
      block.querySelector('[data-role="edit-trial"]')?.addEventListener('mousedown', e => e.preventDefault());
      block.querySelector('[data-role="edit-trial"]')?.addEventListener('click', async () => {
        if(!await leaveSheetEdit()) return;
        const now = trials.find(x => x.id === id);   // the list may have been updated while the question was open
        if(!now) return;
        trialEditingId = id;
        trialExpandedIds.add(id);
        trialEditSnapshotBefore = { label: trialLabel(now) };
        renderTrialsList();
      });
    }

    try{ wireTrialSheets(block, t, isEditing, renderTrialsList); }catch(err){ console.error('Forge: could not wire the Excel sheets of test', t.id, err); }

    wireProjectMore(block);
    // the menu opens leftwards; where the "..." button sits near the left edge of the test, open it rightwards
    block.querySelector('.trial-more > .btn')?.addEventListener('click', e => {
      const menu = e.currentTarget.nextElementSibling;
      if(menu.hidden) return;
      menu.classList.remove('from-left');
      menu.classList.toggle('from-left', menu.getBoundingClientRect().left < block.getBoundingClientRect().left);
    });

    block.querySelector('[data-role="start-evaluation"]')?.addEventListener('click', () => {
      if(!currentUser?.email) return;
      const productIds = trialEvalTargets(t).map(p => p.id);
      if(!productIds.length) return;
      trialExpandedIds.add(id);
      openEvalWizard(id, productIds);
      renderTrialsList();
    });

    block.querySelector('[data-role="open-trial-summary"]')?.addEventListener('click', () => {
      openTrialSummaryModal(id);
      renderTrialsList();
    });

    block.querySelector('[data-role="open-trial-share"]')?.addEventListener('click', async () => {
      await openTrialShareModal(id);
    });

    block.querySelector('[data-role="export-trial-excel"]')?.addEventListener('click', () => {
      exportTrialToExcel(t);
    });

    block.querySelector('[data-role="print-trial"]')?.addEventListener('click', () => {
      const pageLabel = `Test Result — ${trialProductNames(t)}`;
      const restoreTitle = setPrintDocumentTitle(pageLabel);
      block.classList.add('printing-only');
      const cleanup = () => {
        block.classList.remove('printing-only');
        restoreTitle();
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.print();
    });

    block.querySelector('[data-role="delete-trial"]')?.addEventListener('click', async () => {
      if(!canDeleteRecord(t)){ tell(deleteNotAllowedMessage('test result', t)); return; }
      if(!await askConfirm('Delete this test result? This cannot be undone.', { title: 'Delete test result?', ok: 'Delete', danger: true })) return;
      requestAuthConfirm(
        'Confirm Identity to Delete',
        'Enter your password to delete this test result.',
        () => {
          const deletedLabel = trialLabel(t);
          trials = trials.filter(x => x.id !== t.id);
          moveToTrash('trials', t.id, t, deletedLabel);
          deleteTrialFromCloud(t.id);
          logActivityEvent('deleted', 'trial', deletedLabel);
          renderTrialsList();
        }
      );
    });

    const combinedCountNow = () => (t.recipeIds || []).length + (t.manualProducts || []).length;

    block.querySelectorAll('[data-role="remove-trial-recipe"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const recipeId = btn.dataset.recipeId;
        t.recipeIds = (t.recipeIds || []).filter(x => x !== recipeId);
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });

    const addRecipeSelect = block.querySelector('.trial-add-recipe-select');
    block.querySelector('[data-role="add-trial-recipe"]')?.addEventListener('click', () => {
      const recipeId = addRecipeSelect.value;
      if(!recipeId || combinedCountNow() >= TRIAL_MAX_PRODUCTS) return;
      if(!Array.isArray(t.recipeIds)) t.recipeIds = [];
      t.recipeIds.push(recipeId);
      scheduleTrialSave(t);
      renderTrialsList();
    });

    block.querySelectorAll('[data-role="duplicate-trial-manual"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if(combinedCountNow() >= TRIAL_MAX_PRODUCTS) return;
        const manualId = btn.dataset.manualId;
        const source = (t.manualProducts || []).find(x => x.id === manualId);
        if(!source) return;
        const copy = { ...source, id: uid() };
        if(!Array.isArray(t.manualProducts)) t.manualProducts = [];
        t.manualProducts.push(copy);
        // Photos live in t.productData keyed by product id -- deep-copy them
        // under the new id (with fresh photo ids too) so editing/removing a
        // photo on one copy never touches the other's.
        const sourcePhotos = normalizeTrialPhotos(getTrialProductData(t, manualId));
        if(sourcePhotos.length){
          getTrialProductData(t, copy.id).photos = sourcePhotos.map(p => ({ ...p, id: uid() }));
        }
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });
    block.querySelectorAll('[data-role="remove-trial-manual"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const manualId = btn.dataset.manualId;
        t.manualProducts = (t.manualProducts || []).filter(x => x.id !== manualId);
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });

    const addManualInput = block.querySelector('.trial-add-manual-input');
    const addManualEntry = () => {
      const name = (addManualInput?.value || '').trim();
      if(!name || combinedCountNow() >= TRIAL_MAX_PRODUCTS) return;
      if(!Array.isArray(t.manualProducts)) t.manualProducts = [];
      t.manualProducts.push(blankManualTrialProduct(name));
      scheduleTrialSave(t);
      renderTrialsList();
    };
    block.querySelector('[data-role="add-trial-manual"]')?.addEventListener('click', addManualEntry);
    addManualInput?.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); addManualEntry(); }
    });

    block.querySelectorAll('[data-manual-id]').forEach(card => {
      const manualId = card.dataset.manualId;
      const mp = (t.manualProducts || []).find(x => x.id === manualId);
      if(!mp) return;
      card.querySelectorAll('.tmanual-field').forEach(input => {
        input.addEventListener('change', e => {
          mp[e.target.dataset.field] = e.target.value.trim();
          scheduleTrialSave(t);
          // Sensory Evaluation's own header (evalHeaderCells) shows this
          // product's name/code -- re-render so editing it up here is
          // reflected there right away instead of only after some other
          // action happens to re-render the list.
          if(e.target.dataset.field === 'name' || e.target.dataset.field === 'code') renderTrialsList();
        });
      });
    });

    if(isEditing){
      block.querySelector('.trial-linked-project')?.addEventListener('change', e => {
        t.linkedProjectId = e.target.value;
        scheduleTrialSave(t);
        renderTrialsList(); // Customer field derives from the newly-picked project
      });
      block.querySelector('.trial-sample-prepared-by')?.addEventListener('change', e => { t.samplePreparedBy = e.target.value.trim(); scheduleTrialSave(t); });
      block.querySelector('.trial-test-date')?.addEventListener('change', e => { t.testDate = e.target.value; scheduleTrialSave(t); });
      block.querySelector('.trial-test-location')?.addEventListener('change', e => { t.testLocation = e.target.value.trim(); scheduleTrialSave(t); });

      // Picking a Cooking Method that has Steps on file (see Reference
      // Lists) pulls them in as a starting point — same autofill as
      // Projects' own Cooking Condition field — still a plain editable
      // step list afterward, not locked to whatever the reference list
      // says (see the add/remove/edit wiring below).
      block.querySelector('.trial-cooking-method')?.addEventListener('change', e => {
        t.cookingMethod = e.target.value.trim();
        const match = metaLists.cookingMethods.find(m => metaItemName(m) === t.cookingMethod);
        if(match && (match.steps || []).length){
          t.cookingMethodSteps = [...match.steps];
        }
        scheduleTrialSave(t);
        renderTrialsList();
      });
      block.querySelector('.trial-part2-note')?.addEventListener('change', e => {
        t.note = e.target.value.trim();
        scheduleTrialSave(t);
      });

      // Test Participants and Cooking Method are both a plain numbered list
      // of strings — same add/remove/edit wiring, just different field
      // names and data-roles (see trialStringListHtml).
      [
        { field: 'testParticipants', inputClass: 'trial-participant-input', role: 'test-participant' },
        { field: 'cookingMethodSteps', inputClass: 'trial-cooking-step-input', role: 'cooking-step' }
      ].forEach(({ field, inputClass, role }) => {
        block.querySelector(`[data-role="add-${role}"]`)?.addEventListener('click', () => {
          if(!Array.isArray(t[field])) t[field] = [];
          t[field].push('');
          scheduleTrialSave(t);
          renderTrialsList();
        });
        block.querySelectorAll(`[data-role="remove-${role}"]`).forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.idx, 10);
            if(!Array.isArray(t[field])) return;
            t[field].splice(idx, 1);
            scheduleTrialSave(t);
            renderTrialsList();
          });
        });
        block.querySelectorAll(`.${inputClass}`).forEach((input, idx) => {
          input.addEventListener('change', () => {
            if(!Array.isArray(t[field])) t[field] = [];
            t[field][idx] = input.value.trim();
            scheduleTrialSave(t);
          });
        });
      });
    }

    block.querySelectorAll('.trial-product-photo-input').forEach(input => {
      input.addEventListener('change', async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if(!file) return;
        const pd = getTrialProductData(t, input.dataset.productId);
        const photos = normalizeTrialPhotos(pd);
        if(photos.length >= TRIAL_PHOTO_MAX) return;
        photos.push({ id: uid(), dataUrl: await resizeImageFile(file, 500), caption: file.name });
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });
    block.querySelectorAll('[data-role="remove-trial-photo"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pd = getTrialProductData(t, btn.dataset.productId);
        const photos = normalizeTrialPhotos(pd);
        const idx = photos.findIndex(p => p.id === btn.dataset.photoId);
        if(idx !== -1) photos.splice(idx, 1);
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });
    block.querySelectorAll('.trial-photo-caption-input').forEach(input => {
      input.addEventListener('change', () => {
        const pd = getTrialProductData(t, input.dataset.productId);
        const photos = normalizeTrialPhotos(pd);
        const photo = photos.find(p => p.id === input.dataset.photoId);
        if(photo) photo.caption = input.value.trim();
        scheduleTrialSave(t);
      });
    });

    // Products Being Compared's cards have no scrollbar of their own (see
    // "trial-cards-scroll" above) -- they just mirror the evaluation
    // table's scrollLeft here. The table's own native scrollbar is hidden
    // too (see .trial-eval-scroll in style.css) in favor of the sticky
    // "trial-scrollbar-proxy" bar below it, so there's exactly one visible,
    // reachable scrollbar driving all three instead of one buried below
    // the fold and two more doing the same job independently.
    {
      const cardsScroll = block.querySelector('.trial-cards-scroll');
      const evalScroll = block.querySelector('.trial-eval-scroll');
      const proxy = block.querySelector('.trial-scrollbar-proxy');
      const proxyInner = block.querySelector('.trial-scrollbar-proxy-inner');
      if(evalScroll && proxy && proxyInner){
        function syncTrialScrollbarProxy(){
          const needsScroll = evalScroll.scrollWidth > evalScroll.clientWidth + 1;
          proxy.style.display = needsScroll ? 'block' : 'none';
          proxyInner.style.width = evalScroll.scrollWidth + 'px';
        }
        syncTrialScrollbarProxy();
        registerTrialScrollbarProxySync(syncTrialScrollbarProxy);
        evalScroll.addEventListener('scroll', () => {
          if(cardsScroll) cardsScroll.scrollLeft = evalScroll.scrollLeft;
          proxy.scrollLeft = evalScroll.scrollLeft;
        });
        proxy.addEventListener('scroll', () => { evalScroll.scrollLeft = proxy.scrollLeft; });

        // Zoom out / in (or Fit the whole table to the width) -- screen only, via the --teval-zoom CSS variable.
        const zs = trialEvalZoomState[id] || (trialEvalZoomState[id] = { zoom: 1, fit: false });
        const zoomBar = block.querySelector('.teval-zoom-bar');
        const applyTrialEvalZoom = () => {
          const paperW = parseFloat(evalScroll.dataset.paperW) || 0;
          let scale = zs.zoom;
          if(zs.fit && paperW && evalScroll.clientWidth > 0) scale = Math.min(1, evalScroll.clientWidth / paperW);
          scale = Math.max(0.3, Math.min(1.5, scale));
          block.style.setProperty('--teval-zoom', String(scale));
          if(zoomBar){
            zoomBar.querySelector('.teval-zoom-pct').textContent = Math.round(scale * 100) + '%';
            zoomBar.querySelector('[data-role="teval-zoom-fit"]').classList.toggle('active', zs.fit);
          }
          syncTrialScrollbarProxy();
        };
        zoomBar?.addEventListener('click', e => {
          const btn = e.target.closest('[data-role]');
          if(!btn) return;
          const current = parseFloat(block.style.getPropertyValue('--teval-zoom')) || 1;
          if(btn.dataset.role === 'teval-zoom-fit'){
            zs.fit = !zs.fit;
            if(!zs.fit) zs.zoom = 1;
          } else {
            zs.fit = false;
            zs.zoom = Math.round((current + (btn.dataset.role === 'teval-zoom-in' ? 0.1 : -0.1)) * 10) / 10;
          }
          applyTrialEvalZoom();
        });
        registerTrialScrollbarProxySync(applyTrialEvalZoom);
        applyTrialEvalZoom();
      }
    }

    block.querySelectorAll('.teval-sensory').forEach(el => {
      el.addEventListener('change', () => {
        const pd = getTrialProductData(t, el.dataset.productId);
        pd[el.dataset.field] = el.value.trim();
        scheduleTrialSave(t);
      });
    });
    block.querySelectorAll('.teval-improve').forEach(el => {
      el.addEventListener('change', () => {
        const pd = getTrialProductData(t, el.dataset.productId);
        pd[el.dataset.field] = el.value.trim();
        scheduleTrialSave(t);
      });
    });
    block.querySelectorAll('.teval-criteria-note').forEach(el => {
      el.addEventListener('change', () => {
        const notes = getCriteriaNotes(t, el.dataset.bucket);
        notes[el.dataset.criteriaId] = el.value.trim();
        scheduleTrialSave(t);
      });
    });
    block.querySelectorAll('[data-role="teval-testresult"]').forEach(el => {
      el.addEventListener('change', () => {
        const pd = getTrialProductData(t, el.dataset.productId);
        const mine = getMyEvaluation(pd);
        mine.testResult = el.value;
        registerEvaluationParticipant(t);
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });
    block.querySelectorAll('.mu-field-with-translate').forEach(wireTrialTranslateButton);
    block.querySelectorAll('[data-role="ref-sample"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pd = getTrialProductData(t, btn.dataset.productId);
        pd.referenceSample = !pd.referenceSample;
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });
    block.querySelectorAll('.trial-criteria-label-input').forEach(input => {
      input.addEventListener('change', () => {
        const criteria = getEvaluationCriteria(t);
        const c = criteria.find(x => x.id === input.dataset.criteriaId);
        if(c) c.label = input.value.trim();
        scheduleTrialSave(t);
        renderTrialsList(); // Improvement Guidelines' read-only label mirrors this right away
      });
    });
    block.querySelectorAll('[data-role="remove-trial-criteria"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const criteria = getEvaluationCriteria(t);
        t.evaluationCriteria = criteria.filter(x => x.id !== btn.dataset.criteriaId);
        scheduleTrialSave(t);
        renderTrialsList();
      });
    });
    // Sensory Evaluation and Improvement Guidelines both read the same
    // ordered list (see getEvaluationCriteria), so reordering a row here
    // reorders both tables' rows at once.
    const moveTrialCriteria = (criteriaId, delta) => {
      const criteria = getEvaluationCriteria(t);
      const idx = criteria.findIndex(x => x.id === criteriaId);
      const target = idx + delta;
      if(idx === -1 || target < 0 || target >= criteria.length) return;
      [criteria[idx], criteria[target]] = [criteria[target], criteria[idx]];
      scheduleTrialSave(t);
      renderTrialsList();
    };
    block.querySelectorAll('[data-role="move-trial-criteria-up"]').forEach(btn => {
      btn.addEventListener('click', () => moveTrialCriteria(btn.dataset.criteriaId, -1));
    });
    block.querySelectorAll('[data-role="move-trial-criteria-down"]').forEach(btn => {
      btn.addEventListener('click', () => moveTrialCriteria(btn.dataset.criteriaId, 1));
    });
    const addCriteriaInput = block.querySelector('.trial-add-criteria-input');
    const addCriteriaEntry = explicitLabel => {
      const label = explicitLabel !== undefined ? explicitLabel : (addCriteriaInput?.value || '').trim();
      getEvaluationCriteria(t).push({ id: uid(), label });
      scheduleTrialSave(t);
      renderTrialsList();
    };
    block.querySelector('[data-role="add-trial-criteria"]')?.addEventListener('click', () => addCriteriaEntry());
    addCriteriaInput?.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); addCriteriaEntry(); }
    });
    // Picking an option adds it immediately (no separate "+ Add" click) --
    // same instant-apply feel as a native <select>, then resets back to the
    // placeholder so it's ready to pick another one right after.
    block.querySelector('.trial-criteria-pick-select')?.addEventListener('change', e => {
      if(!e.target.value) return;
      addCriteriaEntry(e.target.value);
      e.target.value = '';
    });
    // Sensory Evaluation/Test Result are filled in through the "Perform
    // Evaluation" wizard now (see renderEvaluationWizard/wireEvaluationWizard),
    // a separate body-appended overlay rather than inline cells here.
  });

  renderEvaluationWizard();
  renderTrialSummaryModal();
  renderTrialShareModal();
  renderShareResponsePreviewModal();
  renderBulkPrintModal();
}

// Body-appended overlay (same pattern as trials-summary.js's own Summary
// Test modal) for picking which Test Results to print together, instead
// of one at a time via each row's own Print button. Starts with nothing
// selected -- per explicit request, this is a deliberate pick, not a
// "print everything, uncheck a few" default.
function renderBulkPrintModal(){
  const existing = document.getElementById('trialsBulkPrintOverlay');
  if(!bulkPrintOpen){ existing?.remove(); return; }
  // Newest test date first, same order the List view itself uses --
  // confirmed with the user rather than assumed, since a printed report
  // could just as easily read better oldest-first.
  const sorted = [...trials].sort((a,b) => (b.testDate || '').localeCompare(a.testDate || '') || (b.updatedAt - a.updatedAt));
  const groups = groupTrialsByProject(sorted);

  const overlay = existing || document.createElement('div');
  overlay.id = 'trialsBulkPrintOverlay';
  overlay.className = 'eval-wizard-overlay';
  if(!existing){
    document.body.appendChild(overlay);
    // Read-only picker, nothing typed here to accidentally lose -- same
    // click-outside-closes behavior as the Summary Test modal.
    let mousedownOnOverlay = false;
    overlay.addEventListener('mousedown', e => { mousedownOnOverlay = e.target === overlay; });
    overlay.addEventListener('click', e => {
      if(mousedownOnOverlay && e.target === overlay){ bulkPrintOpen = false; renderBulkPrintModal(); }
      mousedownOnOverlay = false;
    });
  }

  const rowHtml = t => {
    const mt = migrateTrial(t);
    const linkedRecipes = (t.recipeIds || []).map(id => recipes.find(r => r.id === id)).filter(Boolean);
    const manualProducts = t.manualProducts || [];
    const names = [...linkedRecipes.map(r => recipeDisplayLabel(r)), ...manualProducts.map(mp => mp.name || 'Untitled')];
    return `
      <label class="trial-bulk-print-row">
        <input type="checkbox" class="trial-bulk-print-cb" data-trial-id="${escapeHtml(t.id)}" ${bulkPrintSelectedIds.has(t.id) ? 'checked' : ''}>
        <div>
          <div class="trial-bulk-print-date">${mt.testDate ? 'Tested ' + escapeHtml(formatDateLong(mt.testDate)) : 'Untitled test'}</div>
          <div class="trial-bulk-print-products">${names.length ? escapeHtml(names.join(', ')) : 'No products added yet'}</div>
        </div>
      </label>
    `;
  };

  overlay.innerHTML = `
    <div class="eval-wizard-card">
      <div class="eval-wizard-header">
        <div class="eval-wizard-title">Forge · Print Sample Evaluation</div>
        <button type="button" class="eval-wizard-close" data-role="bulk-print-close" title="Close">${icon('x')}</button>
      </div>
      <div style="font-size:13px;color:var(--text-dim);margin-bottom:10px;">Choose which tests to print — newest to oldest by test date.</div>
      <div style="margin-bottom:10px;display:flex;gap:8px;">
        <button type="button" class="btn btn-sm" data-role="bulk-print-select-all">Select All</button>
        <button type="button" class="btn btn-sm" data-role="bulk-print-select-none">Select None</button>
      </div>
      ${trials.length === 0 ? '<div class="overview-empty">No test results yet</div>' : groups.map(g => {
        const groupProject = g.projectId ? projects.find(pr => pr.id === g.projectId) : null;
        return `
          ${groupProject ? `<div class="trial-project-group-header">${icon('folder', 14)} ${escapeHtml(groupProject.name || 'Untitled project')}</div>` : ''}
          ${g.trials.map(rowHtml).join('')}
        `;
      }).join('')}
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">
        <button type="button" class="btn btn-sm" data-role="bulk-print-cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" data-role="bulk-print-go" ${bulkPrintSelectedIds.size ? '' : 'disabled'}>${icon('printer', 14)} Print (${bulkPrintSelectedIds.size})</button>
      </div>
    </div>
  `;

  overlay.querySelector('[data-role="bulk-print-close"]')?.addEventListener('click', () => { bulkPrintOpen = false; renderBulkPrintModal(); });
  overlay.querySelector('[data-role="bulk-print-cancel"]')?.addEventListener('click', () => { bulkPrintOpen = false; renderBulkPrintModal(); });
  overlay.querySelector('[data-role="bulk-print-select-all"]')?.addEventListener('click', () => { bulkPrintSelectedIds = new Set(trials.map(t => t.id)); renderBulkPrintModal(); });
  overlay.querySelector('[data-role="bulk-print-select-none"]')?.addEventListener('click', () => { bulkPrintSelectedIds = new Set(); renderBulkPrintModal(); });
  overlay.querySelectorAll('.trial-bulk-print-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      if(cb.checked) bulkPrintSelectedIds.add(cb.dataset.trialId);
      else bulkPrintSelectedIds.delete(cb.dataset.trialId);
      renderBulkPrintModal();
    });
  });
  overlay.querySelector('[data-role="bulk-print-go"]')?.addEventListener('click', () => {
    const ids = [...bulkPrintSelectedIds];
    // Close the picker BEFORE printing, not after -- window.print() blocks
    // script execution until the print dialog is dismissed, so closing it
    // first is what keeps the checklist itself from still being on screen
    // (and at risk of showing up in the print preview) while that dialog
    // is open.
    bulkPrintOpen = false;
    renderBulkPrintModal();
    printSelectedTrials(ids);
  });
}

// Prints more than one Test Result at once, reusing the same
// .printing-only mechanism as each row's own Print button (see
// [data-role="print-trial"] above and .printing-only in style.css) --
// tagging more than one block just means more than one stays visible.
function printSelectedTrials(ids){
  const idSet = new Set(ids);
  if(!idSet.size) return;
  // Only the List view (not Summary Table) renders one .part-block per
  // test for .printing-only to target -- switch to it first if needed,
  // same requirement the per-row Print button already has implicitly
  // (it only ever appears in List view).
  if(trialsViewMode !== 'list'){
    trialsViewMode = 'list';
    document.querySelectorAll('#trialsViewToggle .view-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === trialsViewMode));
    const exportBtn = document.getElementById('btnExportTrialsSummary');
    if(exportBtn) exportBtn.style.display = 'none';
  }
  trialPrintIds = idSet;
  renderTrialsList();
  const container = document.getElementById('trialsList');
  if(!container){ trialPrintIds = new Set(); return; }
  const order = [...trials]
    .filter(t => idSet.has(t.id))
    .sort((a,b) => (b.testDate || '').localeCompare(a.testDate || '') || (b.updatedAt - a.updatedAt));
  // The CSS only hides untagged blocks -- it doesn't reorder the tagged
  // ones, so getting them to print in the chosen (test-date) order takes
  // physically reordering the DOM too. appendChild on an element that's
  // already inside this container MOVES it rather than cloning it, so
  // looping in the desired order and re-appending each one lines them up
  // correctly without losing any of their existing content/listeners.
  // renderTrialsList() below (afterprint) rebuilds the normal grouped-by-
  // project order fresh, so nothing needs to be manually put back.
  order.forEach(t => {
    const block = container.querySelector(`.part-block[data-trial-id="${t.id}"]`);
    if(!block) return;
    block.classList.add('printing-only');
    container.appendChild(block);
  });
  const pageLabel = order.length === 1 ? `Test Result — ${trialProductNames(order[0])}` : `Sample Evaluation (${order.length} tests)`;
  const restoreTitle = setPrintDocumentTitle(pageLabel);
  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    restoreTitle();
    trialPrintIds = new Set();
    renderTrialsList();
  };
  window.addEventListener('afterprint', cleanup);
  // the pictures of a test drawn just now have to be ready before the page is printed
  Promise.all([...container.querySelectorAll('.printing-only img')].map(img => img.decode().catch(() => {}))).then(() => window.print());
}

function attachTrialsListener(){
  unsubscribeTrials = onSnapshot(trialsCol, snapshot => {
    trials = snapshot.docs.map(d => d.data());
    trials.forEach(t => {
      if(!Array.isArray(t.photos)) t.photos = [];
      if(!Array.isArray(t.evaluation)) t.evaluation = [];
    });
    trialsLoaded = true;
    migrateTrialsFromRecipes();
    if(mainFeatureView === 'trials') renderTrialsList();
  }, err => {
    console.error('Forge: trials listener error', err);
    showCloudError('Failed to load test results from Firebase: ' + err.message);
  });
}

// Tears down the trials Firestore listener and resets all Trials state to
// empty — called from the shared sign-out handler in app.js, kept here so
// that handler doesn't need write access to bindings this module owns.
export function resetTrialsState(){
  if(unsubscribeTrials){ unsubscribeTrials(); unsubscribeTrials = null; }
  trialsLoaded = false;
  trialsMigrated = false;
  trials = [];
}

// For the "what is this person doing" popup on the top-bar avatars: the test being edited, else the last one expanded.
export function presenceTrialActivity(){
  const find = id => trials.find(x => x.id === id);
  if(trialEditingId){
    const t = find(trialEditingId);
    if(t) return { item: trialLabel(t), mode: 'editing' };
  }
  const ids = [...trialExpandedIds];
  for(let i = ids.length - 1; i >= 0; i--){
    const t = find(ids[i]);
    if(t) return { item: trialLabel(t), mode: 'viewing' };
  }
  return null;
}

export { trials, trialExpandedIds, unsubscribeTrials, attachTrialsListener };
