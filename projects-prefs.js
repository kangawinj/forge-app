// The Projects table choices (columns, filters, sorting) are kept with the account (userProfiles), so they follow the
// person to another computer and do not carry over to the next person who signs in on a shared one.
import { currentUser, userProfilesCol } from './app.js';
import { setDoc, doc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const OWNER_KEY = 'forgeProjPrefsUid';   // whose choices the copies in this browser are
let table = null;                        // { read(), apply(prefs), reset() } from projects.js
let last = '';                           // uid + the value last saved or applied
export function bindProjectPrefs(handlers){ table = handlers; }

const owner = () => { try{ return localStorage.getItem(OWNER_KEY); }catch(e){ return null; } };
const claim = uid => { try{ localStorage.setItem(OWNER_KEY, uid); }catch(e){ /* storage blocked: nothing is shared then either */ } };

// from the account's profile document
export function setProjectPrefs(data){
  if(!table || !currentUser) return;
  const raw = typeof data?.projectTablePrefs === 'string' ? data.projectTablePrefs : '';
  const mark = currentUser.uid + raw;
  if(mark === last) return;
  last = mark;
  const otherPerson = owner() && owner() !== currentUser.uid;
  claim(currentUser.uid);
  let prefs = null;
  try{ prefs = JSON.parse(raw || 'null'); }catch(e){ /* unreadable: treat as nothing saved */ }
  if(prefs) table.apply(prefs);
  else if(otherPerson) table.reset();
}

export function saveProjectPrefs(){
  if(!table || !currentUser) return;
  const raw = JSON.stringify(table.read());
  last = currentUser.uid + raw;
  claim(currentUser.uid);
  setDoc(doc(userProfilesCol, currentUser.uid), { projectTablePrefs: raw }, { merge: true })
    .catch(err => console.error('Forge: failed to save the Projects table setup', err));
}
