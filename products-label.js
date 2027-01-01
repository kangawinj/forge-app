// "Label text": a draft ingredient declaration in Thai and English for a product, made from its Composition (largest share
// first), with names and allergens from the Ingredient Library. Nothing is saved; QA checks the text before it is used.
import { escapeHtml, icon, recipes, recipesLoaded, ingredientMaster, findMaterialByLabel, wireModalOverlayClose } from './app.js';
import { allIngredientsInRecipe, allIngredientsInPart, itemWeight } from './recipes-data.js';
import { recipeAllergens } from './recipes-overview.js';
import { recipeLines, listedAllergens } from './products-recipe-link.js';

// [pattern, Thai, English] -- first match wins, so the narrower word comes before the wider one
const ALLERGEN_WORDS = [
  [/buckwheat/i, 'บักวีต', 'buckwheat'],
  [/gluten.*cereal|cereal.*gluten/i, 'ธัญพืชที่มีกลูเตน', 'cereals containing gluten'],
  [/^gluten$/i, 'กลูเตน', 'gluten'],
  [/wheat/i, 'ข้าวสาลี', 'wheat'],
  [/oyster/i, 'หอยนางรม', 'oyster (mollusc)'],
  [/mollus/i, 'สัตว์จำพวกหอย', 'molluscs'],
  [/shrimp|prawn/i, 'กุ้ง', 'shrimp'],
  [/^crab/i, 'ปู', 'crab'],
  [/crustacea/i, 'สัตว์น้ำเปลือกแข็ง', 'crustaceans'],
  [/royal jelly/i, 'นมผึ้ง', 'royal jelly'],
  [/^eggs?$/i, 'ไข่', 'egg'],
  [/^fish/i, 'ปลา', 'fish'],
  [/^(milk|dairy)/i, 'นม', 'milk'],
  [/peanut/i, 'ถั่วลิสง', 'peanut'],
  [/^soy/i, 'ถั่วเหลือง', 'soybean'],
  [/tree ?nut/i, 'ถั่วเปลือกแข็ง', 'tree nuts'],
  [/sesame/i, 'งา', 'sesame'],
  [/sul(f|ph)ite/i, 'ซัลไฟต์', 'sulphites'],
  [/celery/i, 'ขึ้นฉ่ายฝรั่ง', 'celery'],
  [/lupin/i, 'ถั่วลูพิน', 'lupin'],
  [/mustard/i, 'มัสตาร์ด', 'mustard'],
  [/pollen|propolis/i, 'เกสรผึ้ง/พรอพอลิส', 'bee pollen/propolis'],
  [/^beef/i, 'เนื้อวัว', 'beef'],
  [/^chicken/i, 'เนื้อไก่', 'chicken'],
  [/^pork/i, 'เนื้อหมู', 'pork'],
  [/latex/i, 'ยางธรรมชาติ', 'natural rubber latex'],
  [/mango/i, 'มะม่วง', 'mango'],
  [/peach/i, 'ลูกพีช', 'peach'],
  [/tomato/i, 'มะเขือเทศ', 'tomato']
];
// a named species already declares its group: "shrimp (crustacean)" instead of both words
const GROUPS = [
  { group: 'crustaceans', members: ['shrimp', 'crab'], th: 'สัตว์น้ำเปลือกแข็ง', en: 'crustacean' },
  { group: 'molluscs', members: ['oyster (mollusc)'] }
];
const NO_ALLERGEN = /^(non|none|no allergens?|-)$/i;
const THAI = /[฀-๿]/;

const allergenList = v => Array.isArray(v) ? v.filter(Boolean) : listedAllergens(v);
const firstName = n => String(n || '').split(' / ')[0].trim();
const thaiPart = n => String(n || '').split(' / ').slice(1).find(x => THAI.test(x))?.trim() || '';

// the Ingredient Library records behind a name (several suppliers may share it)
function materialsFor(name, item){
  const linked = item?.materialId && ingredientMaster.find(m => m.id === item.materialId);
  if(linked) return [linked];
  const label = findMaterialByLabel(item?.name || name);
  if(label) return [label];
  const want = firstName(name).toLowerCase();
  return ingredientMaster.filter(m => [m.nameEn, m.nameTh].some(v => (v || '').trim().toLowerCase() === want));
}

// one name on the label: English as written on the product, Thai from the library
function namesFor(name, item){
  const found = materialsFor(name, item);
  const th = found.map(m => (m.nameTh || '').trim()).find(Boolean) || thaiPart(item?.name) || thaiPart(name) || (THAI.test(firstName(name)) ? firstName(name) : '');
  const en = THAI.test(firstName(name)) ? (found.map(m => (m.nameEn || '').trim()).find(Boolean) || firstName(name)) : firstName(name);
  return { en, th, found };
}

// Composition rows -> a tree by their Main / Sub 1 / Sub 2 names
function compositionTree(composition){
  const rows = Array.isArray(composition) ? composition : (typeof composition === 'string' && composition.trim() ? [{ main: composition }] : []);
  const root = { kids: new Map() };
  rows.forEach(r => {
    const path = [r.main, r.sub1, r.sub2].map(v => String(v || '').trim()).filter(Boolean);
    if(!path.length) return;
    let node = root;
    path.forEach(name => {
      if(!node.kids.has(name)) node.kids.set(name, { name, pct: '', src: '', kids: new Map() });
      node = node.kids.get(name);
    });
    if(r.pct !== '' && r.pct != null) node.pct = Number(r.pct);
    if(r.src) node.src = r.src;
  });
  return root;
}

// a line with no figure of its own is as large as the lines under it
function share(node){
  if(node.pct !== '') return node.pct;
  const kids = [...node.kids.values()].map(share).filter(v => v !== '');
  return kids.length ? Math.round(kids.reduce((a, b) => a + b, 0) * 100) / 100 : '';
}
const largestFirst = kids => [...kids.values()].map(n => ({ ...n, share: share(n) })).sort((a, b) => (b.share === '' ? -1 : b.share) - (a.share === '' ? -1 : a.share));

export function labelData(product){
  const recipe = product.recipeId ? recipes.find(r => r.id === product.recipeId) : null;
  const lines = recipe ? recipeLines(recipe) : new Map();
  const noThai = new Set(), noAllergenInfo = new Set(), noPct = new Set();
  const fromLibrary = new Set();

  const build = (node, top) => {
    const item = lines.get(node.src);
    const names = namesFor(node.name, item);
    if(!names.th) noThai.add(names.en);
    if(top && node.share === '') noPct.add(names.en);
    let sub = largestFirst(node.kids).map(k => build(k, false));
    // a linked recipe part with no sub-lines of its own on the product: the part's ingredients, heaviest first
    if(!sub.length && item?.kind === 'part'){
      const total = new Map();
      allIngredientsInPart(item).forEach(i => {
        const key = (i.name || '').trim();
        if(key) total.set(key, { item: i, weight: (total.get(key)?.weight || 0) + itemWeight(i) });
      });
      sub = [...total].sort((a, b) => b[1].weight - a[1].weight).map(([name, x]) => {
        const n = namesFor(name, x.item);
        if(!n.th) noThai.add(n.en);
        return { ...n, pct: '', sub: [] };
      });
    }
    // allergens of the lines that are not checked through the recipe below
    if(!sub.length && item?.kind !== 'part'){
      const lists = names.found.map(m => allergenList(m.allergens));
      if(!lists.some(l => l.length)){ if(!recipe || !node.src) noAllergenInfo.add(names.en); }
      lists.flat().forEach(a => fromLibrary.add(a));
    }
    return { ...names, pct: node.share, sub };
  };
  const items = largestFirst(compositionTree(product.composition).kids).map(n => build(n, true));

  if(recipe){
    const found = recipeAllergens(allIngredientsInRecipe(recipe));
    found.allergens.forEach(a => fromLibrary.add(a.name));
    [...found.blank, ...found.unlinked].forEach(n => noAllergenInfo.add(firstName(n)));
  }

  const word = a => ALLERGEN_WORDS.find(w => w[0].test(a.trim()));
  const listed = allergenList(product.allergens);
  const allergens = new Map(), notListed = [];
  const onProduct = new Set(listed.map(a => (word(a)?.[2] || a.trim().toLowerCase())));
  GROUPS.forEach(g => { if(g.members.some(m => onProduct.has(m))) onProduct.add(g.group); });
  [...listed, ...fromLibrary].filter(a => !NO_ALLERGEN.test(a.trim())).forEach(a => {
    const w = word(a), key = w?.[2] || a.trim().toLowerCase();
    if(allergens.has(key)) return;
    allergens.set(key, { th: w?.[1] || a.trim(), en: w?.[2] || a.trim(), known: !!w });
    if(!onProduct.has(key)) notListed.push(a.trim());
  });
  GROUPS.forEach(g => {
    const named = g.members.filter(m => allergens.has(m));
    if(!named.length || !allergens.delete(g.group) || !g.en) return;
    const last = allergens.get(named[named.length - 1]);
    last.th += ` (${g.th})`;
    last.en += ` (${g.en})`;
  });

  return {
    items,
    allergens: [...allergens.values()],
    noThai: [...noThai],
    noAllergenInfo: [...noAllergenInfo],
    noPct: [...noPct],
    notListed,
    loading: !ingredientMaster.length || (!!product.recipeId && !recipesLoaded),
    recipeGone: !!product.recipeId && recipesLoaded && !recipe
  };
}

const joined = (words, and) => words.length > 1 ? `${words.slice(0, -1).join(and === 'และ' ? ' ' : ', ')} ${and}${and === 'และ' ? '' : ' '}${words[words.length - 1]}` : words[0];

// lang: 'th' | 'en' -> { ingredients, allergens } as plain text ('' when there is nothing to say)
export function labelText(data, lang, { showPct = true, showSub = true } = {}){
  const write = n => (n[lang] || n.en)
    + (showPct && n.pct !== '' && n.pct != null ? ` ${n.pct}%` : '')
    + (showSub && n.sub.length ? ` (${n.sub.map(s => write({ ...s, pct: '' })).join(', ')})` : '');
  const list = data.items.map(write).join(', ');
  const names = data.allergens.map(a => a[lang]);
  return lang === 'th'
    ? { ingredients: list ? `ส่วนประกอบโดยประมาณ: ${list}` : '', allergens: names.length ? `ข้อมูลสำหรับผู้แพ้อาหาร: มี${joined(names, 'และ')}` : '' }
    : { ingredients: list ? `Ingredients (approx.): ${list}` : '', allergens: names.length ? `Allergen information: Contains ${joined(names, 'and')}.` : '' };
}

/* ---- the window ---- */
let shown = null;   // () => the product as it is now
const options = { showPct: true, showSub: true };

function overlay(){
  let el = document.getElementById('labelTextModalOverlay');
  if(el) return el;
  el = document.createElement('div');
  el.id = 'labelTextModalOverlay';
  el.className = 'modal-overlay';
  el.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="labelTextTitle" style="max-width:660px;">
    <div class="modal-header"><div class="modal-title" id="labelTextTitle">Label text</div><button type="button" class="icon-btn" data-role="label-close" title="Close">✕</button></div>
    <div class="modal-body" id="labelTextBody"></div>
  </div>`;
  document.body.appendChild(el);
  el.querySelector('[data-role="label-close"]').addEventListener('click', closeLabelText);
  wireModalOverlayClose('labelTextModalOverlay', closeLabelText);
  return el;
}

export function closeLabelText(){
  shown = null;
  document.getElementById('labelTextModalOverlay')?.classList.remove('open');
}

function draw(){
  const product = shown?.();
  if(!product) return closeLabelText();
  const data = labelData(product);
  const body = document.getElementById('labelTextBody');
  document.getElementById('labelTextTitle').textContent = `Label text – ${[product.code, product.name].filter(Boolean).join(' ')}`;
  const list = names => escapeHtml(names.join(', '));
  const block = (lang, title, button) => {
    const t = labelText(data, lang, options);
    return `<div class="lbl-head"><h3>${title}</h3>${t.ingredients ? `<button type="button" class="btn btn-sm" data-copy="${lang}">${icon('copy', 14)} <span aria-live="polite">${button}</span></button>` : ''}</div>
      <div class="lbl-text" data-text="${lang}" lang="${lang}">
        <div>${t.ingredients ? escapeHtml(t.ingredients) : 'ยังไม่มี Composition ของสินค้านี้'}</div>
        ${t.allergens ? `<div class="lbl-allergens">${escapeHtml(t.allergens)}</div>` : ''}
      </div>`;
  };
  const warnings = [
    data.loading && 'กำลังโหลดคลังวัตถุดิบและสูตร ข้อความอาจยังไม่ครบ',
    data.recipeGone && 'สูตรที่ลิงก์ไว้ถูกลบแล้ว จึงตรวจจากสูตรไม่ได้',
    data.notListed.length && `อยู่ในสูตรหรือคลังวัตถุดิบ แต่ไม่อยู่ในช่อง Allergens ของสินค้า (ใส่ในข้อความให้แล้ว): ${list(data.notListed)}`,
    data.noAllergenInfo.length && `ยังไม่มีข้อมูลสารก่อภูมิแพ้ในคลังวัตถุดิบ ข้อมูลผู้แพ้อาหารอาจไม่ครบ: ${list(data.noAllergenInfo)}`,
    data.noThai.length && `ยังไม่มีชื่อไทย (ใช้ชื่อเดิมไปก่อน): ${list(data.noThai)}`,
    data.noPct.length && `ยังไม่มี % (จัดไว้ท้ายรายการ): ${list(data.noPct)}`,
    data.allergens.some(a => !a.known) && `สารก่อภูมิแพ้ที่ยังไม่มีคำแปลไทย: ${list(data.allergens.filter(a => !a.known).map(a => a.en))}`
  ].filter(Boolean);
  body.innerHTML = `
    <div class="lbl-draft">ฉบับร่าง ให้ QA ตรวจก่อนนำไปใช้บนฉลาก</div>
    <div class="lbl-options">
      <label><input type="checkbox" data-opt="showPct"${options.showPct ? ' checked' : ''}> แสดง %</label>
      <label><input type="checkbox" data-opt="showSub"${options.showSub ? ' checked' : ''}> แสดงส่วนประกอบย่อย</label>
    </div>
    ${block('th', 'ภาษาไทย', 'Copy Thai')}
    ${block('en', 'English', 'Copy English')}
    ${warnings.length ? `<div class="lbl-warn"><b>ต้องตรวจ</b><ul>${warnings.map(w => `<li>${w}</li>`).join('')}</ul></div>` : ''}`;
  body.querySelectorAll('[data-opt]').forEach(box => box.addEventListener('change', () => {
    options[box.dataset.opt] = box.checked;
    draw();
    document.querySelector(`#labelTextBody [data-opt="${box.dataset.opt}"]`)?.focus();
  }));
  body.querySelectorAll('[data-copy]').forEach(btn => btn.addEventListener('click', async () => {
    const t = labelText(data, btn.dataset.copy, options);
    const text = [t.ingredients, t.allergens].filter(Boolean).join('\n');
    try{
      await navigator.clipboard.writeText(text);
      btn.querySelector('span').textContent = btn.dataset.copy === 'th' ? 'คัดลอกแล้ว' : 'Copied';
    }catch(e){
      window.getSelection().selectAllChildren(body.querySelector(`[data-text="${btn.dataset.copy}"]`));
      btn.querySelector('span').textContent = 'กด Ctrl+C';
    }
  }));
}

export function openLabelText(getProduct){
  shown = getProduct;
  overlay().classList.add('open');
  draw();
}
// the recipes or the Ingredient Library arrived or changed while the window is open
document.addEventListener('forge:allergen-inputs', () => { if(shown) draw(); });
