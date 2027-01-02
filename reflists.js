import {
  escapeHtml, icon, resizeImageFile, requestAuthConfirm, playContentTransition,
  formatActivityDateTime, trialStringListHtml, currentUser, uid, mainFeatureView,
  countryFlagBadgeHtml, metaListsDoc, logActivityEvent, db, canAccessBdPricing, bdProposalsCol,
  currentId, renderMain
} from './app.js';
import {
  onSnapshot, setDoc, collection, doc, deleteDoc, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { renderTrialCodeGuide, renderFoodAllergensChart, renderProjectPriorityGuide, FOOD_ALLERGEN_COLUMNS } from './reflists-charts.js';
import { exportRefListsToExcel } from './reflists-excel.js';
import {
  COMPANY_TYPES, companyTypes, companyTypeFilterHtml, companyProfileViewHtml, companyTypesEditHtml, companyFactoryEditHtml, companyContacts,
  readCompanyProfile, companyProfileExtra, companyProfileUnchanged, startCompanyDraft, clearCompanyDraft, bindCompanyProfile, locationTypeSelectHtml, locationIsCustom, bindLocationTypes
} from './reflists-company-profile.js';
import { companyBrandsEditHtml, companyBrandsViewHtml } from './reflists-company-profile.js';
import { brandKey, brandCatalogue, companyBrands, findCompany, withBrand } from './brands.js';
import { ingredientMaster } from './app.js';
import { refreshDataCheck } from './data-check.js';
import { askConfirm, tell } from './dialogs.js';
import { refListUsage } from './reflists-usage.js';
import { contactPersonLabel } from './sampleSubmissions-data.js';

// BD Pricing proposals are only loaded on their own page, so the "used in" warning reads them when it needs them.
async function bdProposalRecords(listKey){
  if(listKey !== 'customers' || !canAccessBdPricing()) return [];
  try{ return (await getDocs(bdProposalsCol)).docs.map(d => d.data()); }
  catch(err){ console.error('Forge: could not read BD Pricing proposals', err); return []; }
}

/* ---------- Reference Lists modal (Customers / Sales Reps / Destination Countries) ---------- */
let refListActiveTab = 'customers';
let refListEditingId = null;
let companyTypeFilter = 'all';   // Company Directory: 'all' or one of COMPANY_TYPES
let contactAddOpen = false;
let companyAddOpen = false;   // Company Directory: the same, its form folded until "+ Add"   // Contact Directory: the new-contact form stays folded until "+ Add" is clicked
let refListNewContactPhoto = '';   // photo picked in the "+ Add" contact form, saved to contactPhotos once the contact exists
// Company Directory's optional logo/photo — staged as a data URL, same
// staging-until-saved pattern as newProjectImage/editingProjectImage on the
// Projects side. refListNewCustomerImage holds the not-yet-added draft's
// photo; refListEditingCustomerImage holds whichever existing entry is
// currently being edited (there's only ever one, since refListEditingId
// already enforces single-row editing).
let refListNewCustomerImage = '';
let refListEditingCustomerImage = null;
// Staged like refListEditingCustomerImage — a Company Directory entry's
// Locations (Office/Kitchen/Factory 1/...) are edited as a live add/remove
// list, so a full renderRefListItems() mid-edit (adding/removing one row)
// needs somewhere to hold the in-progress array instead of re-reading it
// fresh from item.locations, which would just show the last-saved state.
let refListEditingLocations = [];
// the address of each location above, same order (item.locationAddresses)
let refListEditingLocationAddrs = [];
let refListEditingSteps = [];
// Evaluation Criteria's optional Sub-items (e.g. "Taste" -> Sweetness/
// Salty/Sour) — same staged live add/remove list as Steps above, so a
// broad topic can be broken into the specific ones Test Results actually
// picks from (see the "Pick a Criteria" dropdown in trials.js).
let refListEditingSubs = [];
// Cooking Method's optional Note — a single free-text field, hidden behind
// a "+ Note" button until added so a method with nothing to say doesn't
// show an empty field by default. refListEditingNoteAdded tracks whether
// it's currently revealed for the row being edited; refListEditingNote
// holds its in-progress text (same staging idea as refListEditingSteps).
let refListEditingNote = '';
// Search box above the entries (per request) -- filters whichever list tab is
// open; cleared on switching tabs and on remount.
let refListSearch = '';
let refListEditingNoteAdded = false;
// the id of the entry whose edit row has been typed in; it only counts while that row is still open
let refListDirtyId = null;
const refListOpenIds = new Set();   // companies and contacts whose row is unfolded
let refListAddedCountry = '';       // the country just added from a company form, to say so under the box
let refListClearForms = () => {};   // set on mount: empties and folds the "New" forms

export function refListHasUnsavedChanges(){
  if(!document.getElementById('refListItems')) return false;
  if(refListEditingId) return refListDirtyId === refListEditingId;
  const filled = selector => [...document.querySelectorAll(selector)].some(el => el.type === 'checkbox' ? el.checked : el.value.trim());
  if(companyAddOpen) return filled('#refListCompanyForm input, #refListCompanyForm textarea, #refListCompanyForm select') || !!document.querySelector('#rcfLogoBox img');
  if(contactAddOpen) return refListActiveTab === 'salesReps' ? filled('#refListContactFields input, #refListContactFields select') || !!refListNewContactPhoto : filled('#refListSimpleFields input');
  return false;
}
function discardRefListChanges(){
  refListEditingId = null; refListDirtyId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false;
  refListClearForms();
}
const TAB_GROUPS = [
  ['Directory', ['customers', 'salesReps', 'destinationCountries']],
  ['Form Options', ['productTypes', 'units', 'cookingMethods', 'storageConditions', 'evaluationCriteria']],
  ['Guides', ['codeGuide', 'foodAllergens', 'projectPriority']]
];
const GUIDE_LABELS = { codeGuide: 'Trial Code Format', foodAllergens: 'Allergens by Country', projectPriority: 'Priority Levels' };
const groupOf = key => TAB_GROUPS.find(g => g[1].includes(key))[0];
function tabNavHtml(){
  const label = key => META_LIST_LABELS[key] || GUIDE_LABELS[key];
  const count = key => META_LIST_LABELS[key] ? ` <span class="reflist-tab-count" data-count-for="${key}"></span>` : '';
  return `
      <div class="reflist-groups">${TAB_GROUPS.map(([g]) => `<button type="button" class="reflist-group-btn" data-group="${g}">${g}</button>`).join('')}</div>
      <div class="reflist-tabs">${TAB_GROUPS.flatMap(([g, keys]) => keys.map(key => `<button type="button" class="reflist-tab-btn" data-key="${key}" data-group="${g}">${label(key)}${count(key)}</button>`)).join('')}</div>
      <select class="reflist-tab-select" id="refListTabSelect" aria-label="List">${TAB_GROUPS.map(([g, keys]) => `<optgroup label="${g}">${keys.map(key => `<option value="${key}">${label(key)}</option>`).join('')}</optgroup>`).join('')}</select>`;
}
function paintTabNav(){
  const group = groupOf(refListActiveTab);
  document.querySelectorAll('.reflist-group-btn').forEach(b => { const on = b.dataset.group === group; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
  document.querySelectorAll('.reflist-tab-btn').forEach(b => { b.hidden = b.dataset.group !== group; b.classList.toggle('active', b.dataset.key === refListActiveTab); });
  const select = document.getElementById('refListTabSelect');
  if(select) select.value = refListActiveTab;
}
function paintTabCounts(){
  document.querySelectorAll('[data-count-for]').forEach(el => { el.textContent = (metaLists[el.dataset.countFor] || []).length; });
  document.querySelectorAll('#refListTabSelect option').forEach(o => {
    if(META_LIST_LABELS[o.value]) o.textContent = `${META_LIST_LABELS[o.value]} (${(metaLists[o.value] || []).length})`;
  });
}
const contactFieldHtml = (label, control) => `<label class="rf-field"><span class="rf-label">${label}</span>${control}</label>`;
// Under a company's Country box: a country that is not in Countries can be added from right here.
function wireCountryHint(input){
  const field = input.closest('.field');
  let box = field.querySelector('.rf-country-hint');
  if(!box){ box = document.createElement('div'); box.className = 'rf-country-hint'; box.setAttribute('aria-live', 'polite'); field.append(box); }
  const names = () => metaLists.destinationCountries.map(metaItemName);
  let shown = '';
  const paint = typing => {
    const value = input.value.trim(), low = value.toLowerCase();
    const known = names().some(n => n.toLowerCase() === low);
    const stillChoosing = typing && names().some(n => n.toLowerCase().startsWith(low));
    let html = '';
    if(value && known && value === refListAddedCountry) html = '<span class="rf-country-done">Added to Countries</span>';
    else if(value && !known && !stillChoosing) html = `<span class="rf-country-missing">Not in Countries yet</span><button type="button" class="btn btn-sm" data-add-country>+ Add “${escapeHtml(value)}” to Countries</button>`;
    if(html !== shown){ shown = html; box.innerHTML = html; }   // rewriting an unchanged button on blur would swallow the click
  };
  input.addEventListener('input', () => paint(true));
  input.addEventListener('change', () => {
    const hit = names().find(n => n.toLowerCase() === input.value.trim().toLowerCase());
    if(hit) input.value = hit;
    paint(false);
  });
  box.addEventListener('click', e => {
    if(!e.target.closest('[data-add-country]')) return;
    refListAddedCountry = input.value.trim();
    addMetaListValue('destinationCountries', refListAddedCountry);
    input.dispatchEvent(new Event('input', { bubbles: true }));   // the flag follows
    paint(false);
  });
  paint(false);
}
// true = nothing to lose, or the user chose to discard it
export async function leaveRefListEdit(){
  if(refListHasUnsavedChanges() && !await askConfirm('Your changes are not saved yet. Discard them?', { title: 'Unsaved changes', ok: 'Discard', cancel: 'Keep editing', danger: true })) return false;
  discardRefListChanges();
  return true;
}
window.addEventListener('beforeunload', e => {
  if(!refListHasUnsavedChanges()) return;
  e.preventDefault();
  e.returnValue = '';
});

// Phone: the list names are one row that slides; keep the open one in sight.
function showRefListTab(btn){
  const bar = btn.parentElement;
  if(bar && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = btn.offsetLeft - bar.firstElementChild.offsetLeft - 24;
}

export function mountRefListsView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  refListEditingId = null;
  refListSearch = '';
  refListOpenIds.clear();
  refListAddedCountry = '';
  main.innerHTML = `
    <div class="card page-flat">
      <h1 class="page-title">Reference Lists</h1>
      ${tabNavHtml()}
      <div id="refListExportHome" style="display:flex;justify-content:flex-end;margin-bottom:16px;">
        <button type="button" class="btn btn-sm" id="btnExportRefListsExcel">${icon('download', 14)} Export Excel</button>
      </div>
      <div class="reflist-add-row" id="refListCompanyAddRow" style="display:none;"><button class="btn btn-primary btn-sm page-new" id="btnCompanyAddOpen">${icon('plus', 14)} New</button></div>
      <div class="reflist-company-form" id="refListCompanyForm" style="display:none;">
        <div class="rcf-head"><span class="rcf-title">New company</span><span class="rcf-sub">Only the name is required. Fill in the rest if you have it.</span></div>
        <div class="rcf-body">
          <div class="rcf-logo">
            <div class="rcf-logo-box" id="rcfLogoBox"><span class="rcf-logo-empty">Logo</span></div>
            <label class="btn btn-sm rcf-upload">Upload logo<input type="file" id="rcfLogoInput" accept="image/*" hidden></label>
            <button type="button" class="btn btn-sm" id="rcfLogoRemove" style="display:none;">Remove</button>
          </div>
          <div class="rcf-fields">
            <div class="field"><label for="rcfName">Company name <span class="rcf-req">*</span></label><input type="text" id="rcfName" placeholder="Full company name" autocomplete="off"></div>
            <div class="field"><label for="rcfAbbr">Abbreviation</label><input type="text" id="rcfAbbr" maxlength="20" placeholder="e.g. UHQ" autocomplete="off"></div>
            <div class="field"><label for="rcfCountry">Country</label>
              <div class="rcf-country"><input type="text" id="rcfCountry" aria-label="Country" list="destinationDatalist" placeholder="Pick from Countries" autocomplete="off"><span class="rcf-flag" id="rcfFlag"></span></div>
            </div>
          </div>
        </div>
        <div class="rcf-types"><span class="rcf-loc-label">Type</span>
          ${COMPANY_TYPES.map(tp => `<label class="rcp-cb"><input type="checkbox" class="rcf-type-cb" value="${tp}"> ${tp}</label>`).join('')}
          <span class="rcf-types-hint">Tick Factory, then Edit the company to fill in its factory profile.</span>
        </div>
        <div class="rcf-locations">
          <label class="rcf-loc-label">Locations (optional): offices, kitchens, factories</label>
          <div id="rcfLocList"></div>
          <button type="button" class="btn btn-sm add-row-btn" id="rcfAddLoc">+ Add location</button>
        </div>
        <div class="rcf-actions">
          <button type="button" class="btn btn-sm" id="rcfClear">Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" id="rcfSubmit">Save</button>
        </div>
      </div>
      <div class="reflist-add-row" id="refListAddRow">
        <input type="text" id="refListNewCountryInput" aria-label="Country" list="destinationDatalist" placeholder="Country (optional)" style="display:none;max-width:180px;">
        <input type="text" id="refListNewAbbrInput" aria-label="Abbreviation" placeholder="Abbreviation (e.g. UHQ)" maxlength="20" style="display:none;max-width:170px;">
        <input type="file" id="refListNewImageInput" aria-label="Picture" accept="image/*" style="display:none;max-width:160px;">
        <img id="refListNewImagePreview" src="" alt="" style="display:none;width:40px;height:40px;object-fit:contain;background:#fff;border-radius:10px;border:1px solid var(--border);">
        <button type="button" class="btn btn-sm" id="refListNewImageRemove" style="display:none;">Remove</button>
        <button class="btn btn-primary btn-sm page-new" id="btnRefListAdd">${icon('plus', 14)} New</button>
      </div>
      <div class="reflist-add-row" id="refListSimpleFields" style="display:none;">
        <input type="text" id="refListNewInput" aria-label="New entry" placeholder="Add a new entry…">
        <span class="reflist-code-preview" id="refListCodePreview" style="display:none;">Code: <b id="refListCodePreviewValue">—</b></span>
        <div class="reflist-new-steps" id="refListNewSteps" style="display:none;"></div>
        <button type="button" class="btn btn-primary btn-sm" id="simpleNewSave">Save</button>
        <button type="button" class="btn btn-sm" id="simpleNewCancel">Cancel</button>
      </div>
      <div class="reflist-contact-grid" id="refListContactFields" style="display:none;">
        <div class="contact-photo-edit" style="grid-column:1/-1;margin:0;">
          <span class="contact-avatar contact-avatar-big" id="contactNewPhotoPreview">Photo</span>
          <label class="btn btn-sm">Upload photo<input type="file" accept="image/*" id="contactNewPhotoInput" hidden></label>
          <button type="button" class="btn btn-sm" id="contactNewPhotoRemove" style="display:none;">Remove photo</button>
        </div>
        ${contactFieldHtml('Title', `<select id="contactNewPrefix"><option value="">Select</option>${CONTACT_PREFIXES.map(p => `<option value="${p}">${p}</option>`).join('')}</select>`)}
        ${contactFieldHtml('First name', '<input type="text" id="contactNewFirstName">')}
        ${contactFieldHtml('Last name', '<input type="text" id="contactNewLastName">')}
        ${contactFieldHtml('Nickname', '<input type="text" id="contactNewNickname" placeholder="e.g. BAZZ">')}
        ${contactFieldHtml('Contact type', '<input type="text" id="contactNewType" list="contactTypeDatalist" placeholder="e.g. Internal, Customer">')}
        ${contactFieldHtml('Company', '<input type="text" id="contactNewCompany" list="customerDatalist">')}
        ${contactFieldHtml('Country', '<input type="text" id="contactNewCountry" list="destinationDatalist">')}
        ${contactFieldHtml('Job title', '<input type="text" id="contactNewJobTitle">')}
        ${contactFieldHtml('Department', '<input type="text" id="contactNewDepartment">')}
        ${contactFieldHtml('Email', '<input type="email" id="contactNewEmail">')}
        ${contactFieldHtml('Phone', '<input type="tel" id="contactNewPhone">')}
        <div class="contact-add-actions">
          <button type="button" class="btn btn-primary btn-sm" id="contactNewSave">Save</button>
          <button type="button" class="btn btn-sm" id="contactNewCancel">Cancel</button>
        </div>
      </div>
      <div class="reflist-search-row" id="refListSearchRow">
        <input type="search" id="refListSearchInput" aria-label="Search this list" placeholder="Search this list…" autocomplete="off">
      </div>
      <div id="refListItems"></div>
    </div>
  `;

  const updateAddRowFields = () => {
    // Trial Code Format is a static reference page, not an editable list —
    // there's nothing to add, so the whole add-row hides for that tab.
    document.getElementById('refListAddRow').style.display = (refListActiveTab === 'codeGuide' || refListActiveTab === 'foodAllergens' || refListActiveTab === 'projectPriority' || refListActiveTab === 'customers') ? 'none' : '';
    document.getElementById('refListCompanyForm').style.display = refListActiveTab === 'customers' && companyAddOpen ? '' : 'none';
    document.getElementById('refListCompanyAddRow').style.display = refListActiveTab === 'customers' ? '' : 'none';
    document.getElementById('btnCompanyAddOpen').style.display = companyAddOpen ? 'none' : '';
    document.getElementById('refListSearchRow').style.display = (refListActiveTab === 'codeGuide' || refListActiveTab === 'foodAllergens' || refListActiveTab === 'projectPriority') ? 'none' : '';
    // Company / Contact Directory: the search box sits in front of the "+ Add" button; elsewhere it keeps its own row above the list
    const searchRow = document.getElementById('refListSearchRow');
    const searchHost = refListActiveTab === 'customers' ? document.getElementById('refListCompanyAddRow') : document.getElementById('refListAddRow');
    if(searchHost) searchHost.prepend(searchRow);   // search first, "+ Add" after it
    else document.getElementById('refListItems').before(searchRow);
    searchRow.classList.toggle('reflist-search-inline', !!searchHost);
    // one toolbar like the Ingredient Library: search | Export Excel | Add (tabs without a search box keep Export on its own row)
    const exportBtn = document.getElementById('btnExportRefListsExcel');
    const exportHome = document.getElementById('refListExportHome');
    const exportHomeRow = searchHost && searchHost.style.display !== 'none';
    if(exportHomeRow) searchHost.insertBefore(exportBtn, searchHost.querySelector('.btn-primary'));
    else exportHome.appendChild(exportBtn);
    exportHome.style.display = exportHomeRow ? 'none' : 'flex';
    document.getElementById('refListNewCountryInput').style.display = refListActiveTab === 'customers' ? '' : 'none';
    document.getElementById('refListNewAbbrInput').style.display = refListActiveTab === 'customers' ? '' : 'none';
    const isCustomersTab = refListActiveTab === 'customers';
    document.getElementById('refListNewImageInput').style.display = isCustomersTab ? '' : 'none';
    document.getElementById('refListNewImagePreview').style.display = (isCustomersTab && refListNewCustomerImage) ? '' : 'none';
    document.getElementById('refListNewImageRemove').style.display = (isCustomersTab && refListNewCustomerImage) ? '' : 'none';
    document.getElementById('refListCodePreview').style.display = refListActiveTab === 'productTypes' ? '' : 'none';
    document.getElementById('refListContactFields').style.display = refListActiveTab === 'salesReps' && contactAddOpen ? '' : 'none';
    document.getElementById('refListSimpleFields').style.display = refListActiveTab !== 'salesReps' && contactAddOpen ? '' : 'none';
    document.getElementById('btnRefListAdd').style.display = contactAddOpen ? 'none' : '';
    const isDestinationsTab = refListActiveTab === 'destinationCountries';
    const newInput = document.getElementById('refListNewInput');
    if(isDestinationsTab) newInput.setAttribute('list', 'worldCountriesDatalist');
    else newInput.removeAttribute('list');
    if(refListActiveTab === 'productTypes') newInput.placeholder = 'e.g. Sauce';
    else if(refListActiveTab === 'units') newInput.placeholder = 'e.g. kg, pcs, carton…';
    else if(refListActiveTab === 'salesReps') newInput.placeholder = 'Full Name';
    else if(refListActiveTab === 'cookingMethods') newInput.placeholder = 'e.g. Deep Fry, Steam, Microwave…';
    else if(refListActiveTab === 'storageConditions') newInput.placeholder = 'e.g. Keep frozen at -18°C';
    else if(refListActiveTab === 'evaluationCriteria') newInput.placeholder = 'e.g. Appearance, Texture, Sweetness…';
    else newInput.placeholder = isDestinationsTab ? 'Search world countries…' : 'Add a new entry…';
  };
  const goToTab = async key => {
    if(key !== refListActiveTab && await leaveRefListEdit()){
      refListActiveTab = key;
      contactAddOpen = false;
      companyAddOpen = false;
      refListSearch = '';
      document.getElementById('refListSearchInput').value = '';
      updateAddRowFields();
      renderRefListItems();
      paintTabNav();
      showRefListTab(document.querySelector(`.reflist-tab-btn[data-key="${key}"]`));
    }else paintTabNav();   // kept editing: the phone list goes back to where it was
  };
  document.querySelectorAll('.reflist-tab-btn').forEach(btn => btn.addEventListener('click', () => goToTab(btn.dataset.key)));
  document.querySelectorAll('.reflist-group-btn').forEach(btn => btn.addEventListener('click', () => {
    if(btn.dataset.group !== groupOf(refListActiveTab)) goToTab(TAB_GROUPS.find(g => g[0] === btn.dataset.group)[1][0]);
  }));
  document.getElementById('refListTabSelect').addEventListener('change', e => goToTab(e.target.value));
  paintTabNav();
  showRefListTab(document.querySelector(`.reflist-tab-btn[data-key="${refListActiveTab}"]`));
  updateAddRowFields();
  document.getElementById('refListSearchInput').addEventListener('input', e => {
    refListSearch = e.target.value;
    if(refListEditingId && refListDirtyId === refListEditingId){
      const q = refListSearch.trim().toLowerCase();
      document.querySelectorAll('#refListItems .reflist-item').forEach(row => {
        row.style.display = row.dataset.id === refListEditingId || row.textContent.toLowerCase().includes(q) || [...row.querySelectorAll('input')].some(i => i.value.toLowerCase().includes(q)) ? '' : 'none';
      });
      return;
    }
    renderRefListItems();
  });
  // anything typed, picked, added or removed inside the open edit row counts as unsaved (a contact photo is saved at once)
  const markDirty = e => {
    if(!refListEditingId || !e.target.closest('.reflist-item')?.matches(`[data-id="${CSS.escape(refListEditingId)}"]`)) return;
    if(e.target.closest('.contact-photo-edit')) return;
    if(e.type === 'click' && !e.target.closest('[data-role^="add-"], [data-role^="remove-"], [data-role^="move-"], .rce button:not([data-role])')) return;
    refListDirtyId = refListEditingId;
  };
  ['input', 'change', 'click'].forEach(type => document.getElementById('refListItems').addEventListener(type, markDirty, true));
  // Cooking Method: its steps can be typed in the add form, before Save. The boxes themselves hold the text.
  const newStepsBox = document.getElementById('refListNewSteps');
  const newStepValues = () => [...newStepsBox.querySelectorAll('.reflist-new-step-input')].map(i => i.value);
  const drawNewSteps = (values, focusIdx) => {
    newStepsBox.innerHTML = `<label class="reflist-locations-label">Steps (optional)</label>${trialStringListHtml(values, true, 'reflist-new-step-input', 'new-method-step', 'e.g. Deep fry 170°C, 5 min')}`;
    if(focusIdx !== undefined) newStepsBox.querySelectorAll('.reflist-new-step-input')[focusIdx]?.focus();
  };
  const showNewSteps = open => {
    const show = open && refListActiveTab === 'cookingMethods';
    newStepsBox.style.display = show ? '' : 'none';
    document.getElementById('refListSimpleFields').classList.toggle('has-steps', show);
    if(show) drawNewSteps(['']);
    else newStepsBox.innerHTML = '';
  };
  const addStepRow = () => { const values = [...newStepValues(), '']; drawNewSteps(values, values.length - 1); };
  newStepsBox.addEventListener('click', e => {
    if(e.target.closest('[data-role="add-new-method-step"]')){ addStepRow(); return; }
    const remove = e.target.closest('[data-role="remove-new-method-step"]');
    if(!remove) return;
    const values = newStepValues();
    values.splice(Number(remove.dataset.idx), 1);
    drawNewSteps(values);
  });
  newStepsBox.addEventListener('keydown', e => {
    if(e.key !== 'Enter' || !e.target.matches('.reflist-new-step-input')) return;
    e.preventDefault();   // Enter moves on to the next step, it does not save
    const boxes = [...newStepsBox.querySelectorAll('.reflist-new-step-input')];
    const next = boxes[boxes.indexOf(e.target) + 1];
    if(next) next.focus();
    else if(e.target.value.trim()) addStepRow();
  });
  const addNewEntry = () => {
    const input = document.getElementById('refListNewInput');
    const countryInput = document.getElementById('refListNewCountryInput');
    let extra = {};
    if(refListActiveTab === 'cookingMethods'){
      const name = input.value.trim();
      if(!name){ tell('Please enter the cooking method name.'); input.focus(); return; }
      if(metaLists.cookingMethods.some(m => metaItemName(m) === name)){ tell(`"${name}" is already in Cooking Instructions.`); input.focus(); return; }
      extra = { steps: newStepValues().map(v => v.trim()).filter(Boolean) };
    }else if(refListActiveTab === 'customers'){
      const country = countryInput.value.trim();
      if(country && !metaLists.destinationCountries.some(item => metaItemName(item) === country)){
        tell(`"${country}" is not in Countries yet. Press "+ Add" under the Country box, or pick one from the list.`);
        return;
      }
      const abbr = document.getElementById('refListNewAbbrInput').value.trim();
      if(abbr && metaLists.customers.some(c => (c.abbr || '').toLowerCase() === abbr.toLowerCase())){
        tell(`The abbreviation "${abbr}" is already used by another company.`);
        return;
      }
      extra = { country, image: refListNewCustomerImage, abbr };
    }else if(refListActiveTab === 'productTypes'){
      const code = productTypeCode(input.value);
      if(metaLists.productTypes.some(item => (item.code || '') === code)){
        tell(`The first 3 letters of "${input.value.trim()}" give the code "${code}", which is already used by another product type. Please use a different name.`);
        return;
      }
      extra = { code };
    }else if(refListActiveTab === 'salesReps'){
      // a contact is listed (and picked in Owner / PD / Memo fields) by its Nickname, or its full name when there is none
      const nick = document.getElementById('contactNewNickname').value.trim();
      const full = [document.getElementById('contactNewFirstName').value.trim(), document.getElementById('contactNewLastName').value.trim()].filter(Boolean).join(' ');
      input.value = nick || full;
      if(!input.value){ tell('Please fill in at least the Nickname or the First name.'); return; }
      if(metaLists.salesReps.some(c => metaItemName(c).toLowerCase() === input.value.toLowerCase())){ tell(`"${input.value}" is already in Contacts. Use a different Nickname.`); return; }
      extra = {
        prefix: document.getElementById('contactNewPrefix').value,
        firstName: document.getElementById('contactNewFirstName').value.trim(),
        lastName: document.getElementById('contactNewLastName').value.trim(),
        nickname: nick || full,
        contactType: document.getElementById('contactNewType').value.trim(),
        company: document.getElementById('contactNewCompany').value.trim(),
        country: document.getElementById('contactNewCountry').value.trim(),
        jobTitle: document.getElementById('contactNewJobTitle').value.trim(),
        department: document.getElementById('contactNewDepartment').value.trim(),
        email: document.getElementById('contactNewEmail').value.trim(),
        phone: document.getElementById('contactNewPhone').value.trim()
      };
    }
    const newId = addMetaListValue(refListActiveTab, input.value, extra);
    if(newId && refListActiveTab === 'salesReps' && refListNewContactPhoto){
      setDoc(doc(db, 'contactPhotos', newId), { image: refListNewContactPhoto, updatedAt: new Date().toISOString(), updatedBy: currentUser?.email || '' })
        .catch(err => tell('The contact was added, but its photo could not be saved: ' + (err.message || err)));
    }
    setNewContactPhoto('');
    input.value = '';
    countryInput.value = '';
    document.getElementById('refListNewAbbrInput').value = '';
    refListNewCustomerImage = '';
    document.getElementById('refListNewImageInput').value = '';
    document.getElementById('refListNewImagePreview').src = '';
    document.getElementById('refListNewImagePreview').style.display = 'none';
    document.getElementById('refListNewImageRemove').style.display = 'none';
    document.getElementById('refListCodePreviewValue').textContent = '—';
    document.querySelectorAll('#refListContactFields input, #refListContactFields select').forEach(el => { el.value = ''; });
    setContactAddOpen(false);
    renderRefListItems();
  };
  // every list tab: "+ Add" unfolds the form (the Contact Directory's full form, or the one-line entry box), Save adds, Cancel clears and folds
  const setContactAddOpen = open => {
    contactAddOpen = open;
    const isContactsTab = refListActiveTab === 'salesReps';
    document.getElementById('refListContactFields').style.display = isContactsTab && open ? '' : 'none';
    document.getElementById('refListSimpleFields').style.display = !isContactsTab && open ? '' : 'none';
    document.getElementById('btnRefListAdd').style.display = open ? 'none' : '';
    showNewSteps(open);
    if(open) document.getElementById(isContactsTab ? 'contactNewFirstName' : 'refListNewInput').focus();
  };
  document.getElementById('btnRefListAdd').addEventListener('click', () => setContactAddOpen(true));
  document.getElementById('simpleNewSave').addEventListener('click', addNewEntry);
  document.getElementById('simpleNewCancel').addEventListener('click', () => {
    document.getElementById('refListNewInput').value = '';
    document.getElementById('refListCodePreviewValue').textContent = '—';
    setContactAddOpen(false);
  });
  document.getElementById('contactNewSave').addEventListener('click', addNewEntry);
  document.getElementById('contactNewCancel').addEventListener('click', () => {
    document.querySelectorAll('#refListContactFields input, #refListContactFields select').forEach(el => { el.value = ''; });
    setNewContactPhoto('');
    setContactAddOpen(false);
  });

  // ---- "New company" section (Company Directory) ----
  let rcfLogo = '';
  const rcfLocRow = (name = '', addr = '') => {
    const row = document.createElement('div');
    row.className = 'rcf-loc-row';
    row.innerHTML = `<div class="loc-kind">${locationTypeSelectHtml(name)}<input type="text" class="rcf-loc-name" aria-label="Location name" placeholder="e.g. Kitchen, Factory 2" autocomplete="off"${locationIsCustom(name) ? '' : ' hidden'}></div><textarea class="rcf-loc-addr" aria-label="Location address" rows="2" placeholder="Address of this location (optional)"></textarea><button type="button" class="icon-btn" title="Remove">${icon('x')}</button>`;
    row.querySelector('.rcf-loc-name').value = name;
    row.querySelector('.rcf-loc-addr').value = addr;
    row.querySelector('.icon-btn').addEventListener('click', () => row.remove());
    return row;
  };
  const rcfSetLogo = dataUrl => {
    rcfLogo = dataUrl || '';
    const box = document.getElementById('rcfLogoBox');
    box.innerHTML = rcfLogo ? `<img src="${escapeHtml(rcfLogo)}" alt="">` : '<span class="rcf-logo-empty">Logo</span>';
    document.getElementById('rcfLogoRemove').style.display = rcfLogo ? '' : 'none';
    if(!rcfLogo) document.getElementById('rcfLogoInput').value = '';
  };
  const rcfReset = () => {
    ['rcfName', 'rcfAbbr', 'rcfCountry'].forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('rcfFlag').innerHTML = '';
    refListAddedCountry = '';
    document.getElementById('rcfCountry').dispatchEvent(new Event('input'));
    document.getElementById('rcfLocList').innerHTML = '';
    document.querySelectorAll('.rcf-type-cb').forEach(cb => { cb.checked = false; });
    rcfSetLogo('');
  };
  refListClearForms = () => {
    rcfReset();
    document.querySelectorAll('#refListSimpleFields input, #refListContactFields input, #refListContactFields select').forEach(el => { el.value = ''; });
    setNewContactPhoto('');
  };
  bindLocationTypes(document.getElementById('rcfLocList'));
  wireCountryHint(document.getElementById('rcfCountry'));
  document.getElementById('rcfAddLoc').addEventListener('click', () => {
    const row = rcfLocRow();
    document.getElementById('rcfLocList').appendChild(row);
    row.querySelector('.loc-type').focus();
  });
  document.getElementById('rcfLogoInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    try{ rcfSetLogo(await resizeImageFile(file, 200)); }
    catch(err){ tell(err.message || 'Could not read that image file'); }
  });
  document.getElementById('rcfLogoRemove').addEventListener('click', () => rcfSetLogo(''));
  document.getElementById('rcfCountry').addEventListener('input', e => {
    const c = e.target.value.trim();
    document.getElementById('rcfFlag').innerHTML = c && metaLists.destinationCountries.some(x => metaItemName(x) === c) ? countryFlagBadgeHtml(c) : '';
  });
  // Company Directory: "+ Add" unfolds the form, Save adds the company, Cancel clears and folds it again
  const setCompanyAddOpen = open => {
    companyAddOpen = open;
    document.getElementById('refListCompanyForm').style.display = open ? '' : 'none';
    document.getElementById('btnCompanyAddOpen').style.display = open ? 'none' : '';
    if(open) document.getElementById('rcfName').focus();
  };
  document.getElementById('btnCompanyAddOpen').addEventListener('click', () => setCompanyAddOpen(true));
  document.getElementById('rcfClear').addEventListener('click', () => { rcfReset(); setCompanyAddOpen(false); });
  document.getElementById('rcfSubmit').addEventListener('click', () => {
    const name = document.getElementById('rcfName').value.trim();
    if(!name){ tell('Please enter the company name.'); document.getElementById('rcfName').focus(); return; }
    if(metaLists.customers.some(c => metaItemName(c) === name)){ tell(`"${name}" is already in Companies.`); return; }
    const country = document.getElementById('rcfCountry').value.trim();
    if(country && !metaLists.destinationCountries.some(item => metaItemName(item) === country)){
      tell(`"${country}" is not in Countries yet. Press "+ Add" under the Country box, or pick one from the list.`);
      return;
    }
    const abbr = document.getElementById('rcfAbbr').value.trim();
    if(abbr && metaLists.customers.some(c => (c.abbr || '').toLowerCase() === abbr.toLowerCase())){
      tell(`The abbreviation "${abbr}" is already used by another company.`);
      return;
    }
    const pairs = [...document.querySelectorAll('#rcfLocList .rcf-loc-row')]
      .map(r => ({ name: r.querySelector('.rcf-loc-name').value.trim(), addr: r.querySelector('.rcf-loc-addr').value.trim() }))
      .filter(p => p.name || p.addr);
    if(pairs.some(p => !p.name)){
      tell('Pick a Location Type for every location that has an address.');
      return;
    }
    addMetaListValue('customers', name, { country, image: rcfLogo, abbr, locations: pairs.map(p => p.name), locationAddresses: pairs.map(p => p.addr), types: [...document.querySelectorAll('.rcf-type-cb:checked')].map(cb => cb.value) });
    rcfReset();
    setCompanyAddOpen(false);
    renderRefListItems();
  });
  document.getElementById('btnExportRefListsExcel').addEventListener('click', () => exportRefListsToExcel(metaLists));
  document.getElementById('refListNewImageInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    try{
      refListNewCustomerImage = await resizeImageFile(file, 200);
      document.getElementById('refListNewImagePreview').src = refListNewCustomerImage;
      document.getElementById('refListNewImagePreview').style.display = '';
      document.getElementById('refListNewImageRemove').style.display = '';
    }catch(err){
      tell(err.message || 'Could not read that image file');
    }
  });
  document.getElementById('refListNewImageRemove').addEventListener('click', () => {
    refListNewCustomerImage = '';
    document.getElementById('refListNewImageInput').value = '';
    document.getElementById('refListNewImagePreview').src = '';
    document.getElementById('refListNewImagePreview').style.display = 'none';
    document.getElementById('refListNewImageRemove').style.display = 'none';
  });
  // Same company-country auto-fill Projects already does for Customer ->
  // Destination (see .proj-customer 'change' below) — just sets the value,
  // doesn't lock the field, so it's still free to hand-edit afterward if
  // the contact's own location differs from the company's on file.
  document.getElementById('contactNewCompany').addEventListener('change', e => {
    const match = metaLists.customers.find(c => metaItemName(c) === e.target.value.trim());
    if(match && match.country){
      document.getElementById('contactNewCountry').value = match.country;
    }
  });
  document.getElementById('refListNewInput').addEventListener('input', e => {
    if(refListActiveTab === 'productTypes'){
      document.getElementById('refListCodePreviewValue').textContent = productTypeCode(e.target.value) || '—';
    }
  });
  document.getElementById('refListNewInput').addEventListener('keydown', e => {
    if(e.key !== 'Enter') return;
    e.preventDefault();
    const firstStep = newStepsBox.querySelector('.reflist-new-step-input');
    if(firstStep && !firstStep.value) firstStep.focus();   // steps still to be typed: Enter goes to them first
    else addNewEntry();
  });
  if(contactAddOpen) showNewSteps(true);   // the page was redrawn while the form was open
  document.getElementById('refListNewCountryInput').addEventListener('keydown', e => {
    if(e.key === 'Enter'){ e.preventDefault(); addNewEntry(); }
  });
  document.getElementById('contactNewPhotoInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    if(!file) return;
    try{ setNewContactPhoto(await squarePhotoFile(file, 160)); }
    catch(err){ tell(err.message || 'Could not read that image file'); }
    e.target.value = '';
  });
  document.getElementById('contactNewPhotoRemove').addEventListener('click', () => setNewContactPhoto(''));
  document.querySelectorAll('#refListContactFields input').forEach(el => {
    el.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); addNewEntry(); }
    });
  });

  renderRefListItems();
  playContentTransition(main);
}

// A company or a contact while only being read: two lines, the whole row unfolds the rest.
// Contacts read A-Z by real name (first, last); one without a real name goes by the name it has
const byRealName = (a, b) => contactPersonLabel(a).localeCompare(contactPersonLabel(b), undefined, { sensitivity: 'base' });

function compactRowHtml(item, isContacts, activity){
  const open = refListOpenIds.has(item.id);
  const detail = (label, html) => html ? `<div class="rcp-row"><span class="rcp-k">${label}</span><span class="rcp-v">${html}</span></div>` : '';
  const name = metaItemName(item);
  let lead, title, sub, details;
  if(isContacts){
    const has = s => String(s || '').trim();
    const full = [item.firstName, item.lastName].some(has) ? [item.prefix, item.firstName, item.lastName].filter(has).join(' ') : '';
    const nick = has(item.nickname) || name;
    lead = contactAvatarHtml(item);
    title = `<span class="reflist-row-name">${escapeHtml(full || nick)}</span>${full ? `<span class="contact-card-nick">${escapeHtml(nick)}</span>` : ''}${item.contactType ? `<span class="contact-card-type">${escapeHtml(item.contactType)}</span>` : ''}`;
    sub = [item.jobTitle, item.company].filter(Boolean).map(escapeHtml).join(' · ')
      || ([full, item.department, item.email, item.phone, item.country].some(Boolean) ? '' : 'No details yet');
    details = detail('Department', escapeHtml(item.department || ''))
      + detail('Email', item.email ? `<a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a>` : '')
      + detail('Phone', escapeHtml(item.phone || ''))
      + detail('Country', escapeHtml(item.country || ''));
  }else{
    const abbr = (item.abbr || '').trim();
    const country = (item.country || '').trim();
    lead = item.image ? `<span class="reflist-company-logo"><img src="${escapeHtml(item.image)}" alt=""></span>`
      : `<span class="reflist-row-initials" aria-hidden="true">${escapeHtml(name.split(/\s+/).map(w => w.charAt(0)).join('').slice(0, 2).toUpperCase())}</span>`;
    title = `<span class="reflist-row-name">${escapeHtml(name)}${abbr ? ` (${escapeHtml(abbr)})` : ''}</span>`;
    sub = [country ? `${countryFlagBadgeHtml(country)} ${escapeHtml(country)}` : '<span class="reflist-row-missing">No country</span>', escapeHtml(companyTypes(item).join(', '))].filter(Boolean).join(' · ');
    const locations = (item.locations || []).map((loc, i) => {
      const address = (item.locationAddresses || [])[i] || '';
      return `<div class="reflist-location-item"><span class="reflist-location-chip">${escapeHtml(loc)}</span>${address ? `<span class="reflist-location-address">${escapeHtml(address)}</span>` : ''}</div>`;
    }).join('');
    const contacts = companyContacts(item, metaLists.salesReps, metaItemName);
    details = (locations ? `<div class="reflist-company-locations rcp-locs">${locations}</div>` : '')
      + companyBrandsViewHtml(companyBrands(item, metaLists.customers, ingredientMaster))
      + companyProfileViewHtml(item, contacts, metaItemName)
      + detail('Contacts', contacts.map(c => escapeHtml(contactPersonLabel(c))).join(', '));
  }
  return `
    <div class="reflist-item reflist-row${open ? ' open' : ''}" data-id="${escapeHtml(item.id)}">
      <button type="button" class="reflist-row-head" data-role="toggle" aria-expanded="${open}">
        ${lead}
        <span class="reflist-row-text"><span class="reflist-row-title">${title}</span>${sub ? `<span class="reflist-row-sub">${sub}</span>` : ''}</span>
        ${icon('chevron-down')}
      </button>
      <div class="reflist-row-body"${open ? '' : ' hidden'}>
        ${details}
        <div class="reflist-row-foot">
          <div class="reflist-item-meta">${activity.join('<br>')}</div>
          ${!isContacts && !(item.country || '').trim() ? '<button type="button" class="project-add reflist-add-country" data-role="edit" data-focus="country">+ Add country</button>' : ''}
          <button type="button" class="btn btn-sm" data-role="edit">${icon('pencil', 14)} Edit</button>
        </div>
      </div>
    </div>`;
}

// The Contact Directory's fields beyond Full Name (which just reuses the
// shared "name" field every other list already has) — one place to list
// them so the add form, the edit grid, and the "did anything actually
// change" check in saveEdit all stay in sync with each other.
const CONTACT_PREFIXES = ['Mr.', 'Ms.', 'Mrs.', 'Dr.'];
const CONTACT_EXTRA_FIELDS = ['prefix', 'firstName', 'lastName', 'nickname', 'contactType', 'company', 'country', 'jobTitle', 'department', 'email', 'phone'];

// actions: optional [label, onClick] buttons under the picture; the click also closes the view
export function openLogoLightbox(src, caption, actions = []){
  document.getElementById('logoLightbox')?.remove();
  const box = document.createElement('div');
  box.id = 'logoLightbox';
  box.className = 'logo-lightbox';
  box.innerHTML = `
    <div class="logo-lightbox-card">
      <img src="${escapeHtml(src)}" alt="${escapeHtml(caption)}">
      ${caption ? `<div class="logo-lightbox-caption">${escapeHtml(caption)}</div>` : ''}
    </div>`;
  if(actions.length){
    const bar = document.createElement('div');
    bar.className = 'logo-lightbox-actions';
    actions.forEach(([label, run]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm';
      b.textContent = label;
      b.addEventListener('click', run);
      bar.appendChild(b);
    });
    box.firstElementChild.appendChild(bar);
  }
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if(e.key === 'Escape') close(); };
  box.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
}

let contactNicknamesFilled = false;
// Contact photos: one small square JPEG per contact in its own contactPhotos/{contactId} doc (kept out of the
// metaLists doc so the 1 MB document limit is never reached), watched live while the Reference Lists are open.
let contactPhotos = new Map();
let unsubContactPhotos = null;
function watchContactPhotos(){
  if(unsubContactPhotos) return;
  unsubContactPhotos = onSnapshot(collection(db, 'contactPhotos'), snap => {
    contactPhotos = new Map(snap.docs.map(d => [d.id, d.data().image || '']));
    document.querySelectorAll('.contact-avatar[data-cid]').forEach(el => paintContactAvatar(el));
  }, err => console.warn('contactPhotos listener:', err));
}
function contactInitials(item){
  const words = [item.firstName, item.lastName].filter(s => String(s || '').trim());
  const src = words.length ? words : [String(item.nickname || '').trim() || metaItemName(item)];
  return src.map(w => String(w).trim().charAt(0)).join('').slice(0, 2).toUpperCase() || '?';
}
function contactAvatarHtml(item, big){
  return `<span class="contact-avatar${big ? ' contact-avatar-big' : ''}" data-cid="${escapeHtml(item.id)}" data-initials="${escapeHtml(contactInitials(item))}"></span>`;
}
function paintContactAvatar(el){
  const src = contactPhotos.get(el.dataset.cid);
  el.classList.toggle('has-photo', !!src);
  el.innerHTML = src ? `<img src="${src}" alt="">` : escapeHtml(el.dataset.initials);
  el.title = src ? 'Click to see the photo large' : '';
}
// center-cropped square, so every face sits the same in the round frame
function setNewContactPhoto(src){
  refListNewContactPhoto = src || '';
  const box = document.getElementById('contactNewPhotoPreview');
  if(!box) return;
  box.classList.toggle('has-photo', !!src);
  box.innerHTML = src ? `<img src="${src}" alt="">` : 'Photo';
  document.getElementById('contactNewPhotoRemove').style.display = src ? '' : 'none';
}
function squarePhotoFile(file, size){
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Could not read that image file'));
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.src = URL.createObjectURL(file);
  });
}

export function renderRefListItems(){
  const container = document.getElementById('refListItems');
  if(!container) return;
  paintTabCounts();
  container.classList.toggle('reflist-cols', refListActiveTab === 'customers');   // two a line on a wide screen
  if(refListActiveTab === 'codeGuide'){
    renderTrialCodeGuide(container);
    return;
  }
  if(refListActiveTab === 'foodAllergens'){
    renderFoodAllergensChart(container);
    return;
  }
  if(refListActiveTab === 'projectPriority'){
    renderProjectPriorityGuide(container);
    return;
  }
  const isDestinations = refListActiveTab === 'destinationCountries';
  const isCustomers = refListActiveTab === 'customers';
  const isProductTypes = refListActiveTab === 'productTypes';
  const isContacts = refListActiveTab === 'salesReps';
  const isCookingMethods = refListActiveTab === 'cookingMethods';
  const isEvaluationCriteria = refListActiveTab === 'evaluationCriteria';
  const allItems = [...(metaLists[refListActiveTab] || [])].sort((a,b) => metaItemName(a).localeCompare(metaItemName(b), undefined, { sensitivity: 'base', numeric: true }));
  if(isContacts && !contactNicknamesFilled && metaLists.salesReps.some(c => !String(c.nickname || '').trim())){
    contactNicknamesFilled = true;   // once per session: the listed name ("Bazz") becomes the Nickname of every contact that has none
    const updated = metaLists.salesReps.map(c => String(c.nickname || '').trim() ? c : { ...c, nickname: metaItemName(c) });
    metaLists = { ...metaLists, salesReps: updated };
    setDoc(metaListsDoc, { salesReps: updated }, { merge: true });
  }
  if(allItems.length === 0){
    container.innerHTML = `<div class="overview-empty">No ${META_LIST_LABELS[refListActiveTab].toLowerCase()} yet — add one above</div>`;
    return;
  }
  // Case-insensitive match against every text field an entry has (name,
  // country, contact details, steps, who added it...), skipping images.
  // The entry being edited always stays visible so typing in the search
  // box can never make the row you're editing vanish mid-edit.
  const searchText = refListSearch.trim().toLowerCase();
  const flatText = v => Array.isArray(v) ? v.map(flatText).join(' ') : (typeof v === 'string' && !v.startsWith('data:')) ? v : (typeof v === 'number' ? String(v) : (v && typeof v === 'object') ? Object.values(v).map(flatText).join(' ') : '');
  const brandText = item => { if(!isCustomers) return ''; const b = companyBrands(item, metaLists.customers, ingredientMaster); return [...b.derived.makes, ...b.derived.distributes].join(' '); };
  const items = searchText ? allItems.filter(item => item.id === refListEditingId || `${flatText(item)} ${brandText(item)}`.toLowerCase().includes(searchText)) : allItems;
  const found = isCustomers ? brandsFoundHtml(searchText) : '';
  if(items.length === 0){
    container.innerHTML = found + `<div class="overview-empty">No matches for "${escapeHtml(refListSearch.trim())}" in ${escapeHtml(META_LIST_LABELS[refListActiveTab])}</div>`;
    return;
  }
  if(!refListEditingId) clearCompanyDraft();
  const typeChips = isCustomers ? companyTypeFilterHtml(allItems, companyTypeFilter) : '';
  const shown = isCustomers && companyTypeFilter !== 'all' ? items.filter(i => i.id === refListEditingId || companyTypes(i).includes(companyTypeFilter))
    : isContacts ? [...items].sort(byRealName) : items;
  const wireTypeChips = () => container.querySelectorAll('[data-rcp-filter]').forEach(b => b.addEventListener('click', () => { companyTypeFilter = b.dataset.rcpFilter; renderRefListItems(); }));
  if(shown.length === 0){
    container.innerHTML = typeChips + `<div class="overview-empty">No ${escapeHtml(companyTypeFilter)} companies${searchText ? ' match the search' : ' yet. Tick the type when you add or edit a company'}</div>`;
    wireTypeChips();
    return;
  }
  // a redraw while typing (a location or step added or removed, a teammate's change) keeps what was typed
  const openRow = refListEditingId && refListDirtyId === refListEditingId ? container.querySelector(`.reflist-item[data-id="${CSS.escape(refListEditingId)}"]`) : null;
  const typed = ['name', 'abbr', 'country'].map(k => [`.reflist-item-${k}-input`, openRow?.querySelector(`.reflist-item-${k}-input`)?.value]);
  container.innerHTML = found + typeChips + shown.map(item => {
    const isEditing = item.id === refListEditingId;
    const activity = [];
    if(item.createdBy) activity.push(`Added by ${escapeHtml(item.createdBy)}${item.createdAt ? ' · ' + escapeHtml(formatActivityDateTime(item.createdAt)) : ''}`);
    if(item.updatedBy && item.updatedAt !== item.createdAt) activity.push(`Edited by ${escapeHtml(item.updatedBy)}${item.updatedAt ? ' · ' + escapeHtml(formatActivityDateTime(item.updatedAt)) : ''}`);
    const contactEditGridHtml = isContacts && isEditing ? `
      <div class="contact-photo-edit">
        ${contactAvatarHtml(item, true)}
        <label class="btn btn-sm">Upload photo<input type="file" accept="image/*" class="contact-photo-input" hidden></label>
        <button type="button" class="btn btn-sm contact-photo-remove">Remove photo</button>
        <span class="contact-card-dim">The photo is saved right away</span>
      </div>
      <div class="reflist-contact-grid">
        ${contactFieldHtml('Title', `<select class="reflist-contact-prefix-input"><option value="">Select</option>${[...CONTACT_PREFIXES, ...(item.prefix && !CONTACT_PREFIXES.includes(item.prefix) ? [item.prefix] : [])].map(p => `<option value="${escapeHtml(p)}"${item.prefix === p ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select>`)}
        ${[['firstname', 'First name', 'firstName'], ['lastname', 'Last name', 'lastName'], ['nickname', 'Nickname', 'nickname', 'text', 'e.g. BAZZ'], ['type', 'Contact type', 'contactType', 'text', 'e.g. Internal, Customer', 'contactTypeDatalist'],
          ['company', 'Company', 'company', 'text', '', 'customerDatalist'], ['country', 'Country', 'country', 'text', '', 'destinationDatalist'], ['jobtitle', 'Job title', 'jobTitle'], ['department', 'Department', 'department'], ['email', 'Email', 'email', 'email'], ['phone', 'Phone', 'phone', 'tel']]
          .map(([cls, label, key, type = 'text', hint = '', list = '']) => contactFieldHtml(label, `<input type="${type}" class="reflist-contact-${cls}-input"${list ? ` list="${list}"` : ''}${hint ? ` placeholder="${hint}"` : ''} value="${escapeHtml(item[key] || '')}">`)).join('')}
        <div class="contact-add-actions contact-edit-actions">
          <button type="button" class="btn btn-sm" data-role="duplicate">Duplicate</button>
          <button type="button" class="btn btn-sm btn-danger contact-edit-delete" data-role="delete">Delete</button>
          <button type="button" class="btn btn-primary btn-sm" data-role="save">Save</button>
          <button type="button" class="btn btn-sm" data-role="cancel">Cancel</button>
        </div>
      </div>
    ` : '';
    // Steps (Cooking Method only). While editing, an ordered add/remove-
    // one-at-a-time list, same wiring shape as Company Directory's
    // Locations and Test Results' Cooking Method steps (see
    // trialStringListHtml). Otherwise just a plain numbered list — the
    // same read-only .cooking-steps-list style a filled-in Cooking
    // Condition renders on the Projects side — instead of a row of
    // boxed, input-styled fields that make the plain list view look like
    // a data-entry table.
    const cookingStepsHtml = isCookingMethods
      ? (isEditing
        ? `
          <div class="reflist-locations-edit">
            <label class="reflist-locations-label">Steps (optional)</label>
            ${trialStringListHtml(refListEditingSteps, true, 'reflist-cooking-step-input', 'cooking-method-step', 'e.g. Deep fry 170°C, 5 min')}
          </div>
        `
        : ((item.steps || []).length ? `<ol class="cooking-steps-list">${item.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` : ''))
      : '';
    // Note (Cooking Method only) — one free-text field, hidden behind a
    // "+ Note" button until added (see refListEditingNoteAdded above) so a
    // method with nothing to say doesn't show an empty field by default.
    const cookingNoteHtml = isCookingMethods
      ? (isEditing
        ? (refListEditingNoteAdded
          ? `
            <div class="reflist-locations-edit">
              <label class="reflist-locations-label">Note (optional)</label>
              <div class="reflist-cooking-note-row">
                <input type="text" class="reflist-cooking-note-input" aria-label="Note" value="${escapeHtml(refListEditingNote)}" placeholder="e.g. Do not reheat more than once">
                <button type="button" class="icon-btn" data-role="remove-cooking-note" title="Remove note">${icon('x')}</button>
              </div>
            </div>
          `
          : `<button type="button" class="btn btn-sm add-row-btn" data-role="add-cooking-note">+ Note</button>`)
        : (item.note ? `<div class="reflist-cooking-note-display"><b>Note:</b> ${escapeHtml(item.note)}</div>` : ''))
      : '';
    // Sub-items (Evaluation Criteria only) — a broad topic like "Taste" can
    // be broken into specific ones (Sweetness, Salty, Sour...); Test
    // Results' "Pick a Criteria" dropdown lists each sub under its parent
    // rather than the bare parent name when there are any. Same live
    // add/remove list wiring as Cooking Method's Steps above.
    const subsHtml = isEvaluationCriteria
      ? (isEditing
        ? `
          <div class="reflist-locations-edit">
            <label class="reflist-locations-label">Sub-items (optional)</label>
            ${trialStringListHtml(refListEditingSubs, true, 'reflist-criteria-sub-input', 'criteria-sub', 'e.g. Sweetness')}
          </div>
        `
        : ((item.subs || []).length ? `<div class="reflist-company-locations">${item.subs.map(s => `<span class="reflist-location-chip">${escapeHtml(s)}</span>`).join('')}</div>` : ''))
      : '';
    const companyLogoImg = isEditing ? refListEditingCustomerImage : item.image;
    // Company Directory, editing: a labelled form in sections (logo + name/abbreviation/country, type, locations, factory profile)
    const companyEditHtml = isCustomers && isEditing ? `
      <div class="rce">
        <div class="rce-top">
          <div class="rce-logo">
            <div class="rce-logo-box">${companyLogoImg ? `<img class="reflist-company-logo-edit-preview" src="${escapeHtml(companyLogoImg)}" alt="">` : '<span>Logo</span>'}</div>
            <label class="btn btn-sm rce-upload">${companyLogoImg ? 'Change' : 'Upload logo'}<input type="file" class="reflist-company-logo-input" accept="image/*" hidden></label>
            ${companyLogoImg ? `<button type="button" class="btn btn-sm reflist-company-logo-remove">Remove</button>` : ''}
          </div>
          <div class="rce-fields">
            <div class="field rce-name"><label>Company name</label><input type="text" aria-label="Company name" class="reflist-item-name-input" value="${escapeHtml(item.name)}" placeholder="Full company name"></div>
            <div class="field"><label>Abbreviation</label><input type="text" aria-label="Abbreviation" class="reflist-item-abbr-input" placeholder="e.g. UHQ" maxlength="20" value="${escapeHtml(item.abbr || '')}" title="Short name of the company -- offered in Projects as the Initiated by choices"></div>
            <div class="field"><label>Country</label><input type="text" aria-label="Country" class="reflist-item-country-input" list="destinationDatalist" placeholder="Pick from Countries" value="${escapeHtml(item.country || '')}"></div>
            <div class="field rce-type"><label>Type</label>${companyTypesEditHtml(item)}</div>
          </div>
        </div>
        <div class="rce-sec">
          <div class="rce-sec-title">Locations <small>optional: offices, kitchens, factories</small></div>
          ${refListEditingLocations.map((name, idx) => `
            <div class="reflist-location-edit-row">
              <span class="trial-string-list-num">${idx + 1}.</span>
              <div class="reflist-location-fields">
                <div class="loc-kind">${locationTypeSelectHtml(name)}<input type="text" class="reflist-location-input" aria-label="Location name" value="${escapeHtml(name)}" placeholder="e.g. Kitchen, Factory 2"${locationIsCustom(name) ? '' : ' hidden'}></div>
                <textarea class="reflist-location-address-input" aria-label="Location address" rows="2" placeholder="Address of this location (optional)">${escapeHtml(refListEditingLocationAddrs[idx] || '')}</textarea>
              </div>
              <button type="button" class="icon-btn" data-role="remove-company-location" data-idx="${idx}" title="Remove">${icon('x')}</button>
            </div>`).join('')}
          <button type="button" class="btn btn-sm add-row-btn" data-role="add-company-location">+ Add location</button>
        </div>
        ${companyBrandsEditHtml(item, companyBrands(item, metaLists.customers, ingredientMaster).derived, brandCatalogue(metaLists.customers, ingredientMaster))}
        ${companyFactoryEditHtml(item, companyContacts(item, metaLists.salesReps, metaItemName), metaItemName)}
        <div class="contact-add-actions contact-edit-actions">
          <button type="button" class="btn btn-sm" data-role="duplicate">Duplicate</button>
          <button type="button" class="btn btn-sm btn-danger contact-edit-delete" data-role="delete">Delete</button>
          <button type="button" class="btn btn-primary btn-sm" data-role="save">Save</button>
          <button type="button" class="btn btn-sm" data-role="cancel">Cancel</button>
        </div>
      </div>` : '';
    if((isCustomers || isContacts) && !isEditing) return compactRowHtml(item, isContacts, activity);
    return `
    <div class="reflist-item${isEditing ? ' reflist-item-editing' : ''}" data-id="${escapeHtml(item.id)}">
      ${isDestinations ? countryFlagBadgeHtml(item.name) : ''}
      <div class="reflist-item-main">
        ${companyEditHtml}
        ${companyEditHtml ? '' : `
        <input type="text" aria-label="Name" class="reflist-item-name-input" value="${escapeHtml(item.name)}" ${isEditing ? '' : 'readonly tabindex="-1"'}${isContacts ? ' style="display:none;"' : ''}>
        `}
        ${contactEditGridHtml}
        ${cookingStepsHtml}
        ${cookingNoteHtml}
        ${subsHtml}
        ${activity.length ? `<div class="reflist-item-meta">${activity.join(' &nbsp;|&nbsp; ')}</div>` : ''}
      </div>
      ${isProductTypes ? `<span class="reflist-code-badge" data-code-badge>${escapeHtml(item.code || productTypeCode(item.name))}</span>` : ''}
      ${isEditing && (isContacts || isCustomers) ? '' : isEditing
        ? `<button class="icon-btn" title="Save" data-role="save">${icon('save')}</button><button class="icon-btn" title="Cancel" data-role="cancel">${icon('undo-2')}</button><button class="icon-btn" title="Duplicate" data-role="duplicate">${icon('copy')}</button><button class="icon-btn" title="Delete" data-role="delete">${icon('x')}</button>`
        : `<button class="icon-btn" title="Edit" data-role="edit">${icon('pencil')}</button>`}
    </div>
  `;
  }).join('');
  wireTypeChips();
  container.querySelectorAll('[data-role="toggle"]').forEach(btn => btn.addEventListener('click', () => {
    const row = btn.closest('.reflist-item');
    const open = !row.classList.contains('open');
    row.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    row.querySelector('.reflist-row-body').hidden = !open;
    if(open) refListOpenIds.add(row.dataset.id); else refListOpenIds.delete(row.dataset.id);
  }));
  if(isCustomers){ bindCompanyProfile(container); bindLocationTypes(container); }
  if(isCustomers && container.querySelector('.contact-avatar[data-cid]')){   // the Main Contact's photo, in the company edit form
    watchContactPhotos();
    container.querySelectorAll('.contact-avatar[data-cid]').forEach(paintContactAvatar);
  }

  if(isProductTypes){
    container.querySelectorAll('.reflist-item').forEach(row => {
      const nameInput = row.querySelector('.reflist-item-name-input');
      const badge = row.querySelector('[data-code-badge]');
      nameInput.addEventListener('input', () => { badge.textContent = productTypeCode(nameInput.value) || '—'; });
    });
  }

  // Click a company's logo to see it large (click anywhere or press Esc to close)
  container.querySelectorAll('.reflist-company-logo img, .reflist-company-logo-edit-preview').forEach(img => {
    img.style.cursor = 'zoom-in';
    img.addEventListener('click', e => {
      e.stopPropagation();
      const id = img.closest('.reflist-item')?.dataset.id;
      const company = metaLists.customers.find(c => c.id === id);
      openLogoLightbox(img.src, company ? metaItemName(company) : '');
    });
  });

  container.querySelectorAll('.reflist-flag-img').forEach(img => {
    img.addEventListener('error', () => {
      img.replaceWith(Object.assign(document.createElement('span'), { className: 'reflist-flag-fallback', textContent: img.dataset.fallback }));
    }, { once: true });
  });

  container.querySelectorAll('.reflist-company-logo-input').forEach(inp => {
    inp.addEventListener('change', async e => {
      const file = e.target.files[0];
      if(!file) return;
      try{
        refListEditingCustomerImage = await resizeImageFile(file, 200);
        renderRefListItems();
      }catch(err){
        tell(err.message || 'Could not read that image file');
      }
    });
  });
  container.querySelectorAll('.reflist-company-logo-remove').forEach(btn => {
    btn.addEventListener('click', () => {
      refListEditingCustomerImage = '';
      renderRefListItems();
    });
  });

  if(isContacts){
    watchContactPhotos();
    container.querySelectorAll('.contact-avatar[data-cid]').forEach(el => {
      paintContactAvatar(el);
      el.addEventListener('click', e => {
        const src = contactPhotos.get(el.dataset.cid);
        const c = metaLists.salesReps.find(x => x.id === el.dataset.cid);
        if(src) e.stopPropagation();
        if(src) openLogoLightbox(src, c ? metaItemName(c) : '');
      });
    });
    container.querySelectorAll('.contact-photo-input').forEach(inp => inp.addEventListener('change', async e => {
      const file = e.target.files[0];
      if(!file) return;
      const id = inp.closest('.reflist-item').dataset.id;
      try{
        const image = await squarePhotoFile(file, 160);
        await setDoc(doc(db, 'contactPhotos', id), { image, updatedAt: new Date().toISOString(), updatedBy: currentUser?.email || '' });
      }catch(err){ tell(err.message || 'Could not save that photo'); }
      inp.value = '';
    }));
    container.querySelectorAll('.contact-photo-remove').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.closest('.reflist-item').dataset.id;
      if(!contactPhotos.get(id) || !await askConfirm('Remove this contact\'s photo?', { title: 'Remove photo?', ok: 'Remove', danger: true })) return;
      try{ await deleteDoc(doc(db, 'contactPhotos', id)); }catch(err){ tell(err.message || 'Could not remove the photo'); }
    }));
  }

  // Same company-country auto-fill as the "+ Add" form above — see
  // contactNewCompany's own 'change' listener in mountRefListsView.
  container.querySelectorAll('.reflist-contact-company-input').forEach(inp => {
    inp.addEventListener('change', e => {
      const match = metaLists.customers.find(c => metaItemName(c) === e.target.value.trim());
      if(match && match.country){
        inp.closest('.reflist-item').querySelector('.reflist-contact-country-input').value = match.country;
      }
    });
  });

  if(openRow) typed.forEach(([selector, value]) => {
    const input = container.querySelector(`.reflist-item[data-id="${CSS.escape(refListEditingId)}"] ${selector}`);
    if(input && value !== undefined) input.value = value;
  });
  container.querySelectorAll('.rce .reflist-item-country-input').forEach(wireCountryHint);
  container.querySelectorAll('[data-role="edit"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const focusCountry = btn.dataset.focus === 'country';
      const nextId = btn.closest('.reflist-item').dataset.id;
      if(!await leaveRefListEdit()) return;
      refListEditingId = nextId;
      refListOpenIds.add(nextId);   // still unfolded after Save or Cancel
      refListAddedCountry = '';
      if(focusCountry) setTimeout(() => document.querySelector('.rce .reflist-item-country-input')?.focus(), 0);
      const editingItem = metaLists[refListActiveTab].find(x => x.id === refListEditingId);
      refListEditingCustomerImage = editingItem ? (editingItem.image || '') : '';
      refListEditingLocations = editingItem ? [...(editingItem.locations || [])] : [];
      refListEditingLocationAddrs = editingItem ? (editingItem.locations || []).map((_, i) => (editingItem.locationAddresses || [])[i] || '') : [];
      refListEditingSteps = editingItem ? [...(editingItem.steps || [])] : [];
      refListEditingSubs = editingItem ? [...(editingItem.subs || [])] : [];
      refListEditingNote = editingItem ? (editingItem.note || '') : '';
      if(isCustomers && editingItem) startCompanyDraft(editingItem);
      refListEditingNoteAdded = !!(editingItem && editingItem.note);
      renderRefListItems();
      const inp = container.querySelector(`.reflist-item[data-id="${CSS.escape(refListEditingId)}"] .reflist-item-name-input`);
      if(inp){ inp.focus(); inp.select(); }
    });
  });
  const saveEdit = async row => {
    const id = row.dataset.id;
    const item = metaLists[refListActiveTab].find(x => x.id === id);
    let newVal = row.querySelector('.reflist-item-name-input').value.trim();
    if(isContacts){
      const nick = row.querySelector('.reflist-contact-nickname-input').value.trim();
      const full = [row.querySelector('.reflist-contact-firstname-input').value.trim(), row.querySelector('.reflist-contact-lastname-input').value.trim()].filter(Boolean).join(' ');
      newVal = nick || full || newVal;
      row.querySelector('.reflist-contact-nickname-input').value = nick || newVal;
    }
    const newCountry = isCustomers ? row.querySelector('.reflist-item-country-input').value.trim() : undefined;
    const newAbbr = isCustomers ? row.querySelector('.reflist-item-abbr-input').value.trim() : undefined;
    if(isCustomers && newAbbr && metaLists.customers.some(c => c.id !== id && (c.abbr || '').toLowerCase() === newAbbr.toLowerCase())){
      tell(`The abbreviation "${newAbbr}" is already used by another company.`);
      return; // stay in edit mode so it can be fixed
    }
    // Read straight from the row's own DOM rather than trusting
    // refListEditingLocations to be fully up to date — its change-event
    // sync (below) can miss the very last keystroke if Enter triggers this
    // save before a location input's blur fires.
    const locationPairs = isCustomers
      ? [...row.querySelectorAll('.reflist-location-edit-row')]
          .map(r => ({ name: r.querySelector('.reflist-location-input').value.trim(), addr: r.querySelector('.reflist-location-address-input').value.trim() }))
          .filter(p => p.name)
      : undefined;
    const newLocations = isCustomers ? locationPairs.map(p => p.name) : undefined;
    const newLocationAddrs = isCustomers ? locationPairs.map(p => p.addr) : undefined;
    const newContact = isContacts ? {
      prefix: row.querySelector('.reflist-contact-prefix-input').value,
      firstName: row.querySelector('.reflist-contact-firstname-input').value.trim(),
      lastName: row.querySelector('.reflist-contact-lastname-input').value.trim(),
      nickname: row.querySelector('.reflist-contact-nickname-input').value.trim(),
      contactType: row.querySelector('.reflist-contact-type-input').value.trim(),
      company: row.querySelector('.reflist-contact-company-input').value.trim(),
      country: row.querySelector('.reflist-contact-country-input').value.trim(),
      jobTitle: row.querySelector('.reflist-contact-jobtitle-input').value.trim(),
      department: row.querySelector('.reflist-contact-department-input').value.trim(),
      email: row.querySelector('.reflist-contact-email-input').value.trim(),
      phone: row.querySelector('.reflist-contact-phone-input').value.trim()
    } : undefined;
    const newSteps = isCookingMethods
      ? [...row.querySelectorAll('.reflist-cooking-step-input')].map(el => el.value.trim()).filter(Boolean)
      : undefined;
    const newNote = isCookingMethods
      ? (row.querySelector('.reflist-cooking-note-input')?.value.trim() || '')
      : undefined;
    const newSubs = isEvaluationCriteria
      ? [...row.querySelectorAll('.reflist-criteria-sub-input')].map(el => el.value.trim()).filter(Boolean)
      : undefined;
    if(isCustomers && newCountry && !metaLists.destinationCountries.some(x => metaItemName(x) === newCountry)){
      tell(`"${newCountry}" is not in Countries yet. Press "+ Add" under the Country box, or pick one from the list.`);
      return; // stay in edit mode so the country can be fixed
    }
    if(isCustomers && [...row.querySelectorAll('.reflist-location-edit-row')].some(r =>
      r.querySelector('.reflist-location-address-input').value.trim() && !r.querySelector('.reflist-location-input').value.trim())){
      tell('Pick a Location Type for every location that has an address.');
      return; // stay in edit mode -- saving would drop that address
    }
    const profile = isCustomers ? readCompanyProfile(row) : null;
    const newCode = isProductTypes ? productTypeCode(newVal) : undefined;
    if(isProductTypes && metaLists.productTypes.some(x => x.id !== id && (x.code || '') === newCode)){
      tell(`The first 3 letters of "${newVal}" give the code "${newCode}", which is already used by another product type. Please use a different name.`);
      return; // stay in edit mode so the name can be fixed
    }
    const extra = isCustomers ? { country: newCountry, abbr: newAbbr, image: refListEditingCustomerImage, locations: newLocations, locationAddresses: newLocationAddrs, ...companyProfileExtra(item, profile) } : (isProductTypes ? { code: newCode } : (isContacts ? newContact : (isCookingMethods ? { steps: newSteps, note: newNote } : (isEvaluationCriteria ? { subs: newSubs } : {}))));
    const contactUnchanged = !isContacts || CONTACT_EXTRA_FIELDS.every(f => newContact[f] === (item[f] || ''));
    const imageUnchanged = !isCustomers || refListEditingCustomerImage === (item.image || '');
    const profileUnchanged = !isCustomers || companyProfileUnchanged(item, profile);
    const locationsUnchanged = !isCustomers || (JSON.stringify(newLocations) === JSON.stringify(item.locations || [])
      && JSON.stringify(newLocationAddrs) === JSON.stringify((item.locations || []).map((_, i) => (item.locationAddresses || [])[i] || '')));
    const stepsUnchanged = !isCookingMethods || JSON.stringify(newSteps) === JSON.stringify(item.steps || []);
    const noteUnchanged = !isCookingMethods || newNote === (item.note || '');
    const subsUnchanged = !isEvaluationCriteria || JSON.stringify(newSubs) === JSON.stringify(item.subs || []);
    if(!newVal || (newVal === item.name && (!isCustomers || (newCountry === (item.country || '') && newAbbr === (item.abbr || ''))) && imageUnchanged && profileUnchanged && contactUnchanged && locationsUnchanged && stepsUnchanged && noteUnchanged && subsUnchanged)){
      refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); return;
    }
    const taken = metaLists[refListActiveTab].some(x => x.id !== id && metaItemName(x) === newVal);
    const usedIn = newVal !== item.name && !taken ? refListUsage(refListActiveTab, item, metaLists, await bdProposalRecords(refListActiveTab)) : '';
    if(usedIn && !await askConfirm(`"${item.name}" is used in ${usedIn}. Renaming does not change them: they keep the old name.`, { title: 'Rename anyway?', ok: 'Rename' })) return;
    if(!renameMetaListItem(refListActiveTab, id, newVal, extra)){
      tell(`"${newVal}" is already in this list.`);
      return; // stay in edit mode so the name can be fixed
    }
    refListEditingId = null;
    refListEditingCustomerImage = null;
    refListEditingLocations = [];
    refListEditingSteps = [];
    refListEditingSubs = [];
    refListEditingNote = '';
    refListEditingNoteAdded = false;
    renderRefListItems();
  };
  container.querySelectorAll('[data-role="save"]').forEach(btn => {
    btn.addEventListener('click', () => saveEdit(btn.closest('.reflist-item')));
  });
  container.querySelectorAll('[data-role="cancel"]').forEach(btn => {
    btn.addEventListener('click', () => { refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); });
  });
  container.querySelectorAll('.reflist-item-name-input, .reflist-item-country-input, .reflist-contact-firstname-input, .reflist-contact-lastname-input, .reflist-contact-nickname-input, .reflist-contact-type-input, .reflist-contact-company-input, .reflist-contact-country-input, .reflist-contact-jobtitle-input, .reflist-contact-department-input, .reflist-contact-email-input, .reflist-contact-phone-input').forEach(inp => {
    inp.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); saveEdit(inp.closest('.reflist-item')); }
      else if(e.key === 'Escape'){ refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); }
    });
  });
  // Locations (Company Directory only) — a live add/remove list, same
  // wiring shape as Trial Results' Test Participants/Cooking Method.
  container.querySelector('[data-role="add-company-location"]')?.addEventListener('click', () => {
    refListEditingLocations.push('');
    refListEditingLocationAddrs.push('');
    renderRefListItems();
  });
  container.querySelectorAll('[data-role="remove-company-location"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      refListEditingLocations.splice(idx, 1);
      refListEditingLocationAddrs.splice(idx, 1);
      renderRefListItems();
    });
  });
  container.querySelectorAll('.reflist-location-address-input').forEach((inp, idx) => {
    inp.addEventListener('change', () => { refListEditingLocationAddrs[idx] = inp.value.trim(); });
  });
  container.querySelectorAll('.reflist-location-input').forEach((inp, idx) => {
    inp.addEventListener('change', () => { refListEditingLocations[idx] = inp.value.trim(); });
    inp.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); saveEdit(inp.closest('.reflist-item')); }
      else if(e.key === 'Escape'){ refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); }
    });
  });
  // Steps (Cooking Method only) — same live add/remove list wiring as
  // Locations above.
  container.querySelector('[data-role="add-cooking-method-step"]')?.addEventListener('click', () => {
    refListEditingSteps.push('');
    renderRefListItems();
  });
  container.querySelectorAll('[data-role="remove-cooking-method-step"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      refListEditingSteps.splice(idx, 1);
      renderRefListItems();
    });
  });
  container.querySelectorAll('.reflist-cooking-step-input').forEach((inp, idx) => {
    inp.addEventListener('change', () => { refListEditingSteps[idx] = inp.value.trim(); });
    inp.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); saveEdit(inp.closest('.reflist-item')); }
      else if(e.key === 'Escape'){ refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); }
    });
  });
  // Note (Cooking Method only) — revealed on demand via "+ Note", same
  // wiring shape as Steps above but a single field rather than a list.
  container.querySelector('[data-role="add-cooking-note"]')?.addEventListener('click', () => {
    refListEditingNoteAdded = true;
    renderRefListItems();
  });
  container.querySelector('[data-role="remove-cooking-note"]')?.addEventListener('click', () => {
    refListEditingNote = '';
    refListEditingNoteAdded = false;
    renderRefListItems();
  });
  container.querySelector('.reflist-cooking-note-input')?.addEventListener('input', e => {
    refListEditingNote = e.target.value;
  });
  container.querySelector('.reflist-cooking-note-input')?.addEventListener('keydown', e => {
    if(e.key === 'Enter'){ e.preventDefault(); saveEdit(e.target.closest('.reflist-item')); }
    else if(e.key === 'Escape'){ refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); }
  });
  // Sub-items (Evaluation Criteria only) — same live add/remove list wiring
  // as Steps above.
  container.querySelector('[data-role="add-criteria-sub"]')?.addEventListener('click', () => {
    refListEditingSubs.push('');
    renderRefListItems();
  });
  container.querySelectorAll('[data-role="remove-criteria-sub"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      refListEditingSubs.splice(idx, 1);
      renderRefListItems();
    });
  });
  container.querySelectorAll('.reflist-criteria-sub-input').forEach((inp, idx) => {
    inp.addEventListener('change', () => { refListEditingSubs[idx] = inp.value.trim(); });
    inp.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); saveEdit(inp.closest('.reflist-item')); }
      else if(e.key === 'Escape'){ refListEditingId = null; refListEditingCustomerImage = null; refListEditingLocations = []; refListEditingSteps = []; refListEditingSubs = []; refListEditingNote = ''; refListEditingNoteAdded = false; renderRefListItems(); }
    });
  });
  container.querySelectorAll('[data-role="duplicate"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.closest('.reflist-item').dataset.id;
      if(!await leaveRefListEdit()) return;
      duplicateMetaListItem(refListActiveTab, id);
      renderRefListItems();
    });
  });
  container.querySelectorAll('[data-role="delete"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.closest('.reflist-item').dataset.id;
      const item = metaLists[refListActiveTab].find(x => x.id === id);
      if(!item) return;
      const usedIn = refListUsage(refListActiveTab, item, metaLists, await bdProposalRecords(refListActiveTab));
      if(!await askConfirm(`Delete "${item.name}"?${usedIn ? ` It is used in ${usedIn}; they keep the name.` : ''} This cannot be undone.`, { title: 'Delete from the list?', ok: 'Delete', danger: true })) return;
      requestAuthConfirm(
        'Confirm Identity to Delete',
        `Enter your password to delete "${item.name}" from the list.`,
        () => {
          removeMetaListItem(refListActiveTab, id);
          if(refListEditingId === id) refListEditingId = null;
          renderRefListItems();
        }
      );
    });
  });
}

/* ---------- Reference Lists: Customers / Sales Reps / Destination Countries ---------- */
/* Each list holds { id, name } records rather than plain strings, so future
   fields (contact info, region, etc.) can be added per entry later without
   another data migration. */
export let metaListsLoaded = false;   // the recipe page waits for this
let metaLists = { customers: [], destinationCountries: [], salesReps: [], productTypes: [], units: [], cookingMethods: [], storageConditions: [], evaluationCriteria: [] };
const META_LIST_LABELS = { customers: 'Companies', salesReps: 'Contacts', destinationCountries: 'Countries', productTypes: 'Product Types', units: 'Units', cookingMethods: 'Cooking Instructions', storageConditions: 'Storage Conditions', evaluationCriteria: 'Sensory Attributes' };
// Seeded into metaLists.units the first time it's ever missing from the
// saved doc (see attachMetaListsListener) — the exact same values every
// Portion Weight/Packing/MOQ/Flavor-per unit dropdown used to be hardcoded
// to, so existing recipes/projects keep showing the same units after the
// switch to a user-editable list instead of losing them.
const DEFAULT_UNIT_SEED = ['g','kg','ml','L','oz','lb','pcs','pack','bag','box','sachet','pouch','tray','carton','case'];

// The trial-code abbreviation (see the Trial Code Format tab) is always the
// first 3 letters of the product type name, uppercased — never typed by
// hand, so two types can never drift out of sync with their own code.
export function productTypeCode(name){
  return (name || '').trim().slice(0, 3).toUpperCase();
}

/* Normalizes a stored list entry to a { id, name, createdBy, createdAt,
   updatedBy, updatedAt } record — older data (or the very first values
   saved before this list tracked activity) may just be a plain string. */
function metaItem(entry){
  if(typeof entry === 'string'){
    return { id: uid(), name: entry, createdBy: '', createdAt: null, updatedBy: '', updatedAt: null };
  }
  return entry;
}
export function metaItemName(entry){
  return typeof entry === 'string' ? entry : (entry.name || '');
}

function metaListsReady(){
  if(metaListsLoaded) return;
  metaListsLoaded = true;
  if(currentId && !mainFeatureView) renderMain();
}

export function attachMetaListsListener(){
  unsubscribeMetaLists = onSnapshot(metaListsDoc, snap => {
    const data = snap.data() || {};
    // "units" is a field the saved doc never had before — undefined (not
    // just an empty array, which would mean the user deliberately cleared
    // it) means this is the very first load since the switch to an
    // editable list, so seed it with the same values every unit dropdown
    // used to be hardcoded to and persist that seed immediately.
    const needsUnitSeed = data.units === undefined;
    metaLists = {
      customers: (Array.isArray(data.customers) ? data.customers : []).map(metaItem),
      destinationCountries: (Array.isArray(data.destinationCountries) ? data.destinationCountries : []).map(metaItem),
      salesReps: (Array.isArray(data.salesReps) ? data.salesReps : []).map(metaItem),
      productTypes: (Array.isArray(data.productTypes) ? data.productTypes : []).map(metaItem),
      units: needsUnitSeed
        ? DEFAULT_UNIT_SEED.map(name => ({ id: uid(), name, createdBy: '', createdAt: null, updatedBy: '', updatedAt: null }))
        : (Array.isArray(data.units) ? data.units : []).map(metaItem),
      cookingMethods: (Array.isArray(data.cookingMethods) ? data.cookingMethods : []).map(metaItem),
      storageConditions: (Array.isArray(data.storageConditions) ? data.storageConditions : []).map(metaItem),
      evaluationCriteria: (Array.isArray(data.evaluationCriteria) ? data.evaluationCriteria : []).map(metaItem),
      brandNotSame: Array.isArray(data.brandNotSame) ? data.brandNotSame : []
    };
    // Targeted write (merge:true, only the units field) for the same
    // reason as addMetaListValue/renameMetaListItem/removeMetaListItem
    // below -- never write the whole shared doc back from an in-memory
    // copy, only the one field actually being touched.
    // never seed from an offline, empty cache: it would overwrite the real units
    if(needsUnitSeed && !snap.metadata.fromCache) setDoc(metaListsDoc, { units: metaLists.units }, { merge: true });
    renderMetaDatalists();
    if(mainFeatureView === 'refLists') renderRefListItems();
    if(mainFeatureView === 'dataCheck') refreshDataCheck();
    if(snap.exists() || !snap.metadata.fromCache) metaListsReady();
  }, err => {
    console.error('Forge: meta lists listener error', err);
    metaListsReady();
  });
}

/* New entries can only be added via the Reference Lists modal (not by
   typing a new value straight into a recipe's Customer/Destination/Sales
   Rep field — see bindComboField) so the list stays a deliberately curated
   set instead of accumulating typos from free text. */
/* extra carries fields beyond "name" — currently only Factories use this,
   for their Location field. */
function addMetaListValue(key, value, extra = {}){
  const v = (value || '').trim();
  if(!v || metaLists[key].some(item => metaItemName(item) === v)) return;
  const now = Date.now();
  const who = currentUser?.email || '';
  const newId = uid();
  const updated = [...metaLists[key], { id: newId, name: v, ...extra, createdBy: who, createdAt: now, updatedBy: who, updatedAt: now }]
    .sort((a,b) => metaItemName(a).localeCompare(metaItemName(b)));
  metaLists = { ...metaLists, [key]: updated };
  // Writes only the one list that actually changed (merge:true, and only
  // this one field in the payload) rather than the whole metaLists object
  // -- every list shares this single Firestore doc, so a full-object write
  // built from a stale or not-yet-loaded in-memory copy would silently
  // wipe every OTHER list back to empty. A targeted write can never do
  // that no matter how stale the rest of the in-memory copy is.
  setDoc(metaListsDoc, { [key]: updated }, { merge: true });
  logActivityEvent('created', META_LIST_LABELS[key] || key, v);
  return newId;
}
/* Renaming in place (rather than delete + re-add) is what lets "edited by /
   when" mean something distinct from "added by / when". Returns false
   without saving if the new name collides with another entry already in
   the same list. */
function renameMetaListItem(key, id, newName, extra = {}){
  const v = (newName || '').trim();
  if(!v) return false;
  if(metaLists[key].some(item => item.id !== id && metaItemName(item) === v)) return false;
  const before = metaLists[key].find(item => item.id === id);
  const updated = metaLists[key].map(item => item.id === id
    ? { ...item, name: v, ...extra, updatedBy: currentUser?.email || '', updatedAt: Date.now() }
    : item
  );
  metaLists = { ...metaLists, [key]: updated };
  setDoc(metaListsDoc, { [key]: updated }, { merge: true });
  logActivityEvent('updated', META_LIST_LABELS[key] || key, v, (before && metaItemName(before) !== v) ? [{ field: 'Name', before: metaItemName(before), after: v }] : []);
  return true;
}
function removeMetaListItem(key, id){
  const removed = metaLists[key].find(item => item.id === id);
  const updated = metaLists[key].filter(item => item.id !== id);
  metaLists = { ...metaLists, [key]: updated };
  setDoc(metaListsDoc, { [key]: updated }, { merge: true });
  logActivityEvent('deleted', META_LIST_LABELS[key] || key, removed ? metaItemName(removed) : 'Untitled');
}
// Clones every field on the source entry (steps/note/locations/contact
// fields/etc. -- whatever that list's own shape carries), not just its
// name, since a duplicate is meant to be a starting point that's already
// most of the way there, not a blank row with the old name pre-filled.
// Its own name always gets a fresh "(Copy)"/"(Copy 2)"/... suffix, since
// every entry in a list must have a unique name (see addMetaListValue).
function duplicateMetaListItem(key, id){
  const source = metaLists[key].find(item => item.id === id);
  if(!source) return;
  const baseName = metaItemName(source);
  let name = `${baseName} (Copy)`;
  for(let n = 2; metaLists[key].some(item => metaItemName(item) === name); n++){
    name = `${baseName} (Copy ${n})`;
  }
  const now = Date.now();
  const who = currentUser?.email || '';
  const clone = { ...source, id: uid(), name, createdBy: who, createdAt: now, updatedBy: who, updatedAt: now };
  const updated = [...metaLists[key], clone].sort((a,b) => metaItemName(a).localeCompare(metaItemName(b)));
  metaLists = { ...metaLists, [key]: updated };
  setDoc(metaListsDoc, { [key]: updated }, { merge: true });
  logActivityEvent('created', META_LIST_LABELS[key] || key, name);
}
function brandsFoundHtml(search){
  const key = brandKey(search);
  if(key.length < 2) return '';
  const rows = [...brandCatalogue(metaLists.customers, ingredientMaster).values()].filter(b => b.key.includes(key))
    .sort((a, b) => b.key.startsWith(key) - a.key.startsWith(key) || a.name.localeCompare(b.name)).slice(0, 5);
  const line = (label, names) => `<div class="rcp-row"><span class="rcp-k">${label}</span><span class="rcp-v">${names.size ? escapeHtml([...names].join(', ')) : '<span class="rcp-dim">Not known yet</span>'}</span></div>`;
  return rows.length ? `<div class="brand-found">${rows.map(b => `<div class="brand-found-item"><b>${escapeHtml(b.name)}</b>${line('Manufacturer', b.makers)}${line('Distributor', b.distributors)}</div>`).join('')}</div>` : '';
}
/* A new brand from the ingredient form, added to the companies ticked there (a company not listed yet is added too). */
export function addCompanyBrands(brand, picks){
  const now = Date.now(), who = currentUser?.email || '';
  const known = brandCatalogue(metaLists.customers, ingredientMaster);
  let customers = [...metaLists.customers];
  picks.forEach(({ company, role }) => {
    let target = findCompany(customers, company);
    if(!target){
      target = { id: uid(), name: company.trim(), types: ['Supplier'], createdBy: who, createdAt: now, updatedBy: who, updatedAt: now };
      customers.push(target);
      logActivityEvent('created', META_LIST_LABELS.customers, target.name);
    }
    const field = role === 'maker' ? 'makerBrands' : 'distributorBrands', other = role === 'maker' ? 'distributorBrands' : 'makerBrands';
    const next = { ...target, [field]: withBrand(target[field] || [], brand, known), [other]: (target[other] || []).filter(b => brandKey(b) !== brandKey(brand)), updatedBy: who, updatedAt: now };
    customers = customers.map(c => c.id === target.id ? next : c);
    logActivityEvent('updated', META_LIST_LABELS.customers, target.name, [{ field: role === 'maker' ? 'Manufacturer of' : 'Distributor of', before: (target[field] || []).join(', '), after: next[field].join(', ') }]);
  });
  saveCompanies(customers);
}
/* Merging two spellings (Data check): the company lists follow the spelling kept. */
export function renameBrandInCompanies(from, to){
  let changed = 0;
  const swap = list => [...new Set((list || []).map(b => b.trim() === from ? to : b))];
  const customers = metaLists.customers.map(c => {
    if(![...(c.makerBrands || []), ...(c.distributorBrands || [])].some(b => b.trim() === from)) return c;
    changed++;
    const makerBrands = swap(c.makerBrands);
    return { ...c, makerBrands, distributorBrands: swap(c.distributorBrands).filter(b => !makerBrands.includes(b)), updatedBy: currentUser?.email || '', updatedAt: Date.now() };
  });
  if(changed) saveCompanies(customers);
  return changed;
}
export function markBrandsNotSame(id){
  const brandNotSame = [...new Set([...(metaLists.brandNotSame || []), id])];
  metaLists = { ...metaLists, brandNotSame };
  setDoc(metaListsDoc, { brandNotSame }, { merge: true });
}
function saveCompanies(list){
  const customers = [...list].sort((a, b) => metaItemName(a).localeCompare(metaItemName(b)));
  metaLists = { ...metaLists, customers };
  setDoc(metaListsDoc, { customers }, { merge: true }).catch(err => {
    console.error('Forge: failed to save the companies', err);
    tell('Could not save the brand to Company Directory: ' + err.message);
  });
  renderMetaDatalists();
}
function renderMetaDatalists(){
  const map = { customers: 'customerDatalist', destinationCountries: 'destinationDatalist', salesReps: 'salesRepDatalist', productTypes: 'productTypeDatalist', units: 'unitsDatalist', cookingMethods: 'cookingMethodDatalist', storageConditions: 'storageConditionDatalist', evaluationCriteria: 'evaluationCriteriaDatalist' };
  Object.entries(map).forEach(([key, listId]) => {
    const el = document.getElementById(listId);
    if(!el) return;
    el.innerHTML = metaLists[key].map(item => `<option value="${escapeHtml(metaItemName(item))}"></option>`).join('');
  });
  // Initiated by (Projects): the companies' short names, with the full company name as the hint
  const initiated = document.getElementById('initiatedByDatalist');
  if(initiated){
    initiated.innerHTML = metaLists.customers
      .filter(c => (c.abbr || '').trim())
      .sort((a, b) => a.abbr.localeCompare(b.abbr))
      .map(c => `<option value="${escapeHtml(c.abbr)}">${escapeHtml(metaItemName(c))}</option>`).join('');
  }
}

let unsubscribeMetaLists = null;

// Tears down the metaLists Firestore listener and resets the shared
// reference-lists state to empty — called from the shared sign-out handler
// in app.js, kept here so that handler doesn't need write access to
// bindings this module owns (same pattern as resetTrialsState/
// resetMaterialsState). Also fixes a pre-existing bug: the old inline
// sign-out reset only cleared 4 of the 7 keys (productTypes/units/
// cookingMethods were added later and never added to that reset) — harmless
// in practice since the next sign-in's snapshot immediately overwrites it,
// but this resets the complete, current shape instead of a stale one.
export function resetRefListsState(){
  metaListsLoaded = false;
  if(unsubContactPhotos){ unsubContactPhotos(); unsubContactPhotos = null; }
  contactPhotos = new Map();
  if(unsubscribeMetaLists){ unsubscribeMetaLists(); unsubscribeMetaLists = null; }
  metaLists = { customers: [], destinationCountries: [], salesReps: [], productTypes: [], units: [], cookingMethods: [], storageConditions: [], evaluationCriteria: [] };
}

export { metaLists, unsubscribeMetaLists, FOOD_ALLERGEN_COLUMNS };
