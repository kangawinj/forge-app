// Pure data/model helpers for Projects -- status/task math, blank-record
// builders, and Firestore save/delete -- no DOM rendering. Split out of
// projects.js -- see projects.js's own top-of-file comment for the
// overall file split.
import { escapeHtml, currentUser, uid, projectsCol, PROJECT_STAGES, db, showCloudError } from './app.js';
import { lockedByOther, lockText } from './edit-locks.js';
import { setDoc, doc, deleteDoc, collection, getDoc, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { blankRequirements } from './projects-requirements.js';


// since ¥ alone is ambiguous between JPY and CNY. Unlike the physical
// packaging/weight/MOQ units above (now the user-editable Units reference
// list — see metaLists.units / unitsDatalist), currency is a closed,
// small set that doesn't make sense to let grow arbitrarily, so it stays
// a plain <select>.
export const CURRENCY_OPTIONS = ['THB','JPY','USD','CNY','EUR'];

// Overall project lifecycle status (distinct from PROJECT_STAGES, which
// tracks each individual product's stage within a project).
// Project category (International / Domestic / Checking / Long time): picked on the project; when left on Auto,
// Thailand as the Target Market counts as Domestic and any other country as International (Checking and Long time
// are never worked out, they are always picked by hand). Nothing is written for Auto -- it is computed on the fly.
export const PROJECT_CATEGORIES = [
  { key: 'international', label: 'International' },
  { key: 'domestic', label: 'Domestic' },
  { key: 'checking', label: 'Checking' },
  { key: 'longtime', label: 'Long time' }
];
export function projectCategoryOf(p){
  const own = PROJECT_CATEGORIES.find(c => c.key === (p?.category || ''));
  if(own) return { key: own.key, label: own.label, auto: false };
  const country = String(p?.destinationCountry || '').trim().toLowerCase();
  if(!country || ['n/a', 'na', '-', 'tbc', 'tbd'].includes(country)) return { key: '', label: '', auto: true };
  const key = (country === 'thailand' || country === 'thai') ? 'domestic' : 'international';
  return { key, label: PROJECT_CATEGORIES.find(c => c.key === key).label, auto: true };
}

// Project priority (how important / urgent the work is): picked on the project, "" = not set. Same three levels as
// Reference Lists > Project Priority.
export const PROJECT_PRIORITIES = [
  { key: 'critical', label: 'Critical / Urgent', short: 'Critical', hint: 'Requires immediate action or has a close deadline' },
  { key: 'high', label: 'High / Important', short: 'High', hint: 'Affects customers, sales, or key plans' },
  { key: 'normal', label: 'Normal', short: 'Normal', hint: 'Can proceed according to the regular work plan' }
];
export function priorityRank(p){
  const i = PROJECT_PRIORITIES.findIndex(x => x.key === (p?.priority || ''));
  return i < 0 ? PROJECT_PRIORITIES.length : i;
}
// "Harbor Seafood - Poke Bowl" -> { product: "Poke Bowl", customer: "Harbor Seafood" }, so the product is what gets read
// first. Only when the part before the dash really is the project's customer (one letter may differ, for spelling such as
// Fukuishi / Fukuichi); any other name is kept whole, with the customer on file under it.
export function projectNameParts(p){
  const name = (p?.name || '').trim() || 'Untitled project';
  const onFile = (p?.customerName || '').trim();
  const m = name.match(/^(.+?)\s+-\s+(.+)$/);
  const plain = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if(m && onFile){
    const a = plain(m[1]), b = plain(onFile).slice(0, a.length);
    const off = a.length === b.length ? [...a].filter((ch, i) => ch !== b[i]).length : Infinity;
    if(a.length >= 3 && off <= (a.length >= 6 ? 1 : 0)) return { product: m[2].trim(), customer: m[1].trim() };
  }
  return { product: name, customer: onFile };
}
export function priorityPillHtml(key){
  const x = PROJECT_PRIORITIES.find(p => p.key === key);
  return x ? `<span class="prio-badge prio-${x.key}" title="${x.label} -- ${x.hint}">${x.short}</span>` : '';
}

// the priority as a coloured word (tables and lists)
export function priorityTextHtml(key){
  const x = PROJECT_PRIORITIES.find(p => p.key === key);
  return x ? `<span class="prio-text prio-${x.key}" title="${x.label} -- ${x.hint}">${x.short}</span>` : '';
}

// The development stage bar on a project's page; '' until someone picks one
export const PROJECT_DEV_STAGES = ['Request', 'Development', 'Trial', 'Evaluation', 'Approval', 'Launch'];
export const PROJECT_STATUSES = ['Not Started','In Progress','Blocked / On Hold','Paused','In Review','Completed','Cancelled'];
export const PROJECT_STATUS_LABELS = {
  'Not Started': 'Not Started',
  'In Progress': 'In Progress',
  'Blocked / On Hold': 'Blocked / On Hold',
  'Paused': 'Paused',
  'In Review': 'In Review',
  'Completed': 'Completed',
  'Cancelled': 'Cancelled'
};

// Position along the pipeline (Not Started -> In Progress -> In Review ->
// Completed) each status represents, plus a color that doubles as a status
// signal: On Hold reuses the "stuck partway" position but in red (needs
// attention), Cancelled shows full-width in muted grey (closed out, not
// "achieved").
export const PROJECT_STATUS_BAR = {
  'Not Started': { pct: 0, color: 'var(--border)' },
  'In Progress': { pct: 40, color: 'var(--accent)' },
  'Blocked / On Hold': { pct: 40, color: 'var(--danger)' },
  'Paused': { pct: 40, color: '#d4a017' },
  'In Review': { pct: 75, color: 'var(--primary)' },
  'Completed': { pct: 100, color: 'var(--ok)' },
  'Cancelled': { pct: 100, color: 'var(--text-dim)' }
};
export function projectStatusBarHtml(status){
  const s = status || PROJECT_STATUSES[0];
  const cfg = PROJECT_STATUS_BAR[s] || PROJECT_STATUS_BAR['Not Started'];
  return `<div class="proj-status-bar-track" title="${escapeHtml(s)}"><div class="proj-status-bar-fill" style="width:${cfg.pct}%;background:${cfg.color};"></div></div>`;
}

// Pill colors are separate from PROJECT_STATUS_BAR's progress-bar colors —
// a bar fill can just be var(--accent) etc., but a pill needs a light
// background + readable text + border all at once, which CSS custom
// properties can't derive from a single color value via string concatenation
// (var(...) isn't a hex string), so each status gets its own explicit triple.
export const PROJECT_STATUS_PILL = {
  'Not Started': { bg:'var(--bg)', border:'var(--border)', text:'var(--text-dim)' },
  'In Progress': { bg:'var(--accent-light)', border:'var(--accent)', text:'var(--primary-dark)' },
  'Blocked / On Hold': { bg:'var(--danger-light)', border:'var(--danger)', text:'var(--danger)' },
  'Paused': { bg:'#fff6d6', border:'#d4a017', text:'#8a6500' },
  'In Review': { bg:'var(--primary-light)', border:'var(--primary)', text:'var(--primary-dark)' },
  'Completed': { bg:'var(--ok-light)', border:'var(--ok)', text:'var(--ok)' },
  'Cancelled': { bg:'var(--bg)', border:'var(--border)', text:'var(--text-dim)' }
};
export function statusPillHtml(status){
  const s = status || PROJECT_STATUSES[0];
  const cfg = PROJECT_STATUS_PILL[s] || PROJECT_STATUS_PILL['Not Started'];
  return `<span class="status-pill" style="background:${cfg.bg};color:${cfg.text};border-color:${cfg.border};">${escapeHtml(s)}</span>`;
}

// Cancelled projects show a neutral grey photo ring — every other status,
// including Completed, glows in its real status color (see PROJECT_STATUS_PILL).
export function projectPhotoStatusColor(status){
  const s = status || PROJECT_STATUSES[0];
  if(s === 'Cancelled') return 'var(--text-dim)';
  return (PROJECT_STATUS_PILL[s] || PROJECT_STATUS_PILL['Not Started']).border;
}

// Only stages that represent forward progress toward a finished product —
// On Hold/Cancelled products don't have a meaningful position on this scale,
// so they're excluded from the average rather than distorting it.
export const STAGE_PROGRESS_ORDER = ['Requested','Formulating','Sampling','Customer Review','Approved','In Production'];
export function projectProgressPct(p){
  const prods = (p.products || []).filter(pr => STAGE_PROGRESS_ORDER.includes(pr.stage));
  if(!prods.length) return 0;
  const sum = prods.reduce((s, pr) => s + STAGE_PROGRESS_ORDER.indexOf(pr.stage), 0);
  return Math.round((sum / prods.length) / (STAGE_PROGRESS_ORDER.length - 1) * 100);
}
export function projectHasUpdateThisMonth(p){
  const now = new Date();
  // a Monthly Update counts too, not only an Activities Update
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if((p.monthlySummaries || []).some(ms => ms.month === month)) return true;
  return (p.monthlyUpdates || []).some(mu => {
    if(!mu.date) return false;
    const d = new Date(mu.date);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  });
}
// The single most useful next step for this project, shown in the Active
// Projects table — same underlying signals as computeActionItems(), just
// reduced to one line per project instead of a global flat list.
export function projectNextAction(p){
  if(!(p.products || []).length) return 'Add a product';
  if(p.status === 'In Progress' && !projectHasUpdateThisMonth(p)) return "Add this month's update";
  return '—';
}

// Reads the Monthly Update draft fields (date/results/next-plan) out of a
// project's expanded row and, if there's anything worth keeping, appends it
// to monthlyUpdates. Shared by "+ Add Update" and the main Save button —
// Save needs this too, otherwise exiting edit mode silently discards
// whatever was typed there but never explicitly added.
// Older entries only had Activities (results) and Next Plan — Action Taken
// and Next Action are what those mean now, just renamed as part of the
// Plan / Action Taken / Next Action redesign. Plan itself didn't exist
// before, so it's blank on anything migrated. Non-destructive: reads old
// fields as a fallback, never deletes them.
export function migrateMonthlyUpdate(mu){
  return {
    ...mu,
    plan: mu.plan || '',
    // "When" is still just mu.date (a plain "YYYY-MM-DD", unchanged) plus
    // this new optional mu.time ("HH:mm") shown alongside it — kept as two
    // separate fields on purpose rather than merging into one
    // datetime-local value, since mu.date's plain-date format is relied on
    // everywhere (getTaskStatus, computeTaskTracking, the Calendar's day-
    // cell lookup, formatDateLong) and switching it would break all of
    // those string comparisons at once.
    time: mu.time || '',
    planWho: mu.planWho || '',
    planWhere: mu.planWhere || '',
    planWith: mu.planWith || '',
    planOwner: mu.planOwner || '',
    actionTaken: mu.actionTaken !== undefined ? mu.actionTaken : (mu.results || ''),
    nextAction: mu.nextAction !== undefined ? mu.nextAction : (mu.nextPlan || ''),
    nextActionDue: mu.nextActionDue !== undefined ? mu.nextActionDue : (mu.nextPlanDate || ''),
    // Next Action gets the exact same 5W1H shape as Plan (see above) — its
    // own When/Who/Where/How alongside the existing nextAction ("What")
    // and nextActionDue ("When" date part, unchanged for the same reason
    // mu.date stays untouched).
    nextActionTime: mu.nextActionTime || '',
    nextActionWho: mu.nextActionWho || '',
    nextActionWhere: mu.nextActionWhere || '',
    nextActionWith: mu.nextActionWith || '',
    nextActionOwner: mu.nextActionOwner || '',
    autoCreatePlan: !!mu.autoCreatePlan,
    sourceUpdateId: mu.sourceUpdateId || '',
    linkedRecipeId: mu.linkedRecipeId || '',
    attachments: Array.isArray(mu.attachments) ? mu.attachments : [],
    completedDate: mu.completedDate || ''
  };
}
// Combines the 5W1H fields into one line for anywhere Plan is shown as a
// single summary (Task Tracking, the Calendar) — the date itself is left
// out since every one of those places already shows/groups by date some
// other way (a date heading, the day cell itself, the entry's own header).
export function muPlanSummaryLine(mu){
  const parts = [];
  if(mu.time) parts.push(mu.time);
  if(mu.planWho) parts.push(mu.planWho);
  // What before Where — Where (a company name) tends to run long and, in
  // the truncated single-line spots this feeds (Task Tracking, Calendar
  // chips), was pushing What off the end entirely. What is the part
  // actually worth reading if something has to get cut off.
  if(mu.plan) parts.push(mu.plan);
  if(mu.planWhere) parts.push(`@ ${mu.planWhere}`);
  return parts.join(' · ');
}

// "Planned" (auto-created, nothing done yet) vs "logged" (Action Taken has
// been recorded) — derived from the data instead of a separately stored
// status, so it can never drift out of sync with what's actually filled in.
export function monthlyUpdateStatus(mu){
  return mu.actionTaken ? 'logged' : 'planned';
}

// Finer-grained status for the left-border/badge treatment on each timeline
// entry — completed always wins regardless of date (a task logged late is
// still done, not overdue), otherwise it's purely a date comparison against
// today. Recomputed on every render from live data, never stored, so a
// task that's still open automatically flips from "today" to "overdue" the
// moment the calendar turns over — no separate day-rollover logic needed.
export function getTaskStatus(mu, todayStr){
  if(mu.actionTaken) return 'completed';
  if(!mu.date) return 'nodate';
  if(mu.date < todayStr) return 'overdue';
  if(mu.date === todayStr) return 'today';
  return 'upcoming';
}
export function daysBetween(earlierDateStr, laterDateStr){
  const ms = new Date(laterDateStr + 'T00:00:00') - new Date(earlierDateStr + 'T00:00:00');
  return Math.max(1, Math.round(ms / 86400000));
}
export const TASK_STATUS_META = {
  overdue: { icon: '⚠', label: (mu, todayStr) => { const d = daysBetween(mu.date, todayStr); return `Overdue ${d} day${d === 1 ? '' : 's'}`; } },
  today: { icon: '◷', label: () => 'Due Today' },
  completed: { icon: '✓', label: () => 'Completed' },
  upcoming: { icon: '→', label: () => 'Upcoming' },
  nodate: { icon: '–', label: () => 'No Due Date' }
};

export function blankProject(){
  return {
    id: uid(),
    name: "",
    image: "",
    ideaImages: [],            // up to 3 idea / reference pictures of the product (Projects by Status > Idea Image)
    productImages: [],         // up to 3 pictures of the actual product (Projects by Status > Product Image)
    status: PROJECT_STATUSES[0],
    devStage: "",              // one of PROJECT_DEV_STAGES, picked on the project's page
    requestDate: new Date().toISOString().slice(0,10),
    startDate: "",
    targetEndDate: "",
    customerName: "",
    destinationCountry: "",
    ownerSalesRep: "",
    factorySalesRep: "",
    responsiblePerson: "",
    factoryName: "",
    folderUrl: "",             // web link of the project's OneDrive folder (opened by the Folder button)
    // Excel-tracker style columns of Projects by Status (List): who initiated it, whether the sample has been cooked,
    // and a short description of the product
    initiatedBy: "",
    cookedStatus: "",          // "" | "done" | "partial" | "none"
    overview: "",
    reviewed: false,           // ticked in Projects by Status (List) once someone has checked that this project's information is complete
    reviewedBy: "",
    reviewedAt: 0,
    priority: "",              // "" (not set) | "critical" | "high" | "normal"
    category: "",              // "" (worked out from Target Market) | "international" | "domestic" | "checking" | "longtime"
    flavors: [],
    requirements: blankRequirements(),
    portionWeightQty: "",
    portionWeightUnit: "g",
    portionPerUnit: "pcs",
    innerPackQty: "",
    innerPackWeightUnit: "g",
    innerPackUnit: "pack",
    outerPackQty: "",
    outerPackUnit: "pack",
    outerPackContainerUnit: "carton",
    moqQty: "",
    moqUnit: "pcs",
    products: [],
    monthlyUpdates: [],
    // Monthly Updates (per request) -- deliberately its OWN array, not
    // folded into monthlyUpdates above. It started as a simpler view onto
    // that same array, but entries created through the rich Activities
    // Updates editor (Plan/Action Taken/Next Action) were then showing up
    // inside Monthly Update's own month-comparison columns, which read as
    // the two features bleeding into each other -- a real complaint, not
    // just a taste call. Fully separate storage is the only way to
    // guarantee Monthly Update only ever shows what was actually typed
    // into Monthly Update. See blankMonthlySummary in this file.
    monthlySummaries: [],
    quotationAttachment: null,
    specAttachment: null,
    createdBy: currentUser?.email || '',
    createdAt: Date.now(),
    updatedBy: currentUser?.email || '',
    updatedAt: Date.now()
  };
}

// A project can have several flavors/fillings (e.g. a mochi assortment),
// each with its own Target/Actual Price, Formula/Reference No., and Note —
// pricing (and, as of Formula/Reference No., the recipe code too) used to
// be one project-wide field and now lives per flavor instead, since each
// flavor is really its own recipe. Currency and per-unit basis are shared
// by both prices on the same flavor (they're only meaningful compared
// against each other in the same terms), not tracked separately per price.
export function blankFlavor(){
  return { id: uid(), name: "", sampleQty: "", sampleQtyUnit: "", sampleRequestDate: "", targetPrice: "", actualPrice: "", priceCurrency: "THB", priceUnit: "kg", formulaRefCode: "", note: "" };
}

// Monthly Updates (per request) -- one entry is just "what happened this
// month", keyed directly by month ("YYYY-MM", not a date -- there's no
// Plan/Action/Next-Action event this is attached to, so pretending it has
// a specific day the way Activities Updates' own `date` field does would
// be misleading). Lives in its own p.monthlySummaries array, kept
// deliberately separate from p.monthlyUpdates -- see blankProject's own
// comment on why.
// A Monthly Update is written in three languages: English, Thai, Japanese (textEn / textTh / textJa). `text` stays as
// the three joined into one string (blank line between them, English first), so everything that only reads `text`
// -- the month columns, the Excel exports, the activity log -- keeps working unchanged.
export const MONTHLY_LANGS = [
  { key: 'En', label: 'English', placeholder: "What's the progress this month? (English)" },
  { key: 'Th', label: 'ไทย (Thai)', placeholder: 'ความคืบหน้าเดือนนี้ (ภาษาไทย)' },
  { key: 'Ja', label: '日本語 (Japanese)', placeholder: '今月の進捗 (日本語)' }
];
const THAI_CHARS = /[\u0E00-\u0E7F]/;
const JAPANESE_CHARS = /[\u3040-\u30FF\u31F0-\u31FF\u4E00-\u9FFF\uFF66-\uFF9F]/;
// An older entry holds all its languages in the one `text` box: split it into paragraphs (blank-line separated) and
// file each under the script it is written in -- Thai, Japanese, otherwise English.
export function splitMonthlyText(text){
  const out = { En: [], Th: [], Ja: [] };
  String(text || '').split(/\n{2,}/).forEach(block => {
    const b = block.trim();
    if(!b) return;
    out[THAI_CHARS.test(b) ? 'Th' : (JAPANESE_CHARS.test(b) ? 'Ja' : 'En')].push(b);
  });
  return { En: out.En.join('\n\n'), Th: out.Th.join('\n\n'), Ja: out.Ja.join('\n\n') };
}
// Activities Updates keep Thai and English together in one box ("English (ไทย)", or one language per line). The app shows
// the English only; what is stored never changes, and text with no English in it is returned as it is.
export function englishOnly(text){
  const original = String(text || '');
  if(!THAI_CHARS.test(original)) return original;
  const hasEnglish = s => /[A-Za-z]{2,}/.test(s) && !THAI_CHARS.test(s);
  // split into what is inside the outermost (...) and what is around it; a "(" nobody closed runs to the end
  const outside = [], inside = [];
  let depth = 0, buf = '';
  for(const ch of original){
    if(ch === '('){
      if(depth === 0){ outside.push(buf); buf = ''; }else buf += ch;
      depth++;
    }else if(ch === ')' && depth > 0){
      depth--;
      if(depth === 0){ inside.push(buf); outside.push(null); buf = ''; }else buf += ch;
    }else buf += ch;
  }
  if(depth > 0){ inside.push(buf); outside.push(null); buf = ''; }
  outside.push(buf);
  let i = 0;
  const withoutThaiNotes = outside.map(part => {
    if(part !== null) return part;
    const note = inside[i++];
    return THAI_CHARS.test(note) ? '' : `(${note})`;
  }).join('');
  const lines = withoutThaiNotes.split('\n').filter(l => !THAI_CHARS.test(l)).map(l => l.replace(/[ \t]{2,}/g, ' ').trim());
  const english = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if(hasEnglish(english) && !/^\([^()]*\)$/.test(english)) return english;
  // the other way round: Thai first, the English in the brackets
  // (four words or more: a shorter one is usually a code or an abbreviation spelled out, not a translation)
  const note = inside.filter(s => hasEnglish(s) && s.trim().split(/\s+/).length >= 4).join(' ').trim();
  return note || original;
}
export function composeMonthlyText(langs){
  return MONTHLY_LANGS.map(l => (langs[l.key] || '').trim()).filter(Boolean).join('\n\n');
}
export function monthlyLangsOf(ms){
  if(ms && ('textEn' in ms || 'textTh' in ms || 'textJa' in ms)) return { En: ms.textEn || '', Th: ms.textTh || '', Ja: ms.textJa || '' };
  return splitMonthlyText(ms?.text);
}
export function monthlyLangTextareasHtml(cls, values){
  return MONTHLY_LANGS.map(l => `
    <div class="proj-mu-lang">
      <label class="proj-mu-lang-label">${l.label}</label>
      <textarea class="${cls}-${l.key.toLowerCase()}" rows="3" placeholder="${escapeHtml(l.placeholder)}">${escapeHtml((values && values[l.key]) || '')}</textarea>
    </div>`).join('');
}
export function readMonthlyLangs(root, cls){
  return Object.fromEntries(MONTHLY_LANGS.map(l => [l.key, (root.querySelector(`.${cls}-${l.key.toLowerCase()}`)?.value || '').trim()]));
}

export function blankMonthlySummary(month, text, langs){
  const now = Date.now();
  return {
    id: uid(),
    month,
    text: text || '',
    ...(langs ? { textEn: langs.En || '', textTh: langs.Th || '', textJa: langs.Ja || '' } : {}),
    photos: [],
    createdBy: currentUser?.email || '',
    createdAt: now,
    updatedBy: '',
    updatedAt: now
  };
}
// Defensive normalization for a monthlySummaries entry read off Firestore
// -- same lazy-fill-in-missing-fields idea as migrateMonthlyUpdate above,
// in case a field is ever added later.
export function migrateMonthlySummary(ms){
  return {
    ...ms,
    text: ms.text || '',
    photos: ms.photos || [],
    createdBy: ms.createdBy || '',
    updatedBy: ms.updatedBy || ''
  };
}

// A datalist-backed <input> only shows suggestions matching the CURRENT
// text (e.g. "kg" won't suggest while "pcs" is still typed) -- selecting
// the existing value on focus means one click already has it highlighted,
// so opening the dropdown and picking a different unit just types over it
// instead of needing to delete first.
export function selectTextOnFocus(el){
  if(el) el.addEventListener('focus', () => el.select());
}

export function blankProduct(recipeId){
  const now = Date.now();
  return {
    id: uid(),
    recipeId,
    salesRep: '',
    stage: PROJECT_STAGES[0],
    updatedAt: now,
    log: [ { id: uid(), date: now, stage: PROJECT_STAGES[0], note: 'Product added to project', by: currentUser?.email || '' } ]
  };
}

// Packaging spec display strings — "-" when the quantity hasn't been filled
// in yet, same convention as every other optional field in the read-only
// summary (see readOnlyDetailRows).
// None of these fall back to a guessed unit (g/pcs/pack/carton) when one
// hasn't actually been entered -- a blank unit just doesn't appear, rather
// than silently implying a value nobody chose.
export function formatPortionWeight(p){
  if(!p.portionWeightQty) return '-';
  const qty = [p.portionWeightQty, p.portionWeightUnit].filter(Boolean).join(' ');
  return p.portionPerUnit ? `${qty} / ${p.portionPerUnit}` : qty;
}
export function formatInnerPacking(p){
  if(!p.innerPackQty) return '-';
  const qty = [p.innerPackQty, p.innerPackWeightUnit].filter(Boolean).join(' ');
  return p.innerPackUnit ? `${qty} / ${p.innerPackUnit}` : qty;
}
export function formatOuterPacking(p){
  if(!p.outerPackQty) return '-';
  const qty = [p.outerPackQty, p.outerPackUnit].filter(Boolean).join(' ');
  return p.outerPackContainerUnit ? `${qty} / ${p.outerPackContainerUnit}` : qty;
}
export function formatProjectMoq(p){
  if(!p.moqQty) return '-';
  return [p.moqQty, p.moqUnit].filter(Boolean).join(' ');
}

// Copies the template-like fields (name, photo, customer/destination/owner,
// requirements, linked products) but resets everything that represents this
// specific run's history and progress — status, request date, each
// product's stage/log, monthly updates, and the created/updated trail —
// since a duplicate is meant to start over, not carry the original's
// progress forward. Duplicates whatever was last saved on the original, not
// any unsaved edits still sitting in its form.
export function duplicateProject(p){
  const now = Date.now();
  return {
    ...p,
    id: uid(),
    projectCode: '',
    name: (p.name || 'Untitled project').trim() + ' (Copy)',
    status: PROJECT_STATUSES[0],
    devStage: "",
    requestDate: new Date().toISOString().slice(0,10),
    startDate: "",
    targetEndDate: "",
    monthlyUpdates: [],
    monthlySummaries: [],
    products: (p.products || []).map(prod => ({
      id: uid(),
      recipeId: prod.recipeId,
      salesRep: prod.salesRep,
      stage: PROJECT_STAGES[0],
      updatedAt: now,
      log: [ { id: uid(), date: now, stage: PROJECT_STAGES[0], note: 'Product added to project', by: currentUser?.email || '' } ]
    })),
    createdBy: currentUser?.email || '',
    createdAt: now,
    updatedBy: currentUser?.email || '',
    updatedAt: now
  };
}

// ---------- Project Code "PJ-<YYMM>-<NN>" (e.g. PJ-2612-01 = the 1st project of December 2026) ----------
// Same scheme as the Sample Submission Form No. (SS-YYMM-NN): the month is the project's Request Date (or the month it was
// created when it has none), the number restarts every month and is issued in a transaction against a per-month counter
// (projectCounters/m<YYMM>.maxSeq), so two people adding a project at the same moment never get the same code. A code never
// changes once given and is never handed out again, even if the project is deleted.
const projectCountersCol = () => collection(db, 'projectCounters');
const BKK_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' });
export function projectCodeMonth(p){
  const m = /^(\d{4})-(\d{2})/.exec(p.requestDate || '');
  if(m) return m[1].slice(2) + m[2];
  const [y, mo] = BKK_MONTH.format(new Date(p.createdAt || Date.now())).split('-');
  return y.slice(2) + mo;
}
const projectCodeText = (yymm, seq) => `PJ-${yymm}-${String(seq).padStart(2, '0')}`;
export const needsProjectCode = p => !!p && !p.projectCode && !p.isUnassignedBucket;
export const projectCodeHtml = p => p && p.projectCode ? `<span class="proj-code">${escapeHtml(p.projectCode)}</span>` : '';
// a new project: its code is issued and saved onto it (only that field, so nothing typed meanwhile is overwritten)
export async function assignProjectCode(p){
  if(!needsProjectCode(p)) return p ? p.projectCode : '';
  const yymm = projectCodeMonth(p);
  const ref = doc(projectCountersCol(), 'm' + yymm);
  const seq = await runTransaction(db, async tx => {
    const s = await tx.get(ref);
    const n = (s.exists() ? (s.data().maxSeq || 0) : 0) + 1;
    tx.set(ref, { maxSeq: n }, { merge: true });
    return n;
  });
  p.projectCode = projectCodeText(yymm, seq);
  await setDoc(doc(projectsCol, p.id), { projectCode: p.projectCode }, { merge: true });
  return p.projectCode;
}
// Projects made before codes existed: what they would get, without changing anything -- in Request Date order within each
// month, carrying on after whatever that month's counter has already reached. [{ p, yymm, code }]
export async function planProjectCodes(list){
  const cands = list.filter(needsProjectCode)
    .sort((a, b) => (a.requestDate || '9999').localeCompare(b.requestDate || '9999') || (a.createdAt || 0) - (b.createdAt || 0));
  const byMonth = new Map();
  cands.forEach(p => { const k = projectCodeMonth(p); if(!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(p); });
  const plan = [];
  for(const [yymm, ps] of [...byMonth].sort((a, b) => a[0].localeCompare(b[0]))){
    const snap = await getDoc(doc(projectCountersCol(), 'm' + yymm));
    let seq = snap.exists() ? (snap.data().maxSeq || 0) : 0;
    ps.forEach(p => { seq += 1; plan.push({ p, yymm, code: projectCodeText(yymm, seq) }); });
  }
  return plan;
}
// Does it: one transaction per month (re-reads the counter, so a project added meanwhile cannot get the same code)
export async function applyProjectCodes(plan){
  const byMonth = new Map();
  plan.forEach(x => { if(!byMonth.has(x.yymm)) byMonth.set(x.yymm, []); byMonth.get(x.yymm).push(x); });
  let done = 0;
  for(const [yymm, list] of byMonth){
    const ref = doc(projectCountersCol(), 'm' + yymm);
    const result = await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      let seq = snap.exists() ? (snap.data().maxSeq || 0) : 0;
      const out = list.map(x => {
        seq += 1;
        const code = projectCodeText(yymm, seq);
        tx.set(doc(projectsCol, x.p.id), { projectCode: code }, { merge: true });
        return { x, code };
      });
      tx.set(ref, { maxSeq: seq }, { merge: true });
      return out;
    });
    result.forEach(({ x, code }) => { x.p.projectCode = code; done++; });
  }
  return done;
}

export function saveProjectToCloud(p){
  const lock = lockedByOther('project', p.id);
  if(lock){ showCloudError(`Not saved: ${lockText('project', lock)}`); return Promise.resolve(); }
  return setDoc(doc(projectsCol, p.id), p);
}
export function deleteProjectFromCloud(id){
  return deleteDoc(doc(projectsCol, id));
}
export function scheduleProjectSave(p){
  p.updatedAt = Date.now();
  p.updatedBy = currentUser?.email || '';
  saveProjectToCloud(p);
}

export const PROJECT_DIFF_FIELDS = {
  name: 'Project Name', status: 'Status', devStage: 'Development stage', requestDate: 'Request Date', startDate: 'Start Date', targetEndDate: 'Target / End Date',
  customerName: 'Customer Name', destinationCountry: 'Destination Country', ownerSalesRep: 'Project Owner', factorySalesRep: 'Factory Sales Rep',
  responsiblePerson: 'Responsible Person (PD)', factoryName: 'Factory', folderUrl: 'OneDrive folder link',
  projectCode: 'Project Code', initiatedBy: 'Initiated by', cookedStatus: 'Cooked', overview: 'Overview', category: 'Category', reviewed: 'Review completed', priority: 'Priority',
  portionWeightQty: 'Portion Weight Qty', portionWeightUnit: 'Portion Weight Unit', portionPerUnit: 'Portion Per Unit',
  innerPackQty: 'Inner Pack Qty', innerPackWeightUnit: 'Inner Pack Weight Unit', innerPackUnit: 'Inner Pack Unit',
  outerPackQty: 'Outer Pack Qty', outerPackUnit: 'Outer Pack Unit', outerPackContainerUnit: 'Outer Pack Container',
  moqQty: 'MOQ Qty', moqUnit: 'MOQ Unit'
};

// An Activities Update entry's own main fields — linkedRecipeId/attachments
// are deliberately left out, same "main scalar fields only" rule as
// everywhere else (they're refs/arrays, not something a plain before/after
// string reads well for).
export const MU_DIFF_FIELDS = {
  date: 'When (Date)', time: 'When (Time)', planWho: 'Person', plan: 'Activity', planWith: 'With', planWhere: 'Location / Channel', planOwner: 'PD',
  actionTaken: 'Action Taken', completedDate: 'Completed Date',
  nextActionDue: 'Next Action When (Date)', nextActionTime: 'Next Action When (Time)', nextActionWho: 'Next Action Person',
  nextAction: 'Next Action Activity', nextActionWith: 'Next Action With', nextActionWhere: 'Next Action Location / Channel', nextActionOwner: 'Next Action PD'
};

// Auto-fills Completed Date with today the first time Action Taken gets
// filled in, but only if the field was left blank — never overwrites a
// date someone already typed (an entry logged today that was actually
// finished yesterday, say). Clears it back out if Action Taken is emptied
// again, so a reopened/undone task doesn't keep a stale completion date.
export function resolveMuCompletedDate(actionTaken, completedDateInput, todayStr){
  if(!actionTaken.trim()) return '';
  return completedDateInput || todayStr;
}
