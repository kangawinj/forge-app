// "Save to Drive" for a Sample Submission: besides saving in Forge, its Excel file (the same page as the printed form) is written
// into a folder on this computer that OneDrive / Drive syncs -- picked once, the same way the Memo page keeps its Word files
// (File System Access API: Chrome / Edge). Other browsers download the file instead.
//
// The first save creates the file; later saves rewrite it. A file that someone added rows or columns to in Excel is never
// overwritten: the save goes into a copy next to it ("... (copy 20261221-1130).xlsx") and Forge follows the copy from then on.
// A file whose cells were only typed over is rewritten with what is in Forge.
import { buildSubmissionExcel, sheetSignature } from './sampleSubmissions-excel.js';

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
    return { how: 'download', driveFile: built.fileName, driveFolder: 'Downloads', driveSavedAt: Date.now(), driveSignature: built.signature };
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
  return { how, driveFile: name, driveFolder: dir.name, driveSavedAt: Date.now(), driveSignature: built.signature };
}
