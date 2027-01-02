// Where a Reference Lists entry's name is already used. Records keep the name as text (not an id),
// so renaming or deleting an entry does not change them -- this is what the warning reports.
import { projects } from './projects.js';
import { recipes } from './recipes.js';
import { trials } from './trials.js';
import { submissions } from './sampleSubmissions.js';
import { productList } from './products.js';
import { ingredientMaster } from './materials.js';
import { memos } from './memos.js';
import { contactPersonLabel } from './sampleSubmissions-data.js';

const FIELDS = {
  customers: /^(customer(Name)?|factory(Name)?|company|manufacturer|supplier(Name)?|planWhere|nextActionWhere)$/,
  salesReps: /^(ownerSalesRep|factorySalesRep|salesRep|responsiblePerson|owner|planWho|planWith|planOwner|nextActionWho|nextActionWith|nextActionOwner|projectLead|coordinator|preparedByName|receivedByName)$/,
  destinationCountries: /^(country|destination(Country)?)$/,
  productTypes: /^productType$/,
  units: /(^unit|Unit)$/,
  cookingMethods: /^(cookingMethod|method)$/,
  storageConditions: /^(storageCondition|storage)$/
};

function hasValue(value, field, wanted, key = '', splitPeople = false){
  if(typeof value === 'string'){
    if(!field.test(key)) return false;
    const parts = splitPeople ? [value, ...value.split(/[,;\/&]/)] : [value];
    return parts.some(p => wanted.has(p.trim().toLowerCase()));
  }
  if(!value || typeof value !== 'object') return false;
  if(Array.isArray(value)) return value.some(v => hasValue(v, field, wanted, key, splitPeople));
  return Object.entries(value).some(([k, v]) => hasValue(v, field, wanted, k, splitPeople));
}

// "3 projects, 1 contact", or '' when nothing loaded uses it
export function refListUsage(listKey, item, lists, proposals = []){
  const name = String(item.name || '').trim();
  const names = [name];
  if(listKey === 'salesReps') names.push(contactPersonLabel(item), [item.firstName, item.lastName].filter(Boolean).join(' '), item.nickname);
  const wanted = new Set(names.map(n => String(n || '').trim().toLowerCase()).filter(Boolean));
  if(!wanted.size) return '';
  const field = FIELDS[listKey];
  const abbr = listKey === 'customers' ? String(item.abbr || '').trim().toLowerCase() : '';
  const uses = record => {
    if(listKey === 'evaluationCriteria') return (record.evaluationCriteria || []).some(c => wanted.has(String(c.label || '').trim().toLowerCase()));
    if(abbr && String(record.initiatedBy || '').trim().toLowerCase() === abbr) return true;
    return hasValue(record, field, wanted, '', listKey === 'salesReps');
  };
  // a memo keeps people as { name } inside company groups, so it is read field by field
  const text = v => String(v || '').trim().toLowerCase();
  const inMemo = m => {
    const groups = m.participantGroups || [];
    if(listKey === 'customers') return wanted.has(text(m.companyName)) || groups.some(g => wanted.has(text(g.company)));
    if(listKey === 'salesReps') return wanted.has(text(m.author)) || groups.some(g => (g.people || []).some(p => wanted.has(text(p.name)) || wanted.has(text(`${p.prefix || ''} ${p.name || ''}`))));
    return false;
  };
  const memoCount = (memos || []).filter(inMemo).length;
  const sources = [
    ['project', projects], ['test', trials], ['sample submission', submissions], ['recipe', recipes],
    ['BD Pricing proposal', proposals],
    ['product', productList], ['ingredient', ingredientMaster],
    ['company', (lists.customers || []).filter(c => c.id !== item.id), 'companies'],
    ['contact', (lists.salesReps || []).filter(c => c.id !== item.id)]
  ];
  return sources.map(([label, records, plural]) => {
    const n = (records || []).filter(uses).length;
    return n ? `${n} ${n === 1 ? label : plural || label + 's'}` : '';
  }).concat(memoCount ? `${memoCount} ${memoCount === 1 ? 'memo' : 'memos'}` : '').filter(Boolean).join(', ');
}
