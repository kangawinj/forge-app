// The Brand box of the ingredient form: offers the brands already in use, warns about a near-miss spelling, and
// lets a new brand be added to the companies that make or distribute it when the ingredient is saved.
import { escapeHtml, ingredientMaster } from './app.js';
import { metaLists, addCompanyBrands } from './reflists.js';
import { brandKey, brandCatalogue, similarKeys, findCompany } from './brands.js';
import { wireSuggestKeys } from './suggest-keys.js';

const el = id => document.getElementById(id);
const val = id => (el(id)?.value || '').trim();
const lower = s => s.toLowerCase();

let editingId = () => null;
let touched = false;               // the brand box was typed in or picked since the form was filled
let kept = '';                     // key of a spelling the user chose to keep despite the warning
const unticked = new Set();        // companies (lower case) not to add the new brand to
let extra = [];                    // { company, role } added with "+ Another company"

const catalogue = () => brandCatalogue(metaLists.customers, ingredientMaster, editingId());

// where the typed brand stands: known, a near-miss of a known one, or new
function state(){
  const typed = val('mf-brand'), key = brandKey(typed);
  if(!key) return { typed, key };
  const known = catalogue();
  if(known.has(key)) return { typed, key, exact: known.get(key) };
  const near = kept === key ? null : [...known.values()].filter(b => similarKeys(b.key, key)).sort((a, b) => b.count - a.count)[0];
  return { typed, key, near, isNew: !near };
}

// the companies a new brand can be added to: the ones named on this form, then any picked by hand
function picks(){
  const maker = val('mf-manufacturer'), seller = val('mf-vendorName');
  const rows = [];
  if(maker) rows.push({ company: maker, role: 'maker' });
  if(seller && lower(seller) !== lower(maker)) rows.push({ company: seller, role: 'distributor' });
  return rows;
}

const ROLE = { maker: 'Manufacturer', distributor: 'Distributor' };
const isNewCompany = name => (findCompany(metaLists.customers, name) ? '' : ' <span class="brand-dim">(new in Company Directory)</span>');

function renderHint(){
  const box = el('brandHint');
  if(!box) return;
  const s = touched ? state() : {};
  if(s.near){
    box.innerHTML = `<div class="brand-hint">Close to <b>${escapeHtml(s.near.name)}</b>, already in use.
      <div class="brand-hint-actions"><button type="button" class="btn btn-sm btn-primary" data-brand-use="${escapeHtml(s.near.name)}">Use ${escapeHtml(s.near.name)}</button>
      <button type="button" class="btn btn-sm" data-brand-keep>Keep “${escapeHtml(s.typed)}”</button></div></div>`;
    return;
  }
  if(!s.isNew){ box.innerHTML = ''; return; }
  const rows = picks();
  box.innerHTML = `<div class="brand-hint">New brand.${rows.length || extra.length ? ' Add it to:' : ''}
    ${rows.map(r => `<label class="brand-pick"><input type="checkbox" data-brand-company="${escapeHtml(lower(r.company))}"${unticked.has(lower(r.company)) ? '' : ' checked'}>
      <span>${escapeHtml(r.company)} <span class="brand-dim">· ${ROLE[r.role]}</span>${isNewCompany(r.company)}</span></label>`).join('')}
    ${extra.map((r, i) => `<div class="brand-extra" data-brand-extra="${i}">
      <input type="text" list="customerDatalist" aria-label="Company" placeholder="Company" value="${escapeHtml(r.company)}">
      <select aria-label="Role">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}"${k === r.role ? ' selected' : ''}>${v}</option>`).join('')}</select>
    </div>`).join('')}
    <div class="brand-hint-actions"><button type="button" class="btn btn-sm" data-brand-more>+ ${rows.length || extra.length ? 'Another company' : 'Add to a company'}</button></div></div>`;
}

const closeList = () => { const box = el('brandSuggest'); if(box){ box.classList.remove('open'); box.innerHTML = ''; } };

function openList(){
  const box = el('brandSuggest');
  const typed = val('mf-brand'), key = brandKey(typed);
  const here = [val('mf-manufacturer'), val('mf-vendorName')].filter(Boolean).map(n => lower(findCompany(metaLists.customers, n)?.name || n));
  const mine = b => [...b.makers, ...b.distributors].some(n => here.includes(lower(n)));
  const rows = [...catalogue().values()]
    .filter(b => (key ? b.key.includes(key) : mine(b)) && b.name !== typed)
    .sort((a, b) => mine(b) - mine(a) || b.key.startsWith(key) - a.key.startsWith(key) || b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 8);
  const marked = name => {
    const at = typed ? lower(name).indexOf(lower(typed)) : -1;
    return at < 0 ? escapeHtml(name) : `${escapeHtml(name.slice(0, at))}<b>${escapeHtml(name.slice(at, at + typed.length))}</b>${escapeHtml(name.slice(at + typed.length))}`;
  };
  box.innerHTML = rows.map(b => `<div class="ing-suggestion-item" data-name="${escapeHtml(b.name)}"><span class="ing-suggestion-name">${marked(b.name)}</span>
    <span class="ing-suggestion-brand">${mine(b) ? 'this company' : b.count ? `${b.count} ingredient${b.count === 1 ? '' : 's'}` : 'company list'}</span></div>`).join('');
  box.classList.toggle('open', !!rows.length);
}

function use(name){
  const input = el('mf-brand');
  input.value = name;
  touched = true;
  closeList();
  renderHint();
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function resetBrandBox(){
  touched = false;
  kept = '';
  unticked.clear();
  extra = [];
  closeList();
  renderHint();
}

// wired once per mount of the Ingredients page; currentId says which ingredient is being edited
export function wireBrandBox(currentId){
  editingId = currentId;
  const input = el('mf-brand'), suggest = el('brandSuggest'), hint = el('brandHint');
  input.addEventListener('input', () => { touched = true; openList(); renderHint(); });
  input.addEventListener('focus', openList);
  input.addEventListener('blur', closeList);
  input.addEventListener('change', () => { const s = state(); if(s.exact) input.value = s.exact.name; });   // the spelling already in use
  wireSuggestKeys(input, () => suggest, openList);
  suggest.addEventListener('mousedown', e => {
    const item = e.target.closest('[data-name]');
    e.preventDefault();   // the box keeps the focus
    if(item) use(item.dataset.name);
  });
  ['mf-vendorName', 'mf-manufacturer'].forEach(id => ['input', 'change'].forEach(type => el(id).addEventListener(type, renderHint)));
  hint.addEventListener('click', e => {
    const useIt = e.target.closest('[data-brand-use]');
    if(useIt) use(useIt.dataset.brandUse);
    else if(e.target.closest('[data-brand-keep]')){ kept = brandKey(val('mf-brand')); renderHint(); }
    else if(e.target.closest('[data-brand-more]')){
      extra.push({ company: '', role: 'distributor' });
      renderHint();
      hint.querySelector('[data-brand-extra]:last-of-type input')?.focus();
    }
  });
  const track = e => {
    const box = e.target.closest('[data-brand-company]');
    if(box){ box.checked ? unticked.delete(box.dataset.brandCompany) : unticked.add(box.dataset.brandCompany); return; }
    const row = e.target.closest('[data-brand-extra]');
    if(row) extra[row.dataset.brandExtra] = { company: row.querySelector('input').value.trim(), role: row.querySelector('select').value };
  };
  hint.addEventListener('input', track);
  hint.addEventListener('change', track);
  resetBrandBox();
}

// at Save: the brand to store, and a function that adds it to the ticked companies once the ingredient is written
export function brandForSave(){
  const s = state();
  const brand = s.exact && touched ? s.exact.name : s.typed;
  const chosen = touched && s.isNew
    ? [...picks().filter(r => !unticked.has(lower(r.company))), ...extra.filter(r => r.company)]
    : [];
  return { brand, addToCompanies: () => { if(chosen.length) addCompanyBrands(brand, chosen); } };
}
