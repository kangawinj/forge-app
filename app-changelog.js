// App name, changelog history, and the footer that displays it. Split
// out of app.js so the routine "add a CHANGELOG entry on every edit"
// maintenance step never touches core app.js -- see app.js's own
// top-of-file comment for the overall file split.
import { escapeHtml } from './app.js';

/* MAINTENANCE: every time this file is edited, add a new entry to CHANGELOG
   below (bump the version, today's date, one short line on what changed).
   The footer at the bottom of the page always displays the latest entry.
   Keep only the 10 newest entries here, to keep the first load light: when adding one, move the oldest to the
   end of app-changelog-history.js (kept as a record, never loaded by the app). */
export const APP_NAME = "Forge";
export const CHANGELOG = [
  { version: "3.5.0", date: "2027-01-02", note: "Notices (something is missing, could not save, done) now use Forge's own pop-up instead of the browser's, with a heading that says what kind of notice it is. Also fixed: a pop-up could be hidden behind a full-screen preview, photo view or search window." },
  { version: "3.5.1", date: "2027-01-02", note: "Closing or reloading the tab now asks first when a memo or a Sample Evaluation table has changes that are not saved. The boxes in Reference Lists, BD Pricing and numbered lists now have names that screen readers can read." },
  { version: "3.5.2", date: "2027-01-02", note: "Leaving a memo with unsaved changes (another page, search, or Cancel) now asks first: Keep editing or Discard changes." },
  { version: "3.5.3", date: "2027-01-02", note: "Sample Evaluation: a table still being edited is no longer dropped. Save on the test now saves the table with it, and Edit on another test or New Test asks first. A formula typed just before pressing Save no longer needs a second click." },
  { version: "3.5.4", date: "2027-01-02", note: "Keyboard: recent activity rows, BD Pricing proposals and the Projects table can be used with Tab, Enter and the arrow keys, and the cell cursor now shows on the name column. Sample Evaluation opens much lighter: collapsed tests are only drawn when opened. Each page names its browser tab, suggestion lists are no longer repeated on Sample Submissions, and motion is reduced for those who ask for it." },
  { version: "3.5.5", date: "2027-01-02", note: "Small controls are easier to click and tap: the calendar date, the + for a picture, the column filter, See more, Expand all, the Edit and menu buttons on Sample Submissions and the filter chips now respond over at least 24px. They look the same." },
  { version: "3.6.0", date: "2027-01-02", note: "Fits eight screen widths: a page menu on tablets, one-row actions and a swipeable list bar on phones, two columns for companies on wide screens; clearer text sizes and colors." },
  { version: "3.6.1", date: "2027-01-02", note: "Tablet: the notification bell is back on the top bar. Phone: Projects, All columns, shows each project as a card with named values; the Undo message is no longer squeezed." },
  { version: "3.6.2", date: "2027-01-02", note: "Phones and tablets: the version bar now sits at the end of the page, so it can no longer hang over the middle of the screen while scrolling." },
  { version: "3.7.0", date: "2027-01-02", note: "Projects table works more like a spreadsheet on a computer: drag (or Shift+click, Shift+arrows) to select a block of cells, Ctrl+C copies it into Excel, and Ctrl+V pastes into the editable columns (password once, with Undo)." },
];
export const APP_VERSION = CHANGELOG[CHANGELOG.length - 1].version;
export const APP_UPDATED = CHANGELOG[CHANGELOG.length - 1].date;

// newest first, one line each
const historyText = list => list.slice().reverse().map(c => `v${c.version} (${c.date}): ${c.note}`).join('\n');
export function renderFooter(){
  const el = document.getElementById('appFooter');
  if(!el) return;
  el.title = historyText(CHANGELOG);
  el.innerHTML = `
    <span>${escapeHtml(APP_NAME)}</span>
    <span class="fv-version">v${escapeHtml(APP_VERSION)}</span>
    <span class="fv-dot">·</span>
    <span>Last updated ${escapeHtml(APP_UPDATED)}</span>
  `;
}
