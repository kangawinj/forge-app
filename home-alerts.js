// Home page reminders worked out from data Forge already has. Drawn into #homeAlerts, and drawn again on its own when
// that data arrives or changes (the rest of the Home page is left alone).
import {
  escapeHtml, icon, currentUser, hasModuleAccess, sampleSubmissionsCol, bangkokTodayStr,
  setMainFeatureView, renderMain, renderSidebar
} from './app.js';
import { setDoc, doc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { submissions, showSubmission } from './sampleSubmissions.js';

export const FOLLOW_UP_AFTER_DAYS = 7;     // remind once this many days have passed since the samples were presented
export const FOLLOW_UP_MAX_DAYS = 180;     // older than this is history, not a reminder
const SHOWN = 6;
let showAllFollowUps = false;

const DATE = /^\d{4}-\d{2}-\d{2}/;
const dmy = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// Submissions whose samples went out a while ago with nothing from the customer written down: no comment on any sample
// and not marked as followed up. Counted from Present. Date, or from Expected receipt when that is empty.
export function followUpDue(list, today){
  return (list || []).map(s => {
    const since = String(s.presentDate || s.expectedReceipt || '');
    if(!DATE.test(since) || s.followUpDoneAt || !(s.samples || []).length) return null;
    const days = Math.round((Date.parse(today) - Date.parse(since.slice(0, 10))) / 86400000);
    if(days < FOLLOW_UP_AFTER_DAYS || days > FOLLOW_UP_MAX_DAYS) return null;
    if(s.samples.some(r => [r.customerComment, r.feedback, r.decision].some(v => String(v || '').trim()))) return null;
    return { s, since: since.slice(0, 10), days, presented: !!s.presentDate };
  }).filter(Boolean).sort((a, b) => a.days - b.days);
}

function followUpCardHtml(){
  if(!hasModuleAccess('sampleSubmissions')) return '';
  const due = followUpDue(submissions, bangkokTodayStr());
  if(!due.length) return '';
  const rows = (showAllFollowUps ? due : due.slice(0, SHOWN)).map(({ s, since, days, presented }) => `
    <div class="ha-row">
      <div class="ha-what">
        <div class="ha-title">${escapeHtml(s.customer || 'No customer')} <span class="ha-dim">${escapeHtml(s.formNo || '')}</span></div>
        <div class="ha-dim">${presented ? 'Presented' : 'Expected'} ${dmy(since)} · <b>${days} days ago</b> · ${s.samples.length} sample${s.samples.length === 1 ? '' : 's'}</div>
      </div>
      <button type="button" class="btn btn-sm" data-ha-open-submission="${escapeHtml(s.id)}">Open</button>
      <button type="button" class="btn btn-sm" data-ha-followed="${escapeHtml(s.id)}" title="Stop reminding about this one">${icon('check', 12)} Followed up</button>
    </div>`).join('');
  return `
    <div class="dash-card ha-card">
      <div class="dash-card-title">Sample follow-up <span class="ha-count">${due.length}</span></div>
      <div class="ha-note">Presented ${FOLLOW_UP_AFTER_DAYS} days ago or more, with no customer comment written in.</div>
      ${rows}
      ${due.length > SHOWN ? `<button type="button" class="btn btn-sm" data-ha-all>${showAllFollowUps ? 'Show fewer' : `Show all ${due.length}`}</button>` : ''}
    </div>`;
}

export function homeAlertsHtml(){
  return followUpCardHtml();
}

export function refreshHomeAlerts(){
  const box = document.getElementById('homeAlerts');
  if(box) box.innerHTML = homeAlertsHtml();
}

// one listener for the whole page: the cards are redrawn often
document.addEventListener('click', e => {
  const box = e.target.closest?.('#homeAlerts');
  if(!box) return;
  const open = e.target.closest('[data-ha-open-submission]');
  if(open){
    setMainFeatureView('sampleSubmissions');
    renderMain();
    renderSidebar();
    showSubmission(open.dataset.haOpenSubmission);
    return;
  }
  const done = e.target.closest('[data-ha-followed]');
  if(done){
    const s = submissions.find(x => x.id === done.dataset.haFollowed);
    if(!s || !confirm(`Mark "${s.customer || s.formNo}" as followed up? It leaves this list for everyone.`)) return;
    s.followUpDoneAt = Date.now();
    s.followUpDoneBy = currentUser?.email || '';
    setDoc(doc(sampleSubmissionsCol, s.id), { followUpDoneAt: s.followUpDoneAt, followUpDoneBy: s.followUpDoneBy }, { merge: true })
      .catch(err => alert('Could not save: ' + err.message));
    refreshHomeAlerts();
    return;
  }
  if(e.target.closest('[data-ha-all]')){ showAllFollowUps = !showAllFollowUps; refreshHomeAlerts(); }
});
