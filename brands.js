// Brand names: one spelling per brand, and which companies make or distribute it.
// A company stores makerBrands / distributorBrands. An ingredient's Manufacturer and Vendor add to that without being stored.
const text = v => String(v || '').trim();
const lower = v => text(v).toLowerCase();

// Case, spaces, dots and other punctuation do not make two brands (nor does a stray Thai mark typed in front).
export const brandKey = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}&+]/gu, '').replace(/^\p{M}+/u, '');

// edits between two keys (a swap of neighbours counts as one)
function distance(a, b){
  const d = [...Array(a.length + 1)].map((_, i) => [i]);
  for(let j = 1; j <= b.length; j++) d[0][j] = j;
  for(let i = 1; i <= a.length; i++) for(let j = 1; j <= b.length; j++){
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if(i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
// probably a typo of each other: 1 edit from 4 letters, 2 from 8. Names that differ only in a number are not.
export function similarKeys(a, b){
  if(a === b) return false;
  const len = Math.max(a.length, b.length);
  const limit = len >= 8 ? 2 : len >= 4 ? 1 : 0;
  if(!limit || Math.abs(a.length - b.length) > limit) return false;
  if(a.replace(/\p{N}/gu, '') === b.replace(/\p{N}/gu, '')) return false;
  return distance(a, b) <= limit;
}

export function findCompany(companies, name){
  const k = lower(name);
  return k ? (companies || []).find(c => lower(c.name) === k) || (companies || []).find(c => lower(c.abbr) === k) : undefined;
}

// adds a brand to a list, in the spelling already in use, once
export function withBrand(list, name, known){
  const key = brandKey(name);
  if(!key || list.some(b => brandKey(b) === key)) return list;
  return [...list, known?.get(key)?.name || text(name)];
}

// what one company makes and distributes: what is stored on it, plus what ingredients naming it say
export function companyBrands(company, companies, materials){
  let makes = [...(company.makerBrands || [])], distributes = [...(company.distributorBrands || [])];
  const stored = new Set([...makes, ...distributes].map(brandKey));
  const derived = { makes: [], distributes: [] };
  const mine = name => findCompany(companies, name)?.id === company.id;
  let cache;
  const known = () => cache ||= brandCatalogue(companies, materials);   // only needed once something is derived
  (materials || []).forEach(m => {
    const key = brandKey(m.brand);
    if(key && !stored.has(key) && mine(m.manufacturer)) derived.makes = withBrand(derived.makes, m.brand, known());
  });
  (materials || []).forEach(m => {
    const key = brandKey(m.brand);
    if(key && !stored.has(key) && mine(m.vendorName) && !derived.makes.some(b => brandKey(b) === key)) derived.distributes = withBrand(derived.distributes, m.brand, known());
  });
  return { makes: [...makes, ...derived.makes], distributes: [...distributes, ...derived.distributes], derived };
}

// every brand in use: key -> { key, name, count (ingredients), makers, distributors (company names) }
export function brandCatalogue(companies, materials, exceptId){
  const map = new Map();
  const at = name => {
    const key = brandKey(name);
    if(!key) return null;
    if(!map.has(key)) map.set(key, { key, name: '', count: 0, spellings: new Map(), makers: new Set(), distributors: new Set() });
    return map.get(key);
  };
  (companies || []).forEach(c => {
    (c.makerBrands || []).forEach(n => { const b = at(n); if(b){ b.name ||= text(n); b.makers.add(c.name); } });
    (c.distributorBrands || []).forEach(n => { const b = at(n); if(b){ b.name ||= text(n); b.distributors.add(c.name); } });
  });
  const list = (materials || []).filter(m => m.id !== exceptId);
  list.forEach(m => {
    const b = at(m.brand);
    if(!b) return;
    b.count++;
    b.spellings.set(text(m.brand), (b.spellings.get(text(m.brand)) || 0) + 1);
    const maker = text(m.manufacturer), seller = text(m.vendorName);
    const called = name => findCompany(companies, name)?.name || name;
    if(maker && !b.distributors.has(called(maker))) b.makers.add(called(maker));
    if(seller && lower(seller) !== lower(maker) && !b.makers.has(called(seller))) b.distributors.add(called(seller));
  });
  map.forEach(b => { b.name ||= [...b.spellings].sort((x, y) => y[1] - x[1])[0][0]; });
  return map;
}

export const pairId = (a, b) => JSON.stringify([a, b].sort());

// spellings that look like the same brand; first comes the one a company lists, else the more used one
export function similarBrandPairs(companies, materials, notSame = []){
  const count = new Map();
  (materials || []).forEach(m => { const n = text(m.brand); if(brandKey(n)) count.set(n, (count.get(n) || 0) + 1); });
  const listed = new Set((companies || []).flatMap(c => [...(c.makerBrands || []), ...(c.distributorBrands || [])]).map(text).filter(brandKey));
  listed.forEach(n => { if(!count.has(n)) count.set(n, 0); });
  const stray = n => /^\p{M}/u.test(n);
  const names = [...count].map(([name, n]) => ({ name, n, key: brandKey(name) }))
    .sort((a, b) => listed.has(b.name) - listed.has(a.name) || stray(a.name) - stray(b.name) || b.n - a.n || a.name.localeCompare(b.name));
  const skip = new Set(notSame);
  const pairs = [];
  names.forEach((a, i) => names.slice(i + 1).forEach(b => {
    if((a.key === b.key || similarKeys(a.key, b.key)) && !skip.has(pairId(a.name, b.name))) pairs.push({ id: pairId(a.name, b.name), a, b });
  }));
  return pairs;
}
