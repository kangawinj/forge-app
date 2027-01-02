import { EMPTY, formatDateShort,
  escapeHtml, icon, resizeImageFile, requestAuthConfirm, playContentTransition,
  formatActivityDateTime, formatDateLong, formatTimeOnly, currentUser, uid,
  mainFeatureView, setMainFeatureView, recipesLoaded, currentId, renderMain, renderSidebar,
  recipes, recipeDisplayLabel, fullCode, logActivityEvent, diffMainFields, snapshotMainFields,
  renderBarList, openRecipeFromDashboard, metaLists, metaItemName, projectsCol, PROJECT_STAGES,
  showCloudError, trialStringListHtml, canSeeAllProjects, isCurrentUserAdmin,
  pendingSubmissionsCol, myProfile, activityEventsCol, projectMatchesName, myLinkedName, namesMatch,
  moveToTrash, bangkokMonthStr, bangkokTodayStr, formatMonthYear, formatDocMonth, previousMonthStr,
  wireModalOverlayClose, appSettingsCol, canDeleteRecord, deleteNotAllowedMessage
} from './app.js';
import { refListHasUnsavedChanges, leaveRefListEdit } from './reflists.js';
import { mayEdit, mayTakeOver, syncEditLocks, lockedByOther } from './edit-locks.js';
import { wireProjRange, paintProjRange, clearProjRange } from './projects-range.js';
import { addGrip, colWidth, setColWidth, clampWidth, wireTableColumns } from './col-resize.js';
import { devStageBarHtml, projectSummaryHtml, projectMoreHtml, wireProjectMore } from './project-page.js';
import { bindProjectPrefs, saveProjectPrefs } from './projects-prefs.js';
import { rememberUndo } from './undo-keys.js';
import { syncRoute, copyPlaceLink } from './route.js';
import { datedFileName } from './file-names.js';
import {
  onSnapshot, setDoc, deleteDoc, doc, getDoc, getDocs, query, where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  PROJ_REF_IMAGE_MAX, fileToProjRefImage,
  projRefImagesHtml, blankCookingCondition, getCookingConditions, parseLegacyRequirements,
  CERTIFICATE_TYPES, blankCertificate, getCertificate, certificateSummaryText,
  certificateChecklistHtml, wireCertificateChecklist, readCertificateChecklist, getRequirements
} from './projects-requirements.js';
import {
  CURRENCY_OPTIONS, PROJECT_STATUSES, PROJECT_STATUS_LABELS, PROJECT_STATUS_BAR, PROJECT_STATUS_PILL,
  projectStatusBarHtml, projectPhotoStatusColor, TASK_STATUS_META, migrateMonthlyUpdate,
  muPlanSummaryLine, englishOnly, projectNameParts, monthlyUpdateStatus, getTaskStatus, daysBetween, projectHasUpdateThisMonth,
  projectProgressPct, statusPillHtml, projectNextAction, blankProject, blankFlavor,
  selectTextOnFocus, blankProduct, formatPortionWeight, formatInnerPacking, formatOuterPacking,
  formatProjectMoq, duplicateProject, saveProjectToCloud, deleteProjectFromCloud,
  assignProjectCode, needsProjectCode, planProjectCodes, applyProjectCodes, projectCodeHtml,
  scheduleProjectSave, PROJECT_DIFF_FIELDS, MU_DIFF_FIELDS, resolveMuCompletedDate,
  blankMonthlySummary, migrateMonthlySummary, composeMonthlyText, monthlyLangsOf, monthlyLangTextareasHtml, readMonthlyLangs,
  PROJECT_CATEGORIES, projectCategoryOf, PROJECT_PRIORITIES, priorityRank, priorityPillHtml, priorityTextHtml
} from './projects-data.js';
import { exportProjectsToExcel, exportProjectsStatusTableToExcel } from './projects-excel.js';
import {
  attachPendingSubmissionsListener, toggleSharePanel, renderSharePanel,
  togglePendingSubmissionsPanel, reviewingSubmission, readSubmissionReviewForm,
  currentUserDisplayLabel, completeSubmissionImport, resetPendingSubmissionsState,
  pendingSubmissionsCount
} from './projects-submissions.js';
import {
  projectDocSlotHtml, wireProjectDocSlots, muAttachmentChipsHtml,
  allProjectAttachments, wireMuAttachmentEditor, openMuAttachmentPreview, initMuAttachmentPreviewModal
} from './projects-attachments.js';
// Re-exported: app.js already imports this from projects.js directly.
export { initMuAttachmentPreviewModal };
// Circular import back from the Product Log + MU Edit modal split out
// below -- safe, same pattern proven throughout this session's splits.
import { openProductLogModal, openMuEditModal, renderProductLog, wireProjectModals } from './projects-mu-modal.js';
import { askConfirm, askText, tell } from './dialogs.js';
import { memoHasUnsavedChanges, leaveMemoForm } from './memos.js';

// Guesses which way to translate an Activities Updates field: Thai
// detected anywhere in it (same Thai Unicode block test as the password
// prompt's keyboard-language badge) translates to English, anything else
// translates to Thai — covers the common case of drafting mostly in
// English with no Thai typed yet too.
function guessTranslateTargetLang(text){
  return /[฀-๿]/.test(text) ? 'en' : 'th';
}

// Free, keyless machine translation via the same public endpoint
// translate.google.com's own web page calls (client=gtx) — no API key or
// signup needed, unlike the official paid Google Cloud Translation API.
// This is an unofficial, undocumented use of that endpoint (there's no
// terms-of-service-sanctioned "no key needed" tier of Google Translate),
// so it could be rate-limited or blocked without notice; if that ever
// happens, this is the one function to swap for a paid API call — nothing
// else needs to change, see wireMuTranslateButton below.
async function translateText(text, targetLang){
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url);
  if(!res.ok) throw new Error('Translation service unavailable');
  const data = await res.json();
  // Response shape: [[[translatedChunk, originalChunk, ...], ...], ...] —
  // one translated chunk per sentence/segment; stitched back into one string.
  return data[0].map(chunk => chunk[0]).join('');
}

// Puts the translated text first with the original following in
// parentheses — an Activities Updates entry then reads bilingually, led
// by whichever language was just translated to, instead of losing
// whatever was typed first. Shared by both the "Add Update" panel and
// the "Edit entry" popup, since both use the exact same
// .mu-field-with-translate + .mu-translate-btn markup pair.
export function wireMuTranslateButton(wrapEl){
  const textarea = wrapEl.querySelector('textarea');
  const btn = wrapEl.querySelector('.mu-translate-btn');
  if(!textarea || !btn) return;
  btn.addEventListener('click', async () => {
    const original = textarea.value.trim();
    if(!original) return;
    btn.classList.add('loading');
    try{
      const translated = await translateText(original, guessTranslateTargetLang(original));
      textarea.value = `${translated}\n(${original})`;
    }catch(err){
      console.error('Forge: translation failed', err);
      tell('Translation failed — the free translation service may be temporarily unavailable. Please try again in a moment.');
    }finally{
      btn.classList.remove('loading');
    }
  });
}

// If "Create as Plan automatically" was checked and there's a Next Action
// with a due date, chains a new Planned entry whose Plan is that Next
// Action text — the follow-up shows up ready to log once it's actually
// acted on, instead of retyping the same reminder as a new entry by hand.
// Called after every save of an entry (new or edited), so if a linked
// Plan entry already exists (found via sourceUpdateId) this re-syncs its
// date/time/who/plan/where/how from the source's current Next Action
// fields instead of creating a second one — editing the original Next
// Action later keeps the auto-created entry showing the same thing,
// rather than leaving it frozen at whatever it said at creation time.
// Returns false only when the checkbox was checked but nothing could be
// auto-created because Next Action Activity and/or its due date ("When")
// are still blank — the caller alerts on that, since silently doing
// nothing left the checkbox looking broken with no explanation.
export function maybeAutoCreateNextPlan(p, mu){
  if(!Array.isArray(p.monthlyUpdates)) p.monthlyUpdates = [];
  const existing = p.monthlyUpdates.find(x => x.sourceUpdateId === mu.id);
  if(existing){
    if(mu.nextAction && mu.nextActionDue){
      existing.date = mu.nextActionDue;
      existing.time = mu.nextActionTime || '';
      existing.planWho = mu.nextActionWho || '';
      existing.plan = mu.nextAction;
      existing.planWhere = mu.nextActionWhere || '';
      existing.planWith = mu.nextActionWith || '';
      existing.planOwner = mu.nextActionOwner || '';
    }
    return true;
  }
  if(!mu.autoCreatePlan) return true;
  if(!mu.nextAction || !mu.nextActionDue) return false;
  p.monthlyUpdates.push({
    id: uid(), date: mu.nextActionDue, time: mu.nextActionTime || '',
    planWho: mu.nextActionWho || '', plan: mu.nextAction, planWhere: mu.nextActionWhere || '',
    planWith: mu.nextActionWith || '', planOwner: mu.nextActionOwner || '',
    actionTaken: '', nextAction: '', nextActionDue: '',
    autoCreatePlan: false, sourceUpdateId: mu.id,
    createdBy: currentUser?.email || '', createdAt: Date.now()
  });
  return true;
}

function captureMonthlyUpdateDraft(p, block){
  const dateInput = block.querySelector('.proj-mu-date');
  const timeInput = block.querySelector('.proj-mu-time');
  const whoInput = block.querySelector('.proj-mu-who');
  const planInput = block.querySelector('.proj-mu-plan');
  const whereInput = block.querySelector('.proj-mu-where');
  const withInput = block.querySelector('.proj-mu-with');
  const ownerInput = block.querySelector('.proj-mu-owner');
  const actionInput = block.querySelector('.proj-mu-action');
  const nextActionTimeInput = block.querySelector('.proj-mu-nextaction-time');
  const nextActionWhoInput = block.querySelector('.proj-mu-nextaction-who');
  const nextActionInput = block.querySelector('.proj-mu-nextaction');
  const nextActionWhereInput = block.querySelector('.proj-mu-nextaction-where');
  const nextActionWithInput = block.querySelector('.proj-mu-nextaction-with');
  const nextActionOwnerInput = block.querySelector('.proj-mu-nextaction-owner');
  const nextActionDueInput = block.querySelector('.proj-mu-nextaction-due');
  const autoCreateInput = block.querySelector('.proj-mu-autocreate');
  const recipeInput = block.querySelector('.proj-mu-recipe');
  const completedDateInput = block.querySelector('.proj-mu-completed-date');
  if(!dateInput) return false;
  const date = dateInput.value;
  const time = timeInput?.value || '';
  const planWho = whoInput?.value.trim() || '';
  const plan = planInput.value.trim();
  const planWhere = whereInput?.value.trim() || '';
  const planWith = withInput?.value.trim() || '';
  const planOwner = ownerInput?.value.trim() || '';
  const actionTaken = actionInput.value.trim();
  const nextActionTime = nextActionTimeInput?.value || '';
  const nextActionWho = nextActionWhoInput?.value.trim() || '';
  const nextAction = nextActionInput.value.trim();
  const nextActionWhere = nextActionWhereInput?.value.trim() || '';
  const nextActionWith = nextActionWithInput?.value.trim() || '';
  const nextActionOwner = nextActionOwnerInput?.value.trim() || '';
  const nextActionDue = nextActionDueInput.value;
  const autoCreatePlan = !!autoCreateInput?.checked;
  const linkedRecipeId = recipeInput?.value || '';
  const completedDate = resolveMuCompletedDate(actionTaken, completedDateInput?.value || '', new Date().toISOString().slice(0, 10));
  if(!date || (!plan && !actionTaken && !nextAction)) return false;
  if(!Array.isArray(p.monthlyUpdates)) p.monthlyUpdates = [];
  const mu = {
    id: uid(), date, time, planWho, plan, planWhere, planWith, planOwner, actionTaken,
    nextActionTime, nextActionWho, nextAction, nextActionWhere, nextActionWith, nextActionOwner, nextActionDue, autoCreatePlan,
    linkedRecipeId, attachments: monthlyUpdateDraftAttachments, completedDate,
    sourceUpdateId: '', createdBy: currentUser?.email || '', createdAt: Date.now()
  };
  monthlyUpdateDraftAttachments = [];
  p.monthlyUpdates.push(mu);
  // Left for the caller to invoke -- callers need maybeAutoCreateNextPlan's
  // own return value (whether it actually skipped auto-creating anything)
  // to decide whether to warn the user, which calling it in here and
  // discarding the result can't do.
  return mu;
}


// A single shared holding pen for Activities Updates added straight from
// the Calendar's empty-cell click (see quickAddCalendarPlan below), before
// they've been sorted into a real project. Lazily created the first time
// anyone actually uses that feature -- most teams may never need it at
// all -- and found again after that by the isUnassignedBucket flag rather
// than by name, so nothing breaks if someone renames it or a real project
// happens to also be called "Unassigned".
function getOrCreateUnassignedProject(){
  const existing = projects.find(p => p.isUnassignedBucket);
  if(existing) return existing;
  const p = blankProject();
  p.name = 'Unassigned';
  p.isUnassignedBucket = true;
  projects.push(p);
  saveProjectToCloud(p);
  return p;
}
// Clicking an empty calendar cell shouldn't force picking a project
// first -- that's exactly the friction this is meant to remove -- so it
// creates a blank entry on the Unassigned bucket project and opens the
// same "Update Activity" popup already used everywhere else to fill it
// in (including, while it's still on that bucket project, a "Project"
// picker at the top to move it once one's known -- see
// openMuEditModal/saveMuEditModal). createdFromCalendar marks it so
// closeMuEditModal can quietly remove it again if the popup gets closed
// without anything ever being filled in, instead of leaving a permanent
// blank stub on the calendar.
export function quickAddCalendarPlan(dateStr){
  const p = getOrCreateUnassignedProject();
  const mu = {
    id: uid(), date: dateStr, time: '', planWho: '', plan: '', planWhere: '', planWith: '', planOwner: '',
    actionTaken: '', nextAction: '', nextActionDue: '', nextActionTime: '', nextActionWho: '',
    nextActionWhere: '', nextActionWith: '', nextActionOwner: '', autoCreatePlan: false, sourceUpdateId: '',
    linkedRecipeId: '', attachments: [], completedDate: '', createdFromCalendar: true
  };
  if(!Array.isArray(p.monthlyUpdates)) p.monthlyUpdates = [];
  p.monthlyUpdates.push(mu);
  scheduleProjectSave(p);
  openMuEditModal(p.id, mu.id);
}
export function addProductLogEntry(product, stage, note){
  product.log.push({ id: uid(), date: Date.now(), stage, note: (note || '').trim(), by: currentUser?.email || '' });
  product.stage = stage;
  product.updatedAt = Date.now();
}

// ---------- Share Link: public, no-login project intake (submit.html) ----------
// One fixed URL (no per-recipient token) -- share it once, reuse forever.
// Whoever opens it clicks "+ Add Request Project" themselves and fills in
// a project's details without ever logging in (see submit.html's own
// comment, and the /pendingSubmissions rule in firestore.rules, for how a
// random per-*request* token, generated by that page itself rather than
// handed out from here, scopes what a given submitter can touch). A
// submission only ever becomes a real project once someone on the team
// reviews and imports it from the panel below -- nothing from the public
// page reaches /projects directly.
// Kept in core (not moved to projects-submissions.js with the rest of the
// review workflow) since converting a submission into a pre-filled New
// Project draft means writing straight into this file's own New Project
// panel editing state (newProjectOpen/newProjectFlavors/etc) and calling
// renderNewProjectPanel() -- projects-submissions.js's own state is only
// touched at the very end, via completeSubmissionImport.
async function importSubmission(){
  const btn = document.getElementById('btnImportSubmission');
  btn.disabled = true;
  const submissionId = reviewingSubmission.id;
  const data = readSubmissionReviewForm();
  try{
    await setDoc(doc(pendingSubmissionsCol, submissionId), {
      ...data, submissionStatus: 'imported', createdAt: reviewingSubmission.createdAt || Date.now(), updatedAt: Date.now(),
      decidedBy: currentUserDisplayLabel(), decidedAt: Date.now()
    });
    logActivityEvent('imported', 'submission', data.name || 'Untitled submission');
  }catch(err){
    tell('Could not lock this submission as imported: ' + (err.message || err));
    btn.disabled = false;
    return;
  }
  newProjectOpen = true;
  newProjectImage = '';
  newProjExtra = blankExtra();
  referenceImagesEditing = [];
  recipeAttachmentsEditing = [];
  newProjectFlavors = (data.flavors || []).map(f => ({ ...f, id: f.id || uid() }));
  cookingGuidelinesEditing = data.requirements.cookingCondition.map(g => ({ id: uid(), method: g.method, steps: [...g.steps] }));
  renderNewProjectPanel();
  const setVal = (id, v) => { const el = document.getElementById(id); if(el) el.value = v || ''; };
  setVal('newProjName', data.name);
  setVal('newProjStatus', data.status);
  setVal('newProjRequestDate', data.requestDate);
  setVal('newProjStartDate', data.startDate);
  setVal('newProjTargetEndDate', data.targetEndDate);
  setVal('newProjCustomer', data.customerName);
  setVal('newProjDestination', data.destinationCountry);
  setVal('newProjOwner', data.ownerSalesRep);
  setVal('newProjFactoryRep', data.factorySalesRep);
  setVal('newProjResponsible', data.responsiblePerson);
  setVal('newProjFactory', data.factoryName);
  setVal('newProjInitiatedBy', data.initiatedBy);
  setVal('newProjCooked', data.cookedStatus);
  setVal('newProjCategory', data.category || '');
  setVal('newProjPriority', data.priority || '');
  setVal('newProjOverview', data.overview);
  setVal('newProjPortionQty', data.portionWeightQty);
  setVal('newProjPortionUnit', data.portionWeightUnit);
  setVal('newProjPortionPerUnit', data.portionPerUnit);
  setVal('newProjInnerQty', data.innerPackQty);
  setVal('newProjInnerWeightUnit', data.innerPackWeightUnit);
  setVal('newProjInnerPackUnit', data.innerPackUnit);
  setVal('newProjOuterQty', data.outerPackQty);
  setVal('newProjOuterPackUnit', data.outerPackUnit);
  setVal('newProjOuterContainerUnit', data.outerPackContainerUnit);
  setVal('newProjMoqQty', data.moqQty);
  setVal('newProjMoqUnit', data.moqUnit);
  setVal('newProjReqPackaging', data.requirements.packagingCondition);
  setVal('newProjReqStorageCondition', data.requirements.storageCondition);
  setVal('newProjReqShelfLife', data.requirements.shelfLife);
  setVal('newProjReqComposition', data.requirements.composition);
  setVal('newProjReqRecipe', data.requirements.recipe);
  setVal('newProjReqNote', data.requirements.note);
  // Not a plain setVal -- the panel just rendered a blank checklist (it
  // has no way to know about this imported data at render time), so the
  // imported certificate is applied straight onto the checkboxes/text
  // field afterward, same "render then patch" order as everything else
  // in this import flow.
  const certWrap = document.querySelector('#newProjectPanel .proj-cert-wrap');
  if(certWrap){
    const cert = getCertificate(data.requirements.certificate);
    certWrap.querySelectorAll('.proj-cert-check').forEach(cb => { cb.checked = !!cert[cb.dataset.cert]; });
    const otherField = certWrap.querySelector('.proj-cert-other-field');
    otherField.value = cert.otherDetails || '';
    otherField.style.display = cert.other ? '' : 'none';
  }
  completeSubmissionImport(submissionId);
  newProjectDirty = true;   // filled in from the submission, not saved yet
  document.getElementById('newProjectPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// The page shows one view at a time (remembered on this browser); opening a project replaces the view with that project's own page.
const PROJ_VIEWS = [['table', 'Table', 'list'], ['grid', 'Photos', 'grid'], ['list', 'Monthly updates', 'clock'], ['people', 'By PD', 'users'], ['timeline', 'Timeline', 'sliders-horizontal']];
// Row height of the Table view and widths dragged by a column's edge stay on this device: screens differ
const PROJ_DENSITY_KEY = 'forgeProjDensity';
let projCompact = false;
try{ projCompact = localStorage.getItem(PROJ_DENSITY_KEY) === 'compact'; }catch(e){ /* storage blocked: comfortable rows */ }
let applyProjectWidths = null;   // set each time the table is drawn
const PROJ_VIEW_KEY = 'forgeProjView';
let projView = 'table';
try{ const v = localStorage.getItem(PROJ_VIEW_KEY); if(PROJ_VIEWS.some(x => x[0] === v)) projView = v; }catch(e){ /* storage blocked: start with the table */ }
// A short, wide screen (a phone held sideways): one row of tools, so the list keeps the height
const projShortMQ = window.matchMedia('(min-width:701px) and (max-height:500px)');
projShortMQ.addEventListener('change', () => { if(document.getElementById('projPage')) renderProjectsList(); });
function setProjView(v){
  projView = v;
  try{ localStorage.setItem(PROJ_VIEW_KEY, v); }catch(e){ /* only lasts until reload */ }
}
// Status tabs above the table: Active = everything not finished or cancelled
let projStatusTab = 'Active';
const projStatusOf = p => p.status || PROJECT_STATUSES[0];
const projInTab = (p, tab) => tab === 'All' || (tab === 'Active' ? !['Completed', 'Cancelled'].includes(projStatusOf(p)) : projStatusOf(p) === tab);
// The project whose own page is open: the last one asked for (projectExpandedIds), or the one being edited
function openProjectId(){
  const id = projectEditingId || [...projectExpandedIds].pop();
  return id && projects.some(p => p.id === id && (id === projectEditingId || isProjectCurrentlyVisible(p))) ? id : null;
}
let projListScroll = 0;   // where the list was, to come back to the same place
function openProjectPage(id){
  if(!openProjectId()) projListScroll = window.scrollY;
  projectExpandedIds.clear();
  projectExpandedIds.add(id);
  renderProjectsList();
  window.scrollTo(0, 0);
}
function closeProjectPage(){
  projectExpandedIds.clear();
  renderProjectsList();
  window.scrollTo(0, projListScroll);
}
function clearProjectFilters(){
  projectColumnFilters = {};
  projMuOnlyMissing = false;
  if(projectVisibilityWho.size){ projectVisibilityWho.clear(); renderProjectWhoFilter(); }
  projColFilters.clear();
  saveProjColFilters();
  document.getElementById('projectSearchInput').value = '';
  document.getElementById('btnClearProjectSearch').style.display = 'none';
}
function wireProjectToolbar(main){
  main.querySelectorAll('[data-proj-view]').forEach(btn => btn.addEventListener('click', () => { setProjView(btn.dataset.projView); renderProjectsList(); }));
  main.querySelector('#projViewPick').addEventListener('change', e => { setProjView(e.target.value); renderProjectsList(); });
  main.querySelector('#projStatusPick').addEventListener('change', e => { projStatusTab = e.target.value; renderProjectsList(); });
  main.querySelector('#btnAddProjectShort').addEventListener('click', () => document.getElementById('btnAddProject').click());
  main.querySelector('#projTabs').addEventListener('click', e => {
    const tab = e.target.closest('[data-proj-tab]');
    if(!tab) return;
    projStatusTab = tab.dataset.projTab;
    renderProjectsList();
    document.querySelector(`#projTabs [data-proj-tab="${CSS.escape(projStatusTab)}"]`)?.focus({ preventScroll: true });
  });
  [['projPriorityPick', 'priority'], ['projCategoryPick', 'category']].forEach(([id, key]) => {
    main.querySelector('#' + id).addEventListener('change', e => {
      const v = e.target.value;
      if(v === 'all') projColFilters.delete(key);
      else projColFilters.set(key, new Set([v === 'none' ? '' : v]));
      saveProjColFilters();
      renderProjectsList();
    });
  });
  main.querySelector('#projChips').addEventListener('click', e => {
    const chip = e.target.closest('[data-proj-chip]');
    if(!chip) return;
    const [kind, key] = chip.dataset.projChip.split(':');
    if(kind === 'all') clearProjectFilters();
    else if(kind === 'missing') projMuOnlyMissing = false;
    else if(kind === 'who'){ projectVisibilityWho.clear(); renderProjectWhoFilter(); }
    else if(kind === 'column'){ delete projectColumnFilters[key]; saveProjectPrefs(); }
    else{ projColFilters.delete(key); saveProjColFilters(); }
    renderProjectsList();
  });
  main.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-proj-menu]');
    if(btn) toggleProjMenu(btn.closest('.proj-menu'));
  });
  if(!window.__projMenusWired){
    window.__projMenusWired = true;
    // a menu closes with a click anywhere else, or Esc
    document.addEventListener('click', e => { if(!e.composedPath().some(n => n.classList?.contains('proj-menu'))) toggleProjMenu(null); }, true);
    document.addEventListener('keydown', e => {
      const open = document.querySelector('.proj-menu.open');
      if(e.key !== 'Escape' || !open) return;
      e.stopPropagation();
      toggleProjMenu(null);
      open.querySelector('[data-proj-menu]')?.focus();
    }, true);
  }
}
let projOpenMenu = '';   // id of the open menu, so it stays open when the page redraws under it
function toggleProjMenu(menu){
  projOpenMenu = menu && !menu.classList.contains('open') ? menu.id : '';
  document.querySelectorAll('.proj-menu').forEach(m => {
    m.classList.toggle('open', m.id === projOpenMenu);
    m.querySelector('[data-proj-menu]').setAttribute('aria-expanded', String(m.id === projOpenMenu));
  });
}
// What the list is narrowed down to, each with its own x
function projActiveFilters(){
  const names = (key, set) => { const v = [...set].map(x => projColValueLabel(key, x)); return v.length > 2 ? `${v.length} chosen` : v.join(', ') || 'none'; };
  const title = key => key === 'priority' ? 'Priority' : key === 'category' ? 'Category' : (PROJ_XL_COLS.find(c => c.key === key) || PROJECT_TOGGLE_COLUMNS.find(c => c.key === key))?.label || 'Project';
  const out = [];
  if(['table', 'grid', 'list'].includes(projView)){
    projColFilters.forEach((set, key) => { if(projView !== 'table' || key === 'priority' || key === 'category') out.push([`list:${key}`, title(key), names(key, set)]); });
    if(projView === 'table') Object.entries(projectColumnFilters).forEach(([key, set]) => out.push([`column:${key}`, title(key), names(key, set)]));
    if(projView === 'list' && projMuOnlyMissing) out.push(['missing:', '', 'Not updated this month']);
  }
  if(projectVisibilityWho.size) out.push(['who:', 'PD', [...projectVisibilityWho].map(v => v === PROJECT_WHO_UNASSIGNED ? 'Unassigned' : v).join(', ')]);
  return out;
}
// The Monthly updates tools are drawn with the table; they stand in the bar above it, or inside the card while it fills the window
function placeProjListTools(){
  const slot = document.getElementById('projListTools');
  if(!slot) return;
  const tools = document.querySelector('#projectsDashboard .proj-mu-tools') || slot.querySelector('.proj-mu-tools');   // the newly drawn ones first
  const card = document.querySelector('#projectsDashboard > .dash-card');
  if(projView !== 'list' || !tools){ slot.replaceChildren(); return; }
  if(projListFull) card.prepend(tools); else slot.replaceChildren(tools);
  // on a short screen only More stays in the bar; the other tools move inside it
  if(projShortMQ.matches) tools.querySelector('#projViewMenu .proj-menu-panel')?.prepend(...tools.querySelectorAll(':scope > .proj-mu-progress, :scope > #projMuGoTo, :scope > .proj-views, :scope > #btnExportProjectsStatusExcel'));
}
// Everything above the list that depends on the data: the chosen view, tab counts, the two pick lists
function syncProjectToolbar(visible, openId){
  const page = document.getElementById('projPage');
  page.dataset.view = projView;
  page.toggleAttribute('data-record', !!openId);
  page.classList.toggle('mu-all', projMuAllCols);
  page.querySelectorAll('[data-proj-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.projView === projView)));
  page.querySelectorAll('#projectsToolbar [data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(projView); });
  const tabs = ['Active', ...PROJECT_STATUSES.filter(s => s === projStatusTab || visible.some(p => projStatusOf(p) === s)), 'All'];
  page.querySelector('#projViewPick').value = projView;
  page.querySelector('#projStatusPick').innerHTML = tabs.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)} ${visible.filter(p => projInTab(p, t)).length}</option>`).join('');
  page.querySelector('#projStatusPick').value = projStatusTab;
  document.getElementById('projTabs').innerHTML = tabs.map(t => `<button type="button" role="tab" data-proj-tab="${escapeHtml(t)}" aria-selected="${t === projStatusTab}">${escapeHtml(t)} <span>${visible.filter(p => projInTab(p, t)).length}</span></button>`).join('');
  const pick = (id, key, all, options, valueOf) => {
    const set = projColFilters.get(key), counts = new Map();
    visible.forEach(p => { const v = valueOf(p); counts.set(v, (counts.get(v) || 0) + 1); });
    const now = !set ? 'all' : set.size === 1 ? ([...set][0] || 'none') : 'some';
    document.getElementById(id).innerHTML = `<option value="all">${all}</option>`
      + (now === 'some' ? '<option value="some" disabled>Several chosen</option>' : '')
      + options.map(([k, label]) => `<option value="${escapeHtml(k)}">${escapeHtml(label)} (${counts.get(k) || 0})</option>`).join('')
      + `<option value="none">Not set (${counts.get('') || 0})</option>`;
    document.getElementById(id).value = now;
    document.getElementById(id).classList.toggle('active', !!set);
  };
  pick('projPriorityPick', 'priority', 'All priorities', PROJECT_PRIORITIES.map(x => [x.key, x.label]), p => p.priority || '');
  pick('projCategoryPick', 'category', 'All categories', PROJECT_CATEGORIES.map(c => [c.key, c.label]), p => projectCategoryOf(p).key);
  if(projView !== 'list') document.getElementById('projListTools').replaceChildren();
  const active = projActiveFilters();
  const count = document.getElementById('projFilterCount');
  count.hidden = !active.length;
  count.textContent = active.length;
  const chips = document.getElementById('projChips');
  chips.hidden = !active.length;
  chips.innerHTML = active.map(([id, label, text]) => `<button type="button" data-proj-chip="${escapeHtml(id)}" title="Remove this filter">${label ? `${escapeHtml(label)}: ` : ''}<b>${escapeHtml(text)}</b> ${icon('x', 12)}</button>`).join('')
    + (active.length > 1 ? '<button type="button" class="proj-chip-all" data-proj-chip="all:">Clear all</button>' : '');
}

export function mountProjectsView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('trials-a4-width');
  main.classList.add('main-wide');
  main.innerHTML = `
    <div class="card page-flat" id="projPage">
      <div class="proj-actions-row page-bar">
      <h1 class="page-title">Projects</h1>
      <button type="button" class="btn btn-sm" id="btnAssignProjectCodes" style="display:none;" title="Give the projects made before Project Codes existed their PJ-YYMM-NN code (in Request Date order)">Give Project Codes</button>
      <div class="proj-views" role="group" aria-label="View">${PROJ_VIEWS.map(([key, label, ic]) => `<button type="button" data-proj-view="${key}" title="${label}">${icon(ic, 14)} ${label}</button>`).join('')}</div>
      <button class="btn btn-primary page-new" id="btnAddProject">${icon('plus', 14)} <span class="page-new-long">New Project</span><span class="page-new-short">New</span></button>
      </div>
      <div id="shareLinkPanel"></div>
      <div id="pendingSubmissionsPanel"></div>
      <div id="newProjectPanel"></div>
      <div class="proj-tabs" id="projTabs" role="tablist" aria-label="Status"></div>
      <div id="projectsToolbar">
        <select class="proj-pick active proj-short" id="projViewPick" aria-label="View">${PROJ_VIEWS.map(([key, label]) => `<option value="${key}">${key === 'list' ? 'Monthly' : label}</option>`).join('')}</select>
        <select class="proj-pick proj-short" id="projStatusPick" aria-label="Status" data-for="table list"></select>
        <div class="search-box proj-search-box" data-for="table grid list">
          <input type="text" id="projectSearchInput" placeholder="Search projects" title="Code, name, customer, destination, owner, PD or factory" aria-label="Search projects">
          <button type="button" class="search-clear-btn" id="btnClearProjectSearch" title="Clear search" style="display:none;">${icon('x', 14)}</button>
        </div>
        <div class="proj-menu" id="projFilterMenu">
          <button type="button" class="btn" data-proj-menu aria-expanded="false" aria-haspopup="true">${icon('sliders-horizontal', 14)} Filter <span class="proj-filter-n" id="projFilterCount" hidden></span></button>
          <div class="proj-menu-panel" role="group" aria-label="Filters">
            <label data-for="table grid list"><span>Priority</span><select class="proj-pick" id="projPriorityPick"></select></label>
            <label data-for="table grid list"><span>Category</span><select class="proj-pick" id="projCategoryPick"></select></label>
            <div class="proj-menu-group"><span>Person in charge (PD)</span><div id="projectWhoFilterWrap"></div></div>
          </div>
        </div>
        <div id="projListTools" data-for="list"></div>
        <div class="proj-density" data-for="table" role="group" aria-label="Row height">
          <button type="button" data-proj-density="comfortable" aria-pressed="${!projCompact}">Comfortable</button>
          <button type="button" data-proj-density="compact" aria-pressed="${projCompact}">Compact</button>
        </div>
        <div class="col-toggle-wrap" data-for="table">
          <button type="button" class="btn btn-sm" id="btnProjectColumns">${icon('sliders-horizontal', 14)} Columns</button>
          <div class="col-toggle-menu" id="projectColumnsMenu">
            ${PROJECT_TOGGLE_COLUMNS.map(c => `
              <label class="col-toggle-item">
                <input type="checkbox" data-col-key="${escapeHtml(c.key)}" ${projectHiddenColumns.has(c.key) ? '' : 'checked'}>
                ${escapeHtml(c.label)}
              </label>
            `).join('')}
          </div>
        </div>
        <button type="button" class="btn btn-sm" id="btnExportProjectsExcel" data-for="table" title="Export Excel">${icon('download', 14)} Export Excel</button>
        <button type="button" class="btn btn-primary proj-short" id="btnAddProjectShort">${icon('plus', 14)} New</button>
      </div>
      <div class="proj-chips" id="projChips" hidden></div>
      <div id="projectsDashboard"></div>
      <div id="projectsList"></div>
    </div>
  `;
  projStatusSearch = '';
  wireProjectToolbar(main);

  document.getElementById('btnAddProject').addEventListener('click', () => {
    newProjectOpen = true;
    newProjectImage = '';
    newProjExtra = blankExtra();
    // Reuses the same staged-edit variables an existing project's own
    // Requirements editor uses (referenceImagesEditing/
    // cookingGuidelinesEditing/recipeAttachmentsEditing) so the New Project
    // panel can render the identical Reference Images / Recipe attachment /
    // Cooking Guidelines steps UI -- reset here since a previous session
    // (or a cancelled edit elsewhere) could otherwise leak stale staged
    // values into a fresh new-project draft. newProjectFlavors is the one
    // genuinely new piece of state, standing in for p.flavors since there's
    // no real project yet for that array to live on.
    referenceImagesEditing = [];
    cookingGuidelinesEditing = [blankCookingCondition()];
    recipeAttachmentsEditing = [];
    newProjectFlavors = [];
    renderNewProjectPanel();
    document.getElementById('newProjectPanel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  document.getElementById('btnExportProjectsExcel').addEventListener('click', () => exportProjectsToExcel(projects));
  renderNewProjectPanel();
  document.getElementById('btnAssignProjectCodes').addEventListener('click', async () => {
    const btn = document.getElementById('btnAssignProjectCodes');
    btn.disabled = true;
    try{
      const plan = await planProjectCodes(projects);
      if(!plan.length){ tell('Every project already has a Project Code.'); return; }
      const list = plan.map(x => `${x.code}   ${x.p.requestDate || '(no request date)'}   ${x.p.name || 'Untitled project'}`).join('\n');
      if(!await askConfirm(`Give these ${plan.length} project(s) a Project Code?\n\n${list}\n\nA code never changes once given.`, { title: 'Assign Project Codes?', ok: 'Assign' })) return;
      const n = await applyProjectCodes(plan);
      logActivityEvent('updated', 'project', `Gave ${n} project(s) a Project Code (PJ-YYMM-NN)`);
      renderProjectsList();
      tell(`Done: ${n} project(s) now have a Project Code.`);
    }catch(e){
      console.error('Forge: project codes', e);
      tell('Could not give the Project Codes: ' + (e.message || e));
    }finally{
      btn.disabled = false;
    }
  });
  const projectSearchInputEl = document.getElementById('projectSearchInput');
  const clearProjectSearchBtn = document.getElementById('btnClearProjectSearch');
  function updateClearProjectSearchBtn(){
    clearProjectSearchBtn.style.display = projectSearchInputEl.value ? 'flex' : 'none';
  }
  updateClearProjectSearchBtn();
  projectSearchInputEl.addEventListener('input', () => {
    updateClearProjectSearchBtn();
    renderProjectsList();
  });
  clearProjectSearchBtn.addEventListener('click', () => {
    projectSearchInputEl.value = '';
    updateClearProjectSearchBtn();
    projectSearchInputEl.focus();
    renderProjectsList();
  });
  renderProjectWhoFilter();
  const columnsMenu = document.getElementById('projectColumnsMenu');
  document.getElementById('btnProjectColumns').addEventListener('click', e => {
    e.stopPropagation();
    columnsMenu.classList.toggle('open');
  });
  columnsMenu.addEventListener('click', e => e.stopPropagation());
  document.querySelectorAll('[data-proj-density]').forEach(btn => btn.addEventListener('click', () => {
    projCompact = btn.dataset.projDensity === 'compact';
    try{ localStorage.setItem(PROJ_DENSITY_KEY, projCompact ? 'compact' : ''); }catch(e){ /* only lasts until reload */ }
    document.querySelectorAll('[data-proj-density]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.projDensity === 'compact') === projCompact)));
    document.querySelector('.proj-overview-table')?.classList.toggle('compact', projCompact);
    applyProjectWidths?.();
    activeProjScrollbarProxySync?.();
  }));
  columnsMenu.querySelectorAll('[data-col-key]').forEach(cb => {
    cb.addEventListener('change', () => {
      const key = cb.dataset.colKey;
      if(cb.checked) projectHiddenColumns.delete(key);
      else projectHiddenColumns.add(key);
      localStorage.setItem(PROJECT_HIDDEN_COLUMNS_KEY, JSON.stringify(Array.from(projectHiddenColumns)));
      saveProjectPrefs();
      applyProjectColumnVisibility();
      applyProjectWidths?.();
      activeProjScrollbarProxySync?.();
    });
  });

  renderProjectsList();
  playContentTransition(main);
}

let projectEditingId = null;
// Staged, uncommitted edits for the currently-open Cooking Condition steps
// list -- kept separate from p.requirements itself (same reasoning as
// Reference Lists' refListEditingSteps) so Cancel discards them like every
// other Requirements field does, instead of the live-save behavior
// Flavor/Filling rows use.
// Staged Cooking Guidelines groups for whichever project is currently
// being edited (New Project panel or an existing project's edit-in-place
// row -- same shared variable, same deferred-edit reasoning as above).
// Each group is its own {id, method, steps}; always at least one so
// there's a first row to edit into (see blankCookingCondition/
// getCookingConditions).
let cookingGuidelinesEditing = [blankCookingCondition()];
// Same deferred-edit reasoning, for the Requirements box's Idea / Reference
// Images gallery.
let referenceImagesEditing = [];
// ...and for the Recipe field's file/photo attachments (see
// fileToMuAttachment / wireMuAttachmentEditor -- same shared attachment
// system Activities Updates already uses, just a different staged array).
let recipeAttachmentsEditing = [];
let monthlyUpdateEditingId = null;
let monthlyUpdateAddOpen = false;
// "Monthly Updates" section (per request) -- a simpler, month-first view
// onto the exact same p.monthlyUpdates array Activities Updates already
// uses (same reasoning as everywhere else on this page: one array, two
// different editors onto it). Only one project's section can be open at a
// time (same single-global-state convention as monthlyUpdateEditingId/
// monthlyUpdateAddOpen above, gated by projectEditingId the same way).
// monthlySummaryBrowseMonth is which month's entries are currently shown
// ("YYYY-MM"); null means "not yet opened this session" and resolves to
// the current Bangkok month the first time a project's detail view
// renders it (see monthlyUpdatesSectionHtml).
let monthlySummaryBrowseMonth = null;
let monthlySummaryAddOpen = false;
let monthlySummaryDraftMonth = null;
// the project opened by "+ Add Monthly Update" from read view: saving the update then closes the edit form too.
// Touching anything else in the form turns it back into an ordinary edit.
let quickUpdateId = null;
// Adds the Monthly Update typed in the open form, if there is one
function captureMonthlySummaryDraft(p, block){
  const form = block.querySelector('.proj-mu-summary-add');
  if(!form || !monthlySummaryAddOpen) return false;   // already added by this click's other button
  const month = form.querySelector('.proj-mu-summary-draft-month').value;
  const langs = readMonthlyLangs(form, 'proj-mu-summary-draft');
  const text = composeMonthlyText(langs);
  if(!/^\d{4}-\d{2}$/.test(month) || !text) return false;
  if(!Array.isArray(p.monthlySummaries)) p.monthlySummaries = [];
  p.monthlySummaries.push(blankMonthlySummary(month, text, langs));
  monthlySummaryAddOpen = false;
  monthlySummaryBrowseMonth = month;
  logActivityEvent('updated', 'project', p.name || 'Untitled project', [{
    field: 'Monthly Updates', before: '(no entry)', after: `Added for ${formatMonthYear(month)}: "${text}"`
  }]);
  return true;
}
let monthlySummaryEditingId = null;
let monthlySummaryEditDraft = '';
// Staged attachments for whichever Activities Updates inline form (add or
// edit) is currently open — only one can be open at a time (see
// monthlyUpdateEditingId / monthlyUpdateAddOpen above), so one shared array
// is enough. Reset to [] on open/cancel, read into the entry on Save.
let monthlyUpdateDraftAttachments = [];
let muEditModalAttachments = [];
let projectExpandedIds = new Set();
let editingProjectImage = ''; // staged photo as a data URL for whichever project is being edited
let newProjectOpen = false; // whether the "+ New Project" entry panel is showing, below the button
let newProjectDirty = false; // something was typed or picked in it since it was opened
let newProjectImage = ''; // staged photo as a data URL for the not-yet-saved new-project draft
// Up to 3 extra pictures per project in each of two groups -- Idea Image (the idea / reference pictures) and Product Image (the actual
// product): file box, previews with a remove (x) each, used by both the New Project form and a project's own edit form. `state` is the
// staged { ideaImages: [], productImages: [] } of whichever form it belongs to.
const PROJ_EXTRA_IMAGES = [['ideaImages', 'Idea Image'], ['productImages', 'Product Image']];
const PROJ_EXTRA_MAX = 3;
const blankExtra = () => ({ ideaImages: [], productImages: [] });
// the pictures of a project's group (a project saved with the earlier single ideaImage / productImage field still shows it)
const projImgs = (p, key) => Array.isArray(p?.[key]) ? p[key].filter(Boolean) : (p?.[key.slice(0, -1)] ? [p[key.slice(0, -1)]] : []);
let newProjExtra = blankExtra();
let editingExtra = blankExtra();
function projExtraThumbsHtml(list, editable){
  return list.map((src, i) => `<span class="proj-extra-thumb"><img src="${escapeHtml(src)}" alt="">${editable ? `<button type="button" class="proj-extra-thumb-x" data-i="${i}" title="Remove this picture">&times;</button>` : ''}</span>`).join('');
}
function projExtraImagesHtml(state, editable){
  return PROJ_EXTRA_IMAGES.map(([key, label]) => `
    <div class="field proj-extra-img" data-img-key="${key}" style="margin-bottom:0;">
      <label>${label} (optional, up to ${PROJ_EXTRA_MAX})</label>
      ${editable ? '<input type="file" class="proj-extra-img-input" accept="image/*" multiple>' : ''}
      <div class="proj-extra-thumbs">${projExtraThumbsHtml(state[key], editable)}</div>
    </div>`).join('');
}
function wireExtraImages(scope, state){
  scope.querySelectorAll('.proj-extra-img').forEach(box => {
    const key = box.dataset.imgKey;
    const input = box.querySelector('.proj-extra-img-input');
    const thumbs = box.querySelector('.proj-extra-thumbs');
    const paint = () => {
      thumbs.innerHTML = projExtraThumbsHtml(state[key], !!input);
      thumbs.querySelectorAll('.proj-extra-thumb-x').forEach(b => b.addEventListener('click', () => { state[key].splice(+b.dataset.i, 1); paint(); }));
    };
    input?.addEventListener('change', async e => {
      const files = [...e.target.files];
      input.value = '';
      const room = PROJ_EXTRA_MAX - state[key].length;
      if(files.length > room) tell(room > 0 ? `Only ${room} more picture${room === 1 ? '' : 's'} fit (up to ${PROJ_EXTRA_MAX}); the rest are skipped.` : `Up to ${PROJ_EXTRA_MAX} pictures -- remove one first.`);
      for(const file of files.slice(0, Math.max(0, room))){
        try{ state[key].push(await resizeImageFile(file, 400)); }
        catch(err){ tell(err.message || 'Could not read that image file'); }
      }
      paint();
    });
    paint();
  });
}
// Idea Image / Product Image cell of Projects by Status (List): double-click it (or press Enter on it, or use its + button) to add or
// remove pictures right there -- up to 3. Like every other cell edit, the change is saved after the password is typed again, and an
// Undo bar follows.
function openProjImagePopup(p, key){
  if(!p || p.isUnassignedBucket) return;
  if(projectEditingId === p.id){ tell('This project is open for editing below -- save or cancel that first.'); return; }
  if(!mayEdit('project', p.id)) return;
  const label = key === 'ideaImages' ? 'Idea Image' : 'Product Image';
  const name = p.name || 'Untitled project';
  const original = projImgs(p, key);
  let staged = [...original];
  document.getElementById('projImgPop')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'projImgPop';
  overlay.className = 'proj-imgpop-overlay';
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if(e.key === 'Escape') close(); };
  const paint = () => {
    overlay.innerHTML = `
      <div class="proj-imgpop">
        <div class="proj-imgpop-title">${label} <span class="proj-imgpop-sub">${escapeHtml(name)}</span></div>
        <div class="proj-extra-thumbs" style="min-height:62px;">${staged.length ? projExtraThumbsHtml(staged, true) : '<span class="proj-imgpop-empty">No pictures yet</span>'}</div>
        <div class="proj-imgpop-actions">
          <label class="btn btn-sm${staged.length >= PROJ_EXTRA_MAX ? ' disabled' : ''}" style="${staged.length >= PROJ_EXTRA_MAX ? 'opacity:.5;pointer-events:none;' : ''}">+ Add pictures
            <input type="file" accept="image/*" multiple hidden>
          </label>
          <span class="proj-imgpop-count">${staged.length} / ${PROJ_EXTRA_MAX}</span>
          <span style="flex:1;"></span>
          <button type="button" class="btn btn-sm" data-role="imgpop-cancel">Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" data-role="imgpop-save">Save</button>
        </div>
      </div>`;
    overlay.querySelectorAll('.proj-extra-thumb-x').forEach(b => b.addEventListener('click', () => { staged.splice(+b.dataset.i, 1); paint(); }));
    overlay.querySelector('input[type="file"]').addEventListener('change', async e => {
      const files = [...e.target.files];
      const room = PROJ_EXTRA_MAX - staged.length;
      if(files.length > room) tell(`Only ${room} more picture${room === 1 ? '' : 's'} fit (up to ${PROJ_EXTRA_MAX}); the rest are skipped.`);
      for(const file of files.slice(0, Math.max(0, room))){
        try{ staged.push(await resizeImageFile(file, 400)); }
        catch(err){ tell(err.message || 'Could not read that image file'); }
      }
      paint();
    });
    overlay.querySelector('[data-role="imgpop-cancel"]').addEventListener('click', close);
    overlay.querySelector('[data-role="imgpop-save"]').addEventListener('click', () => {
      const same = staged.length === original.length && staged.every((s, i) => s === original[i]);
      close();
      if(same) return;
      const apply = () => {
        p[key] = [...staged];
        delete p[key.slice(0, -1)];   // the earlier single-picture field
        scheduleProjectSave(p);
        logActivityEvent('updated', 'project', name, []);
        showProjUndoToast(`${label} of "${name}": ${original.length} → ${staged.length} picture${staged.length === 1 ? '' : 's'}`, () => {
          const now = projects.find(x => x.id === p.id);
          if(!now || lockedByOther('project', p.id) || JSON.stringify(now[key] || []) !== JSON.stringify(staged)) return false;
          now[key] = [...original];
          scheduleProjectSave(now);
          renderProjectsList();
        });
        renderProjectsList();
      };
      requestAuthConfirm('Confirm edit', `Save ${staged.length} picture${staged.length === 1 ? '' : 's'} as ${label} of "${name}"? Enter your password to save.`, apply);
    });
  };
  overlay.addEventListener('mousedown', e => { if(e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  paint();
}
// a picture of the list, enlarged
function openProjImageLightbox(src, caption){
  document.getElementById('logoLightbox')?.remove();
  const box = document.createElement('div');
  box.id = 'logoLightbox';
  box.className = 'logo-lightbox';
  box.innerHTML = `<div class="logo-lightbox-card"><img src="${escapeHtml(src)}" alt="">${caption ? `<div class="logo-lightbox-caption">${escapeHtml(caption)}</div>` : ''}</div>`;
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if(e.key === 'Escape') close(); };
  box.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
}

// Staged Flavor / Filling rows for the not-yet-saved new-project draft --
// mirrors p.flavors (see blankFlavor), just with nowhere to live yet since
// there's no real project until Save. Reset alongside the other New
// Project staged-edit variables in btnAddProject's click handler.
let newProjectFlavors = [];
// Everyone (admin included) lands on just their own name-matched
// projects every fresh login/page load (this is a plain module-level
// let, so it naturally resets whenever the app itself reloads); the Who
// filter (see renderProjectWhoFilter) adds specific colleagues' projects
// on top, one at a time -- switching back and forth within the same
// session (navigating away from Projects and back) keeps whichever names
// were last added, since mountProjectsView() reads this current value
// rather than clearing it every time it rebuilds the toolbar.
let projectVisibilityWho = new Set();
// Whether the Who filter's dropdown panel is currently open -- see
// renderProjectWhoFilter/closeProjectWhoMenu.
let projectWhoMenuOpen = false;
// Stands in for "no PD set" as a Set member/checkbox value in the Who
// filter, same trick the Calendar's own Who filter uses for events with
// no assignee (see CAL_WHO_UNASSIGNED in app.js) -- an empty checkbox
// value is awkward to read back reliably.
const PROJECT_WHO_UNASSIGNED = '__unassigned_pd__';
// Does this project's PD (Responsible Person) match the given Who
// filter value -- PROJECT_WHO_UNASSIGNED matches a project with no PD
// set at all, anything else is a fuzzy name match against that one
// field only (unlike projectMatchesName, which checks every role a
// project has).
function projectMatchesWhoValue(p, value){
  const pd = (p?.responsiblePerson || '').trim();
  if(value === PROJECT_WHO_UNASSIGNED) return !pd;
  return namesMatch(pd, value);
}
// Single source of truth for "can the signed-in person currently see this
// project" -- always true for the Unassigned bucket (see
// getOrCreateUnassignedProject). Admin, and anyone the admin has granted
// "Can see all Projects" to in Manage Users (canSeeAllProjects), default
// to seeing every project (the Who filter narrows that down to just the
// checked PDs, same empty-means-everyone/checked-means-only-them
// semantics as Task Tracking's own Who filter); everyone else defaults to
// just their own name-matched projects (myLinkedName, any role -- not
// just PD), with the Who filter adding specific PDs' projects on top
// instead of narrowing. Used everywhere a project might be shown outside
// the main table (status/PD galleries, the Gantt chart, column filter
// value lists) so the Who filter actually reveals everything consistently
// instead of just the table rows.
function isProjectCurrentlyVisible(p){
  if(p?.isUnassignedBucket) return true;
  if(canSeeAllProjects()){
    if(!projectVisibilityWho.size) return true;
    for(const value of projectVisibilityWho){
      if(projectMatchesWhoValue(p, value)) return true;
    }
    return false;
  }
  if(projectMatchesName(p, myLinkedName())) return true;
  for(const value of projectVisibilityWho){
    if(projectMatchesWhoValue(p, value)) return true;
  }
  return false;
}
// The Who filter's checkbox list -- every distinct PD (Responsible
// Person) name currently set on any real project (the Unassigned bucket
// project itself is excluded, since it's always shown regardless and
// never has a PD anyway), plus a PROJECT_WHO_UNASSIGNED pseudo-entry for
// projects with no PD set, so "no one assigned yet" is something you can
// filter by too instead of being silently left out of the list. For
// everyone without a "see everyone" baseline, the signed-in person's own
// name is left out of the named options (their projects are always shown
// regardless of this filter already) -- canSeeAllProjects() has no such
// baseline (see isProjectCurrentlyVisible), so their own name stays in
// the list too.
function projectWhoFilterOptions(){
  const myName = myLinkedName();
  const excludeMine = !canSeeAllProjects();
  const named = new Set();
  let hasUnassigned = false;
  projects.forEach(p => {
    if(p.isUnassignedBucket) return;
    const pd = (p.responsiblePerson || '').trim();
    if(pd) named.add(pd); else hasUnassigned = true;
  });
  const namedOptions = [...named].filter(n => !excludeMine || !namesMatch(n, myName)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return { namedOptions, hasUnassigned };
}
// Renders (or re-renders) the "Who" button + its dropdown panel into
// #projectWhoFilterWrap -- a small self-contained component, same
// pattern as renderPendingSubmissionsPanel/renderSharePanel, so a
// checkbox change can refresh just this piece (picking up any project
// added/edited since it last rendered) without disturbing the rest of
// the toolbar or losing focus/scroll elsewhere on the page.
function renderProjectWhoFilter(){
  const wrap = document.getElementById('projectWhoFilterWrap');
  if(!wrap) return;
  const seesAllByDefault = canSeeAllProjects();
  const { namedOptions, hasUnassigned } = projectWhoFilterOptions();
  const allValues = hasUnassigned ? [...namedOptions, PROJECT_WHO_UNASSIGNED] : namedOptions;
  wrap.innerHTML = `
    <button type="button" class="btn btn-sm${projectVisibilityWho.size ? ' active' : ''}" id="projectWhoTrigger">
      Who${projectVisibilityWho.size ? ` (${seesAllByDefault ? '' : '+'}${projectVisibilityWho.size})` : ''} ${icon('chevron-down', 12)}
    </button>
    <div class="proj-col-filter-menu${projectWhoMenuOpen ? ' open' : ''}" id="projectWhoMenu">
      ${allValues.length ? `
      <label class="proj-col-filter-item proj-col-filter-selectall">
        <input type="checkbox" id="projectWhoNone" ${projectVisibilityWho.size ? '' : 'checked'}>
        <b>${seesAllByDefault ? 'Everyone' : 'My projects'}</b>
      </label>
      <div class="proj-col-filter-values">
        ${namedOptions.map(w => `
          <label class="proj-col-filter-item">
            <input type="checkbox" class="project-who-cb" value="${escapeHtml(w)}" ${projectVisibilityWho.has(w) ? 'checked' : ''}>
            ${escapeHtml(w)}
          </label>
        `).join('')}
        ${hasUnassigned ? `
          <label class="proj-col-filter-item">
            <input type="checkbox" class="project-who-cb" value="${PROJECT_WHO_UNASSIGNED}" ${projectVisibilityWho.has(PROJECT_WHO_UNASSIGNED) ? 'checked' : ''}>
            Unassigned
          </label>
        ` : ''}
      </div>
      ` : `<div class="dash-empty" style="padding:4px;">No PD assigned yet</div>`}
    </div>
  `;
  document.getElementById('projectWhoTrigger').addEventListener('click', e => {
    e.stopPropagation();
    projectWhoMenuOpen = !projectWhoMenuOpen;
    renderProjectWhoFilter();
  });
  document.getElementById('projectWhoMenu').addEventListener('click', e => e.stopPropagation());
  wrap.querySelectorAll('.project-who-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      if(cb.checked) projectVisibilityWho.add(cb.value);
      else projectVisibilityWho.delete(cb.value);
      renderProjectWhoFilter();
      renderProjectsList();
    });
  });
  document.getElementById('projectWhoNone')?.addEventListener('change', () => {   // unticking it with nobody chosen just ticks it again
    projectVisibilityWho.clear();
    renderProjectWhoFilter();
    renderProjectsList();
  });
}
// Excel-style per-column value filters for the projects table — see the "▾"
// button sortableProjectHeader() adds to every sortable column. Keyed by
// the same field key as PROJECT_SORT_ACCESSORS/PROJECT_FILTER_ACCESSORS; a
// missing key means that column isn't filtered (shows every value). Holding
// a Set of the specific raw values still checked, not a single value, is
// what makes this multi-select rather than the old single-choice dropdowns
// it replaced.
let projectColumnFilters = {};
// Which single column's filter popover is currently open, if any — kept in
// module state (not just a DOM class) because renderProjectsList() rebuilds
// the whole table on every filter click, and without this the popover would
// visibly close after every single checkbox click instead of staying open
// while you check off several values in a row.
let openProjectFilterMenuKey = null;
// Which statuses count toward the "Projects by Responsible Person (PD)"
// workload card — a Set of PROJECT_STATUSES values, empty meaning "every
// status" (so Completed/Cancelled projects still weigh down someone's
// count unless explicitly narrowed down, e.g. to just the active ones).
// Deliberately separate from projectColumnFilters.status: that filters
// the table itself, this only narrows what this one card tallies — same
// "dashboard summary ignores the table's own filters" split the rest of
// this dashboard already has. Its open/close state piggybacks on
// openProjectFilterMenuKey above (via the 'pdWorkloadStatus' key) so it
// gets the same stay-open-across-re-renders and click-outside-to-close
// behavior as every other filter popover on this page for free.
let responsibleStatusFilters = new Set();
// "Projects by Status" card: the circular photo grid (default) vs a
// vertical list -- one row per project, photo + Name + Responsible
// Person (PD) + latest Activity Update, per request.
let projectsByStatusViewMode = 'grid';
// Column filters of Projects by Status (the little arrow in each column heading, like Excel): column key -> the set of
// values that stay visible ('' stands for a blank cell); no entry = that column is not filtered.
const PROJ_COL_VALUE_KEYS = { name: 1, reviewed: 1, status: 1, priority: 1, initiatedBy: 1, customerName: 1, destinationCountry: 1, category: 1, ownerSalesRep: 1, responsiblePerson: 1, requestDate: 1, cooked: 1, factoryName: 1 };
const projColFilters = new Map();
// ... remembered across reloads on this browser only (localStorage), like the Category order below
const PROJ_COL_FILTERS_KEY = 'forgeProjColFilters';
function saveProjColFilters(){ storeProjColFilters(); saveProjectPrefs(); }
function storeProjColFilters(){
  try{
    if(projColFilters.size) localStorage.setItem(PROJ_COL_FILTERS_KEY, JSON.stringify(Object.fromEntries([...projColFilters].map(([k, s]) => [k, [...s]]))));
    else localStorage.removeItem(PROJ_COL_FILTERS_KEY);
  }catch(e){ /* storage unavailable -- filters only last until reload */ }
}
try{
  const saved = JSON.parse(localStorage.getItem(PROJ_COL_FILTERS_KEY) || 'null');
  if(saved && typeof saved === 'object'){
    Object.entries(saved).forEach(([k, vals]) => {
      if(k in PROJ_COL_VALUE_KEYS && Array.isArray(vals) && vals.length) projColFilters.set(k, new Set(vals.map(v => String(v))));
    });
  }
}catch(e){ /* unreadable -- start unfiltered */ }
// The order the Category column lists its projects in (Category heading > arrows). Only used once changed; kept per
// browser in localStorage, never shared with other people.
const PROJ_CAT_ORDER_KEY = 'forgeProjCategoryOrder';
const PROJ_CAT_DEFAULT_ORDER = [...PROJECT_CATEGORIES.map(c => c.key), ''];
let projCatOrder = PROJ_CAT_DEFAULT_ORDER.slice();
let projCatOrderCustom = false;
try{
  const saved = JSON.parse(localStorage.getItem(PROJ_CAT_ORDER_KEY) || 'null');
  if(Array.isArray(saved) && saved.length === PROJ_CAT_DEFAULT_ORDER.length && PROJ_CAT_DEFAULT_ORDER.every(k => saved.includes(k))){
    projCatOrder = saved; projCatOrderCustom = true;
  }
}catch(e){ /* storage unavailable -- default order */ }
function saveProjCatOrder(){ storeProjCatOrder(); saveProjectPrefs(); }
function storeProjCatOrder(){
  try{
    if(projCatOrderCustom) localStorage.setItem(PROJ_CAT_ORDER_KEY, JSON.stringify(projCatOrder));
    else localStorage.removeItem(PROJ_CAT_ORDER_KEY);
  }catch(e){ /* storage unavailable -- order only lasts until reload */ }
}
const PROJ_COL_VALUE = {
  name: p => p.name || 'Untitled project',
  status: p => p.status || PROJECT_STATUSES[0],
  reviewed: p => p.reviewed ? 'Reviewed' : 'Not reviewed',
  priority: p => p.priority || '',
  initiatedBy: p => p.initiatedBy || '',
  customerName: p => p.customerName || '',
  destinationCountry: p => p.destinationCountry || '',
  category: p => projectCategoryOf(p).key,
  ownerSalesRep: p => p.ownerSalesRep || '',
  responsiblePerson: p => p.responsiblePerson || 'Unassigned PD',
  requestDate: p => formatXlDate(p.requestDate),
  cooked: p => COOKED_LABELS[p.cookedStatus]?.title || '',
  factoryName: p => p.factoryName || ''
};
function projColValueLabel(colKey, v){
  if(colKey === 'requestDate' && v) return formatDateShort(String(v).split('/').reverse().join('-'));
  if(colKey === 'category') return v ? (PROJECT_CATEGORIES.find(c => c.key === v)?.label || v) : 'Not set';
  if(colKey === 'priority') return v ? (PROJECT_PRIORITIES.find(x => x.key === v)?.label || v) : 'Not set';
  return v || '(Blank)';
}
// The search box of Projects by Status (above the list / grid): what it filters on, in words
let projStatusSearch = '';
function projectMatchesStatusSearch(p){
  const q = projStatusSearch.trim().toLowerCase();
  if(!q) return true;
  const hay = [p.projectCode, p.name, p.customerName, p.destinationCountry, p.ownerSalesRep, p.factorySalesRep, p.responsiblePerson, p.factoryName, p.initiatedBy,
    p.overview, p.status || PROJECT_STATUSES[0], PROJECT_PRIORITIES.find(x => x.key === p.priority)?.label, projectCategoryOf(p).label].filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));   // every word typed must appear somewhere
}
function projSearchBoxHtml(){
  return `<span class="proj-search"><input type="search" id="projStatusSearch" placeholder="Search projects (code, name, customer, owner, factory…)" value="${escapeHtml(projStatusSearch)}" autocomplete="off"></span>`;
}
const projMissingThisMonth = p => !latestMonthlySummaryForMonth(p, bangkokMonthStr());
function projectMatchesCategoryFilter(p, ignoreMissing){
  if(projView === 'list' && (!projInTab(p, projStatusTab) || (projMuOnlyMissing && !ignoreMissing && !projMissingThisMonth(p)))) return false;
  if(!projectMatchesStatusSearch(p)) return false;
  for(const [k, set] of projColFilters){
    if(!set.has(PROJ_COL_VALUE[k](p))) return false;
  }
  return true;
}
// Heading of a category section in Projects by Status ("International project" ... "Not set")
function projCatHeading(key){
  return key ? `${PROJECT_CATEGORIES.find(c => c.key === key)?.label || key} project` : 'Not set';
}
// Projects (already visible + passing the column filters) grouped Category first, then Status, in the chosen category order:
// [{ key, heading, statusGroups: [{ label: status, list: [project] }] }] -- empty categories / statuses left out
function projectsByCategoryThenStatus(list){
  return projCatOrder.map(key => {
    const inCat = list.filter(p => projectCategoryOf(p).key === key);
    return {
      key, heading: projCatHeading(key), count: inCat.length,
      statusGroups: PROJECT_STATUSES.map(s => ({ label: s, list: inCat.filter(p => (p.status || PROJECT_STATUSES[0]) === s).sort((a, b) => priorityRank(a) - priorityRank(b)) })).filter(g => g.list.length)   // most important first (stable: ties keep their order)
    };
  }).filter(c => c.count);
}

// Double-click a cell of Projects by Status (List) to edit it right there: a dropdown for Status / Category / Cooked, a
// date picker for Date Received, a text box (with the same suggestion lists as the project form) for the rest. Against
// accidental edits, a change is only saved after the person types their password again, and an Undo bar stays for 10
// seconds afterwards. Saved changes are logged like a normal project edit; Esc or clicking away leaves the cell as it was.
// Pointing at a cell of Projects by Status (List), or editing it, tints that cell's whole row and column (and the
// column heading) so it is easy to see which project and which field it belongs to.
// The row marked yellow with a single click (one at a time; this browser only; click it again to clear). Kept across reloads.
const projMarkedRows = new Set((() => { try{ const a = JSON.parse(localStorage.getItem('forgeProjMarkedRows') || '[]'); return Array.isArray(a) ? a.slice(-1) : []; }catch(e){ return []; } })());
function saveProjMarkedRows(){ try{ localStorage.setItem('forgeProjMarkedRows', JSON.stringify([...projMarkedRows])); }catch(e){ /* storage blocked -- the marks just last until reload */ } }
let projHlLock = null;   // the cell being edited keeps its highlight even when the pointer moves away
function projHighlightClear(root){
  root.querySelectorAll('.pl-hl-row, .pl-hl-col').forEach(e => e.classList.remove('pl-hl-row', 'pl-hl-col'));
}
function projHighlightCell(root, cell){
  const row = cell.closest('.proj-xl-row');
  if(!row || !root.contains(row)) return;
  let c = cell;
  while(c.parentElement && c.parentElement !== row) c = c.parentElement;
  const idx = [...row.children].indexOf(c);
  if(idx < 0) return;
  projHighlightClear(root);
  row.classList.add('pl-hl-row');
  root.querySelectorAll('.proj-xl-row').forEach(r => r.children[idx]?.classList.add('pl-hl-col'));
  root.querySelector('.proj-xl-header')?.children[idx]?.classList.add('pl-hl-col');
}
function wireProjHighlight(root){
  if(root.dataset.hlWired) return;   // the card is rebuilt on every render, the container itself is not
  root.dataset.hlWired = '1';
  root.addEventListener('mouseover', e => {
    if(projHlLock) return;
    const row = e.target.closest?.('.proj-xl-row');
    if(row) projHighlightCell(root, e.target);
    else projHighlightClear(root);
  });
  root.addEventListener('mouseleave', () => { if(!projHlLock) projHighlightClear(root); });
  // one click on any cell marks it (the cell cursor, moved with the arrow keys) and turns its row yellow; clicking the same cell again
  // clears both. The No. cell only toggles the yellow row. Buttons, tick boxes and the editors keep their own clicks; a double-click edits.
  root.addEventListener('click', e => {
    const row = e.target.closest?.('.proj-xl-row');
    if(!row || !root.contains(row)) return;
    if(e.target.classList?.contains('pl-cell-img')){ openProjImageLightbox(e.target.src, e.target.dataset.caption); return; }
    const skip = e.target.closest('button, a, input, select, textarea, label, .pl-inline, [data-role]');
    if(skip && !skip.classList.contains('proj-mu-cell')) return;
    if(e.detail > 1) return;   // the second click of a double-click: leave the mark as it is
    const id = row.dataset.rowId;
    if(!id) return;
    let cell = e.target;
    while(cell.parentElement && cell.parentElement !== row) cell = cell.parentElement;
    if(cell === row.firstElementChild){
      projMarkRow(row, !projMarkedRows.has(id));
      return;
    }
    const at = projCellId(cell);
    const same = projCursor && projCursor.id === at.id && projCursor.idx === at.idx && projCursor.month === at.month;
    projCursor = same ? null : at;
    projApplyCursor();
    projMarkRow(row, !same);
  });
}
// only one row is yellow at a time
function projMarkRow(row, on){
  projMarkedRows.clear();
  document.querySelectorAll('.proj-xl-row.pl-marked').forEach(r => r.classList.remove('pl-marked'));
  if(on){ projMarkedRows.add(row.dataset.rowId); row.classList.add('pl-marked'); }
  saveProjMarkedRows();
}

// A bar at the bottom of the screen for 10 seconds, with an Undo button when there is something to undo
let projUndoTimer = null;
const projListShown = () => !!document.querySelector('.proj-xl-row')?.getClientRects().length;
function showProjUndoToast(message, onUndo, ms = 10000){
  // onUndo() returns false when it cannot put things back
  const entry = onUndo && rememberUndo(() => {
    const ok = onUndo() !== false;
    showProjUndoToast(ok ? `Undone: ${message}` : 'Not undone: it was changed again since', null, 3000);
  }, projListShown);
  document.getElementById('projUndoToast')?.remove();
  clearTimeout(projUndoTimer);
  const bar = document.createElement('div');
  bar.id = 'projUndoToast';
  bar.className = 'proj-undo-toast';
  bar.innerHTML = `<span class="proj-undo-msg"></span><button type="button" class="proj-undo-btn">Undo</button><button type="button" class="proj-undo-close" title="Dismiss">&times;</button>`;
  bar.querySelector('.proj-undo-msg').textContent = message;
  const close = () => { clearTimeout(projUndoTimer); bar.remove(); };
  bar.querySelector('.proj-undo-btn').addEventListener('click', () => { close(); entry.run(); });
  bar.querySelector('.proj-undo-close').addEventListener('click', close);
  if(!onUndo) bar.querySelector('.proj-undo-btn').remove();
  document.body.appendChild(bar);
  projUndoTimer = setTimeout(close, ms);
}
const PROJ_CELL_EDITORS = {
  status:             { kind: 'select', options: () => PROJECT_STATUSES.map(s => [s, s]) },
  priority:           { kind: 'select', options: () => [['', '-'], ...PROJECT_PRIORITIES.map(x => [x.key, x.label])] },
  category:           { kind: 'select', options: () => [['', 'Auto (from Target Market)'], ...PROJECT_CATEGORIES.map(c => [c.key, c.label])] },
  cookedStatus:       { kind: 'select', options: () => [['', '-'], ['done', '\u25CB Cooked'], ['partial', '\u25B3 Partly'], ['none', '\u2013 Not yet']] },
  requestDate:        { kind: 'date' },
  initiatedBy:        { kind: 'text', list: 'initiatedByDatalist' },
  customerName:       { kind: 'text', list: 'customerDatalist' },
  destinationCountry: { kind: 'text', list: 'destinationDatalist' },
  ownerSalesRep:      { kind: 'text', list: 'salesRepDatalist' },
  responsiblePerson:  { kind: 'text', list: 'salesRepDatalist' },
  factoryName:        { kind: 'text', list: 'customerDatalist' },
  overview:           { kind: 'area' }
};
function startProjCellEdit(cell){
  if(cell.querySelector('.pl-inline')) return;
  const field = cell.dataset.editField;
  const cfg = PROJ_CELL_EDITORS[field];
  const p = projects.find(x => x.id === cell.dataset.projectId);
  if(!cfg || !p || p.isUnassignedBucket) return;
  if(projectEditingId === p.id){ tell('This project is open for editing below -- save or cancel that first.'); return; }
  if(!mayEdit('project', p.id)) return;
  const current = String(p[field] || '');
  let ctl;
  if(cfg.kind === 'select'){
    ctl = document.createElement('select');
    cfg.options().forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; if(v === (field === 'status' ? (p.status || PROJECT_STATUSES[0]) : current)) o.selected = true; ctl.appendChild(o); });
  }else if(cfg.kind === 'area'){
    ctl = document.createElement('textarea'); ctl.rows = 5; ctl.value = current;
  }else{
    ctl = document.createElement('input');
    ctl.type = cfg.kind === 'date' ? 'date' : 'text';
    if(cfg.list) ctl.setAttribute('list', cfg.list);
    ctl.value = current;
  }
  ctl.className = 'pl-inline';
  const hlRoot = cell.closest('#projectsDashboard');
  const original = cell.innerHTML;
  cell.innerHTML = '';
  cell.classList.add('pl-editing');
  cell.appendChild(ctl);
  if(hlRoot){ projHighlightCell(hlRoot, cell); projHlLock = cell; }
  ctl.focus();
  if(ctl.select && cfg.kind !== 'select') ctl.select();
  if(cfg.kind === 'select' && ctl.showPicker){ try{ ctl.showPicker(); }catch(e){ /* needs a user gesture; the click is one, but not every browser allows it */ } }
  let finished = false;
  const unlock = () => { if(projHlLock === cell){ projHlLock = null; if(hlRoot) projHighlightClear(hlRoot); } };
  const cancel = () => { if(finished) return; finished = true; unlock(); cell.classList.remove('pl-editing'); cell.innerHTML = original; };
  const commit = () => {
    if(finished) return;
    finished = true;
    let v = ctl.value;
    if(cfg.kind === 'text' || cfg.kind === 'area') v = v.trim();
    const was = field === 'status' ? (p.status || PROJECT_STATUSES[0]) : current;
    if(v === was){ unlock(); cell.classList.remove('pl-editing'); cell.innerHTML = original; return; }
    const label = PROJECT_DIFF_FIELDS[field] || field;
    const shown = val => {
      if(cfg.kind === 'select'){ const o = cfg.options().find(x => x[0] === val); return o ? o[1] : (val || '(blank)'); }
      return val || '(blank)';
    };
    const oldRaw = p[field];
    const apply = () => {
      const before = snapshotMainFields(p, PROJECT_DIFF_FIELDS);
      p[field] = v;
      scheduleProjectSave(p);
      logActivityEvent('updated', 'project', p.name || 'Untitled project', diffMainFields(before, p, PROJECT_DIFF_FIELDS));
      const change = [{ id: p.id, field, to: v, old: oldRaw === undefined ? '' : oldRaw }];
      showProjUndoToast(`${label} of "${p.name || 'Untitled project'}": ${shown(was)} \u2192 ${shown(v)}`,
        () => writeProjFields(change, c => c.old, c => c.to) > 0);
      renderProjectsList();
    };
    // the cell shows its old value until the password is accepted; closing the password window leaves it that way
    unlock();
    cell.classList.remove('pl-editing');
    cell.innerHTML = original;
    requestAuthConfirm('Confirm edit', `Change ${label} of "${p.name || 'Untitled project'}" from ${shown(was)} to ${shown(v)}? Enter your password to save.`, apply);
  };
  if(cfg.kind === 'select'){
    ctl.addEventListener('change', commit);
    ctl.addEventListener('blur', () => setTimeout(cancel, 150));
  }else{
    ctl.addEventListener('blur', commit);
  }
  ctl.addEventListener('keydown', e => {
    if(e.key === 'Escape'){ e.preventDefault(); cancel(); }
    else if(e.key === 'Enter' && cfg.kind !== 'area'){ e.preventDefault(); commit(); }
  });
}

function projColFilterPopHtml(colKey){
  const counts = new Map();
  projects.filter(isProjectCurrentlyVisible).forEach(p => { const v = PROJ_COL_VALUE[colKey](p); counts.set(v, (counts.get(v) || 0) + 1); });
  let values;
  if(colKey === 'category'){
    values = projCatOrder.slice();
    values.forEach(v => { if(!counts.has(v)) counts.set(v, 0); });
  }else{
    values = colKey === 'priority' ? [...PROJECT_PRIORITIES.map(x => x.key), ''].filter(v => counts.has(v)) : colKey === 'status' ? PROJECT_STATUSES.filter(s => counts.has(s)) : [...counts.keys()].sort((a, b) => ((a === '') - (b === '')) ||
      (colKey === 'requestDate' ? String(a).split('/').reverse().join('').localeCompare(String(b).split('/').reverse().join('')) : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })));
  }
  const set = projColFilters.get(colKey);
  const col = PROJ_XL_COLS.find(c => c.key === colKey);
  const isCat = colKey === 'category';
  return `
    <div class="pcf-title">${escapeHtml(col?.label || '')}</div>
    ${isCat ? `<div class="pcf-hint">Tick what to show. Use the arrows to choose which category section comes first.${projCatOrderCustom ? ' <button type="button" class="pcf-link" data-pcf-reset-order>Reset order</button>' : ''}</div>` : ''}
    <div class="pcf-actions"><button type="button" class="pcf-link" data-pcf-select-all>${set ? 'Show all' : 'All shown'}</button></div>
    <div class="pcf-list">
      ${values.map((v, i) => `
        <div class="pcf-row">
          <label class="pcf-check"><input type="checkbox" data-pcf-value="${escapeHtml(v)}"${!set || set.has(v) ? ' checked' : ''}><span class="pcf-label">${escapeHtml(projColValueLabel(colKey, v))}</span></label>
          <span class="pcf-count">${counts.get(v) || 0}</span>
          ${isCat ? `<button type="button" class="pcf-move" data-pcf-move="-1" data-pcf-value="${escapeHtml(v)}" title="List earlier"${i === 0 ? ' disabled' : ''}>&#9650;</button><button type="button" class="pcf-move" data-pcf-move="1" data-pcf-value="${escapeHtml(v)}" title="List later"${i === values.length - 1 ? ' disabled' : ''}>&#9660;</button>` : ''}
        </div>`).join('')}
    </div>`;
}
function closeProjColFilter(){ document.getElementById('projColFilterPop')?.remove(); }
function openProjColFilter(btn, colKey){
  const existing = document.getElementById('projColFilterPop');
  if(existing && existing.dataset.col === colKey){ existing.remove(); return; }
  closeProjColFilter();
  const pop = document.createElement('div');
  pop.id = 'projColFilterPop';
  pop.className = 'pcf-pop';
  pop.dataset.col = colKey;
  pop.innerHTML = projColFilterPopHtml(colKey);
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  pop.style.top = `${Math.round(Math.min(r.bottom + 4, window.innerHeight - pop.offsetHeight - 8))}px`;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, Math.round(r.left + r.width / 2 - pop.offsetWidth / 2)))}px`;
  const refresh = () => {
    const list = pop.querySelector('.pcf-list');
    const keep = list ? list.scrollTop : 0;
    pop.innerHTML = projColFilterPopHtml(colKey);
    const l2 = pop.querySelector('.pcf-list');
    if(l2) l2.scrollTop = keep;
    renderProjectsList();
  };
  pop.addEventListener('click', e => {
    if(e.target.closest('[data-pcf-select-all]')){ projColFilters.delete(colKey); saveProjColFilters(); refresh(); return; }
    if(e.target.closest('[data-pcf-reset-order]')){ projCatOrder = PROJ_CAT_DEFAULT_ORDER.slice(); projCatOrderCustom = false; saveProjCatOrder(); refresh(); return; }
    const mv = e.target.closest('[data-pcf-move]');
    if(mv && !mv.disabled){
      const i = projCatOrder.indexOf(mv.dataset.pcfValue), j = i + Number(mv.dataset.pcfMove);
      if(i >= 0 && j >= 0 && j < projCatOrder.length){
        [projCatOrder[i], projCatOrder[j]] = [projCatOrder[j], projCatOrder[i]];
        projCatOrderCustom = true; saveProjCatOrder(); refresh();
      }
    }
  });
  pop.addEventListener('change', e => {
    const cb = e.target.closest('[data-pcf-value]');
    if(!cb || cb.type !== 'checkbox') return;
    const all = [...pop.querySelectorAll('input[data-pcf-value]')].map(x => x.dataset.pcfValue);
    const current = new Set(projColFilters.get(colKey) || all);
    if(cb.checked) current.add(cb.dataset.pcfValue); else current.delete(cb.dataset.pcfValue);
    if(!current.size){ cb.checked = true; return; }   // at least one value must stay shown
    if(all.every(v => current.has(v))) projColFilters.delete(colKey); else projColFilters.set(colKey, current);
    saveProjColFilters();
    refresh();
  });
}
document.addEventListener('click', e => {
  // composedPath, not closest(): a click on a button that the popup has already re-rendered is no longer inside it
  const inside = e.composedPath().some(n => n.id === 'projColFilterPop' || n.dataset?.projCol);
  if(!inside) closeProjColFilter();
});
document.addEventListener('keydown', e => { if(e.key === 'Escape') closeProjColFilter(); });

// The words beside a photo in the grid: the product in full, the customer on a line under it.
function projGalleryNameHtml(p){
  const { product, customer } = projectNameParts(p);
  return `<span class="proj-gallery-text"><span class="proj-gallery-name">${escapeHtml(product)}</span>${customer ? `<span class="proj-gallery-customer">${escapeHtml(customer)}</span>` : ''}</span>`;
}
// Photos of the projects that matter most (1 Critical / Urgent, 2 High / Important), under the Priority chips; a click opens the
// project. Finished (Completed) and Cancelled projects are left out -- nothing is urgent about them any more.
function projPriorityPhotosHtml(list){
  const groups = PROJECT_PRIORITIES.slice(0, 2).map((x, i) => ({
    x, n: i + 1,
    items: list.filter(p => p.priority === x.key && !['Completed', 'Cancelled'].includes(p.status || PROJECT_STATUSES[0]))
  })).filter(g => g.items.length);
  if(!groups.length) return '';
  return `<div class="proj-prio-photos">${groups.map(g => `
    <div class="proj-prio-group">
      <div class="proj-prio-group-label"><span class="prio-dot prio-${g.x.key}"></span>${escapeHtml(g.x.label)}</div>
      <div class="proj-gallery-grid">${g.items.map(p => `
        <button type="button" class="proj-gallery-item" data-gallery-project-id="${escapeHtml(p.id)}" title="${escapeHtml(p.name || 'Untitled project')} (${escapeHtml(p.status || PROJECT_STATUSES[0])})">
          ${p.image
            ? `<img class="proj-gallery-thumb" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name || 'Project photo')}" style="border-color:${projectPhotoStatusColor(p.status)};box-shadow:0 0 10px ${projectPhotoStatusColor(p.status)};">`
            : `<span class="proj-gallery-thumb proj-gallery-thumb-empty" style="border-color:${projectPhotoStatusColor(p.status)};box-shadow:0 0 10px ${projectPhotoStatusColor(p.status)};">${icon('folder', 22)}</span>`}
          ${projGalleryNameHtml(p)}
        </button>`).join('')}
      </div>
    </div>`).join('')}</div>`;
}
function priorityOptionsHtml(selected){
  return [['', '- Not set -'], ...PROJECT_PRIORITIES.map(x => [x.key, x.label])]
    .map(([v, l]) => `<option value="${v}"${(selected || '') === v ? ' selected' : ''}>${l}</option>`).join('');
}
function categoryOptionsHtml(selected){
  return [['', 'Auto (from Target Market)'], ...PROJECT_CATEGORIES.map(c => [c.key, c.label])]
    .map(([v, l]) => `<option value="${v}"${(selected || '') === v ? ' selected' : ''}>${l}</option>`).join('');
}
// List mode's own Monthly Update comparison (per request): which "YYYY-MM"
// is the left-hand "selected month" column -- the right-hand column is
// always whatever comes immediately before it (see previousMonthStr).
// Starts null (not bangkokMonthStr() called eagerly here -- app.js and
// projects.js import each other, and this file's top-level code runs as
// soon as it's evaluated, which can land before app.js's own module body
// has reached that function's backing state, a temporal-dead-zone crash)
// and resolves to the current Bangkok month lazily, the first time the
// dashboard actually renders.
let projectsByStatusMonth = null;
// The admin-chosen starting month, shared with everyone (appSettings/
// projectsByStatus.startMonth, see attachProjectsListener) -- '' means
// "follow the current month". Changing the picker as admin saves it here;
// for anyone else the picker is just their own view for this session
// (projectsByStatusMonthIsLocal), which the shared value no longer
// overrides until they reload.
let projectsByStatusSharedStartMonth = '';
// Months whose column is currently expanded via its "Expand all" button (per
// request) -- kept here so a re-render (any edit) doesn't collapse them again.
const projMuExpandedMonths = new Set();
let projectsByStatusMonthIsLocal = false;
// How many month-comparison columns List mode shows -- none by default
// (per request: the current/selected month's own column used to be
// forced on with nothing in it yet this early in the month, which just
// read as noise; now every column, including the first one, is something
// the admin explicitly adds via "+ Add month column"). Shared across
// everyone -- not a personal preference -- via a small admin-only
// Firestore doc (see attachProjectsListener's own settings listener
// below), same "admin decides, everyone sees the result" shape as
// MODULE_PERMISSIONS in app.js.
let projectsByStatusMonthColumnCount = 0;
// months an admin hid with the x on a column heading (shared setting; no Monthly Update data is deleted)
let projectsByStatusHiddenMonths = new Set();
const PROJ_MU_DEFAULT_MONTH_COLUMNS = 0;
const PROJ_MU_MAX_MONTH_COLUMNS = 6;
let unsubscribeProjectsByStatusSettings = null;
// Monthly Update's own quick-edit popup (per request: click a Monthly
// Update cell in Projects by Status' List view to add/edit it right
// there, instead of needing to open the project and find its own
// Monthly Updates section). { projectId, month } while open, else null.
let projMuQuickEditContext = null;
let projMuQuickEditDraftPhotos = [];
const PROJ_MU_QUICK_EDIT_MAX_PHOTOS = 6;
let projectSortKey = 'priority';   // most urgent first, then the latest change
let projectSortDir = 'asc';
// Whichever renderProjectsList() call is most recent owns this — see the
// single persistent window resize listener wired near the bottom of the
// script, which just calls whatever this currently points at.
let activeProjScrollbarProxySync = null;

/* ---------- Unsaved-changes guard (Projects only) ----------
   Recipe edits autosave within ~400ms of any change (see scheduleSave), and
   Trial edits save on every field's own 'change' event — neither can lose
   real work by navigating away. A project's main fields are different: they
   only get read out of the DOM and saved when the row's own Save button is
   clicked (see the [data-role="save-project"] handler), so typing into an
   open edit row or the "+ New Project" panel and then clicking a navbar tab
   or a different recipe would silently throw that away. This guard catches
   exactly that gap — see guardNavigation, wired onto every persistent
   navbar/sidebar click that can navigate away while Projects is open. */
function hasUnsavedProjectEdit(){
  if(projectEditingId) return true;
  if(newProjectOpen && newProjectDirty && document.getElementById('newProjName')) return true;
  return false;
}
let pendingGuardedNavigation = null;
export function guardNavigation(action){
  if(memoHasUnsavedChanges()){ leaveMemoForm().then(left => { if(left) guardNavigation(action); }); return; }
  if(refListHasUnsavedChanges()){ leaveRefListEdit().then(left => { if(left) guardNavigation(action); }); return; }
  if(!hasUnsavedProjectEdit()){ action(); return; }
  pendingGuardedNavigation = action;
  document.getElementById('unsavedChangesModalOverlay').classList.add('open');
}
function closeUnsavedChangesModal(){
  document.getElementById('unsavedChangesModalOverlay').classList.remove('open');
  pendingGuardedNavigation = null;
}
export function initUnsavedChangesGuard(){
  document.getElementById('btnCloseUnsavedChanges').addEventListener('click', closeUnsavedChangesModal);
  document.getElementById('btnUnsavedCancel').addEventListener('click', closeUnsavedChangesModal);
  // Reuses the real Save/Cancel buttons already wired on the open edit row
  // or the "+ New Project" panel instead of duplicating their logic — a
  // plain click() dispatch runs the exact same handler a manual click would.
  document.getElementById('btnUnsavedSave').addEventListener('click', () => {
    document.querySelector('[data-role="save-project"]')?.click();
    if(newProjectDirty) document.getElementById('btnSaveNewProject')?.click();
    const action = pendingGuardedNavigation;
    closeUnsavedChangesModal();
    if(newProjectOpen && newProjectDirty) return;   // the new project could not be saved (no name yet): stay on the form
    action?.();
  });
  document.getElementById('btnUnsavedDiscard').addEventListener('click', () => {
    document.querySelector('[data-role="cancel-project"]')?.click();
    document.getElementById('btnCancelNewProject')?.click();
    const action = pendingGuardedNavigation;
    closeUnsavedChangesModal();
    action?.();
  });
  window.addEventListener('beforeunload', e => {
    if(!hasUnsavedProjectEdit()) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

// Accessor per sortable column — keeps the header-click handler and the
// comparator working off the same single source of truth for "what does
// this column's value mean," text columns lowercased so sorting isn't
// case-sensitive.
const PROJECT_SORT_ACCESSORS = {
  priority: p => { const i = PROJECT_PRIORITIES.findIndex(x => x.key === p.priority); return i < 0 ? 99 : i; },
  name: p => projectNameParts(p).product.toLowerCase(),
  status: p => p.status || PROJECT_STATUSES[0],
  requestDate: p => p.requestDate || '',
  customerName: p => (p.customerName || '').toLowerCase(),
  destinationCountry: p => (p.destinationCountry || '').toLowerCase(),
  ownerSalesRep: p => (p.ownerSalesRep || '').toLowerCase(),
  factorySalesRep: p => (p.factorySalesRep || '').toLowerCase(),
  responsiblePerson: p => (p.responsiblePerson || '').toLowerCase(),
  factoryName: p => (p.factoryName || '').toLowerCase(),
  productCount: p => p.products.length,
  updatedAt: p => p.updatedAt || 0
};
function compareProjects(a, b){
  const accessor = PROJECT_SORT_ACCESSORS[projectSortKey] || PROJECT_SORT_ACCESSORS.updatedAt;
  const av = accessor(a), bv = accessor(b);
  const cmp = (typeof av === 'number' && typeof bv === 'number') ? av - bv : String(av).localeCompare(String(bv));
  return (projectSortDir === 'asc' ? cmp : -cmp) || (b.updatedAt || 0) - (a.updatedAt || 0);
}

// Same fields as PROJECT_SORT_ACCESSORS, but the *raw* display value (not
// lowercased, numbers turned into strings) — this is what actually shows up
// as a checkbox label in a column's filter popover and what a project's
// value is compared against, so it needs to read the same as the cell
// itself rather than the folded-for-sorting version.
const PROJECT_FILTER_ACCESSORS = {
  priority: p => PROJECT_PRIORITIES.find(x => x.key === p.priority)?.label || '',
  name: p => p.name || '',
  status: p => p.status || PROJECT_STATUSES[0],
  requestDate: p => p.requestDate || '',
  customerName: p => p.customerName || '',
  destinationCountry: p => p.destinationCountry || '',
  ownerSalesRep: p => p.ownerSalesRep || '',
  factorySalesRep: p => p.factorySalesRep || '',
  responsiblePerson: p => p.responsiblePerson || '',
  factoryName: p => p.factoryName || '',
  productCount: p => String(p.products.length)
};

// The checkbox-list popover for one column's "▾" filter button — every
// distinct value currently in use across ALL projects (not narrowed by any
// other active filter; each column's list is independent, simpler than
// Excel's cross-narrowing behavior and avoids a recursive-filtering class
// of bugs for what's a fairly small table). A blank/missing value gets its
// own "(Blank)" entry rather than being silently dropped from the list.
function projectColumnFilterMenuHtml(key){
  const accessor = PROJECT_FILTER_ACCESSORS[key];
  const filterableProjects = projects.filter(isProjectCurrentlyVisible);
  const allValues = Array.from(new Set(filterableProjects.map(accessor))).sort((a, b) => {
    return key === 'productCount' ? Number(a) - Number(b) : a.localeCompare(b);
  });
  const activeFilter = projectColumnFilters[key];
  const isChecked = v => !activeFilter || activeFilter.has(v);
  const allChecked = !activeFilter;
  return `
    <div class="proj-col-filter-menu" data-filter-menu="${key}">
      <label class="proj-col-filter-item proj-col-filter-selectall">
        <input type="checkbox" class="filter-select-all" ${allChecked ? 'checked' : ''}>
        <b>(Select All)</b>
      </label>
      <div class="proj-col-filter-values">
        ${allValues.map(v => `
          <label class="proj-col-filter-item">
            <input type="checkbox" class="filter-value-cb" value="${escapeHtml(v)}" ${isChecked(v) ? 'checked' : ''}>
            ${v === '' ? '<i>(Blank)</i>' : escapeHtml(v)}
          </label>
        `).join('')}
      </div>
      ${activeFilter ? `<button type="button" class="btn btn-sm proj-col-filter-clear" data-clear-filter="${key}" style="margin-top:6px;width:100%;">Clear filter</button>` : ''}
    </div>
  `;
}
// The status check list of the "Projects by Responsible Person (PD)" card: always visible at the front (left) of the card, no
// popup to open. Backed by responsibleStatusFilters (empty set = every status counts), separate from the table's own status
// column filter -- see that state's own comment. Wired by its own handlers in wireProjectsByStatusCardClicks.
function pdWorkloadStatusPanelHtml(){
  const isChecked = s => !responsibleStatusFilters.size || responsibleStatusFilters.has(s);
  return `
    <div class="pd-status-panel" data-pd-status-panel>
      <div class="pd-status-panel-title">Status</div>
      <label class="pd-status-item pd-status-all">
        <input type="checkbox" class="pd-status-select-all" ${!responsibleStatusFilters.size ? 'checked' : ''}>
        <b>(Select All)</b>
      </label>
      ${PROJECT_STATUSES.map(s => `
        <label class="pd-status-item">
          <input type="checkbox" class="pd-status-cb" value="${escapeHtml(s)}" ${isChecked(s) ? 'checked' : ''}>
          <span class="pd-status-dot" style="background:${PD_STATUS_COLORS[s] || '#b9c0cc'};"></span>
          <span>${escapeHtml(s)}</span>
        </label>
      `).join('')}
      ${responsibleStatusFilters.size ? `<button type="button" class="btn btn-sm" id="pdWorkloadStatusClear" style="margin-top:8px;width:100%;">Clear filter</button>` : ''}
    </div>
  `;
}
function sortableProjectHeader(label, key){
  const active = projectSortKey === key;
  const arrow = active ? icon(projectSortDir === 'asc' ? 'chevron-up' : 'chevron-down', 12) : '';
  const hasFilter = !!projectColumnFilters[key];
  return `
    <th class="proj-th-sortable${active ? ' active' : ''}" data-col="${key}">
      <span class="proj-th-label" data-sort-key="${key}">${escapeHtml(label)} ${arrow}</span>
      <button type="button" class="proj-th-filter-btn${hasFilter ? ' active' : ''}" data-filter-trigger="${key}" title="Filter ${escapeHtml(label)}">${icon('chevron-down', 12)}</button>
      ${projectColumnFilterMenuHtml(key)}
    </th>
  `;
}

// Which projects-table columns can be hidden via the "Columns" picker —
// Project (name), the expand arrow, and the Edit/Delete actions column are
// left out on purpose: hiding the row's own identity or its only actions
// would make the table useless rather than just less cluttered.
// PROJECT_TABLE_TOTAL_COLUMNS is every <th>/<td> the summary row actually
// has (including those 3 non-toggleable ones) — used to size the expanded
// detail row's colspan (see projectDetailColspan below) so it always spans
// exactly however many columns are currently visible.
const PROJECT_TOGGLE_COLUMNS = [
  { key: 'priority', label: 'Priority' },
  { key: 'photo', label: 'Photo' },
  { key: 'status', label: 'Status' },
  { key: 'customerName', label: 'Customer' },
  { key: 'destinationCountry', label: 'Destination' },
  { key: 'responsiblePerson', label: 'PD' },
  { key: 'ownerSalesRep', label: 'Owner' },
  { key: 'factoryName', label: 'Factory' },
  { key: 'factorySalesRep', label: 'Factory Rep' },
  { key: 'requestDate', label: 'Requested' },
  { key: 'requirements', label: 'Reqs' },
  { key: 'productCount', label: 'Products' }
];
const PROJECT_TABLE_TOTAL_COLUMNS = 14;
const PROJECT_HIDDEN_COLUMNS_KEY = 'forgeProjectHiddenColumns';
const projectHiddenColumnDefaults = ['factorySalesRep', 'requirements', 'productCount'];
let projectHiddenColumns = new Set(projectHiddenColumnDefaults);   // until someone picks their own
try{
  const saved = JSON.parse(localStorage.getItem(PROJECT_HIDDEN_COLUMNS_KEY) || 'null');
  if(Array.isArray(saved)) projectHiddenColumns = new Set(saved);
}catch(e){ /* ignore corrupt/old localStorage value, just start with nothing hidden */ }
function projectDetailColspan(){
  return PROJECT_TABLE_TOTAL_COLUMNS - projectHiddenColumns.size;
}
// Applies the current hidden-column set to whatever the projects table's
// DOM looks like right now — every [data-col] header/cell gets display:none
// if its key is hidden, and every expanded detail row's colspan is kept in
// sync so it still spans exactly the visible columns (not the full 14).
// Called after every full table rebuild and after each individual toggle,
// so it never needs a full renderProjectsList() just to show/hide a column.
function applyProjectColumnVisibility(){
  document.querySelectorAll('.proj-overview-table [data-col]').forEach(el => {
    el.style.display = projectHiddenColumns.has(el.dataset.col) ? 'none' : '';
  });
  const colspan = projectDetailColspan();
  document.querySelectorAll('.proj-overview-table .proj-detail-row > td[colspan]').forEach(td => {
    td.colSpan = colspan;
  });
}

// The "+ New Project" entry form — shown inline right below the button and
// kept out of the `projects` array (and Firestore) entirely until Save is
// clicked, so just opening the panel never creates a stray blank project.
function renderNewProjectPanel(){
  const panel = document.getElementById('newProjectPanel');
  if(!panel) return;
  if(!newProjectOpen){
    panel.innerHTML = '';
    newProjectDirty = false;
    return;
  }
  const boxes = 'input[id]:not([type=file]), select[id], textarea[id]';
  const kept = panel.firstElementChild && {
    open: [...panel.querySelectorAll('details.form-sec')].map(d => d.open),
    values: [...panel.querySelectorAll(boxes)].map(c => [c.id, c.value]),
    certificate: panel.querySelector('.proj-cert-wrap'),
  };
  if(!kept) newProjectDirty = false;
  panel.oninput = panel.onchange = () => { newProjectDirty = true; };
  panel.innerHTML = `
    <div class="card" style="margin:0 0 16px;background:var(--bg);">
      <details class="form-sec" open><summary>Basics</summary><div class="form-sec-body">
        <div class="project-header-grid">
          <div class="field" style="margin-bottom:0;">
            <label>Project Name *</label>
            <input type="text" id="newProjName" placeholder="e.g. Sunrise Foods Q3 Launch">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Photo (optional)</label>
            <input type="file" id="newProjImageInput" accept="image/*">
            <div style="display:flex;align-items:center;gap:10px;margin-top:6px;">
              <img id="newProjImagePreview" src="${newProjectImage ? escapeHtml(newProjectImage) : ''}" style="${newProjectImage ? '' : 'display:none;'}width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">
              <button type="button" class="btn btn-sm" id="newProjImageRemove" style="${newProjectImage ? '' : 'display:none;'}">Remove photo</button>
            </div>
          </div>
          ${projExtraImagesHtml(newProjExtra, true)}
          <div class="field" style="margin-bottom:0;">
            <label>Status</label>
            <select class="proj-select" id="newProjStatus">
              ${PROJECT_STATUSES.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(PROJECT_STATUS_LABELS[s])}</option>`).join('')}
            </select>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Request Date</label>
            <input type="date" id="newProjRequestDate" value="${escapeHtml(new Date().toISOString().slice(0,10))}">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Start Date</label>
            <input type="date" id="newProjStartDate">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Target / End Date</label>
            <input type="date" id="newProjTargetEndDate">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Cooked</label>
            <select id="newProjCooked"><option value="">—</option><option value="done">&#9675; Cooked</option><option value="partial">&#9651; Partly</option><option value="none">&ndash; Not yet</option></select>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Category</label>
            <select id="newProjCategory">${categoryOptionsHtml('')}</select>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Priority</label>
            <select id="newProjPriority">${priorityOptionsHtml('')}</select>
          </div>
        </div>
        <div class="field" style="margin-top:12px;margin-bottom:0;">
          <label>Overview</label>
          <textarea id="newProjOverview" rows="3" placeholder="Short description of the product (shown in the Overview column of Projects by Status)"></textarea>
        </div>
      </div></details>
      <details class="form-sec"><summary>Customer and team</summary><div class="form-sec-body">
        <div class="project-header-grid">
          <div class="field" style="margin-bottom:0;">
            <label>Customer Name</label>
            <input type="text" id="newProjCustomer" list="customerDatalist" placeholder="e.g. ABC Trading Co.">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Destination Country</label>
            <input type="text" id="newProjDestination" list="destinationDatalist" placeholder="e.g. Japan">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Project Owner</label>
            <input type="text" id="newProjOwner" list="salesRepDatalist" placeholder="e.g. Somchai">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Factory Sales Rep</label>
            <input type="text" id="newProjFactoryRep" list="salesRepDatalist" placeholder="e.g. Preecha">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Responsible Person (PD)</label>
            <input type="text" id="newProjResponsible" list="salesRepDatalist" placeholder="e.g. Kanya">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Factory</label>
            <input type="text" id="newProjFactory" list="customerDatalist" placeholder="e.g. Rayong Plant 2">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Initiated by</label>
            <input type="text" id="newProjInitiatedBy" list="initiatedByDatalist" placeholder="Pick a company abbreviation, e.g. UHQ">
          </div>
        </div>
      </div></details>
      <details class="form-sec"><summary>Product and packing</summary><div class="form-sec-body">
        <div class="field" style="margin-bottom:8px;">
          <label>Idea / Reference Images (optional, up to ${PROJ_REF_IMAGE_MAX})</label>
          ${projRefImagesHtml(referenceImagesEditing, true)}
          ${referenceImagesEditing.length < PROJ_REF_IMAGE_MAX ? `<input type="file" class="proj-ref-image-input" accept="image/*">` : ''}
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Product</label>
          <div class="flavor-table-scroll">
          <table class="flavor-table flavor-table-edit">
            <thead><tr><th>Product</th><th>Sample Qty</th><th>Unit</th><th>Sample Request Date</th><th>Target Price</th><th>Actual Price</th><th>Currency</th><th>Per</th><th>Formula / Reference No.</th><th>Note</th><th></th></tr></thead>
            <tbody class="proj-flavors-tbody">${newProjectFlavors.map(f => `
              <tr data-flavor-id="${escapeHtml(f.id)}">
                <td><input type="text" class="flavor-name" value="${escapeHtml(f.name||'')}" placeholder="e.g. Red bean"></td>
                <td><input type="number" class="flavor-sample-qty" value="${escapeHtml(f.sampleQty||'')}" step="any" min="0" placeholder="e.g. 50"></td>
                <td><input type="text" class="flavor-sample-qty-unit" list="unitsDatalist" value="${escapeHtml(f.sampleQtyUnit||'')}" placeholder="e.g. pcs"></td>
                <td><input type="date" class="flavor-sample-request-date" value="${escapeHtml(f.sampleRequestDate||'')}"></td>
                <td><input type="number" class="flavor-target-price" value="${escapeHtml(f.targetPrice||'')}" step="any" min="0"></td>
                <td><input type="number" class="flavor-actual-price" value="${escapeHtml(f.actualPrice||'')}" step="any" min="0"></td>
                <td><select class="proj-select flavor-currency">${CURRENCY_OPTIONS.map(c => `<option value="${c}" ${c === (f.priceCurrency || 'THB') ? 'selected' : ''}>${c}</option>`).join('')}</select></td>
                <td><input type="text" class="flavor-unit" list="unitsDatalist" value="${escapeHtml(f.priceUnit || 'kg')}" placeholder="unit"></td>
                <td><input type="text" class="flavor-formula-ref" value="${escapeHtml(f.formulaRefCode||'')}" placeholder="e.g. JPN01-25"></td>
                <td><input type="text" class="flavor-note" value="${escapeHtml(f.note||'')}" placeholder="Note"></td>
                <td><button type="button" class="icon-btn" title="Delete this product" data-role="remove-flavor">${icon('x')}</button></td>
              </tr>
            `).join('')}</tbody>
          </table>
          </div>
          <button type="button" class="btn btn-sm add-row-btn" data-role="add-flavor">+ Add Product</button>
        </div>
        <div class="project-header-grid" style="margin-bottom:8px;">
          <div class="field" style="margin-bottom:0;">
            <label>Portion Weight</label>
            <div class="combo-row">
              <input type="number" id="newProjPortionQty" placeholder="e.g. 20" step="any" min="0">
              <input type="text" id="newProjPortionUnit" list="unitsDatalist" placeholder="e.g. g">
              <span>/</span>
              <input type="text" id="newProjPortionPerUnit" list="unitsDatalist" placeholder="e.g. pcs">
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Inner Packing</label>
            <div class="combo-row">
              <input type="number" id="newProjInnerQty" placeholder="e.g. 30" step="any" min="0">
              <input type="text" id="newProjInnerWeightUnit" list="unitsDatalist" placeholder="e.g. g">
              <span>/</span>
              <input type="text" id="newProjInnerPackUnit" list="unitsDatalist" placeholder="e.g. pack">
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Outer Packing</label>
            <div class="combo-row">
              <input type="number" id="newProjOuterQty" placeholder="e.g. 24" step="any" min="0">
              <input type="text" id="newProjOuterPackUnit" list="unitsDatalist" placeholder="e.g. pack">
              <span>/</span>
              <input type="text" id="newProjOuterContainerUnit" list="unitsDatalist" placeholder="e.g. carton">
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>MOQ</label>
            <div class="combo-row">
              <input type="number" id="newProjMoqQty" placeholder="e.g. 500" step="any" min="0">
              <input type="text" id="newProjMoqUnit" list="unitsDatalist" placeholder="e.g. pcs">
            </div>
          </div>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Packaging condition</label>
          <textarea id="newProjReqPackaging" placeholder="e.g. Microwaveable black plastic tray"></textarea>
        </div>
        <div class="project-header-grid" style="grid-template-columns:repeat(2,1fr);margin-bottom:8px;">
          <div class="field" style="margin-bottom:0;">
            <label>Storage Condition</label>
            <input type="text" id="newProjReqStorageCondition" list="storageConditionDatalist" placeholder="e.g. Keep frozen at -18°C">
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>Shelf Life (from production date)</label>
            <input type="text" id="newProjReqShelfLife" placeholder="e.g. 12 months">
          </div>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Composition</label>
          <textarea id="newProjReqComposition" placeholder="e.g. Teriyaki Sauce: Soy Sauce 40%, Mirin 25%, Sugar 20%, Sake 15%"></textarea>
        </div>
      </div></details>
      <details class="form-sec"><summary>Recipe, cooking and certificate</summary><div class="form-sec-body">
        <div class="field" style="margin-bottom:8px;">
          <label>Recipe</label>
          <textarea id="newProjReqRecipe" placeholder="Reference / attachment notes"></textarea>
          <div class="mu-attachments-editor proj-recipe-attachments" style="margin-top:8px;">
            <div class="mu-attachments-chiplist"></div>
            <label class="btn btn-sm mu-attach-btn">${icon('paperclip', 14)} Attach file/photo<input type="file" class="mu-attach-input" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv" multiple style="display:none;"></label>
          </div>
        </div>
        <div class="field requirements-box-divider-below" style="margin-bottom:8px;">
          <label>Cooking Guidelines</label>
          <div class="cooking-guidelines-editor">${cookingGuidelinesEditing.map((g, gi) => `
            <div class="cooking-guideline-group" data-group-idx="${gi}" style="${gi < cookingGuidelinesEditing.length - 1 ? 'margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--border);' : ''}">
              <div style="display:flex;gap:8px;align-items:center;">
                <input type="text" class="proj-req-cooking-method" list="cookingMethodDatalist" value="${escapeHtml(g.method)}" placeholder="e.g. Microwave" style="flex:1;">
                ${cookingGuidelinesEditing.length > 1 ? `<button type="button" class="icon-btn" data-role="remove-cooking-guideline" title="Remove this guideline">${icon('x')}</button>` : ''}
              </div>
              <div style="margin-top:8px;">
                ${trialStringListHtml(g.steps, true, 'proj-cooking-step-input', 'cooking-step', 'e.g. Reheat from frozen, 2-3 minutes')}
              </div>
            </div>
          `).join('')}</div>
          <button type="button" class="btn btn-sm add-row-btn" data-role="add-cooking-guideline">+ Add Cooking Guidelines</button>
        </div>
        <div class="field" style="margin-bottom:8px;">
          <label>Note</label>
          <textarea id="newProjReqNote" placeholder="Anything else not covered above"></textarea>
        </div>
        <div class="field requirements-box-divider" style="margin-bottom:0;">
          <label>Certificate</label>
          ${certificateChecklistHtml(blankCertificate(), true)}
        </div>
      </div></details>
      <div class="lib-form-actions">
        <button class="btn btn-primary btn-sm" id="btnSaveNewProject">${icon('save')} Save</button>
        <button class="btn btn-sm proj-action-cancel" id="btnCancelNewProject">${icon('undo-2')} Cancel</button>
      </div>
    </div>
  `;

  if(kept){
    panel.querySelectorAll('details.form-sec').forEach((d, i) => { d.open = !!kept.open[i]; });
    kept.values.forEach(([id, value]) => { const c = document.getElementById(id); if(c) c.value = value; });
    if(kept.certificate) panel.querySelector('.proj-cert-wrap')?.replaceWith(kept.certificate);
  }

  const imageInput = document.getElementById('newProjImageInput');
  const imagePreview = document.getElementById('newProjImagePreview');
  const imageRemoveBtn = document.getElementById('newProjImageRemove');
  imageInput.addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    try{
      newProjectImage = await resizeImageFile(file, 400);
      imagePreview.src = newProjectImage;
      imagePreview.style.display = 'block';
      imageRemoveBtn.style.display = 'inline-flex';
    }catch(err){
      tell(err.message || 'Could not read that image file');
    }
  });
  wireExtraImages(document.getElementById('newProjectPanel'), newProjExtra);
  imageRemoveBtn.addEventListener('click', () => {
    newProjectImage = '';
    imageInput.value = '';
    imagePreview.src = '';
    imagePreview.style.display = 'none';
    imageRemoveBtn.style.display = 'none';
  });

  // Same customer-country auto-fill as the edit-row form (see the
  // .proj-customer 'change' listener below) — kept as a separate, small
  // duplicate here since this panel isn't part of the projects table.
  document.getElementById('newProjCustomer').addEventListener('change', e => {
    const match = metaLists.customers.find(c => metaItemName(c) === e.target.value.trim());
    if(match && match.country){
      document.getElementById('newProjDestination').value = match.country;
    }
  });

  // Cooking Guidelines: one or more groups, each its own Method + Steps
  // list (see cookingGuidelinesEditing) -- every group's controls are
  // queried scoped to that group's own container so the same
  // add/remove-step data-role can repeat across groups without
  // colliding. Picking a Cooking Method that has Steps on file pulls
  // them in as a starting point for that group, same as before.
  panel.querySelectorAll('.cooking-guideline-group').forEach((groupEl, gi) => {
    const group = cookingGuidelinesEditing[gi];
    if(!group) return;
    groupEl.querySelector('.proj-req-cooking-method').addEventListener('change', e => {
      group.method = e.target.value.trim();
      const match = metaLists.cookingMethods.find(m => metaItemName(m) === group.method);
      if(match && (match.steps || []).length){
        group.steps = [...match.steps];
      }
      renderNewProjectPanel();
    });
    groupEl.querySelector('[data-role="add-cooking-step"]')?.addEventListener('click', () => {
      group.steps.push('');
      renderNewProjectPanel();
    });
    groupEl.querySelectorAll('[data-role="remove-cooking-step"]').forEach(btn => {
      btn.addEventListener('click', () => {
        group.steps.splice(parseInt(btn.dataset.idx, 10), 1);
        renderNewProjectPanel();
      });
    });
    groupEl.querySelectorAll('.proj-cooking-step-input').forEach((inp, idx) => {
      inp.addEventListener('change', () => { group.steps[idx] = inp.value.trim(); });
    });
    groupEl.querySelector('[data-role="remove-cooking-guideline"]')?.addEventListener('click', () => {
      cookingGuidelinesEditing.splice(gi, 1);
      renderNewProjectPanel();
    });
  });
  panel.querySelector('[data-role="add-cooking-guideline"]')?.addEventListener('click', () => {
    cookingGuidelinesEditing.push(blankCookingCondition());
    renderNewProjectPanel();
  });
  wireCertificateChecklist(panel);

  // Idea / Reference Images -- same upload/remove/caption wiring as the
  // main edit form, scoped to this panel and sharing the same
  // referenceImagesEditing staged array.
  panel.querySelector('.proj-ref-image-input')?.addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if(!file || referenceImagesEditing.length >= PROJ_REF_IMAGE_MAX) return;
    try{
      referenceImagesEditing.push(await fileToProjRefImage(file));
      renderNewProjectPanel();
    }catch(err){
      tell(err.message || 'Could not read that image file');
    }
  });
  panel.querySelectorAll('[data-role="remove-ref-image"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = referenceImagesEditing.findIndex(img => img.id === btn.dataset.refImageId);
      if(idx !== -1) referenceImagesEditing.splice(idx, 1);
      renderNewProjectPanel();
    });
  });
  panel.querySelectorAll('.proj-ref-image-caption-input').forEach(inp => {
    inp.addEventListener('change', () => {
      const img = referenceImagesEditing.find(x => x.id === inp.dataset.refImageId);
      if(img) img.caption = inp.value.trim();
    });
  });

  // Recipe attachments -- the same generic editor the main edit form's
  // Recipe field uses, pointed at the same staged recipeAttachmentsEditing
  // array so it survives this panel re-rendering (upload/remove) without
  // needing its own bespoke storage.
  const recipeAttachEditorEl = panel.querySelector('.proj-recipe-attachments');
  if(recipeAttachEditorEl) wireMuAttachmentEditor(recipeAttachEditorEl, () => recipeAttachmentsEditing);

  // Flavor / Filling table -- same fields/columns as the main edit form,
  // just against newProjectFlavors (no scheduleProjectSave -- there's no
  // real project to save until the Save button below creates one).
  panel.querySelectorAll('.proj-flavors-tbody tr[data-flavor-id]').forEach(row => {
    const flavorId = row.dataset.flavorId;
    const flavor = newProjectFlavors.find(x => x.id === flavorId);
    if(!flavor) return;
    row.querySelector('.flavor-name').addEventListener('change', e => { flavor.name = e.target.value.trim(); });
    row.querySelector('.flavor-sample-qty').addEventListener('change', e => { flavor.sampleQty = e.target.value.trim(); });
    row.querySelector('.flavor-sample-qty-unit').addEventListener('change', e => { flavor.sampleQtyUnit = e.target.value.trim(); });
    row.querySelector('.flavor-sample-request-date').addEventListener('change', e => { flavor.sampleRequestDate = e.target.value; });
    row.querySelector('.flavor-target-price').addEventListener('change', e => { flavor.targetPrice = e.target.value.trim(); });
    row.querySelector('.flavor-actual-price').addEventListener('change', e => { flavor.actualPrice = e.target.value.trim(); });
    row.querySelector('.flavor-formula-ref').addEventListener('change', e => { flavor.formulaRefCode = e.target.value.trim(); });
    row.querySelector('.flavor-note').addEventListener('change', e => { flavor.note = e.target.value.trim(); });
    row.querySelector('.flavor-currency').addEventListener('change', e => { flavor.priceCurrency = e.target.value; });
    row.querySelector('.flavor-unit').addEventListener('change', e => { flavor.priceUnit = e.target.value.trim(); });
    selectTextOnFocus(row.querySelector('.flavor-sample-qty-unit'));
    selectTextOnFocus(row.querySelector('.flavor-unit'));
    row.querySelector('[data-role="remove-flavor"]').addEventListener('click', () => {
      newProjectFlavors = newProjectFlavors.filter(x => x.id !== flavorId);
      renderNewProjectPanel();
    });
  });
  panel.querySelector('[data-role="add-flavor"]')?.addEventListener('click', () => {
    newProjectFlavors.push(blankFlavor());
    renderNewProjectPanel();
  });

  document.getElementById('btnCancelNewProject').addEventListener('click', () => {
    newProjectOpen = false;
    newProjectImage = '';
    newProjExtra = blankExtra();
    cookingGuidelinesEditing = [blankCookingCondition()];
    referenceImagesEditing = [];
    recipeAttachmentsEditing = [];
    newProjectFlavors = [];
    renderNewProjectPanel();
  });

  document.getElementById('btnSaveNewProject').addEventListener('click', () => {
    const p = blankProject();
    p.name = document.getElementById('newProjName').value.trim();
    if(!p.name){
      const box = document.getElementById('newProjName');
      box.closest('details').open = true;
      box.setAttribute('aria-invalid', 'true');
      box.focus();
      tell('Please type a project name first.');
      return;
    }
    p.image = newProjectImage;
    p.ideaImages = [...newProjExtra.ideaImages];
    p.productImages = [...newProjExtra.productImages];
    p.status = document.getElementById('newProjStatus').value;
    p.requestDate = document.getElementById('newProjRequestDate').value;
    p.startDate = document.getElementById('newProjStartDate').value;
    p.targetEndDate = document.getElementById('newProjTargetEndDate').value;
    p.customerName = document.getElementById('newProjCustomer').value.trim();
    p.destinationCountry = document.getElementById('newProjDestination').value.trim();
    p.ownerSalesRep = document.getElementById('newProjOwner').value.trim();
    p.factorySalesRep = document.getElementById('newProjFactoryRep').value.trim();
    p.responsiblePerson = document.getElementById('newProjResponsible').value.trim();
    p.factoryName = document.getElementById('newProjFactory').value.trim();
    p.initiatedBy = document.getElementById('newProjInitiatedBy').value.trim();
    p.cookedStatus = document.getElementById('newProjCooked').value;
    p.category = document.getElementById('newProjCategory').value;
    p.priority = document.getElementById('newProjPriority').value;
    p.overview = document.getElementById('newProjOverview').value.trim();
    p.portionWeightQty = document.getElementById('newProjPortionQty').value.trim();
    p.portionWeightUnit = document.getElementById('newProjPortionUnit').value.trim();
    p.portionPerUnit = document.getElementById('newProjPortionPerUnit').value.trim();
    p.innerPackQty = document.getElementById('newProjInnerQty').value.trim();
    p.innerPackWeightUnit = document.getElementById('newProjInnerWeightUnit').value.trim();
    p.innerPackUnit = document.getElementById('newProjInnerPackUnit').value.trim();
    p.outerPackQty = document.getElementById('newProjOuterQty').value.trim();
    p.outerPackUnit = document.getElementById('newProjOuterPackUnit').value.trim();
    p.outerPackContainerUnit = document.getElementById('newProjOuterContainerUnit').value.trim();
    p.moqQty = document.getElementById('newProjMoqQty').value.trim();
    p.moqUnit = document.getElementById('newProjMoqUnit').value.trim();
    p.flavors = newProjectFlavors;
    p.requirements = {
      // No longer an editable field on this panel either (the Flavor /
      // Filling table above now covers this, same as the main edit form) --
      // left blank rather than removed from the data shape, matching how
      // the main edit form preserves an existing project's old value.
      flavorFilling: '',
      composition: document.getElementById('newProjReqComposition').value.trim(),
      recipe: document.getElementById('newProjReqRecipe').value.trim(),
      packagingCondition: document.getElementById('newProjReqPackaging').value.trim(),
      storageCondition: document.getElementById('newProjReqStorageCondition').value.trim(),
      shelfLife: document.getElementById('newProjReqShelfLife').value.trim(),
      cookingCondition: [...panel.querySelectorAll('.cooking-guideline-group')].map(g => ({
        method: g.querySelector('.proj-req-cooking-method').value.trim(),
        steps: [...g.querySelectorAll('.proj-cooking-step-input')].map(el => el.value.trim()).filter(Boolean)
      })),
      certificate: readCertificateChecklist(panel.querySelector('.proj-cert-wrap')),
      note: document.getElementById('newProjReqNote').value.trim(),
      referenceImages: referenceImagesEditing,
      recipeAttachments: recipeAttachmentsEditing
    };
    projects.push(p);
    saveProjectToCloud(p);
    assignProjectCode(p).then(() => renderProjectsList()).catch(e => console.error('Forge: project code', e));
    logActivityEvent('created', 'project', p.name || 'Untitled project');
    newProjectOpen = false;
    newProjectImage = '';
    newProjExtra = blankExtra();
    cookingGuidelinesEditing = [blankCookingCondition()];
    referenceImagesEditing = [];
    recipeAttachmentsEditing = [];
    newProjectFlavors = [];
    projectEditingId = p.id;
    projectExpandedIds.add(p.id);
    renderNewProjectPanel();
    renderProjectsList();
  });
}

// Wires up a click handler shared by both kinds of clickable element inside
// the "Projects by Status" card: a project's own photo (jump to + expand
// that one project) and a status bar/row (filter the table to that status).
// Called once after every dashboardContainer rebuild, same as the Gantt
// chart's own click wiring right above it.
function wireProjectsByStatusCardClicks(dashboardContainer){
  // the search box: filters the list / grid as you type, and keeps the cursor in it across the redraw
  const statusSearch = dashboardContainer.querySelector('#projStatusSearch');
  if(statusSearch){
    let searchTimer = null;
    statusSearch.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        document.getElementById('projectSearchInput').value = statusSearch.value;
        renderProjectsList();
        const again = document.getElementById('projStatusSearch');
        if(again){ again.focus(); const n = again.value.length; try{ again.setSelectionRange(n, n); }catch(e){ /* not a text box */ } }
      }, 180);
    });
    statusSearch.addEventListener('keydown', e => {
      if(e.key === 'Escape' && statusSearch.value){ e.preventDefault(); e.stopPropagation(); statusSearch.value = ''; statusSearch.dispatchEvent(new Event('input')); }
    });
  }
  wireProjHighlight(dashboardContainer);
  projApplyCursor();
  dashboardContainer.querySelectorAll('.pl-editable[data-edit-field]').forEach(cell => {
    cell.addEventListener('dblclick', () => startProjCellEdit(cell));
  });
  dashboardContainer.querySelectorAll('.pl-imgcell[data-img-key]').forEach(cell => {
    const open = () => openProjImagePopup(projects.find(x => x.id === cell.dataset.projectId), cell.dataset.imgKey);
    cell.addEventListener('dblclick', e => { if(!e.target.classList.contains('pl-cell-img')) open(); });
    cell.querySelector('.pl-imgadd')?.addEventListener('click', e => { e.stopPropagation(); open(); });
  });
  dashboardContainer.querySelectorAll('[data-proj-col]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openProjColFilter(btn, btn.dataset.projCol); });
  });
  // Admin-only +/x controls for how many month columns List mode shows --
  // writes the shared setting doc; the onSnapshot listener (see
  // attachProjectsListener) picks up the change and re-renders for
  // everyone, so no local re-render is done here.
  dashboardContainer.querySelector('[data-role="add-proj-mu-month-column"]')?.addEventListener('click', () => {
    if(!isCurrentUserAdmin()) return;
    const next = Math.min(projectsByStatusMonthColumnCount + 1, PROJ_MU_MAX_MONTH_COLUMNS);
    setDoc(doc(appSettingsCol, 'projectsByStatus'), { monthColumnCount: next }, { merge: true })
      .catch(err => tell('Failed to update: ' + err.message));
  });
  dashboardContainer.querySelectorAll('[data-role="hide-proj-mu-month"]').forEach(btn => btn.addEventListener('click', async () => {
    if(!isCurrentUserAdmin()) return;
    const m = btn.dataset.month;
    if(!await askConfirm(`Remove the "Summary of ${formatMonthYear(m)}" column?

This hides it for everyone. No Monthly Update data is deleted -- you can bring it back with "Show removed columns".`, { title: 'Remove column?', ok: 'Remove' })) return;
    setDoc(doc(appSettingsCol, 'projectsByStatus'), { hiddenMonths: [...projectsByStatusHiddenMonths, m] }, { merge: true })
      .catch(err => tell('Failed to update: ' + err.message));
  }));
  dashboardContainer.querySelector('[data-role="show-hidden-proj-mu-months"]')?.addEventListener('click', () => {
    if(!isCurrentUserAdmin()) return;
    setDoc(doc(appSettingsCol, 'projectsByStatus'), { hiddenMonths: [] }, { merge: true })
      .catch(err => tell('Failed to update: ' + err.message));
  });
  // "See more" -- only shown on a cell whose text is actually clamped
  // (scrollHeight taller than the clamped box), checked after insertion
  // since that can't be known from the text alone without measuring the
  // real rendered box. stopPropagation keeps the click from also
  // triggering the row's own open-this-project navigation.
  dashboardContainer.querySelectorAll('.proj-mu-cell-text').forEach(textEl => {
    const moreBtn = textEl.nextElementSibling;
    if(moreBtn?.dataset.role !== 'proj-mu-toggle') return;
    // A cell rendered already expanded (its column's "Expand all" is on)
    // has no clamp to measure -- drop the class for the measurement, then
    // put it back, so it still gets a working "See less".
    const cell = textEl.closest('.proj-mu-cell');
    const wasExpanded = cell.classList.contains('expanded');
    if(wasExpanded) cell.classList.remove('expanded');
    const clamped = textEl.scrollHeight > textEl.clientHeight + 1;
    if(wasExpanded) cell.classList.add('expanded');
    if(clamped){
      moreBtn.style.display = '';
      moreBtn.textContent = wasExpanded ? 'See less' : 'See more';
    }
  });
  // "Expand all" / "Collapse all" under each month's header -- flips every
  // cell in that column in place (not a re-render, which would snap the
  // sideways scroll position back to the left).
  dashboardContainer.querySelectorAll('[data-role="proj-mu-expand-column"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const month = btn.dataset.month;
      const expand = !projMuExpandedMonths.has(month);
      if(expand) projMuExpandedMonths.add(month); else projMuExpandedMonths.delete(month);
      dashboardContainer.querySelectorAll(`.proj-mu-cell[data-month="${CSS.escape(month)}"]`).forEach(cell => {
        cell.classList.toggle('expanded', expand);
        const more = cell.querySelector('[data-role="proj-mu-toggle"]');
        if(more && more.style.display !== 'none') more.textContent = expand ? 'See less' : 'See more';
      });
      btn.textContent = expand ? 'Collapse all' : 'Expand all';
    });
  });
  dashboardContainer.querySelectorAll('[data-role="proj-mu-toggle"]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const cell = btn.closest('.proj-mu-cell');
      const expanded = cell.classList.toggle('expanded');
      btn.textContent = expanded ? 'See less' : 'See more';
    });
  });
  dashboardContainer.querySelectorAll('[data-role="proj-mu-edit"]').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    const cell = btn.closest('.proj-mu-cell');
    openProjMuQuickEdit(cell.dataset.projectId, cell.dataset.month);
  }));
  dashboardContainer.querySelector('#projMuGoTo')?.addEventListener('change', e => {
    const to = e.target.value;
    e.target.value = '';
    if(to === 'details'){
      const box = document.querySelector('.proj-mu-hscroll');
      if(box) box.scrollLeft = 0;
    }else if(to){
      projectsByStatusMonth = to;   // your own view only
      projectsByStatusMonthIsLocal = true;
      projMuScrollToMonth = to;
      renderProjectsList();
    }
  });
  dashboardContainer.querySelector('[data-role="proj-exit-full"]')?.addEventListener('click', () => document.querySelector('[data-role="proj-expand"]')?.click());
  dashboardContainer.querySelectorAll('[data-proj-cols]').forEach(btn => btn.addEventListener('click', () => {
    if(projMuAllCols === (btn.dataset.projCols === 'all')) return;
    projMuAllCols = !projMuAllCols;
    try{ localStorage.setItem(PROJ_MU_MONTHS_KEY, projMuAllCols ? '0' : '1'); }catch(e){ /* only lasts until reload */ }
    projCursor = null;
    projListZoom = 1;
    projMuScrollLeft = 0;
    renderProjectsList();
  }));
  dashboardContainer.querySelector('[data-role="proj-mu-missing"]')?.addEventListener('click', () => { projMuOnlyMissing = !projMuOnlyMissing; renderProjectsList(); });
  // one click only marks the month box (see wireProjHighlight); a double-click opens it to add / edit the update
  dashboardContainer.querySelectorAll('[data-role="proj-mu-cell-click"]').forEach(cell => {
    cell.addEventListener('dblclick', e => {
      if(e.target.closest('button, a, input, [data-role="proj-mu-photos"]')) return;
      openProjMuQuickEdit(cell.dataset.projectId, cell.dataset.month);
    });
  });
  // Monthly Update cell's own photo chips -- stopPropagation keeps a chip
  // click from also opening the quick-edit popup underneath it.
  dashboardContainer.querySelectorAll('[data-role="proj-mu-photos"]').forEach(chipList => {
    chipList.addEventListener('click', e => e.stopPropagation());
    chipList.querySelectorAll('[data-role="open-mu-attachment-preview"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = projects.find(x => x.id === chipList.dataset.projectId);
        const ms = p ? latestMonthlySummaryForMonth(p, chipList.dataset.month) : null;
        if(!ms) return;
        const idx = ms.photos.findIndex(a => a.id === btn.dataset.attachmentId);
        // ms.photos is the SAME array reference as the real project's own
        // (migrateMonthlySummary only copies in a missing field, never the
        // array itself) -- so a rename in the preview popup already lands
        // on the real data; this just persists + redraws.
        if(idx !== -1) openMuAttachmentPreview(ms.photos, idx, () => { scheduleProjectSave(p); renderProjectsList(); });
      });
    });
  });
  // the Reviewed tick: marks the whole row green (saved on the project, so everyone sees it); an Undo bar follows
  // on a phone the whole Reviewed cell ticks the box: the box itself is too small for a finger
  dashboardContainer.querySelectorAll('.pl-review').forEach(cell => cell.addEventListener('click', e => {
    if(e.target === cell && window.matchMedia('(max-width:700px)').matches) cell.querySelector('.pl-review-cb')?.click();
  }));
  dashboardContainer.querySelectorAll('.pl-review-cb').forEach(cb => cb.addEventListener('change', () => {
    const id = cb.dataset.projectId;
    if(!projects.some(x => x.id === id)) return;
    const apply = (on, announce) => {
      const p = projects.find(x => x.id === id);
      if(!p) return;
      const before = snapshotMainFields(p, PROJECT_DIFF_FIELDS);
      p.reviewed = on;
      p.reviewedBy = on ? (currentUser?.email || '') : '';
      p.reviewedAt = on ? Date.now() : 0;
      scheduleProjectSave(p);
      logActivityEvent('updated', 'project', p.name || 'Untitled project', diffMainFields(before, p, PROJECT_DIFF_FIELDS));
      renderProjectsList();
      if(announce) showProjUndoToast(`"${p.name || 'Untitled project'}" ${on ? 'marked as reviewed' : 'review removed'}`, () => {
        const now = projects.find(x => x.id === id);
        if(!now || !!now.reviewed !== on || lockedByOther('project', id)) return false;
        apply(!on, false);
      });
    };
    apply(cb.checked, true);
  }));
  // "Clear ticks": unticks every reviewed project in the list at once (asks first; the Undo bar puts the ticks back)
  dashboardContainer.querySelector('[data-role="proj-review-clear"]')?.addEventListener('click', async () => {
    const ticked = projReviewedList();
    if(!ticked.length || !await askConfirm(`Untick Reviewed on all ${ticked.length} ticked project${ticked.length === 1 ? '' : 's'}?\nThis changes what everyone sees.`, { title: 'Untick Reviewed?', ok: 'Untick' })) return;
    const was = ticked.map(p => ({ id: p.id, by: p.reviewedBy || '', at: p.reviewedAt || 0 }));
    const set = (old, on) => {
      const p = projects.find(x => x.id === old.id);
      if(!p || !!p.reviewed === on || lockedByOther('project', p.id)) return false;
      const before = snapshotMainFields(p, PROJECT_DIFF_FIELDS);
      p.reviewed = on;
      p.reviewedBy = on ? old.by : '';
      p.reviewedAt = on ? old.at : 0;
      scheduleProjectSave(p);
      logActivityEvent('updated', 'project', p.name || 'Untitled project', diffMainFields(before, p, PROJECT_DIFF_FIELDS));
      return true;
    };
    was.forEach(o => set(o, false));
    renderProjectsList();
    showProjUndoToast(`${was.length} review tick${was.length === 1 ? '' : 's'} removed`, () => {
      const back = was.filter(o => set(o, true)).length;
      renderProjectsList();
      return back > 0;
    });
  });
  dashboardContainer.querySelectorAll('[data-gallery-project-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      openProjectPage(btn.dataset.galleryProjectId);
    });
  });
  dashboardContainer.querySelectorAll('[data-status-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      setProjView('table');
      projStatusTab = btn.dataset.statusFilter;
      renderProjectsList();
      window.scrollTo(0, 0);
    });
  });
  dashboardContainer.querySelectorAll('[data-responsible-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      setProjView('table');
      projStatusTab = 'All';
      projectColumnFilters = { responsiblePerson: new Set([btn.dataset.responsibleFilter]) };
      renderProjectsList();
      window.scrollTo(0, 0);
    });
  });
  // "Status" popover on the Responsible Person (PD) card — which
  // statuses count toward each person's workload total. Same
  // open/close/stay-open-across-re-renders wiring as the table's own
  // column filters (see the [data-filter-trigger]/[data-filter-menu]
  // loops above), just against responsibleStatusFilters instead of
  // projectColumnFilters since there's no table column behind it.
  dashboardContainer.querySelectorAll('[data-filter-trigger]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const key = btn.dataset.filterTrigger;
      openProjectFilterMenuKey = openProjectFilterMenuKey === key ? null : key;
      dashboardContainer.querySelectorAll('[data-filter-menu]').forEach(m => {
        m.classList.toggle('open', m.dataset.filterMenu === openProjectFilterMenuKey);
      });
    });
  });
  const pdStatusMenu = dashboardContainer.querySelector('[data-pd-status-panel]');
  if(pdStatusMenu){
    const allStatuses = PROJECT_STATUSES;
    const selectAllCb = pdStatusMenu.querySelector('.pd-status-select-all');
    selectAllCb.addEventListener('change', () => {
      responsibleStatusFilters = selectAllCb.checked ? new Set() : new Set(allStatuses);
      renderProjectsList();
    });
    pdStatusMenu.querySelectorAll('.pd-status-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const current = new Set(responsibleStatusFilters.size ? responsibleStatusFilters : allStatuses);
        if(cb.checked) current.add(cb.value); else current.delete(cb.value);
        responsibleStatusFilters = current.size === allStatuses.length ? new Set() : current;
        renderProjectsList();
      });
    });
    pdStatusMenu.querySelector('#pdWorkloadStatusClear')?.addEventListener('click', () => {
      responsibleStatusFilters = new Set();
      renderProjectsList();
    });
  }
}

// A horizontal timeline bar per project running from Start Date to Target/
// End Date, colored by status (same palette as the photo gallery ring).
// Always reflects ALL projects (not the search/status filter), same as the
// rest of the dashboard summary above the table. Projects missing either
// date are simply left off the chart — there's no meaningful bar to draw
// for them, and forcing a fallback (e.g. Request Date as a stand-in) would
// misrepresent a project that was never actually scheduled.
function renderProjectGanttChart(){
  const container = document.getElementById('projectGanttChart');
  if(!container) return;
  const withDates = projects
    .filter(p => p.startDate && p.targetEndDate && isProjectCurrentlyVisible(p))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  if(!withDates.length){
    container.innerHTML = `
      <div class="dash-card-title">Project Timeline</div>
      <div class="dash-empty">No projects have both a Start Date and Target/End Date yet — add them in a project's details to see the Gantt chart here</div>
    `;
    return;
  }

  const DAY = 86400000;
  const PX_PER_DAY = 8;
  const ROW_H = 30;
  const toTime = s => new Date(s + 'T00:00:00').getTime();
  const minStart = Math.min(...withDates.map(p => toTime(p.startDate)));
  const maxEnd = Math.max(...withDates.map(p => toTime(p.targetEndDate)));
  // Pad both ends by a few days so the first/last bar isn't flush against
  // the chart edge, and guard a tiny (or single-project, same-day) range
  // from producing a near-zero-width timeline.
  const rangeStart = minStart - 3 * DAY;
  const rangeEnd = Math.max(maxEnd + 3 * DAY, rangeStart + 14 * DAY);
  const totalDays = Math.ceil((rangeEnd - rangeStart) / DAY);
  const timelineWidth = totalDays * PX_PER_DAY;
  const xOf = t => Math.round((t - rangeStart) / DAY * PX_PER_DAY);

  // Month tick marks across the padded range, snapped to the 1st of each
  // month so labels land on a predictable, evenly-spaced grid.
  const months = [];
  const cursor = new Date(rangeStart);
  cursor.setDate(1);
  cursor.setHours(0, 0, 0, 0);
  while(cursor.getTime() <= rangeEnd){
    months.push(new Date(cursor.getTime()));
    cursor.setMonth(cursor.getMonth() + 1);
  }

  const now = Date.now();
  const showToday = now >= rangeStart && now <= rangeEnd;
  const gridlinesHtml = months.map(m => `<div class="gantt-gridline" style="left:${xOf(m.getTime())}px"></div>`).join('')
    + (showToday ? `<div class="gantt-today-line" style="left:${xOf(now)}px" title="Today"></div>` : '');
  const monthLabelsHtml = months.map(m => `<div class="gantt-month-label" style="left:${xOf(m.getTime())}px">${escapeHtml(`${m.getFullYear()} ${m.toLocaleDateString('en-US', { month: 'short' })}`)}</div>`).join('');

  const barsHtml = withDates.map((p, i) => {
    const left = xOf(toTime(p.startDate));
    const width = Math.max(4, xOf(toTime(p.targetEndDate)) - left);
    const color = projectPhotoStatusColor(p.status);
    const name = p.name || 'Untitled project';
    return `<div class="gantt-bar" data-gantt-project-id="${escapeHtml(p.id)}" style="top:${i * ROW_H + 5}px;left:${left}px;width:${width}px;background:${color};" title="${escapeHtml(name)} — ${escapeHtml(p.startDate)} → ${escapeHtml(p.targetEndDate)}"></div>`;
  }).join('');
  const labelsHtml = withDates.map(p => `<div class="gantt-label-row" data-gantt-project-id="${escapeHtml(p.id)}" style="height:${ROW_H}px;" title="${escapeHtml(p.name || 'Untitled project')}">${escapeHtml(p.name || 'Untitled project')}</div>`).join('');

  container.innerHTML = `
    <div class="dash-card-title">Project Timeline</div>
    <div class="gantt-body">
      <div class="gantt-labels">
        <div class="gantt-labels-header"></div>
        ${labelsHtml}
      </div>
      <div class="gantt-scroll">
        <div class="gantt-timeline" style="width:${timelineWidth}px;">
          <div class="gantt-timeline-header">${monthLabelsHtml}</div>
          <div class="gantt-timeline-body" style="height:${withDates.length * ROW_H}px;">
            ${gridlinesHtml}
            ${barsHtml}
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-gantt-project-id]').forEach(el => {
    el.addEventListener('click', () => {
      openProjectPage(el.dataset.ganttProjectId);
    });
  });
}

// Redrawing the open edit form would wipe what was typed but not saved yet, so carry those fields over.
// Editors that keep their own state (cooking steps, attachments, month picker, location picker) are left alone.
const OWN_STATE = '.cooking-guidelines-editor, .mu-attachments-editor, .proj-mu-summary-browse, [class*="where-location"]';
function editFormFields(){
  const form = document.querySelector(`#projectsList tbody[data-project-id="${CSS.escape(projectEditingId || '')}"]`);
  if(!form?.querySelector('[data-role="save-project"]')) return new Map();
  const seen = new Map();
  return new Map([...form.querySelectorAll('input:not([type="file"]), textarea, select')]
    .filter(el => !el.closest(OWN_STATE))
    .map(el => {
      const path = [];
      for(let n = el; n !== form; n = n.parentElement) path.push(JSON.stringify(n.dataset));   // which row it sits in
      const key = el.className + path.join('');
      const nth = seen.get(key) || 0;
      seen.set(key, nth + 1);
      return [key + nth, el];
    }));
}
function isTyped(el){
  if(el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
  if(el.tagName === 'SELECT') return el.value !== ([...el.options].find(o => o.defaultSelected) || el.options[0])?.value;
  return el.value !== el.defaultValue;
}
export function renderProjectsList(){
  const typed = [...editFormFields()].filter(([, el]) => isTyped(el));
  drawProjectsList();
  if(!typed.length) return;
  const now = editFormFields();
  typed.forEach(([key, old]) => {
    const el = now.get(key);
    if(!el) return;
    if(el.type === 'checkbox' || el.type === 'radio'){
      el.checked = old.checked;
      if(el.matches('.proj-cert-other-check')) el.dispatchEvent(new Event('change'));   // shows its text box
    }else el.value = old.value;
  });
}
function drawProjectsList(){
  syncRoute();   // the list or one project's own page
  const container = document.getElementById('projectsList');
  const dashboardContainer = document.getElementById('projectsDashboard');
  if(!container) return;
  const codesBtn = document.getElementById('btnAssignProjectCodes');   // admins only, while projects without a code remain
  if(codesBtn) codesBtn.style.display = isCurrentUserAdmin() && projects.some(needsProjectCode) ? '' : 'none';
  // Everyone defaults to only their own projects (by name match against
  // Owner/Factory Rep/Responsible Person/product Sales Rep/Activities
  // Updates Who fields, see projectMatchesName in app.js) plus the
  // Unassigned bucket, which always stays visible to everyone. The Who
  // filter (projectVisibilityWho, see renderProjectWhoFilter) lets them
  // add specific colleagues' projects too within the same session,
  // without changing what a fresh login defaults back to.
  const visibleProjects = projects.filter(isProjectCurrentlyVisible);
  const openId = openProjectId();
  projStatusSearch = document.getElementById('projectSearchInput').value;   // one search box for every view
  syncProjectToolbar(visibleProjects, openId);
  if(visibleProjects.length === 0 && !openId){
    if(dashboardContainer) dashboardContainer.innerHTML = '';
    container.innerHTML = '<div class="overview-empty">No projects yet — click "+ New Project" above to start one</div>';
    return;
  }

  // Excel-style per-column value filters (see the "▾" button on every
  // sortable header) — a column only shows up here once at least one of
  // its values has been unchecked; an absent key means "show everything"
  // for that column, same idea as the old "All statuses"-style dropdowns
  // this replaced.
  const matchesColumnFilters = p => Object.entries(projectColumnFilters).every(([key, allowed]) => {
    const accessor = PROJECT_FILTER_ACCESSORS[key];
    return accessor ? allowed.has(accessor(p)) : true;
  });
  const matchesPicks = p => ['priority', 'category'].every(k => !projColFilters.has(k) || projColFilters.get(k).has(PROJ_COL_VALUE[k](p)));
  const sorted = openId ? projects.filter(p => p.id === openId)
    : projView !== 'table' ? []
    : visibleProjects.filter(p => projInTab(p, projStatusTab) && projectMatchesStatusSearch(p) && matchesPicks(p) && matchesColumnFilters(p)).sort(compareProjects);

  // Dashboard summary always reflects ALL *visible* projects (not the
  // search filter) — searching narrows the table below, not the overview
  // stats above it.
  const allProductsGlobal = visibleProjects.flatMap(pr => pr.products || []);
  const productsByStage = PROJECT_STAGES
    .map(stage => ({ label: stage, count: allProductsGlobal.filter(x => x.stage === stage).length }))
    .filter(g => g.count > 0);
  const projectsByStatus = PROJECT_STATUSES
    .map(status => ({ label: status, count: visibleProjects.filter(pr => (pr.status || PROJECT_STATUSES[0]) === status && projectMatchesCategoryFilter(pr)).length }))
    .filter(g => g.count > 0);
  // Workload-by-person overview -- how many projects each Responsible
  // Person (PD) currently has, plus a highlighted group for projects with
  // no PD set at all so gaps are easy to spot. Grouped from the raw
  // responsiblePerson value (key) separately from its display label,
  // since the empty-string key needs to round-trip through the column
  // filter click below exactly the way PROJECT_FILTER_ACCESSORS.
  // responsiblePerson already treats "no PD" elsewhere in this file.
  const responsibleCounts = new Map();
  const responsibleByStatus = new Map();
  visibleProjects
    .filter(p => !responsibleStatusFilters.size || responsibleStatusFilters.has(p.status || PROJECT_STATUSES[0]))
    .forEach(p => {
      // Matches PROJECT_FILTER_ACCESSORS.responsiblePerson exactly (no
      // trim) so a click-to-filter here lands on the same set of projects
      // the column filter itself would show.
      const key = PROJECT_FILTER_ACCESSORS.responsiblePerson(p);
      responsibleCounts.set(key, (responsibleCounts.get(key) || 0) + 1);
      const st = p.status || PROJECT_STATUSES[0];   // per-status counts, for the coloured segments of the bar
      const per = responsibleByStatus.get(key) || {};
      per[st] = (per[st] || 0) + 1;
      responsibleByStatus.set(key, per);
    });
  const projectsByResponsible = Array.from(responsibleCounts.entries())
    .map(([key, count]) => ({ key, label: key || '(Not assigned)', count, byStatus: responsibleByStatus.get(key) || {} }))
    .sort((a, b) => {
      if((a.key === '') !== (b.key === '')) return a.key === '' ? -1 : 1;
      return b.count - a.count || a.label.localeCompare(b.label);
    });
  if(dashboardContainer && (openId || projView === 'table')) dashboardContainer.innerHTML = '';
  else if(dashboardContainer){
    projectsByStatusViewMode = projView === 'list' ? 'list' : 'grid';
    if(!projectsByStatusMonth) projectsByStatusMonth = projectsByStatusSharedStartMonth || bangkokMonthStr();
    dashboardContainer.innerHTML = projView === 'timeline' ? '<div class="dash-card" id="projectGanttChart"></div>' : projView === 'people' ? `
      <div class="dash-card">
        <div class="dash-card-title">
          <span>Projects by Responsible Person (PD)</span>
        </div>
        <div class="pd-card-body">
          ${pdWorkloadStatusPanelHtml()}
          <div class="pd-card-bars">${renderResponsibleBarList(projectsByResponsible)}</div>
        </div>
      </div>` : `
      <div class="dash-card">
        ${projView === 'grid' ? projPriorityPhotosHtml(visibleProjects.filter(p => projectMatchesCategoryFilter(p))) : ''}
        ${projectsByStatusViewMode === 'list' ? `
          <div class="proj-mu-tools">
            <button type="button" class="btn proj-exit-full" data-role="proj-exit-full" title="Back to the normal size (Esc)">${icon('chevron-left', 14)} Exit</button>
            <span class="proj-full-search">${projSearchBoxHtml()}</span>
            ${(() => {
              const list = visibleProjects.filter(pr => projectMatchesCategoryFilter(pr, true)), missing = list.filter(projMissingThisMonth).length, done = list.length - missing;
              const month = formatMonthYear(bangkokMonthStr());
              return `<button type="button" class="btn proj-mu-progress${projMuOnlyMissing ? ' active' : ''}" data-role="proj-mu-missing" aria-pressed="${projMuOnlyMissing}" title="${escapeHtml(month)}: ${done} of ${list.length} projects updated. ${projMuOnlyMissing ? 'Press to show every project again.' : 'Press to show only those without an update.'}">
                <span class="proj-mu-bar"><span style="width:${list.length ? Math.round(done / list.length * 100) : 0}%"></span></span>${missing || projMuOnlyMissing ? `${missing} not updated` : 'All updated'}</button>`;
            })()}
            <select class="proj-pick" id="projMuGoTo" aria-label="Go to a part of the table">
              <option value="">Go to&hellip;</option>
              ${projMuAllCols ? '<option value="details">Project details</option>' : ''}
              ${monthsBackFrom(bangkokMonthStr(), 24).filter(m => !projectsByStatusHiddenMonths.has(m)).map(m => `<option value="${m}">${escapeHtml(formatMonthYear(m))}</option>`).join('')}
            </select>
            <span class="proj-tools-gap"></span>
            <div class="proj-views" role="group" aria-label="Columns">
              <button type="button" data-proj-cols="all" aria-pressed="${projMuAllCols}">All columns</button>
              <button type="button" data-proj-cols="months" aria-pressed="${!projMuAllCols}">Months only</button>
            </div>
            <div class="proj-menu proj-menu-right${projOpenMenu === 'projViewMenu' ? ' open' : ''}" id="projViewMenu">
              <button type="button" class="btn" data-proj-menu title="More" aria-expanded="${projOpenMenu === 'projViewMenu'}" aria-haspopup="true">${icon('ellipsis', 14)} More</button>
              <div class="proj-menu-panel" role="group" aria-label="More">
                <div class="proj-menu-group"><span>Table size</span>
                  <div class="proj-menu-line"><span class="proj-zoom" title="Or hold Ctrl and turn the mouse wheel over the table">
                    <button type="button" data-role="proj-zoom-out" title="Zoom out">&minus;</button>
                    <button type="button" data-role="proj-zoom-reset" class="proj-zoom-pct" title="Back to 100%">${Math.round(projListZoom * 100)}%</button>
                    <button type="button" data-role="proj-zoom-in" title="Zoom in">+</button>
                    <button type="button" data-role="proj-zoom-fit" title="Shrink the table so all its columns fit the screen width">Fit width</button>
                  </span></div>
                  <button type="button" class="proj-menu-item" data-role="proj-expand" title="${projListFull ? 'Back to the normal size (Esc)' : 'Fill the whole app window'}">${projListFull ? ICON_PROJ_COLLAPSE : ICON_PROJ_EXPAND}</button>
                </div>
                <div class="proj-menu-group"><span id="projReviewCount">${escapeHtml(projReviewCountText())}</span>
                  <button type="button" class="proj-menu-item" data-role="proj-review-clear" ${projReviewedList().length ? '' : 'disabled'} title="Untick the Reviewed box of every project in this list">${icon('x', 14)} Clear all ticks</button>
                </div>
                ${isCurrentUserAdmin() ? `<div class="proj-menu-group"><span>Month columns, for everyone</span>
                  ${projectsByStatusMonthColumnCount < PROJ_MU_MAX_MONTH_COLUMNS ? `<button type="button" class="proj-menu-item" data-role="add-proj-mu-month-column">${icon('plus', 14)} Add month column</button>` : ''}
                  ${projectsByStatusHiddenMonths.size ? `<button type="button" class="proj-menu-item" data-role="show-hidden-proj-mu-months">${icon('eye', 14)} Show removed columns (${projectsByStatusHiddenMonths.size})</button>` : ''}
                </div>` : ''}
                ${projMuAllCols ? '<p class="proj-menu-note">Double-click a cell to edit it. Your password is asked to confirm.</p>' : ''}
              </div>
            </div>
            <button type="button" class="btn" id="btnExportProjectsStatusExcel" title="Download the projects of this tab as an Excel file">${icon('download', 14)} Export Excel</button>
          </div>
          <div class="proj-mu-hscroll" tabindex="0" role="group" aria-label="Projects table. Arrow keys move between cells, Enter edits"><div class="proj-mu-hscroll-inner" style="min-width:${projMuListMinWidth()};">
          <div class="proj-gallery-list-header proj-xl-header" style="grid-template-columns:${escapeHtml(projMuListGridColumns())};">
            ${projXlCols().map(c => `<span class="pl-head${c.sticky ? ' pl-sticky pl-sticky-' + c.sticky : ''}"><span class="pl-head-label">${c.label}</span>${c.key ? `<button type="button" class="pl-filter-btn${projColFilters.has(c.key) || (c.key === 'category' && projCatOrderCustom) ? ' active' : ''}" data-proj-col="${c.key}" title="Filter / order this column">&#9662;</button>` : ''}</span>`).join('')}
            ${projMuMonths(projectsByStatusMonth).map(m => `
              <span class="proj-mu-cell-header" data-month="${escapeHtml(m)}">
                <span class="proj-mu-cell-header-main">
                  <span>${escapeHtml(formatMonthYear(m))}</span>
                  <button type="button" class="proj-mu-expand-all" data-role="proj-mu-expand-column" data-month="${escapeHtml(m)}">${projMuExpandedMonths.has(m) ? 'Collapse all' : 'Expand all'}</button>
                </span>
                ${isCurrentUserAdmin() ? `<button type="button" class="icon-btn" data-role="hide-proj-mu-month" data-month="${escapeHtml(m)}" title="Remove this column (hides it for everyone; no data is deleted)">${icon('x', 11)}</button>` : ''}
              </span>
            `).join('')}
          </div>
          ${renderStatusBarList(projectsByStatus, projectsByStatusViewMode, projectsByStatusMonth)}
          </div></div>
          <div class="proj-mu-scrollbar-proxy" id="projMuScrollbarProxy" title="Drag to scroll the table sideways"><div id="projMuScrollbarProxyInner"></div></div>
        ` : renderStatusBarList(projectsByStatus, projectsByStatusViewMode, projectsByStatusMonth)}
      </div>
    `;
    renderProjectGanttChart();
    wireProjectsByStatusCardClicks(dashboardContainer);
    wireProjMuScrollbar(dashboardContainer);
    wireProjColResize();
    const exportBtn = dashboardContainer.querySelector('#btnExportProjectsStatusExcel');
    placeProjListTools();
    // Export Excel: the same rows, in the same order and numbering, as the table on the page
    exportBtn?.addEventListener('click', () => {
      let no = 0;
      const exportList = projects.filter(p => isProjectCurrentlyVisible(p) && projectMatchesCategoryFilter(p));
      // every month that has a Summary for any exported project, newest first, with no gaps between the newest and the oldest
      const withData = [...new Set(exportList.flatMap(p => (p.monthlySummaries || []).map(ms => migrateMonthlySummary(ms).month)))]
        .filter(m => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
      const months = withData.length ? monthsBackFrom(withData[0], monthsBetween(withData[withData.length - 1], withData[0]) + 1) : projMuMonths(projectsByStatusMonth);
      const headers = [...PROJ_XL_COLS.map(c => c.label), ...months.map(m => `Summary of ${formatDocMonth(m)} (${m.slice(5, 7)})`)];
      const widths = [...PROJ_XL_COLS.map(c => Math.max(6, Math.round(c.w / 7.2))), ...months.map(() => 48)];
      const groups = projectsByCategoryThenStatus(exportList).map(c => ({
        label: `${c.heading} (${c.count})`,
        rows: c.statusGroups.flatMap(g => g.list).map(p => ({
          image: p.image || '',
          reviewed: !!p.reviewed,
          // photos attached to each month's update (images only), keyed by the column they belong to
          monthPhotos: Object.fromEntries([
            ...[['Idea Image', projImgs(p, 'ideaImages')], ['Product Image', projImgs(p, 'productImages')]].map(([label, imgs]) => [PROJ_XL_COLS.findIndex(c => c.label === label), imgs.filter(i => typeof i === 'string' && i.startsWith('data:image'))]),
            ...months.map((m, i) => [PROJ_XL_COLS.length + i, (projectMonthUpdateInfo(p, m)?.photos || [])
            .filter(a => a && typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:image')).map(a => a.dataUrl)])]),
          cells: [
            String(++no).padStart(2, '0'), p.projectCode || '', p.name || 'Untitled project', p.reviewed ? '\u2713' : '', p.status || PROJECT_STATUSES[0], PROJECT_PRIORITIES.find(x => x.key === p.priority)?.label || '', '', '', p.initiatedBy || '', p.customerName || '', p.destinationCountry || '',
            projectCategoryOf(p).label, p.ownerSalesRep || '', p.responsiblePerson || 'Unassigned PD', formatXlDate(p.requestDate), COOKED_LABELS[p.cookedStatus]?.symbol || '',
            p.factoryName || '', p.overview || '',
            ...months.map(m => projectMonthUpdateInfo(p, m)?.text || '')
          ]
        }))
      }));
      const stamp = new Date().toISOString().slice(0, 10);
      exportProjectsStatusTableToExcel({ title: `Projects by Status — ${formatDocMonth(projectsByStatusMonth)}`, headers, widths, groups, fileName: `Projects by Status ${stamp}` });
    });
  }

  if(!openId && projView !== 'table'){
    if(dashboardContainer) wireShowAllProjects(dashboardContainer);
    container.innerHTML = '';
    activeProjScrollbarProxySync = null;
    return;
  }
  if(sorted.length === 0){
    const q = document.getElementById('projectSearchInput').value.trim();
    const hasColumnFilters = Object.keys(projectColumnFilters).length > 0 || projColFilters.has('priority') || projColFilters.has('category') || projStatusTab !== 'All';
    // Zero matches means the table (and with it, every column's own "▾"
    // filter button, the only other place a filter can be cleared from)
    // doesn't render at all -- with no active filters left visible
    // anywhere, there was no way back to a non-empty view short of
    // reloading the page. A blanket "Clear filters" right here covers
    // both filter kinds (column filters and the search box) at once.
    container.innerHTML = noProjectsHtml(q || hasColumnFilters);
    wireShowAllProjects(container);
    return;
  }

  // Empty-value marker for the overview table — a plain blank cell reads as
  // "nothing to report", but a project missing Customer/Destination/etc. is
  // usually a data gap that needs following up on, so it's flagged in
  // --danger red instead of just left blank.
  const missingCell = v => v ? escapeHtml(v) : '<span class="proj-missing" title="Missing">—</span>';

  container.innerHTML = `
    ${openId ? `<nav class="proj-crumbs" aria-label="Breadcrumb"><button type="button" id="btnBackToProjects">${icon('chevron-left', 14)} Projects</button><span>/</span><span>${escapeHtml(sorted[0].projectCode || projectNameParts(sorted[0]).product)}</span></nav>` : ''}
    <div class="proj-table-scroll">
    <table class="proj-overview-table${projCompact ? ' compact' : ''}">
      <thead${openId ? ' hidden' : ''}>
        <tr>
          ${sortableProjectHeader('Priority', 'priority')}
          <th data-col="photo"><span class="visually-hidden">Photo</span></th>
          ${sortableProjectHeader('Project', 'name')}
          ${sortableProjectHeader('Status', 'status')}
          ${sortableProjectHeader('Customer', 'customerName')}
          ${sortableProjectHeader('Destination', 'destinationCountry')}
          ${sortableProjectHeader('PD', 'responsiblePerson')}
          ${sortableProjectHeader('Owner', 'ownerSalesRep')}
          ${sortableProjectHeader('Factory', 'factoryName')}
          ${sortableProjectHeader('Factory Rep', 'factorySalesRep')}
          ${sortableProjectHeader('Requested', 'requestDate')}
          <th data-col="requirements">Reqs</th>
          ${sortableProjectHeader('Products', 'productCount')}
          <th class="proj-actions-cell"></th>
        </tr>
      </thead>
      ${sorted.map(p => {
        const isEditing = p.id === projectEditingId;
        const isExpanded = !!openId;
        const ro = isEditing ? '' : 'readonly';
        const usedRecipeIds = new Set(p.products.map(prod => prod.recipeId));
        const availableRecipes = recipes.filter(r => !usedRecipeIds.has(r.id));
        const activity = [];
        if(p.createdBy) activity.push(`Created by ${escapeHtml(p.createdBy)}${p.createdAt ? ' · ' + escapeHtml(formatActivityDateTime(p.createdAt)) : ''}`);
        if(p.updatedBy && p.updatedAt !== p.createdAt) activity.push(`Last edited by ${escapeHtml(p.updatedBy)}${p.updatedAt ? ' · ' + escapeHtml(formatActivityDateTime(p.updatedAt)) : ''}`);

        // Same edit/view split as the project header above — read-only
        // means read-only, so Sales Rep and Stage show as plain text here
        // too instead of an always-live input/select a viewer could
        // accidentally change without ever clicking Edit.
        const rows = p.products.map(prod => {
          const r = recipes.find(x => x.id === prod.recipeId);
          const label = r
            ? `${escapeHtml(recipeDisplayLabel(r))}${fullCode(r) ? ' · ' + escapeHtml(fullCode(r)) : ''}`
            : '<span style="color:var(--danger);">Recipe not found (deleted?)</span>';
          // Clicking the product name jumps straight to its recipe -- only
          // when the recipe still exists (a deleted recipe's row has
          // nothing to link to, same "Recipe not found" case `label` above
          // already handles as plain unstyled text).
          const nameCell = r
            ? `<td class="proj-product-link" data-recipe-id="${escapeHtml(r.id)}" title="Open this recipe">${label}</td>`
            : `<td>${label}</td>`;
          if(!isEditing){
            return `
              <tr data-product-id="${escapeHtml(prod.id)}">
                ${nameCell}
                <td>${escapeHtml(prod.salesRep) || EMPTY}</td>
                <td>${escapeHtml(prod.stage || PROJECT_STAGES[0])}</td>
                <td style="font-size:12px;color:var(--text-dim);white-space:nowrap;">${escapeHtml(formatActivityDateTime(prod.updatedAt) || '')}</td>
                <td style="white-space:nowrap;">
                  <button class="icon-btn" title="Progress log" data-role="open-log">${icon('clock')}</button>
                </td>
              </tr>
            `;
          }
          return `
            <tr data-product-id="${escapeHtml(prod.id)}">
              ${nameCell}
              <td><input type="text" class="proj-product-rep" list="salesRepDatalist" value="${escapeHtml(prod.salesRep)}" placeholder="Sales rep"></td>
              <td>
                <select class="proj-select proj-product-stage">
                  ${PROJECT_STAGES.map(s => `<option value="${escapeHtml(s)}" ${s === prod.stage ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                </select>
              </td>
              <td style="font-size:12px;color:var(--text-dim);white-space:nowrap;">${escapeHtml(formatActivityDateTime(prod.updatedAt) || '')}</td>
              <td style="white-space:nowrap;">
                <button class="icon-btn" title="Progress log" data-role="open-log">${icon('clock')}</button>
                <button class="icon-btn" title="Remove product" data-role="remove-product">${icon('x')}</button>
              </td>
            </tr>
          `;
        }).join('');

        const productCount = p.products.length;
        const req = getRequirements(p);

        // Append-only activity timeline (Plan / Action Taken / Next Action
        // per entry) — separate from the per-product progress log, since
        // this is a project-level summary meant for handing straight to a
        // supervisor, not tied to any one product's pipeline stage. An
        // entry with no Action Taken yet reads as "Planned" (see
        // monthlyUpdateStatus) — normally one auto-created by a previous
        // entry's "Create as Plan automatically" checkbox.
        const rawUpdates = p.monthlyUpdates || [];
        const migratedUpdates = rawUpdates.map(migrateMonthlyUpdate);
        const todayStr = new Date().toISOString().slice(0, 10);
        const monthlyUpdatesHtml = migratedUpdates.length
          ? [...migratedUpdates].sort((a,b) => (b.date||'').localeCompare(a.date||'') || (b.createdAt||0) - (a.createdAt||0)).map((mu, idx, sorted) => {
              if(isEditing && mu.id === monthlyUpdateEditingId){
                return `
                  <div class="mu-entry" data-update-id="${escapeHtml(mu.id)}">
                    <div class="mu-entry-marker"></div>
                    <div class="mu-entry-body">
                      <div class="proj-monthly-add">
                        <div class="mu-plan-box">
                          <div class="mu-plan-box-title">Plan</div>
                          <div class="field">
                            <label>When</label>
                            <div class="mu-when-group">
                              <input type="date" class="proj-mu-edit-date" value="${escapeHtml(mu.date || '')}">
                              <input type="time" class="proj-mu-edit-time" value="${escapeHtml(mu.time || '')}">
                            </div>
                          </div>
                          <div class="field">
                            <label>Person</label>
                            <input type="text" class="proj-mu-edit-who" list="salesRepDatalist" placeholder="e.g. Yano" value="${escapeHtml(mu.planWho || '')}">
                          </div>
                          <div class="field">
                            <label>Activity</label>
                            <div class="mu-field-with-translate" style="width:auto;">
                              <textarea class="proj-mu-edit-plan" placeholder="Activity">${escapeHtml(mu.plan || '')}</textarea>
                              <button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>
                            </div>
                          </div>
                          <div class="field">
                            <label>With</label>
                            <input type="text" class="proj-mu-edit-with" list="salesRepDatalist" placeholder="e.g. Tanaka-san" value="${escapeHtml(mu.planWith || '')}">
                          </div>
                          <div class="field">
                            <label>Location / Channel</label>
                            <input type="text" class="proj-mu-edit-where" list="customerDatalist" placeholder="e.g. UMIOS Office" value="${escapeHtml(mu.planWhere || '')}">
                            <select class="proj-select proj-mu-edit-where-location" style="display:none;margin-top:6px;"></select>
                          </div>
                          <div class="field" style="margin-bottom:0;">
                            <label>PD</label>
                            <input type="text" class="proj-mu-edit-owner" list="salesRepDatalist" placeholder="e.g. Yano" value="${escapeHtml(mu.planOwner || p.responsiblePerson || '')}">
                          </div>
                        </div>
                        <div class="mu-plan-box">
                          <div class="mu-plan-box-title">Action Taken</div>
                          <div class="field">
                            <label>Action Taken</label>
                            <div class="mu-field-with-translate" style="width:auto;">
                              <textarea class="proj-mu-edit-action" placeholder="Action Taken">${escapeHtml(mu.actionTaken || '')}</textarea>
                              <button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>
                            </div>
                          </div>
                          <div class="field" style="margin-bottom:0;">
                            <label>Completed Date (optional)</label>
                            <input type="date" class="proj-mu-edit-completed-date" value="${escapeHtml(mu.completedDate || '')}" title="Completed date — defaults to today once Action Taken is filled in, edit if it was actually finished on a different day">
                          </div>
                        </div>
                        <div class="mu-plan-box">
                          <div class="mu-plan-box-title">Next Action</div>
                          <div class="field">
                            <label>When</label>
                            <div class="mu-when-group">
                              <input type="date" class="proj-mu-edit-nextaction-due" value="${escapeHtml(mu.nextActionDue || '')}" title="Next Action due date">
                              <input type="time" class="proj-mu-edit-nextaction-time" value="${escapeHtml(mu.nextActionTime || '')}">
                            </div>
                          </div>
                          <div class="field">
                            <label>Person</label>
                            <input type="text" class="proj-mu-edit-nextaction-who" list="salesRepDatalist" placeholder="e.g. Yano" value="${escapeHtml(mu.nextActionWho || '')}">
                          </div>
                          <div class="field">
                            <label>Activity</label>
                            <div class="mu-field-with-translate" style="width:auto;">
                              <textarea class="proj-mu-edit-nextaction" placeholder="Activity">${escapeHtml(mu.nextAction || '')}</textarea>
                              <button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>
                            </div>
                          </div>
                          <div class="field">
                            <label>With</label>
                            <input type="text" class="proj-mu-edit-nextaction-with" list="salesRepDatalist" placeholder="e.g. Tanaka-san" value="${escapeHtml(mu.nextActionWith || '')}">
                          </div>
                          <div class="field">
                            <label>Location / Channel</label>
                            <input type="text" class="proj-mu-edit-nextaction-where" list="customerDatalist" placeholder="e.g. UMIOS Office" value="${escapeHtml(mu.nextActionWhere || '')}">
                            <select class="proj-select proj-mu-edit-nextaction-where-location" style="display:none;margin-top:6px;"></select>
                          </div>
                          <div class="field" style="margin-bottom:0;">
                            <label>PD</label>
                            <input type="text" class="proj-mu-edit-nextaction-owner" list="salesRepDatalist" placeholder="e.g. Yano" value="${escapeHtml(mu.nextActionOwner || p.responsiblePerson || '')}">
                          </div>
                        </div>
                        <div class="field">
                          <label>Linked Recipe (optional)</label>
                          <select class="proj-select proj-mu-edit-recipe">${muRecipeOptionsHtml(mu.linkedRecipeId)}</select>
                        </div>
                        <div class="field">
                          <label>Attachments (optional)</label>
                          <div class="mu-attachments-editor">
                            <div class="mu-attachments-chiplist"></div>
                            <label class="btn btn-sm mu-attach-btn">${icon('paperclip', 14)} Attach file/photo<input type="file" class="mu-attach-input" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv" multiple style="display:none;"></label>
                          </div>
                        </div>
                        <label class="mu-autocreate-label"><input type="checkbox" class="proj-mu-edit-autocreate" ${mu.autoCreatePlan ? 'checked' : ''}> Create as Plan automatically</label>
                        <div style="display:flex;gap:8px;">
                          <button class="btn btn-sm btn-primary" data-role="save-monthly-update-edit">${icon('save')} Save</button>
                          <button class="btn btn-sm proj-action-cancel" data-role="cancel-monthly-update-edit">${icon('undo-2')} Cancel</button>
                        </div>
                      </div>
                    </div>
                  </div>
                `;
              }
              const status = monthlyUpdateStatus(mu);
              const source = mu.sourceUpdateId ? migratedUpdates.find(x => x.id === mu.sourceUpdateId) : null;
              // Full status (overdue/today/upcoming/completed/nodate) for
              // the left-border accent + badge — separate from the
              // planned/logged split above, which only drives the timeline
              // marker and the PLANNED pill.
              const taskStatus = getTaskStatus(mu, todayStr);
              const meta = TASK_STATUS_META[taskStatus];
              const nextActionSuperseded = mu.nextActionDue && migratedUpdates.some(x => x.sourceUpdateId === mu.id);
              const linkedRecipe = mu.linkedRecipeId ? recipes.find(r => r.id === mu.linkedRecipeId) : null;
              return `
              <div class="mu-entry${idx === sorted.length - 1 ? ' mu-entry-last' : ''}" data-update-id="${escapeHtml(mu.id)}">
                <div class="mu-entry-marker${status === 'planned' ? ' mu-marker-planned' : ''}"></div>
                <div class="mu-entry-body mu-status-${taskStatus}">
                  <div class="mu-entry-header">
                    <span class="mu-entry-date">${escapeHtml(formatDateLong(mu.date))} · ${status === 'logged' ? escapeHtml(formatTimeOnly(mu.createdAt)) : '<span class="mu-planned-label">Planned</span>'}</span>
                    <span class="mu-status-badge">${meta.icon} ${escapeHtml(meta.label(mu, todayStr))}</span>
                    ${isEditing ? `<button class="icon-btn" title="Edit this update" data-role="edit-monthly-update" style="float:right;">${icon('pencil')}</button><button class="icon-btn" title="Delete this update" data-role="delete-monthly-update" style="float:right;">${icon('x')}</button>` : ''}
                    <div class="mu-entry-by">${mu.createdBy ? escapeHtml(mu.createdBy) : ''}</div>
                  </div>
                  <div class="mu-card-grid"${mu.nextAction ? '' : ' style="grid-template-columns:repeat(2,1fr);"'}>
                    <div class="mu-card mu-card-clickable" data-section="plan" title="Click to update">
                      <div class="mu-card-title">${icon('file-text', 14)} PLAN${source ? ' <span class="mu-badge">AUTO-CREATED</span>' : ''}${status === 'planned' ? ' <span class="mu-status-pill">PLANNED</span>' : ''}</div>
                      ${(mu.time || mu.planWho) ? `<div class="mu-plan-detail-line">${mu.time ? `<b>When:</b> ${escapeHtml(mu.time)}` : ''}${mu.time && mu.planWho ? ' &nbsp;·&nbsp; ' : ''}${mu.planWho ? escapeHtml(mu.planWho) : ''}</div>` : ''}
                      <div class="mu-card-text" title="${escapeHtml(mu.plan)}">${mu.plan ? escapeHtml(englishOnly(mu.plan)) : '<span class="mu-empty">No plan recorded</span>'}</div>
                      ${mu.planWith ? `<div class="mu-plan-detail-line"><b>With:</b> ${escapeHtml(mu.planWith)}</div>` : ''}
                      ${mu.planWhere ? `<div class="mu-plan-detail-line"><b>@</b> ${escapeHtml(mu.planWhere)}</div>` : ''}
                      ${mu.planOwner ? `<div class="mu-plan-detail-line"><b>PD:</b> ${escapeHtml(mu.planOwner)}</div>` : ''}
                      ${source ? `<div class="mu-source-link">${icon('undo-2', 12)} From Next action · ${escapeHtml(formatDateLong(source.date))}${source.createdAt ? ', ' + escapeHtml(formatTimeOnly(source.createdAt)) : ''}</div>` : ''}
                    </div>
                    <div class="mu-card mu-card-clickable" data-section="action" title="Click to update">
                      <div class="mu-card-title">${icon('check', 14)} ACTION TAKEN</div>
                      <div class="mu-card-text" title="${escapeHtml(mu.actionTaken)}">${mu.actionTaken ? escapeHtml(englishOnly(mu.actionTaken)) : '<span class="mu-empty">Not yet taken action</span>'}</div>
                    </div>
                    ${mu.nextAction ? `
                    <div class="mu-card mu-card-clickable" data-section="nextaction" title="Click to update">
                      <div class="mu-card-title">${icon('clock', 14)} NEXT ACTION${mu.nextActionDue ? `<span class="mu-due-inline${nextActionSuperseded ? ' mu-due-superseded' : ''}">Due ${escapeHtml(formatDateLong(mu.nextActionDue))}</span>` : ''}</div>
                      ${(mu.nextActionTime || mu.nextActionWho) ? `<div class="mu-plan-detail-line">${mu.nextActionTime ? `<b>When:</b> ${escapeHtml(mu.nextActionTime)}` : ''}${mu.nextActionTime && mu.nextActionWho ? ' &nbsp;·&nbsp; ' : ''}${mu.nextActionWho ? escapeHtml(mu.nextActionWho) : ''}</div>` : ''}
                      <div class="mu-card-text" title="${escapeHtml(mu.nextAction)}">${escapeHtml(englishOnly(mu.nextAction))}</div>
                      ${mu.nextActionWith ? `<div class="mu-plan-detail-line"><b>With:</b> ${escapeHtml(mu.nextActionWith)}</div>` : ''}
                      ${mu.nextActionWhere ? `<div class="mu-plan-detail-line"><b>@</b> ${escapeHtml(mu.nextActionWhere)}</div>` : ''}
                      ${mu.nextActionOwner ? `<div class="mu-plan-detail-line"><b>PD:</b> ${escapeHtml(mu.nextActionOwner)}</div>` : ''}
                    </div>
                    ` : ''}
                  </div>
                  ${(linkedRecipe || mu.attachments.length) ? `
                  <div class="mu-entry-extras">
                    ${linkedRecipe ? `<button type="button" class="mu-recipe-link" data-role="open-mu-recipe" data-recipe-id="${escapeHtml(linkedRecipe.id)}">${icon('link', 12)} ${escapeHtml(recipeDisplayLabel(linkedRecipe))}</button>` : ''}
                    ${muAttachmentChipsHtml(mu.attachments, false)}
                  </div>
                  ` : ''}
                </div>
              </div>
            `;
            }).join('')
          : '<div class="overview-empty">No activities updates yet</div>';

        const rowPriority = PROJECT_PRIORITIES.findIndex(x => x.key === p.priority);
        const summaryRow = openId ? '' : `
          <tr class="proj-row">
            <td data-col="priority">${priorityTextHtml(p.priority) || '<span class="proj-missing" title="No priority set">—</span>'}</td>
            <td data-col="photo">${p.image ? `<img src="${escapeHtml(p.image)}" class="material-thumb" alt="">` : '<div class="material-thumb material-thumb-empty"></div>'}</td>
            <td><button type="button" class="proj-open" data-role="open-project" title="${escapeHtml(p.name || 'Untitled project')}">${escapeHtml(projectNameParts(p).product)}</button>${p.projectCode ? `<span class="proj-row-code">${escapeHtml(p.projectCode)}</span>` : ''}</td>
            <td data-col="status"><span class="proj-status"><span class="pd-status-dot" style="background:${PD_STATUS_COLORS[projStatusOf(p)] || '#b9c0cc'};"></span>${escapeHtml(projStatusOf(p))}</span></td>
            <td data-col="customerName">${missingCell(p.customerName)}</td>
            <td data-col="destinationCountry">${missingCell(p.destinationCountry)}</td>
            <td data-col="responsiblePerson">${missingCell(p.responsiblePerson)}</td>
            <td data-col="ownerSalesRep">${missingCell(p.ownerSalesRep)}</td>
            <td data-col="factoryName">${missingCell(p.factoryName)}</td>
            <td data-col="factorySalesRep">${missingCell(p.factorySalesRep)}</td>
            <td data-col="requestDate" class="proj-date">${missingCell(formatDateShort(p.requestDate))}</td>
            <td data-col="requirements">${Object.entries(req).some(([k, v]) => {
              if(k === 'cookingCondition') return v.some(g => g.method || g.steps.length);
              if(k === 'referenceImages' || k === 'recipeAttachments') return v.length > 0;
              if(k === 'certificate') return CERTIFICATE_TYPES.some(t => v[t.key]) || v.other;
              return (v || '').trim();
            }) ? icon('check', 14) : '<span class="proj-missing" title="Missing">—</span>'}</td>
            <td data-col="productCount">${productCount === 0 ? '<span class="proj-missing" title="No products yet">0</span>' : productCount}</td>
            <td class="proj-actions-cell">
              <button type="button" class="icon-btn" data-role="open-project-folder" title="${projectFolderTarget(p.folderUrl) ? 'Open this project\'s OneDrive folder' : 'No folder linked yet -- click to paste the OneDrive folder link'}">${icon('folder', 15)}</button>
            </td>
          </tr>
        `;

        // Read-only view: who and what at the top, the filled-in details in
        // short groups, and every blank gathered in one "Still missing" box
        // instead of a long column of dashes.
        const detailRowsHtml = rows => rows.map(([label, value]) => `
          <dt>${escapeHtml(label)}</dt>
          <dd>${escapeHtml(value) || EMPTY}</dd>
        `).join('');
        const flavors = p.flavors || [];
        // [label, value, the edit form's own input -- where "Still missing" puts the cursor]
        const detailGroups = [
          ['Customer', [
            ['Name', p.customerName, '.proj-customer'],
            ['Destination', p.destinationCountry, '.proj-destination']
          ]],
          ['Factory and dates', [
            ['Factory', p.factoryName, '.proj-factory'],
            ['Requested', formatDateShort(p.requestDate), '.proj-request-date'],
            ['Start date', formatDateShort(p.startDate), '.proj-start-date']
          ]],
          ['Product', [
            ['Portion weight', p.portionWeightQty ? formatPortionWeight(p) : '', '.proj-portion-qty'],
            ['Inner packing', p.innerPackQty ? formatInnerPacking(p) : '', '.proj-inner-qty'],
            ['Outer packing', p.outerPackQty ? formatOuterPacking(p) : '', '.proj-outer-qty'],
            ['MOQ', p.moqQty ? formatProjectMoq(p) : '', '.proj-moq-qty']
          ]]
        ];
        const certificateText = certificateSummaryText(req.certificate);
        const certificateMissing = !certificateText || certificateText === '-' || certificateText === '—';
        // The panel on the right: every field, and "Add" where one is still empty (it opens the form with the cursor in that field)
        const addBtn = (label, selector) => `<button type="button" class="project-add" data-role="fill-missing" data-target="${selector}" aria-label="Add ${escapeHtml(label)}">+ Add</button>`;
        const addFile = (label, key) => `<label class="project-add" title="One file: a PDF under 700 KB, or a photo">+ Add file<input type="file" class="project-doc-slot-input" data-doc-slot="${key}" data-attach-noted="1" accept=".pdf,image/*" aria-label="Add ${label}"></label>`;
        const sideGroups = [
          ...detailGroups.map(([title, fields]) => [title, [
            ...(title === 'Product' ? [['Product', p.products.length ? `${p.products.length} linked` : '', addBtn('Product', '.add-product-select')]] : []),
            ...fields.map(([label, value, selector]) => [label, value, addBtn(label, selector)])
          ]]),
          ['Documents', [
            ['Quotation', p.quotationAttachment ? 'Attached' : '', addFile('Quotation', 'quotationAttachment')],
            ['Specification', p.specAttachment ? 'Attached' : '', addFile('Specification', 'specAttachment')],
            ['Certificate', certificateMissing ? '' : certificateText, addBtn('Certificate', '.proj-certificate-field input')]
          ]]
        ];
        // the target date and the three people are in the boxes above the page, so they are counted here
        const missingCount = sideGroups.reduce((n, [, rows]) => n + rows.filter(([, value]) => !value).length, 0)
          + (p.isUnassignedBucket ? 0 : [p.targetEndDate, p.responsiblePerson, p.ownerSalesRep, p.factorySalesRep].filter(v => !v).length);
        const detailGroupsHtml = sideGroups.map(([title, rows]) => `
            <section class="project-detail-group${rows.some(([, value]) => value) ? '' : ' none-filled'}">
              <h3>${title}</h3>
              <dl>${rows.map(([label, value, add]) => `<div${value ? '' : ' class="not-filled"'}><dt>${escapeHtml(label)}</dt><dd>${value ? escapeHtml(value) : add}</dd></div>`).join('')}</dl>
            </section>`).join('');
        const formatFlavorPrice = (f, price) => price ? `${escapeHtml(price)} ${escapeHtml(f.priceCurrency || 'THB')} / ${escapeHtml(f.priceUnit || 'kg')}` : '—';
        const readOnlyFlavorsHtml = flavors.length ? `
          <div class="flavor-table-scroll">
          <table class="flavor-table">
            <thead><tr><th>Product</th><th>Sample Qty</th><th>Sample Request Date</th><th>Target Price</th><th>Actual Price</th><th>Formula / Reference No.</th><th>Note</th></tr></thead>
            <tbody>${flavors.map(f => `
              <tr>
                <td>${escapeHtml(f.name || 'Untitled product')}</td>
                <td>${f.sampleQty ? `${escapeHtml(f.sampleQty)}${f.sampleQtyUnit ? ' ' + escapeHtml(f.sampleQtyUnit) : ''}` : EMPTY}</td>
                <td>${escapeHtml(formatDateShort(f.sampleRequestDate) || '—')}</td>
                <td>${formatFlavorPrice(f, f.targetPrice)}</td>
                <td>${formatFlavorPrice(f, f.actualPrice)}</td>
                <td>${escapeHtml(f.formulaRefCode) || EMPTY}</td>
                <td>${escapeHtml(f.note) || EMPTY}</td>
              </tr>
            `).join('')}</tbody>
          </table>
          </div>
        ` : '<div class="overview-empty">No products yet</div>';
        const allAttachments = allProjectAttachments(p);
        const readOnlyRequirementsHtml = `
          <div class="requirements-box">
            <div class="requirements-box-title">Requirements</div>
            ${projRefImagesHtml(req.referenceImages, false)}
            <div class="material-detail-notes-label">Product</div>
            ${readOnlyFlavorsHtml}
            ${(req.storageCondition || req.shelfLife) ? `
              <dl class="material-detail-list">${detailRowsHtml([
                ['Storage Condition', req.storageCondition],
                ['Shelf Life (from production date)', req.shelfLife]
              ])}</dl>
            ` : ''}
            ${req.composition ? `<div class="material-detail-notes-label">Composition</div><div class="material-detail-notes">${escapeHtml(req.composition)}</div>` : ''}
            ${(req.recipe || req.recipeAttachments.length) ? `
              <div class="material-detail-notes-label">Recipe</div>
              ${req.recipe ? `<div class="material-detail-notes">${escapeHtml(req.recipe)}</div>` : ''}
              ${req.recipeAttachments.length ? `<div class="mu-entry-extras" style="margin-top:6px;">${muAttachmentChipsHtml(req.recipeAttachments, false)}</div>` : ''}
            ` : ''}
            ${req.cookingCondition.some(g => g.method || g.steps.length) ? `
              <div class="material-detail-notes-label">Cooking Guidelines</div>
              ${req.cookingCondition.filter(g => g.method || g.steps.length).map(g => `
                <div style="margin-bottom:8px;">
                  ${g.method ? `<div style="font-size:12px;font-weight:600;margin-bottom:2px;">${escapeHtml(g.method)}</div>` : ''}
                  ${g.steps.length ? `<ol class="cooking-steps-list">${g.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` : ''}
                </div>
              `).join('')}
            ` : ''}
            ${req.packagingCondition ? `<div class="material-detail-notes-label">Packaging condition</div><div class="material-detail-notes">${escapeHtml(req.packagingCondition)}</div>` : ''}
            ${req.note ? `<div class="material-detail-notes-label">Note</div><div class="material-detail-notes">${escapeHtml(req.note)}</div>` : ''}
            ${certificateMissing ? '' : `<dl class="material-detail-list requirements-box-divider">${detailRowsHtml([['Certificate', certificateText]])}</dl>`}
          </div>
        `;
        const productsTableHtml = p.products.length ? `
              <div class="material-detail-notes-label">Linked recipes</div>
              <table class="proj-products">
                <thead><tr><th>Product</th><th>Sales Rep</th><th>Stage</th><th>Last Update</th><th></th></tr></thead>
                <tbody>${rows}</tbody>
              </table>` : '';
        const nameParts = projectNameParts(p);
        const priorityIndex = PROJECT_PRIORITIES.findIndex(x => x.key === p.priority);
        const docSlotsHtml = [['quotationAttachment', 'Quotation'], ['specAttachment', 'Specification']]
          .filter(([key]) => p[key]).map(([key, label]) => projectDocSlotHtml(p[key], key, label)).join('');
        const activitiesHtml = `
          <div class="field" style="margin-bottom:0;margin-top:20px;" id="activities-updates-${escapeHtml(p.id)}">
            <label>Activities</label>
            <div class="mu-timeline proj-monthly-list">${monthlyUpdatesHtml}</div>
          </div>`;
        const readOnlyDetailView = `
          <div class="project-detail-view">
            <div class="project-detail-photo">
              ${p.image ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name || 'Project photo')}">` : '<div class="project-detail-photo-empty"></div>'}
            </div>
            <div class="project-detail-info">
              ${projectCodeHtml(p)}
              <div class="project-detail-title">${escapeHtml(nameParts.product)}</div>
              <div class="project-detail-pills">${statusPillHtml(p.status)}${priorityIndex >= 0 ? `<span class="project-prio-pill prio-${p.priority}">${escapeHtml(PROJECT_PRIORITIES[priorityIndex].label)}</span>` : ''}</div>
            </div>
            <div class="project-detail-actions">
              <button class="btn btn-primary" data-role="edit-project">${icon('pencil')} Edit</button>
              ${projectMoreHtml(`
                <button type="button" class="row-menu-item" data-role="open-project-folder" title="${projectFolderTarget(p.folderUrl) ? 'Open this project\'s OneDrive folder' : 'No folder linked yet -- click to paste the OneDrive folder link'}">${icon('folder')} Folder</button>
                <button type="button" class="row-menu-item" data-role="print-project">${icon('printer')} Print</button>
                <button type="button" class="row-menu-item" data-role="copy-project-link">${icon('link')} Copy link</button>
                ${p.isUnassignedBucket ? '' : `<div class="row-menu-sep"></div><button type="button" class="row-menu-item danger" data-role="delete-project">${icon('trash-2')} Delete</button>`}
              `)}
            </div>
          </div>
          ${p.isUnassignedBucket ? '' : devStageBarHtml(p) + projectSummaryHtml(p, addBtn)}
          <div class="project-detail-columns">
            <div class="project-detail-main">
              ${monthlyUpdatesSectionHtml(p, false)}
              ${activitiesHtml}
              ${docSlotsHtml ? `<div class="project-doc-slots">${docSlotsHtml}</div>` : ''}
              ${readOnlyRequirementsHtml}
              ${allAttachments.length ? `
              <div class="material-detail-notes-label">Attachments (${allAttachments.length})</div>
              <div class="project-all-attachments mu-entry-extras" style="margin-top:0;">${muAttachmentChipsHtml(allAttachments, false)}</div>
              ` : ''}
              ${productsTableHtml}
            </div>
            <aside class="project-detail-side" aria-label="Project details">
              ${missingCount ? `<p class="project-side-note">${missingCount} detail${missingCount === 1 ? '' : 's'} still empty</p>` : ''}
              ${detailGroupsHtml}
              ${activity.length ? `<p class="project-side-meta">${activity.join('<br>')}</p>` : ''}
            </aside>
          </div>
        `;

        const detailRow = isExpanded ? `
          <tr class="proj-detail-row">
            <td colspan="${projectDetailColspan()}"><div class="proj-detail-inner">
              ${isEditing ? `
              <div class="proj-edit-toolbar">
                <button class="btn btn-primary btn-sm" data-role="save-project">${icon('save')} Save</button>
                <button class="btn btn-sm proj-action-duplicate" data-role="duplicate-project">${icon('copy')} Duplicate</button>
                <button class="btn btn-sm proj-action-cancel" data-role="cancel-project">${icon('undo-2')} Cancel</button>
              </div>
              <div class="requirements-box" style="margin-top:0;">
                <div class="requirements-box-title">Project Information</div>
                <div class="project-header-grid">
                  <div class="field" style="margin-bottom:0;">
                    <label>Project Name</label>
                    <input type="text" class="proj-name" ${ro} value="${escapeHtml(p.name)}" placeholder="e.g. Sunrise Foods Q3 Launch">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Photo (optional)</label>
                    ${isEditing ? `<input type="file" class="proj-image-input" accept="image/*">` : ''}
                    <div style="display:flex;align-items:center;gap:10px;margin-top:6px;">
                      <img class="proj-image-preview" src="${p.image ? escapeHtml(p.image) : ''}" style="${p.image ? '' : 'display:none;'}width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">
                      ${isEditing ? `<button type="button" class="btn btn-sm proj-image-remove" style="${p.image ? '' : 'display:none;'}">Remove photo</button>` : ''}
                    </div>
                  </div>
                  ${projExtraImagesHtml({ ideaImages: projImgs(p, 'ideaImages'), productImages: projImgs(p, 'productImages') }, isEditing)}
                  <div class="field" style="margin-bottom:0;">
                    <label>Status</label>
                    <select class="proj-select proj-status" ${isEditing ? '' : 'disabled'}>
                      ${PROJECT_STATUSES.map(s => `<option value="${escapeHtml(s)}" ${s === (p.status || PROJECT_STATUSES[0]) ? 'selected' : ''}>${escapeHtml(PROJECT_STATUS_LABELS[s])}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Request Date</label>
                    <input type="date" class="proj-request-date" ${ro} value="${escapeHtml(p.requestDate || '')}">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Start Date</label>
                    <input type="date" class="proj-start-date" ${ro} value="${escapeHtml(p.startDate || '')}">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Target / End Date</label>
                    <input type="date" class="proj-target-end-date" ${ro} value="${escapeHtml(p.targetEndDate || '')}">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Customer Name</label>
                    <input type="text" class="proj-customer" list="customerDatalist" ${ro} value="${escapeHtml(p.customerName)}" placeholder="e.g. ABC Trading Co.">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Destination Country</label>
                    <input type="text" class="proj-destination" list="destinationDatalist" ${ro} value="${escapeHtml(p.destinationCountry)}" placeholder="e.g. Japan">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Project Owner</label>
                    <input type="text" class="proj-owner" list="salesRepDatalist" ${ro} value="${escapeHtml(p.ownerSalesRep)}" placeholder="e.g. Somchai">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Factory Sales Rep</label>
                    <input type="text" class="proj-factory-rep" list="salesRepDatalist" ${ro} value="${escapeHtml(p.factorySalesRep)}" placeholder="e.g. Preecha">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Responsible Person (PD)</label>
                    <input type="text" class="proj-responsible" list="salesRepDatalist" ${ro} value="${escapeHtml(p.responsiblePerson)}" placeholder="e.g. Kanya">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Factory</label>
                    <input type="text" class="proj-factory" list="customerDatalist" ${ro} value="${escapeHtml(p.factoryName)}" placeholder="e.g. Rayong Plant 2">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Project folder (OneDrive)</label>
                    <input type="text" class="proj-folder-url" ${ro} value="${escapeHtml(p.folderUrl || '')}" placeholder="Paste the link of the project folder in OneDrive (https://…)">
                    <div style="font-size:12px;color:var(--text-dim);margin-top:3px;">The Folder button opens this link in a new tab, for everyone. Use a link from the browser's address bar or a share link.</div>
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Initiated by</label>
                    <input type="text" class="proj-initiated-by" list="initiatedByDatalist" ${ro} value="${escapeHtml(p.initiatedBy || '')}" placeholder="Pick a company abbreviation, e.g. UHQ">
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Cooked</label>
                    <select class="proj-cooked" ${isEditing ? '' : 'disabled'}>${cookedOptionsHtml(p.cookedStatus)}</select>
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Category</label>
                    <select class="proj-category" ${isEditing ? '' : 'disabled'}>${categoryOptionsHtml(p.category)}</select>
                  </div>
                  <div class="field" style="margin-bottom:0;">
                    <label>Priority</label>
                    <select class="proj-priority" ${isEditing ? '' : 'disabled'}>${priorityOptionsHtml(p.priority)}</select>
                  </div>
                </div>
                <div class="field" style="margin-top:12px;margin-bottom:0;">
                  <label>Overview</label>
                  <textarea class="proj-overview" rows="3" ${ro} placeholder="Short description of the product (shown in the Overview column of Projects by Status)">${escapeHtml(p.overview || '')}</textarea>
                </div>
              </div>
              <div class="requirements-box">
                    <div class="requirements-box-title">Requirements</div>
                    <div class="field" style="margin-bottom:8px;">
                      <label>Idea / Reference Images (optional, up to ${PROJ_REF_IMAGE_MAX})</label>
                      ${projRefImagesHtml(referenceImagesEditing, true)}
                      ${isEditing && referenceImagesEditing.length < PROJ_REF_IMAGE_MAX ? `<input type="file" class="proj-ref-image-input" accept="image/*">` : ''}
                    </div>
                    <div class="field" style="margin-bottom:8px;">
                      <label>Product</label>
                      <div class="flavor-table-scroll">
                      <table class="flavor-table flavor-table-edit">
                        <thead><tr><th>Product</th><th>Sample Qty</th><th>Unit</th><th>Sample Request Date</th><th>Target Price</th><th>Actual Price</th><th>Currency</th><th>Per</th><th>Formula / Reference No.</th><th>Note</th><th></th></tr></thead>
                        <tbody class="proj-flavors-tbody">${(p.flavors||[]).map(f => `
                          <tr data-flavor-id="${escapeHtml(f.id)}">
                            <td><input type="text" class="flavor-name" ${ro} value="${escapeHtml(f.name||'')}" placeholder="e.g. Red bean"></td>
                            <td><input type="number" class="flavor-sample-qty" ${ro} value="${escapeHtml(f.sampleQty||'')}" step="any" min="0" placeholder="e.g. 50"></td>
                            <td><input type="text" class="flavor-sample-qty-unit" list="unitsDatalist" ${ro} value="${escapeHtml(f.sampleQtyUnit||'')}" placeholder="e.g. pcs"></td>
                            <td><input type="date" class="flavor-sample-request-date" ${ro} value="${escapeHtml(f.sampleRequestDate||'')}"></td>
                            <td><input type="number" class="flavor-target-price" ${ro} value="${escapeHtml(f.targetPrice||'')}" step="any" min="0"></td>
                            <td><input type="number" class="flavor-actual-price" ${ro} value="${escapeHtml(f.actualPrice||'')}" step="any" min="0"></td>
                            <td><select class="proj-select flavor-currency" ${isEditing ? '' : 'disabled'}>${CURRENCY_OPTIONS.map(c => `<option value="${c}" ${c === (f.priceCurrency || 'THB') ? 'selected' : ''}>${c}</option>`).join('')}</select></td>
                            <td><input type="text" class="flavor-unit" list="unitsDatalist" ${ro} value="${escapeHtml(f.priceUnit || 'kg')}" placeholder="unit"></td>
                            <td><input type="text" class="flavor-formula-ref" ${ro} value="${escapeHtml(f.formulaRefCode||'')}" placeholder="e.g. JPN01-25"></td>
                            <td><input type="text" class="flavor-note" ${ro} value="${escapeHtml(f.note||'')}" placeholder="Note"></td>
                            <td>${isEditing ? `<button type="button" class="icon-btn" title="Delete this product" data-role="remove-flavor">${icon('x')}</button>` : ''}</td>
                          </tr>
                        `).join('')}</tbody>
                      </table>
                      </div>
                      ${isEditing ? `<button type="button" class="btn btn-sm add-row-btn" data-role="add-flavor">+ Add Product</button>` : ((p.flavors||[]).length ? '' : '<div class="overview-empty">No products yet</div>')}
                    </div>
                    <div class="project-header-grid" style="margin-bottom:8px;">
                      <div class="field" style="margin-bottom:0;">
                        <label>Portion Weight</label>
                        <div class="combo-row">
                          <input type="number" class="proj-portion-qty" ${ro} value="${escapeHtml(p.portionWeightQty || '')}" placeholder="e.g. 20" step="any" min="0">
                          <input type="text" class="proj-portion-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.portionWeightUnit || '')}" placeholder="e.g. g">
                          <span>/</span>
                          <input type="text" class="proj-portion-per-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.portionPerUnit || '')}" placeholder="e.g. pcs">
                        </div>
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>Inner Packing</label>
                        <div class="combo-row">
                          <input type="number" class="proj-inner-qty" ${ro} value="${escapeHtml(p.innerPackQty || '')}" placeholder="e.g. 30" step="any" min="0">
                          <input type="text" class="proj-inner-weight-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.innerPackWeightUnit || '')}" placeholder="e.g. g">
                          <span>/</span>
                          <input type="text" class="proj-inner-pack-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.innerPackUnit || '')}" placeholder="e.g. pack">
                        </div>
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>Outer Packing</label>
                        <div class="combo-row">
                          <input type="number" class="proj-outer-qty" ${ro} value="${escapeHtml(p.outerPackQty || '')}" placeholder="e.g. 24" step="any" min="0">
                          <input type="text" class="proj-outer-pack-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.outerPackUnit || '')}" placeholder="e.g. pack">
                          <span>/</span>
                          <input type="text" class="proj-outer-container-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.outerPackContainerUnit || '')}" placeholder="e.g. carton">
                        </div>
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>MOQ</label>
                        <div class="combo-row">
                          <input type="number" class="proj-moq-qty" ${ro} value="${escapeHtml(p.moqQty || '')}" placeholder="e.g. 500" step="any" min="0">
                          <input type="text" class="proj-moq-unit" list="unitsDatalist" ${ro} value="${escapeHtml(p.moqUnit || '')}" placeholder="e.g. pcs">
                        </div>
                      </div>
                    </div>
                    <div class="field" style="margin-bottom:8px;">
                      <label>Packaging condition</label>
                      <textarea class="proj-req-packaging" ${ro} placeholder="e.g. Microwaveable black plastic tray">${escapeHtml(req.packagingCondition)}</textarea>
                    </div>
                    <div class="project-header-grid" style="grid-template-columns:repeat(2,1fr);margin-bottom:8px;">
                      <div class="field" style="margin-bottom:0;">
                        <label>Storage Condition</label>
                        <input type="text" class="proj-req-storage-condition" list="storageConditionDatalist" ${ro} value="${escapeHtml(req.storageCondition)}" placeholder="e.g. Keep frozen at -18°C">
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>Shelf Life (from production date)</label>
                        <input type="text" class="proj-req-shelf-life" ${ro} value="${escapeHtml(req.shelfLife)}" placeholder="e.g. 12 months">
                      </div>
                    </div>
                    <div class="field" style="margin-bottom:8px;">
                      <label>Composition</label>
                      <textarea class="proj-req-composition" ${ro} placeholder="e.g. Teriyaki Sauce: Soy Sauce 40%, Mirin 25%, Sugar 20%, Sake 15%">${escapeHtml(req.composition)}</textarea>
                    </div>
                    <div class="field" style="margin-bottom:8px;">
                      <label>Recipe</label>
                      <textarea class="proj-req-recipe" ${ro} placeholder="Reference / attachment notes">${escapeHtml(req.recipe)}</textarea>
                      ${isEditing ? `
                      <div class="mu-attachments-editor proj-recipe-attachments" style="margin-top:8px;">
                        <div class="mu-attachments-chiplist"></div>
                        <label class="btn btn-sm mu-attach-btn">${icon('paperclip', 14)} Attach file/photo<input type="file" class="mu-attach-input" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv" multiple style="display:none;"></label>
                      </div>
                      ` : ''}
                    </div>
                    <div class="field requirements-box-divider-below" style="margin-bottom:8px;">
                      <label>Cooking Guidelines</label>
                      <div class="cooking-guidelines-editor">${cookingGuidelinesEditing.map((g, gi) => `
                        <div class="cooking-guideline-group" data-group-idx="${gi}" style="${gi < cookingGuidelinesEditing.length - 1 ? 'margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--border);' : ''}">
                          <div style="display:flex;gap:8px;align-items:center;">
                            <input type="text" class="proj-req-cooking-method" list="cookingMethodDatalist" value="${escapeHtml(g.method)}" placeholder="e.g. Microwave" style="flex:1;">
                            ${cookingGuidelinesEditing.length > 1 ? `<button type="button" class="icon-btn" data-role="remove-cooking-guideline" title="Remove this guideline">${icon('x')}</button>` : ''}
                          </div>
                          <div style="margin-top:8px;">
                            ${trialStringListHtml(g.steps, true, 'proj-cooking-step-input', 'cooking-step', 'e.g. Reheat from frozen, 2-3 minutes')}
                          </div>
                        </div>
                      `).join('')}</div>
                      <button type="button" class="btn btn-sm add-row-btn" data-role="add-cooking-guideline">+ Add Cooking Guidelines</button>
                    </div>
                    <div class="field" style="margin-bottom:8px;">
                      <label>Note</label>
                      <textarea class="proj-req-note" ${ro} placeholder="Anything else not covered above">${escapeHtml(req.note)}</textarea>
                    </div>
                    <div class="field requirements-box-divider proj-certificate-field" style="margin-bottom:0;">
                      <label>Certificate</label>
                      ${certificateChecklistHtml(req.certificate, isEditing)}
                    </div>
                  </div>
              ` : readOnlyDetailView}
              ${isEditing && activity.length ? `<div class="reflist-item-meta" style="margin:10px 0;">${activity.join(' &nbsp;|&nbsp; ')}</div>` : ''}

              ${isEditing ? (productsTableHtml || `<div class="overview-empty">No products yet — add one below</div>`) : ''}

              ${isEditing ? `
              <div class="project-add-row" style="margin-top:12px;">
                <select class="proj-select add-product-select">
                  <option value="">${availableRecipes.length ? 'Select a recipe to add…' : 'All recipes already added'}</option>
                  ${availableRecipes.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(recipeDisplayLabel(r))}${fullCode(r) ? ' · ' + escapeHtml(fullCode(r)) : ''}</option>`).join('')}
                </select>
                <button class="btn btn-sm" data-role="add-product">+ Add Product</button>
              </div>
              ` : ''}

              ${isEditing ? `
              ${monthlyUpdatesSectionHtml(p, isEditing)}

              <div class="field" style="margin-bottom:0;margin-top:16px;" id="activities-updates-${escapeHtml(p.id)}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <label style="margin-bottom:0;">Activities Updates</label>
                  ${(isEditing && !monthlyUpdateAddOpen) ? `<button class="btn btn-sm" data-role="open-add-monthly-update">+ Add Update</button>` : ''}
                </div>
                ${isEditing && monthlyUpdateAddOpen ? `
                  <div class="proj-monthly-add">
                    <div class="mu-plan-box">
                      <div class="mu-plan-box-title">Plan</div>
                      <div class="field">
                        <label>When</label>
                        <div class="mu-when-group">
                          <input type="date" class="proj-mu-date" value="${escapeHtml(new Date().toISOString().slice(0,10))}">
                          <input type="time" class="proj-mu-time">
                        </div>
                      </div>
                      <div class="field">
                        <label>Person</label>
                        <input type="text" class="proj-mu-who" list="salesRepDatalist" placeholder="e.g. Yano">
                      </div>
                      <div class="field">
                        <label>Activity</label>
                        <div class="mu-field-with-translate" style="width:auto;">
                          <textarea class="proj-mu-plan" placeholder="Activity"></textarea>
                          <button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>
                        </div>
                      </div>
                      <div class="field">
                        <label>With</label>
                        <input type="text" class="proj-mu-with" list="salesRepDatalist" placeholder="e.g. Tanaka-san">
                      </div>
                      <div class="field">
                        <label>Location / Channel</label>
                        <input type="text" class="proj-mu-where" list="customerDatalist" placeholder="e.g. UMIOS Office">
                        <select class="proj-select proj-mu-where-location" style="display:none;margin-top:6px;"></select>
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>PD</label>
                        <input type="text" class="proj-mu-owner" list="salesRepDatalist" placeholder="e.g. Yano" value="${escapeHtml(p.responsiblePerson || '')}">
                      </div>
                    </div>
                    <div class="mu-plan-box">
                      <div class="mu-plan-box-title">Action Taken</div>
                      <div class="field">
                        <label>Action Taken</label>
                        <div class="mu-field-with-translate" style="width:auto;">
                          <textarea class="proj-mu-action" placeholder="Action Taken"></textarea>
                          <button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>
                        </div>
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>Completed Date (optional)</label>
                        <input type="date" class="proj-mu-completed-date" title="Completed date — defaults to today once Action Taken is filled in, edit if it was actually finished on a different day">
                      </div>
                    </div>
                    <div class="mu-plan-box">
                      <div class="mu-plan-box-title">Next Action</div>
                      <div class="field">
                        <label>When</label>
                        <div class="mu-when-group">
                          <input type="date" class="proj-mu-nextaction-due" title="Next Action due date">
                          <input type="time" class="proj-mu-nextaction-time">
                        </div>
                      </div>
                      <div class="field">
                        <label>Person</label>
                        <input type="text" class="proj-mu-nextaction-who" list="salesRepDatalist" placeholder="e.g. Yano">
                      </div>
                      <div class="field">
                        <label>Activity</label>
                        <div class="mu-field-with-translate" style="width:auto;">
                          <textarea class="proj-mu-nextaction" placeholder="Activity"></textarea>
                          <button type="button" class="mu-translate-btn" title="Translate (Thai ⇄ English)">${icon('globe', 14)}</button>
                        </div>
                      </div>
                      <div class="field">
                        <label>With</label>
                        <input type="text" class="proj-mu-nextaction-with" list="salesRepDatalist" placeholder="e.g. Tanaka-san">
                      </div>
                      <div class="field">
                        <label>Location / Channel</label>
                        <input type="text" class="proj-mu-nextaction-where" list="customerDatalist" placeholder="e.g. UMIOS Office">
                        <select class="proj-select proj-mu-nextaction-where-location" style="display:none;margin-top:6px;"></select>
                      </div>
                      <div class="field" style="margin-bottom:0;">
                        <label>PD</label>
                        <input type="text" class="proj-mu-nextaction-owner" list="salesRepDatalist" placeholder="e.g. Yano" value="${escapeHtml(p.responsiblePerson || '')}">
                      </div>
                    </div>
                    <div class="field">
                      <label>Linked Recipe (optional)</label>
                      <select class="proj-select proj-mu-recipe">${muRecipeOptionsHtml('')}</select>
                    </div>
                    <div class="field">
                      <label>Attachments (optional)</label>
                      <div class="mu-attachments-editor">
                        <div class="mu-attachments-chiplist"></div>
                        <label class="btn btn-sm mu-attach-btn">${icon('paperclip', 14)} Attach file/photo<input type="file" class="mu-attach-input" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv" multiple style="display:none;"></label>
                      </div>
                    </div>
                    <label class="mu-autocreate-label"><input type="checkbox" class="proj-mu-autocreate"> Create as Plan automatically</label>
                    <div style="display:flex;gap:8px;">
                      <button class="btn btn-sm btn-primary" data-role="add-monthly-update">${icon('save')} Save</button>
                      <button class="btn btn-sm proj-action-cancel" data-role="cancel-add-monthly-update">${icon('undo-2')} Cancel</button>
                    </div>
                  </div>
                ` : ''}
                <div class="mu-timeline proj-monthly-list">${monthlyUpdatesHtml}</div>
              </div>
              ` : ''}
            </div></td>
          </tr>
        ` : '';

        return `<tbody data-project-id="${escapeHtml(p.id)}">${summaryRow}${detailRow}</tbody>`;
      }).join('')}
    </table>
    </div>
    ${openId ? '' : `<div class="proj-count">${sorted.length} project${sorted.length === 1 ? '' : 's'}</div>`}
    <div class="proj-scrollbar-proxy" id="projScrollbarProxy"><div id="projScrollbarProxyInner"></div></div>
  `;
  applyProjectColumnVisibility();
  const overview = container.querySelector('.proj-overview-table');
  applyProjectWidths = openId || !overview ? null : wireTableColumns(overview, 'projectsTable', {
    name: th => th.dataset.col || '',
    fixed: th => ({ priority: '92px', photo: projCompact ? '40px' : '52px' })[th.dataset.col] ?? (th.dataset.col ? null : '44px')
  });
  document.getElementById('btnBackToProjects')?.addEventListener('click', () => guardNavigation(closeProjectPage));

  // The table scrolls sideways within the page now (no bounded vertical
  // box), which means its own horizontal scrollbar sits at the bottom of
  // the (long) row list — not reachable without scrolling all the way down
  // first. This thin proxy bar stays pinned to the bottom of the viewport
  // while any part of the table is on screen, and its scroll position stays
  // in sync with the real table so dragging either one moves both.
  const tableScroll = container.querySelector('.proj-table-scroll');
  const scrollbarProxy = document.getElementById('projScrollbarProxy');
  const scrollbarProxyInner = document.getElementById('projScrollbarProxyInner');
  function syncProjScrollbarProxy(){
    const needsScroll = !openId && tableScroll.scrollWidth > tableScroll.clientWidth + 1;
    tableScroll.classList.toggle('too-wide', needsScroll);
    scrollbarProxy.style.display = needsScroll ? 'block' : 'none';
    scrollbarProxyInner.style.width = tableScroll.scrollWidth + 'px';
    // an open project never gets wider than the card, however wide the table's columns are (see .proj-detail-inner)
    tableScroll.style.setProperty('--proj-visible-width', tableScroll.clientWidth + 'px');
  }
  syncProjScrollbarProxy();
  // renderProjectsList() re-runs on every search/sort/edit, which would
  // otherwise stack up a new window resize listener each time — routing
  // through this single persistent listener (attached once, below) instead
  // just reassigns which sync function it calls.
  activeProjScrollbarProxySync = syncProjScrollbarProxy;
  tableScroll.addEventListener('scroll', () => { scrollbarProxy.scrollLeft = tableScroll.scrollLeft; });
  scrollbarProxy.addEventListener('scroll', () => { tableScroll.scrollLeft = scrollbarProxy.scrollLeft; });

  container.querySelectorAll('.proj-th-label').forEach(labelEl => {
    labelEl.addEventListener('click', () => {
      const key = labelEl.dataset.sortKey;
      if(projectSortKey === key){
        projectSortDir = projectSortDir === 'asc' ? 'desc' : 'asc';
      }else{
        projectSortKey = key;
        projectSortDir = 'asc';
      }
      saveProjectPrefs();
      renderProjectsList();
    });
  });

  // Excel-style per-column filter popovers — the "▾" button next to each
  // sortable header's label. Opening/closing is a pure DOM class toggle (no
  // re-render needed just to show/hide the popover); checking or
  // unchecking a value actually changes projectColumnFilters, which does
  // need a full renderProjectsList() to re-filter the rows — and since that
  // rebuilds the whole table, openProjectFilterMenuKey is what makes the
  // same popover reappear open afterward instead of the click silently
  // closing it.
  container.querySelectorAll('[data-filter-trigger]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const key = btn.dataset.filterTrigger;
      openProjectFilterMenuKey = openProjectFilterMenuKey === key ? null : key;
      container.querySelectorAll('[data-filter-menu]').forEach(m => {
        m.classList.toggle('open', m.dataset.filterMenu === openProjectFilterMenuKey);
      });
    });
  });
  container.querySelectorAll('[data-filter-menu]').forEach(menu => {
    menu.addEventListener('click', e => e.stopPropagation());
    const key = menu.dataset.filterMenu;
    const accessor = PROJECT_FILTER_ACCESSORS[key];
    // pdWorkloadStatus (see wireProjectsByStatusCardClicks) has no table
    // column behind it, so it has no accessor here -- it's wired
    // separately, this loop is only for real column filters.
    if(!accessor) return;
    const filterableProjects = projects.filter(isProjectCurrentlyVisible);
    const allValues = Array.from(new Set(filterableProjects.map(accessor)));
    const selectAllCb = menu.querySelector('.filter-select-all');
    selectAllCb.addEventListener('change', () => {
      if(selectAllCb.checked) delete projectColumnFilters[key];
      else projectColumnFilters[key] = new Set();
      saveProjectPrefs();
      renderProjectsList();
    });
    menu.querySelectorAll('.filter-value-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        const current = new Set(projectColumnFilters[key] || allValues);
        if(cb.checked) current.add(cb.value); else current.delete(cb.value);
        if(current.size === allValues.length) delete projectColumnFilters[key];
        else projectColumnFilters[key] = current;
        saveProjectPrefs();
        renderProjectsList();
      });
    });
    menu.querySelector('[data-clear-filter]')?.addEventListener('click', () => {
      delete projectColumnFilters[key];
      saveProjectPrefs();
      renderProjectsList();
    });
  });
  if(openProjectFilterMenuKey){
    container.querySelector(`[data-filter-menu="${CSS.escape(openProjectFilterMenuKey)}"]`)?.classList.add('open');
  }

  container.querySelectorAll('tbody[data-project-id]').forEach(block => {
    const id = block.dataset.projectId;
    const p = projects.find(x => x.id === id);
    if(!p) return;
    const isEditing = id === projectEditingId;

    // anywhere on a row opens the project's own page
    const row = block.querySelector('.proj-row');
    row?.addEventListener('click', e => {
      if(e.target.closest('button:not(.proj-open), a, input') || String(window.getSelection())) return;
      openProjectPage(id);
    });

    wireProjectDocSlots(block, p);
    wireProjectMore(block);

    // Prints the whole expanded project detail (fields, Requirements,
    // Flavor/Filling table, Products, Activities Updates) as a one-off
    // read-only page -- expands the row first if it wasn't already, then
    // scopes @media print (see style.css) to just this project's tbody via
    // the .printing-project marker, cleaning both up once printing ends.
    block.querySelector('[data-role="open-project-folder"]')?.addEventListener('click', () => openProjectFolder(p));
    block.querySelector('[data-role="copy-project-link"]')?.addEventListener('click', () => copyPlaceLink({ view: 'projects', projectId: id }));
    block.querySelector('[data-role="print-project"]')?.addEventListener('click', () => {
      projectExpandedIds.add(id);
      renderProjectsList();
      requestAnimationFrame(() => {
        const printTarget = document.querySelector(`#projectsList tbody[data-project-id="${id}"]`);
        if(!printTarget) return;
        printTarget.classList.add('printing-project');
        const originalTitle = document.title;
        document.title = datedFileName(`Project ${p.name || 'Untitled project'} Forge`.replace(/[\\/:*?"<>|]/g, '-'));
        const cleanup = () => {
          printTarget.classList.remove('printing-project');
          document.title = originalTitle;
          window.removeEventListener('afterprint', cleanup);
        };
        window.addEventListener('afterprint', cleanup);
        window.print();
      });
    });

    if(isEditing){
      editingProjectImage = p.image || '';
      editingExtra = { ideaImages: projImgs(p, 'ideaImages'), productImages: projImgs(p, 'productImages') };
      wireExtraImages(block, editingExtra);
      const projImageInput = block.querySelector('.proj-image-input');
      const projImagePreview = block.querySelector('.proj-image-preview');
      const projImageRemoveBtn = block.querySelector('.proj-image-remove');
      projImageInput?.addEventListener('change', async e => {
        const file = e.target.files[0];
        if(!file) return;
        try{
          editingProjectImage = await resizeImageFile(file, 400);
          projImagePreview.src = editingProjectImage;
          projImagePreview.style.display = 'block';
          projImageRemoveBtn.style.display = 'inline-flex';
        }catch(err){
          tell(err.message || 'Could not read that image file');
        }
      });
      projImageRemoveBtn?.addEventListener('click', () => {
        editingProjectImage = '';
        projImageInput.value = '';
        projImagePreview.src = '';
        projImagePreview.style.display = 'none';
        projImageRemoveBtn.style.display = 'none';
      });

      // Customers can carry a Country in Reference Lists (see addNewEntry /
      // saveEdit in renderRefListItems) — picking a customer that has one
      // on file saves re-typing the same destination on every project.
      block.querySelector('.proj-customer').addEventListener('change', e => {
        const match = metaLists.customers.find(c => metaItemName(c) === e.target.value.trim());
        if(match && match.country){
          block.querySelector('.proj-destination').value = match.country;
        }
      });

      // Cooking Guidelines: one or more groups (see cookingGuidelinesEditing
      // and the identical wiring in renderNewProjectPanel above). Picking a
      // Cooking Method that has Steps on file (see Reference Lists) pulls
      // them in as a starting point for that group -- still a plain
      // editable step list afterward, not locked to whatever the
      // reference list says.
      block.querySelectorAll('.cooking-guideline-group').forEach((groupEl, gi) => {
        const group = cookingGuidelinesEditing[gi];
        if(!group) return;
        groupEl.querySelector('.proj-req-cooking-method').addEventListener('change', e => {
          group.method = e.target.value.trim();
          const match = metaLists.cookingMethods.find(m => metaItemName(m) === group.method);
          if(match && (match.steps || []).length){
            group.steps = [...match.steps];
          }
          renderProjectsList();
        });
        groupEl.querySelector('[data-role="add-cooking-step"]')?.addEventListener('click', () => {
          group.steps.push('');
          renderProjectsList();
        });
        groupEl.querySelectorAll('[data-role="remove-cooking-step"]').forEach(btn => {
          btn.addEventListener('click', () => {
            group.steps.splice(parseInt(btn.dataset.idx, 10), 1);
            renderProjectsList();
          });
        });
        groupEl.querySelectorAll('.proj-cooking-step-input').forEach((inp, idx) => {
          inp.addEventListener('change', () => { group.steps[idx] = inp.value.trim(); });
        });
        groupEl.querySelector('[data-role="remove-cooking-guideline"]')?.addEventListener('click', () => {
          cookingGuidelinesEditing.splice(gi, 1);
          renderProjectsList();
        });
      });
      block.querySelector('[data-role="add-cooking-guideline"]')?.addEventListener('click', () => {
        cookingGuidelinesEditing.push(blankCookingCondition());
        renderProjectsList();
      });
      wireCertificateChecklist(block);

      block.querySelector('.proj-ref-image-input')?.addEventListener('change', async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if(!file || referenceImagesEditing.length >= PROJ_REF_IMAGE_MAX) return;
        try{
          referenceImagesEditing.push(await fileToProjRefImage(file));
          renderProjectsList();
        }catch(err){
          tell(err.message || 'Could not read that image file');
        }
      });
      block.querySelectorAll('[data-role="remove-ref-image"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = referenceImagesEditing.findIndex(img => img.id === btn.dataset.refImageId);
          if(idx !== -1) referenceImagesEditing.splice(idx, 1);
          renderProjectsList();
        });
      });
      block.querySelectorAll('.proj-ref-image-caption-input').forEach(inp => {
        inp.addEventListener('change', () => {
          const img = referenceImagesEditing.find(x => x.id === inp.dataset.refImageId);
          if(img) img.caption = inp.value.trim();
        });
      });

      ['input', 'click'].forEach(type => block.addEventListener(type, e => {
        if(quickUpdateId && !e.target.closest('.proj-mu-summary-section') && (type === 'input' || e.target.closest('button, label'))) quickUpdateId = null;
      }, true));
      block.querySelector('[data-role="save-project"]').addEventListener('click', () => {
        p.name = block.querySelector('.proj-name').value.trim();
        p.image = editingProjectImage;
        p.ideaImages = [...editingExtra.ideaImages];
        p.productImages = [...editingExtra.productImages];
        delete p.ideaImage; delete p.productImage;   // the earlier single-picture fields
        p.status = block.querySelector('.proj-status').value;
        p.requestDate = block.querySelector('.proj-request-date').value;
        p.startDate = block.querySelector('.proj-start-date').value;
        p.targetEndDate = block.querySelector('.proj-target-end-date').value;
        p.customerName = block.querySelector('.proj-customer').value.trim();
        p.destinationCountry = block.querySelector('.proj-destination').value.trim();
        p.ownerSalesRep = block.querySelector('.proj-owner').value.trim();
        p.factorySalesRep = block.querySelector('.proj-factory-rep').value.trim();
        p.responsiblePerson = block.querySelector('.proj-responsible').value.trim();
        p.factoryName = block.querySelector('.proj-factory').value.trim();
        p.folderUrl = block.querySelector('.proj-folder-url').value.trim();
        p.initiatedBy = block.querySelector('.proj-initiated-by').value.trim();
        p.cookedStatus = block.querySelector('.proj-cooked').value;
        p.category = block.querySelector('.proj-category').value;
        p.priority = block.querySelector('.proj-priority').value;
        p.overview = block.querySelector('.proj-overview').value.trim();
        p.portionWeightQty = block.querySelector('.proj-portion-qty').value.trim();
        p.portionWeightUnit = block.querySelector('.proj-portion-unit').value.trim();
        p.portionPerUnit = block.querySelector('.proj-portion-per-unit').value.trim();
        p.innerPackQty = block.querySelector('.proj-inner-qty').value.trim();
        p.innerPackWeightUnit = block.querySelector('.proj-inner-weight-unit').value.trim();
        p.innerPackUnit = block.querySelector('.proj-inner-pack-unit').value.trim();
        p.outerPackQty = block.querySelector('.proj-outer-qty').value.trim();
        p.outerPackUnit = block.querySelector('.proj-outer-pack-unit').value.trim();
        p.outerPackContainerUnit = block.querySelector('.proj-outer-container-unit').value.trim();
        p.moqQty = block.querySelector('.proj-moq-qty').value.trim();
        p.moqUnit = block.querySelector('.proj-moq-unit').value.trim();
        p.requirements = {
          // No longer an editable field (the "Flavor / Filling" table below
          // already covers this) -- preserved as-is rather than dropped, in
          // case older data still has it set.
          flavorFilling: getRequirements(p).flavorFilling,
          composition: block.querySelector('.proj-req-composition').value.trim(),
          recipe: block.querySelector('.proj-req-recipe').value.trim(),
          packagingCondition: block.querySelector('.proj-req-packaging').value.trim(),
          storageCondition: block.querySelector('.proj-req-storage-condition').value.trim(),
          shelfLife: block.querySelector('.proj-req-shelf-life').value.trim(),
          cookingCondition: [...block.querySelectorAll('.cooking-guideline-group')].map(g => ({
            method: g.querySelector('.proj-req-cooking-method').value.trim(),
            steps: [...g.querySelectorAll('.proj-cooking-step-input')].map(el => el.value.trim()).filter(Boolean)
          })),
          certificate: readCertificateChecklist(block.querySelector('.proj-cert-wrap')),
          note: block.querySelector('.proj-req-note').value.trim(),
          referenceImages: referenceImagesEditing,
          recipeAttachments: recipeAttachmentsEditing
        };
        // Also picks up a Monthly Update draft — otherwise clicking Save
        // (top-right, for the header fields) while text sits in the
        // date/results/next-plan boxes silently throws that text away,
        // since Save re-renders the row and only "+ Add Update" used to
        // actually commit it.
        const newMuFromSave = captureMonthlyUpdateDraft(p, block);
        const autoCreateOk = newMuFromSave ? maybeAutoCreateNextPlan(p, newMuFromSave) : true;
        captureMonthlySummaryDraft(p, block);   // typed but not saved with its own button
        monthlySummaryAddOpen = false;
        quickUpdateId = null;
        projectEditingId = null;
        monthlyUpdateEditingId = null;
        monthlyUpdateAddOpen = false;
        cookingGuidelinesEditing = [blankCookingCondition()];
        referenceImagesEditing = [];
        recipeAttachmentsEditing = [];
        projectExpandedIds.add(p.id);   // stay on the project's page
        scheduleProjectSave(p);
        logActivityEvent('updated', 'project', p.name || 'Untitled project', diffMainFields(projectEditSnapshotBefore, p, PROJECT_DIFF_FIELDS));
        if(newMuFromSave) logMuAddedEvent(p, newMuFromSave);
        if(!autoCreateOk) tell('"Create as Plan automatically" was checked, but no follow-up Plan was created — Next Action Activity and its due date ("When") must both be filled in first.');
        projectEditSnapshotBefore = null;
        renderProjectsList();
      });
      block.querySelector('[data-role="duplicate-project"]').addEventListener('click', () => {
        const copy = duplicateProject(p);
        projects.push(copy);
        saveProjectToCloud(copy);
        assignProjectCode(copy).then(() => renderProjectsList()).catch(e => console.error('Forge: project code', e));
        logActivityEvent('created', 'project', copy.name || 'Untitled project');
        projectEditingId = copy.id;
        projectExpandedIds.add(copy.id);
        renderProjectsList();
      });
      block.querySelector('[data-role="cancel-project"]').addEventListener('click', () => {
        projectEditingId = null;
        monthlyUpdateEditingId = null;
        monthlyUpdateAddOpen = false;
        projectEditSnapshotBefore = null;
        cookingGuidelinesEditing = [blankCookingCondition()];
        referenceImagesEditing = [];
        recipeAttachmentsEditing = [];
        projectExpandedIds.add(p.id);
        renderProjectsList();
      });

      block.querySelector('[data-role="open-add-monthly-update"]')?.addEventListener('click', () => {
        monthlyUpdateAddOpen = true;
        monthlyUpdateDraftAttachments = [];
        renderProjectsList();
      });
      block.querySelector('[data-role="cancel-add-monthly-update"]')?.addEventListener('click', () => {
        monthlyUpdateAddOpen = false;
        monthlyUpdateDraftAttachments = [];
        renderProjectsList();
      });
      // Whichever of the Add-Update panel or an Edit-entry popup is
      // currently open (only one at a time), wire up its Plan/Action
      // Taken/Next Action translate buttons and its attachment editor. The
      // Recipe field's own attachment editor (below) is always present
      // while editing, independent of that -- excluded here so this
      // selector can't grab the wrong one when both are on screen at once.
      block.querySelectorAll('.mu-field-with-translate').forEach(wireMuTranslateButton);
      const muAttachEditorEl = block.querySelector('.mu-attachments-editor:not(.proj-recipe-attachments)');
      if(muAttachEditorEl) wireMuAttachmentEditor(muAttachEditorEl, () => monthlyUpdateDraftAttachments);
      const recipeAttachEditorEl = block.querySelector('.proj-recipe-attachments');
      if(recipeAttachEditorEl) wireMuAttachmentEditor(recipeAttachEditorEl, () => recipeAttachmentsEditing);
      wireWhereLocationPicker(
        block.querySelector('.proj-mu-where, .proj-mu-edit-where'),
        block.querySelector('.proj-mu-where-location, .proj-mu-edit-where-location')
      );
      wireWhereLocationPicker(
        block.querySelector('.proj-mu-nextaction-where, .proj-mu-edit-nextaction-where'),
        block.querySelector('.proj-mu-nextaction-where-location, .proj-mu-edit-nextaction-where-location')
      );
      block.querySelector('[data-role="add-monthly-update"]')?.addEventListener('click', () => {
        const newMu = captureMonthlyUpdateDraft(p, block);
        if(!newMu){
          tell('Please pick a date and fill in at least one of What / Action Taken / Next Action.');
          return;
        }
        const autoCreateOk = maybeAutoCreateNextPlan(p, newMu);
        monthlyUpdateAddOpen = false;
        scheduleProjectSave(p);
        logMuAddedEvent(p, newMu);
        renderProjectsList();
        if(!autoCreateOk) tell('"Create as Plan automatically" was checked, but no follow-up Plan was created — Next Action Activity and its due date ("When") must both be filled in first.');
      });

      block.querySelectorAll('[data-role="delete-monthly-update"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const updateId = btn.closest('[data-update-id]').dataset.updateId;
          if(!await askConfirm('Delete this activity update? This cannot be undone.', { title: 'Delete activity update?', ok: 'Delete', danger: true })) return;
          const latest = projects.find(i => i.id === p.id) || p;   // it may have changed while the pop-up was open
          latest.monthlyUpdates = (latest.monthlyUpdates || []).filter(mu => mu.id !== updateId);
          scheduleProjectSave(latest);
          renderProjectsList();
        });
      });

      block.querySelectorAll('[data-role="edit-monthly-update"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const updateId = btn.closest('[data-update-id]').dataset.updateId;
          const mu = (p.monthlyUpdates || []).find(x => x.id === updateId);
          monthlyUpdateEditingId = updateId;
          monthlyUpdateDraftAttachments = mu ? (mu.attachments || []).map(a => ({...a})) : [];
          muEditSnapshotBefore = mu ? snapshotMainFields(mu, MU_DIFF_FIELDS) : null;
          renderProjectsList();
        });
      });

      block.querySelector('[data-role="save-monthly-update-edit"]')?.addEventListener('click', () => {
        const entry = block.querySelector('[data-update-id="' + CSS.escape(monthlyUpdateEditingId) + '"]');
        const mu = (p.monthlyUpdates || []).find(x => x.id === monthlyUpdateEditingId);
        if(!entry || !mu) return;
        const date = entry.querySelector('.proj-mu-edit-date').value;
        const time = entry.querySelector('.proj-mu-edit-time')?.value || '';
        const planWho = entry.querySelector('.proj-mu-edit-who')?.value.trim() || '';
        const plan = entry.querySelector('.proj-mu-edit-plan').value.trim();
        const planWhere = entry.querySelector('.proj-mu-edit-where')?.value.trim() || '';
        const planWith = entry.querySelector('.proj-mu-edit-with')?.value.trim() || '';
        const planOwner = entry.querySelector('.proj-mu-edit-owner')?.value.trim() || '';
        const actionTaken = entry.querySelector('.proj-mu-edit-action').value.trim();
        const nextActionTime = entry.querySelector('.proj-mu-edit-nextaction-time')?.value || '';
        const nextActionWho = entry.querySelector('.proj-mu-edit-nextaction-who')?.value.trim() || '';
        const nextAction = entry.querySelector('.proj-mu-edit-nextaction').value.trim();
        const nextActionWhere = entry.querySelector('.proj-mu-edit-nextaction-where')?.value.trim() || '';
        const nextActionWith = entry.querySelector('.proj-mu-edit-nextaction-with')?.value.trim() || '';
        const nextActionOwner = entry.querySelector('.proj-mu-edit-nextaction-owner')?.value.trim() || '';
        const nextActionDue = entry.querySelector('.proj-mu-edit-nextaction-due').value;
        const autoCreatePlan = !!entry.querySelector('.proj-mu-edit-autocreate')?.checked;
        const linkedRecipeId = entry.querySelector('.proj-mu-edit-recipe')?.value || '';
        const completedDate = resolveMuCompletedDate(actionTaken, entry.querySelector('.proj-mu-edit-completed-date')?.value || '', new Date().toISOString().slice(0, 10));
        if(!date || (!plan && !actionTaken && !nextAction)){
          tell('Please pick a date and fill in at least one of What / Action Taken / Next Action.');
          return;
        }
        mu.date = date;
        mu.time = time;
        mu.planWho = planWho;
        mu.plan = plan;
        mu.planWhere = planWhere;
        mu.planWith = planWith;
        mu.planOwner = planOwner;
        mu.actionTaken = actionTaken;
        mu.nextActionTime = nextActionTime;
        mu.nextActionWho = nextActionWho;
        mu.nextAction = nextAction;
        mu.nextActionWhere = nextActionWhere;
        mu.nextActionWith = nextActionWith;
        mu.nextActionOwner = nextActionOwner;
        mu.nextActionDue = nextActionDue;
        mu.autoCreatePlan = autoCreatePlan;
        mu.linkedRecipeId = linkedRecipeId;
        mu.attachments = monthlyUpdateDraftAttachments;
        mu.completedDate = completedDate;
        const muChanges = diffMainFields(muEditSnapshotBefore, mu, MU_DIFF_FIELDS);
        monthlyUpdateEditingId = null;
        monthlyUpdateDraftAttachments = [];
        muEditSnapshotBefore = null;
        const autoCreateOk = maybeAutoCreateNextPlan(p, mu);
        scheduleProjectSave(p);
        logActivityEvent('updated', 'project', p.name || 'Untitled project', muChanges);
        renderProjectsList();
        if(!autoCreateOk) tell('"Create as Plan automatically" was checked, but no follow-up Plan was created — Next Action Activity and its due date ("When") must both be filled in first.');
      });
      block.querySelector('[data-role="cancel-monthly-update-edit"]')?.addEventListener('click', () => {
        monthlyUpdateEditingId = null;
        monthlyUpdateDraftAttachments = [];
        muEditSnapshotBefore = null;
        renderProjectsList();
      });
    }else{
      const startEdit = async () => {
        if(!await mayTakeOver('project', p.id)) return false;
        quickUpdateId = null;
        monthlySummaryAddOpen = false;
        const latest = projects.find(x => x.id === p.id) || p;   // the other person may have saved while the pop-up was open
        projectEditingId = p.id;
        monthlyUpdateEditingId = null;
        monthlyUpdateAddOpen = false;
        projectEditSnapshotBefore = snapshotMainFields(latest, PROJECT_DIFF_FIELDS);
        cookingGuidelinesEditing = getRequirements(latest).cookingCondition.map(g => ({ id: g.id || uid(), method: g.method, steps: [...g.steps] }));
        referenceImagesEditing = getRequirements(latest).referenceImages.map(img => ({...img}));
        recipeAttachmentsEditing = getRequirements(latest).recipeAttachments.map(a => ({...a}));
        renderProjectsList();
        syncEditLocks();
        return true;
      };
      block.querySelector('[data-role="edit-project"]')?.addEventListener('click', startEdit);
      // "Add": opens the edit form with the cursor already in that field
      const formBlock = () => document.querySelector(`#projectsList tbody[data-project-id="${CSS.escape(id)}"]`);
      const goTo = field => { field?.scrollIntoView({ block: 'center' }); field?.focus({ preventScroll: true }); };
      block.querySelectorAll('[data-role="fill-missing"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if(await startEdit()) goTo(formBlock()?.querySelector(btn.dataset.target));
        });
      });
      block.querySelector('[data-role="quick-monthly-update"]')?.addEventListener('click', async () => {
        monthlySummaryBrowseMonth = bangkokMonthStr();
        if(!await startEdit()) return;
        formBlock()?.querySelector('[data-role="open-add-monthly-summary"]')?.click();
        quickUpdateId = p.id;
        goTo(formBlock()?.querySelector('.proj-mu-summary-add textarea'));
      });
      block.querySelector('[data-role="add-next-action"]')?.addEventListener('click', async () => {
        if(!await startEdit()) return;
        formBlock()?.querySelector('[data-role="open-add-monthly-update"]')?.click();
        goTo(formBlock()?.querySelector('.proj-mu-nextaction'));
      });
      block.querySelectorAll('[data-role="set-dev-stage"]').forEach(btn => btn.addEventListener('click', async () => {
        if(!await mayTakeOver('project', id)) return;
        const latest = projects.find(x => x.id === id);
        if(!latest) return;
        const before = snapshotMainFields(latest, PROJECT_DIFF_FIELDS);
        const stage = btn.dataset.stage;
        latest.devStage = latest.devStage === stage ? '' : stage;
        scheduleProjectSave(latest);
        logActivityEvent('updated', 'project', latest.name || 'Untitled project', diffMainFields(before, latest, PROJECT_DIFF_FIELDS));
        renderProjectsList();
        document.querySelector(`#projectsList [data-role="set-dev-stage"][data-stage="${stage}"]`)?.focus({ preventScroll: true });
      }));
    }

    // Everything below only exists in the DOM when the detail row is
    // rendered (openId) — unlike the old always-rendered-but-hidden
    // .part-body, the table's detail <tr> is only emitted at all when
    // expanded, so these queries would hit null while collapsed.
    if(openId){
      block.querySelectorAll('tr[data-product-id]').forEach(row => {
        const prodId = row.dataset.productId;
        const prod = p.products.find(x => x.id === prodId);
        if(!prod) return;

        if(isEditing){
          row.querySelector('.proj-product-rep').addEventListener('change', e => { prod.salesRep = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.proj-product-stage').addEventListener('change', e => {
            addProductLogEntry(prod, e.target.value, '');
            scheduleProjectSave(p);
            renderProjectsList();
          });
          row.querySelector('[data-role="remove-product"]').addEventListener('click', async () => {
            const r = recipes.find(x => x.id === prod.recipeId);
            if(!await askConfirm(`Remove "${r ? recipeDisplayLabel(r) : 'this product'}" from the project? Its progress log will be lost.`, { title: 'Remove product from project?', ok: 'Remove', danger: true })) return;
            const latest = projects.find(i => i.id === p.id) || p;   // it may have changed while the pop-up was open
            latest.products = latest.products.filter(x => x.id !== prodId);
            scheduleProjectSave(latest);
            renderProjectsList();
          });
        }
        row.querySelector('[data-role="open-log"]').addEventListener('click', () => openProductLogModal(p.id, prod.id));
        row.querySelector('.proj-product-link')?.addEventListener('click', () => openRecipeFromDashboard(prod.recipeId));
      });

      if(isEditing){
        const addSelect = block.querySelector('.add-product-select');
        block.querySelector('[data-role="add-product"]').addEventListener('click', () => {
          const recipeId = addSelect.value;
          if(!recipeId) return;
          p.products.push(blankProduct(recipeId));
          scheduleProjectSave(p);
          renderProjectsList();
        });
      }

      if(isEditing){
        block.querySelectorAll('.proj-flavors-tbody tr[data-flavor-id]').forEach(row => {
          const flavorId = row.dataset.flavorId;
          const flavor = (p.flavors || []).find(x => x.id === flavorId);
          if(!flavor) return;
          row.querySelector('.flavor-name').addEventListener('change', e => { flavor.name = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-sample-qty').addEventListener('change', e => { flavor.sampleQty = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-sample-qty-unit').addEventListener('change', e => { flavor.sampleQtyUnit = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-sample-request-date').addEventListener('change', e => { flavor.sampleRequestDate = e.target.value; scheduleProjectSave(p); });
          row.querySelector('.flavor-target-price').addEventListener('change', e => { flavor.targetPrice = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-actual-price').addEventListener('change', e => { flavor.actualPrice = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-formula-ref').addEventListener('change', e => { flavor.formulaRefCode = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-note').addEventListener('change', e => { flavor.note = e.target.value.trim(); scheduleProjectSave(p); });
          row.querySelector('.flavor-currency').addEventListener('change', e => { flavor.priceCurrency = e.target.value; scheduleProjectSave(p); });
          row.querySelector('.flavor-unit').addEventListener('change', e => { flavor.priceUnit = e.target.value.trim(); scheduleProjectSave(p); });
          selectTextOnFocus(row.querySelector('.flavor-sample-qty-unit'));
          selectTextOnFocus(row.querySelector('.flavor-unit'));
          row.querySelector('[data-role="remove-flavor"]').addEventListener('click', () => {
            p.flavors = p.flavors.filter(x => x.id !== flavorId);
            scheduleProjectSave(p);
            renderProjectsList();
          });
        });
        block.querySelector('[data-role="add-flavor"]')?.addEventListener('click', () => {
          if(!Array.isArray(p.flavors)) p.flavors = [];
          p.flavors.push(blankFlavor());
          scheduleProjectSave(p);
          renderProjectsList();
        });
      }

      // "Monthly Updates" section -- browsing past months works whether or
      // not the project is in Edit mode (same "view-only still browsable"
      // idea as Progress Log's modal below); only adding/editing/deleting
      // an entry requires it.
      block.querySelector('.proj-mu-summary-browse')?.addEventListener('change', e => {
        if(/^\d{4}-\d{2}$/.test(e.target.value)){
          monthlySummaryBrowseMonth = e.target.value;
          renderProjectsList();
        }
      });
      block.querySelectorAll('[data-summary-id] [data-role="proj-mu-summary-photos"] [data-role="open-mu-attachment-preview"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const entryId = btn.closest('[data-summary-id]')?.dataset.summaryId;
          const ms = (p.monthlySummaries || []).map(migrateMonthlySummary).find(x => x.id === entryId);
          if(!ms) return;
          const idx = ms.photos.findIndex(a => a.id === btn.dataset.attachmentId);
          if(idx !== -1) openMuAttachmentPreview(ms.photos, idx, () => { scheduleProjectSave(p); renderProjectsList(); });
        });
      });
      if(isEditing){
        block.querySelector('[data-role="open-add-monthly-summary"]')?.addEventListener('click', () => {
          monthlySummaryAddOpen = true;
          monthlySummaryDraftMonth = monthlySummaryBrowseMonth;
          renderProjectsList();
        });
        block.querySelector('[data-role="cancel-add-monthly-summary"]')?.addEventListener('click', () => {
          monthlySummaryAddOpen = false;
          if(quickUpdateId === p.id){ quickUpdateId = null; block.querySelector('[data-role="cancel-project"]').click(); return; }
          renderProjectsList();
        });
        block.querySelector('[data-role="save-monthly-summary"]')?.addEventListener('click', () => {
          if(!captureMonthlySummaryDraft(p, block)){
            tell('Please pick a month and type an update (in at least one language).');
            return;
          }
          if(quickUpdateId === p.id){ block.querySelector('[data-role="save-project"]').click(); return; }
          scheduleProjectSave(p);
          renderProjectsList();
        });
        block.querySelectorAll('[data-role="edit-monthly-summary"]').forEach(btn => {
          btn.addEventListener('click', () => {
            const entryId = btn.closest('[data-summary-id]').dataset.summaryId;
            const ms = (p.monthlySummaries || []).find(x => x.id === entryId);
            if(!ms) return;
            monthlySummaryEditingId = entryId;
            monthlySummaryEditDraft = monthlyLangsOf(ms);
            renderProjectsList();
          });
        });
        block.querySelector('[data-role="save-monthly-summary-edit"]')?.addEventListener('click', () => {
          const entry = block.querySelector(`[data-summary-id="${CSS.escape(monthlySummaryEditingId)}"]`);
          const ms = (p.monthlySummaries || []).find(x => x.id === monthlySummaryEditingId);
          if(!entry || !ms) return;
          const before = ms.text || '';
          const langs = readMonthlyLangs(entry, 'proj-mu-summary-edit');
          const after = composeMonthlyText(langs);
          ms.text = after;
          ms.textEn = langs.En; ms.textTh = langs.Th; ms.textJa = langs.Ja;
          ms.updatedBy = currentUser?.email || '';
          ms.updatedAt = Date.now();
          monthlySummaryEditingId = null;
          monthlySummaryEditDraft = '';
          scheduleProjectSave(p);
          if(before !== after){
            logActivityEvent('updated', 'project', p.name || 'Untitled project', [{ field: `Monthly Update (${formatMonthYear(ms.month)})`, before, after }]);
          }
          renderProjectsList();
        });
        block.querySelector('[data-role="cancel-monthly-summary-edit"]')?.addEventListener('click', () => {
          monthlySummaryEditingId = null;
          monthlySummaryEditDraft = '';
          renderProjectsList();
        });
        block.querySelectorAll('[data-role="delete-monthly-summary"]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const entryId = btn.closest('[data-summary-id]').dataset.summaryId;
            if(!await askConfirm('Delete this monthly update? This cannot be undone.', { title: 'Delete monthly update?', ok: 'Delete', danger: true })) return;
            const latest = projects.find(i => i.id === p.id) || p;   // it may have changed while the pop-up was open
            latest.monthlySummaries = (latest.monthlySummaries || []).filter(ms => ms.id !== entryId);
            scheduleProjectSave(latest);
            renderProjectsList();
          });
        });
      }

      // Status badge and the PLAN / ACTION TAKEN / NEXT ACTION cards all
      // open the same update-popup — works whether or not the project
      // itself is currently in Edit mode, same as Progress Log's
      // "open-log" button above.
      block.querySelectorAll('.mu-status-badge, .mu-card-clickable').forEach(el => {
        el.addEventListener('click', () => {
          const updateId = el.closest('[data-update-id]')?.dataset.updateId;
          if(updateId) openMuEditModal(p.id, updateId, el.dataset.section || null);
        });
      });
      block.querySelectorAll('[data-role="open-mu-recipe"]').forEach(btn => {
        btn.addEventListener('click', () => openRecipeFromDashboard(btn.dataset.recipeId));
      });
      block.querySelectorAll('[data-update-id] .mu-entry-extras [data-role="open-mu-attachment-preview"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const updateId = btn.closest('[data-update-id]')?.dataset.updateId;
          const mu = migrateMonthlyUpdate((p.monthlyUpdates || []).find(x => x.id === updateId) || {});
          const idx = mu.attachments.findIndex(a => a.id === btn.dataset.attachmentId);
          if(idx !== -1) openMuAttachmentPreview(mu.attachments, idx);
        });
      });
      // Same preview popup from the project summary's consolidated
      // "Attachments" section — cycles through every attachment on the
      // project (all updates combined), not just one entry's.
      block.querySelectorAll('.project-all-attachments [data-role="open-mu-attachment-preview"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const all = allProjectAttachments(p);
          const idx = all.findIndex(a => a.id === btn.dataset.attachmentId);
          if(idx !== -1) openMuAttachmentPreview(all, idx);
        });
      });
    }

    block.querySelector('[data-role="delete-project"]')?.addEventListener('click', async () => {
      // Defense in depth -- the button itself is already hidden for this
      // project (see the isUnassignedBucket check on the actions cell
      // above), since deleting it would silently break the Calendar's
      // "quick add" bucket until getOrCreateUnassignedProject re-creates
      // a fresh, empty one on next use.
      if(p.isUnassignedBucket) return;
      if(!canDeleteRecord(p)){ tell(deleteNotAllowedMessage('project', p)); return; }
      if(!await askConfirm(`Delete project "${p.name || 'Untitled project'}"? This removes all its products and progress logs. This cannot be undone.`, { title: 'Delete project?', ok: 'Delete', danger: true })) return;
      requestAuthConfirm(
        'Confirm Identity to Delete',
        `Enter your password to delete "${p.name || 'Untitled project'}".`,
        () => {
          projects = projects.filter(x => x.id !== p.id);
          moveToTrash('projects', p.id, p, p.name || 'Untitled project');
          deleteProjectFromCloud(p.id);
          logActivityEvent('deleted', 'project', p.name || 'Untitled project');
          renderProjectsList();
        }
      );
    });
  });
}


// One-time wiring for the sidebar entry point plus the persistent nested
// "product progress log" popup + Monthly Update Edit modal (both moved to
// projects-mu-modal.js -- see wireProjectModals there).
export function initProjectsModal(){
  document.getElementById('btnOpenProjects').addEventListener('click', () => guardNavigation(() => {
    projectExpandedIds.clear();   // the menu always leads to the list, not to the project that was open last
    setMainFeatureView('projects');
    renderMain();
    renderSidebar();
    window.scrollTo(0, 0);
  }));
  wireProjectModals();
  document.getElementById('btnCloseProjMuQuickEdit').addEventListener('click', closeProjMuQuickEdit);
  document.getElementById('btnCancelProjMuQuickEdit').addEventListener('click', closeProjMuQuickEdit);
  document.getElementById('btnSaveProjMuQuickEdit').addEventListener('click', saveProjMuQuickEdit);
  wireModalOverlayClose('projMuQuickEditModalOverlay', closeProjMuQuickEdit);
}

/* ---------- Projects: cross-recipe production tracking (shared via Firestore) ---------- */
export let projects = [];

export function attachProjectsListener(){
  unsubscribeProjects = onSnapshot(projectsCol, snapshot => {
    projects = snapshot.docs.map(d => d.data());
    projects.forEach(p => {
      if(!Array.isArray(p.products)) p.products = [];
      p.products.forEach(prod => { if(!Array.isArray(prod.log)) prod.log = []; });
      if(p.image === undefined) p.image = '';
      p.ideaImages = projImgs(p, 'ideaImages');
      p.productImages = projImgs(p, 'productImages');
      if(p.category === undefined) p.category = '';
      if(p.priority === undefined) p.priority = '';
      if(p.startDate === undefined) p.startDate = '';
      if(p.targetEndDate === undefined) p.targetEndDate = '';
    });
    const firstProjects = !projectsLoaded && (!snapshot.empty || !snapshot.metadata.fromCache);
    if(firstProjects) projectsLoaded = true;
    if(firstProjects && currentId && !mainFeatureView) renderMain();   // the recipe page was waiting
    if(mainFeatureView === 'projects') renderProjectsList();
    if(document.getElementById('productLogModalOverlay').classList.contains('open')) renderProductLog();
    if(!currentId && !mainFeatureView && recipesLoaded) renderMain();
  }, err => {
    console.error('Forge: projects listener error', err);
    showCloudError('Failed to load projects from Firebase: ' + err.message);
    projectsLoaded = true;   // don't leave the recipe page waiting
    if(currentId && !mainFeatureView) renderMain();
  });
  attachPendingSubmissionsListener();
  if(!unsubscribeProjectsByStatusSettings){
    unsubscribeProjectsByStatusSettings = onSnapshot(doc(appSettingsCol, 'projectsByStatus'), snap => {
      const data = snap.data();
      projectsByStatusMonthColumnCount = Math.min(Math.max(Number(data?.monthColumnCount) || PROJ_MU_DEFAULT_MONTH_COLUMNS, PROJ_MU_DEFAULT_MONTH_COLUMNS), PROJ_MU_MAX_MONTH_COLUMNS);
      projectsByStatusHiddenMonths = new Set((Array.isArray(data?.hiddenMonths) ? data.hiddenMonths : []).filter(m => /^\d{4}-\d{2}$/.test(m)));
      projectsByStatusSharedStartMonth = /^\d{4}-\d{2}$/.test(data?.startMonth || '') ? data.startMonth : '';
      if(!projectsByStatusMonthIsLocal) projectsByStatusMonth = projectsByStatusSharedStartMonth || bangkokMonthStr();
      if(mainFeatureView === 'projects') renderProjectsList();
    }, err => {
      console.error('Forge: projects-by-status settings listener error', err);
    });
  }
}


let projectEditSnapshotBefore = null;
export let muEditSnapshotBefore = null;
// projects-mu-modal.js's MU Edit modal reassigns this too (it shares the
// variable with the inline "edit-monthly-update" row flow above) -- an
// importing module can't reassign another module's `let` directly, same
// fix used for costingMarginVisible/overviewSortKey in the recipes.js split.
export function setMuEditSnapshotBefore(v){ muEditSnapshotBefore = v; }

// A brand new Activities Update entry has no "before" state to diff against
// (see diffMainFields's null-before short-circuit), so it gets its own
// one-line "Added: ..." notification instead of a field-by-field diff.
function logMuAddedEvent(p, mu){
  logActivityEvent('updated', 'project', p.name || 'Untitled project', [{
    field: 'Activities Updates',
    before: '(no entry)',
    after: `Added: "${(mu.plan || mu.actionTaken || mu.nextAction || 'Untitled').trim()}" (${mu.date})`
  }]);
}

// A Where field's value matching a Company Directory entry that has its
// own Locations (see Company Directory's Locations feature) triggers a
// follow-up location picker right below it — selecting one appends
// "(Location)" onto the company name already typed, e.g. "UMIOS ASIA
// OCEANIA CO., LTD. (Office)". Re-recognizes an already-"Company
// (Location)" value on re-edit by stripping the trailing "(...)" before
// matching, so the picker still offers to change it, not just append a
// second one.
export function wireWhereLocationPicker(whereInput, locationSelect){
  if(!whereInput || !locationSelect) return;
  const sync = () => {
    const raw = whereInput.value.trim();
    const companyName = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const company = companyName ? metaLists.customers.find(c => metaItemName(c) === companyName) : null;
    const locations = company?.locations || [];
    if(locations.length){
      locationSelect.innerHTML = `<option value="">- Select location -</option>${locations.map((loc, i) => `<option value="${escapeHtml(loc)}" title="${escapeHtml((company.locationAddresses || [])[i] || '')}">${escapeHtml(loc)}</option>`).join('')}`;
      locationSelect.style.display = '';
      locationSelect.dataset.companyName = companyName;
    }else{
      locationSelect.style.display = 'none';
      locationSelect.innerHTML = '';
    }
  };
  whereInput.addEventListener('input', sync);
  locationSelect.addEventListener('change', () => {
    const loc = locationSelect.value;
    const companyName = locationSelect.dataset.companyName || '';
    if(loc && companyName) whereInput.value = `${companyName} (${loc})`;
    locationSelect.style.display = 'none';
  });
  sync(); // covers the field already having a value when this wires (editing an existing entry)
}
export function muRecipeOptionsHtml(selectedId){
  return `<option value="">No linked recipe</option>` +
    recipes.slice().sort((a,b) => (a.name||'').localeCompare(b.name||'')).map(r =>
      `<option value="${escapeHtml(r.id)}" ${r.id === selectedId ? 'selected' : ''}>${escapeHtml(recipeDisplayLabel(r))}${fullCode(r) ? ' · ' + escapeHtml(fullCode(r)) : ''}</option>`
    ).join('');
}

// `count` consecutive months ending at `monthStr`, most recent first --
// e.g. monthsBackFrom('2026-10', 3) => ['2026-10','2026-09','2026-08'], and
// monthsBackFrom('2026-10', 0) => [] (the default -- see
// projectsByStatusMonthColumnCount's own comment). Powers Projects by
// Status' List view's month-comparison columns, whose count an admin can
// grow/shrink via the header row's +/x controls.
function monthsBetween(oldStr, newStr){
  const [y1, m1] = oldStr.split('-').map(Number), [y2, m2] = newStr.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
function monthsBackFrom(monthStr, count){
  const months = [];
  for(let i = 0; i < count; i++) months.push(i === 0 ? monthStr : previousMonthStr(months[months.length - 1]));
  return months;
}
// grid-template-columns for .proj-gallery-list-item/-header, sized to
// however many month columns are currently showing -- computed in JS
// rather than a CSS repeat(var(...)) because CSS repeat() can't take a
// count of 0 (the whole declaration goes invalid when it does, not just
// that term), and 0 is this feature's own default (see
// projectsByStatusMonthColumnCount's own comment).
// Projects by Status (List) is laid out like the team's Excel tracker: No. / Initiated by / Customer / Target Market /
// Owner / MHT Owner (PD) / Product Name / Date Received / Cooked / Factory / Overview, then the Monthly Update columns.
const PROJ_XL_COLS = [
  { label: 'No.', w: 46, sticky: 'no' }, { label: 'Project Code', w: 92, sticky: 'code' }, { label: 'Product Name', w: 230, sticky: 'name', key: 'name' }, { label: 'Reviewed', w: 82, key: 'reviewed' }, { label: 'Status', w: 118, key: 'status' }, { label: 'Priority', w: 96, key: 'priority' }, { label: 'Idea Image', w: 172 }, { label: 'Product Image', w: 172 }, { label: 'Initiated by', w: 96, key: 'initiatedBy' },
  { label: 'Customer', w: 130, key: 'customerName' }, { label: 'Target Market', w: 96, key: 'destinationCountry' }, { label: 'Category', w: 100, key: 'category' },
  { label: 'Owner', w: 96, key: 'ownerSalesRep' }, { label: 'PD-Owner', w: 100, key: 'responsiblePerson' },
  { label: 'Date Received', w: 100, key: 'requestDate' }, { label: 'Cooked', w: 72, key: 'cooked' }, { label: 'Factory', w: 100, key: 'factoryName' }, { label: 'Overview', w: 300 }
];
// Monthly updates shows every column. "Months only" is a shorter reading view: the project, the Reviewed tick, then the months.
const PROJ_XL_READ_COLS = [{ label: 'No.', w: 46, sticky: 'no' }, { label: 'Project', w: 320, sticky: 'name', key: 'name' }, { label: 'Reviewed', w: 96, key: 'reviewed' }];
const PROJ_MU_MONTHS_KEY = 'forgeProjMonthsOnly';
let projMuAllCols = true;
try{
  const saved = localStorage.getItem(PROJ_MU_MONTHS_KEY);
  projMuAllCols = saved === null ? !window.matchMedia('(max-width:700px), (max-height:500px)').matches : saved !== '1';   // a phone has no room for 18 columns
}catch(e){ /* storage blocked: every column */ }
let projMuOnlyMissing = false;   // only the projects with nothing written for this month yet
// with the widths dragged on this computer (col-resize.js); the Excel export keeps its own
const projXlCols = () => (projMuAllCols ? PROJ_XL_COLS : PROJ_XL_READ_COLS).map(c => ({ ...c, w: colWidth('projects', c.label, c.w) }));
const projXlFixedPx = () => projXlCols().reduce((s, c) => s + c.w, 0);
const projMuOldKey = () => projMuAllCols ? 'month' : 'monthRead';
const projMuOldColPx = () => colWidth('projects', projMuOldKey(), projMuAllCols ? PROJ_MU_OLD_COL_PX : 260);
// the company a short name stands for (from Reference Lists > Company Directory), for the tooltip
function initiatedByFullName(abbr){
  const a = String(abbr || '').trim().toLowerCase();
  if(!a) return '';
  const c = metaLists.customers.find(x => (x.abbr || '').trim().toLowerCase() === a);
  return c ? metaItemName(c) : '';
}
function cookedOptionsHtml(selected){
  return [['', '-'], ['done', '\u25CB Cooked'], ['partial', '\u25B3 Partly'], ['none', '\u2013 Not yet']]
    .map(([v, l]) => `<option value="${v}"${(selected || '') === v ? ' selected' : ''}>${l}</option>`).join('');
}
const COOKED_LABELS = {
  done:    { symbol: '\u25CB', title: 'Cooked' },
  partial: { symbol: '\u25B3', title: 'Partly cooked' },
  none:    { symbol: '\u2013', title: 'Not cooked yet' }
};
let projXlRowNo = 0;
function formatXlDate(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || '');
}
// Month columns that are actually rendered: the ones the admin chose to show (projectsByStatusMonthColumnCount)
// plus the older months up to the maximum, which sit past the right edge so the scrollbar (or a drag) reveals them.
// the month columns actually drawn: the rendered months minus the ones an admin hid
// The month columns, newest (this month) first. Choosing a month in the picker does NOT cut the other months away: the run
// always starts at this month and reaches back at least PROJ_MU_MAX_MONTH_COLUMNS months, further if the chosen month is older,
// and the table is simply scrolled to the chosen month's column (see projMuScrollToMonth).
function projMuMonths(selectedMonth){
  if(projMuRenderedCount() === 0) return [];
  const newest = bangkokMonthStr();
  const span = Math.max(projMuRenderedCount(), selectedMonth ? monthsBetween(selectedMonth, newest) + 1 : 0, projMuMinSpan);
  return monthsBackFrom(newest, Math.min(36, span)).filter(m => !projectsByStatusHiddenMonths.has(m));
}
function projMuRenderedCount(){
  return PROJ_MU_MAX_MONTH_COLUMNS;
}
// Month columns: the first (newest) month is wide and read in full; the older ones are narrow and short.
// The newest column is at least PROJ_MU_LATEST_COL_PX wide, or takes the room left once the older visible columns are placed.
const PROJ_MU_LATEST_COL_PX = 420;
const PROJ_MU_OLD_COL_PX = 200;
function projMuLatestColWidth(){
  // short screen, Months only: the newest month takes exactly what is left, so its button is on screen
  if(projShortMQ.matches && !projMuAllCols) return `max(240px, calc(100cqw - ${projXlFixedPx()}px))`;
  const own = colWidth('projects', 'latest');
  if(own) return `${own}px`;
  const v = Math.max(1, Math.min(projMuAllCols ? projectsByStatusMonthColumnCount : 3, projMuMonths(projectsByStatusMonth).length));
  return `max(${PROJ_MU_LATEST_COL_PX}px, calc(100cqw - ${projXlFixedPx()}px - ${(v - 1) * projMuOldColPx()}px))`;
}
function projMuListGridColumns(){
  const n = projMuMonths(projectsByStatusMonth).length;
  return projXlCols().map(c => `${c.w}px`).join(' ') + (n > 0 ? ` ${projMuLatestColWidth()}` : '') + (n > 1 ? ` repeat(${n - 1}, ${projMuOldColPx()}px)` : '');
}
// Total width of the list; anything wider than the box scrolls sideways.
function projMuListMinWidth(){
  const n = projMuMonths(projectsByStatusMonth).length;
  return n > 0 ? `calc(${projXlFixedPx()}px + ${projMuLatestColWidth()} + ${(n - 1) * projMuOldColPx()}px)` : `${projXlFixedPx()}px`;
}
// new widths put straight onto the drawn table (no redraw while dragging)
function projApplyColWidths(){
  const head = document.querySelector('.proj-xl-header');
  if(!head) return;
  const inner = head.parentElement, template = projMuListGridColumns();
  inner.style.minWidth = projMuListMinWidth();
  inner.querySelectorAll('.proj-xl-header, .proj-xl-row').forEach(r => { r.style.gridTemplateColumns = template; });
  // the frozen name column starts after No. and Project Code, however wide Code is now
  const cols = projXlCols(), code = cols.find(c => c.sticky === 'code');
  const left = code && colWidth('projects', code.label) ? `${cols[0].w + code.w}px` : '';
  inner.querySelectorAll('.pl-sticky-name').forEach(c => { c.style.left = left; });
}
function wireProjColResize(){
  const head = document.querySelector('.proj-xl-header');
  if(!head) return;
  const cols = projXlCols();
  [...head.children].forEach((cell, i) => {
    const col = cols[i];
    if(col?.sticky === 'no') return;
    const key = col ? col.label : i === cols.length ? 'latest' : projMuOldKey();
    const set = width => { setColWidth('projects', key, width); projApplyColWidths(); };
    addGrip(cell, {
      start: () => { const from = cell.offsetWidth; return dx => set(clampWidth(from + dx, col?.sticky === 'name' ? 160 : 60, 900)); },
      reset: () => set(null)
    });
  });
  projApplyColWidths();
}
// Stand-in horizontal scrollbar pinned to the bottom of the screen (the real one sits under the whole project
// list, out of reach), kept in sync with the list so dragging either moves both; the scroll position survives
// the re-renders that every click on this card triggers.
let projMuScrollLeft = 0;
// Keep the column headings in view while the page scrolls down through a long list. position:sticky can't do it here
// (the table scrolls sideways, which makes it its own scroll container), so the heading row is slid down by hand.
// "Reviewed 12 / 47": how many of the projects in the list have been ticked as checked
const projReviewListAll = () => projects.filter(p => isProjectCurrentlyVisible(p) && projectMatchesCategoryFilter(p));
const projReviewedList = () => projReviewListAll().filter(p => p.reviewed);
function projReviewCountText(){
  return `Reviewed ${projReviewedList().length} / ${projReviewListAll().length}`;
}
let projMuMinSpan = 0;   // grows when the arrow keys walk past the oldest month column: further months are added on the right
let projMuScrollToMonth = null;   // a month the table should scroll to after the next draw (the picker / arrows set it)
let projListZoom = 1;      // zoom of the Projects by Status (List) table (Ctrl + wheel, the - / + buttons, Fit width)
let projListFull = false;  // the table's card fills the whole app window
const ICON_PROJ_EXPAND = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg> Fill the window';
const ICON_PROJ_COLLAPSE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg> Back to normal size';
// Height of the bar pinned across the top of the page. On a computer the menu runs down the left side, so nothing is pinned there.
function pinnedBarHeight(){
  const nav = document.querySelector('.top-navbar');
  return nav && getComputedStyle(nav).display !== 'none' && nav.offsetWidth > window.innerWidth / 2 ? nav.offsetHeight : 0;
}
function projMuStickHeader(){
  const box = document.querySelector('.proj-mu-hscroll');
  const head = box?.querySelector('.proj-xl-header');
  if(!box || !head) return;
  const full = box.closest('.proj-card-full');   // expanded: the headings stick to the top of that window, not under the navbar
  const topEdge = full ? full.getBoundingClientRect().top : pinnedBarHeight();
  const r = box.getBoundingClientRect();
  const shift = Math.max(0, Math.min(topEdge - r.top, r.height - head.getBoundingClientRect().height - 60));
  head.style.transform = shift > 0 ? `translateY(${shift / projListZoom}px)` : '';   // the heading row sits inside the zoomed table, so its own pixels are zoomed too
  head.classList.toggle('proj-xl-header-stuck', shift > 0);
}
// Arrow keys move the marked month box from box to box like cells in Excel (left / right = the next / previous month, up / down =
// the project above / below); Enter or F2 opens the marked box for editing.
// the cell cursor: { id, idx, month } -- idx is the cell's position in its row, month is set for the month boxes (they can shift)
let projCursor = null;
function projCellId(cell){
  const row = cell.closest('.proj-xl-row');
  let c = cell;
  while(c.parentElement && c.parentElement !== row) c = c.parentElement;
  return { id: row.dataset.rowId, idx: [...row.children].indexOf(c), month: c.classList.contains('proj-mu-cell') ? c.dataset.month : '' };
}
function projCursorCell(){
  if(!projCursor) return null;
  const row = document.querySelector(`.proj-xl-row[data-row-id="${CSS.escape(projCursor.id)}"]`);
  if(!row) return null;
  if(projCursor.month) return row.querySelector(`.proj-mu-cell[data-month="${CSS.escape(projCursor.month)}"]`);
  return row.children[projCursor.idx] || null;
}
function projApplyCursor(){
  document.querySelectorAll('.proj-xl-row > .pl-cell-marked').forEach(c => c.classList.remove('pl-cell-marked'));
  projCursorCell()?.classList.add('pl-cell-marked');
  paintProjRange();
}

// ---- copy / paste for the selected block of cells (projects-range.js) ----
function projCellText(cell){
  if(cell.classList.contains('proj-mu-cell')) return (cell.querySelector('.proj-mu-cell-text')?.textContent || '').trim();
  const p = projects.find(x => x.id === cell.closest('.proj-xl-row').dataset.rowId);
  if(cell.matches('.proj-gallery-list-identity')) return p?.name || '';
  if(cell.matches('.pl-review')) return p?.reviewed ? 'Yes' : '';
  if(cell.matches('.pl-imgcell')) return '';
  const field = cell.dataset.editField;
  const cfg = PROJ_CELL_EDITORS[field];
  if(!p || !cfg) return cell.textContent.trim();
  const value = String((field === 'status' ? (p.status || PROJECT_STATUSES[0]) : p[field]) || '');
  if(cfg.kind === 'date') return formatXlDate(value);
  if(cfg.kind === 'select') return value ? (cfg.options().find(o => o[0] === value)?.[1] || value) : '';
  return value;
}
// a pasted text as the field's stored value; undefined = not a value this field can take
function projPasteValue(field, cfg, raw){
  const text = String(raw).trim();
  if(cfg.kind === 'area') return text.replace(/\r\n/g, '\n');
  if(cfg.kind === 'text') return text.replace(/\s*\n\s*/g, ' ');
  if(cfg.kind === 'date'){
    if(!text) return '';
    const named = /^(\d{4}) ([A-Za-z]{3}) (\d{1,2})$/.exec(text), mon = named ? 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(named[2].toLowerCase()) / 3 + 1 : 0;
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(mon ? `${named[1]}-${mon}-${named[3]}` : text), dmy = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(text);
    if(!iso && !dmy) return undefined;
    let [y, m, day] = iso ? [+iso[1], +iso[2], +iso[3]] : [+dmy[3], +dmy[2], +dmy[1]];
    if(y > 2400) y -= 543;   // a Buddhist-era year from a Thai spreadsheet
    const date = new Date(Date.UTC(y, m - 1, day));
    return date.getUTCMonth() === m - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : undefined;
  }
  const options = cfg.options(), plain = s => String(s).toLowerCase().replace(/^[\u25CB\u25B3\u2013-]\s+/, '').trim();
  if(!text || text === '-' || text === '—') return options.some(o => o[0] === '') ? '' : undefined;
  if(field === 'cookedStatus'){ const k = Object.keys(COOKED_LABELS).find(x => COOKED_LABELS[x].symbol === text); if(k) return k; }
  const hit = options.find(o => o[0] && (plain(o[0]) === plain(text) || plain(o[1]) === plain(text)))
    || (field === 'priority' && options.find(o => PROJECT_PRIORITIES.find(x => x.key === o[0])?.short.toLowerCase() === plain(text)));
  return hit ? hit[0] : undefined;
}
// write one value per change and log it; only where the field still holds what `expect` says (so Undo never overwrites a later edit)
function writeProjFields(list, value, expect){
  let done = 0;
  new Set(list.map(c => c.id)).forEach(id => {
    const p = projects.find(x => x.id === id);
    if(!p || lockedByOther('project', id)) return;
    const mine = list.filter(c => c.id === id && (!expect || String(p[c.field] || '') === String(expect(c))));
    if(!mine.length) return;
    const before = snapshotMainFields(p, PROJECT_DIFF_FIELDS);
    mine.forEach(c => { p[c.field] = value(c); });
    done += mine.length;
    scheduleProjectSave(p);
    logActivityEvent('updated', 'project', p.name || 'Untitled project', diffMainFields(before, p, PROJECT_DIFF_FIELDS));
  });
  clearProjRange();   // a new status or priority can move rows, so the old block no longer means anything
  renderProjectsList();
  return done;
}
// The same rules as editing one cell: password once for the whole paste, then an Undo bar.
function pasteIntoProjCells(pairs){
  const changes = [], bad = [], locked = new Set();
  let skipped = 0;
  pairs.forEach(([cell, raw]) => {
    const field = cell.dataset.editField, cfg = PROJ_CELL_EDITORS[field];
    const p = projects.find(x => x.id === cell.closest('.proj-xl-row').dataset.rowId);
    if(!p || !cfg || p.isUnassignedBucket){ skipped++; return; }
    const label = PROJECT_DIFF_FIELDS[field] || field, name = p.name || 'Untitled project';
    const to = projPasteValue(field, cfg, raw);
    if(to === undefined){ bad.push(`${label}: "${String(raw).trim().slice(0, 30)}"`); return; }
    const from = String((field === 'status' ? (p.status || PROJECT_STATUSES[0]) : p[field]) || '');
    if(to === from) return;
    if(projectEditingId === p.id || lockedByOther('project', p.id)){ locked.add(name); return; }
    const show = v => (cfg.kind === 'select' ? cfg.options().find(o => o[0] === v)?.[1] : v) || '(blank)';
    changes.push({ id: p.id, field, to, old: p[field] === undefined ? '' : p[field], line: `${name} · ${label}: ${show(from).slice(0, 40)} \u2192 ${show(to).slice(0, 40)}` });
  });
  const notes = [
    bad.length ? `Not accepted (${bad.length}): ${bad.slice(0, 3).join(', ')}` : '',
    locked.size ? `Being edited, left as they are: ${[...locked].slice(0, 3).join(', ')}` : '',
    skipped ? `${skipped} cell${skipped > 1 ? 's' : ''} cannot be pasted into (name, photos, monthly updates)` : ''
  ].filter(Boolean);
  if(!changes.length){ tell(['Nothing to change.', ...notes].join('\n\n')); return; }
  const count = new Set(changes.map(c => c.id)).size;
  const what = `${changes.length} cell${changes.length > 1 ? 's' : ''} in ${count} project${count > 1 ? 's' : ''}`;
  const apply = () => {
    const done = writeProjFields(changes, c => c.to);
    showProjUndoToast(done === changes.length ? `Pasted ${what}` : `Pasted ${done} of ${changes.length} cells`, () => writeProjFields(changes, c => c.old, c => c.to) > 0);
  };
  const lines = changes.slice(0, 8).map(c => c.line);
  if(changes.length > 8) lines.push(`and ${changes.length - 8} more`);
  requestAuthConfirm('Confirm paste', [`Change ${what}? Enter your password to save.`, '', ...lines, ...(notes.length ? ['', ...notes] : [])].join('\n'), apply);
}

// Enter / F2 on the marked cell: the same as a double-click on it
function projCursorActivate(cell){
  if(cell.classList.contains('proj-mu-cell')){ openProjMuQuickEdit(cell.dataset.projectId, cell.dataset.month); return; }
  if(cell.matches('.pl-editable[data-edit-field]')){ startProjCellEdit(cell); return; }
  if(cell.matches('.pl-imgcell[data-img-key]')){ openProjImagePopup(projects.find(x => x.id === cell.dataset.projectId), cell.dataset.imgKey); return; }
  if(cell.matches('[data-gallery-project-id]')){ cell.click(); return; }
  cell.querySelector('.pl-review-cb')?.click();
}
// scroll so the box is not hidden behind the frozen columns, the pinned headings or the edges of the window
function projMuRevealCell(cell){
  const scroll = cell.closest('.proj-mu-hscroll');
  const frozen = scroll && scroll.querySelector('.proj-xl-header .pl-sticky-name');
  if(scroll && frozen && !cell.classList.contains('pl-sticky')){
    const r = cell.getBoundingClientRect(), s = scroll.getBoundingClientRect(), edge = frozen.getBoundingClientRect().right + 8;
    if(r.left < edge) scroll.scrollLeft -= edge - r.left;
    else if(r.right > s.right - 8) scroll.scrollLeft += r.right - (s.right - 8);
  }
  const head = document.querySelector('.proj-xl-header');
  const top = pinnedBarHeight() + (head ? head.getBoundingClientRect().height : 0) + 6;
  const rr = cell.getBoundingClientRect();
  if(rr.top < top) window.scrollBy(0, rr.top - top);
  else if(rr.bottom > window.innerHeight - 34) window.scrollBy(0, rr.bottom - (window.innerHeight - 34));
}
let projMuKeysWired = false;
function wireProjMuKeys(){
  if(projMuKeysWired) return;
  projMuKeysWired = true;
  wireProjRange({
    cursor: () => projCursor,
    setCursor: at => { projCursor = at; projApplyCursor(); },
    cellId: projCellId,
    cellOf: at => {
      const saved = projCursor;
      projCursor = at;
      const cell = projCursorCell();
      projCursor = saved;
      return cell;
    },
    cellText: projCellText,
    reveal: projMuRevealCell,
    paste: pasteIntoProjCells,
    note: message => showProjUndoToast(message, null, 2500)
  });
  // did the focus arrive with Tab? After a mouse click the arrow keys must keep scrolling the page as before
  let tabbedIn = false;
  document.addEventListener('keydown', e => { if(e.key === 'Tab') tabbedIn = true; }, true);
  document.addEventListener('pointerdown', () => { tabbedIn = false; }, true);
  document.addEventListener('keydown', e => {
    if(e.ctrlKey || e.metaKey || e.altKey) return;
    if(e.target.closest?.('input, textarea, select, [contenteditable="true"], .pl-inline') || document.querySelector('.modal-overlay.open, .pcf-pop, .ask-overlay')) return;
    if((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, a')) return;   // a focused button keeps its own Enter
    // reached with Tab: the first arrow (or Enter) puts the cursor on the first project's name
    if(tabbedIn && e.target.matches?.('.proj-mu-hscroll') && !projCursorCell() && (e.key.startsWith('Arrow') || e.key === 'Enter')){
      const first = document.querySelector('.proj-xl-row');
      const start = first && (first.querySelector(':scope > .pl-sticky-name') || first.children[1]);
      if(!start) return;
      e.preventDefault();
      projCursor = projCellId(start);
      projApplyCursor(); projMarkRow(first, true); projMuRevealCell(start);
      return;
    }
    if(!projCursor) return;
    const keys = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    const cur = projCursorCell();
    if(!cur) return;
    if(e.key === 'Enter' || e.key === 'F2'){ e.preventDefault(); projCursorActivate(cur); return; }
    const move = keys[e.key];
    if(!move) return;
    e.preventDefault();
    const row = cur.closest('.proj-xl-row');
    const kids = [...row.children], col = kids.indexOf(cur);
    let target = null;
    if(move[1]){
      const c = col + move[1];
      if(c >= 1 && kids[c]) target = kids[c];   // the No. cell (first) is not part of the cursor's range
      else if(c < 1) return;
    }else{
      const rows = [...document.querySelectorAll('.proj-xl-row')], at = rows.indexOf(row) + move[0];
      target = rows[at] ? rows[at].children[col] || null : null;
    }
    if(!target && move[1] > 0 && cur.classList.contains('proj-mu-cell')){
      // past the oldest month column: add the next older month (skipping any the admin removed) and move onto it
      const cells = row.querySelectorAll('.proj-mu-cell');
      const newest = bangkokMonthStr();
      let older = previousMonthStr(cells[cells.length - 1].dataset.month);
      for(let i = 0; i < 36 && projectsByStatusHiddenMonths.has(older); i++) older = previousMonthStr(older);
      const span = monthsBetween(older, newest) + 1;
      if(span > 36 || projectsByStatusHiddenMonths.has(older)) return;
      projMuMinSpan = Math.max(projMuMinSpan, span);
      projCursor = { id: projCursor.id, idx: -1, month: older };
      renderProjectsList();
      target = projCursorCell();
    }
    if(!target) return;
    projCursor = projCellId(target);
    projApplyCursor();
    projMuRevealCell(target);
  });
}
let projMuStickWired = false;
function wireProjMuScrollbar(root){
  if(!projMuStickWired){
    projMuStickWired = true;
    wireProjMuKeys();
    document.addEventListener('scroll', projMuStickHeader, true);
    window.addEventListener('resize', projMuStickHeader);
  }
  const scroll = root.querySelector('.proj-mu-hscroll');
  const proxy = root.querySelector('#projMuScrollbarProxy');
  const inner = root.querySelector('#projMuScrollbarProxyInner');
  if(scroll){
    const card = scroll.closest('.dash-card');
    const table = scroll.querySelector('.proj-mu-hscroll-inner');
    const pct = root.querySelector('.proj-zoom-pct');
    card?.classList.toggle('proj-card-full', projListFull);
    document.body.classList.toggle('proj-fullopen', projListFull);
    if(table && projListZoom !== 1) table.style.zoom = String(projListZoom);
    const setZoom = (z, ox, oy) => {
      z = Math.min(2, Math.max(0.2, Math.round(z * 100) / 100));
      const old = projListZoom;
      if(z === old || !table) return;
      projListZoom = z;
      table.style.zoom = z === 1 ? '' : String(z);
      scroll.scrollLeft = (scroll.scrollLeft + ox) * (z / old) - ox;   // keep the spot under the pointer where it is
      if(pct) pct.textContent = Math.round(z * 100) + '%';
      projMuStickHeader();
    };
    scroll.addEventListener('wheel', e => {
      if(!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(projListZoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - scroll.getBoundingClientRect().left, 0);
    }, { passive: false });
    root.querySelector('[data-role="proj-zoom-in"]')?.addEventListener('click', () => setZoom(projListZoom * 1.15, scroll.clientWidth / 2, 0));
    root.querySelector('[data-role="proj-zoom-out"]')?.addEventListener('click', () => setZoom(projListZoom / 1.15, scroll.clientWidth / 2, 0));
    root.querySelector('[data-role="proj-zoom-reset"]')?.addEventListener('click', () => setZoom(1, 0, 0));
    root.querySelector('[data-role="proj-zoom-fit"]')?.addEventListener('click', () => {
      if(!table) return;
      table.style.zoom = '';
      const natural = table.scrollWidth;   // the table's width at 100%
      const wanted = Math.floor((scroll.clientWidth / natural) * 100) / 100;
      projListZoom = 1;
      scroll.scrollLeft = 0;
      setZoom(Math.min(1, wanted), 0, 0);
      if(pct) pct.textContent = Math.round(projListZoom * 100) + '%';
    });
    root.querySelector('[data-role="proj-expand"]')?.addEventListener('click', e => {
      projListFull = !projListFull;
      card?.classList.toggle('proj-card-full', projListFull);
      document.body.classList.toggle('proj-fullopen', projListFull);
      placeProjListTools();
      toggleProjMenu(null);
      e.currentTarget.innerHTML = projListFull ? ICON_PROJ_COLLAPSE : ICON_PROJ_EXPAND;
      e.currentTarget.title = projListFull ? 'Back to the normal size (Esc)' : 'Fill the whole app window';
      projMuStickHeader();
    });
    if(!window.__projFullEsc){
      window.__projFullEsc = true;
      document.addEventListener('keydown', e => {
        if(e.key !== 'Escape' || !projListFull) return;
        if(e.target.closest?.('.pl-inline, input, textarea, select') || document.querySelector('.modal-overlay.open')) return;
        document.querySelector('[data-role="proj-expand"]')?.click();
      });
    }
  }else{
    document.body.classList.remove('proj-fullopen');
  }
  projMuStickHeader();
  if(!scroll || !proxy || !inner) return;
  const sync = () => {
    proxy.style.display = scroll.scrollWidth > scroll.clientWidth + 1 ? 'block' : 'none';
    inner.style.width = scroll.scrollWidth + 'px';
  };
  scroll.addEventListener('scroll', () => { proxy.scrollLeft = scroll.scrollLeft; projMuScrollLeft = scroll.scrollLeft; });
  proxy.addEventListener('scroll', () => { scroll.scrollLeft = proxy.scrollLeft; });
  sync();
  scroll.scrollLeft = projMuScrollLeft;
  proxy.scrollLeft = scroll.scrollLeft;
  // go to the column of the month that was chosen, right after the frozen columns; the page itself opens at the first column
  if(projMuScrollToMonth){
    const month = projMuScrollToMonth;
    projMuScrollToMonth = null;
    const head = scroll.querySelector(`.proj-xl-header .proj-mu-cell-header[data-month="${month}"]`);
    const frozen = scroll.querySelector('.proj-xl-header .pl-sticky-name');
    if(head && frozen){
      scroll.scrollLeft += head.getBoundingClientRect().left - frozen.getBoundingClientRect().right - 8;
      proxy.scrollLeft = scroll.scrollLeft;
      projMuScrollLeft = scroll.scrollLeft;
    }
  }
  if(typeof ResizeObserver !== 'undefined'){
    const ro = new ResizeObserver(sync);
    ro.observe(scroll);
    const grid = scroll.firstElementChild;
    if(grid) ro.observe(grid);
  }
}
// Several monthlySummaries entries can share one month (logged twice, or
// moved into a month that already had its own entry via the quick-edit
// popup's month field) -- this resolves which one "wins" for display/
// editing: whichever was most recently SAVED (updatedAt, set on every
// create/edit/move), not whichever happens to have the oldest/newest
// createdAt. Sorting by createdAt instead of updatedAt was the actual bug
// behind an entry that was just moved into a month seemingly vanishing --
// the cell kept showing whichever entry was created first/last in the
// app's history, never whichever was just acted on. Shared by the cell's
// own display (projectMonthUpdateInfo below), the quick-edit popup's own
// lookup (so it always edits the exact entry the cell is showing, not a
// different one that happens to share the same month), and the cell's
// photo-preview click handler.
function latestMonthlySummaryForMonth(p, monthStr){
  const entries = (p.monthlySummaries || [])
    .map(migrateMonthlySummary)
    .filter(ms => ms.month === monthStr);
  if(!entries.length) return null;
  return [...entries].sort((a,b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))[0];
}
// Monthly Update comparison (List view, per request): reads p.monthlySummaries
// -- its own array, deliberately separate from Activities Updates'
// p.monthlyUpdates (see blankProject's comment in projects-data.js for
// why) -- filtered to entries whose own `month` field matches.
function projectMonthUpdateInfo(p, monthStr){
  const latest = latestMonthlySummaryForMonth(p, monthStr);
  if(!latest) return null;
  return {
    // the Monthly Update cells (and their Excel export) show the English version only; Thai / Japanese stay in the
    // project's own Monthly Updates and the quick-edit window
    text: (monthlyLangsOf(latest).En || '').trim() || '—',
    recordedAt: latest.updatedAt || latest.createdAt,
    createdBy: latest.updatedBy || latest.createdBy || '',
    photos: latest.photos || []
  };
}
// Monthly Update's quick-edit popup (per request) -- lets a cell in
// Projects by Status' List view be edited right there instead of needing
// to open the project and find its own Monthly Updates section. Reads
// and writes the exact same p.monthlySummaries entry that section itself
// would, so the two stay in sync automatically -- no separate state to
// drift. The month input auto-fills with whichever cell was clicked but
// stays editable (per request) -- Save reads whatever month is in that
// field at that point, not necessarily the one it opened with, so a
// wrong cell or a late-logged update can be retargeted without closing
// and re-opening on a different cell. Retargeting is tracked by the
// opened entry's own id (entryId below), not by month (per request: if
// the month is changed, Save must MOVE that same entry to the new month
// -- not leave the old month's entry sitting there unchanged while also
// creating a second one at the new month).
function openProjMuQuickEdit(projectId, month){
  const p = projects.find(x => x.id === projectId);
  if(!p || !mayEdit('project', p.id)) return;
  const existing = latestMonthlySummaryForMonth(p, month);
  projMuQuickEditContext = { projectId, entryId: existing ? existing.id : null };
  projMuQuickEditDraftPhotos = existing ? [...existing.photos] : [];
  document.getElementById('projMuQuickEditProjectName').textContent = p.name || 'Untitled project';
  document.getElementById('projMuQuickEditMonthInput').value = month;
  document.getElementById('projMuQuickEditMonthInput').max = bangkokTodayStr().slice(0,7);
  document.getElementById('projMuQuickEditLangs').innerHTML = monthlyLangTextareasHtml('proj-mu-quick', existing ? monthlyLangsOf(existing) : {});
  // First author + last editor, each with their date/time (per request) --
  // blank for a month with no entry yet. An entry that was never edited
  // reads the same on both lines (updatedBy only fills in on an edit).
  const metaEl = document.getElementById('projMuQuickEditMeta');
  const metaLine = (label, who, when) => `<div>${label} <b>${escapeHtml(who) || EMPTY}</b>${when ? ' · ' + escapeHtml(formatActivityDateTime(when)) : ''}</div>`;
  metaEl.innerHTML = existing
    ? metaLine('First entered by', existing.createdBy, existing.createdAt) + metaLine('Last edited by', existing.updatedBy || existing.createdBy, existing.updatedAt || existing.createdAt)
    : '';
  const photosEditorEl = document.getElementById('projMuQuickEditPhotosEditor');
  photosEditorEl.innerHTML = `
    <div class="mu-attachments-chiplist proj-mu-photos-grid"></div>
    <label class="btn btn-sm mu-attach-btn">${icon('paperclip', 14)} Add Photo<input type="file" class="mu-attach-input" accept="image/*" multiple style="display:none;"></label>
  `;
  wireMuAttachmentEditor(photosEditorEl, () => projMuQuickEditDraftPhotos, null, PROJ_MU_QUICK_EDIT_MAX_PHOTOS);
  document.getElementById('projMuQuickEditModalOverlay').classList.add('open');
}
function closeProjMuQuickEdit(){
  document.getElementById('projMuQuickEditModalOverlay').classList.remove('open');
  projMuQuickEditContext = null;
  projMuQuickEditDraftPhotos = [];
}
async function saveProjMuQuickEdit(){
  if(!projMuQuickEditContext) return;
  const { projectId, entryId } = projMuQuickEditContext;
  let p = projects.find(x => x.id === projectId);
  if(!p) { closeProjMuQuickEdit(); return; }
  const month = document.getElementById('projMuQuickEditMonthInput').value;
  if(!/^\d{4}-\d{2}$/.test(month)){
    tell('Please pick a valid month.');
    return;
  }
  const langs = readMonthlyLangs(document.getElementById('projMuQuickEditLangs'), 'proj-mu-quick');
  const text = composeMonthlyText(langs);
  if(!Array.isArray(p.monthlySummaries)) p.monthlySummaries = [];
  // Looked up by the entry's own id (the one this popup was opened on),
  // never by month -- so changing the month field moves that SAME entry
  // instead of leaving it behind at the old month and creating a second
  // one at the new month.
  let existing = entryId ? p.monthlySummaries.find(ms => ms.id === entryId) : null;
  // Per request: if this save is landing on a month that already has a
  // DIFFERENT entry (a genuine move into an occupied month, or typing a
  // fresh entry and then picking an already-used month before saving),
  // confirm before overwriting it -- showing what's there now and what
  // would replace it. This is exactly the scenario that silently erased
  // Tamakoyaki's own September data earlier: two entries ended up sharing
  // a month with no warning, and the wrong one won. Confirming "No" aborts
  // the whole save untouched; confirming "OK" removes the conflicting
  // entry so there's only ever one entry per month again, never two
  // silently sharing it.
  const conflict = p.monthlySummaries.find(ms => (ms.month || '') === month && ms.id !== existing?.id);
  if(conflict && (!existing || existing.month !== month)){
    const truncate = s => s && s.length > 160 ? s.slice(0, 160) + '…' : s;
    const oldPreview = truncate(conflict.text) || '(no text -- photos only)';
    const newPreview = truncate(text) || '(no text -- photos only)';
    const ok = await askConfirm(
      `${formatMonthYear(month)} already has an update saved:\n\n"${oldPreview}"\n\nSaving here will replace it with:\n\n"${newPreview}"\n\nOverwrite it?`, { title: 'Overwrite the saved update?', ok: 'Overwrite', danger: true }
    );
    if(!ok) return;
    p = projects.find(x => x.id === projectId) || p;   // it may have changed while the pop-up was open
    if(!Array.isArray(p.monthlySummaries)) p.monthlySummaries = [];
    existing = entryId ? p.monthlySummaries.find(ms => ms.id === entryId) : null;
    p.monthlySummaries = p.monthlySummaries.filter(ms => ms.id !== conflict.id);
  }
  if(existing){
    const before = existing.text || '';
    const beforeMonth = existing.month;
    existing.month = month;
    existing.text = text;
    existing.textEn = langs.En; existing.textTh = langs.Th; existing.textJa = langs.Ja;
    existing.photos = projMuQuickEditDraftPhotos;
    existing.updatedBy = currentUser?.email || '';
    existing.updatedAt = Date.now();
    if(beforeMonth !== month){
      logActivityEvent('updated', 'project', p.name || 'Untitled project', [{
        field: 'Monthly Updates', before: `${formatMonthYear(beforeMonth)}: "${before}"`, after: `Moved to ${formatMonthYear(month)}: "${text}"`
      }]);
    }else if(before !== text){
      logActivityEvent('updated', 'project', p.name || 'Untitled project', [{ field: `Monthly Update (${formatMonthYear(month)})`, before, after: text }]);
    }
  } else if(text || projMuQuickEditDraftPhotos.length){
    const ms = blankMonthlySummary(month, text, langs);
    ms.photos = projMuQuickEditDraftPhotos;
    p.monthlySummaries.push(ms);
    logActivityEvent('updated', 'project', p.name || 'Untitled project', [{
      field: 'Monthly Updates', before: '(no entry)', after: `Added for ${formatMonthYear(month)}: "${text}"`
    }]);
  }
  scheduleProjectSave(p);
  closeProjMuQuickEdit();
  renderProjectsList();
}
// One Monthly Update comparison cell -- `variant` is 'selected' (bold
// text, per request) or 'previous' (light grey background, per request).
// Text clamps to ~3 lines with a "See more" toggle for anything longer
// (wired in wireProjectsByStatusCardClicks, which measures each cell's
// own text after insertion and only shows the toggle when it's actually
// truncated). The whole cell is clickable (per request) -- opens
// projMuQuickEditModalOverlay to add/edit that project's Monthly Update
// for that exact month, whether it's the selected or the previous one;
// "See more" stops its own click from also triggering that (see its own
// listener).
// 'Blocked / On Hold' -> 'blocked-on-hold': the row's data-status, which style.css turns into the colour of its month boxes
// The OneDrive folder of a project: a web link (https) the person pastes once; the Folder button then opens it in a new tab.
function projectFolderLink(v){
  try{ const u = new URL(String(v || '').trim()); return u.protocol === 'https:' ? u.href : ''; }
  catch(e){ return ''; }
}
// This PC's OneDrive folder (e.g. C:\Users\you\OneDrive - Maruha Holdings (Thailand)): asked once, kept in this browser only.
const LOCAL_ONEDRIVE_KEY = 'forge.localOneDriveRoot';
function localOneDriveRoot(){
  try{ return localStorage.getItem(LOCAL_ONEDRIVE_KEY) || ''; }catch(e){ return ''; }
}
async function askLocalOneDriveRoot(suggest){
  const v = await askText(`Paste the path of your OneDrive folder on this computer.\n\nIn File Explorer, right-click the "OneDrive - …" folder, choose Copy as path, and paste it here. It looks like:\nC:\\Users\\you\\OneDrive - Maruha Holdings (Thailand)\n\n(Asked once on this computer.)`, localOneDriveRoot() || suggest || '', { title: 'OneDrive folder on this computer', ok: 'Save' });
  if(v === null) return false;
  const root = v.trim().replace(/^"+|"+$/g, '').replace(/[\\/]+$/, '');
  if(!/^[A-Za-z]:\\/.test(root)){ tell('That is not a folder path. It must start with a drive letter, like C:\\'); return false; }
  try{ localStorage.setItem(LOCAL_ONEDRIVE_KEY, root); }catch(e){ tell('This browser does not allow saving it.'); return false; }
  return true;
}
// The part of a OneDrive web link below the library root ("Documents"), e.g. 00_R&D Sharing\...\Project X -- the same place on this PC
// under its OneDrive folder. Links from the address bar have it; "Copy link" share links (/:f:/) do not.
function projectFolderRelPath(url){
  try{
    const u = new URL(url);
    const p = u.searchParams.get('id') || decodeURIComponent(u.pathname);
    const m = p.match(/\/(?:Documents|Shared Documents)\/(.+?)\/?$/i);
    if(m) return m[1].split('/').filter(Boolean).join('\\');
    // another library name (e.g. a translated one): /personal/<user>/<library>/<folders...> or /sites/<site>/<library>/<folders...>
    const parts = p.split('/').filter(Boolean);
    return /^(personal|sites|teams)$/i.test(parts[0] || '') && parts.length > 3 ? parts.slice(3).join('\\') : '';
  }catch(e){ return ''; }
}
// What a pasted folder value means: a Windows path (File Explorer > Copy as path) or a OneDrive web address
function projectFolderTarget(v){
  v = String(v || '').trim().replace(/^"+|"+$/g, '');
  if(/^[A-Za-z]:\\/.test(v)){
    const abs = v.replace(/\\+$/, '');
    const m = abs.match(/^([A-Za-z]:\\Users\\[^\\]+\\OneDrive[^\\]*)\\(.+)$/i);   // inside the OneDrive folder: the same place on any PC
    return m ? { kind: 'local', abs, root: m[1], rel: m[2] } : { kind: 'local', abs, root: '', rel: '' };
  }
  const url = projectFolderLink(v);
  return url ? { kind: 'web', url } : null;
}
// search-ms is Windows' own link type for File Explorer: the browser asks once "Open Windows Explorer?"
function openLocalFolder(path){
  window.location.href = 'search-ms:displayname=' + encodeURIComponent(path.split('\\').pop()) + '&crumb=location:' + encodeURIComponent(path);
}
async function openProjectFolder(p){
  let target = projectFolderTarget(p.folderUrl);
  if(!target){
    const v = await askText(`Paste the OneDrive folder link of "${p.name || 'this project'}".\n\nOpen the folder in OneDrive on the web and copy the address from the browser's address bar (or use Share > Copy link).`, '', { title: 'Project folder link', ok: 'Save' });
    if(v === null) return;
    target = projectFolderTarget(v);
    if(!target){ tell('That is not a web link. It must start with https://'); return; }
    const latest = projects.find(i => i.id === p.id) || p;   // it may have changed while the pop-up was open
    const before = latest.folderUrl || '';
    latest.folderUrl = v.trim().replace(/^"+|"+$/g, '');
    scheduleProjectSave(latest);
    logActivityEvent('updated', 'project', latest.name || 'Untitled project', [{ field: 'Project folder', before, after: latest.folderUrl }]);
    renderProjectsList();
  }
  if(target.kind === 'local'){
    if(!target.rel){ openLocalFolder(target.abs); return; }   // outside OneDrive: used as it is
    if(!localOneDriveRoot() && !await askLocalOneDriveRoot(target.root)) return;
    openLocalFolder(localOneDriveRoot() + '\\' + target.rel);
    return;
  }
  window.open(target.url, '_blank', 'noopener');   // a web link: the same for everyone, on any computer
}
function projStatusSlug(status){
  return String(status || PROJECT_STATUSES[0]).toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-+|-+$/g, '');
}
// the month box that was last clicked (marked); double-click a box to add / edit its update
function renderProjMuCell(info, variant, projectId, month, isLatest){
  const dataAttrs = `data-role="proj-mu-cell-click" data-project-id="${escapeHtml(projectId)}" data-month="${escapeHtml(month)}" title="Click to mark this box (then use the arrow keys) -- double-click to add / edit this month's update"`;
  const marked = projCursor && projCursor.id === projectId && projCursor.month === month ? ' pl-cell-marked' : '';
  const age = isLatest ? ' mu-latest' : ' mu-old';
  const editBtn = label => `<button type="button" class="proj-mu-edit" data-role="proj-mu-edit">${label}</button>`;
  const monthName = `data-month-name="${escapeHtml(formatMonthYear(month))}"`;
  if(!info){
    return `<div class="proj-mu-cell proj-mu-cell-${variant} proj-mu-cell-empty${age}${marked}" ${dataAttrs} ${monthName}>${isLatest ? `<span>No update yet</span> ${editBtn('Add update')}` : `<span>&mdash;</span> ${editBtn('Add')}`}</div>`;
  }
  const by = info.createdBy.split('@')[0];
  return `
    <div class="proj-mu-cell proj-mu-cell-${variant}${age}${projMuExpandedMonths.has(month) ? ' expanded' : ''}${marked}" ${dataAttrs} ${monthName}>
      <div class="proj-mu-cell-text" data-role="proj-mu-text">${escapeHtml(info.text)}</div>
      <button type="button" class="proj-mu-cell-more" data-role="proj-mu-toggle" style="display:none;">See more</button>
      ${info.photos && info.photos.length ? `<div class="mu-attachments-chiplist proj-mu-photos-grid" data-role="proj-mu-photos" data-project-id="${escapeHtml(projectId)}" data-month="${escapeHtml(month)}">${muAttachmentChipsHtml(info.photos, false)}</div>` : ''}
      <div class="proj-mu-cell-meta"><span title="${escapeHtml(info.createdBy)}">${info.recordedAt ? escapeHtml(formatActivityDateTime(info.recordedAt)) : ''}${by ? ' · ' + escapeHtml(by) : ''}</span> ${editBtn('Edit')}</div>
    </div>
  `;
}

// "Monthly Updates" section (per request) -- a simpler, month-first editor
// over its own p.monthlySummaries array, kept deliberately separate from
// Activities Updates' p.monthlyUpdates (see blankProject's own comment in
// projects-data.js for why: entries from the richer Plan/Action Taken/
// Next Action editor were showing up inside Monthly Update's own
// month-comparison, reading as the two features bleeding into each
// other). "History" here means browsing past months (see requirement 4's
// "ดูประวัติย้อนหลังตามเดือนได้") -- same caveat as the rest of this app: no
// separate per-entry version history beyond what the shared activity-
// event log already captures.
function monthlyUpdatesSectionHtml(p, isEditing){
  if(!monthlySummaryBrowseMonth) monthlySummaryBrowseMonth = bangkokMonthStr();
  const browseMonth = monthlySummaryBrowseMonth;
  const entries = (p.monthlySummaries || [])
    .map(migrateMonthlySummary)
    .filter(ms => ms.month === browseMonth)
    .sort((a,b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  return `
    <div class="field proj-mu-summary-section" style="margin-bottom:0;margin-top:16px;" id="monthly-updates-${escapeHtml(p.id)}">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <label style="margin-bottom:0;">Monthly Updates</label>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <input type="month" class="proj-mu-summary-browse" value="${escapeHtml(browseMonth)}" max="${escapeHtml(bangkokTodayStr().slice(0,7))}">
          ${!isEditing ? `<button type="button" class="btn btn-sm" data-role="quick-monthly-update">+ Add Monthly Update</button>` : !monthlySummaryAddOpen ? `<button type="button" class="btn btn-sm" data-role="open-add-monthly-summary">+ Add Monthly Update</button>` : ''}
        </div>
      </div>
      ${isEditing && monthlySummaryAddOpen ? `
        <div class="proj-mu-summary-add">
          <div class="field">
            <label>Month</label>
            <input type="month" class="proj-mu-summary-draft-month" value="${escapeHtml(monthlySummaryDraftMonth || browseMonth)}" max="${escapeHtml(bangkokTodayStr().slice(0,7))}">
          </div>
          <div class="field">
            <label>Update</label>
            ${monthlyLangTextareasHtml('proj-mu-summary-draft', {})}
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-sm btn-primary" data-role="save-monthly-summary">${icon('save')} Save</button>
            <button class="btn btn-sm proj-action-cancel" data-role="cancel-add-monthly-summary">${icon('undo-2')} Cancel</button>
          </div>
        </div>
      ` : ''}
      ${entries.length ? entries.map(ms => {
        const isEntryEditing = isEditing && monthlySummaryEditingId === ms.id;
        if(isEntryEditing){
          return `
            <div class="proj-mu-summary-entry" data-summary-id="${escapeHtml(ms.id)}">
              ${monthlyLangTextareasHtml('proj-mu-summary-edit', (monthlySummaryEditDraft && typeof monthlySummaryEditDraft === 'object') ? monthlySummaryEditDraft : {})}
              <div style="display:flex;gap:8px;margin-top:6px;">
                <button class="btn btn-sm btn-primary" data-role="save-monthly-summary-edit">${icon('save')} Save</button>
                <button class="btn btn-sm proj-action-cancel" data-role="cancel-monthly-summary-edit">${icon('undo-2')} Cancel</button>
              </div>
            </div>
          `;
        }
        const recordedAt = ms.updatedAt || ms.createdAt;
        const recordedBy = ms.updatedBy || ms.createdBy;
        return `
          <div class="proj-mu-summary-entry" data-summary-id="${escapeHtml(ms.id)}">
            <div class="proj-mu-summary-entry-header">
              <span class="proj-mu-summary-entry-date">${recordedAt ? escapeHtml(formatActivityDateTime(recordedAt)) : ''}</span>
              ${recordedBy ? `<span class="proj-mu-summary-entry-by">${escapeHtml(recordedBy)}</span>` : ''}
              ${isEditing ? `
                <button type="button" class="icon-btn" title="Edit" data-role="edit-monthly-summary">${icon('pencil', 12)}</button>
                <button type="button" class="icon-btn" title="Delete" data-role="delete-monthly-summary">${icon('x', 12)}</button>
              ` : ''}
            </div>
            <div class="proj-mu-summary-entry-text" title="${escapeHtml(ms.text)}">${escapeHtml((monthlyLangsOf(ms).En || '').trim() || ms.text) || EMPTY}</div>
            ${ms.photos && ms.photos.length ? `<div class="mu-attachments-chiplist proj-mu-photos-grid" data-role="proj-mu-summary-photos">${muAttachmentChipsHtml(ms.photos, false)}</div>` : ''}
          </div>
        `;
      }).join('') : `<div class="overview-empty">No update recorded for ${escapeHtml(formatMonthYear(browseMonth))}</div>`}
    </div>
  `;
}

// Same layout as renderBarList, but each bar is colored by its own status
// (via PROJECT_STATUS_BAR) instead of one flat color for every bar — so
// "Projects by Status" reads the same way the mini status bar under each
// project's name in the table already does. Every status with at least one
// project gets a strip of every one of its projects shown directly above
// its own bar (formerly a single combined gallery above this whole card —
// moved here so each status's projects sit with that status's own numbers)
// — a project with no photo yet still gets a plain placeholder circle
// rather than being left out of the strip entirely, so the strip's own
// count always matches the status's real project count.
// Both the bar/row and each individual photo are clickable — see
// wireProjectsByStatusCardClicks, wired once after this HTML is inserted
// into the dashboard. Grid (circular photo strip) vs List (one row per
// project, per request) share this same per-status grouping/bar footer,
// differing only in how each status's own projects are laid out above it
// -- see renderStatusGroupItems below.
function renderStatusGroupItems(projectsForStatus, statusLabel, viewMode, selectedMonth){
  if(!projectsForStatus.length) return '';
  if(viewMode === 'list'){
    const months = projMuMonths(selectedMonth);
    const gridCols = projMuListGridColumns();
    return `
      <div class="proj-gallery-list proj-xl-list" style="margin-bottom:6px;">
        ${projectsForStatus.map(p => `
          <div class="proj-gallery-list-item proj-xl-row${projMarkedRows.has(p.id) ? ' pl-marked' : ''}${p.reviewed ? ' pl-reviewed' : ''}" data-row-id="${escapeHtml(p.id)}" data-status="${projStatusSlug(p.status)}" style="grid-template-columns:${escapeHtml(gridCols)};" title="${escapeHtml(p.name || 'Untitled project')}">
            <span class="pl-cell pl-center pl-sticky pl-sticky-no pl-no">${String(++projXlRowNo).padStart(2, '0')}</span>
            ${projMuAllCols ? `<span class="pl-cell pl-center pl-sticky pl-sticky-code pl-code">${escapeHtml(p.projectCode || '')}</span>` : ''}
            <button type="button" class="proj-gallery-list-identity pl-cell pl-name pl-sticky pl-sticky-name" data-gallery-project-id="${escapeHtml(p.id)}">
              ${p.image
                ? `<img class="proj-gallery-list-thumb" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name || 'Project photo')}" style="border-color:${projectPhotoStatusColor(p.status)};${(p.status || PROJECT_STATUSES[0]) === 'Cancelled' ? 'filter:grayscale(100%);' : ''}">`
                : `<span class="proj-gallery-list-thumb proj-gallery-thumb-empty" style="border-color:${projectPhotoStatusColor(p.status)};${(p.status || PROJECT_STATUSES[0]) === 'Cancelled' ? 'filter:grayscale(100%);' : ''}">${icon('folder', 18)}</span>`}
              <span class="proj-gallery-list-name-wrap">
                <span class="proj-gallery-list-name">${escapeHtml(p.name || 'Untitled project')}</span>
                ${projMuAllCols ? '' : `<span class="pl-name-info">${escapeHtml([p.projectCode, p.responsiblePerson || 'No PD'].filter(Boolean).join(' · '))}</span>
                <span class="pl-name-info"><span class="pd-status-dot" style="background:${PD_STATUS_COLORS[projStatusOf(p)] || '#b9c0cc'};"></span>${escapeHtml(projStatusOf(p))}${p.priority ? ` ${priorityTextHtml(p.priority)}` : ''}</span>`}
              </span>
            </button>
            <span class="pl-cell pl-center pl-review" data-label="Reviewed"><input type="checkbox" class="pl-review-cb" data-project-id="${escapeHtml(p.id)}" ${p.reviewed ? 'checked' : ''} title="${p.reviewed ? `Reviewed${p.reviewedBy ? ' by ' + escapeHtml(p.reviewedBy) : ''}${p.reviewedAt ? ' · ' + escapeHtml(formatActivityDateTime(p.reviewedAt)) : ''} -- untick to undo` : 'Tick when this project\'s information has been checked and is complete'}"></span>
            ${projMuAllCols ? `
            <span class="pl-cell pl-center pl-editable" data-edit-field="status" data-label="Status" data-project-id="${escapeHtml(p.id)}">${statusPillHtml(p.status)}</span>
            <span class="pl-cell pl-center pl-editable" data-edit-field="priority" data-label="Priority" data-project-id="${escapeHtml(p.id)}">${priorityPillHtml(p.priority)}</span>
            <span class="pl-cell pl-center pl-imgcell" data-img-key="ideaImages" data-label="Idea image" data-project-id="${escapeHtml(p.id)}">${projImgs(p, 'ideaImages').map(src => `<img class="pl-cell-img" src="${escapeHtml(src)}" alt="Idea image" data-caption="${escapeHtml((p.name || 'Untitled project') + ' - Idea Image')}">`).join('')}<button type="button" class="pl-imgadd" title="Add / remove pictures (or double-click the cell)">+</button></span>
            <span class="pl-cell pl-center pl-imgcell" data-img-key="productImages" data-label="Product image" data-project-id="${escapeHtml(p.id)}">${projImgs(p, 'productImages').map(src => `<img class="pl-cell-img" src="${escapeHtml(src)}" alt="Product image" data-caption="${escapeHtml((p.name || 'Untitled project') + ' - Product Image')}">`).join('')}<button type="button" class="pl-imgadd" title="Add / remove pictures (or double-click the cell)">+</button></span>
            <span class="pl-cell pl-center pl-hide-sm pl-editable" data-edit-field="initiatedBy" data-project-id="${escapeHtml(p.id)}" title="${escapeHtml(initiatedByFullName(p.initiatedBy))}">${escapeHtml(p.initiatedBy || '')}</span>
            <span class="pl-cell pl-editable" data-edit-field="customerName" data-label="Customer" data-project-id="${escapeHtml(p.id)}">${escapeHtml(p.customerName || '')}</span>
            <span class="pl-cell pl-center pl-editable" data-edit-field="destinationCountry" data-label="Target market" data-project-id="${escapeHtml(p.id)}">${escapeHtml(p.destinationCountry || '')}</span>
            ${(() => { const c = projectCategoryOf(p); return `<span class="pl-cell pl-center pl-hide-sm pl-editable${c.auto ? ' pl-cat-auto' : ''}" data-edit-field="category" data-project-id="${escapeHtml(p.id)}" title="${c.auto && c.label ? 'Worked out from Target Market -- pick a Category on the project to set it yourself' : ''}">${escapeHtml(c.label)}</span>`; })()}
            <span class="pl-cell pl-center pl-hide-sm pl-editable" data-edit-field="ownerSalesRep" data-project-id="${escapeHtml(p.id)}">${escapeHtml(p.ownerSalesRep || '')}</span>
            <span class="pl-cell pl-center pl-editable" data-edit-field="responsiblePerson" data-label="PD owner" data-project-id="${escapeHtml(p.id)}">${escapeHtml(p.responsiblePerson || 'Unassigned PD')}</span>
            <span class="pl-cell pl-center pl-hide-sm pl-editable" data-edit-field="requestDate" data-project-id="${escapeHtml(p.id)}">${escapeHtml(formatDateShort(p.requestDate))}</span>
            <span class="pl-cell pl-center pl-hide-sm pl-cooked pl-editable" data-edit-field="cookedStatus" data-project-id="${escapeHtml(p.id)}" title="${escapeHtml(COOKED_LABELS[p.cookedStatus]?.title || '')}">${COOKED_LABELS[p.cookedStatus]?.symbol || ''}</span>
            <span class="pl-cell pl-center pl-hide-sm pl-editable" data-edit-field="factoryName" data-project-id="${escapeHtml(p.id)}">${escapeHtml(p.factoryName || '')}</span>
            <span class="pl-cell pl-overview pl-hide-sm pl-editable" data-edit-field="overview" data-project-id="${escapeHtml(p.id)}">${escapeHtml(p.overview || '')}</span>
            ` : ''}
            ${months.map((m, i) => renderProjMuCell(projectMonthUpdateInfo(p, m), m === selectedMonth ? 'selected' : 'previous', p.id, m, i === 0)).join('')}
          </div>
        `).join('')}
      </div>
    `;
  }
  return `
    <div class="proj-gallery-grid" style="margin-bottom:6px;">
      ${projectsForStatus.map(p => `
        <button type="button" class="proj-gallery-item" data-gallery-project-id="${escapeHtml(p.id)}" title="${escapeHtml(p.name || 'Untitled project')}">
          ${p.image
            ? `<img class="proj-gallery-thumb" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name || 'Project photo')}" style="border-color:${projectPhotoStatusColor(p.status)};box-shadow:0 0 10px ${projectPhotoStatusColor(p.status)};${(p.status || PROJECT_STATUSES[0]) === 'Cancelled' ? 'filter:grayscale(100%);' : ''}">`
            : `<span class="proj-gallery-thumb proj-gallery-thumb-empty" style="border-color:${projectPhotoStatusColor(p.status)};box-shadow:0 0 10px ${projectPhotoStatusColor(p.status)};${(p.status || PROJECT_STATUSES[0]) === 'Cancelled' ? 'filter:grayscale(100%);' : ''}">${icon('folder', 22)}</span>`}
          ${p.priority ? `<span class="proj-prio-tag">${priorityTextHtml(p.priority)}</span>` : ''}
          ${projGalleryNameHtml(p)}
        </button>
      `).join('')}
    </div>
  `;
}
// Nothing left after searching or filtering; one button shows everything again
function noProjectsHtml(withButton){
  const q = document.getElementById('projectSearchInput').value.trim();
  return `<div class="overview-empty">${q ? `No projects match "${escapeHtml(q)}"` : 'No projects match the selected filters'}${withButton ? '<div style="margin-top:10px;"><button type="button" class="btn btn-sm" id="btnClearAllProjectFilters">Show all projects</button></div>' : ''}</div>`;
}
function wireShowAllProjects(root){
  root.querySelector('#btnClearAllProjectFilters')?.addEventListener('click', () => {
    clearProjectFilters();
    projStatusTab = 'All';
    renderProjectsList();
  });
}
function renderStatusBarList(groups, viewMode, selectedMonth){
  // an empty list with nothing searched or filtered means there is nothing yet
  if(!groups.length) return projectVisibilityWho.size || document.getElementById('projectSearchInput').value.trim() || projects.some(p => isProjectCurrentlyVisible(p))
    ? noProjectsHtml(true) : '<div class="dash-empty">No data yet</div>';
  projXlRowNo = 0;
  // Category first (in the order chosen under the Category column heading), then the status groups inside each
  const sections = projectsByCategoryThenStatus(projects.filter(p => isProjectCurrentlyVisible(p) && projectMatchesCategoryFilter(p)));
  return sections.map(c => {
    if(viewMode === 'list'){
      return `
      <div class="proj-cat-section" data-proj-cat-section="${escapeHtml(c.key)}">
        <div class="proj-cat-heading"><span class="proj-cat-heading-label"><span>${escapeHtml(c.heading)}</span><span class="proj-cat-heading-count">${c.count}</span></span></div>
        ${renderStatusGroupItems(c.statusGroups.flatMap(g => g.list), '', viewMode, selectedMonth)}
      </div>`;
    }
    const max = Math.max(...c.statusGroups.map(g => g.list.length));
    return `
      <div class="proj-cat-section" data-proj-cat-section="${escapeHtml(c.key)}">
        <div class="proj-cat-heading"><span class="proj-cat-heading-label"><span>${escapeHtml(c.heading)}</span><span class="proj-cat-heading-count">${c.count}</span></span></div>
        ${c.statusGroups.map(g => {
          const color = (PROJECT_STATUS_BAR[g.label] || PROJECT_STATUS_BAR['Not Started']).color;
          const photosHtml = renderStatusGroupItems(g.list, g.label, viewMode, selectedMonth);
          return `
            <div class="dash-status-group">
              <button type="button" class="dash-bar-item dash-bar-item-clickable" data-status-filter="${escapeHtml(g.label)}" title="Filter the projects table to ${escapeHtml(g.label)}">
                <div class="dash-bar-label-row"><span>${escapeHtml(g.label)}</span><span class="dbl-count">${g.list.length}</span></div>
                <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${Math.max(4, Math.round(g.list.length/max*100))}%;background:${color};"></div></div>
              </button>
              ${photosHtml}
            </div>`;
        }).join('')}
      </div>`;
  }).join('');
}
// Workload-by-person bar list (see projectsByResponsible above) — same
// dash-bar-item markup/click-to-filter pattern as renderStatusBarList,
// minus the photo gallery, since this is about counts per person rather
// than browsing the projects themselves. The "(Not assigned)" group (key
// === '') is colored danger-red so a PD gap actually stands out instead
// of just being another bar in the list.
// One colour per status, shared by the PD card's status check list (its dots) and the coloured segments of each person's bar
const PD_STATUS_COLORS = {
  'Not Started': '#b9c0cc', 'In Progress': 'var(--accent)', 'Blocked / On Hold': 'var(--danger)', 'Paused': '#d4a017',
  'In Review': 'var(--primary)', 'Completed': 'var(--ok)', 'Cancelled': '#9aa1ad'
};
function renderResponsibleBarList(groups){
  if(!groups.length) return '<div class="dash-empty">No data yet</div>';
  const max = Math.max(...groups.map(g => g.count));
  return groups.map(g => `
    <button type="button" class="dash-bar-item dash-bar-item-clickable" data-responsible-filter="${escapeHtml(g.key)}" title="Filter the projects table to ${escapeHtml(g.label)}">
      <div class="dash-bar-label-row"><span>${escapeHtml(g.label)}</span><span class="dbl-count">${g.count}</span></div>
      <div class="dash-bar-track" title="${escapeHtml(PROJECT_STATUSES.filter(s => g.byStatus && g.byStatus[s]).map(s => `${s}: ${g.byStatus[s]}`).join(' · '))}"><div class="dash-bar-fill pd-bar-stack" style="width:${Math.max(4, Math.round(g.count/max*100))}%;">${PROJECT_STATUSES.filter(s => g.byStatus && g.byStatus[s]).map(s => `<span class="pd-bar-seg" style="flex:${g.byStatus[s]};background:${PD_STATUS_COLORS[s] || '#b9c0cc'};"></span>`).join('')}</div></div>
    </button>
  `).join('');
}


let unsubscribeProjects = null;
export let projectsLoaded = false;

// Tears down the projects Firestore listener and resets its load-state to
// empty — called from the shared sign-out handler in app.js, kept here so
// that handler doesn't need write access to bindings this module owns
// (same pattern as resetMaterialsState/resetTrialsState/resetRefListsState).
// Only resets load-state, not UI-transient editing state (projectEditingId,
// projectColumnFilters, etc.) — same convention the other three follow.
export function resetProjectsState(){
  if(unsubscribeProjects){ unsubscribeProjects(); unsubscribeProjects = null; }
  if(unsubscribeProjectsByStatusSettings){ unsubscribeProjectsByStatusSettings(); unsubscribeProjectsByStatusSettings = null; }
  projectsByStatusMonthColumnCount = PROJ_MU_DEFAULT_MONTH_COLUMNS;
  projectsByStatusHiddenMonths = new Set();
  projectsByStatusSharedStartMonth = '';
  projectsByStatusMonthIsLocal = false;
  projectsByStatusMonth = null;
  projMuMinSpan = 0;
  projMuScrollToMonth = null;
  projMuExpandedMonths.clear();
  resetPendingSubmissionsState();
  projectsLoaded = false;
  projects = [];
}

// Small exported setters for the two places app.js's own Dashboard code
// needs to change Projects-owned state from outside this module (a plain
// `projectColumnFilters = ...`/`openProjectFilterMenuKey = ...` assignment
// from app.js isn't possible — ES modules can't reassign a sibling
// module's `let` binding from outside it).
// The projects one status tab holds, for counts shown elsewhere (the Home cards): same rules as the tab itself
export function projectsInTab(tab){ return projects.filter(p => isProjectCurrentlyVisible(p) && projInTab(p, tab)); }
export function setProjectStatusFilter(status){
  projView = 'table';
  projectColumnFilters = {};
  projStatusTab = status;
  projectExpandedIds.clear();
}
export function closeProjectFilterMenu(){
  openProjectFilterMenuKey = null;
}
// Same reasoning, for the Projects toolbar's own Who filter panel (see
// renderProjectWhoFilter) -- also removes the 'open' class itself, since
// (unlike openProjectFilterMenuKey's menus) nothing else re-renders
// #projectWhoFilterWrap on a plain outside click.
export function closeProjectWhoMenu(){
  if(!projectWhoMenuOpen) return;
  projectWhoMenuOpen = false;
  document.getElementById('projectWhoMenu')?.classList.remove('open');
}

// Re-exported here (rather than importers pulling them from
// projects-data.js/projects-requirements.js directly) since app.js and
// app-dashboard.js already import these from projects.js and that public
// surface shouldn't change just because the split moved where each name
// is actually declared.
// For the "what is this person doing" popup on the top-bar avatars: the project being edited, else the last one expanded.
export function presenceProjectActivity(){
  const find = id => projects.find(x => x.id === id);
  if(projectEditingId){
    const p = find(projectEditingId);
    if(p) return { item: p.name || 'Untitled project', mode: 'editing' };
  }
  const ids = [...projectExpandedIds];
  for(let i = ids.length - 1; i >= 0; i--){
    const p = find(ids[i]);
    if(p) return { item: p.name || 'Untitled project', mode: 'viewing' };
  }
  return null;
}

export {
  englishOnly, projectNameParts, projectExpandedIds, unsubscribeProjects, openProjectFilterMenuKey, activeProjScrollbarProxySync,
  PROJECT_STATUS_LABELS, getRequirements, projectWhoMenuOpen, migrateMonthlyUpdate, muPlanSummaryLine,
  monthlyUpdateStatus, getTaskStatus, daysBetween, projectHasUpdateThisMonth, projectProgressPct,
  statusPillHtml, projectNextAction, blankProduct, scheduleProjectSave, certificateSummaryText
};

// What projects-prefs.js keeps with the account. "Months only" and column widths stay per device: they depend on the screen.
const PROJ_DEFAULT_HIDDEN = [...projectHiddenColumnDefaults];
const setsToObject = entries => Object.fromEntries(entries.filter(([, s]) => s.size).map(([k, s]) => [k, [...s]]));
function readProjectPrefs(){
  return {
    cols: [...projectHiddenColumns],
    table: setsToObject(Object.entries(projectColumnFilters)),
    sheet: setsToObject([...projColFilters]),
    sort: [projectSortKey, projectSortDir],
    catOrder: projCatOrderCustom ? projCatOrder : null
  };
}
function applyProjectPrefs(prefs){
  const sets = (obj, known) => Object.entries(obj || {})
    .filter(([k, v]) => k in known && Array.isArray(v) && v.length)
    .map(([k, v]) => [k, new Set(v.map(String))]);
  projectHiddenColumns = new Set(Array.isArray(prefs.cols) ? prefs.cols : PROJ_DEFAULT_HIDDEN);
  projectColumnFilters = Object.fromEntries(sets(prefs.table, PROJECT_FILTER_ACCESSORS));
  projColFilters.clear();
  sets(prefs.sheet, PROJ_COL_VALUE_KEYS).forEach(([k, s]) => projColFilters.set(k, s));
  const [key, dir] = Array.isArray(prefs.sort) ? prefs.sort : [];
  projectSortKey = key in PROJECT_SORT_ACCESSORS ? key : 'priority';
  projectSortDir = dir === 'desc' ? 'desc' : 'asc';
  const order = prefs.catOrder;
  projCatOrderCustom = Array.isArray(order) && order.length === PROJ_CAT_DEFAULT_ORDER.length && PROJ_CAT_DEFAULT_ORDER.every(k => order.includes(k));
  projCatOrder = projCatOrderCustom ? [...order] : PROJ_CAT_DEFAULT_ORDER.slice();
  try{ localStorage.setItem(PROJECT_HIDDEN_COLUMNS_KEY, JSON.stringify([...projectHiddenColumns])); }catch(e){ /* only lasts until reload */ }
  storeProjColFilters();
  storeProjCatOrder();
  document.querySelectorAll('[data-col-key]').forEach(cb => { cb.checked = !projectHiddenColumns.has(cb.dataset.colKey); });
  if(!projectBeingEdited()) renderProjectsList();   // an open edit form keeps what is being typed
}
bindProjectPrefs({ read: readProjectPrefs, apply: applyProjectPrefs, reset: () => applyProjectPrefs({}) });

// For the app-wide search: the projects this person can see, and opening one of them
export function searchableProjects(){
  return projects.filter(p => !p.isUnassignedBucket && (canSeeAllProjects() || isProjectCurrentlyVisible(p)));
}
export function showProject(id){
  const p = projects.find(x => x.id === id);
  if(p && !isProjectCurrentlyVisible(p)){ projectVisibilityWho.clear(); renderProjectWhoFilter(); }   // a PD filter would hide it
  openProjectPage(id);
}

// The project whose edit form is open (edit-locks.js keeps others out of it)
export function projectBeingEdited(){ return projectEditingId; }
