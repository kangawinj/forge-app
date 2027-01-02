import { EMPTY, formatDateShort,
  escapeHtml, icon, logActivityEvent,
  playContentTransition, mainFeatureView, diffMainFields, requestAuthConfirm,
  formatActivityDateTime, sampleSubmissionsCol, showCloudError,
  productList, compositionSummaryText, isCurrentUserAdmin, metaLists, metaItemName, bangkokTodayStr,
  moveToTrash, canDeleteRecord, deleteNotAllowedMessage, resizeImageFile
} from './app.js';
import { openLogoLightbox } from './reflists.js';
import { wireSuggestKeys } from './suggest-keys.js';
import {
  onSnapshot, doc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  SUBMISSION_DECISION_OPTIONS, SUBMISSION_DEV_STATUS_OPTIONS, submissionLabel, sampleIdFor,
  backfillSampleSeqs, blankSample, blankDocs, normalizeDocs, blankSubmission, migrateSubmission,
  saveSubmissionToCloud, scheduleSubmissionSave, issueSubmissionFormNo,
  duplicateSubmission, contactPersonLabel, fullPersonName, linkedProduct, sampleProductName, productPickerLabel, fuzzyProductMatches,
  getSharedProductSuggestBox, closeProductSuggestBox, allProductMatches, toNum, computeQuantitySummary,
  computeFollowUpSummary, overallAvg, needsRenumber, planRenumber, applyRenumber, sampleSpec, formatMoney, moneyNumber
} from './sampleSubmissions-data.js';
import { exportSampleSubmissionsToExcel, exportSubmissionToExcel } from './sampleSubmissions-excel.js';
import { submissionDirReady, submissionDirIfGranted, saveSubmissionToDrive, pullExcelEdits } from './sampleSubmissions-drive.js';
import { openShipDoc, rememberShipper, lastShipper } from './sampleSubmissions-docs.js';
import { allergenCellHtml, openAllergenPopover, splitAllergens } from './sampleSubmissions-allergens.js';
import { wireGridKeys } from './sampleSubmissions-nav.js';
import { refreshHomeAlerts } from './home-alerts.js';
import { submissionsByDate, statusChipHtml, statusFiltersHtml, isWaitingFeedback, sideListHtml, readSectionHtml, readHeaderHtml, headActionsHtml, wireMoreMenu } from './sampleSubmissions-read.js';
import { askConfirm, tell } from './dialogs.js';
import { rememberUndo } from './undo-keys.js';

let submissions = [];
let submissionExpandedIds = new Set();
let submissionEditingId = null;
// On a computer the page is split: every submission in a list on the left, the chosen one on the right. On narrower screens
// it stays one column of blocks that open and close.
const SPLIT = window.matchMedia('(min-width:1101px)');
let submissionSelectedId = null;
let submissionSearch = '';
let submissionWaitingOnly = false;   // the "Waiting feedback" filter above the list
SPLIT.addEventListener('change', () => {
  if(document.getElementById('submissionsList') && !window.matchMedia('print').matches) mountSampleSubmissionsView();
});
let samplesFullId = null;   // submission whose samples table is shown over the whole app window (the Expand button)
const ICON_EXPAND = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg> Expand';
const ICON_COLLAPSE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg> Collapse';
// Esc leaves the full-window table, unless a pop-up on top of it is what should close
document.addEventListener('keydown', e => {
  if(e.key !== 'Escape' || document.querySelector('.modal-overlay.open, .ssub-allergen-pop, .ssample-suggestions.open, #logoLightbox')) return;
  document.querySelector('.ssub-full [data-role="samples-fullscreen"]')?.click();
});
let unsubscribeSubmissions = null;
let submissionsLoaded = false;
// docs (see blankDocs/normalizeDocs below) is a checklist object, not a
// plain string like every other field here -- diffMainFields' generic
// String(before) !== String(after) comparison would just show
// "[object Object]" for it, so it's left out of the audit-log diff.
const SUBMISSION_DIFF_FIELDS = {
  formNo: 'Form No.', docDate: 'Doc. Date', courier: 'Courier',
  customer: 'Customer', projectLead: 'Project Lead', expectedReceipt: 'Expected Receipt',
  trackingNo: 'Tracking No.', destination: 'Destination', coordinator: 'Coordinator',
  deliveryCompany: 'Samples Delivery Company', deliveryLocation: 'Samples Delivery Location', shipmentStorage: 'Storage', purpose: 'Purpose',
  presentDate: 'Present. Date', receiver: 'Receiver',
  handling: 'Handling', status: 'Status', feedbackOwner: 'Feedback Owner',
  feedbackDue: 'Feedback Due', nextReview: 'Next Review', notes: 'Notes',
  shipperName: 'Shipper', shipperAddress: 'Shipper Address', consigneeName: 'Consignee', consigneeAddress: 'Consignee Address',
  cartons: 'No. of Cartons', grossWeightKg: 'Gross Weight (kg)', cartonSize: 'Carton Size', countryOfOrigin: 'Country of Origin',
  hsCode: 'HS Code', invoiceCurrency: 'Invoice Currency', exportReason: 'Reason for Export'
};
let submissionEditSnapshotBefore = null;

// Samples Delivery: pick the Company first (any company of the Company Directory), then one of that company's Locations
// ("Location name — address"). The Customer's own company and its first location are filled in when the Customer is chosen.
function companyLocations(companyName){
  const c = metaLists.customers.find(x => metaItemName(x) === (companyName || '').trim());
  if(!c) return [];
  return (c.locations || []).map((name, i) => [name, ((c.locationAddresses || [])[i] || '').trim()].filter(Boolean).join(' — ')).filter(Boolean);
}
// the Location drop-down's options for a company (keeps a value saved earlier that is not in the list, e.g. typed by hand)
function locationSelectOptionsHtml(companyName, current){
  const opts = companyLocations(companyName);
  const hint = !(companyName || '').trim() ? '— Choose a company first —' : (opts.length ? '— Choose a location —' : '— No saved location for this company —');
  return `<option value="">${hint}</option>`
    + (current && !opts.includes(current) ? `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>` : '')
    + opts.map(o => `<option value="${escapeHtml(o)}"${o === current ? ' selected' : ''}>${escapeHtml(o)}</option>`).join('');
}


// Which columns of the samples table are on screen. Remembered on this device; Excel and print always carry them all.
const COLUMN_SETS = [['s', 'Summary'], ['p', 'Product spec'], ['m', 'Price and MOQ'], ['all', 'All columns']];
let columnSet = 's';
try{ columnSet = localStorage.getItem('forgeSampleCols') || 's'; }catch(e){ /* the default */ }
function applyColumnSet(root){
  root.querySelectorAll('.ssub-sample-grid').forEach(table => {
    const heads = [...table.tHead.rows[0].cells];
    [...table.rows].forEach(tr => {
      if(tr.cells.length !== heads.length) return;   // "no samples yet" spans the row
      [...tr.cells].forEach((cell, i) => {
        const sets = heads[i].dataset.sets;
        cell.classList.toggle('ssub-col-off', !!sets && columnSet !== 'all' && !sets.includes(columnSet));
      });
    });
  });
  root.querySelectorAll('[data-colset]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.colset === columnSet)));
}

export function mountSampleSubmissionsView(){
  samplesFullId = null;
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  const renumberBtnHtml = `<button type="button" class="btn btn-sm" id="btnRenumberSubmissions" style="display:none;" title="Give the old SS-year-0000 numbers (from SS-2026-0003 on) the new SS-YYMM-00 format">Renumber old Form Nos.</button>`;
  main.innerHTML = SPLIT.matches ? `
    <div class="ssub-layout">
      <aside class="ssub-side" aria-label="All submissions">
        <div class="ssub-side-head">
          <h1><button type="button" class="ssub-fold-btn" id="btnSsubFold"><span>Sample Submissions</span></button></h1>
        </div>
        <button type="button" class="btn ssub-side-new" id="btnAddSubmission" title="New submission">${icon('plus', 14)} New</button>
        <input type="search" class="ssub-side-search" id="ssubSearch" aria-label="Search submissions" placeholder="Search customer or number" value="${escapeHtml(submissionSearch)}">
        <div class="ssub-filters" id="ssubFilters"></div>
        <div id="ssubSideList"></div>
        <div class="ssub-side-foot">
          <button type="button" class="btn" id="btnExportSubmissionsExcel">${icon('download', 14)} Export Excel</button>
          ${renumberBtnHtml}
        </div>
      </aside>
      <section class="ssub-main" aria-label="Submission"><div id="submissionsList"></div></section>
    </div>
  ` : `
    <div class="card page-flat">
      <div class="ssub-toolbar page-bar" style="display:flex;gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap;margin-bottom:16px;">
      <h1 class="page-title">Sample Submissions</h1>
      ${renumberBtnHtml}
      <button type="button" class="btn btn-sm" id="btnExportSubmissionsExcel">${icon('download', 14)} Export Excel</button>
      <button class="btn btn-primary btn-sm page-new" id="btnAddSubmission">${icon('plus', 14)} <span class="page-new-long">New Submission</span><span class="page-new-short">New</span></button>
      </div>
      <div class="ssub-filters" id="ssubFilters"></div>
      <div id="submissionsList"></div>
    </div>
  `;
  wireSideFold(main.querySelector('.ssub-layout'));
  document.getElementById('ssubFilters').addEventListener('click', e => {
    const btn = e.target.closest('[data-ssub-waiting]');
    if(!btn) return;
    submissionWaitingOnly = btn.dataset.ssubWaiting === '1';
    renderSubmissionsList();
    document.querySelector(`#ssubFilters [data-ssub-waiting="${btn.dataset.ssubWaiting}"]`)?.focus({ preventScroll: true });
  });
  document.getElementById('ssubSearch')?.addEventListener('input', e => { submissionSearch = e.target.value; renderSideList(); });
  document.getElementById('ssubSideList')?.addEventListener('click', e => {
    const id = e.target.closest('[data-pick-submission]')?.dataset.pickSubmission;
    if(!id || id === submissionSelectedId) return;
    submissionSelectedId = id;
    renderSubmissionsList();
    window.scrollTo(0, 0);
    document.querySelector('#ssubSideList [aria-current="true"]')?.focus({ preventScroll: true });
  });
  wireGridKeys(document.getElementById('submissionsList'));
  document.getElementById('btnRenumberSubmissions').addEventListener('click', async () => {
    const btn = document.getElementById('btnRenumberSubmissions');
    btn.disabled = true;
    try{
      const plan = await planRenumber(submissions);
      if(!plan.length){ tell('Nothing to renumber.'); return; }
      const list = plan.map(p => `${p.oldNo}  ->  ${p.newNo}${p.s.customer ? '   (' + p.s.customer + ')' : ''}`).join('\n');
      if(!await askConfirm(`Renumber these ${plan.length} submission(s)?\n\n${list}\n\nThe old number is kept on the submission as "previous Form No.", but anything already printed or sent with the old number will no longer match.`, { title: 'Renumber submissions?', ok: 'Renumber' })) return;
      await applyRenumber(plan);
      logActivityEvent('updated', 'sample submission', `Renumbered ${plan.length} Form No.(s) to SS-YYMM-00`);
      renderSubmissionsList();
      tell(`Done: ${plan.length} Form No.(s) renumbered.`);
    }catch(e){
      console.error('Forge: renumber failed', e);
      tell('Could not renumber: ' + e.message);
    }finally{
      btn.disabled = false;
    }
  });

  document.getElementById('btnExportSubmissionsExcel').addEventListener('click', () => exportSampleSubmissionsToExcel(submissions));

  const btnAddSubmission = document.getElementById('btnAddSubmission');
  btnAddSubmission.addEventListener('click', async () => {
    if(btnAddSubmission.disabled) return;
    if(!await askConfirm('This starts a new sample submission and gives it the next form number.', { title: 'New sample submission?', ok: 'Create' })) return;
    btnAddSubmission.disabled = true;
    const originalLabel = btnAddSubmission.innerHTML;
    btnAddSubmission.textContent = 'Creating…';
    try{
      const s = blankSubmission();
      s.docDate = bangkokTodayStr();   // Doc. Date (the Date under Prepared by) starts as today, editable afterwards
      Object.assign(s, lastShipper());   // the shipper is nearly always the same as last time
      s.formNo = await issueSubmissionFormNo();
      submissions.push(s);
      saveSubmissionToCloud(s);
      logActivityEvent('created', 'sample submission', submissionLabel(s));
      submissionEditingId = s.id;
      submissionExpandedIds.add(s.id);
      submissionSelectedId = s.id;
      submissionSearch = '';
      submissionWaitingOnly = false;
      const searchBox = document.getElementById('ssubSearch');
      if(searchBox) searchBox.value = '';
      renderSubmissionsList();
      window.scrollTo(0, 0);
    } finally {
      btnAddSubmission.disabled = false;
      btnAddSubmission.innerHTML = originalLabel;
    }
  });

  renderSubmissionsList();
  playContentTransition(main);
}

// The list on the left folds to a thin strip so the submission gets the whole width. Remembered on this device.
function wireSideFold(layout){
  const btn = document.getElementById('btnSsubFold');
  if(!layout || !btn) return;
  const apply = folded => {
    layout.classList.toggle('side-folded', folded);
    btn.title = folded ? 'Show the list of submissions' : 'Hide the list of submissions';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', String(!folded));
  };
  btn.addEventListener('click', () => {
    const folded = !layout.classList.contains('side-folded');
    try{ localStorage.setItem('forgeSubmissionListFolded', folded ? '1' : '0'); }catch(e){}
    apply(folded);
    window.dispatchEvent(new Event('resize'));   // tables that measure their width
  });
  let saved = null;
  try{ saved = localStorage.getItem('forgeSubmissionListFolded'); }catch(e){}
  apply(saved === '1');
}

// Clicking a cell / field of a submission that is not in edit mode: ask whether to start editing
function askToEdit(onEdit){
  document.getElementById('ssubAskEdit')?.remove();
  const ov = document.createElement('div');
  ov.id = 'ssubAskEdit';
  ov.className = 'modal-overlay open';
  ov.style.zIndex = '260';   // above the full-screen samples table (200)
  ov.innerHTML = `<div class="modal" style="max-width:380px;">
    <div class="modal-header"><div class="modal-title">Edit this submission?</div></div>
    <div style="padding:16px 20px;font-size:13px;color:var(--text);">This submission is read-only right now. Press <b>Edit</b> to make changes.</div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:0 20px 16px;"><button type="button" class="btn btn-sm" data-role="ask-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-role="ask-edit">${icon('pencil')} Edit</button></div>
  </div>`;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if(e.key === 'Escape'){ e.stopPropagation(); close(); } else if(e.key === 'Enter'){ e.preventDefault(); close(); onEdit(); } };
  ov.addEventListener('click', e => { if(e.target === ov) close(); });
  ov.querySelector('[data-role="ask-cancel"]').addEventListener('click', close);
  ov.querySelector('[data-role="ask-edit"]').addEventListener('click', () => { close(); onEdit(); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(ov);
  ov.querySelector('[data-role="ask-edit"]').focus();
}

function renderSideList(){
  const filters = document.getElementById('ssubFilters');
  if(filters) filters.innerHTML = statusFiltersHtml(submissions, submissionWaitingOnly);
  const list = document.getElementById('ssubSideList');
  if(list) list.innerHTML = sideListHtml(submissions, { selectedId: submissionSelectedId, editingId: submissionEditingId, search: submissionSearch, waitingOnly: submissionWaitingOnly });
}

// open one submission (from the Home page or the search)
export function showSubmission(id){
  submissionSelectedId = id;
  submissionExpandedIds.add(id);
  submissionWaitingOnly = false;   // the one asked for must be on screen
  renderSubmissionsList();
  document.querySelector(`.part-block[data-submission-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });
}

export function renderSubmissionsList(){
  const container = document.getElementById('submissionsList');
  if(!container) return;
  const renumberBtn = document.getElementById('btnRenumberSubmissions');
  if(renumberBtn) renumberBtn.style.display = isCurrentUserAdmin() && submissions.some(needsRenumber) ? '' : 'none';   // admins only, and only while old numbers remain
  if(submissions.length === 0){
    container.innerHTML = `<div class="overview-empty">No sample submissions yet — click "+ ${document.getElementById('btnAddSubmission')?.innerText.trim() || 'New'}" ${SPLIT.matches ? 'on the left' : 'above'} to start one</div>`;
    renderSideList();
    return;
  }
  const split = !!container.closest('.ssub-layout');
  let sorted = [...submissions].sort((a,b) => b.updatedAt - a.updatedAt);
  if(split){
    if(!submissions.some(x => x.id === submissionSelectedId)) submissionSelectedId = submissionsByDate(submissions)[0].id;
    sorted = submissions.filter(x => x.id === submissionSelectedId);
    renderSideList();
  } else {
    renderSideList();   // the filter buttons
    if(submissionWaitingOnly) sorted = sorted.filter(x => x.id === submissionEditingId || isWaitingFeedback(x));
  }
  // a redraw (e.g. after choosing a product) must not throw the table back to the left or take the cursor away
  const keepScroll = {};
  container.querySelectorAll('.ssub-sample-scroll').forEach(w => { keepScroll[w.dataset.sid] = [w.scrollLeft, w.scrollTop]; });
  const fa = document.activeElement;
  const keepFocus = fa && container.contains(fa) && fa.closest('[data-sample-id]') && fa.closest('.ssub-sample-grid') ? {
    sid: fa.closest('[data-submission-id]')?.dataset.submissionId, sample: fa.closest('[data-sample-id]').dataset.sampleId,
    sel: fa.classList.contains('ssample-product-input') ? '.ssample-product-input' : (fa.dataset.field ? `[data-field="${fa.dataset.field}"]` : (fa.dataset.spec ? `[data-spec="${fa.dataset.spec}"]` : null))
  } : null;
  // suggestion lists shared by every card (an id may appear only once on a page)
  const datalists = `
    <datalist id="ssubCurrencyList">${['THB', 'JPY', 'USD', 'CNY', 'EUR'].map(c => `<option value="${c}"></option>`).join('')}</datalist>
    <datalist id="ssubPersonList">${[...new Set((metaLists.salesReps || []).map(contactPersonLabel))].sort((a, b) => a.localeCompare(b)).map(n => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>`;
  container.innerHTML = datalists + sorted.map(s => {
    const isEditing = s.id === submissionEditingId;
    const isExpanded = split || isEditing || submissionExpandedIds.has(s.id);
    if(!Array.isArray(s.samples)) s.samples = [];
    if(backfillSampleSeqs(s)) scheduleSubmissionSave(s);
    const ms = migrateSubmission(s);
    const activity = [];
    if(s.createdBy) activity.push(`Created by ${escapeHtml(s.createdBy)}${s.createdAt ? ' · ' + escapeHtml(formatActivityDateTime(s.createdAt)) : ''}`);
    if(s.updatedBy && s.updatedAt !== s.createdAt) activity.push(`Last edited by ${escapeHtml(s.updatedBy)}${s.updatedAt ? ' · ' + escapeHtml(formatActivityDateTime(s.updatedAt)) : ''}`);

    // listId hooks a field up to an existing Reference Lists datalist (see
    // reflists.js's renderMetaDatalists) when one genuinely matches the
    // field's meaning -- e.g. Customer/Destination reuse the same company
    // and country lists Projects already draws from. A field with no real
    // matching list (Courier, Storage, Tracking No., ...) is left as plain
    // free text rather than inventing a new admin-managed list for it.
    const headerField = (label, field, type, listId) => `
      <div class="field" style="margin-bottom:0;">
        <label>${label}</label>
        <input type="${type || 'text'}" class="ssub-field" aria-label="${escapeHtml(label)}" data-field="${field}" value="${escapeHtml(ms[field] || '')}" ${listId ? `list="${listId}"` : ''} ${isEditing ? '' : 'readonly'}>
      </div>
    `;
    // Form No. is always system-issued (see issueSubmissionFormNo) --
    // never a plain .ssub-field a person can type into, editing or not.
    // A submission created before this feature existed (formNo still '')
    // shows the placeholder here and gets a real number backfilled the
    // next time someone saves it (see the save-submission handler below).
    const formNoField = `
      <div class="field" style="margin-bottom:0;">
        <label>Form No.</label>
        <input type="text" aria-label="Form No." value="${escapeHtml(ms.formNo || 'Assigned automatically')}" readonly ${ms.formNo ? '' : 'style="color:var(--text-dim);font-style:italic;"'}>
      </div>
    `;
    // Docs Request -- a checklist (see blankDocs/normalizeDocs) instead of
    // free text. Tax Invoice's own 6 fields, and the Other-documents
    // detail field, only render once their checkbox is ticked -- wired in
    // the isEditing block below (.ssub-doc-check re-renders the whole list
    // on toggle, same as the other checkbox-driven fields in this form).
    const docCheck = (label, key) => `
      <label style="display:inline-flex;align-items:center;gap:6px;font-weight:400;margin-right:20px;">
        <input type="checkbox" class="ssub-doc-check" data-doc="${key}" ${ms.docs[key] ? 'checked' : ''} ${isEditing ? '' : 'disabled'}>
        ${label}
      </label>
    `;
    const docField = (label, field, type) => `
      <div class="field" style="margin-bottom:0;">
        <label>${label}</label>
        <input type="${type || 'text'}" class="ssub-doc-field" data-field="${field}" value="${escapeHtml(ms.docs.taxInvoiceDetails[field] || '')}" ${isEditing ? '' : 'readonly'}>
      </div>
    `;
    const docsBlock = `
      <div class="field" style="margin-top:14px;">
        <label>Docs Request</label>
        <div style="margin-top:4px;">
          ${docCheck('Specification', 'specification')}
          ${docCheck('Quotation', 'quotation')}
          ${docCheck('Tax Invoice', 'taxInvoice')}
          ${docCheck('Other Documents', 'other')}
        </div>
      </div>
      ${ms.docs.taxInvoice ? `
        <div class="grid-3" style="margin-top:14px;">
          ${docField('Carrier / Shipper Name', 'carrierName')}
          ${docField('Flight No.', 'flightNo')}
          ${docField('Port of Loading', 'portOfLoading')}
        </div>
        <div class="grid-3" style="margin-top:14px;">
          ${docField('Port of Destination', 'portOfDestination')}
          ${docField('Departure Date & Time (Origin Country)', 'departureDateTime', 'datetime-local')}
          ${docField('Arrival Date & Time (Destination Country)', 'arrivalDateTime', 'datetime-local')}
        </div>
      ` : ''}
      ${ms.docs.other ? `
        <div class="field" style="margin-top:14px;">
          <label>Other Documents Details</label>
          <input type="text" class="ssub-doc-other-field" aria-label="Other Documents Details" value="${escapeHtml(ms.docs.otherDetails || '')}" ${isEditing ? '' : 'readonly'}>
        </div>
      ` : ''}
    `;

    // Shipping documents: the extra details the Packing List / Sample Invoice need (they also use Customer, Courier, Tracking,
    // Destination, the samples and their quantities / weights from this submission)
    const areaField = (label, field, rows) => `
      <div class="field" style="margin-bottom:0;">
        <label>${label}</label>
        <textarea class="ssub-field" aria-label="${escapeHtml(label)}" data-field="${field}" rows="${rows || 3}" ${isEditing ? '' : 'readonly'}>${escapeHtml(ms[field] || '')}</textarea>
      </div>`;
    // Shipping documents is optional: tick it to show the details (and the Packing List / Sample Invoice buttons). Submissions
    // saved before the tick existed show it ticked when they already hold shipping details.
    const shipDataFields = ['shipperName', 'shipperAddress', 'consigneeName', 'consigneeAddress', 'cartons', 'grossWeightKg', 'cartonSize', 'hsCode', 'countryOfOrigin', 'invoiceCurrency', 'exportReason'];
    const shipOn = ms.shipDocsOn === undefined ? (shipDataFields.some(f => ms[f]) || ms.samples.some(r => r.unitValue)) : !!ms.shipDocsOn;
    const shipDocsBlock = `
      <div class="ssub-shipdocs">
        <label class="card-title ssub-shipdocs-toggle" style="font-size:13px;margin-top:20px;display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" class="ssub-shipdocs-check" ${shipOn ? 'checked' : ''} ${isEditing ? '' : 'disabled'}>
          Shipping documents (Packing List / Sample Invoice)
        </label>
        ${!shipOn ? '' : `
        <div class="field-hint" style="margin-bottom:10px;">Used by the Packing List and Sample Invoice ${split ? 'under the three dots' : 'buttons'} at the top. Customer, Destination and the samples below are taken from this submission; leave Consignee blank to use the Customer.</div>
        <div class="ssub-grid4">
          <div style="grid-column:span 2;">${headerField('Shipper (ship from)', 'shipperName')}</div>
          <div style="grid-column:span 2;">${headerField('Consignee (ship to)', 'consigneeName')}</div>
          <div style="grid-column:span 2;">${areaField('Shipper address / contact', 'shipperAddress', 2)}</div>
          <div style="grid-column:span 2;">${areaField('Consignee address / contact', 'consigneeAddress', 2)}</div>
          ${headerField('No. of cartons', 'cartons', 'number')}
          ${headerField('Gross weight (kg)', 'grossWeightKg', 'number')}
          ${headerField('Carton size (cm)', 'cartonSize')}
          ${headerField('HS code', 'hsCode')}
          ${headerField('Country of origin (blank = Thailand)', 'countryOfOrigin', null, 'destinationDatalist')}
          ${headerField('Invoice currency (blank = USD)', 'invoiceCurrency')}
          <div style="grid-column:span 2;">${headerField('Reason for export (blank = FREE SAMPLES - NO COMMERCIAL VALUE)', 'exportReason')}</div>
        </div>
        <div style="overflow-x:auto;margin-top:8px;">
          <table class="compare-table ssub-customs-table">
            <thead><tr><th>No.</th><th>Sample ID</th><th>Product</th><th>Qty (bags)</th><th>Unit value for customs (per bag)</th></tr></thead>
            <tbody>${ms.samples.map((row, idx) => `
              <tr data-sample-id="${escapeHtml(row.id)}">
                <td>${idx + 1}</td><td>${escapeHtml(sampleIdFor(ms, row))}</td><td>${escapeHtml(sampleProductName(row)) || EMPTY}</td>
                <td>${escapeHtml(String(row.actualQtySent !== '' && row.actualQtySent != null ? row.actualQtySent : (row.requestedQty || '')))}</td>
                <td><input type="number" class="ssample-field" data-field="unitValue" aria-label="Unit value for customs, row ${idx + 1}" value="${escapeHtml(row.unitValue || '')}" min="0" step="0.01" ${isEditing ? '' : 'readonly'}></td>
              </tr>`).join('') || '<tr><td colspan="5"><div class="overview-empty">No samples added yet</div></td></tr>'}</tbody>
          </table>
        </div>`}
      </div>`;


    // One row per sample, everything side by side (sample details first, then that product's Product List information, then
    // the few details that belong to this submission); the table scrolls sideways.
    const ro = isEditing ? '' : 'readonly';
    const SAMPLE_COLS = [
      // the same order as the printed Sample Submission Form (sampleSubmissions-docs.js)
      // the third value says which column sets show it: s = Summary, p = Product spec, m = Price and MOQ
      ['No.', 'w-xs', 'spm'], ['Sample ID', 'w-id', 'p'], ['Product', 'w-product', 'spm'], ['Sample Code', 'w-md', 'p'], ['Image', 'w-sm', 'p'],
      ['Cooking Instruction', 'w-xl', 'p'], ['Composition (Approx.)', 'w-comp', 'p'],
      ['Allergen Statement', 'w-lg', 'p'], ['Country of Origin', 'w-sm', 'p'], ['Factory', 'w-lg', 'p'], ['Certification / Standard', 'w-md', 'p'],
      ['Standards / Packing Style', 'w-lg', 'p'], ['Size', 'w-sm', 'p'],
      ['Sample Status', 'w-nr', 's'],
      ['Requested Qty (bags)', 'w-qty', 'm'], ['Actual Qty Sent (bags)', 'w-qty', 'sm'], ['Net Wt./Bag (g)', 'w-qty', 'p'], ['Storage', 'w-nr', 'p'],
      ['MOQ (ctn)', 'w-nr', 'm'], ['Currency', 'w-nr', 'm'], ['EXW Price', 'w-sm', 'm'], ['Sales Price', 'w-sm', 'sm'],
      ['Lead Time', 'w-nr', 'sm'], ['Remarks', 'w-lg', 'pm'], ['Customer Comment', 'w-lg', 's']
    ];
    const samplesRowsHtml = ms.samples.map((row, idx) => {
      const p = linkedProduct(row);
      const pickerValue = p ? productPickerLabel(p) : (row.manualProductName || '');
      const inp = (field, type, ph, list) => `<input type="${type || 'text'}" class="ssample-field" data-field="${field}" value="${escapeHtml(row[field])}" ${ph ? `placeholder="${ph}"` : ''} ${list ? `list="${list}"` : ''} ${ro}${type === 'number' ? ' min="0" step="1"' : ''}>`;
      const sp = sampleSpec(row);
      // product information: shows the Product List value, can be typed over (kept on this sample); `list` links a field to a Reference List
      const spec = (key, list, area, money) => money
        ? `<td><input type="text" class="ssample-spec ssub-money" data-spec="${key}" value="${escapeHtml(formatMoney(sp[key], row.currency))}" ${ro}></td>`
        : area
        ? `<td><textarea class="ssample-spec" data-spec="${key}" rows="3" ${ro}>${escapeHtml(sp[key])}</textarea></td>`
        : (list && isEditing)
        ? `<td><input type="text" class="ssample-spec" data-spec="${key}" value="${escapeHtml(sp[key])}" list="${list}"></td>`
        : `<td><textarea class="ssample-spec ssub-wrap" data-spec="${key}" rows="1" ${ro}>${escapeHtml(sp[key])}</textarea></td>`;
      // a free-text cell that wraps onto more lines
      const wrapInp = field => `<textarea class="ssample-field ssub-wrap" data-field="${field}" rows="1" ${ro}>${escapeHtml(row[field])}</textarea>`;
      const img = row.photo || (p && (p.rmImage || p.ideaMenuImage));
      const imgCell = `${img ? `<img class="ssub-spec-img ssub-photo" src="${escapeHtml(img)}" alt="" tabindex="0" title="${isEditing ? 'Click to see it large, change or remove it' : 'Click to see it large'}">` : (isEditing ? '' : '—')}${isEditing
        ? `<div class="ssub-photo-actions"><label class="ssub-photo-btn" title="${img ? 'Replace the photo' : 'Upload a photo'}">${img ? 'Change' : '+ Photo'}<input type="file" class="ssub-photo-input" accept="image/*" hidden></label>${row.photo ? `<button type="button" class="ssub-photo-btn" data-role="remove-photo" title="Remove the uploaded photo">${icon('x')}</button>` : ''}</div>`
        : ''}`;
      // Cooking Instruction: while editing, a dropdown of the Cooking Methods (Reference Lists) fills the box with that method's steps
      const cookingCell = `<td>${isEditing ? `<select class="ssample-cookpick" title="Pick Cooking Instructions (Reference Lists) to fill in its steps"><option value="">— Cooking Instructions —</option>${metaLists.cookingMethods.map(m => `<option value="${escapeHtml(metaItemName(m))}">${escapeHtml(metaItemName(m))}</option>`).join('')}</select>` : ''}<textarea class="ssample-spec" data-spec="cookingInstruction" rows="3" ${ro}>${escapeHtml(sp.cookingInstruction)}</textarea></td>`;
      const hint = p ? 'Linked to the Product List' : (row.productId ? 'Linked product not found (deleted?)' : 'No Product List item linked — using the manually typed name');
      return `
        <tr data-sample-id="${escapeHtml(row.id)}">
          <td class="ssub-ro">${idx + 1}</td>
          <td><input type="text" value="${escapeHtml(sampleIdFor(ms, row))}" readonly></td>
          <td><textarea class="ssample-product-input ssub-wrap" rows="1" placeholder="Search Product List or type a name…" ${ro} autocomplete="off" title="${escapeHtml(hint)}">${escapeHtml(pickerValue)}</textarea></td>
          ${spec('sampleCode')}
          <td class="ssub-ro ssub-img-cell">${imgCell}</td>
          ${cookingCell}${spec('composition', null, true)}<td class="ssub-allergen" data-spec="allergens">${allergenCellHtml(sp.allergens, isEditing)}</td>${spec('processedArea', 'destinationDatalist')}${spec('factory', 'customerDatalist')}
          <td>${wrapInp('certification')}</td>
          ${spec('packingStyle')}${spec('size')}
          <td>${isEditing
            ? `<select class="ssample-field" data-field="developmentStatus"><option value="">—</option>${SUBMISSION_DEV_STATUS_OPTIONS.map(o => `<option value="${o}" ${row.developmentStatus === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
            : `<input type="text" value="${escapeHtml(row.developmentStatus || '—')}" readonly>`}</td>
          <td>${inp('requestedQty', 'number')}</td>
          <td>${inp('actualQtySent', 'number')}</td>
          <td>${wrapInp('netWtPerBag')}</td>
          <td>${isEditing ? inp('storage', null, null, 'storageConditionDatalist') : wrapInp('storage')}</td>
          ${spec('moq')}
          <td>${inp('currency', null, 'THB', 'ssubCurrencyList')}</td>
          ${spec('exwPrice', null, false, true)}${spec('salesPrice', null, false, true)}
          <td>${wrapInp('leadTime')}</td>
          <td>${wrapInp('remarks')}</td>
          <td>${wrapInp('customerComment')}</td>
          ${isEditing ? `<td class="ssub-ro ssub-row-actions"><button class="icon-btn" data-role="move-sample" data-dir="-1" title="Move this sample up" ${idx === 0 ? 'disabled' : ''}>${icon('chevron-up')}</button><button class="icon-btn" data-role="move-sample" data-dir="1" title="Move this sample down" ${idx === ms.samples.length - 1 ? 'disabled' : ''}>${icon('chevron-down')}</button><button class="icon-btn" data-role="remove-sample" title="Remove this sample">${icon('x')}</button></td>` : ''}
        </tr>`;
    }).join('');


    const header = split ? readHeaderHtml(ms, { isEditing, shipOn }) : `
        <div class="part-header" style="margin-bottom:12px;">
          <button type="button" class="part-toggle-btn${isExpanded ? ' open' : ''}" title="Expand / collapse this submission">${icon('chevron-right')}</button>
          <span style="font-weight:700;font-size:14px;color:var(--primary-dark);">${escapeHtml(submissionLabel(s))}</span>
          <span class="part-header-summary">${/^(\d{4})-(\d{2})-(\d{2})/.test(s.presentDate || '') ? `Presented ${formatDateShort(s.presentDate)} · ` : ''}${ms.samples.length} sample${ms.samples.length === 1 ? '' : 's'} ${statusChipHtml(s)}</span>
          ${headActionsHtml({ isEditing, shipOn, size: ' btn-sm' })}
        </div>`;
    const samplesTable = `
          <div class="ssub-samples-wrap${samplesFullId === s.id ? ' ssub-full' : ''}">
          <div class="ssub-samples-head">
            <div class="card-title" style="font-size:13px;margin:0;">${split ? `${ms.samples.length} sample${ms.samples.length === 1 ? '' : 's'}` : 'Samples included in this submission'}<span class="ssub-full-label"> — ${escapeHtml(submissionLabel(s))}</span></div>
            <button type="button" class="btn btn-sm" data-role="samples-fullscreen" title="Fill the whole app window (Esc to go back)">${samplesFullId === s.id ? ICON_COLLAPSE : ICON_EXPAND}</button>
          </div>
          <div class="ssub-colset" role="group" aria-label="Columns to show">${COLUMN_SETS.map(([key, label]) => `<button type="button" class="btn btn-sm" data-colset="${key}">${label}</button>`).join('')}</div>
          <div class="ssub-sample-scroll" data-sid="${escapeHtml(s.id)}">
            <table class="compare-table ssub-sample-grid">
              <thead><tr>${SAMPLE_COLS.map(([label, cls, sets]) => `<th class="${cls}" data-sets="${sets}">${label}</th>`).join('')}${isEditing ? '<th class="w-act"></th>' : ''}</tr></thead>
              <tbody id="ssubSamplesBody-${escapeHtml(s.id)}">${samplesRowsHtml || `<tr><td colspan="${SAMPLE_COLS.length + (isEditing ? 1 : 0)}"><div class="overview-empty">No samples added yet</div></td></tr>`}</tbody>
            </table>
          </div>
          ${isEditing ? `<button class="btn btn-sm add-row-btn" data-role="add-sample" style="margin-top:8px;">+ Add Sample</button>` : ''}
          </div>`;
    // being read on a computer: plain text; being edited, or on a narrow screen: the form
    const body = split && !isEditing ? readSectionHtml(ms, { shipOn, activity, samplesTable }) : `
          <div class="card-title" style="font-size:13px;">Document and delivery information</div>
          <div class="ssub-grid4">
            ${formNoField}
            ${headerField('Customer', 'customer', null, 'customerDatalist')}
            ${headerField('Destination', 'destination', null, 'destinationDatalist')}
            ${headerField('Present. Date', 'presentDate', 'date')}
            ${headerField('Project Lead', 'projectLead', null, 'ssubPersonList')}
            ${headerField('Coordinator', 'coordinator', null, 'ssubPersonList')}
            <div style="grid-column:4;">${headerField('Expected Receipt', 'expectedReceipt', 'date')}</div>
            <div style="grid-column:span 2;">${headerField('Samples Delivery Company', 'deliveryCompany', null, 'customerDatalist')}</div>
            <div class="field" style="grid-column:span 2;margin-bottom:0;">
              <label>Samples Delivery Location</label>
              <select class="ssub-field ssub-delivery-loc" data-field="deliveryLocation" aria-label="Samples Delivery Location" ${isEditing ? '' : 'disabled'}>${locationSelectOptionsHtml(ms.deliveryCompany, ms.deliveryLocation)}</select>
            </div>
          </div>
          ${docsBlock}
          ${shipDocsBlock}
          ${activity.length ? `<div class="reflist-item-meta" style="margin:10px 0;">${activity.join(' &nbsp;|&nbsp; ')}</div>` : ''}

          <div style="margin-top:14px;">${headerField('Purpose', 'purpose')}</div>
          ${samplesTable}

          <div class="field" style="margin-top:14px;">
            <label>Notes</label>
            <textarea class="ssub-field" data-field="notes" aria-label="Notes" rows="2" ${isEditing ? '' : 'readonly'}>${escapeHtml(ms.notes)}</textarea>
          </div>

          <div class="card-title" style="font-size:13px;margin-top:20px;">Acknowledgement</div>
          <div class="ssub-ack-grid">
            <div>
              <div class="ssub-ack-title">Prepared by</div>
              <div class="grid-2">
                ${headerField('Name', 'preparedByName', null, 'ssubPersonList')}
                ${headerField('Date', 'docDate', 'date')}
              </div>
            </div>
            <div>
              <div class="ssub-ack-title">Received by</div>
              <div class="grid-2">
                ${headerField('Name', 'receivedByName', null, 'ssubPersonList')}
                ${headerField('Date', 'receivedByDate', 'date')}
              </div>
            </div>
          </div>`;
    return `
      <div class="part-block${isExpanded ? '' : ' collapsed'}" data-submission-id="${escapeHtml(s.id)}">
        ${header}
        <div class="part-body">${body}
        </div>
      </div>
    `;
  }).join('');
  container.querySelectorAll('.ssub-sample-scroll').forEach(w => { const at = keepScroll[w.dataset.sid]; if(at){ w.scrollLeft = at[0]; w.scrollTop = at[1]; } });
  applyColumnSet(container);
  container.querySelectorAll('[data-colset]').forEach(b => b.addEventListener('click', () => {
    columnSet = b.dataset.colset;
    try{ localStorage.setItem('forgeSampleCols', columnSet); }catch(e){ /* not remembered */ }
    applyColumnSet(container);
  }));
  // every box in the sample table is named after its column and row, for screen readers
  container.querySelectorAll('.ssub-sample-grid tbody tr').forEach((tr, i) => [...tr.cells].forEach((td, c) => {
    const col = tr.closest('table').tHead.rows[0].cells[c]?.textContent || '';
    td.querySelectorAll('input:not([type=file]),select,textarea').forEach(el => el.setAttribute('aria-label', `${el.matches('.ssample-cookpick') ? 'Cooking method' : col}, row ${i + 1}`));
  }));
  if(keepFocus && keepFocus.sel){
    const again = container.querySelector(`.part-block[data-submission-id="${CSS.escape(keepFocus.sid || '')}"] [data-sample-id="${CSS.escape(keepFocus.sample)}"] ${keepFocus.sel}`);
    if(again){ again.focus({ preventScroll: true }); if(again.setSelectionRange && again.type === 'text'){ try{ again.setSelectionRange(again.value.length, again.value.length); }catch(e){ /* not a text box */ } } }
  }

  container.querySelectorAll('.part-block[data-submission-id]').forEach(block => {
    const id = block.dataset.submissionId;
    const s = submissions.find(x => x.id === id);
    if(!s) return;
    const isEditing = id === submissionEditingId;
    if(!Array.isArray(s.samples)) s.samples = [];
    s.docs = normalizeDocs(s.docs);

    wireMoreMenu(block);
    block.querySelector('.part-toggle-btn')?.addEventListener('click', () => {
      if(submissionExpandedIds.has(id)) submissionExpandedIds.delete(id);
      else submissionExpandedIds.add(id);
      renderSubmissionsList();
    });

    // What was typed over in this submission's Excel file (in the Drive folder) comes into Forge. Returns a note to show, or ''.
    const pullFromExcel = async (dir) => {
      try{
        const r = await pullExcelEdits(s, dir);
        if(r.status === 'structure') return 'Rows or columns were added to the Excel file, so what is typed in it was not read into Forge. The next Save to Drive keeps that file as it is and saves into a copy.';
        if(r.status !== 'applied') return '';
        scheduleSubmissionSave(s);
        return (r.changes.length ? `Loaded ${r.changes.length} change${r.changes.length === 1 ? '' : 's'} made in the Excel file: ${r.changes.slice(0, 8).join(', ').replace(/\.+$/, '')}${r.changes.length > 8 ? ', …' : ''}.` : '')
          + (r.skipped.length ? `\nNot read: ${r.skipped.join('; ')}.` : '');
      }catch(err){
        console.error('Forge: read the submission Excel file', err);
        return '';
      }
    };

    if(isEditing){
      block.querySelector('[data-role="save-submission"]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try{
          // ask for the Drive folder first, while the click still counts as the person's own action (the browser requires that)
          let dir = null, folderError = '';
          try{ dir = await submissionDirReady(); }
          catch(err){ folderError = err.name === 'AbortError' ? 'No folder was chosen.' : (err.message || String(err)); }
          // Backfill for a submission created before Form No. was
          // system-issued (see formNoField above) -- everything created
          // through "+ New Submission" already has one by now.
          if(!s.formNo){
            s.formNo = await issueSubmissionFormNo();
            scheduleSubmissionSave(s);
          }
          // the Excel file: in the Drive folder (or a download where the browser cannot pick a folder); the submission is saved
          // in Forge either way
          let note = '';
          if(!folderError){
            try{
              const pulled = dir ? await pullFromExcel(dir) : '';   // typed over in Excel since the last save: kept, not replaced
              const r = await saveSubmissionToDrive(migrateSubmission(s), dir);
              s.driveFile = r.driveFile; s.driveFolder = r.driveFolder; s.driveSavedAt = r.driveSavedAt; s.driveSignature = r.driveSignature; s.driveCells = r.driveCells; s.driveSyncedAt = r.driveSavedAt;
              note = (pulled && !pulled.startsWith('Rows or columns') ? pulled + '\n\n' : '') + (r.how === 'copy' ? `Rows or columns were added to the Excel file in the folder, so it was not overwritten. The submission was saved into a copy:\n${r.driveFile}`
                : r.how === 'download' ? `Your browser cannot save into a folder, so the Excel file was downloaded:\n${r.driveFile}` : '');
            }catch(err){
              console.error('Forge: submission Excel file', err);
              folderError = err.message || String(err);
            }
          }
          if(folderError) note = `The submission is saved in Forge, but its Excel file was not written: ${folderError}`;
          note = note.trim();
          scheduleSubmissionSave(s);
          submissionEditingId = null;
          logActivityEvent('updated', 'sample submission', submissionLabel(s), diffMainFields(submissionEditSnapshotBefore, s, SUBMISSION_DIFF_FIELDS));
          submissionEditSnapshotBefore = null;
          renderSubmissionsList();
          if(note) tell(note);
        } finally {
          btn.disabled = false;
        }
      });
    }else{
      const startEdit = async () => {
        // what was typed over in the Excel file comes in first, so the form shows it
        const dir = s.driveFile ? await submissionDirIfGranted(true) : null;
        const note = dir ? await pullFromExcel(dir) : '';
        submissionEditingId = id;
        submissionExpandedIds.add(id);
        submissionEditSnapshotBefore = { ...s };
        renderSubmissionsList();
        if(note) tell(note);
      };
      block.querySelector('[data-role="edit-submission"]').addEventListener('click', startEdit);
      // clicking a field or a table cell while not editing offers to start editing (selecting text to copy it does not)
      block.querySelector('.part-body').addEventListener('click', e => {
        if(e.target.closest('button, a, label, .ssub-photo')) return;
        if(!e.target.closest('input[readonly], textarea[readonly], .ssub-sample-grid td, .ssub-fact')) return;
        if(String(window.getSelection() || '').trim()) return;
        askToEdit(startEdit);
      });
    }

    block.querySelector('[data-role="duplicate-submission"]').addEventListener('click', async e => {
      const btn = e.currentTarget;
      if(!await askConfirm(`Duplicate "${submissionLabel(s)}"?\n\nA new submission is made with the next Form No. and the same content.`, { title: 'Duplicate submission?', ok: 'Duplicate' })) return;
      btn.disabled = true;
      try{
        const copy = duplicateSubmission(submissions.find(x => x.id === s.id) || s);   // the latest: it may have changed meanwhile
        copy.docDate = bangkokTodayStr();
        copy.formNo = await issueSubmissionFormNo();
        submissions.push(copy);
        saveSubmissionToCloud(copy);
        logActivityEvent('created', 'sample submission', `${submissionLabel(copy)} (copy of ${s.formNo || 'an unnumbered submission'})`);
        submissionEditingId = copy.id;
        submissionEditSnapshotBefore = { ...copy };
        submissionExpandedIds.add(copy.id);
        submissionSelectedId = copy.id;
        submissionSearch = '';
        const searchBox = document.getElementById('ssubSearch');
        if(searchBox) searchBox.value = '';
        renderSubmissionsList();
        window.scrollTo(0, 0);
      }catch(err){
        console.error('Forge: duplicate submission', err);
        tell('Could not duplicate the submission: ' + (err.message || err));
      }finally{
        btn.disabled = false;
      }
    });

    // Print = the clean A4 form (see sampleSubmissions-docs.js), not the on-screen editor
    block.querySelector('[data-role="print-submission"]').addEventListener('click', () => openShipDoc(migrateSubmission(s), 'form'));
    block.querySelector('[data-role="excel-submission"]').addEventListener('click', async e => {
      const btn = e.currentTarget, label = btn.innerHTML;
      btn.disabled = true;
      try{ await exportSubmissionToExcel(migrateSubmission(s)); }
      catch(err){ console.error('Forge: submission Excel failed', err); tell('Could not make the Excel file: ' + (err.message || err)); }
      finally{ btn.disabled = false; btn.innerHTML = label; }
    });

    block.querySelector('.ssub-shipdocs-check')?.addEventListener('change', e => {
      s.shipDocsOn = e.target.checked;
      scheduleSubmissionSave(s);
      renderSubmissionsList();
    });
    block.querySelectorAll('[data-role="ship-doc"]').forEach(btn => {
      btn.addEventListener('click', () => openShipDoc(migrateSubmission(s), btn.dataset.kind));
    });

    block.querySelector('[data-role="delete-submission"]')?.addEventListener('click', async () => {   // only there while editing
      if(!canDeleteRecord(s)){ tell(deleteNotAllowedMessage('sample submission', s)); return; }
      if(!await askConfirm(`Delete "${submissionLabel(s)}"? This cannot be undone.`, { title: 'Delete submission?', ok: 'Delete', danger: true })) return;
      requestAuthConfirm(
        'Confirm Identity to Delete',
        'Enter your password to delete this sample submission.',
        () => {
          const deletedLabel = submissionLabel(s);
          submissions = submissions.filter(x => x.id !== s.id);
          moveToTrash('sampleSubmissions', s.id, s, deletedLabel);
          deleteDoc(doc(sampleSubmissionsCol, s.id));
          logActivityEvent('deleted', 'sample submission', deletedLabel);
          renderSubmissionsList();
        }
      );
    });

    if(isEditing){
      block.querySelectorAll('.ssub-field').forEach(el => {
        el.addEventListener('change', () => {
          s[el.dataset.field] = el.value.trim();
          if(['projectLead', 'coordinator', 'preparedByName', 'receivedByName'].includes(el.dataset.field)) el.value = s[el.dataset.field] = fullPersonName(s[el.dataset.field]);
          if(el.dataset.field === 'shipperName' || el.dataset.field === 'shipperAddress') rememberShipper(s);
          // Picking a Customer from the Company Directory fills Destination with its country (still editable afterwards); a company
          // with no country, or a name not in the directory, leaves it alone
          const refreshDeliveryLoc = () => {
            const sel = block.querySelector('.ssub-delivery-loc');
            if(sel) sel.innerHTML = locationSelectOptionsHtml(s.deliveryCompany, s.deliveryLocation);
          };
          if(el.dataset.field === 'customer'){
            const match = metaLists.customers.find(c => metaItemName(c) === s.customer);
            if(match && match.country){
              s.destination = match.country;
              const dest = block.querySelector('.ssub-field[data-field="destination"]');
              if(dest) dest.value = match.country;
            }
          }
          // Samples Delivery is chosen by hand: a new company clears the old location and offers that company's own locations
          if(el.dataset.field === 'deliveryCompany'){ s.deliveryLocation = ''; refreshDeliveryLoc(); }
          scheduleSubmissionSave(s);
        });
      });

      // Docs Request checklist -- toggling any box re-renders so Tax
      // Invoice's/Other's own detail fields appear or disappear.
      block.querySelectorAll('.ssub-doc-check').forEach(el => {
        el.addEventListener('change', () => {
          s.docs[el.dataset.doc] = el.checked;
          scheduleSubmissionSave(s);
          renderSubmissionsList();
        });
      });
      block.querySelectorAll('.ssub-doc-field').forEach(el => {
        el.addEventListener('change', () => {
          s.docs.taxInvoiceDetails[el.dataset.field] = el.value.trim();
          scheduleSubmissionSave(s);
        });
      });
      block.querySelector('.ssub-doc-other-field')?.addEventListener('change', e => {
        s.docs.otherDetails = e.target.value.trim();
        scheduleSubmissionSave(s);
      });

      block.querySelector('[data-role="add-sample"]')?.addEventListener('click', () => {
        const sample = blankSample();
        s.nextSampleSeq = (s.nextSampleSeq || 0) + 1;
        sample.seq = s.nextSampleSeq;
        s.samples.push(sample);
        scheduleSubmissionSave(s);
        renderSubmissionsList();
      });
    }

    block.querySelector('[data-role="samples-fullscreen"]')?.addEventListener('click', e => {
      const on = samplesFullId !== s.id;
      samplesFullId = on ? s.id : null;
      closeProductSuggestBox();
      e.currentTarget.closest('.ssub-samples-wrap').classList.toggle('ssub-full', on);
      e.currentTarget.innerHTML = on ? ICON_COLLAPSE : ICON_EXPAND;
    });

    // Image column: upload / replace / remove the sample's own photo, click a picture to see it large
    const sampleOf = el => s.samples.find(x => x.id === el.closest('[data-sample-id]').dataset.sampleId);
    block.querySelectorAll('.ssub-photo-input').forEach(inp => inp.addEventListener('change', async () => {
      const sample = sampleOf(inp), file = inp.files[0];
      if(!sample || !file) return;
      try{
        const photo = await resizeImageFile(file, 360);
        // the whole submission is one record and the database caps a record at 1 MB
        const size = new TextEncoder().encode(JSON.stringify(s)).length - (sample.photo || '').length + photo.length;
        if(size > 950000){ tell('This submission has no room for more photos. Remove one first, or put the rest in another submission.'); return; }
        sample.photo = photo;
        scheduleSubmissionSave(s);
        renderSubmissionsList();
      }catch(err){
        tell(err.message || 'Could not read that image file');
      }
    }));
    block.querySelectorAll('[data-role="remove-photo"]').forEach(btn => btn.addEventListener('click', async () => {
      const sample = sampleOf(btn);
      if(!sample || !await askConfirm('Remove this photo?', { title: 'Remove photo?', ok: 'Remove', danger: true })) return;
      const latest = submissions.find(i => i.id === s.id) || s;   // it may have changed while the pop-up was open
      const target = latest.samples.find(x => x.id === sample.id);
      if(target) target.photo = '';
      scheduleSubmissionSave(latest);
      renderSubmissionsList();
    }));
    block.querySelectorAll('.ssub-photo').forEach(img => {
      const open = () => {
        const sample = sampleOf(img), cell = img.parentElement;
        // Change / Remove live in the large view; they press the cell's own (hidden) controls
        const change = cell.querySelector('.ssub-photo-input'), remove = cell.querySelector('[data-role="remove-photo"]');
        const actions = [];
        if(change) actions.push(['Change photo', () => change.click()]);
        if(remove) actions.push(['Remove photo', () => remove.click()]);
        openLogoLightbox(img.src, sample ? sampleProductName(sample) : '', actions);
      };
      img.addEventListener('click', open);
      img.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); open(); } });
    });

    // move a sample up / down the table (its Sample ID stays with it; only the order, and so the No., changes)
    block.querySelectorAll('[data-role="move-sample"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const at = s.samples.findIndex(x => x.id === btn.closest('[data-sample-id]').dataset.sampleId);
        const to = at + Number(btn.dataset.dir);
        if(at < 0 || to < 0 || to >= s.samples.length) return;
        [s.samples[at], s.samples[to]] = [s.samples[to], s.samples[at]];
        scheduleSubmissionSave(s);
        renderSubmissionsList();
      });
    });
    block.querySelectorAll('[data-role="remove-sample"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('[data-sample-id]');
        s.samples = s.samples.filter(x => x.id !== row.dataset.sampleId);
        scheduleSubmissionSave(s);
        renderSubmissionsList();
      });
    });

    // Fill handle, like Excel: click a cell and a small square shows at its bottom-right corner; drag it up or down to copy that
    // cell's value into the cells of the same column it passes over. (Not for No., Sample ID, Product and Image.)
    if(isEditing){
      const wrap = block.querySelector('.ssub-sample-scroll');
      const handle = document.createElement('div');
      handle.className = 'ssub-fill-handle';
      handle.title = 'Drag up or down to copy this cell';
      let selected = null;
      const keyOf = td => {
        const el = td.querySelector('.ssample-field[data-field], .ssample-spec[data-spec]');
        if(el) return el.dataset.field ? { kind: 'field', key: el.dataset.field } : { kind: 'spec', key: el.dataset.spec };
        return td.classList.contains('ssub-allergen') ? { kind: 'spec', key: 'allergens' } : null;
      };
      const sampleOfRow = tr => s.samples.find(x => x.id === tr.dataset.sampleId);
      const read = (sample, k) => k.kind === 'field' ? (sample[k.key] ?? '') : (sampleSpec(sample)[k.key] ?? '');
      const select = td => {
        if(selected) selected.classList.remove('ssub-sel');
        selected = td;
        if(!td){ handle.remove(); return; }
        td.classList.add('ssub-sel');
        if(getComputedStyle(td).position === 'static') td.style.position = 'relative';
        td.appendChild(handle);
      };
      wrap.addEventListener('focusin', e => {
        const td = e.target.closest('td');
        if(td && td.closest('tr[data-sample-id]') && keyOf(td)) select(td);
        else if(td && td !== selected) select(null);
      });
      handle.addEventListener('mousedown', e => {
        if(!selected) return;
        e.preventDefault();
        e.stopPropagation();
        const srcTd = selected, k = keyOf(srcTd), col = srcTd.cellIndex;
        const rows = [...wrap.querySelectorAll('tbody tr[data-sample-id]')];
        const from = rows.indexOf(srcTd.closest('tr'));
        let to = from;
        const mark = () => rows.forEach((tr, i) => tr.cells[col]?.classList.toggle('ssub-fillrange', i >= Math.min(from, to) && i <= Math.max(from, to) && i !== from));
        let lastY = 0;
        const move = ev => {
          lastY = ev.clientY;
          const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('tr[data-sample-id]');
          const at = under ? rows.indexOf(under) : -1;
          if(at >= 0) to = at;
          mark();
        };
        // keep scrolling while the pointer is held near the top / bottom edge of the table
        const tick = setInterval(() => {
          const r = wrap.getBoundingClientRect();
          if(lastY > r.bottom - 30) wrap.scrollTop += 18; else if(lastY < r.top + 40) wrap.scrollTop -= 18; else return;
          const under = document.elementFromPoint(r.left + r.width / 2, Math.min(Math.max(lastY, r.top + 45), r.bottom - 5))?.closest('tr[data-sample-id]');
          const at = under ? rows.indexOf(under) : -1;
          if(at >= 0){ to = at; mark(); }
        }, 60);
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          clearInterval(tick);
          rows.forEach(tr => tr.cells[col]?.classList.remove('ssub-fillrange'));
          if(to === from) return;
          const value = read(sampleOfRow(rows[from]), k);
          const write = (smp, v) => {
            if(k.kind === 'field') smp[k.key] = v;
            else smp.spec = { ...(smp.spec || {}), [k.key]: v };
          };
          const before = [];
          for(let i = Math.min(from, to); i <= Math.max(from, to); i++){
            const smp = sampleOfRow(rows[i]);
            if(!smp || i === from) continue;
            before.push({ id: smp.id, old: read(smp, k) });
            write(smp, value);
          }
          if(!before.length) return;
          scheduleSubmissionSave(s);
          document.activeElement?.blur?.();   // out of the box, so that Ctrl+Z means this fill and not the typing
          renderSubmissionsList();
          // Ctrl+Z puts the filled cells back, those nobody has changed since
          rememberUndo(() => {
            const now = submissions.find(x => x.id === s.id);
            let back = 0;
            before.forEach(b => {
              const smp = now?.samples.find(x => x.id === b.id);
              if(!smp || JSON.stringify(read(smp, k)) !== JSON.stringify(value)) return;
              write(smp, b.old);
              back++;
            });
            if(!back){ tell('Not undone: those cells were changed again since.'); return; }
            scheduleSubmissionSave(now);
            renderSubmissionsList();
          }, () => !!document.querySelector(`tr[data-sample-id="${CSS.escape(before[0].id)}"] .ssample-field`)?.getClientRects().length);
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    }

    // Wrapping cells: Enter doesn't add a line (except in the free-text notes); where the browser can't size a box to its
    // text by itself (style.css, field-sizing), size it here.
    block.querySelectorAll('.ssub-sample-grid textarea').forEach(t => {
      if(t.classList.contains('ssub-wrap') && !['remarks', 'customerComment'].includes(t.dataset.field)){
        t.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); if(!t.classList.contains('ssample-product-input')) t.blur(); } });
      }
      if(window.CSS?.supports?.('field-sizing', 'content')) return;
      const fit = () => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
      t.addEventListener('input', fit);
      requestAnimationFrame(fit);
    });

    // Allergen cell: chips + "+ Add" (tick several from the Food Allergens list, or type your own)
    block.querySelectorAll('.ssub-allergen').forEach(td => {
      const sample = s.samples.find(x => x.id === td.closest('[data-sample-id]').dataset.sampleId);
      if(!sample) return;
      const current = () => splitAllergens(sampleSpec(sample).allergens);
      const save = list => {
        sample.spec = { ...(sample.spec || {}), allergens: list.join(', ') };
        scheduleSubmissionSave(s);
        td.innerHTML = allergenCellHtml(sample.spec.allergens, true);
        wire();
      };
      const wire = () => {
        td.querySelector('.ssub-allergen-add')?.addEventListener('click', e => openAllergenPopover(e.currentTarget, current, save));
        td.querySelectorAll('.ssub-chip-x').forEach(b => b.addEventListener('click', () => save(current().filter(a => a !== b.dataset.name))));
      };
      wire();
    });

    block.querySelectorAll('.ssub-money').forEach(el => {
      const sample = () => s.samples.find(x => x.id === el.closest('[data-sample-id]').dataset.sampleId);
      el.addEventListener('focus', () => { const n = moneyNumber(el.value); if(n !== null) el.value = String(n); el.select(); });
      el.addEventListener('blur', () => {
        const sm = sample();
        if(!sm) return;
        const n = moneyNumber(el.value);
        const raw = n !== null ? String(n) : el.value.trim();
        if(raw !== String(sampleSpec(sm)[el.dataset.spec] ?? '')){
          sm.spec = { ...(sm.spec || {}), [el.dataset.spec]: raw };
          scheduleSubmissionSave(s);
        }
        el.value = formatMoney(raw, sm.currency);
      });
    });

    block.querySelectorAll('.ssample-spec:not(.ssub-money)').forEach(el => {
      el.addEventListener('change', () => {
        const row = el.closest('[data-sample-id]');
        const sample = s.samples.find(x => x.id === row.dataset.sampleId);
        if(!sample) return;
        sample.spec = { ...(sample.spec || {}), [el.dataset.spec]: el.value.trim() };
        scheduleSubmissionSave(s);
      });
    });

    // Cooking Method dropdown: fills Cooking Instruction with the method's steps (or its name when it has none), then resets
    block.querySelectorAll('.ssample-cookpick').forEach(sel => sel.addEventListener('change', () => {
      const row = sel.closest('[data-sample-id]');
      const sample = s.samples.find(x => x.id === row.dataset.sampleId);
      const method = metaLists.cookingMethods.find(m => metaItemName(m) === sel.value);
      if(!sample || !method) return;
      const text = (method.steps || []).length ? method.steps.map((st, i) => `${i + 1}. ${st}`).join('\n') : metaItemName(method);
      const box = row.querySelector('[data-spec="cookingInstruction"]');
      box.value = text;
      sample.spec = { ...(sample.spec || {}), cookingInstruction: text };
      scheduleSubmissionSave(s);
      sel.value = '';
    }));

    block.querySelectorAll('.ssample-field').forEach(el => {
      el.addEventListener('change', () => {
        const row = el.closest('[data-sample-id]');
        const sample = s.samples.find(x => x.id === row.dataset.sampleId);
        if(!sample) return;
        sample[el.dataset.field] = el.value.trim();
        scheduleSubmissionSave(s);
        if(el.dataset.field === 'currency'){
          row.querySelectorAll('.ssub-money').forEach(m => { m.value = formatMoney(sampleSpec(sample)[m.dataset.spec], sample.currency); });
        }
      });
    });

    // Product picker: fuzzy-search suggestion box, same "mousedown before
    // blur" trick as recipes.js's ingredient picker (recipes.js:2665-2717),
    // but sharing ONE dropdown element appended to <body> (see
    // getSharedProductSuggestBox) instead of one per row. A per-row
    // position:fixed dropdown was still getting silently misplaced/clipped
    // in real use -- ANY ancestor with an active transform (this app's own
    // page-transition animation on #mainArea, for instance) makes itself
    // the containing block for position:fixed descendants too, so "fixed"
    // wasn't reliably fixed to the viewport. A <body> child has no such
    // ancestor, ever, so this sidesteps the whole class of bug rather than
    // chasing each cause of it.
    if(isEditing){
      block.querySelectorAll('.ssample-product-input').forEach(input => {
        const row = input.closest('[data-sample-id]');
        const sample = s.samples.find(x => x.id === row.dataset.sampleId);
        if(!sample) return;
        // showAll: opened by clicking / focusing the box -> the whole Product List to pick from; typing narrows it down
        function renderSuggestions(showAll){
          if(document.activeElement !== input){
            closeProductSuggestBox();
            return;
          }
          const matches = showAll === true || !input.value.trim() ? allProductMatches() : fuzzyProductMatches(input.value, 8);
          if(matches.length === 0){
            closeProductSuggestBox();
            return;
          }
          const box = getSharedProductSuggestBox();
          box.innerHTML = matches.map(p => `
            <div class="ing-suggestion-item" data-id="${escapeHtml(p.id)}">
              <span class="ing-suggestion-name">${escapeHtml(productPickerLabel(p))}</span>
            </div>
          `).join('');
          const r = input.getBoundingClientRect();
          box.style.left = (window.scrollX + r.left) + 'px';
          box.style.top = (window.scrollY + r.bottom + 4) + 'px';
          box.style.width = r.width + 'px';
          box.classList.add('open');
          box.querySelectorAll('.ing-suggestion-item').forEach(item => {
            item.addEventListener('mousedown', e => {
              e.preventDefault();
              const matched = productList.find(x => x.id === item.dataset.id);
              // someone else's save may have swapped the objects since this box was drawn
              const live = submissions.find(x => x.id === s.id) || s;
              const target = live.samples.find(x => x.id === sample.id);
              if(matched && target){
                target.productId = matched.id;
                target.manualProductName = '';
                target.spec = {};
                scheduleSubmissionSave(live);
              }
              closeProductSuggestBox();
              renderSubmissionsList();
            });
          });
        }
        input.addEventListener('input', e => {
          sample.productId = '';
          sample.manualProductName = e.target.value.trim();
          scheduleSubmissionSave(s);
          renderSuggestions(false);
        });
        input.addEventListener('focus', () => { input.select(); renderSuggestions(true); });
        input.addEventListener('click', () => { if(!document.querySelector('.ssample-suggestions.open')) renderSuggestions(true); });
        wireSuggestKeys(input, () => document.querySelector('.ssample-suggestions'), () => renderSuggestions(true));   // arrow keys + Enter pick from the list
        input.addEventListener('blur', closeProductSuggestBox);
        // The table's own horizontal-scroll wrapper can move the input out
        // from under an already-open dropdown -- just close it rather than
        // trying to track a moving target.
        input.closest('table')?.parentElement?.addEventListener('scroll', closeProductSuggestBox, { passive: true });
      });
    }
  });
}

// The echo of this browser's own save keeps the object the page is already working on: the boxes hold on to it, and swapping
// in a fresh copy (while the redraw is skipped, below) left a picked product showing nothing
function mergeSnapshot(docs){
  const local = new Map(submissions.map(s => [s.id, s]));
  return docs.map(d => {
    const incoming = d.data(), mine = local.get(incoming.id);
    const echo = mine && incoming.updatedBy === mine.updatedBy
      && (incoming.updatedAt === mine.updatedAt || (d.metadata.hasPendingWrites && incoming.updatedAt < mine.updatedAt));
    return echo ? mine : incoming;
  });
}

export function attachSampleSubmissionsListener(){
  unsubscribeSubmissions = onSnapshot(sampleSubmissionsCol, snapshot => {
    submissions = mergeSnapshot(snapshot.docs);
    submissionsLoaded = true;
    if(mainFeatureView !== 'sampleSubmissions'){ refreshHomeAlerts(); return; }
    // Every keystroke in the Product box saves the submission, and that save comes straight back through this listener --
    // rebuilding the list then replaced the box mid-typing (one character, then the cursor was gone). While a field of the list
    // has focus the page already shows what was typed, so the rebuild is skipped.
    const a = document.activeElement;
    if(a && a.closest && a.closest('#submissionsList') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    renderSubmissionsList();
  }, err => {
    console.error('Forge: sample submissions listener error', err);
    showCloudError('Failed to load sample submissions from Firebase: ' + err.message);
  });
}

// Tears down the sampleSubmissions Firestore listener and resets state to
// empty — called from the shared sign-out handler in app.js, same pattern
// as resetTrialsState/resetProductsState.
export function resetSampleSubmissionsState(){
  if(unsubscribeSubmissions){ unsubscribeSubmissions(); unsubscribeSubmissions = null; }
  submissionsLoaded = false;
  submissions = [];
}

export { submissions, submissionExpandedIds, unsubscribeSubmissions };
