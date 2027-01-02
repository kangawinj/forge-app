// Company Directory: company types (Customer / Factory / Supplier), the filter chips above the list, and the Factory Profile
// (what a factory visit report holds: employees, product range, certifications, capacity, strengths, challenges, ...).
// Stored on the company entry itself as  types: ['Factory', ...]  and  factory: { ... }  -- nothing else in the app reads them yet, so
// companies saved before this feature simply have neither and keep working. The Main Contact is picked from the Contact Directory
// entries whose Company is this company; only its name is stored.
import { escapeHtml } from './app.js';
import { brandKey, withBrand } from './brands.js';

export const COMPANY_TYPES = ['Customer', 'Factory', 'Supplier'];
export const COMMON_CERTIFICATIONS = ['HACCP', 'ISO 9001', 'ISO 22000', 'FSSC 22000', 'BRCGS', 'GMP', 'HALAL', 'MSC', 'ASC', 'BAP', 'IFS'];
const FACTORY_TEXT_FIELDS = [
  ['employees', 'Employees', 'e.g. 300 to 400 people, mostly Myanmar nationals', 'input'],
  ['productRange', 'Product range', 'What the factory makes', 'textarea'],
  ['capacity', 'Capacity and equipment', 'e.g. 25,000 t/year. Breading line, fryers, steamer', 'textarea'],
  ['strengths', 'Strengths', 'Characteristics and strengths', 'textarea'],
  ['challenges', 'Challenges', 'Challenges and threats', 'textarea'],
  ['remarks', 'Remarks', 'Anything else worth noting', 'textarea'],
  ['devComments', 'Developer comments', 'Fit with our products, next steps', 'textarea']
];

export const companyTypes = item => (Array.isArray(item && item.types) ? item.types.filter(t => COMPANY_TYPES.includes(t)) : []);
export const isFactory = item => companyTypes(item).includes('Factory');
const certs = f => (Array.isArray(f && f.certifications) ? f.certifications : []);

export const blankFactory = () => ({
  employees: '', productRange: '', certifications: [], capacity: '', strengths: '', challenges: '', remarks: '',
  devComments: '', mainContact: ''
});
const cleanFactory = f => ({ ...blankFactory(), ...(f || {}), certifications: certs(f) });

// the unsaved text of the row being edited, so a redraw (adding a location, say) does not wipe what was typed
let draft = null;
export function startCompanyDraft(item){
  draft = { types: companyTypes(item), factory: cleanFactory(item && item.factory), ...brandsOf(item) };
}
export function clearCompanyDraft(){ draft = null; }

/* ---------- filter chips above the list ---------- */
export function companyTypeFilterHtml(items, active){
  const count = t => t === 'all' ? items.length : items.filter(i => companyTypes(i).includes(t)).length;
  const chip = (key, label) => `<button type="button" class="rcp-filter-chip${active === key ? ' active' : ''}" data-rcp-filter="${key}">${escapeHtml(label)} <span>${count(key)}</span></button>`;
  return `<div class="rcp-filter"><span class="rcp-filter-label">Type:</span>${chip('all', 'All')}${COMPANY_TYPES.map(t => chip(t, t)).join('')}</div>`;
}

/* ---------- reading (not editing) ---------- */
// one "label: value" line of the company card (value is already safe HTML)
const cardRow = (label, value) => `<div class="rcp-row"><span class="rcp-k">${label}</span><span class="rcp-v">${value}</span></div>`;

// contacts: the Contact Directory entries whose Company is this company
export function companyContacts(item, contactList, nameOf){
  const name = nameOf(item);
  return (contactList || []).filter(c => String(c.company || '').trim() === name);
}
export function companyProfileViewHtml(item, contacts, nameOf){
  if(!isFactory(item)) return '';
  const f = cleanFactory(item.factory);
  const block = (label, text, cls = '') => String(text || '').trim()
    ? `<div class="rcp-block ${cls}"><div class="rcp-block-label">${escapeHtml(label)}</div><div class="rcp-block-text">${escapeHtml(text)}</div></div>` : '';
  const main = String(f.mainContact || '').trim();
  const who = main ? (contacts || [])[findContact(contacts || [], main, nameOf)] : null;
  const bits = who ? [who.jobTitle, who.email, who.phone].filter(Boolean).map(escapeHtml).join(' · ') : '';
  const mainHtml = main ? cardRow('Main contact', `${escapeHtml(who ? contactLabel(who, nameOf) : main)}${bits ? ' <span class="rcp-dim">· ' + bits + '</span>' : ''}`) : '';
  const hasBody = [f.productRange, f.capacity, f.strengths, f.challenges, f.remarks, f.devComments].some(s => String(s || '').trim());
  return `
    <div class="rcp-profile">
      ${certs(f).length ? cardRow('Certifications', escapeHtml(certs(f).join(', '))) : ''}
      ${f.employees ? cardRow('Employees', escapeHtml(f.employees)) : ''}
      ${mainHtml}
      ${hasBody ? `<details class="rcp-details"><summary>Factory profile</summary>
        <div class="rcp-grid">
          ${block('Product range', f.productRange)}${block('Capacity and equipment', f.capacity)}
          ${block('Strengths', f.strengths, 'rcp-good')}${block('Challenges', f.challenges, 'rcp-warn')}
          ${block('Remarks', f.remarks)}${block('Developer comments', f.devComments)}
        </div></details>` : ''}
    </div>`;
}

/* ---------- editing ---------- */
// Certifications: a dropdown of tick boxes, several can be picked; anything not on the list is typed under "Other".
// The hidden field carries the value that is saved, as a comma list.
const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();
function certPickerHtml(list){
  const known = c => COMMON_CERTIFICATIONS.some(k => sameText(k, c));
  return `
    <div class="field rcp-cert-field"><label>Certifications</label>
      <details class="rcp-cert-dd">
        <summary><span class="rcp-cert-picked">${escapeHtml(list.join(', ') || 'Select')}</span></summary>
        <div class="rcp-cert-menu">
          <div class="rcp-cert-opts">${COMMON_CERTIFICATIONS.map(k => `<label class="rcp-cert-opt"><input type="checkbox" class="rcp-cert-cb" value="${escapeHtml(k)}" ${list.some(c => sameText(k, c)) ? 'checked' : ''}> ${escapeHtml(k)}</label>`).join('')}</div>
          <input type="text" aria-label="Other certifications" class="rcp-cert-other" value="${escapeHtml(list.filter(c => !known(c)).join(', '))}" placeholder="Other (separate with commas)">
        </div>
      </details>
      <input type="hidden" class="rcp-in" data-rcp="certifications" value="${escapeHtml(list.join(', '))}">
    </div>`;
}
// Main Contact: pick one of this company's Contact Directory entries (listed as title, first name, last name) and see
// everything recorded about them; "Other..." takes a typed name. The text field carries the value that is saved.
const joined = parts => parts.map(s => String(s || '').trim()).filter(Boolean).join(' ');
const contactLabel = (c, nameOf) => (joined([c.firstName, c.lastName]) ? joined([c.prefix, c.firstName, c.lastName]) : String(c.nickname || '').trim() || nameOf(c));
// which entry a saved Main Contact name refers to (with or without the title, or the nickname); -1 = typed by hand
function findContact(contacts, value, nameOf){
  const same = s => !!s && sameText(String(s).trim(), String(value || '').trim());
  return contacts.findIndex(c => [contactLabel(c, nameOf), joined([c.firstName, c.lastName]), c.nickname, nameOf(c)].some(same));
}
function contactPickerHtml(value, contacts, nameOf){
  const picked = findContact(contacts, value, nameOf);
  const other = picked < 0 && !!String(value || '').trim();
  const info = (c, i) => {
    const nick = String(c.nickname || '').trim() || nameOf(c);
    const initials = (joined([c.firstName, c.lastName]) || nick).split(/\s+/).map(w => w.charAt(0)).join('').slice(0, 2).toUpperCase() || '?';
    const rows = [['Nickname', nick], ['Contact type', c.contactType], ['Job title', c.jobTitle], ['Department', c.department],
      ['Company', c.company], ['Country', c.country], ['Email', c.email], ['Phone', c.phone]].filter(r => String(r[1] || '').trim());
    return `<div class="rcp-contact-info" data-i="${i}"${i === picked ? '' : ' hidden'}>
        <span class="contact-avatar contact-avatar-big" data-cid="${escapeHtml(c.id)}" data-initials="${escapeHtml(initials)}">${escapeHtml(initials)}</span>
        <div class="rcp-contact-body"><div class="rcp-contact-title">${escapeHtml(contactLabel(c, nameOf))}</div>
          <dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${k === 'Email' ? `<a href="mailto:${escapeHtml(v)}">${escapeHtml(v)}</a>` : escapeHtml(v)}</dd></div>`).join('')}</dl></div>
      </div>`;
  };
  return `
    <div class="field rcp-wide rcp-contact-field"><label>Main Contact</label>
      <select class="rcp-contact-select" aria-label="Main Contact">
        <option value="">Select</option>
        ${contacts.map((c, i) => `<option value="${i}"${i === picked ? ' selected' : ''}>${escapeHtml(contactLabel(c, nameOf))}</option>`).join('')}
        <option value="other"${other ? ' selected' : ''}>Other…</option>
      </select>
      <input type="text" aria-label="Contact name" class="rcp-in rcp-contact-name" data-rcp="mainContact" value="${escapeHtml(value)}" placeholder="Name of the contact person" autocomplete="off"${other ? '' : ' hidden'}>
      ${contacts.length ? '' : '<div class="rcp-contact-empty">No one in Contacts has this company yet. Add them there to pick from this list.</div>'}
      ${contacts.map(info).join('')}
    </div>`;
}
function bindContactPicker(field){
  const select = field.querySelector('.rcp-contact-select');
  const input = field.querySelector('.rcp-contact-name');
  select.addEventListener('change', () => {
    const other = select.value === 'other';
    const picked = other || !select.value ? null : select.options[select.selectedIndex].textContent;
    input.hidden = !other;
    if(other){ input.value = ''; input.focus(); } else input.value = picked || '';
    field.querySelectorAll('.rcp-contact-info').forEach(el => { el.hidden = el.dataset.i !== select.value; });
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function bindCertPicker(field){
  const dd = field.querySelector('.rcp-cert-dd');
  const out = field.querySelector('[data-rcp="certifications"]');
  const sync = () => {
    out.value = [...[...field.querySelectorAll('.rcp-cert-cb:checked')].map(c => c.value),
      ...field.querySelector('.rcp-cert-other').value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)].join(', ');
    field.querySelector('.rcp-cert-picked').textContent = out.value || 'Select';
    out.dispatchEvent(new Event('input', { bubbles: true }));
  };
  field.querySelectorAll('.rcp-cert-cb').forEach(c => c.addEventListener('change', sync));
  field.querySelector('.rcp-cert-other').addEventListener('input', sync);
  field.addEventListener('keydown', e => { if(e.key === 'Escape'){ dd.open = false; dd.querySelector('summary').focus(); } });
}
// a click anywhere else closes the dropdown
if(typeof document !== 'undefined') document.addEventListener('click', e => {
  document.querySelectorAll('.rcp-cert-dd[open]').forEach(dd => { if(!dd.contains(e.target)) dd.open = false; });
});
const draftOf = item => draft || { types: companyTypes(item), factory: cleanFactory(item && item.factory), ...brandsOf(item) };

/* ---------- brands ---------- */
const BRAND_LISTS = [['makerBrands', 'Manufacturer of'], ['distributorBrands', 'Distributor of']];
const brandsOf = item => ({ makerBrands: [...(item?.makerBrands || [])], distributorBrands: [...(item?.distributorBrands || [])] });
let knownBrands = new Map();   // brand catalogue, so a brand typed here takes the spelling already in use
const chipHtml = name => `<span class="brand-chip" data-brand="${escapeHtml(name)}">${escapeHtml(name)}<button type="button" data-role="remove-brand" aria-label="Remove ${escapeHtml(name)}">×</button></span>`;
export function companyBrandsEditHtml(item, derived, known){
  knownBrands = known;
  const d = draftOf(item);
  const auto = [['Manufacturer of', derived.makes], ['Distributor of', derived.distributes]].filter(([, list]) => list.length);
  return `
    <div class="rce-sec">
      <div class="rce-sec-title">Brands <small>optional: press Enter after each name</small></div>
      <div class="rcp-edit-grid">
        ${BRAND_LISTS.map(([key, label]) => `
          <div class="field brand-list" data-list="${key}"><label>${label}</label>
            <div class="brand-chips">${d[key].map(chipHtml).join('')}</div>
            <input type="text" class="brand-add" list="brandKnownList" aria-label="${label}: add a brand" placeholder="Add a brand" autocomplete="off">
          </div>`).join('')}
      </div>
      <datalist id="brandKnownList">${[...known.values()].map(b => `<option value="${escapeHtml(b.name)}"></option>`).join('')}</datalist>
      ${auto.map(([label, list]) => `<div class="brand-auto">${label}, from ingredients: ${escapeHtml(list.join(', '))}</div>`).join('')}
    </div>`;
}
// one brand has one role in a company: adding it to one list takes it off the other
function readBrands(row){
  const out = {};
  BRAND_LISTS.forEach(([key]) => {
    const field = row.querySelector(`.brand-list[data-list="${key}"]`);
    const chips = field ? [...field.querySelectorAll('.brand-chip')].map(c => c.dataset.brand) : [];
    out[key] = withBrand(chips, field?.querySelector('.brand-add').value || '', knownBrands);   // typed but no Enter yet
  });
  const made = new Set(out.makerBrands.map(brandKey));
  out.distributorBrands = out.distributorBrands.filter(b => !made.has(brandKey(b)));
  return out;
}
function bindBrandLists(row){
  const fields = [...row.querySelectorAll('.brand-list')];
  const draw = (key, list) => {
    row.querySelector(`.brand-list[data-list="${key}"] .brand-chips`).innerHTML = list.map(chipHtml).join('');
    if(draft) draft[key] = list;
  };
  const chipsOf = field => [...field.querySelectorAll('.brand-chip')].map(c => c.dataset.brand);
  fields.forEach(field => {
    const input = field.querySelector('.brand-add');
    input.addEventListener('keydown', e => {
      if(e.key !== 'Enter') return;
      e.preventDefault();
      const key = brandKey(input.value);
      if(!key) return;
      draw(field.dataset.list, withBrand(chipsOf(field), input.value, knownBrands));
      fields.filter(f => f !== field).forEach(f => draw(f.dataset.list, chipsOf(f).filter(b => brandKey(b) !== key)));
      input.value = '';
    });
    field.addEventListener('click', e => {
      const x = e.target.closest('[data-role="remove-brand"]');
      if(!x) return;
      const chip = x.closest('.brand-chip');
      chip.remove();
      if(draft) draft[field.dataset.list] = chipsOf(field);
    });
  });
}
export function companyBrandsViewHtml(brands){
  return [['Manufacturer of', brands.makes], ['Distributor of', brands.distributes]].filter(([, list]) => list.length)
    .map(([label, list]) => cardRow(label, `<span class="brand-chips">${list.map(b => `<span class="brand-chip">${escapeHtml(b)}</span>`).join('')}</span>`)).join('');
}
export function companyTypesEditHtml(item){
  const d = draftOf(item);
  return `<div class="rcp-edit-types">${COMPANY_TYPES.map(t => `<label class="rcp-cb rcp-cb-${t.toLowerCase()}"><input type="checkbox" class="rcp-type-cb" value="${t}" ${d.types.includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div>`;
}
export function companyFactoryEditHtml(item, contacts, nameOf){
  const d = draftOf(item);
  const f = d.factory;
  const text = ([key, label, ph, kind]) => `
    <div class="field rcp-f-${key}"><label>${label}</label>
      ${kind === 'input'
        ? `<input type="text" aria-label="${escapeHtml(label)}" class="rcp-in" data-rcp="${key}" value="${escapeHtml(f[key])}" placeholder="${escapeHtml(ph)}">`
        : `<textarea aria-label="${escapeHtml(label)}" class="rcp-in" data-rcp="${key}" rows="2" placeholder="${escapeHtml(ph)}">${escapeHtml(f[key])}</textarea>`}
    </div>`;
  const field = key => FACTORY_TEXT_FIELDS.find(x => x[0] === key);
  return `
    <div class="rce-sec rcp-edit-factory" style="${d.types.includes('Factory') ? '' : 'display:none;'}">
      <div class="rce-sec-title">Factory profile</div>
      <div class="rce-subtitle">The factory</div>
      <div class="rcp-edit-grid">
        ${contactPickerHtml(f.mainContact, contacts || [], nameOf)}
        ${text(field('employees'))}
        ${certPickerHtml(certs(f))}
        ${text(field('productRange'))}${text(field('capacity'))}
      </div>
      <div class="rce-subtitle">Assessment</div>
      <div class="rcp-edit-grid">
        ${text(field('strengths'))}${text(field('challenges'))}${text(field('remarks'))}${text(field('devComments'))}
      </div>
    </div>`;
}

// reads the edit area of one row (the DOM is the source of truth at save time)
export function readCompanyProfile(row){
  const types = [...row.querySelectorAll('.rcp-type-cb:checked')].map(c => c.value);
  const f = blankFactory();
  row.querySelectorAll('.rcp-in').forEach(el => {
    const k = el.dataset.rcp;
    f[k] = k === 'certifications'
      ? el.value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean).filter((s, i, a) => a.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i)
      : el.value.trim();
  });
  return { types, factory: f, ...readBrands(row) };
}
// the extra fields to store: factory data is kept (not erased) when the Factory box is unticked, so ticking it again brings it back
const factoryKey = f => {
  const c = cleanFactory(f);
  return Object.values(c).some(v => Array.isArray(v) ? v.length : String(v || '').trim()) ? JSON.stringify(c) : 'null';
};
export function companyProfileExtra(item, read){
  const factory = read.types.includes('Factory') ? { ...(item.factory || {}), ...read.factory } : item.factory;
  const extra = { types: read.types, makerBrands: read.makerBrands, distributorBrands: read.distributorBrands };
  extra.factory = factory && factoryKey(factory) !== 'null' ? cleanFactory(factory) : null;   // null clears it (an update that leaves the field out would keep the old one)
  return extra;
}
export function companyProfileUnchanged(item, read){
  const extra = companyProfileExtra(item, read);
  const brands = brandsOf(item);
  return JSON.stringify(extra.types) === JSON.stringify(companyTypes(item)) && factoryKey(extra.factory) === factoryKey(item.factory)
    && BRAND_LISTS.every(([key]) => JSON.stringify(extra[key]) === JSON.stringify(brands[key]));
}

// keeps the draft current and shows / hides the factory fields when the Factory box changes
export function bindCompanyProfile(container){
  container.querySelectorAll('.reflist-item-editing').forEach(row => {
    const factoryBox = row.querySelector('.rcp-edit-factory');
    bindBrandLists(row);
    row.querySelectorAll('.rcp-cert-field').forEach(bindCertPicker);
    row.querySelectorAll('.rcp-contact-field').forEach(bindContactPicker);
    row.querySelectorAll('.rcp-type-cb').forEach(cb => cb.addEventListener('change', () => {
      if(draft) draft.types = [...row.querySelectorAll('.rcp-type-cb:checked')].map(c => c.value);
      if(factoryBox) factoryBox.style.display = draft && draft.types.includes('Factory') ? '' : 'none';
    }));
    row.querySelectorAll('.rcp-in').forEach(el => el.addEventListener('input', () => {
      if(!draft) return;
      const k = el.dataset.rcp;
      draft.factory[k] = k === 'certifications' ? el.value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean) : el.value;
    }));
  });
}

/* ---------- Location Type: a dropdown of the usual kinds of location. The text field keeps the value that is saved;
   it only shows for "Other…" (or a name already saved that is not one of the types) ---------- */
export const LOCATION_TYPES = ['Head Office', 'Factory', 'Head Office & Factory', 'Sales Office'];
const locationType = value => LOCATION_TYPES.find(t => t.toLowerCase() === String(value || '').trim().toLowerCase()) || '';
export const locationIsCustom = value => !!String(value || '').trim() && !locationType(value);
export const locationTypeSelectHtml = value => {
  const picked = locationType(value) || (locationIsCustom(value) ? 'other' : '');
  const option = (v, label) => `<option value="${v}"${v === picked ? ' selected' : ''}>${label}</option>`;
  return `<select class="loc-type" aria-label="Location type">${option('', 'Select type')}${LOCATION_TYPES.map(t => option(t, t)).join('')}${option('other', 'Other…')}</select>`;
};
// bound once on a list that stays put while its rows are redrawn or added
export function bindLocationTypes(root){
  if(!root || root.dataset.locTypes) return;
  root.dataset.locTypes = '1';
  root.addEventListener('change', e => {
    const select = e.target.closest('select.loc-type');
    if(!select) return;
    const input = select.closest('.loc-kind').querySelector('input');
    const other = select.value === 'other';
    input.hidden = !other;
    if(other){
      if(locationType(input.value)) input.value = '';
      input.focus();
    } else input.value = select.value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
