// "Save to Drive" for a Sample Submission: besides saving in Forge, its Excel file (the same page as the printed form) is written
// into a folder on this computer that OneDrive / Drive syncs -- picked once, the same way the Memo page keeps its Word files
// (File System Access API: Chrome / Edge). Other browsers download the file instead.
//
// The first save creates the file; later saves rewrite it. A file that someone added rows or columns to in Excel is never
// overwritten: the save goes into a copy next to it ("... (copy 20261221-1130).xlsx") and Forge follows the copy from then on.
// A file whose cells were only typed over is read back into Forge first (pullExcelEdits), then rewritten.
import { buildSubmissionExcel, sheetSignature, readSheetValues, SAMPLE_COLUMN_FIELDS } from './sampleSubmissions-excel.js';
import { sampleIdFor } from './sampleSubmissions-data.js';

export const canPickFolder = () => typeof window.showDirectoryPicker === 'function';

function idb(){
  return new Promise((res, rej) => {
    const r = indexedDB.open('forge-memo', 1);   // the same small store the Memo page keeps its folder in (other key)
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
const DIR_KEY = 'submissionDir';
let cachedDir = null;

// the saved folder with write permission (asks for the folder the first time, and the browser for permission when needed --
// call it straight from a click). Resolves null when the browser cannot pick folders; rejects when the person declines.
export async function submissionDirReady(){
  if(!canPickFolder()) return null;
  let h = cachedDir || await idbGet(DIR_KEY);
  if(!h){
    h = await window.showDirectoryPicker({ id: 'forge-submission', mode: 'readwrite', startIn: 'documents' });
    await idbSet(DIR_KEY, h);
  }
  cachedDir = h;
  let perm = await h.queryPermission({ mode: 'readwrite' });
  if(perm !== 'granted') perm = await h.requestPermission({ mode: 'readwrite' });
  if(perm !== 'granted') throw new Error('Permission to write into the folder was not given');
  return h;
}
// the saved folder when this computer may use it: null when none was picked yet or the permission is not there (ask = may show
// the browser's permission prompt, only straight from a click). Never opens the folder picker.
export async function submissionDirIfGranted(ask){
  if(!canPickFolder()) return null;
  try{
    const h = cachedDir || await idbGet(DIR_KEY);
    if(!h) return null;
    cachedDir = h;
    let perm = await h.queryPermission({ mode: 'readwrite' });
    if(perm !== 'granted' && ask) perm = await h.requestPermission({ mode: 'readwrite' });
    return perm === 'granted' ? h : null;
  }catch(e){ return null; }
}
export async function changeSubmissionDir(){
  if(!canPickFolder()) return null;
  const h = await window.showDirectoryPicker({ id: 'forge-submission', mode: 'readwrite', startIn: 'documents' });
  await idbSet(DIR_KEY, h);
  cachedDir = h;
  return h;
}

const pad = n => String(n).padStart(2, '0');
async function fileInfo(dir, name){
  try{ return await (await dir.getFileHandle(name)).getFile(); }
  catch(e){ return null; }
}
// "name.xlsx" -> "name (copy 20261221-1130).xlsx" (a number is added when even that exists)
async function copyName(dir, name){
  const d = new Date(), stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  const dot = name.lastIndexOf('.'), ext = dot > 0 ? name.slice(dot) : '';
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/ \(copy [\d-]+( \d+)?\)$/, '');   // a copy of a copy is named after the original
  let n = `${base} (copy ${stamp})${ext}`, i = 2;
  while(await fileInfo(dir, n)) n = `${base} (copy ${stamp} ${i++})${ext}`;
  return n;
}
async function writeFile(dir, name, blob){
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}
// has the file got rows / columns that the sheet Forge wrote did not have?
async function structureChanged(file, savedSignature){
  if(!savedSignature) return false;
  try{
    const wb = new window.ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets[0];
    return !ws || sheetSignature(ws) !== savedSignature;
  }catch(e){
    return true;   // a file that cannot be read is not overwritten either
  }
}

// Writes the submission's Excel file. dir = the folder (submissionDirReady) or null (download). Returns what to remember on the
// submission { driveFile, driveFolder, driveSavedAt, driveSignature } plus `how`: 'created' | 'updated' | 'copy' | 'download'.
export async function saveSubmissionToDrive(s, dir){
  const built = await buildSubmissionExcel(s);
  if(!built) throw new Error('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
  if(!dir){
    const url = URL.createObjectURL(built.blob);
    const a = document.createElement('a');
    a.href = url; a.download = built.fileName; a.click();
    URL.revokeObjectURL(url);
    return { how: 'download', driveFile: built.fileName, driveFolder: 'Downloads', driveSavedAt: Date.now(), driveSignature: built.signature, driveCells: JSON.stringify(built.cells) };
  }
  let name = s.driveFile || built.fileName, how = s.driveFile ? 'updated' : 'created';
  const existing = await fileInfo(dir, name);
  if(!existing){
    how = 'created';   // new file, or the old one was moved / deleted
  }else if(!s.driveFile){
    name = await copyName(dir, name);   // a file of that name is already there and is not Forge's: left as it is
    how = 'copy';
  }else if(await structureChanged(existing, s.driveSignature)){
    name = await copyName(dir, name);   // rows / columns were added in Excel: the original stays as it is
    how = 'copy';
  }
  await writeFile(dir, name, built.blob);
  return { how, driveFile: name, driveFolder: dir.name, driveSavedAt: Date.now(), driveSignature: built.signature, driveCells: JSON.stringify(built.cells) };
}

// ---- what was typed over in the Excel file comes back into Forge ----
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "21 Dec 2026", "21/12/2026" or "2026-12-21" -> "2026-12-21"; '' for empty; null when it is not a date
export function parseSheetDate(v){
  v = String(v ?? '').trim();
  if(!v) return '';
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  let y, mo, d;
  if(m){ y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if((m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(v)) && MONTHS.includes(m[2].toLowerCase())){ d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
  else if((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(v))){ d = +m[1]; mo = +m[2]; y = +m[3]; }
  else return null;
  if(mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const INFO_FIELDS = { 'info:Customer': ['customer'], 'info:Destination': ['destination'], 'info:Project lead': ['projectLead'], 'info:Coordinator': ['coordinator'],
  'info:Purpose': ['purpose'], 'info:Present. date': ['presentDate', true], 'info:Expected receipt': ['expectedReceipt', true],
  'notes': ['notes'], 'sign:Prepared': ['preparedByName'], 'sign:Received': ['receivedByName'],
  'sign:Prepared date': ['preparedByDate', true], 'sign:Received date': ['receivedByDate', true] };
const READ_MARGIN = 8000;   // ms -- the file's own save time vs. the time Forge recorded

// Was the Excel file changed after Forge wrote (or last read) it, with its cells only typed over? Then what was typed over comes
// into the submission `s` (changed in place; the caller saves it). Rows / columns added in Excel are not read.
// Returns { status: 'none' | 'applied' | 'structure', changes: [what changed], skipped: [what could not be read] }.
export async function pullExcelEdits(s, dir){
  const none = { status: 'none', changes: [], skipped: [] };
  if(!dir || !s.driveFile || !s.driveCells) return none;
  const file = await fileInfo(dir, s.driveFile);
  if(!file || file.lastModified <= Math.max(s.driveSavedAt || 0, s.driveSyncedAt || 0) + READ_MARGIN) return none;
  if(await structureChanged(file, s.driveSignature)) return { ...none, status: 'structure' };
  const wb = new window.ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const now = readSheetValues(wb.worksheets[0]);
  let was = {};
  try{ was = JSON.parse(s.driveCells); }catch(e){ return none; }
  const changes = [], skipped = [];
  const rowsById = new Map((s.samples || []).map(r => [sampleIdFor(s, r), r]));
  for(const key of Object.keys(now)){
    if(now[key] === (was[key] ?? now[key])) continue;
    const val = now[key];
    if(INFO_FIELDS[key]){
      const [field, isDate] = INFO_FIELDS[key];
      const shown = key.replace(/^info:/, '').replace(/^sign:(Prepared|Received)$/, '$1 by').replace(/^sign:/, '');
      let v = val;
      if(isDate){ v = parseSheetDate(val); if(v === null){ skipped.push(`${shown}: "${val}" is not a date`); continue; } }
      s[field] = v;
      if(field === 'preparedByDate') s.docDate = v;
      changes.push(shown);
      continue;
    }
    const bar = key.lastIndexOf('|');
    if(bar < 0) continue;
    const row = rowsById.get(key.slice(0, bar)), map = SAMPLE_COLUMN_FIELDS[key.slice(bar + 1)];
    if(!row || !map) continue;
    if(map[0] === 'product'){
      if(row.productId) continue;   // a product from the Product List keeps its own name
      row.manualProductName = val;
    }else if(map[0] === 'spec'){
      row.spec = { ...(row.spec || {}), [map[1]]: val };
    }else{
      row[map[1]] = val;
    }
    changes.push(`${key.slice(0, bar)} ${key.slice(bar + 1)}`);
  }
  s.driveCells = JSON.stringify(now);
  s.driveSyncedAt = file.lastModified;
  return { status: 'applied', changes, skipped };
}
