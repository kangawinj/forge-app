// Memo page: Meeting Memos kept in Forge (so the team can list, search and reopen them) and written out as a Word file in the
// team's own "Meeting Memo" form (see memos-docx.js). In Chrome / Edge the file is saved straight into a folder picked once
// (e.g. 00_R&D Sharing\03_Documents\Memo, which OneDrive syncs); other browsers download it instead.
//
// Firestore: memos/{id} (the memo) and memoPhotos/{id} (one photo per document, { memoId, dataUrl, caption, order }) -- the
// photos are kept apart so a memo with several pictures never reaches Firestore's 1 MB per document limit.
import { formatDateShort,
  escapeHtml, icon, db, currentUser, uid, logActivityEvent, showCloudError, resizeImageFile, mainFeatureView,
  playContentTransition, requestAuthConfirm, canDeleteRecord, deleteNotAllowedMessage, formatActivityDateTime, bangkokTodayStr,
  metaLists, metaItemName, appSettingsCol
} from './app.js';
import {
  collection, doc, setDoc, getDoc, deleteDoc, onSnapshot, query, where, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { paperZoom } from './paper-zoom.js';
import { buildMemoDocx, memoFileName, memoDateText, memoPreviewHtml, paginateMemoPreview, readMemoDocx } from './memos-docx.js';
import { askConfirm, askText, tell } from './dialogs.js';
import { wireMoreMenu } from './sampleSubmissions-read.js';

// made on first use: this module is loaded while app.js (which owns `db`) is still starting, so `db` cannot be read yet here
const memosCol = () => collection(db, 'memos');
const memoPhotosCol = () => collection(db, 'memoPhotos');
export let memos = [];
let memosLoaded = false;
export let unsubscribeMemos = null;
let editing = null;          // the memo being written / edited (a copy), or null
let editingPhotos = [];      // [{ id, dataUrl, caption, isNew }]
let removedPhotoIds = [];
let memoSearch = '';
let memoBase = '';           // the form's contents as it was opened, to tell whether anything has been changed
let editingBaseUpdatedAt = 0;   // when the memo being edited was last saved by anyone, as it was when the form was opened
let folderPanelOpen = false;   // the "Folder settings" panel on the list
const AUTHOR_KEY = 'forgeMemoAuthor';

export function attachMemosListener(){
  unsubscribeMemos = onSnapshot(memosCol(), snap => {
    memos = snap.docs.map(d => d.data());
    memosLoaded = true;
    if(mainFeatureView === 'memos' && !editing) renderMemoList();
  }, err => {
    console.error('Forge: memos listener error', err);
    showCloudError('Failed to load memos from Firebase: ' + err.message);
  });
}
export function resetMemosState(){
  if(unsubscribeMemos){ unsubscribeMemos(); unsubscribeMemos = null; }
  memos = []; memosLoaded = false; editing = null; editingPhotos = []; removedPhotoIds = [];
}

/* ---------- the folder the Word files go into (File System Access API; Chrome / Edge on a computer) ---------- */
const canPickFolder = () => typeof window.showDirectoryPicker === 'function';
function idb(){
  return new Promise((res, rej) => {
    const r = indexedDB.open('forge-memo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('handles');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(key){
  try{ const d = await idb(); return await new Promise(res => { const q = d.transaction('handles').objectStore('handles').get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); }
  catch(e){ return null; }
}
async function idbSet(key, val){
  try{ const d = await idb(); await new Promise(res => { const t = d.transaction('handles', 'readwrite'); t.objectStore('handles').put(val, key); t.oncomplete = res; t.onerror = res; }); }
  catch(e){ /* storage blocked: the folder is asked for again next time */ }
}
let memoDir = null;
async function loadMemoDir(){ if(!memoDir) memoDir = await idbGet('memoDir'); return memoDir; }
async function pickMemoDir(){
  const h = await window.showDirectoryPicker({ id: 'forge-memo', mode: 'readwrite', startIn: 'documents' });
  memoDir = h;
  await idbSet('memoDir', h);
  return h;
}
// the saved folder, with write permission (asks the browser if needed -- call it straight from a click)
async function memoDirReady(){
  let h = await loadMemoDir();
  if(!h) h = await pickMemoDir();
  let perm = await h.queryPermission({ mode: 'readwrite' });
  if(perm !== 'granted') perm = await h.requestPermission({ mode: 'readwrite' });
  if(perm !== 'granted') throw new Error('Permission to write into the Memo folder was not given');
  return h;
}
// The memo's Word file in the Memo folder and whether it was changed (in Word) after Forge last wrote it.
// ask = may show the browser's permission prompt (only straight from a click).
const WORD_EDIT_MARGIN = 10000;   // ms -- the file's own save time vs. the time Forge recorded
let wordLoadedAt = 0;             // the Word file's time whose changes were loaded into the form being edited
async function wordFileInfo(m, ask){
  if(!m || !m.fileName || !canPickFolder()) return null;
  try{
    const dir = await loadMemoDir();
    if(!dir) return null;
    let perm = await dir.queryPermission({ mode: 'readwrite' });
    if(perm !== 'granted' && ask) perm = await dir.requestPermission({ mode: 'readwrite' });
    if(perm !== 'granted') return null;
    const file = await (await dir.getFileHandle(m.fileName)).getFile();
    return { file, edited: file.lastModified > syncedAt(m) + WORD_EDIT_MARGIN };
  }catch(e){ return null; }
}
const syncedAt = m => Math.max(m.fileSavedAt || 0, m.wordSyncedAt || 0);
// a Word edit seen on any computer is noted on the memo (wordEditedAt), so everyone's list shows it -- not only the computers
// that can read the Memo folder themselves
const sharedWordEdit = m => (m && m.wordEditedAt > syncedAt(m) + WORD_EDIT_MARGIN) ? m.wordEditedAt : 0;
const fmtTime = ms => formatActivityDateTime(ms) || '';
// list: a note under the file of each memo whose Word file was edited after Forge saved it
const wordEditNote = (at, readable) => `<div class="memo-word-edited">Edited in Word · ${escapeHtml(fmtTime(at))} -- ${readable
  ? 'click Edit to bring the changes into Forge'
  : 'click Edit, then Load from Word, to bring the changes into Forge'}</div>`;
// The list keeps each memo in step with its Word file: a Word file changed after Forge last wrote / read it (by anyone, in Word,
// synced by OneDrive) is read back into the memo in Firestore straight away -- topic, date, company, participants, detail and
// photos -- so everyone sees the new version. Only a computer that can read the Memo folder can do this; the others see the
// result. Imported photos get an id made from the picture, so two computers doing it at once do not make doubles.
const syncingFromWord = new Set();
// Is the Word file behind the memo in Forge? Marked wordStale by a Save that could not write the file; memos saved before that mark
// existed (Save in Forge only) count when they were saved after their file was written and no Word changes were brought in since.
const wordBehind = m => !!m && (m.wordStale === true
  || (m.wordStale === undefined && !!m.fileName && !m.wordSyncedAt && (m.updatedAt || 0) > (m.fileSavedAt || 0) + WORD_EDIT_MARGIN));
// the Memo folder, when this computer may use it without asking
async function grantedMemoDir(){
  if(!canPickFolder()) return null;
  try{
    const d = await loadMemoDir();
    return d && await d.queryPermission({ mode: 'readwrite' }) === 'granted' ? d : null;
  }catch(e){ return null; }
}
// A memo saved in Forge on a computer that could not write its Word file (no Memo folder there) is marked wordStale. Any computer
// with the Memo folder writes the file for it, unless the file was also changed in Word meanwhile (then nothing is overwritten).
async function writeWordFromForge(m, dir){
  const key = m.id + ':w';
  if(syncingFromWord.has(key)) return false;
  syncingFromWord.add(key);
  try{
    const fresh = await getDoc(doc(memosCol(), m.id));
    if(!fresh.exists() || !wordBehind(fresh.data())) return false;   // already done (maybe by another computer)
    const cur = fresh.data();
    if(cur.fileName && await fileExists(dir, cur.fileName)){
      const onDisk = await (await dir.getFileHandle(cur.fileName)).getFile();
      if(onDisk.lastModified > syncedAt(cur) + WORD_EDIT_MARGIN) return false;   // changed in Word too: not overwritten
    }
    const name = memoFileName(cur);
    if(name !== cur.fileName && await fileExists(dir, name)) return false;   // another file has that name: not overwritten
    const blob = await buildMemoDocx(cur, await loadPhotos(m.id));
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(blob);
    await w.close();
    // renamed (topic / date changed): the old file, if nobody touched it since Forge wrote it, makes way for the new one
    if(cur.fileName && cur.fileName !== name && await fileExists(dir, cur.fileName)){
      const old = await (await dir.getFileHandle(cur.fileName)).getFile();
      if(old.lastModified <= syncedAt(cur) + WORD_EDIT_MARGIN){ try{ await dir.removeEntry(cur.fileName); }catch(e){ /* left as it is */ } }
    }
    const update = { ...cur, fileName: name, fileFolder: dir.name, fileSavedAt: Date.now(), fileSavedBy: currentUser?.email || '' };
    delete update.wordStale;
    await setDoc(doc(memosCol(), m.id), update);
    return true;
  }catch(e){
    console.error('Forge: writing the Word file of a memo', e);
    return false;
  }finally{
    syncingFromWord.delete(key);
  }
}
async function photoIdFor(memoId, dataUrl){
  try{
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(memoId + '|' + dataUrl));
    return 'w' + Array.from(new Uint8Array(b)).slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
  }catch(e){ return uid(); }
}
async function syncFromWord(m, file){
  if(syncingFromWord.has(m.id)) return false;
  syncingFromWord.add(m.id);
  try{
    const fresh = await getDoc(doc(memosCol(), m.id));
    if(!fresh.exists()) return false;
    const cur = fresh.data();
    if(!(file.lastModified > syncedAt(cur) + WORD_EDIT_MARGIN)) return false;   // already brought in (maybe by another computer)
    const got = await readMemoDocx(file);
    const me = currentUser?.email || '';
    const next = { ...cur };
    ['topic', 'date', 'companyName', 'companyAddress', 'detail'].forEach(k => { if(got[k] !== undefined) next[k] = got[k]; });
    if(got.participantGroups && got.participantGroups.length){
      next.participantGroups = cleanGroups(got.participantGroups.map(g => ({ company: g.company, people: g.people.map(p => ({ ...splitPrefix(p.name), position: p.position })) })));
      next.participants = participantsText(next.participantGroups);
    }
    const old = await loadPhotos(m.id);
    let photos = old;
    const usedIds = new Set();
    if(Array.isArray(got.photos)){
      photos = [];
      for(const wp of got.photos){
        const same = old.find(p => p.dataUrl === wp.dataUrl && !usedIds.has(p.id));
        if(same){ usedIds.add(same.id); photos.push({ ...same, caption: wp.caption || same.caption || '', cx: wp.cx || 0, cy: wp.cy || 0 }); continue; }
        let dataUrl = wp.dataUrl;
        try{ const blob = await (await fetch(wp.dataUrl)).blob(); dataUrl = await resizeImageFile(new File([blob], 'word-picture', { type: blob.type }), 1280); }
        catch(e){ /* keep it as it is */ }
        const id = await photoIdFor(m.id, wp.dataUrl);
        usedIds.add(id);
        photos.push({ id, dataUrl, caption: wp.caption || '', cx: wp.cx || 0, cy: wp.cy || 0, createdBy: me, createdAt: Date.now() });
      }
    }
    Object.assign(next, { photoCount: photos.length, wordSyncedAt: file.lastModified, wordEditedAt: file.lastModified, wordSyncedBy: me, updatedBy: me, updatedAt: Date.now() });
    await setDoc(doc(memosCol(), m.id), next);
    for(const p of old) if(!photos.some(x => x.id === p.id)) await deleteDoc(doc(memoPhotosCol(), p.id));
    for(let i = 0; i < photos.length; i++){
      const p = photos[i];
      await setDoc(doc(memoPhotosCol(), p.id), { id: p.id, memoId: m.id, dataUrl: p.dataUrl, caption: p.caption || '', cx: p.cx || 0, cy: p.cy || 0, order: i, createdBy: p.createdBy || me, createdAt: p.createdAt || Date.now() });
    }
    logActivityEvent('updated', 'memo', `${next.topic || 'Memo'} (from its Word file)`);
    return true;
  }catch(e){
    console.error('Forge: bringing the Word file into the memo', e);
    return false;
  }finally{
    syncingFromWord.delete(m.id);
  }
}
async function markWordEdits(card){
  for(const tr of card.querySelectorAll('.memo-item')){
    const m = memos.find(x => x.id === tr.dataset.memoId);
    const info = await wordFileInfo(m, false);
    if(!tr.isConnected) continue;
    const cell = tr.querySelector('.memo-topic');   // the note sits under the topic
    if(info && info.edited && wordBehind(m)){   // changed in Forge and in Word: neither is overwritten
      cell?.querySelector('.memo-word-edited')?.remove();
      cell?.insertAdjacentHTML('beforeend', '<div class="memo-word-edited">Changed in Forge and in Word -- click Edit: Load from Word keeps the Word version, Save keeps the Forge version</div>');
      continue;
    }
    if(info && info.edited){
      if(cell && !cell.querySelector('.memo-word-edited')) cell.insertAdjacentHTML('beforeend', '<div class="memo-word-edited">Updating from the Word file…</div>');
      if(await syncFromWord(m, info.file)) continue;   // the list is drawn again with the new version
    }
    if(wordBehind(m)){   // saved in Forge without its Word file: this computer, having the folder, writes it
      const dir = await grantedMemoDir();
      if(dir && await writeWordFromForge(m, dir)) continue;
    }
    const at = info && info.edited ? info.file.lastModified : sharedWordEdit(m);
    cell?.querySelector('.memo-word-edited')?.remove();
    if(at && cell) cell.insertAdjacentHTML('beforeend', wordEditNote(at, !!info));
  }
}
// this computer cannot look into the Memo folder: say how to let it (so memos follow the Word files here too)
async function memoSyncNotice(){
  const n = document.getElementById('memoSyncNote');
  if(!n || !canPickFolder()) return;
  const dir = await loadMemoDir();
  let perm = 'granted';
  if(dir){ try{ perm = await dir.queryPermission({ mode: 'readwrite' }); }catch(e){ perm = 'denied'; } }
  if(dir && perm === 'granted'){ n.innerHTML = ''; return; }
  n.innerHTML = `<div class="memo-sync-note">${icon('alert-triangle', 14)} ${dir
    ? 'Forge needs your OK to look into the Memo folder, to keep the memos up to date with changes made in Word.'
    : 'Choose the Memo folder on this computer (the one OneDrive syncs), so Forge keeps the memos up to date with changes made in Word.'}
    <button type="button" class="btn btn-sm" data-role="memo-sync-allow">${dir ? 'Allow' : 'Choose folder'}</button></div>`;
  n.querySelector('[data-role="memo-sync-allow"]').addEventListener('click', async () => {
    try{ await memoDirReady(); }catch(e){ if(e.name !== 'AbortError') tell(e.message); }
    renderMemoList();
  });
}
// look again now and then while the list is open, and when Forge comes back to the front (OneDrive brings the edit in later)
// (every few seconds: it only reads the files' times on this computer -- Firestore is touched only when a file did change)
let rechecking = false;
async function recheckWordFiles(){
  if(rechecking || mainFeatureView !== 'memos' || editing || document.hidden) return;
  const card = document.getElementById('memoCard');
  if(!card || !card.querySelector('.memo-item')) return;
  rechecking = true;
  try{ await markWordEdits(card); }finally{ rechecking = false; }
}
setInterval(recheckWordFiles, 3000);
window.addEventListener('focus', recheckWordFiles);
document.addEventListener('visibilitychange', recheckWordFiles);
async function fileExists(dir, name){
  try{ await dir.getFileHandle(name); return true; }catch(e){ return false; }
}
function downloadBlob(blob, name){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ---------- the Memo folder on the web (OneDrive / SharePoint): open the folder, or a memo's file in Word ----------
   A web page cannot open a folder or file on the computer itself, but it can open the same OneDrive folder in the browser and
   hand a file's web address to Word ("ms-word:ofe|u|..."), which opens it for editing; OneDrive then syncs it back into the
   Memo folder. The link is shared with everyone (appSettings/memoFolder, set by the admin), or kept on this computer only. */
const WEB_FOLDER_KEY = 'forgeMemoWebFolder';
let sharedWebFolder = null;   // null = not read yet
async function memoWebFolder(){
  try{ const own = localStorage.getItem(WEB_FOLDER_KEY); if(own) return own; }catch(e){ /* storage blocked */ }
  if(sharedWebFolder === null){
    try{ const s = await getDoc(doc(appSettingsCol, 'memoFolder')); sharedWebFolder = (s.exists() && s.data().url) || ''; }
    catch(e){ sharedWebFolder = ''; }
  }
  return sharedWebFolder;
}
// the folder's place on the server ("/personal/x/Documents/.../Memo") from the link copied out of the browser's address bar
function parseWebFolder(link){
  let u;
  try{ u = new URL(String(link || '').trim()); }catch(e){ return null; }
  if(!/^https:$/.test(u.protocol) || /\/:[a-z]:\//i.test(u.pathname)) return null;   // "Copy link" share links cannot be followed
  let path = u.searchParams.get('id') || '';
  if(!path.startsWith('/')){
    path = decodeURIComponent(u.pathname);
    if(/\/_layouts\/|\/Forms\//i.test(path)) return null;
  }
  path = path.replace(/\/+$/, '');
  return path ? { origin: u.origin, path } : null;
}
const encodePath = p => p.split('/').map(encodeURIComponent).join('/');
function webFolderUrl(f){
  const m = /^(\/personal\/[^/]+)\//.exec(f.path);   // a personal OneDrive opens best through its own page
  return m ? `${f.origin}${encodePath(m[1])}/_layouts/15/onedrive.aspx?id=${encodeURIComponent(f.path)}` : f.origin + encodePath(f.path);
}
const wordAppUrl = (f, fileName) => `ms-word:ofe|u|${f.origin}${encodePath(f.path + '/' + fileName)}`;
async function askWebFolder(){
  const now = await memoWebFolder();
  const link = await askText('The link of the Memo folder on OneDrive / SharePoint (so Forge can open the folder, and memos in Word):\n\n'
    + '1. Open the Memo folder in OneDrive in the browser (or right-click the folder on the computer > View online)\n'
    + '2. Copy the address from the address bar and paste it here\n\n(Leave it empty to remove the link)', now || '', { title: 'Memo folder link', ok: 'Save' });
  if(link === null) return null;
  const v = link.trim();
  if(v && !parseWebFolder(v)){ tell('That link cannot be used -- please copy the address from the browser\'s address bar while the Memo folder is open (not a "Copy link" / share link).'); return null; }
  try{
    await setDoc(doc(appSettingsCol, 'memoFolder'), { url: v, updatedBy: currentUser?.email || '', updatedAt: Date.now() });
    sharedWebFolder = v;
    try{ localStorage.removeItem(WEB_FOLDER_KEY); }catch(e){ /* storage blocked */ }
  }catch(e){   // only the admin sets it for everyone: keep it on this computer
    try{ v ? localStorage.setItem(WEB_FOLDER_KEY, v) : localStorage.removeItem(WEB_FOLDER_KEY); }catch(e2){ /* storage blocked */ }
    tell('Saved on this computer only (the admin can set the link for everyone).');
  }
  return v;
}
async function openWebFolder(){
  let f = parseWebFolder(await memoWebFolder());
  if(!f){ const v = await askWebFolder(); f = v && parseWebFolder(v); if(!f) return; }
  window.open(webFolderUrl(f), '_blank', 'noopener');
}
async function openInWord(m){
  if(!m.fileName){ tell('This memo has no Word file yet -- click Edit, then Save, to make it.'); return; }
  let f = parseWebFolder(await memoWebFolder());
  if(!f){ const v = await askWebFolder(); f = v && parseWebFolder(v); if(!f) return; }
  window.location.href = wordAppUrl(f, m.fileName);   // Word opens the file from OneDrive for editing
}

/* ---------- page ---------- */
export function mountMemosView(){
  const main = document.getElementById('mainArea');
  main.classList.remove('main-wide', 'trials-a4-width');
  main.innerHTML = `
    <div class="card page-flat" id="memoCard"></div>
  `;
  editing = null;
  renderMemoList();
  playContentTransition(main);
}

async function folderLabel(){
  if(!canPickFolder()) return 'This browser downloads the Word file (open Forge in Chrome or Edge to save straight into the Memo folder)';
  const h = await loadMemoDir();
  return h ? `Word files are saved into the folder: <b>${escapeHtml(h.name)}</b> (remembered on this computer; if the browser asks, choose <b>Allow on every visit</b>)` : 'No folder chosen yet -- the first Save asks for the Memo folder';
}

// one row per memo, under its month (year first); the list arrives newest first
function memoListHtml(list){
  const months = new Map();
  for(const m of list){
    const key = (m.date || '').slice(0, 7);
    if(!months.has(key)) months.set(key, []);
    months.get(key).push(m);
  }
  const monthDate = key => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1);
  const monthName = (key, style) => key ? monthDate(key).toLocaleDateString('en-US', { month: style }) : '';
  return [...months].map(([key, rows]) => `
    <h2 class="memo-month">${key ? `${key.slice(0, 4)} ${monthName(key, 'long')}` : 'No date'} <span>${rows.length}</span></h2>
    ${rows.map(m => `
      <div class="memo-item" data-memo-id="${escapeHtml(m.id)}">
        <span class="memo-date" title="${escapeHtml(formatDateShort(m.date))}"><b>${key ? +m.date.slice(8, 10) : '–'}</b><span>${monthName(key, 'short')}</span></span>
        <div class="memo-topic">
          <a href="#" class="memo-link" data-role="memo-open">${escapeHtml(m.topic || 'Untitled memo')}</a>
          <div class="memo-sub">${[m.companyName, m.author].filter(Boolean).map(escapeHtml).join(' · ')}</div>
          ${sharedWordEdit(m) ? wordEditNote(sharedWordEdit(m), false) : ''}
        </div>
        <div class="memo-row-actions">
          <button class="btn btn-sm" data-role="memo-preview-row" title="See the memo as it is saved, laid out like the Word file">${icon('eye', 14)} Preview</button>
          ${m.fileName ? `<button class="btn btn-sm" data-role="memo-word" title="Open ${escapeHtml(m.fileName)} in Word to edit it (from OneDrive)">${icon('file-text', 14)} Word</button>` : '<span class="memo-btn-gap" aria-hidden="true"></span>'}
          <button class="btn btn-sm" data-role="memo-open">${icon('pencil', 14)} Edit</button>
        </div>
      </div>`).join('')}`).join('');
}

function renderMemoList(){
  const card = document.getElementById('memoCard');
  if(!card) return;
  const q = memoSearch.trim().toLowerCase();
  const list = memos
    .filter(m => !q || [m.topic, m.companyName, m.companyAddress, m.participants, m.author, m.detail, m.fileName, memoDateText(m.date), formatDateShort(m.date)].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  card.innerHTML = `
    <div class="memo-toolbar page-bar">
      <h1 class="page-title">Memo${memosLoaded ? `<span class="memo-count">${list.length}</span>` : ''}</h1>
      <input type="search" class="memo-search" id="memoSearch" aria-label="Search memos" placeholder="Search memos (topic, company, participants, detail…)" value="${escapeHtml(memoSearch)}" autocomplete="off">
      <button type="button" class="btn btn-sm memo-tool-btn memo-tool-open" data-role="memo-web-open" title="Open the Memo folder on OneDrive in a new tab">${icon('folder', 14)} Open folder</button>
      <div class="ssub-more">
        <button type="button" class="btn" data-role="more" aria-label="More" aria-haspopup="menu" aria-expanded="false" title="More">${icon('ellipsis', 18)}</button>
        <div class="ssub-more-menu" role="menu" hidden>
          <button type="button" role="menuitem" class="memo-menu-open" data-role="memo-web-open">${icon('folder', 15)} Open folder</button>
          <button type="button" role="menuitem" data-role="memo-folder-settings" title="Where the Word files are saved, and the folder's link on OneDrive">${icon('sliders-horizontal', 15)} ${folderPanelOpen ? 'Hide folder settings' : 'Folder settings'}</button>
        </div>
      </div>
      <button class="btn btn-primary btn-sm page-new" data-role="memo-new">${icon('plus', 14)} <span class="page-new-long">New Memo</span><span class="page-new-short">New</span></button>
    </div>
    <div id="memoSyncNote"></div>
    ${folderPanelOpen ? `<div class="memo-folder-panel">
      <div class="memo-folder-row">
        <div><b>Memo folder</b> (saving and loading the Word files)
          <div class="memo-folder-note" id="memoFolderNote"></div>
          <div class="memo-folder-note"><span id="memoWebNote"></span> · <a href="#" data-role="memo-web-link">change link</a></div>
        </div>
        <button type="button" class="btn btn-sm" data-role="memo-folder">Change</button>
      </div>
    </div>` : ''}
    ${!memosLoaded ? '<div class="overview-empty">Loading memos…</div>' : (list.length ? memoListHtml(list) : `<div class="overview-empty">${q ? 'No memos match the search' : 'No memos yet -- click "+ New Memo" to write the first one'}</div>`)}
  `;
  folderLabel().then(t => { const n = document.getElementById('memoFolderNote'); if(n) n.innerHTML = t; });
  memoSyncNotice();
  loadMemoDir().then(h => { const b = card.querySelector('[data-role="memo-folder"]'); if(b && !h) b.textContent = 'Choose'; });
  memoWebFolder().then(v => {
    const n = document.getElementById('memoWebNote');
    const f = parseWebFolder(v);
    if(n) n.innerHTML = f ? `On OneDrive: <b>${escapeHtml(f.path.split('/').pop())}</b> (${escapeHtml(f.origin.replace(/^https:\/\//, ''))}) -- for Open folder and the Word buttons` : 'Not linked to OneDrive yet (Open folder and the Word buttons need it)';
  });
  card.querySelector('[data-role="memo-new"]').addEventListener('click', () => openMemoForm(null));
  card.querySelectorAll('[data-role="memo-web-open"]').forEach(b => b.addEventListener('click', () => openWebFolder()));
  wireMoreMenu(card);
  card.querySelector('[data-role="memo-folder-settings"]').addEventListener('click', () => { folderPanelOpen = !folderPanelOpen; renderMemoList(); });
  card.querySelector('[data-role="memo-web-link"]')?.addEventListener('click', async e => { e.preventDefault(); if(await askWebFolder() !== null) renderMemoList(); });
  // one Change: the folder on this computer, then its OneDrive link only when none is set or it names another folder
  card.querySelector('[data-role="memo-folder"]')?.addEventListener('click', async () => {
    try{
      let name = '';
      if(canPickFolder()) name = (await pickMemoDir()).name;
      const f = parseWebFolder(await memoWebFolder());
      if(!f || (name && f.path.split('/').pop() !== name)) await askWebFolder();
      renderMemoList();
    }catch(e){ if(e.name !== 'AbortError') tell(e.message); }
  });
  const search = card.querySelector('#memoSearch');
  let timer = null;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      memoSearch = search.value;
      renderMemoList();
      const again = document.getElementById('memoSearch');
      if(again){ again.focus(); const n = again.value.length; try{ again.setSelectionRange(n, n); }catch(e){ /* not a text box */ } }
    }, 200);
  });
  card.querySelectorAll('.memo-item').forEach(tr => {
    const m = memos.find(x => x.id === tr.dataset.memoId);
    tr.querySelectorAll('[data-role="memo-open"]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); openMemoForm(m); }));
    tr.querySelector('[data-role="memo-word"]')?.addEventListener('click', () => openInWord(m));
    tr.querySelector('[data-role="memo-preview-row"]').addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try{ showMemoPreview(m, await loadPhotos(m.id), 'Preview of the saved memo'); }
      catch(err){ tell('Could not show the preview: ' + (err.message || err)); }
      finally{ btn.disabled = false; }
    });
  });
  markWordEdits(card);
}

// the locations of a company in Reference Lists > Company Directory: [{ label, address }]
function companyLocations(name){
  const c = metaLists.customers.find(x => metaItemName(x) === String(name || '').trim());
  if(!c) return [];
  return (c.locations || []).map((loc, i) => {
    const address = ((c.locationAddresses || [])[i] || '').trim();
    return { label: [loc, address].filter(Boolean).join(' — '), address: address || loc };
  }).filter(l => l.label);
}
function locationOptionsHtml(name, current){
  const locs = companyLocations(name);
  return `<option value="">— Choose a location of ${escapeHtml(name || 'the company')} (${locs.length}) —</option>`
    + locs.map((l, i) => `<option value="${i}"${l.address === current ? ' selected' : ''}>${escapeHtml(l.label)}</option>`).join('');
}

// Participants: one group per company -- the company (from the Company Directory) and its people, ticked from the Contact Directory
// people of that company or typed in -- shown in the Word file like the memos written by hand (company underlined, then 1. Name – Position).
function contactsOf(company){
  const c = String(company || '').trim().toLowerCase();
  if(!c) return [];
  return (metaLists.salesReps || []).filter(x => String(x.company || '').trim().toLowerCase() === c)
    .map(x => {
      // the full name when the Contact Directory has it (First Last (Nickname)), otherwise the name it is listed under
      const full = [x.firstName, x.lastName].filter(s => String(s || '').trim()).join(' ');
      return { prefix: x.prefix || '', name: full ? full + (x.nickname ? ` (${x.nickname})` : '') : metaItemName(x), position: [x.jobTitle, x.department].map(s => String(s || '').trim()).filter(Boolean).join(', ') };   // position + department
    });
}
// the Title (Mr. / Ms. ...) is kept apart from the name; a name typed with its Title in front is split
const MEMO_PREFIXES = ['Mr.', 'Ms.', 'Mrs.', 'Dr.'];
function splitPrefix(name){
  const m = /^(Mr|Ms|Mrs|Dr)\.?\s+(.*)$/i.exec(String(name || '').trim());
  if(!m) return { prefix: '', name: String(name || '').trim() };
  const prefix = MEMO_PREFIXES.find(x => x.toLowerCase() === m[1].toLowerCase() + '.');
  return { prefix, name: m[2].trim() };
}
const personText = p => [p.prefix, p.name].filter(Boolean).join(' ');
const contactOfPerson = (contacts, p) => contacts.find(c => c.name.toLowerCase() === String(p.name || '').trim().toLowerCase());
const withPrefix = p => p.prefix !== undefined ? { ...p } : { ...p, ...splitPrefix(p.name) };
// a memo saved before the groups existed: its Participants text read back into groups (a numbered line = a person)
function groupsFromText(text){
  const groups = [];
  String(text || '').replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean).forEach(line => {
    const m = /^\d+[.)]\s*(.*)$/.exec(line);
    if(m){
      if(!groups.length) groups.push({ company: '', people: [] });
      const [name, ...rest] = m[1].split(/\s+[–-]\s+/);
      groups[groups.length - 1].people.push({ ...splitPrefix(name), position: rest.join(' - ').trim() });
    }else groups.push({ company: line, people: [] });
  });
  return groups;
}
export function participantsText(groups){
  return (groups || []).map(g => [g.company, ...g.people.map((p, i) => `${i + 1}. ${personText(p)}${p.position ? ' – ' + p.position : ''}`)].filter(Boolean).join('\n')).join('\n');
}
function cleanGroups(groups){
  return (groups || []).map(g => ({ company: String(g.company || '').trim(), people: (g.people || []).map(p => ({ prefix: String(p.prefix || '').trim(), name: String(p.name || '').trim(), position: String(p.position || '').trim() })).filter(p => p.name) }))
    .filter(g => g.company || g.people.length);
}
function participantsHtml(){
  const groups = editing.participantGroups;
  return `<div class="memo-pgroups">${groups.map((g, gi) => {
    const contacts = contactsOf(g.company);
    return `
      <div class="memo-pgroup" data-gi="${gi}">
        <div class="memo-pgroup-head">
          <input type="text" class="memo-pcompany" list="customerDatalist" autocomplete="off" placeholder="Company (pick from Companies or type)" value="${escapeHtml(g.company)}">
          <button type="button" class="btn btn-sm" data-role="memo-gdel" title="Remove this company and its people">Remove</button>
        </div>
        ${g.company && !contacts.length ? '<div class="memo-file-meta">No people of this company in Contacts yet -- type them below</div>' : ''}
        <datalist id="memoContacts-${gi}">${contacts.map(c => `<option value="${escapeHtml(personText(c))}"></option>`).join('')}</datalist>
        <ol class="memo-people">${g.people.map((p, pi) => `
          <li data-pi="${pi}">
            <input type="text" class="memo-pname" list="memoContacts-${gi}" autocomplete="off" placeholder="${contacts.length ? 'Name -- pick from the list or type' : 'Name (e.g. Mr. …)'}" value="${escapeHtml(personText(p))}">
            ${(() => { const c = contactOfPerson(contacts, p); return c && c.position
              ? `<input type="text" class="memo-ppos memo-ppos-linked" value="${escapeHtml(c.position)}" readonly title="Position from Contacts">`
              : `<input type="text" class="memo-ppos" autocomplete="off" placeholder="Position" value="${escapeHtml(p.position)}">`; })()}
            <button type="button" class="proj-extra-thumb-x memo-pdel" data-role="memo-pdel" title="Remove">&times;</button>
          </li>`).join('')}</ol>
        <button type="button" class="btn btn-sm" data-role="memo-padd">+ Add person</button>
      </div>`;
  }).join('')}</div>
  <button type="button" class="btn btn-sm" data-role="memo-gadd">+ Add company</button>`;
}
// The memo form holds no login: tell the browser and password-manager extensions (1Password, LastPass, Bitwarden,
// Dashlane, Proton Pass, Keeper...) not to offer or fill saved logins / emails into its boxes.
function noAutofill(root){
  root.querySelectorAll('input:not([type=file]):not([type=checkbox]), textarea').forEach(el => {
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('data-1p-ignore', '');
    el.setAttribute('data-lpignore', 'true');
    el.setAttribute('data-bwignore', 'true');
    el.setAttribute('data-form-type', 'other');
    el.setAttribute('data-protonpass-ignore', 'true');
    el.setAttribute('data-keeper-ignore', 'true');
  });
}
function wireParticipants(card){
  const box = card.querySelector('#memoParticipants');
  noAutofill(card);   // runs on every repaint of the participants too
  const repaint = focusSel => {
    box.innerHTML = participantsHtml();
    wireParticipants(card);
    if(focusSel){ const el = box.querySelector(focusSel); if(el) el.focus(); }
  };
  box.querySelectorAll('.memo-pgroup').forEach(gEl => {
    const g = editing.participantGroups[+gEl.dataset.gi];
    const comp = gEl.querySelector('.memo-pcompany');
    comp.addEventListener('input', () => { g.company = comp.value; });
    comp.addEventListener('change', () => {   // a company picked brings one empty person row to pick from its contacts
      g.company = comp.value.trim();
      if(g.company && !g.people.length) g.people.push({ prefix: '', name: '', position: '' });
      repaint(`.memo-pgroup[data-gi="${gEl.dataset.gi}"] li:last-child .memo-pname`);
    });
    gEl.querySelector('[data-role="memo-gdel"]').addEventListener('click', () => {
      editing.participantGroups.splice(+gEl.dataset.gi, 1);
      if(!editing.participantGroups.length) editing.participantGroups.push({ company: '', people: [] });
      repaint();
    });
    const contacts = contactsOf(g.company);
    gEl.querySelectorAll('.memo-pcontact input').forEach(cb => cb.addEventListener('change', () => {
      const c = contacts[+cb.dataset.ci];
      if(cb.checked){ if(!g.people.some(p => p.name === c.name)) g.people.push({ prefix: c.prefix, name: c.name, position: c.position }); }
      else g.people = g.people.filter(p => p.name !== c.name);
      repaint();
    }));
    gEl.querySelectorAll('.memo-people li').forEach(li => {
      const p = g.people[+li.dataset.pi];
      const nameEl = li.querySelector('.memo-pname'), posEl = li.querySelector('.memo-ppos');
      // one box for Title + name ("Mr. Sakda Chowphakhon (Pop)"); kept apart in the memo as prefix / name
      nameEl.addEventListener('input', () => { Object.assign(p, splitPrefix(nameEl.value)); });
      nameEl.addEventListener('change', () => {   // a person of the company's contacts brings their Title and position
        const c = contactOfPerson(contacts, splitPrefix(nameEl.value));
        if(c){ p.prefix = c.prefix || p.prefix; p.name = c.name; p.position = c.position || p.position; repaint(); }
      });
      posEl.addEventListener('input', () => { p.position = posEl.value; });
      li.querySelector('[data-role="memo-pdel"]').addEventListener('click', () => { g.people.splice(+li.dataset.pi, 1); repaint(); });
    });
    gEl.querySelector('[data-role="memo-padd"]').addEventListener('click', () => {
      g.people.push({ prefix: '', name: '', position: '' });
      repaint(`.memo-pgroup[data-gi="${gEl.dataset.gi}"] li:last-child .memo-pname`);
    });
  });
  box.querySelector('[data-role="memo-gadd"]').addEventListener('click', () => {
    editing.participantGroups.push({ company: '', people: [] });
    repaint(`.memo-pgroup:last-child .memo-pcompany`);
  });
}

async function loadPhotos(memoId){
  const snap = await getDocs(query(memoPhotosCol(), where('memoId', '==', memoId)));
  return snap.docs.map(d => d.data()).sort((a, b) => (a.order || 0) - (b.order || 0));
}

async function openMemoForm(m){
  editingBaseUpdatedAt = m ? (m.updatedAt || 0) : 0;
  const wordCheck = m ? wordFileInfo(m, true) : null;   // started at once, while the click still lets the browser ask for the folder
  wordLoadedAt = 0;
  editing = m ? { ...m } : {
    id: uid(), topic: '', date: bangkokTodayStr(), author: (() => { try{ return localStorage.getItem(AUTHOR_KEY) || ''; }catch(e){ return ''; } })(),
    companyName: '', companyAddress: '', participants: '', detail: '', fileName: '', createdBy: currentUser?.email || '', createdAt: Date.now()
  };
  if(!Array.isArray(editing.participantGroups) || !editing.participantGroups.length){
    editing.participantGroups = groupsFromText(editing.participants);
    if(!editing.participantGroups.length) editing.participantGroups = [{ company: '', people: [] }];
  }else editing.participantGroups = editing.participantGroups.map(g => ({ company: g.company || '', people: (g.people || []).map(withPrefix) }));
  editing.participantGroups.forEach(g => {
    const contacts = contactsOf(g.company);
    g.people.forEach(p => { const c = contactOfPerson(contacts, p); if(c){ p.prefix = c.prefix || p.prefix; p.position = c.position || p.position; } });
    if(g.company && !g.people.length) g.people.push({ prefix: '', name: '', position: '' });   // a box ready to pick the first person
  });   // a box ready to pick the first person
  editingPhotos = [];
  removedPhotoIds = [];
  memoBase = memoText(editing);
  renderMemoForm(true);
  if(m){
    try{ editingPhotos = (await loadPhotos(m.id)).map(p => ({ ...p, isNew: false, savedCaption: p.caption || '' })); }
    catch(e){ console.error('Forge: memo photos', e); }
    renderMemoForm(false);
    const info = await wordCheck;
    if(info && info.edited && editing && editing.id === m.id
      && await askConfirm(`The Word file "${m.fileName}" was changed in Word on ${fmtTime(info.file.lastModified)}, after Forge last saved it.\n\nBring those changes into this form?\n(Topic, date, company, participants, detail and photos. Nothing is saved until you click Save.)`, { title: 'Bring in the Word changes?', ok: 'Bring in' })){
      if(editing && editing.id === m.id) await bringInWordFile(info.file);
    }else if(!info && sharedWordEdit(m) && editing && editing.id === m.id){
      tell(`The Word file "${m.fileName}" was changed in Word on ${fmtTime(sharedWordEdit(m))}, after Forge last saved it.\n\n`
        + (canPickFolder()
          ? 'To bring those changes in, click Load from Word (top right) and choose the Memo folder that OneDrive syncs on this computer (where OneDrive keeps it). Forge remembers it after that.'
          : 'To bring those changes in, open Forge in Chrome or Edge on a computer that has the Memo folder (OneDrive).'));
    }
  }
}
// the Word file's topic, date, company, participants, detail and pictures into the form (saved only with Save)
async function bringInWordFile(file){
  try{
    const got = await readMemoDocx(file);
    ['topic', 'date', 'companyName', 'companyAddress', 'detail'].forEach(k => { if(got[k] !== undefined) editing[k] = got[k]; });
    if(got.participantGroups && got.participantGroups.length){
      editing.participantGroups = got.participantGroups.map(g => ({ company: g.company, people: g.people.map(p => ({ ...splitPrefix(p.name), position: p.position })) }));
    }
    let added = 0, removed = 0;
    if(Array.isArray(got.photos)){
      // the pictures in the Word file become the memo's photos: ones Forge already has stay (caption updated), new ones are
      // made smaller like an upload, and Forge photos no longer in the file are taken off
      const kept = [];
      for(const wp of got.photos){
        const same = editingPhotos.find(p => p.dataUrl === wp.dataUrl && !kept.includes(p));
        if(same){ if(wp.caption) same.caption = wp.caption; if(wp.cx) { same.cx = wp.cx; same.cy = wp.cy; } kept.push(same); continue; }
        let dataUrl = wp.dataUrl;
        try{ const blob = await (await fetch(wp.dataUrl)).blob(); dataUrl = await resizeImageFile(new File([blob], 'word-picture', { type: blob.type }), 1280); }
        catch(e){ /* keep it as it is */ }
        kept.push({ id: uid(), dataUrl, caption: wp.caption || '', cx: wp.cx || 0, cy: wp.cy || 0, isNew: true });
        added++;
      }
      editingPhotos.filter(p => !kept.includes(p)).forEach(p => { removed++; if(!p.isNew) removedPhotoIds.push(p.id); });
      editingPhotos = kept;
    }
    wordLoadedAt = file.lastModified;
    renderMemoForm(false);
    tell(`The Word file is in the form${added || removed ? ` (photos: ${added} added from Word${removed ? `, ${removed} no longer in the file taken off` : ''})` : ''}.\n\nCheck it, then click Save. A picture inside the text shows in the Detail as [Photo 1], [Photo 2]... where it was.`);
  }catch(e){
    console.error('Forge: reading the memo Word file', e);
    tell('Could not read the Word file: ' + (e.message || e));
  }
}
async function loadFromWordClick(){
  readForm();
  // no Memo folder chosen on this computer yet: ask for it now (still part of the click)
  if(canPickFolder() && !(await loadMemoDir())){
    try{ await pickMemoDir(); }catch(e){ if(e.name !== 'AbortError') tell(e.message); return; }
  }
  const info = await wordFileInfo(editing, true);
  if(!info){ tell(`Forge could not open "${editing.fileName}" in the Memo folder${canPickFolder() ? '' : ' (this needs Chrome or Edge)'}.`); return; }
  if(!await askConfirm(`Bring "${editing.fileName}" (saved ${fmtTime(info.file.lastModified)}) into this form?\n\nWhat is in the form now is replaced by the Word file: topic, date, company, participants, detail and photos. Nothing is saved until you click Save.`, { title: 'Replace the form with the Word file?', ok: 'Replace', danger: true })) return;
  await bringInWordFile(info.file);
}

// the memo as it stands in the form (nothing saved), laid out like the Word file in a full-screen view
async function openMemoPreview(){
  readForm();
  const groups = cleanGroups(editing.participantGroups);
  showMemoPreview({ ...editing, participantGroups: groups, participants: participantsText(groups) }, editingPhotos, 'Preview -- not saved yet; the Word file is made when you save');
}
async function showMemoPreview(memo, photos, note){
  const html = await memoPreviewHtml(memo, photos);
  const ov = document.createElement('div');
  ov.className = 'memo-preview-overlay';
  ov.innerHTML = `<div class="memo-preview-bar"><span>${escapeHtml(note)}</span><button type="button" class="btn btn-sm" data-role="zoom" hidden>Enlarge</button><button type="button" class="btn btn-sm" data-role="close">${icon('x', 14)} Close</button></div>${html}`;
  let stopZoom = () => {};
  const close = () => { stopZoom(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if(e.key === 'Escape') close(); };
  ov.querySelector('[data-role="close"]').addEventListener('click', close);
  ov.addEventListener('click', e => { if(e.target === ov) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
  const paper = ov.querySelector('.mp-doc');
  await paginateMemoPreview(paper);
  if(ov.isConnected) stopZoom = paperZoom({ scroller: ov, sheet: paper, button: ov.querySelector('[data-role="zoom"]'), paper: 816, large: 1 });
}

function readForm(){
  const card = document.getElementById('memoCard');
  card.querySelectorAll('[data-memo-field]').forEach(el => { editing[el.dataset.memoField] = el.value; });
  card.querySelectorAll('.memo-photo-caption').forEach(el => { const p = editingPhotos.find(x => x.id === el.dataset.photoId); if(p) p.caption = el.value.trim(); });
}

const memoText = m => JSON.stringify([m.topic, m.date, m.author, m.companyName, m.companyAddress, m.detail, cleanGroups(m.participantGroups)]);
// is a memo form on screen with something in it that has not been saved?
export function memoHasUnsavedChanges(){
  if(!editing || !document.querySelector('#memoCard [data-role="memo-save"]')) return false;
  readForm();
  return memoText(editing) !== memoBase || !!removedPhotoIds.length || editingPhotos.some(p => p.isNew || (p.caption || '') !== (p.savedCaption || ''));
}
// asks before a changed form is thrown away; true = it was closed (or there was nothing to lose)
export async function leaveMemoForm(){
  if(memoHasUnsavedChanges()){
    if(!await askConfirm('This memo has changes that are not saved.', { title: 'Leave without saving?', ok: 'Discard changes', cancel: 'Keep editing', danger: true })) return false;
  }
  editing = null;
  renderMemoList();
  return true;
}
// closing or reloading the tab would lose them too
window.addEventListener('beforeunload', e => {
  if(!memoHasUnsavedChanges()) return;
  e.preventDefault();
  e.returnValue = '';
});

function renderMemoForm(loadingPhotos){
  const card = document.getElementById('memoCard');
  if(!card || !editing) return;
  const f = (label, field, type, ph) => `<div class="field"><label>${label}</label><input type="${type || 'text'}" data-memo-field="${field}" autocomplete="off" value="${escapeHtml(editing[field] || '')}" ${ph ? `placeholder="${escapeHtml(ph)}"` : ''} ${field === 'companyName' ? 'list="customerDatalist"' : ''}></div>`;
  const area = (label, field, rows, ph, hint) => `<div class="field"><label>${label}</label>${hint ? `<div class="field-hint" style="margin:0 0 6px;">${hint}</div>` : ''}<textarea data-memo-field="${field}" rows="${rows}" ${ph ? `placeholder="${escapeHtml(ph)}"` : ''}>${escapeHtml(editing[field] || '')}</textarea></div>`;
  card.innerHTML = `
    <div class="memo-form-head">
      <div class="memo-form-head"><div class="memo-form-title">${memos.some(x => x.id === editing.id) ? 'Edit Memo' : 'New Memo'}</div><div class="memo-form-tools">${editing.fileName && canPickFolder() ? `<button type="button" class="btn btn-sm" data-role="memo-load-word" title="Bring the Word file's text and pictures into this form (after editing it in Word)">${icon('download', 14)} Load from Word</button>` : ''}<button type="button" class="btn btn-sm" data-role="memo-preview" title="See the memo as it will look in the Word file">${icon('eye', 14)} Preview</button></div></div>
      <div class="memo-form-file">Word file: <b>${escapeHtml(memoFileName(editing))}</b></div>
    </div>
    <div class="memo-grid">
      <div style="grid-column:span 2;">${f('Topic *', 'topic', 'text', 'e.g. Factory visit with KF108 to explore new products')}</div>
      ${f('Date', 'date', 'date')}
      ${f('By (name for the file, e.g. BAZZ)', 'author', 'text', 'e.g. BAZZ')}
      <div style="grid-column:span 2;">${f('Company Name', 'companyName', 'text', 'e.g. Prosper Foods Industry, Ltd.')}</div>
      <div style="grid-column:span 2;">
        <div class="field"><label>Address</label>
          <select class="memo-loc-select" data-role="memo-loc" style="${companyLocations(editing.companyName).length > 1 ? '' : 'display:none;'}">${locationOptionsHtml(editing.companyName, editing.companyAddress)}</select>
          <textarea data-memo-field="companyAddress" rows="2" placeholder="Company address (filled from Companies when the company has one)">${escapeHtml(editing.companyAddress || '')}</textarea>
        </div>
      </div>
      <div style="grid-column:span 4;" class="field"><label>Participants</label><div id="memoParticipants">${participantsHtml()}</div></div>
      <div style="grid-column:span 4;">${area('Detail', 'detail', 16, '# Purpose of the Visit\nTo tour the factory...\n\n# Visit Details\n- Diced mango in plain water\n  - a sub-point\n1. First step\n2. Second step\n**Bold words** are bold', 'In the Word file: a line starting with <b># </b> is a heading, <b>- </b> a bullet (2 spaces before it = a sub-bullet), <b>1. </b> a numbered list, <b>**words**</b> are bold, and <b>[Photo 1]</b> on its own line places photo 1 there.')}
      </div>
    </div>
    <div class="field" style="margin-top:6px;">
      <label>Photos (optional) -- two per row at the end of the Word file, or put <b>[Photo 1]</b> on a line of its own in the Detail to place photo 1 there</label>
      <label class="btn btn-sm">+ Add photos<input type="file" accept="image/*" multiple hidden data-role="memo-photo-input"></label>
      <div class="memo-photos">${loadingPhotos && memos.some(x => x.id === editing.id) ? '<span class="memo-file-meta">Loading photos…</span>' : editingPhotos.map(p => `
        <div class="memo-photo">
          <span class="memo-photo-no">Photo ${editingPhotos.indexOf(p) + 1}</span>
          <img src="${escapeHtml(p.dataUrl)}" alt="">
          <button type="button" class="proj-extra-thumb-x" data-role="memo-photo-remove" data-photo-id="${escapeHtml(p.id)}" title="Remove this photo">&times;</button>
          <input type="text" class="memo-photo-caption" data-photo-id="${escapeHtml(p.id)}" value="${escapeHtml(p.caption || '')}" placeholder="Caption">
        </div>`).join('')}</div>
    </div>
    <div class="memo-actions">
      <button type="button" class="btn btn-sm" data-role="memo-cancel">Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" data-role="memo-save" title="Saves the memo in Forge and updates its Word file">${icon('save', 14)} Save</button>
      <span class="memo-folder-note" id="memoFolderNote"></span>
      ${memos.some(x => x.id === editing.id) ? `<button type="button" class="btn btn-sm btn-danger" data-role="memo-delete" style="margin-left:auto;">${icon('x', 14)} Delete</button>` : ''}
    </div>
  `;
  folderLabel().then(t => { const n = document.getElementById('memoFolderNote'); if(n) n.innerHTML = t; });
  card.querySelectorAll('[data-memo-field]').forEach(el => el.addEventListener('input', () => {
    editing[el.dataset.memoField] = el.value;
    const fn = card.querySelector('.memo-form-file b');
    if(fn) fn.textContent = memoFileName(editing);
  }));
  wireParticipants(card);
  // Company Name from the Company Directory: one location fills the Address; several show a list to pick from
  const locSel = card.querySelector('[data-role="memo-loc"]');
  const addrBox = card.querySelector('[data-memo-field="companyAddress"]');
  card.querySelector('[data-memo-field="companyName"]').addEventListener('change', e => {
    const locs = companyLocations(e.target.value);
    locSel.innerHTML = locationOptionsHtml(e.target.value, '');
    locSel.style.display = locs.length > 1 ? '' : 'none';
    if(locs.length === 1){ addrBox.value = locs[0].address; editing.companyAddress = locs[0].address; }
    else if(locs.length > 1){ locSel.focus(); }
  });
  locSel.addEventListener('change', () => {
    const l = companyLocations(editing.companyName)[+locSel.value];
    if(!l) return;
    addrBox.value = l.address;
    editing.companyAddress = l.address;
  });
  card.querySelector('[data-role="memo-photo-input"]').addEventListener('change', async e => {
    readForm();
    for(const file of [...e.target.files]){
      try{ editingPhotos.push({ id: uid(), dataUrl: await resizeImageFile(file, 1280), caption: '', isNew: true }); }
      catch(err){ tell(err.message || 'Could not read that image file'); }
    }
    renderMemoForm(false);
  });
  card.querySelectorAll('[data-role="memo-photo-remove"]').forEach(b => b.addEventListener('click', () => {
    readForm();
    const p = editingPhotos.find(x => x.id === b.dataset.photoId);
    if(p && !p.isNew) removedPhotoIds.push(p.id);
    const k = editingPhotos.indexOf(p) + 1;
    editingPhotos = editingPhotos.filter(x => x.id !== b.dataset.photoId);
    if(k > 0) editing.detail = String(editing.detail || '').split('\n').flatMap(l => {
      const m = /^(\s*)\[photo\s*(\d+)\]\s*$/i.exec(l);
      if(!m) return [l];
      const n = +m[2];
      return n === k ? [] : [`${m[1]}[Photo ${n > k ? n - 1 : n}]`];
    }).join('\n');
    renderMemoForm(false);
  }));
  card.querySelector('[data-role="memo-cancel"]').addEventListener('click', leaveMemoForm);
  card.querySelector('[data-role="memo-preview"]').addEventListener('click', openMemoPreview);
  card.querySelector('[data-role="memo-load-word"]')?.addEventListener('click', loadFromWordClick);
  // Delete sits in the Edit form only (the list shows just Edit and Word)
  card.querySelector('[data-role="memo-delete"]')?.addEventListener('click', () => deleteMemo(memos.find(x => x.id === editing.id), () => { editing = null; renderMemoList(); }));
  card.querySelector('[data-role="memo-save"]').addEventListener('click', e => saveMemo(true, e.currentTarget));
}

async function saveMemo(withFile, btn){
  readForm();
  const m = editing;
  if(!m.topic.trim()){ tell('Please fill in the Topic first'); return; }
  // somebody else saved this memo (in Forge, or by bringing in their Word edits) while the form was open: do not silently replace it
  const live = memos.find(x => x.id === m.id);
  if(live && editingBaseUpdatedAt && (live.updatedAt || 0) > editingBaseUpdatedAt
    && !await askConfirm(`This memo was changed${live.updatedBy ? ' by ' + live.updatedBy : ''} on ${fmtTime(live.updatedAt)}, after you opened it.

Save anyway? What is in this form will replace their changes.

(Cancel, then close the form and open the memo again to see theirs.)`, { title: 'Save over newer changes?', ok: 'Save anyway', danger: true })) return;
  btn.disabled = true;
  try{
    // ask for the folder first, while the click still counts as the person's own action (the browser requires that)
    let dir = null;
    if(withFile && canPickFolder()){
      try{ dir = await memoDirReady(); }
      catch(e){ console.warn('Forge: no access to the Memo folder at Save', e); }   // saved in Forge anyway; the Word file follows (below)
    }
    try{ if(m.author) localStorage.setItem(AUTHOR_KEY, m.author.trim()); }catch(e){ /* storage blocked */ }
    const isNew = !memos.some(x => x.id === m.id);
    const record = {
      id: m.id, topic: m.topic.trim(), date: m.date || '', author: (m.author || '').trim(),
      companyName: (m.companyName || '').trim(), companyAddress: (m.companyAddress || '').trim(),
      participantGroups: cleanGroups(m.participantGroups), participants: participantsText(cleanGroups(m.participantGroups)), detail: m.detail || '',
      photoCount: editingPhotos.length,
      fileName: m.fileName || '', fileFolder: m.fileFolder || '', fileSavedAt: m.fileSavedAt || 0, fileSavedBy: m.fileSavedBy || '',
      wordSyncedAt: Math.max(m.wordSyncedAt || 0, wordLoadedAt || 0), wordEditedAt: m.wordEditedAt || 0,
      wordStale: true,   // the Word file is behind until it has been written (cleared by saveWordFile / writeWordFromForge)
      createdBy: m.createdBy || currentUser?.email || '', createdAt: m.createdAt || Date.now(),
      updatedBy: currentUser?.email || '', updatedAt: Date.now()
    };
    await setDoc(doc(memosCol(), record.id), record);
    for(const id of removedPhotoIds) await deleteDoc(doc(memoPhotosCol(), id));
    for(let i = 0; i < editingPhotos.length; i++){
      const p = editingPhotos[i];
      await setDoc(doc(memoPhotosCol(), p.id), { id: p.id, memoId: record.id, dataUrl: p.dataUrl, caption: p.caption || '', cx: p.cx || 0, cy: p.cy || 0, order: i, createdBy: p.createdBy || currentUser?.email || '', createdAt: p.createdAt || Date.now() });
    }
    removedPhotoIds = [];
    editingPhotos.forEach(p => { p.isNew = false; });
    logActivityEvent(isNew ? 'created' : 'updated', 'memo', record.topic);
    if(dir) await saveWordFile(record, editingPhotos, null, dir);
    const fileBehind = !dir;
    editing = null;
    renderMemoList();
    if(fileBehind) tell('The memo is saved in Forge.\n\nIts Word file is updated automatically by a computer that has the Memo folder (this one does not -- Folder settings > Change).');
  }catch(err){
    console.error('Forge: save memo', err);
    tell('Could not save: ' + (err.message || err));
    btn.disabled = false;
  }
}

// Writes the Word file of a saved memo: into the Memo folder (Chrome / Edge) or as a download. photos: null = load them.
async function saveWordFile(m, photos, btn, dirReady){
  if(btn) btn.disabled = true;
  try{
    let dir = dirReady || null;
    if(!dir && canPickFolder()){
      try{ dir = await memoDirReady(); }
      catch(e){ if(e.name === 'AbortError'){ if(btn) btn.disabled = false; return; } throw e; }
    }
    const pics = photos || await loadPhotos(m.id);
    const blob = await buildMemoDocx(m, pics);
    const name = memoFileName(m);
    if(dir && m.fileName === name && await fileExists(dir, name)){
      const onDisk = await (await dir.getFileHandle(name)).getFile();
      if(onDisk.lastModified > (m.fileSavedAt || 0) + WORD_EDIT_MARGIN && onDisk.lastModified > wordLoadedAt
        && !await askConfirm(`"${name}" was changed in Word on ${fmtTime(onDisk.lastModified)} and those changes are not in Forge.\n\nReplace the Word file with what is in Forge (the changes made in Word will be lost)?\n\nTo keep them: Cancel, then open the memo with Edit and bring the Word changes in first.`, { title: 'Replace the Word file?', ok: 'Replace', danger: true })){ if(btn) btn.disabled = false; return; }
    }
    if(dir){
      // a different memo's file with the same name is not overwritten without asking
      if(name !== m.fileName && await fileExists(dir, name) && !await askConfirm(`"${name}" is already in the ${dir.name} folder. Replace it?`, { title: 'File already exists', ok: 'Replace', danger: true })){ if(btn) btn.disabled = false; return; }
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      // the topic / date / name changed: the file under the old name is left as it was unless the person removes it
      if(m.fileName && m.fileName !== name && await fileExists(dir, m.fileName) && await askConfirm(`The file name changed.\nRemove the old file "${m.fileName}" from the ${dir.name} folder?`, { title: 'Remove the old file?', ok: 'Remove', danger: true, cancel: 'Keep it' })){
        try{ await dir.removeEntry(m.fileName); }catch(e){ tell('Could not remove the old file: ' + e.message); }
      }
    }else{
      downloadBlob(blob, name);
    }
    const update = { ...m, fileName: name, fileFolder: dir ? dir.name : 'Downloads', fileSavedAt: Date.now(), fileSavedBy: currentUser?.email || '' };
    delete update.photos;
    delete update.wordStale;   // the Word file is up to date again
    await setDoc(doc(memosCol(), m.id), update);
    if(!editing) renderMemoList();
  }catch(err){
    console.error('Forge: memo Word file', err);
    tell('Could not create the Word file: ' + (err.message || err));
  }finally{
    if(btn) btn.disabled = false;
  }
}

async function deleteMemo(m, onDone){
  if(!m) return;
  if(!canDeleteRecord(m)){ tell(deleteNotAllowedMessage('memo', m)); return; }
  if(!await askConfirm(`Delete the memo "${m.topic || 'Untitled memo'}" from Forge?\n\nThe Word file in the Memo folder is not touched.`, { title: 'Delete memo?', ok: 'Delete', danger: true })) return;
  requestAuthConfirm('Confirm Identity to Delete', 'Enter your password to delete this memo.', async () => {
    try{
      for(const p of await loadPhotos(m.id)) await deleteDoc(doc(memoPhotosCol(), p.id));
      await deleteDoc(doc(memosCol(), m.id));
      logActivityEvent('deleted', 'memo', m.topic || 'Untitled memo');
      if(onDone) onDone();
    }catch(err){
      tell('Could not delete: ' + (err.message || err));
    }
  });
}

// For the app-wide search
export function searchableMemos(){ return memos; }
export async function showMemo(id){
  const m = memos.find(x => x.id === id);
  if(!m) return;
  try{ showMemoPreview(m, await loadPhotos(m.id), 'Preview of the saved memo'); }
  catch(err){ tell('Could not show the preview: ' + (err.message || err)); }
}
