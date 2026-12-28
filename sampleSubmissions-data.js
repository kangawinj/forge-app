// Sample Submissions -- pure data/model helpers (submission/sample shape
// builders, migration, Firestore save helpers, Project/Product lookups,
// the shared Product-picker suggestion box, and summary computations),
// no full-list rendering. Split out of sampleSubmissions.js -- see that
// file's own top-of-file comment for the overall file split.
import {
  uid, currentUser, sampleSubmissionsCol, productList, db,
  sampleSubmissionCountersCol, projects, bangkokMonthStr, compositionSummaryText, metaLists, metaItemName
} from './app.js';
import {
  setDoc, doc, runTransaction, getDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const SUBMISSION_DECISION_OPTIONS = ['Approved', 'Revise', 'Rejected'];
export const SUBMISSION_DEV_STATUS_OPTIONS = ['Ready', 'In Process', 'On Hold'];

export function submissionLabel(s){
  return s.formNo ? `${s.formNo}${s.customer ? ' — ' + s.customer : ''}` : (s.customer || 'Untitled submission');
}

// Sample ID is always derived from the submission's own Form No. (so a
// sample can be traced back to which shipment it came from at a glance),
// never typed by hand -- see the "seq" field on each sample below. It's
// stable once assigned: a sample keeps its seq for life regardless of
// where it sits in the list, so deleting or reordering other rows never
// changes it, and it's never reused once assigned even after a delete
// (nextSampleSeq only ever counts up, matching issueSubmissionFormNo's
// own never-reused-number guarantee).
export function sampleIdFor(s, sample){
  return sample.seq ? `${s.formNo || 'SS-----'}-S${String(sample.seq).padStart(2, '0')}` : '—';
}
// Defensive fix-up for a sample that predates this feature (seq missing)
// -- assigns it the next number in this submission's own sequence,
// exactly like a freshly-added sample would get (see "+ Add Sample"
// below), and reports whether anything actually changed so the caller
// only re-saves when needed.
export function backfillSampleSeqs(s){
  let changed = false;
  if(typeof s.nextSampleSeq !== 'number'){ s.nextSampleSeq = 0; changed = true; }
  s.samples.forEach(sample => {
    if(!sample.seq){
      s.nextSampleSeq += 1;
      sample.seq = s.nextSampleSeq;
      changed = true;
    }
  });
  return changed;
}

export function blankSample(){
  return {
    id: uid(), seq: null, productId: '', manualProductName: '',
    developmentStatus: '', lotNo: '',
    requestedQty: '', actualQtySent: '', netWtPerBag: '', storage: '', remarks: '',
    taste: '', texture: '', appearance: '', convenience: '',
    decision: '', feedback: '', owner: '', dueDate: '', nextAction: '',
    certification: '', currency: '', leadTime: '', customerComment: '', unitValue: '', photo: '', spec: {}
  };
}

// Docs Request -- a checklist rather than free text, per the user's
// requested format. taxInvoiceDetails only matters (and only renders)
// when taxInvoice is checked; otherDetails only when other is checked.
export function blankDocs(){
  return {
    specification: false, quotation: false, taxInvoice: false, other: false,
    taxInvoiceDetails: {
      carrierName: '', flightNo: '', portOfLoading: '', portOfDestination: '',
      departureDateTime: '', arrivalDateTime: ''
    },
    otherDetails: ''
  };
}
// A submission saved before Docs became a checklist has `docs` as a plain
// string -- rather than silently dropping whatever was typed there, it's
// carried forward into the "Other documents" checkbox/detail field, the
// closest equivalent in the new shape.
export function normalizeDocs(docs){
  if(docs && typeof docs === 'object'){
    return { ...blankDocs(), ...docs, taxInvoiceDetails: { ...blankDocs().taxInvoiceDetails, ...(docs.taxInvoiceDetails || {}) } };
  }
  const blank = blankDocs();
  if(typeof docs === 'string' && docs.trim()){
    blank.other = true;
    blank.otherDetails = docs;
  }
  return blank;
}

export function blankSubmission(){
  return {
    id: uid(), projectId: '',
    formNo: '', docDate: '', courier: '', customer: '', projectLead: '',
    expectedReceipt: '', trackingNo: '', destination: '', coordinator: '', deliveryCompany: '', deliveryLocation: '',
    shipmentStorage: '', purpose: '', presentDate: '', receiver: '', docs: blankDocs(),
    samples: [], nextSampleSeq: 0,
    handling: '', status: '',
    feedbackOwner: '', feedbackDue: '', nextReview: '', notes: '',
    preparedByName: '', preparedByDate: '', receivedByName: '', receivedByDate: '',
    // Shipping documents (Packing List / Sample Invoice buttons)
    shipperName: '', shipperAddress: '', consigneeName: '', consigneeAddress: '',
    cartons: '', grossWeightKg: '', cartonSize: '', countryOfOrigin: '', hsCode: '', invoiceCurrency: '', exportReason: '',
    createdBy: currentUser?.email || '', createdAt: Date.now(),
    updatedBy: currentUser?.email || '', updatedAt: Date.now()
  };
}
// The "Duplicate" button: everything on the form is copied into a new submission. What belongs to that one shipment is left
// empty -- its Form No. (the caller issues the next one), its Excel file in the Drive folder (so it is never written over),
// the tracking number, the acknowledgement and the customer's answers on each sample.
export function duplicateSubmission(s){
  const copy = JSON.parse(JSON.stringify(migrateSubmission(s)));
  ['driveFile', 'driveFolder', 'driveSavedAt', 'driveSignature', 'driveCells', 'driveSyncedAt', 'previousFormNo'].forEach(k => delete copy[k]);
  const blank = blankSubmission();
  ['id', 'formNo', 'trackingNo', 'status', 'receivedByName', 'receivedByDate', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'].forEach(k => { copy[k] = blank[k]; });
  const answers = ['taste', 'texture', 'appearance', 'convenience', 'decision', 'feedback', 'owner', 'dueDate', 'nextAction', 'customerComment'];
  copy.samples.forEach(row => { row.id = uid(); answers.forEach(k => { row[k] = ''; }); });
  return copy;
}
// Project Lead, Coordinator, Prepared by and Received by read "First Last (Nickname)", from the Contact Directory. A name saved earlier (usually the
// nickname) is matched to its contact; one that matches nobody, or two different people, stays as it was typed.
export function contactPersonLabel(c){
  const full = [c.firstName, c.lastName].map(x => String(x || '').trim()).filter(Boolean).join(' ');
  if(!full) return metaItemName(c);
  const nick = String(c.nickname || '').trim();
  return nick && nick.toLowerCase() !== full.toLowerCase() ? `${full} (${nick})` : full;
}
export function fullPersonName(value){
  const want = String(value || '').trim().toLowerCase();
  if(!want) return value || '';
  const found = new Set((metaLists.salesReps || []).filter(c => [contactPersonLabel(c), metaItemName(c), c.nickname, [c.firstName, c.lastName].filter(Boolean).join(' ')]
    .some(x => String(x || '').trim().toLowerCase() === want)).map(contactPersonLabel));
  return found.size === 1 ? [...found][0] : value;
}
export function migrateSubmission(s){
  return {
    ...s,
    docDate: s.docDate || s.preparedByDate || '',   // the Doc. Date is now the Date under Prepared by (Acknowledgement)
    projectLead: fullPersonName(s.projectLead),
    coordinator: fullPersonName(s.coordinator),
    preparedByName: fullPersonName(s.preparedByName),
    receivedByName: fullPersonName(s.receivedByName),
    docs: normalizeDocs(s.docs),
    samples: Array.isArray(s.samples) ? s.samples.map(row => ({ ...blankSample(), ...row })) : []
  };
}

export function saveSubmissionToCloud(s){
  return setDoc(doc(sampleSubmissionsCol, s.id), s);
}
export function scheduleSubmissionSave(s){
  s.updatedAt = Date.now();
  s.updatedBy = currentUser?.email || '';
  saveSubmissionToCloud(s);
}

// Atomic "SS-<YYMM>-<seq>" Form No. (e.g. SS-2611-01 = the 1st submission created in November 2026, Bangkok time), collision-safe
// even when two people hit "+ New Submission" at the same instant -- same runTransaction() read-and-increment-in-one-step
// pattern as recipes.js's createNewTrial(), against a per-month counter doc (sampleSubmissionCounters/m<YYMM>.maxSeq), so the
// number restarts at 001 every month. It is a counter, not a count of what is left: deleting a submission never frees its number.
// tx.set(...,{merge:true}) (rather than tx.update) because the first submission of a month has no counter doc yet to update.
// Older numbers (SS-0001, SS-2026-0001) are left as they are.
export async function issueSubmissionFormNo(){
  const ym = bangkokMonthStr();                                   // "2026-11"
  const yymm = ym.slice(2, 4) + ym.slice(5, 7);                   // "2611"
  const counterRef = doc(sampleSubmissionCountersCol, 'm' + yymm);
  const nextSeq = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const seq = (snap.exists() ? (snap.data().maxSeq || 0) : 0) + 1;
    tx.set(counterRef, { maxSeq: seq }, { merge: true });
    return seq;
  });
  return `SS-${yymm}-${String(nextSeq).padStart(2, '0')}`;
}

// ---- One-time renumbering of the old "SS-<year>-<4 digits>" Form Nos. (from SS-2026-0003 onwards) into SS-<YYMM>-<seq> ----
// The month is the one the submission was created in (Bangkok time); within a month the numbers follow the creation order and
// carry on after whatever the month's counter has already reached. The old number is kept on the submission as previousFormNo.
const OLD_FORM_NO = /^SS-(20\d{2})-(\d{4})$/;
export function needsRenumber(s){
  const m = OLD_FORM_NO.exec(s.formNo || '');
  return !!m && +m[2] >= 3;
}
const BKK_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' });
function yymmOf(ms){
  const [y, m] = BKK_MONTH.format(new Date(ms || Date.now())).split('-');   // "2026-11"
  return y.slice(2) + m;
}
// What would change, without changing anything: [{ s, oldNo, newNo, yymm }]
export async function planRenumber(subs){
  const cands = subs.filter(needsRenumber).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.formNo.localeCompare(b.formNo));
  const byMonth = new Map();
  cands.forEach(s => { const k = yymmOf(s.createdAt || s.updatedAt); if(!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(s); });
  const plan = [];
  for(const [yymm, list] of byMonth){
    const snap = await getDoc(doc(sampleSubmissionCountersCol, 'm' + yymm));
    let seq = snap.exists() ? (snap.data().maxSeq || 0) : 0;
    list.forEach(s => { seq += 1; plan.push({ s, oldNo: s.formNo, newNo: `SS-${yymm}-${String(seq).padStart(2, '0')}`, yymm }); });
  }
  return plan;
}
// Does it: one transaction per month (re-reads the month's counter, so a submission created meanwhile cannot get the same number)
export async function applyRenumber(plan){
  const byMonth = new Map();
  plan.forEach(p => { if(!byMonth.has(p.yymm)) byMonth.set(p.yymm, []); byMonth.get(p.yymm).push(p); });
  const done = [];
  for(const [yymm, list] of byMonth){
    const counterRef = doc(sampleSubmissionCountersCol, 'm' + yymm);
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      let seq = snap.exists() ? (snap.data().maxSeq || 0) : 0;
      const out = list.map(p => {
        seq += 1;
        const newNo = `SS-${yymm}-${String(seq).padStart(2, '0')}`;
        tx.update(doc(sampleSubmissionsCol, p.s.id), { formNo: newNo, previousFormNo: p.oldNo, updatedAt: Date.now(), updatedBy: currentUser?.email || '' });
        return { p, newNo };
      });
      tx.set(counterRef, { maxSeq: seq }, { merge: true });
      return out;
    });
    result.forEach(({ p, newNo }) => { p.s.previousFormNo = p.oldNo; p.s.formNo = newNo; done.push({ ...p, newNo }); });
  }
  return done;
}

// Looks up a submission's linked Project (for the "Project" picker's
// auto-fill, see applyProjectAutofill below). Only meaningful for a user
// who can see Projects at all -- callers must check hasModuleAccess
// ('projects') before rendering the picker in the first place.
export function linkedProject(s){
  return s.projectId ? (projects.find(p => p.id === s.projectId) || null) : null;
}
// One-shot copy (not a live lookup like linkedProduct below) -- picking a
// Project is meant to pre-fill a starting point for these fields, which
// the user can then freely edit without it snapping back if the Project
// record changes later. customerName/destinationCountry are a direct
// match; Project Lead/Coordinator map to a Project's PD (Responsible
// Person) and Sales Rep, the closest existing equivalents.
export function applyProjectAutofill(s, project){
  if(!project) return;
  s.customer = project.customerName || '';
  s.destination = project.destinationCountry || '';
  s.projectLead = project.responsiblePerson || '';
  s.coordinator = project.ownerSalesRep || '';
}

// Looks up a sample row's linked Product List item live (never copied onto
// the row) so an edit to the Product List record is reflected everywhere
// it's referenced without re-entry -- see the plan's "single source of
// truth" decision. Returns null for a manual/unlinked row.
export function linkedProduct(sample){
  return sample.productId ? (productList.find(p => p.id === sample.productId) || null) : null;
}
// Prices typed on a sample (EXW / Sales): once the sample has a currency, a number is shown as money ("฿11.00", "$11.00", "¥1,100").
// What is stored is just the number; text that is not a number is shown as typed.
const CURRENCY_SYMBOLS = { THB: '฿', JPY: '¥', USD: '$', CNY: 'CN¥', EUR: '€' };
export function moneyNumber(v){
  const s = String(v ?? '').replace(/[,\s]/g, '').replace(/^[^\d.\-]+/, '');
  return /^-?\d*\.?\d+$/.test(s) ? parseFloat(s) : null;
}
export function formatMoney(v, currency){
  const n = moneyNumber(v);
  const cur = String(currency || '').trim().toUpperCase();
  if(n === null || !cur) return String(v ?? '');
  const dp = cur === 'JPY' ? 0 : 2;
  const num = n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return CURRENCY_SYMBOLS[cur] ? CURRENCY_SYMBOLS[cur] + num : `${cur} ${num}`;
}

// What a sample shows for its product information: whatever was typed on the sample (row.spec, only the fields that were
// edited), otherwise the linked Product List item's value. Used by the form, the printed form and the Packing List / Invoice.
export function sampleSpec(row){
  const p = linkedProduct(row);
  const o = row.spec || {};
  const pick = (k, pv) => (k in o ? String(o[k] ?? '') : (pv === undefined || pv === null ? '' : String(pv)));
  return {
    code: pick('code', p?.code), sampleCode: pick('sampleCode', p?.sampleCode),
    cookingInstruction: pick('cookingInstruction', p?.cookingInstruction),
    composition: pick('composition', p ? compositionSummaryText(p.composition).replace(/%, /g, '%\n') : ''),   // one ingredient per line
    allergens: pick('allergens', p?.allergens), processedArea: pick('processedArea', p?.processedArea), factory: pick('factory', p?.factory),
    packingStyle: pick('packingStyle', p?.packingStyle), size: pick('size', p?.size), moq: pick('moq', p?.moq),
    exwPrice: pick('exwPrice', p?.exwPrice), salesPrice: pick('salesPrice', p?.salesPrice), remarks: pick('remarks', p?.remarks)
  };
}
export function sampleProductName(sample){
  const p = linkedProduct(sample);
  return p ? p.name : (sample.manualProductName || '');
}
export function productPickerLabel(p){
  return p.code ? `${p.code} — ${p.name}` : (p.name || 'Untitled product');
}
function isSubsequence(query, text){
  let qi = 0;
  for(let i = 0; i < text.length && qi < query.length; i++){
    if(text[i] === query[qi]) qi++;
  }
  return qi === query.length;
}
// Same ranked-match approach as recipes.js's fuzzyMaterialMatches, adapted
// to search productList by code/name/sampleCode instead of an ingredient's
// EN/TH name.
export function fuzzyProductMatches(query, limit){
  const q = (query || '').trim().toLowerCase();
  if(!q) return [];
  const scored = productList.map(p => {
    const label = `${p.code || ''} ${p.name || ''} ${p.sampleCode || ''}`.toLowerCase();
    let score = 0;
    if(label.startsWith(q)) score = 3;
    else if(label.includes(q)) score = 2;
    else if(isSubsequence(q, label)) score = 1;
    return { p, score, label };
  }).filter(x => x.score > 0);
  scored.sort((a,b) => b.score - a.score || a.label.localeCompare(b.label));
  return scored.slice(0, limit || 8).map(x => x.p);
}

// The whole Product List, in code order, for opening the picker without typing anything first
export function allProductMatches(limit){
  return [...productList].sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true }) || String(a.name || '').localeCompare(String(b.name || ''))).slice(0, limit || 60);
}

// One suggestion dropdown shared across every sample row's Product
// picker, appended straight to <body> so it's never subject to an
// ancestor's overflow clipping or transform-containing-block quirks --
// see the product-picker wiring below for why that matters. Lazily
// created once and reused for the page's lifetime (renderSubmissionsList
// rebuilds #submissionsList often, but never touches <body> itself, so
// this survives every re-render without leaking a fresh element each time).
let sharedProductSuggestBox = null;
export function getSharedProductSuggestBox(){
  if(!sharedProductSuggestBox){
    sharedProductSuggestBox = document.createElement('div');
    sharedProductSuggestBox.className = 'ing-suggestions ssample-suggestions';
    // pressing anywhere in the list (its scroll bar, the gaps) must not take the focus away from the Product box, which would close the list
    sharedProductSuggestBox.addEventListener('mousedown', e => e.preventDefault());
    document.body.appendChild(sharedProductSuggestBox);
  }
  return sharedProductSuggestBox;
}
export function closeProductSuggestBox(){
  if(sharedProductSuggestBox){
    sharedProductSuggestBox.classList.remove('open');
    sharedProductSuggestBox.innerHTML = '';
  }
}

export function toNum(v){
  const n = parseFloat(v);
  return isFinite(n) ? n : null;
}
// Requested/Sent/Ready/Variance -- computed fresh from samples[] on every
// render, never a separately-edited field that could drift out of sync
// with the rows it summarizes (see the plan's "summaries are computed"
// decision).
export function computeQuantitySummary(samples){
  const requested = samples.reduce((s, row) => s + (toNum(row.requestedQty) || 0), 0);
  const sent = samples.reduce((s, row) => s + (toNum(row.actualQtySent) || 0), 0);
  const ready = samples.filter(row => row.developmentStatus === 'Ready').length;
  return { requested, sent, variance: sent - requested, ready, total: samples.length };
}
export function computeFollowUpSummary(samples){
  const counts = { Approved: 0, Revise: 0, Rejected: 0, 'No decision': 0 };
  samples.forEach(row => {
    const d = SUBMISSION_DECISION_OPTIONS.includes(row.decision) ? row.decision : 'No decision';
    counts[d]++;
  });
  return counts;
}
export function overallAvg(row){
  const scores = [row.taste, row.texture, row.appearance, row.convenience].map(toNum).filter(v => v !== null);
  return scores.length ? (scores.reduce((s,v) => s+v, 0) / scores.length) : null;
}
