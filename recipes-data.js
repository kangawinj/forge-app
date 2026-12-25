// Pure data/model/geometry helpers for Recipes -- no DOM rendering. Split
// out of recipes.js (which grew past 5,200 lines) -- see recipes.js's own
// top-of-file comment for the overall file split.
import {
  uid, currentUser, escapeHtml, recipesCol, projects, metaLists, metaItemName, productTypeCode,
  countryToIso2, computePrepareWeight, showCloudError, db
} from './app.js';
import { lockedByOther, lockText } from './edit-locks.js';
import {
  setDoc, updateDoc, doc, runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const PART_COUNT = 4;

// A Part's own children -- ingredients AND Sub-parts -- live together in
// one ordered `items` array (each tagged `kind`), instead of two separate
// arrays, so a Sub-part can be dragged to sit between specific ingredients
// instead of always trailing after every one of them. `partIngredients`/
// `partSubParts` below are the read-only "give me just this kind" views
// used everywhere that doesn't care about relative order (weight/cost
// math, lookups) -- code that DOES care about order (the live editor,
// Print, Excel) walks `part.items` directly instead.
export function blankIngredient(){
  return { kind: 'ingredient', id: uid(), name:"", percent:0, weight:0, note:"" };
}
export function blankPart(name){
  return { kind: 'part', name, items: [ blankIngredient() ], prepYieldPct: null, percent: 0 };
}
export function partIngredients(part){
  return (part.items || []).filter(i => i.kind === 'ingredient');
}
export function partSubParts(part){
  return (part.items || []).filter(i => i.kind === 'part');
}
// An ingredient item's own weight, or a Sub-part item's recursive total
// (see partTotalWeight below) -- lets code that sums a Part's children
// treat every item the same regardless of kind.
export function itemWeight(item){
  return item.kind === 'part' ? partTotalWeight(item) : (parseFloat(item.weight) || 0);
}

export function blankRecipe(){
  return {
    id: uid(),
    name: "",
    code: "",
    productType: "",
    recipeSeq: "",
    date: new Date().toISOString().slice(0,10),
    customerName: "",
    destinationCountry: "",
    salesRep: "",
    description: [],
    cookingMethod: '',
    cookingGuideline: [],
    descPhotos: [],
    samplePreparedBy: "",
    note: "",
    devStatus: "In Development",
    batchWeight: 1000,
    parts: [],
    processes: [ { id: uid(), title: "", steps: [], components: [] } ],
    yieldPct: '',
    servingSizeG: '',
    pricingCurrency: 'THB',
    exchangeRate: '',
    exchangeRateDate: '',
    // New-recipe Costing defaults (per request): Factory Overhead 30% / Margin
    // 10%, Company Overhead 10% / Margin 10%, Customer Overhead 55% / Margin
    // 10%. Factory Overhead is stored as the multiplier 1.3 x (1 + %) -- see
    // overheadMultiplierFromPct -- so 30% is 1.69. (The *Max fields are no
    // longer used by the screen; kept equal to Min so old readers see the same.)
    overheadMultiplier: 1.69,
    overheadMultiplierMax: 1.69,
    factoryMarginMin: 10,
    factoryMarginMax: 10,
    companyOverheadMin: 10,
    companyMarginMin: 10,
    companyMarginMax: 10,
    customerOverheadMin: 55,
    customerMarginMin: 10,
    customerMarginMax: 10,
    versions: [],
    versionsMeta: [],
    portionComponents: [],
    portionYieldPct: '',
    // Recipe Series / Trial identity -- absent (null/'') means "legacy,
    // no Series" everywhere this is checked (fullCode, recipeDisplayLabel,
    // the Recipe Detail header/toolbar, sidebar grouping). Only ever set
    // by createNewTrial(), duplicateAsNewRecipe(), or the Series migration
    // tool -- never by ordinary editing. See recipes.js's "Recipe Series"
    // section below for the full mechanism.
    seriesId: null,
    seriesKey: '',
    countryCode: '',
    year: '',
    productTypeCode: '',
    trialNo: null,
    sourceTrialId: null,
    legacyRecipeCode: '',
    createdBy: currentUser?.email || '',
    createdAt: Date.now(),
    updatedBy: currentUser?.email || '',
    updatedAt: Date.now()
  };
}

export function migrateRecipe(r){
  if(!Array.isArray(r.parts)){
    const oldIngredients = Array.isArray(r.ingredients) && r.ingredients.length ? r.ingredients : [blankIngredient()];
    r.parts = [ { name:"Part 1", items: oldIngredients } ];
    for(let i = r.parts.length; i < PART_COUNT; i++){
      r.parts.push(blankPart(`Part ${i+1}`));
    }
    delete r.ingredients;
  }
  // Recursive so it also normalizes Sub-parts nested arbitrarily deep
  // inside a Part. Mutates `p` IN PLACE rather than replacing it --
  // recipes.js's manualPartCollapseState WeakMap is keyed by Part object
  // reference and needs that reference to survive migration unchanged.
  // Idempotent: a Part already on the current items-based shape (p.items
  // already an array, e.g. anything created via blankPart) just gets its
  // own children recursed into, nothing rebuilt.
  function migratePart(p){
    if(!Array.isArray(p.items)){
      // Older saved Part -- was two separate arrays (ingredients, parts),
      // or (further back still) just ingredients with no parts key at
      // all. Combine into one ordered list, ingredients first, exactly
      // matching what was already on screen before this feature existed,
      // so migrating existing data never visibly reorders anything.
      const oldIngredients = Array.isArray(p.ingredients) ? p.ingredients : [];
      const oldSubParts = Array.isArray(p.parts) ? p.parts : [];
      oldIngredients.forEach(ing => { ing.kind = 'ingredient'; });
      oldSubParts.forEach(sp => { sp.kind = 'part'; });
      p.items = [...oldIngredients, ...oldSubParts];
      delete p.ingredients;
      delete p.parts;
    }
    p.kind = 'part';
    // Same "never sits completely empty" safety net the drag-drop/delete
    // handlers already use elsewhere in this file.
    if(p.items.length === 0) p.items.push(blankIngredient());
    p.items.forEach(item => {
      if(item.kind === 'part'){
        migratePart(item);
      } else {
        item.kind = 'ingredient';
        // Backfilled the same way Processes already get one above -- older
        // saved ingredients never had a stable id, which quietly broke the
        // Sub Ingredients panel's per-row expand/collapse state (it keys off
        // ing.id) and is now also needed to know whether a row's Yield came
        // from a picked library variant (see subIngredientId below).
        if(!item.id) item.id = uid();
      }
    });
    const oldPartName = /^ส่วนที่ (\d+)$/.exec(p.name || '');
    if(oldPartName) p.name = `Part ${oldPartName[1]}`;
  }
  r.parts.forEach(migratePart);

  if(!Array.isArray(r.processes)){
    const oldSteps = Array.isArray(r.steps) ? r.steps.filter(s => (s||'').trim() !== '') : [];
    r.processes = [ { id: uid(), title: "", steps: oldSteps.length > 0 ? oldSteps : [''] } ];
    delete r.steps;
  }
  if(r.processes.length === 0){
    r.processes.push({ id: uid(), title: "", steps: [''], components: [] });
  }
  r.processes.forEach(p => {
    // Backfilled -- older saved Processes never had a stable id, which an
    // array index can't replace once Processes get reordered or one
    // before it is deleted.
    if(!p.id) p.id = uid();
    // A Process is valid with just a title and no steps yet — no longer
    // force a blank placeholder step just to have something to render.
    if(!Array.isArray(p.steps)) p.steps = [];
    if(!Array.isArray(p.stepControls)) p.stepControls = [];   // a control value per step (e.g. "85°C, 5 min"), parallel to p.steps
    if(!Array.isArray(p.components)) p.components = [];
  });

  // Description used to be a single free-text field — upgrade it to a list
  // of separate points (characteristics, selling points, etc.).
  if(!Array.isArray(r.description)){
    r.description = (r.description || '').trim() ? [r.description] : [];
  }
  // Cooking Guideline: an ordered list of steps (how to cook / serve this product)
  if(typeof r.cookingMethod !== 'string') r.cookingMethod = '';
  if(!Array.isArray(r.cookingGuideline)) r.cookingGuideline = [];
  if(!Array.isArray(r.descPhotos)) r.descPhotos = [];
  if(r.customerName === undefined) r.customerName = '';
  if(r.destinationCountry === undefined) r.destinationCountry = '';
  if(r.salesRep === undefined) r.salesRep = '';

  if(r.yieldPct === undefined || r.yieldPct === null) r.yieldPct = '';
  // r.versions is only the OLD embedded history (migrated out by migrateLegacyVersions below); the list shown
  // in Version History is r.versionsMeta -- id / label / savedAt only, the snapshots live in the recipe's own
  // `versions` subcollection so they no longer count toward the recipe document's 1 MB limit.
  if(!Array.isArray(r.versions)) r.versions = [];
  if(!Array.isArray(r.versionsMeta)) r.versionsMeta = [];
  // Margin defaults -- only backfilled while still genuinely unset (never
  // overwrites a value the user already typed, including 0), same as every
  // other backfill in this function.
  // Overhead became a Min-Max range (per request) -- recipes saved before
  // that only have the single overheadMultiplier, which becomes both ends.
  // Only while still genuinely missing (never refills a Max the user blanked).
  if(r.overheadMultiplierMax === undefined) r.overheadMultiplierMax = r.overheadMultiplier ?? '';
  if(r.factoryMarginMin === undefined || r.factoryMarginMin === null || r.factoryMarginMin === '') r.factoryMarginMin = 20;
  if(r.factoryMarginMax === undefined || r.factoryMarginMax === null || r.factoryMarginMax === '') r.factoryMarginMax = 30;
  if(r.companyMarginMin === undefined || r.companyMarginMin === null || r.companyMarginMin === '') r.companyMarginMin = 10;
  if(r.companyMarginMax === undefined || r.companyMarginMax === null || r.companyMarginMax === '') r.companyMarginMax = 20;
  if(r.customerMarginMin === undefined || r.customerMarginMin === null || r.customerMarginMin === '') r.customerMarginMin = 20;
  if(r.customerMarginMax === undefined || r.customerMarginMax === null || r.customerMarginMax === '') r.customerMarginMax = 30;
  if(!Array.isArray(r.portionComponents)) r.portionComponents = [];
  r.portionComponents.forEach(c => { if(!c.id) c.id = uid(); });
  if(r.portionYieldPct === undefined || r.portionYieldPct === null) r.portionYieldPct = '';

  // Older recipes saved before activity tracking existed won't have these —
  // leave them blank rather than guessing a creator/date that isn't real.
  if(r.createdBy === undefined) r.createdBy = '';
  if(r.createdAt === undefined) r.createdAt = null;
  if(r.updatedBy === undefined) r.updatedBy = '';

  // Recipe Series / Trial identity -- purely defensive, same as every
  // backfill above: an old doc simply never has these, so it lands as
  // "no Series" (seriesId absent), which every consumer already treats as
  // "render exactly like before this feature existed." Actually assigning
  // a recipe TO a Series is a separate, explicit, human-approved step (see
  // the Series migration tool), never done automatically here.
  if(r.seriesId === undefined) r.seriesId = null;
  if(r.seriesKey === undefined) r.seriesKey = '';
  if(r.countryCode === undefined) r.countryCode = '';
  if(r.year === undefined) r.year = '';
  if(r.productTypeCode === undefined) r.productTypeCode = '';
  if(r.trialNo === undefined) r.trialNo = null;
  if(r.sourceTrialId === undefined) r.sourceTrialId = null;
  if(r.legacyRecipeCode === undefined) r.legacyRecipeCode = '';

  return r;
}

// ---------- Version History storage ----------
// Each saved version is its own document in recipes/{id}/versions (the recipe document only carries the small
// versionsMeta list), so history can no longer push a recipe over Firestore's 1 MB document limit.
export const RECIPE_VERSION_CAP = 5;
export function recipeVersionDoc(recipeId, versionId){
  return doc(recipesCol, recipeId, 'versions', versionId);
}

// Moves any versions still embedded in the recipe document (the old layout) into the subcollection, then
// shrinks the recipe document. Safe to run more than once and from several places at once: version ids are
// stable, so every write is idempotent, and the embedded copy is only dropped after every subdocument is
// written. Resolves true when something was migrated.
const legacyVersionMigrations = new Map();
export function migrateLegacyVersions(r){
  const legacy = (Array.isArray(r.versions) ? r.versions : []).filter(v => v && v.id && v.snapshot);
  if(!legacy.length) return Promise.resolve(false);
  if(legacyVersionMigrations.has(r.id)) return legacyVersionMigrations.get(r.id);
  const p = (async () => {
    for(const v of legacy){
      await setDoc(recipeVersionDoc(r.id, v.id), { id: v.id, label: v.label || '', savedAt: v.savedAt || 0, snapshot: v.snapshot });
    }
    if(!Array.isArray(r.versionsMeta)) r.versionsMeta = [];
    const have = new Set(r.versionsMeta.map(m => m.id));
    legacy.forEach(v => { if(!have.has(v.id)) r.versionsMeta.push({ id: v.id, label: v.label || '', savedAt: v.savedAt || 0 }); });
    r.versionsMeta.sort((a, b) => a.savedAt - b.savedAt);
    r.versions = [];
    // updateDoc, not setDoc: it only touches these two fields, and it works even on a document sitting at the limit
    await updateDoc(doc(recipesCol, r.id), { versions: [], versionsMeta: r.versionsMeta });
    return true;
  })();
  legacyVersionMigrations.set(r.id, p);
  const done = () => legacyVersionMigrations.delete(r.id);
  p.then(done, done);
  return p;
}

// One-time sweep over every loaded recipe (run by the admin's session, see attachRecipesListener); one recipe at
// a time so it never floods Firestore.
let legacyVersionSweepRunning = false;
export async function migrateAllLegacyVersions(list){
  if(legacyVersionSweepRunning) return;
  legacyVersionSweepRunning = true;
  try{
    for(const r of list){
      if(!Array.isArray(r.versions) || r.versions.length === 0) continue;
      try{
        if(await migrateLegacyVersions(r)) console.info('Forge: moved version history out of recipe', r.id, r.name || '');
      }catch(err){
        console.error('Forge: could not migrate version history for recipe', r.id, err);
      }
    }
  }finally{
    legacyVersionSweepRunning = false;
  }
}

// ---------- Two people editing the same recipe ----------
// Saving writes the whole recipe document, so without a check the person who saves last silently wipes out what the
// other one saved in between. Each browser tab therefore remembers the updatedAt of the version it last saw / wrote
// (serverUpdatedAt) and a save only goes through when the stored document is still that version -- otherwise saving
// that recipe is paused and the person chooses what to do (see recipes-conflict.js).
export const SESSION_ID = uid();                       // identifies this browser tab on every save
const serverUpdatedAt = new Map();                     // recipe id -> updatedAt last seen on / written to the server
const recipeConflicts = new Map();                     // recipe id -> the other person's version, while unresolved
let recipeConflictHandler = null;
export function setRecipeConflictHandler(fn){ recipeConflictHandler = fn; }
export function markServerVersion(id, updatedAt){ if(id) serverUpdatedAt.set(id, updatedAt); }
export function recipeConflictFor(id){ return recipeConflicts.get(id) || null; }
export function clearRecipeConflict(id){ recipeConflicts.delete(id); }
function raiseConflict(local, remote){
  recipeConflicts.set(local.id, remote);
  if(recipeConflictHandler) recipeConflictHandler(local, remote);
  else showCloudError(`"${local.name || 'This recipe'}" was changed by someone else -- reload the page before editing it.`);
}
// Called for the recipe that is open in the editor each time Firestore reports a change to it.
export function observeRemoteRecipe(local, incoming){
  const known = serverUpdatedAt.get(local.id);
  if(known === undefined){ serverUpdatedAt.set(local.id, incoming.updatedAt); return; }
  if(incoming.updatedAt === known) return;
  if(incoming.updatedSession === SESSION_ID){            // the echo of one of this tab's own saves
    if(incoming.updatedAt > known) serverUpdatedAt.set(local.id, incoming.updatedAt);
    return;
  }
  if(!recipeConflicts.has(local.id)) raiseConflict(local, incoming);
}

class RecipeConflictError extends Error {
  constructor(remote){ super('RECIPE_CONFLICT'); this.remote = remote; }
}

// Warn well before Firestore's hard 1,048,576-byte limit rather than failing silently at it.
const RECIPE_DOC_WARN_BYTES = 900 * 1024;
// Saves of one recipe run one after another, so each check sees the previous save's result.
const recipeSaveQueues = new Map();
export function saveRecipeToCloud(r){
  const run = (recipeSaveQueues.get(r.id) || Promise.resolve()).then(() => saveRecipeNow(r)).catch(err => console.error('Forge: save queue error', err));
  recipeSaveQueues.set(r.id, run);
  return run;
}
async function saveRecipeNow(r){
  if(recipeConflicts.has(r.id)) return;                  // paused until the person chooses (recipes-conflict.js)
  const lock = lockedByOther('recipe', r.id);
  if(lock){ showCloudError(`Not saved: ${lockText('recipe', lock)}`); return; }
  try{
    await migrateLegacyVersions(r);
  }catch(err){
    // could not move the old embedded versions -- keep them in the document (the previous behaviour) instead
    // of risking their loss, and carry on saving
    console.error('Forge: version history migration failed, saving with embedded versions', err);
  }
  const ref = doc(recipesCol, r.id);
  try{
    const bytes = new Blob([JSON.stringify(r)]).size;
    if(bytes > RECIPE_DOC_WARN_BYTES){
      showCloudError(`"${r.name || 'This recipe'}" is ${Math.round(bytes / 1024)} KB -- close to Firestore's 1,024 KB limit per document. Remove large photos or trim it down, or saving will start to fail.`);
    }
    r.updatedSession = SESSION_ID;
    const expected = serverUpdatedAt.get(r.id);
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if(snap.exists() && expected !== undefined){
        const remote = snap.data();
        if(remote.updatedAt !== expected && remote.updatedSession !== SESSION_ID) throw new RecipeConflictError(remote);
      }
      tx.set(ref, r);
    });
    serverUpdatedAt.set(r.id, r.updatedAt);
  }catch(err){
    if(err instanceof RecipeConflictError){ raiseConflict(r, err.remote); return; }
    // e.g. no connection for the transaction: fall back to a plain write, which Firestore queues and sends later
    try{
      await setDoc(ref, r);
      serverUpdatedAt.set(r.id, r.updatedAt);
    }catch(err2){
      console.error('Forge: saving recipe failed', err2);
      showCloudError(`Failed to save "${r.name || 'recipe'}": ${err2.message}`);
    }
  }
}

/* A recipe's link to a Project isn't a field on the recipe itself - it's
   read from whichever Project (if any) has a product entry whose recipeId
   matches, so the Project's own products list stays the single source of
   truth instead of two places that could drift out of sync. */
export function findProjectForRecipe(recipeId){
  for(const proj of projects){
    const prod = (proj.products || []).find(x => x.recipeId === recipeId);
    if(prod) return { project: proj, product: prod };
  }
  return null;
}

// r.date is always "YYYY-MM-DD" (a <input type="date"> value), so the year
// is always its first 4 characters — the code format only keeps the last 2.
export function yearPrefix(dateStr){
  return dateStr && dateStr.length >= 4 ? dateStr.slice(2, 4) : 'YY';
}

export function recipeDestinationIso2(r){
  const link = findProjectForRecipe(r.id);
  return link ? countryToIso2(link.project.destinationCountry) : '';
}

// Looked up fresh from Reference Lists > Product Types each time (rather
// than duplicated onto the recipe) so a renamed type's code — always
// recalculated from its new name, see productTypeCode — stays correct
// everywhere it's referenced instead of going stale.
export function recipeProductTypeCode(r){
  const item = metaLists.productTypes.find(x => metaItemName(x) === (r.productType || ''));
  return item ? (item.code || productTypeCode(metaItemName(item))) : '';
}

// Auto-assigned recipe sequence number (see codeRecipeSeqDisplay, not
// manually editable) — one past the highest number already used by this
// product type. Deliberately max-based rather than count-based: a raw
// count of same-type recipes collides with an in-use number as soon as one
// same-type recipe is deleted (e.g. type has 01/02/03, delete 02 → a
// count-based calc for the next new one gives 03 again, colliding with the
// existing 03; max-based correctly gives 04).
export function suggestNextRecipeSeq(recipesList, productTypeName, excludeId){
  const maxSeq = recipesList
    .filter(x => x.id !== excludeId && (x.productType || '') === productTypeName)
    .reduce((max, x) => Math.max(max, parseInt(x.recipeSeq, 10) || 0), 0);
  return String(maxSeq + 1).padStart(2, '0');
}

// Trial number display padding — at least 2 digits (5 -> "05"), and grows
// naturally past that for T100+ since padStart is a no-op once the string
// is already at/above the target length. Shared by fullCode and the Trial
// History / sidebar UI so every "T21"/"T05"/"T100" reads identically
// everywhere.
export function trialNoDisplay(trialNo){
  return String(trialNo ?? 0).padStart(2, '0');
}

export function fullCode(r){
  // Series path: every segment is a value FROZEN at Series/Trial-creation
  // time (see createNewTrial/duplicateAsNewRecipe/the Series migration
  // tool) rather than live-derived — required so every Trial in a Series
  // keeps showing the identical country/year/product-type/Recipe No. even
  // if, say, the linked Project's destination country is edited later.
  // countryCode specifically falls back to a live lookup ONLY while it's
  // still genuinely blank (e.g. the Project's Destination Country hadn't
  // been set yet the moment the Series was minted) -- once it holds any
  // real value, that value wins and stays frozen exactly as before. This
  // is a display-time fallback only (nothing gets written back), so a
  // Series born blank starts showing its country the moment Destination is
  // filled in, without needing an admin trip to Series Migration.
  if(r.seriesId){
    const countryCode = r.countryCode || recipeDestinationIso2(r) || '';
    return `${countryCode}${r.year || 'YY'}-${r.productTypeCode || 'XXX'}${r.recipeSeq || 'XX'}-T${trialNoDisplay(r.trialNo)}`;
  }
  // Legacy path — unchanged, byte-for-byte identical to before this
  // feature: every segment live-derived every time this is called.
  const yy = yearPrefix(r.date);
  const typeCode = recipeProductTypeCode(r);
  const seq = (r.recipeSeq || '').trim();
  const trial = (r.code || '').trim();
  if(yy === 'YY' && !typeCode && !seq && !trial) return '';
  const iso = recipeDestinationIso2(r);
  return (iso || '') + yy + '-' + (typeCode || 'XXX') + (seq || 'XX') + '-T' + (trial || 'XX');
}

// The sidebar/list's Series group header shows the Series' own stored
// seriesKey (e.g. "TH26-BRE05"), not any one Trial's fullCode() -- so it
// didn't get fullCode()'s same blank-countryCode fallback above, and kept
// showing a Series minted before its Destination was set with no country
// prefix even after every Trial underneath it started showing one. Rebuilds
// the key the same way it was originally assembled (see
// startTrialSeriesForRecipe/duplicateAsNewRecipe) whenever countryCode is
// still blank; a Series with any real countryCode already set (or a
// seriesKey an admin customized through Series Migration) is returned
// untouched.
export function seriesKeyDisplay(seriesKey, sampleTrial){
  if(!sampleTrial || sampleTrial.countryCode) return seriesKey || '';
  const countryCode = recipeDestinationIso2(sampleTrial) || '';
  if(!countryCode) return seriesKey || '';
  return `${countryCode}${sampleTrial.year || 'YY'}-${sampleTrial.productTypeCode || 'XXX'}${sampleTrial.recipeSeq || 'XX'}`;
}

/* Product name with the last 2 characters of the recipe code suffix appended,
   e.g. "Vegan Tartar Sauce - 19" — used anywhere recipes are picked/labeled
   so near-duplicate names stay distinguishable at a glance. */
export function recipeDisplayLabel(r){
  const name = r.name || 'Untitled recipe';
  if(r.seriesId) return `${name} - T${trialNoDisplay(r.trialNo)}`;
  const suffix = (r.code || '').trim();
  return suffix ? `${name} - ${suffix}` : name;
}

/* Shared by the Compare Recipes info card and the print info card — renders
   the Description/Concept points (an array) as a small bullet list. */
export function descriptionListHtml(r){
  const points = (r.description || []).filter(p => (p||'').trim() !== '');
  if(points.length === 0) return '<div class="ci-row"><b>Description:</b> -</div>';
  return `
    <div class="ci-row"><b>Description:</b></div>
    <ol class="ci-desc-list">${points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ol>
  `;
}

// The Cooking Guideline steps as a numbered list -- nothing at all when none were typed.
export function cookingGuidelineHtml(r){
  const steps = (r.cookingGuideline || []).filter(s => (s||'').trim() !== '');
  const method = (r.cookingMethod || '').trim();
  if(steps.length === 0 && !method) return '';
  return `
    <div class="ci-row"><b>Cooking Guideline${method ? ` — ${escapeHtml(method)}` : ''}:</b></div>
    ${steps.length ? `<ol class="ci-desc-list">${steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` : ''}
  `;
}

export function recomputeFromWeights(r){
  // recomputePartPercents(part) assigns .percent to `part`'s own CHILDREN,
  // not to `part` itself — for a nested Sub-part that assignment happens
  // one level up, in its parent's own call. Top-level Parts have no such
  // parent (the recipe root isn't a Part), so their own .percent has to be
  // assigned explicitly here, the same way, against the recipe total.
  const partTotals = (r.parts || []).map(part => recomputePartPercents(part));
  const totalWeight = partTotals.reduce((s,w)=>s+w,0);
  (r.parts || []).forEach((part, idx) => {
    part.percent = totalWeight > 0 ? round4(partTotals[idx] / totalWeight * 100) : 0;
  });
  r.batchWeight = round2(totalWeight);
  return totalWeight;
}

// Recursively totals one Part (its own children's weights, ingredient or
// Sub-part alike), then assigns each direct child item its own .percent
// share of that total — then recurses into any Sub-part child so it does
// the same for its own children. Returns the Part's own total weight.
export function recomputePartPercents(part){
  const weights = (part.items || []).map(itemWeight);
  const total = weights.reduce((s,w)=>s+w,0);
  (part.items || []).forEach((item, idx) => {
    item.percent = total > 0 ? round4(weights[idx] / total * 100) : 0;
    if(item.kind === 'part') recomputePartPercents(item);
  });
  return round4(total);
}

// A Part's own weight, recursively summing every child item's own weight
// (an ingredient's own weight, or a Sub-part's own recursive total).
export function partTotalWeight(part){
  return (part.items || []).reduce((s,item)=>s+itemWeight(item),0);
}

// Every ingredient under a Part, including ones nested inside its
// Sub-parts — used anywhere that just needs "the full ingredient list"
// (Compare Recipes, Print, Recipe Overview, Ingredient Library usage,
// Trial totals) without needing to also show the nesting itself.
export function allIngredientsInPart(part){
  return [...partIngredients(part), ...partSubParts(part).flatMap(allIngredientsInPart)];
}
export function allIngredientsInRecipe(r){
  return (r.parts || []).flatMap(allIngredientsInPart);
}

// Same tree as allIngredientsInPart, but pairs each ingredient with its
// fully-compounded Prepare (gross) weight -- own Yield AND every ancestor
// Part's own Yield, chained -- since Recipe Overview groups a flattened
// list across Part boundaries and needs each instance's own effective
// value, not just a single Part-level aggregate. `ancestorMultiplier`
// carries "1 / (ancestor Part's Yield / 100)" down the recursion, one
// level compounding onto the next; computePrepareWeight is reused to fold
// this Part's own Yield into it, treating the running multiplier itself as
// a "weight" being divided -- same fallback-safe math, no new logic.
// Mathematically equal, leaf by leaf, to partPrepareWeight's own bottom-up
// recursion (app.js), so the two always agree.
export function collectIngredientsWithPrepareWeight(part, ancestorMultiplier = 1){
  const ownMultiplier = computePrepareWeight(ancestorMultiplier, part.prepYieldPct);
  const direct = partIngredients(part).map(ing => ({
    ing,
    prepareWt: computePrepareWeight(ing.weight, ing.prepYieldPct) * ownMultiplier
  }));
  const nested = partSubParts(part).flatMap(sub => collectIngredientsWithPrepareWeight(sub, ownMultiplier));
  return [...direct, ...nested];
}

// Finds a Part anywhere in the recipe's tree (including nested Sub-parts)
// by name -- used to look up what's actually inside a Process Step's
// Component when that Component is a whole Part added as one lump entry
// (see the "Add Component" picker's Parts group). Only ever a name match
// against CURRENT live data, not something recorded at the time the
// Component was added, since a Component only ever stores a name/weight/
// tolerance snapshot, not a reference back to the Part itself.
export function findPartByName(parts, name){
  for(const part of (parts || [])){
    if((part.name || '').trim() === name) return part;
    const found = findPartByName(partSubParts(part), name);
    if(found) return found;
  }
  return null;
}

// A Process Component whose name matches a Part (or a single ingredient)
// always takes that item's CURRENT weight from the ingredient tree -- null
// when the name matches nothing (or several same-named ingredients), in which
// case the Component keeps its own typed weight.
export function componentSourceWeight(r, name){
  name = (name || '').trim();
  if(!name) return null;
  const part = findPartByName(r.parts, name);
  if(part) return partTotalWeight(part);
  const same = allIngredientsInRecipe(r).filter(i => (i.name || '').trim() === name);
  return same.length === 1 ? (parseFloat(same[0].weight) || 0) : null;
}
// Brings every Process's Component weights (and the auto % that follows from
// them) in line with the ingredient tree. Returns true when anything changed.
export function syncProcessComponentWeights(r){
  let changed = false;
  (r.processes || []).forEach(p => {
    const comps = p.components || [];
    comps.forEach(c => {
      const w = componentSourceWeight(r, c.name);
      if(w != null && round2(w) !== c.weight){ c.weight = round2(w); changed = true; }
    });
    const total = comps.reduce((s, c) => s + (parseFloat(c.weight) || 0), 0);
    comps.forEach(c => {
      const pct = total > 0 ? round2((parseFloat(c.weight) || 0) / total * 100) : 0;
      if(c.percent !== pct){ c.percent = pct; changed = true; }
    });
  });
  return changed;
}

// Scales every ingredient under a Part (including ones nested inside its
// Sub-parts) by the same factor, so weights change but every ratio between
// them — and so every %-of-parent at every level — doesn't.
export function scaleIngredientsInPart(part, factor){
  partIngredients(part).forEach(ing => { ing.weight = round4((parseFloat(ing.weight)||0) * factor); });
  partSubParts(part).forEach(sub => scaleIngredientsInPart(sub, factor));
}

// "Everything else at this Part's own level" — `siblingsArray` is the
// array `part` itself lives in (r.parts for top-level, or parentPart.items
// when nested). Used to back-solve a Part's weight from a typed %, the
// same way an ingredient's own % field already does one level down.
export function siblingsWeightExcluding(siblingsArray, part){
  return (siblingsArray || []).filter(p => p !== part).reduce((s,p)=>s+itemWeight(p),0);
}

// Dragging a Part onto itself, or onto one of its own Sub-parts, would
// nest it inside itself — an impossible/cyclic tree. Used to reject that
// drop before it happens (see renderPartNode's drag-handle wiring).
export function isPartOrDescendant(candidate, part){
  if(candidate === part) return true;
  return partSubParts(part).some(sub => isPartOrDescendant(candidate, sub));
}

// Every Part, at any depth, as one flat list — used by Process Steps'
// "Add Component" picker so a single flat <option> index can address a
// Part or ingredient at any nesting depth instead of needing a multi-level
// path. `label` is a breadcrumb ("Filling › Spicy Sauce") so a nested
// Sub-part or its ingredients still read unambiguously in the dropdown.
export function collectPartsFlat(parts, prefix){
  let out = [];
  (parts || []).forEach((part, idx) => {
    const label = prefix + (part.name || `Part ${idx+1}`);
    out.push({ part, label });
    out = out.concat(collectPartsFlat(partSubParts(part), label + ' › '));
  });
  return out;
}
export function collectIngredientsFlat(parts, prefix){
  let out = [];
  (parts || []).forEach((part, idx) => {
    const label = prefix + (part.name || `Part ${idx+1}`);
    partIngredients(part).filter(i => (i.name||'').trim() !== '').forEach(ing => {
      out.push({ ing, label: `${label} › ${ing.name}` });
    });
    out = out.concat(collectIngredientsFlat(partSubParts(part), label + ' › '));
  });
  return out;
}

export function round2(n){ return Math.round(n * 100) / 100; }
// Weight/% are stored at 4-decimal precision (screens still only ever
// SHOW 2 -- see setPrecisionField in recipes.js, which puts the fuller
// figure in the field's own hover tooltip) so rounding a value derived
// from many small ingredients doesn't lose real precision, and so
// rounding error doesn't compound across deeply nested Sub-parts the way
// it would rounding to 2 decimals at every level of the recursion.
// Math.round rounds half up, same as round2 -- both always deal in
// non-negative weights/percentages here, so there's no negative-number
// half-rounds-toward-zero edge case to account for.
export function round4(n){ return Math.round(n * 10000) / 10000; }

/* Read-only weight displays (totals/subtotals) get a thousands separator for
   readability at larger batch sizes — editable Weight (g) <input> fields
   stay plain numbers since type="number" inputs can't contain commas. */
export function formatWeight(n){
  return (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' g';
}

// Overhead is typed as a % (25 = the old stored x1.625) -- r.overheadMultiplier
// still stores the multiplier encoding 1.3 x (1 + %) so saved recipes are
// unchanged. The Factory Selling Price is 100% made up of three shares
// (per request): Material cost + Overhead + Profit, so
//   Material% = 100 - Overhead% - Margin%
//   Factory Price = Cost / (Material% / 100) = Cost / (1 - (Overhead% + Margin%)/100)
// e.g. Cost 10, Overhead 99%, Margin 0% -> Material 1% -> Price 1000
// (Overhead 990 + Material 10). Min and Max margins each calculate on
// their own. Overhead% + Margin% must stay below 100 -- otherwise there is
// no price (returns null).
export const OVERHEAD_BASE_MULTIPLIER = 1.3;
export const overheadMultiplierFromPct = pct => +(OVERHEAD_BASE_MULTIPLIER * (1 + pct / 100)).toFixed(6);
export const overheadPctFromMultiplier = m => (m === '' || m == null || isNaN(parseFloat(m))) ? '' : String(+((parseFloat(m) / OVERHEAD_BASE_MULTIPLIER - 1) * 100).toFixed(4));
export const factoryPriceFromShares = (cost, overheadPct, marginPct) => {
  if(cost == null || marginPct == null) return null;
  const share = (overheadPct ?? 0) + marginPct;
  return share < 100 ? cost / (1 - share / 100) : null;
};
