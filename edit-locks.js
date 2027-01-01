// Edit locks: while someone is editing a recipe or a project, others can read it but not change it.
// A lock is kept on the editor's own online-status record (everyone already receives those, so no database rules change and
// hardly any quota): written when editing starts, renewed every 2 minutes while the person is active, removed on Save /
// Cancel / leaving the page. It runs out after 10 minutes without activity. An admin can take it over.
import {
  currentUser, isCurrentUserAdmin, mainFeatureView, renderMain, presenceDocs, presenceName, writeMyLocks, lastActivityAt
} from './app.js';
import { unlockedRecipeId, currentId, setUnlockedRecipeId } from './recipes.js';
import { projectBeingEdited } from './projects.js';
import { askConfirm, tell } from './dialogs.js';

export const LOCK_MS = 10 * 60000;
const RENEW_MS = 2 * 60000;
const mine = new Map();        // key -> { since, until, written, forced? } that this tab holds
const takeOver = new Map();    // key -> until when an admin's "take over" still stands
const warned = new Set();

const keyOf = (kind, id) => `${kind}_${id}`;

// Which of two claims counts: an admin take-over beats everything, otherwise whoever started first
export const outranks = (a, b) => (a.forced || 0) !== (b.forced || 0) ? (a.forced || 0) > (b.forced || 0)
  : a.since !== b.since ? a.since < b.since : a.uid < b.uid;

export function holderOf(key, docs, now){
  let best = null;
  docs.forEach(d => {
    const l = d.locks && d.locks[key];
    if(!l || !(l.until > now)) return;
    const lock = { ...l, uid: d.uid, email: d.email };
    if(!best || outranks(lock, best)) best = lock;
  });
  return best;
}

// Someone else who has this item right now (null when it is free or it is mine)
export function lockedByOther(kind, id){
  if(!currentUser || !id) return null;
  const key = keyOf(kind, id), now = Date.now();
  if((takeOver.get(key) || 0) > now) return null;
  const other = holderOf(key, presenceDocs().filter(d => d.uid !== currentUser.uid), now);
  if(!other) return null;
  const own = mine.get(key);
  return own && own.until > now && outranks({ ...own, uid: currentUser.uid }, other) ? null : other;
}

const clock = ms => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const lockText = (kind, lock) => `${presenceName(lock.uid, lock.email)} is editing this ${kind} (since ${clock(lock.since)}).`;

// Ask before opening anything for editing: true = go ahead.
export function mayEdit(kind, id){
  const lock = lockedByOther(kind, id);
  if(!lock) return true;
  tell(`${lockText(kind, lock)}\n\nYou can read it. Editing opens when they save or leave, or after 10 minutes without activity.`);
  return false;
}
// The same, but an admin is offered to take the lock over (asked in a pop-up, so this one has to be awaited).
export async function mayTakeOver(kind, id){
  const lock = lockedByOther(kind, id);
  if(!lock || !isCurrentUserAdmin()) return mayEdit(kind, id);
  if(!await askConfirm(`${lockText(kind, lock)}\n\nTake it over? Changes they have not saved may be lost.`, { title: 'Take over editing?', ok: 'Take over', danger: true })) return false;
  takeOver.set(keyOf(kind, id), Date.now() + 2 * 60000);
  return true;
}

// What this tab is editing at this moment
function wanted(){
  const list = [];
  if(!mainFeatureView && unlockedRecipeId && unlockedRecipeId === currentId) list.push(['recipe', currentId]);
  const project = projectBeingEdited();
  if(mainFeatureView === 'projects' && project) list.push(['project', project]);
  return list;
}

function lost(kind, id, other){
  const key = keyOf(kind, id);
  if(kind === 'recipe'){ setUnlockedRecipeId(null); renderMain(); }
  else if(warned.has(key)) return;
  warned.add(key);
  tell(`${lockText(kind, other)}\n\nYour editing of it has stopped, and further changes to it will not be saved.`);
}

// Brings the stored locks in line with what is being edited. Writes only when something changes.
export function syncEditLocks(){
  if(!currentUser) return;
  const now = Date.now();
  const changes = {};
  const keys = new Set();
  wanted().forEach(([kind, id]) => {
    const key = keyOf(kind, id);
    keys.add(key);
    const own = mine.get(key);
    const forced = (takeOver.get(key) || 0) > now;
    const other = lockedByOther(kind, id);
    if(other){
      if(own){ mine.delete(key); changes[key] = null; }
      lost(kind, id, other);
      return;
    }
    warned.delete(key);
    const active = own && lastActivityAt() > own.written;
    if(forced || !own || (own.until <= now && active)){
      takeOver.delete(key);
      const lock = { since: now, until: now + LOCK_MS, ...(forced ? { forced: now } : {}) };
      mine.set(key, { ...lock, written: now });
      changes[key] = lock;
    }else if(active && now - own.written >= RENEW_MS){
      const { written, ...lock } = own;
      lock.until = now + LOCK_MS;
      mine.set(key, { ...lock, written: now });
      changes[key] = lock;
    }
  });
  mine.forEach((_, key) => { if(!keys.has(key)){ mine.delete(key); changes[key] = null; } });
  if(Object.keys(changes).length){
    // tidy away what an earlier visit left behind
    const stored = presenceDocs().find(d => d.uid === currentUser.uid)?.locks || {};
    Object.entries(stored).forEach(([k, l]) => { if(!(k in changes) && !mine.has(k) && !(l.until > now)) changes[k] = null; });
    writeMyLocks(changes);
  }
  showNotes();
}

export function releaseAllLocks(){
  if(!mine.size) return;
  const changes = {};
  mine.forEach((_, key) => { changes[key] = null; });
  mine.clear();
  writeMyLocks(changes);
}

function note(before, host, lock, kind){
  let el = host.querySelector(':scope > .edit-lock-note');
  if(!lock){ el?.remove(); return; }
  if(!el){
    el = document.createElement('span');
    el.className = 'edit-lock-note';
    host.insertBefore(el, before);
  }
  const text = lockText(kind, lock);
  if(el.textContent !== text) el.textContent = text;
}

// "X is editing this" on the open recipe and beside a project's Edit button
function showNotes(){
  const banner = document.getElementById('lockBanner');
  if(banner && !mainFeatureView && currentId) note(banner.querySelector('button'), banner, lockedByOther('recipe', currentId), 'recipe');
  if(mainFeatureView !== 'projects') return;
  document.querySelectorAll('#projectsList [data-role="edit-project"]').forEach(btn => {
    const id = btn.closest('[data-project-id]')?.dataset.projectId;
    note(btn, btn.parentElement, lockedByOther('project', id), 'project');
  });
}

setInterval(syncEditLocks, 2000);
window.addEventListener('pagehide', releaseAllLocks);
