// How each person's Home page is set up. Which boxes show and in what order, and the name "My Work" goes by, are saved with
// the account; whose work is on screen and what is folded open are remembered on this device.
import { escapeHtml, icon, currentUser, userProfilesCol, myLinkedName, namesMatch, projects, findProjectForRecipe } from './app.js';
import { setDoc, doc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// `half`: two of these that follow each other sit side by side on a wide screen; with three or more in a row the first takes
// the left column and the others stack in the right one
export const HOME_WIDGETS = [
  { key: 'kpi', label: 'KPI cards' },
  { key: 'attention', label: 'Needs Attention', half: true },
  { key: 'followup', label: 'Sample follow-up', half: true },
  { key: 'alerts', label: 'Incomplete data and price changes', half: true },
  { key: 'recent', label: 'Recent Activity', half: true },
  { key: 'tasks', label: 'Task Tracking' },
  { key: 'calendar', label: 'Activities Calendar' },
  { key: 'projects', label: 'Active Projects' },
  { key: 'analytics', label: 'Analytics' }
];
const DEFAULT_ORDER = HOME_WIDGETS.map(w => w.key);
// the order before 3.19.0: saved as it was, it means nobody chose it, so that account moves to the new one
const OLD_ORDER = 'kpi,attention,followup,tasks,calendar,recent,alerts,projects,analytics';

export function cleanLayout(raw){
  const known = list => [...new Set(Array.isArray(list) ? list : [])].filter(k => DEFAULT_ORDER.includes(k));
  const saved = known(raw?.order);
  const order = saved.join() === OLD_ORDER ? [] : saved;
  // a box added to Forge later goes in at its usual place for someone who already has an order of their own
  DEFAULT_ORDER.forEach((k, i) => {
    if(order.includes(k)) return;
    const before = DEFAULT_ORDER.slice(0, i).reverse().find(x => order.includes(x));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, k);
  });
  return { order, hidden: known(raw?.hidden) };
}

let layout = cleanLayout();
let workName = '';
const peeking = new Set();     // hidden boxes opened for this visit, from a KPI card that points at one

// from the account's profile document; true when something changed
export function setHomePrefs(data){
  const before = JSON.stringify([layout, workName]);
  layout = cleanLayout(data?.homeLayout);
  workName = String(data?.homeWorkName || '');
  return JSON.stringify([layout, workName]) !== before;
}
function savePrefs(patch){
  if(!currentUser) return;
  setDoc(doc(userProfilesCol, currentUser.uid), patch, { merge: true })
    .catch(err => console.error('Forge: failed to save the Home page setup', err));
}
export function peekWidget(key){ if(layout.hidden.includes(key)) peeking.add(key); }

// parts: widget key -> HTML
export function arrangeHome(parts){
  let out = '', run = [];
  const flush = () => {
    if(run.length > 2) out += `<div class="home-focus"><div class="home-col">${run[0]}</div><div class="home-col">${run.slice(1).join('')}</div></div>`;
    else if(run.length) out += `<div class="home-focus">${run.join('')}</div>`;
    run = [];
  };
  layout.order.filter(k => parts[k] && (!layout.hidden.includes(k) || peeking.has(k))).forEach(k => {
    if(HOME_WIDGETS.find(w => w.key === k).half) run.push(parts[k]);
    else{ flush(); out += parts[k]; }
  });
  flush();
  return out;
}

/* ---------- remembered on this device ---------- */
const remembered = new Map();
function recall(key){
  if(!remembered.has(key)){
    let v = '';
    try{ v = localStorage.getItem(key) || ''; }catch(e){}
    remembered.set(key, v);
  }
  return remembered.get(key);
}
function remember(key, value){
  remembered.set(key, value);
  try{ localStorage.setItem(key, value); }catch(e){}
}
export const analyticsOpen = () => recall('forgeHomeAnalytics') === '1';
export const setAnalyticsOpen = open => remember('forgeHomeAnalytics', open ? '1' : '');
export const allCalendarWindows = () => recall('forgeHomeCalAll') === '1';
export const setAllCalendarWindows = all => remember('forgeHomeCalAll', all ? '1' : '');

/* ---------- My Work / Team Overview ---------- */
export const isMineScope = () => recall('forgeHomeScope') === 'mine';
export const setScope = scope => remember('forgeHomeScope', scope === 'mine' ? 'mine' : '');
export const myWorkName = () => workName || myLinkedName() || '';
export function setWorkName(name){ workName = name; savePrefs({ homeWorkName: name }); }

const named = value => namesMatch(value, myWorkName());
const myEmail = () => (currentUser?.email || '').toLowerCase();
const isMine = value => !!value && String(value).toLowerCase() === myEmail();
export const isMyWorkProject = p => named(p?.responsiblePerson) || named(p?.ownerSalesRep);

// Each of these is true for everything in Team Overview
export const inScopeProject = p => !isMineScope() || isMyWorkProject(p);
export const inScopeTask = (p, mu) => !isMineScope() || named(mu?.planWho) || named(mu?.nextActionWho) || isMyWorkProject(p);
function myRecipe(r){
  if(isMine(r.createdBy) || named(r.salesRep)) return true;
  const p = findProjectForRecipe(r.id);
  return !!p && isMyWorkProject(p);
}
export const inScopeRecipe = r => !isMineScope() || myRecipe(r);
export const inScopeTrial = (t, recipes) => !isMineScope() || isMine(t.createdBy)
  || (t.recipeIds || []).some(id => { const r = recipes.find(x => x.id === id); return !!r && myRecipe(r); });
export const inScopeSubmission = s => !isMineScope() || isMine(s.createdBy) || [s.projectLead, s.coordinator, s.preparedByName].some(named);

export function scopeSwitchHtml(){
  const button = (scope, label) => {
    const on = (scope === 'mine') === isMineScope();
    return `<button type="button" class="home-scope-btn${on ? ' active' : ''}" data-home-scope="${scope}" aria-pressed="${on}">${label}</button>`;
  };
  return `<div class="home-scope" role="group" aria-label="Whose work to show">${button('mine', 'My Work')}${button('team', 'Team Overview')}</div>`;
}
// under the greeting in My Work: which name counts as "me", and a way to change it
export function workNameHtml(){
  if(!isMineScope()) return '';
  const current = myWorkName();
  const names = [...new Set(projects.flatMap(p => [p.responsiblePerson, p.ownerSalesRep]).map(n => String(n || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const picked = names.find(n => n.toLowerCase() === current.toLowerCase()) || names.find(n => namesMatch(n, current));
  return `
    <label class="home-workname">Projects where PD or Owner is
      <select id="homeWorkName">
        ${picked ? '' : '<option value="" selected disabled>Choose your name</option>'}
        ${names.map(n => `<option value="${escapeHtml(n)}"${n === picked ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}
      </select>
    </label>`;
}

/* ---------- Customize ---------- */
export function openHomeCustomize(onDone){
  const draft = cleanLayout(layout);
  const back = document.activeElement;
  const el = document.createElement('div');
  el.className = 'modal-overlay open';
  el.innerHTML = `
    <div class="modal home-custom" role="dialog" aria-modal="true" aria-labelledby="homeCustomTitle">
      <div class="modal-header"><h2 id="homeCustomTitle">Customize Home</h2><button type="button" class="icon-btn" data-custom="cancel" aria-label="Close">${icon('x', 16)}</button></div>
      <div class="modal-body">
        <div class="home-custom-list"></div>
        <div class="home-custom-foot">
          <button type="button" class="btn btn-sm" data-custom="reset">Reset</button>
          <button type="button" class="btn btn-sm btn-primary" data-custom="done">Done</button>
        </div>
      </div>
    </div>`;
  const draw = () => {
    el.querySelector('.home-custom-list').innerHTML = draft.order.map((key, i) => {
      const label = HOME_WIDGETS.find(w => w.key === key).label;
      return `
      <div class="home-custom-row">
        <label><input type="checkbox" data-widget="${key}"${draft.hidden.includes(key) ? '' : ' checked'}> ${escapeHtml(label)}</label>
        <button type="button" class="btn btn-sm" data-move="-1" data-widget="${key}" aria-label="Move ${escapeHtml(label)} up"${i === 0 ? ' disabled' : ''}>▲</button>
        <button type="button" class="btn btn-sm" data-move="1" data-widget="${key}" aria-label="Move ${escapeHtml(label)} down"${i === draft.order.length - 1 ? ' disabled' : ''}>▼</button>
      </div>`;
    }).join('');
  };
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey, true); back?.focus?.(); };
  const onKey = e => { if(e.key === 'Escape'){ e.stopPropagation(); close(); } };
  el.addEventListener('change', e => {
    const key = e.target.dataset.widget;
    if(!key) return;
    draft.hidden = e.target.checked ? draft.hidden.filter(k => k !== key) : [...draft.hidden, key];
  });
  el.addEventListener('click', e => {
    e.stopPropagation();
    if(e.target === el){ close(); return; }
    const move = e.target.closest('[data-move]');
    if(move){
      const from = draft.order.indexOf(move.dataset.widget), to = from + Number(move.dataset.move);
      if(to < 0 || to >= draft.order.length) return;
      draft.order.splice(to, 0, ...draft.order.splice(from, 1));
      draw();
      // keep the keyboard on the same box, so it can be moved again
      el.querySelector(`[data-move="${move.dataset.move}"][data-widget="${move.dataset.widget}"]:not([disabled])`)?.focus();
      return;
    }
    const action = e.target.closest('[data-custom]')?.dataset.custom;
    if(action === 'cancel') close();
    else if(action === 'reset'){ Object.assign(draft, cleanLayout()); draw(); }
    else if(action === 'done'){
      layout = cleanLayout(draft);
      peeking.clear();
      savePrefs({ homeLayout: layout });
      close();
      onDone();
    }
  });
  document.addEventListener('keydown', onKey, true);
  draw();
  document.body.appendChild(el);
  el.querySelector('input')?.focus();
}
