// Standalone public "share a link" project intake page — deliberately
// NOT part of the main authenticated app (doesn't import app.js/
// projects.js at all, no Firebase Auth). Anyone with a link like
// submit.html?token=... can fill this in and save without ever logging
// in; the token itself (not a login) is what Firestore's security rules
// use to scope what they can touch, to exactly one pendingSubmissions
// doc — see the /pendingSubmissions rule in firestore.rules for the
// other half of that story.
//
// Deliberately out of scope for this first version: Idea/Reference
// Images and Recipe file attachments -- either would mean exposing more
// of the authenticated app's own Firestore collections/Storage to the
// public, or base64-inlining photos into this doc and risking
// Firestore's 1MiB document limit on a form nobody in-house is watching
// fill up. Everything else on the New Project form (all its plain
// text/number/date fields, the Product table, plus the Cooking
// Guidelines steps list) is here.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCAgzfoTpXFCOijaenipzH1Ev1gYXOceTU",
  authDomain: "forge-food-dev.firebaseapp.com",
  projectId: "forge-food-dev",
  storageBucket: "forge-food-dev.firebasestorage.app",
  messagingSenderId: "887048653492",
  appId: "1:887048653492:web:deb9535727e37fb1fea5e1",
  measurementId: "G-JXPV3WHGTE"
};
const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

// Kept in sync manually with PROJECT_STATUSES in projects.js -- this page
// can't import that module directly, since projects.js pulls in the
// entire authenticated app (Firebase Auth, every other collection) this
// page is deliberately built to avoid needing at all.
const PROJECT_STATUSES = ['Not Started', 'In Progress', 'Blocked / On Hold', 'Paused', 'In Review', 'Completed', 'Cancelled'];
const PROJECT_STATUS_LABELS = {
  'Not Started': 'Not Started (ยังไม่เริ่ม)',
  'In Progress': 'In Progress (กำลังดำเนินการ)',
  'Blocked / On Hold': 'Blocked / On Hold (ติดปัญหา / รอการตัดสินใจ)',
  'Paused': 'Paused (พักโครงการ)',
  'In Review': 'In Review (รอตรวจสอบ)',
  'Completed': 'Completed (เสร็จสมบูรณ์)',
  'Cancelled': 'Cancelled (ยกเลิก)'
};
// Kept in sync manually with CURRENCY_OPTIONS in projects.js, same reason
// as PROJECT_STATUSES above.
const CURRENCY_OPTIONS = ['THB','JPY','USD','CNY','EUR'];

function escapeHtml(s){
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function blankSubmission(){
  return {
    submissionStatus: 'pending', createdAt: Date.now(), updatedAt: Date.now(),
    name: '', status: PROJECT_STATUSES[0], requestDate: '', startDate: '', targetEndDate: '',
    customerName: '', destinationCountry: '',
    ownerSalesRep: '', factorySalesRep: '', responsiblePerson: '', factoryName: '',
    portionWeightQty: '', portionWeightUnit: '', portionPerUnit: '',
    innerPackQty: '', innerPackWeightUnit: '', innerPackUnit: '',
    outerPackQty: '', outerPackUnit: '', outerPackContainerUnit: '',
    moqQty: '', moqUnit: '',
    flavors: [],
    requirements: {
      packagingCondition: '', storageCondition: '', shelfLife: '',
      composition: '', recipe: '',
      cookingCondition: { method: '', steps: [] },
      note: '', certificate: ''
    }
  };
}

// This page is meant to be shared as ONE fixed, permanent URL (no token)
// -- whoever opens it clicks "+ Add Request Project" themselves, which
// generates a fresh random token client-side and quietly rewrites the URL
// to include it (see startNewRequest below), rather than a team member
// having to hand out a freshly-generated link every single time someone
// new needs to submit something. A token in the URL from the start just
// means someone's returning to a request they (or someone else) already
// started -- same page, same behavior either way from here on.
let token = new URLSearchParams(location.search).get('token') || '';
const bannerEl = document.getElementById('submitStatusBanner');
const rootEl = document.getElementById('submitFormRoot');
function showBanner(html, kind){
  bannerEl.className = kind === 'error' ? '' : 'overview-empty';
  bannerEl.style.display = 'block';
  bannerEl.style.marginBottom = '16px';
  if(kind === 'error'){
    bannerEl.style.cssText += 'background:#c0392b;color:#fff;padding:10px 16px;border-radius:var(--radius);font-size:13px;';
  }
  bannerEl.innerHTML = html;
}
function clearBanner(){
  bannerEl.style.display = 'none';
  bannerEl.innerHTML = '';
}

// Cooking Guidelines' steps list is edited as plain state here, same
// "staged array, re-rendered on every change" pattern the main app uses
// for the same field.
let cookingSteps = [];

// Product table -- same fields as the authenticated app's own Product
// table (see blankFlavor/newProjectFlavors in projects.js), duplicated
// here in miniature since this standalone page can't import
// projects.js. Same staged-array pattern as cookingSteps above, but
// with per-field ids so add/remove only ever re-renders this table's
// own root, never the whole form (which would lose an in-progress edit
// to a different field).
let flavors = [];
function blankFlavor(){
  return { id: crypto.randomUUID(), name: '', sampleQty: '', sampleQtyUnit: '', sampleRequestDate: '', targetPrice: '', actualPrice: '', priceCurrency: 'THB', priceUnit: 'kg', formulaRefCode: '', note: '' };
}
function flavorTableHtml(){
  const rows = flavors.map(f => `
    <tr data-flavor-id="${escapeHtml(f.id)}">
      <td><input type="text" class="flavor-name" value="${escapeHtml(f.name||'')}" placeholder="e.g. Red bean"></td>
      <td><input type="number" class="flavor-sample-qty" value="${escapeHtml(f.sampleQty||'')}" step="any" min="0" placeholder="e.g. 50"></td>
      <td><input type="text" class="flavor-sample-qty-unit" value="${escapeHtml(f.sampleQtyUnit||'')}" placeholder="e.g. pcs"></td>
      <td><input type="date" class="flavor-sample-request-date" value="${escapeHtml(f.sampleRequestDate||'')}"></td>
      <td><input type="number" class="flavor-target-price" value="${escapeHtml(f.targetPrice||'')}" step="any" min="0"></td>
      <td><input type="number" class="flavor-actual-price" value="${escapeHtml(f.actualPrice||'')}" step="any" min="0"></td>
      <td><select class="proj-select flavor-currency">${CURRENCY_OPTIONS.map(c => `<option value="${c}" ${c === (f.priceCurrency || 'THB') ? 'selected' : ''}>${c}</option>`).join('')}</select></td>
      <td><input type="text" class="flavor-unit" value="${escapeHtml(f.priceUnit || 'kg')}" placeholder="unit"></td>
      <td><input type="text" class="flavor-formula-ref" value="${escapeHtml(f.formulaRefCode||'')}" placeholder="e.g. JPN01-25"></td>
      <td><input type="text" class="flavor-note" value="${escapeHtml(f.note||'')}" placeholder="Note"></td>
      <td><button type="button" class="icon-btn" title="Delete this product" data-role="remove-flavor">×</button></td>
    </tr>
  `).join('');
  return `
    <div class="flavor-table-scroll">
    <table class="flavor-table flavor-table-edit">
      <thead><tr><th>Product</th><th>Sample Qty</th><th>Unit</th><th>Sample Request Date</th><th>Target Price</th><th>Actual Price</th><th>Currency</th><th>Per</th><th>Formula / Reference No.</th><th>Note</th><th></th></tr></thead>
      <tbody class="flavors-tbody">${rows}</tbody>
    </table>
    </div>
    <button type="button" class="btn btn-sm add-row-btn" id="addFlavorBtn">+ Add Product</button>
  `;
}
function wireFlavorTable(){
  const root = document.getElementById('flavorTableRoot');
  root.querySelectorAll('.flavors-tbody tr[data-flavor-id]').forEach(row => {
    const flavor = flavors.find(x => x.id === row.dataset.flavorId);
    if(!flavor) return;
    row.querySelector('.flavor-name').addEventListener('change', e => { flavor.name = e.target.value.trim(); });
    row.querySelector('.flavor-sample-qty').addEventListener('change', e => { flavor.sampleQty = e.target.value.trim(); });
    row.querySelector('.flavor-sample-qty-unit').addEventListener('change', e => { flavor.sampleQtyUnit = e.target.value.trim(); });
    row.querySelector('.flavor-sample-request-date').addEventListener('change', e => { flavor.sampleRequestDate = e.target.value; });
    row.querySelector('.flavor-target-price').addEventListener('change', e => { flavor.targetPrice = e.target.value.trim(); });
    row.querySelector('.flavor-actual-price').addEventListener('change', e => { flavor.actualPrice = e.target.value.trim(); });
    row.querySelector('.flavor-currency').addEventListener('change', e => { flavor.priceCurrency = e.target.value; });
    row.querySelector('.flavor-unit').addEventListener('change', e => { flavor.priceUnit = e.target.value.trim(); });
    row.querySelector('.flavor-formula-ref').addEventListener('change', e => { flavor.formulaRefCode = e.target.value.trim(); });
    row.querySelector('.flavor-note').addEventListener('change', e => { flavor.note = e.target.value.trim(); });
    row.querySelector('[data-role="remove-flavor"]').addEventListener('click', () => {
      flavors = flavors.filter(x => x.id !== flavor.id);
      root.innerHTML = flavorTableHtml();
      wireFlavorTable();
    });
  });
  document.getElementById('addFlavorBtn').addEventListener('click', () => {
    flavors.push(blankFlavor());
    root.innerHTML = flavorTableHtml();
    wireFlavorTable();
  });
}

// "My Requests": a plain list of {token, name} in this browser's own
// localStorage -- deliberately NOT a Firestore query across the whole
// collection (that's restricted to signed-in team members now anyway,
// see the /pendingSubmissions `list` rule in firestore.rules), so
// whoever's on this shared link only ever sees requests THEY personally
// started on THIS browser, never anyone else's. Each entry is refreshed
// with a live getDoc (by its own known token, which is always allowed)
// to show its current status.
const MY_SUBMISSIONS_KEY = 'forgeMySubmissions';
function getMySubmissionEntries(){
  try{
    const raw = localStorage.getItem(MY_SUBMISSIONS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  }catch{
    return [];
  }
}
function rememberMySubmission(tok, name){
  const list = getMySubmissionEntries().filter(e => e.token !== tok);
  list.unshift({ token: tok, name: name || '' });
  try{ localStorage.setItem(MY_SUBMISSIONS_KEY, JSON.stringify(list.slice(0, 50))); }catch{}
}
function forgetMySubmission(tok){
  const list = getMySubmissionEntries().filter(e => e.token !== tok);
  try{ localStorage.setItem(MY_SUBMISSIONS_KEY, JSON.stringify(list)); }catch{}
}

// Hidden for now: the app has no place to read requests, so the page takes none and saves nothing.
// To use it again, set this to true, let the public create in firestore.rules (pendingSubmissions) and bring back
// the Pending Submissions button on Projects.
const ACCEPTING_REQUESTS = false;

async function init(){
  if(!ACCEPTING_REQUESTS){
    rootEl.innerHTML = '<div class="card" style="text-align:center;padding:32px 20px;"><p style="margin:0;color:var(--text-dim);">This form is not open at the moment. Please contact the person who sent you this link.</p></div>';
    return;
  }
  if(!token){
    await renderLanding();
    return;
  }
  await loadAndRenderToken();
}

async function renderLanding(){
  clearBanner();
  const tracked = getMySubmissionEntries();
  rootEl.innerHTML = `
    <div class="card" style="text-align:center;padding:32px 20px;">
      <p style="margin-bottom:16px;color:var(--text-dim);">Click below to submit a new project request.</p>
      <button class="btn btn-primary btn-sm" id="btnStartRequest">+ Add Request Project</button>
      <p id="startRequestFeedback" style="margin-top:12px;font-size:13px;color:var(--danger);"></p>
    </div>
    ${tracked.length ? `
    <div class="card" id="myRequestsCard" style="margin-top:16px;">
      <div class="dash-card-title">My Requests</div>
      <div id="myRequestsList"><div class="overview-empty">Loading…</div></div>
    </div>
    ` : ''}
  `;
  document.getElementById('btnStartRequest').addEventListener('click', startNewRequest);
  if(tracked.length) await renderMyRequestsList(tracked);
}

const SUBMISSION_STATUS_INFO = {
  pending: { label: 'Pending', color: 'var(--text-dim)' },
  imported: { label: 'Approved', color: 'var(--ok)' },
  rejected: { label: 'Rejected', color: 'var(--danger)' }
};
async function renderMyRequestsList(tracked){
  const results = await Promise.all(tracked.map(async entry => {
    try{
      const snap = await getDoc(doc(db, 'pendingSubmissions', entry.token));
      return snap.exists() ? { token: entry.token, ...snap.data() } : null;
    }catch{
      return null;
    }
  }));
  const live = results.filter(Boolean);
  // Anything that's gone (a team member deleted it) drops out of the
  // list and stops being tracked, rather than showing a dead entry
  // forever.
  const liveTokens = new Set(live.map(r => r.token));
  tracked.filter(e => !liveTokens.has(e.token)).forEach(e => forgetMySubmission(e.token));

  const card = document.getElementById('myRequestsCard');
  if(!live.length){ card?.remove(); return; }
  const listEl = document.getElementById('myRequestsList');
  listEl.innerHTML = live.map(sub => {
    const info = SUBMISSION_STATUS_INFO[sub.submissionStatus] || { label: sub.submissionStatus, color: 'var(--text-dim)' };
    const canContinue = sub.submissionStatus === 'pending';
    return `
      <div class="user-admin-row">
        <div class="user-admin-row-main">
          <div class="user-admin-row-email">${escapeHtml(sub.name || '(no project name yet)')}</div>
          <div class="user-admin-row-meta">
            <span style="color:${info.color};font-weight:600;">${escapeHtml(info.label)}</span>
            ${sub.decidedBy ? ` · Handled by ${escapeHtml(sub.decidedBy)}` : ''}
          </div>
        </div>
        <div class="user-admin-row-actions">
          ${canContinue ? `<button class="btn btn-sm" data-role="continue-request" data-token="${escapeHtml(sub.token)}">Continue Editing</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
  listEl.querySelectorAll('[data-role="continue-request"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      token = btn.dataset.token;
      history.replaceState(null, '', `?token=${token}`);
      await loadAndRenderToken();
    });
  });
}

// Same 192-bit CSPRNG token generation as the authenticated app's own
// Share Link feature (see generateSubmissionToken in projects.js) -- this
// page generates its own rather than needing one handed to it, since the
// whole point of the fixed link is that nobody has to do that per
// submitter anymore.
function generateToken(){
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function startNewRequest(){
  const btn = document.getElementById('btnStartRequest');
  const feedback = document.getElementById('startRequestFeedback');
  btn.disabled = true;
  feedback.textContent = '';
  try{
    const newToken = generateToken();
    await setDoc(doc(db, 'pendingSubmissions', newToken), blankSubmission());
    token = newToken;
    // Tracked immediately (even before anything's actually filled in) so
    // it shows up under My Requests -- if they navigate away before
    // saving, they can still find their way back to it by name once it
    // has one, rather than the request effectively becoming unreachable.
    rememberMySubmission(newToken, '');
    // Swaps the URL in place (no reload) so refreshing or bookmarking
    // from here on returns to this exact request, without ever leaving
    // the landing page's blank state behind in browser history.
    history.replaceState(null, '', `?token=${newToken}`);
    cookingSteps = [];
    flavors = [];
    render(blankSubmission());
  }catch(err){
    feedback.textContent = 'Could not start a new request: ' + (err.message || err);
    btn.disabled = false;
  }
}

async function loadAndRenderToken(){
  let data;
  try{
    const snap = await getDoc(doc(db, 'pendingSubmissions', token));
    data = snap.exists() ? snap.data() : blankSubmission();
  }catch(err){
    showBanner('Could not load this form: ' + (err.message || err), 'error');
    return;
  }
  if(data.submissionStatus === 'imported' || data.submissionStatus === 'rejected'){
    const who = data.decidedBy ? ` by ${escapeHtml(data.decidedBy)}` : '';
    const verb = data.submissionStatus === 'imported' ? 'approved and imported' : 'rejected';
    showBanner(`This submission has been ${verb}${who}. If you need to make further changes, please contact whoever sent you this link.`, 'info');
    return;
  }
  cookingSteps = [...(data.requirements?.cookingCondition?.steps || [])];
  flavors = (data.flavors || []).map(f => ({ ...f, id: f.id || crypto.randomUUID() }));
  render(data);
}

// Every control on the form gets a name for screen readers, rows added later too.
function labelFields(){
  rootEl.querySelectorAll('.field').forEach(field => {
    const label = field.querySelector(':scope > label');
    if(!label) return;
    field.querySelectorAll(':scope > input, :scope > select, :scope > textarea, :scope > .combo-row > input').forEach((el, i) => {
      if(!i) label.htmlFor = el.id;
      else el.setAttribute('aria-label', `${label.textContent.trim()}, ${i === 1 ? 'unit' : 'per'}`);
    });
  });
  rootEl.querySelectorAll('td input, td select').forEach(el => {
    const head = el.closest('table').querySelectorAll('th')[el.closest('td').cellIndex];
    el.setAttribute('aria-label', head?.textContent.trim() || el.placeholder);
  });
  rootEl.querySelectorAll('.cooking-step-input').forEach((el, i) => el.setAttribute('aria-label', `Cooking step ${i + 1}`));
}
new MutationObserver(labelFields).observe(rootEl, { childList: true, subtree: true });

function stepsListHtml(){
  const rows = cookingSteps.map((s, i) => `
    <div class="trial-string-list-row" data-idx="${i}">
      <span class="trial-string-list-num">${i + 1}.</span>
      <input type="text" class="cooking-step-input" value="${escapeHtml(s)}" placeholder="e.g. Reheat from frozen, 2-3 minutes">
      <button type="button" class="icon-btn" data-role="remove-step" data-idx="${i}" title="Remove">×</button>
    </div>
  `).join('');
  return rows + `<button type="button" class="btn btn-sm add-row-btn" id="addStepBtn">+ Add</button>`;
}

function render(data){
  rootEl.innerHTML = `
    <div class="card">
      <div class="requirements-box" style="margin-top:0;">
        <div class="requirements-box-title">Project Information</div>
        <div class="project-header-grid">
          <div class="field" style="margin-bottom:0;">
            <label>Project Name</label>
            <input type="text" id="fName" value="${escapeHtml(data.name)}" placeholder="e.g. Sunrise Foods Q3 Launch">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Status</label>
            <select class="proj-select" id="fStatus">
              ${PROJECT_STATUSES.map(s => `<option value="${escapeHtml(s)}" ${s === data.status ? 'selected' : ''}>${escapeHtml(PROJECT_STATUS_LABELS[s])}</option>`).join('')}
            </select>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Request Date</label>
            <input type="date" id="fRequestDate" value="${escapeHtml(data.requestDate)}">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Start Date</label>
            <input type="date" id="fStartDate" value="${escapeHtml(data.startDate)}">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Target / End Date</label>
            <input type="date" id="fTargetEndDate" value="${escapeHtml(data.targetEndDate)}">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Customer Name</label>
            <input type="text" id="fCustomer" value="${escapeHtml(data.customerName)}" placeholder="e.g. ABC Trading Co.">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Destination Country</label>
            <input type="text" id="fDestination" value="${escapeHtml(data.destinationCountry)}" placeholder="e.g. Japan">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Project Owner</label>
            <input type="text" id="fOwner" value="${escapeHtml(data.ownerSalesRep)}" placeholder="e.g. Somchai">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Factory Sales Rep</label>
            <input type="text" id="fFactoryRep" value="${escapeHtml(data.factorySalesRep)}" placeholder="e.g. Preecha">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Responsible Person (PD)</label>
            <input type="text" id="fResponsible" value="${escapeHtml(data.responsiblePerson)}" placeholder="e.g. Kanya">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Factory</label>
            <input type="text" id="fFactory" value="${escapeHtml(data.factoryName)}" placeholder="e.g. Rayong Plant 2">
          </div>
        </div>
      </div>
      <div class="requirements-box">
        <div class="requirements-box-title">Requirements</div>
        <div class="field" style="margin-bottom:8px;">
          <label>Product</label>
          <div id="flavorTableRoot">${flavorTableHtml()}</div>
        </div>
        <div class="project-header-grid" style="margin-bottom:8px;">
          <div class="field" style="margin-bottom:0;">
            <label>Portion Weight</label>
            <div class="combo-row">
              <input type="number" id="fPortionQty" value="${escapeHtml(data.portionWeightQty)}" placeholder="e.g. 20" step="any" min="0">
              <input type="text" id="fPortionUnit" value="${escapeHtml(data.portionWeightUnit)}" placeholder="e.g. g">
              <span>/</span>
              <input type="text" id="fPortionPerUnit" value="${escapeHtml(data.portionPerUnit)}" placeholder="e.g. pcs">
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Inner Packing</label>
            <div class="combo-row">
              <input type="number" id="fInnerQty" value="${escapeHtml(data.innerPackQty)}" placeholder="e.g. 30" step="any" min="0">
              <input type="text" id="fInnerWeightUnit" value="${escapeHtml(data.innerPackWeightUnit)}" placeholder="e.g. g">
              <span>/</span>
              <input type="text" id="fInnerPackUnit" value="${escapeHtml(data.innerPackUnit)}" placeholder="e.g. pack">
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Outer Packing</label>
            <div class="combo-row">
              <input type="number" id="fOuterQty" value="${escapeHtml(data.outerPackQty)}" placeholder="e.g. 24" step="any" min="0">
              <input type="text" id="fOuterPackUnit" value="${escapeHtml(data.outerPackUnit)}" placeholder="e.g. pack">
              <span>/</span>
              <input type="text" id="fOuterContainerUnit" value="${escapeHtml(data.outerPackContainerUnit)}" placeholder="e.g. carton">
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>MOQ</label>
            <div class="combo-row">
              <input type="number" id="fMoqQty" value="${escapeHtml(data.moqQty)}" placeholder="e.g. 500" step="any" min="0">
              <input type="text" id="fMoqUnit" value="${escapeHtml(data.moqUnit)}" placeholder="e.g. pcs">
            </div>
          </div>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Packaging condition</label>
          <textarea id="fPackaging" placeholder="e.g. Microwaveable black plastic tray">${escapeHtml(data.requirements?.packagingCondition)}</textarea>
        </div>
        <div class="project-header-grid" style="grid-template-columns:repeat(2,1fr);margin-bottom:8px;">
          <div class="field" style="margin-bottom:0;">
            <label>Storage Condition</label>
            <input type="text" id="fStorageCondition" value="${escapeHtml(data.requirements?.storageCondition)}" placeholder="e.g. Keep frozen at -18°C">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Shelf Life (from production date)</label>
            <input type="text" id="fShelfLife" value="${escapeHtml(data.requirements?.shelfLife)}" placeholder="e.g. 12 months">
          </div>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Composition</label>
          <textarea id="fComposition" placeholder="e.g. Teriyaki Sauce: Soy Sauce 40%, Mirin 25%, Sugar 20%, Sake 15%">${escapeHtml(data.requirements?.composition)}</textarea>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Recipe</label>
          <textarea id="fRecipe" placeholder="Reference / attachment notes">${escapeHtml(data.requirements?.recipe)}</textarea>
        </div>
        <div class="field requirements-box-divider-below" style="margin-bottom:8px;">
          <label>Cooking Guidelines</label>
          <input type="text" id="fCookingMethod" value="${escapeHtml(data.requirements?.cookingCondition?.method)}" placeholder="e.g. Microwave">
          <div style="margin-top:8px;" id="stepsListRoot">${stepsListHtml()}</div>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Note</label>
          <textarea id="fNote" placeholder="Anything else not covered above">${escapeHtml(data.requirements?.note)}</textarea>
        </div>
        <div class="field requirements-box-divider" style="margin-bottom:0;">
          <label>Certificate</label>
          <input type="text" id="fCertificate" value="${escapeHtml(data.requirements?.certificate)}" placeholder="e.g. Halal certificate">
        </div>
      </div>
      <div style="display:flex;gap:8px;margin-top:12px;align-items:center;">
        <button class="btn btn-primary btn-sm" id="btnSubmit">Save</button>
        <span id="submitFeedback" style="font-size:13px;color:var(--text-dim);"></span>
      </div>
    </div>
  `;

  document.getElementById('stepsListRoot').querySelectorAll('[data-role="remove-step"]').forEach(btn => {
    btn.addEventListener('click', () => {
      cookingSteps.splice(parseInt(btn.dataset.idx, 10), 1);
      document.getElementById('stepsListRoot').innerHTML = stepsListHtml();
      wireStepsList();
    });
  });
  wireStepsList();
  wireFlavorTable();

  document.getElementById('btnSubmit').addEventListener('click', () => save(data));
}

function wireStepsList(){
  const root = document.getElementById('stepsListRoot');
  root.querySelectorAll('.cooking-step-input').forEach((inp, idx) => {
    inp.addEventListener('change', () => { cookingSteps[idx] = inp.value.trim(); });
  });
  root.querySelectorAll('[data-role="remove-step"]').forEach(btn => {
    btn.addEventListener('click', () => {
      cookingSteps.splice(parseInt(btn.dataset.idx, 10), 1);
      root.innerHTML = stepsListHtml();
      wireStepsList();
    });
  });
  document.getElementById('addStepBtn').addEventListener('click', () => {
    cookingSteps.push('');
    root.innerHTML = stepsListHtml();
    wireStepsList();
  });
}

async function save(existing){
  const btn = document.getElementById('btnSubmit');
  const feedback = document.getElementById('submitFeedback');
  const v = id => document.getElementById(id).value.trim();
  const name = v('fName');
  if(!name){
    feedback.textContent = 'Please enter a Project Name before saving.';
    feedback.style.color = 'var(--danger)';
    document.getElementById('fName').focus();
    return;
  }
  btn.disabled = true;
  feedback.style.color = 'var(--text-dim)';
  feedback.textContent = 'Saving...';
  const payload = {
    submissionStatus: 'pending',
    createdAt: existing.createdAt || Date.now(),
    updatedAt: Date.now(),
    name,
    status: v('fStatus'),
    requestDate: v('fRequestDate'), startDate: v('fStartDate'), targetEndDate: v('fTargetEndDate'),
    customerName: v('fCustomer'), destinationCountry: v('fDestination'),
    ownerSalesRep: v('fOwner'), factorySalesRep: v('fFactoryRep'), responsiblePerson: v('fResponsible'), factoryName: v('fFactory'),
    portionWeightQty: v('fPortionQty'), portionWeightUnit: v('fPortionUnit'), portionPerUnit: v('fPortionPerUnit'),
    innerPackQty: v('fInnerQty'), innerPackWeightUnit: v('fInnerWeightUnit'), innerPackUnit: v('fInnerPackUnit'),
    outerPackQty: v('fOuterQty'), outerPackUnit: v('fOuterPackUnit'), outerPackContainerUnit: v('fOuterContainerUnit'),
    moqQty: v('fMoqQty'), moqUnit: v('fMoqUnit'),
    flavors,
    requirements: {
      packagingCondition: v('fPackaging'),
      storageCondition: v('fStorageCondition'),
      shelfLife: v('fShelfLife'),
      composition: v('fComposition'),
      recipe: v('fRecipe'),
      cookingCondition: {
        method: v('fCookingMethod'),
        steps: [...document.querySelectorAll('.cooking-step-input')].map(el => el.value.trim()).filter(Boolean)
      },
      note: v('fNote'),
      certificate: v('fCertificate')
    }
  };
  try{
    await setDoc(doc(db, 'pendingSubmissions', token), payload);
    rememberMySubmission(token, name);
    // Back to the fixed landing link, not left sitting on the just-saved
    // form -- My Requests below the "+ Add Request Project" button is
    // where this request (and anything else already started on this
    // browser) shows up from here on.
    history.replaceState(null, '', location.pathname);
    token = '';
    await renderLanding();
  }catch(err){
    feedback.style.color = 'var(--danger)';
    feedback.textContent = 'Could not save: ' + (err.message || err);
    btn.disabled = false;
  }
}

init();
