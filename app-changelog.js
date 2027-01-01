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
  { version: "3.5.4", date: "2027-01-02", note: "Keyboard: recent activity rows, BD Pricing proposals and the Projects table can be used with Tab, Enter and the arrow keys, and the cell cursor now shows on the name column. Sample Evaluation opens much lighter: collapsed tests are only drawn when opened. Each page names its browser tab, suggestion lists are no longer repeated on Sample Submissions, and motion is reduced for those who ask for it." },
  { version: "3.5.5", date: "2027-01-02", note: "Small controls are easier to click and tap: the calendar date, the + for a picture, the column filter, See more, Expand all, the Edit and menu buttons on Sample Submissions and the filter chips now respond over at least 24px. They look the same." },
  { version: "3.6.0", date: "2027-01-02", note: "Fits eight screen widths: a page menu on tablets, one-row actions and a swipeable list bar on phones, two columns for companies on wide screens; clearer text sizes and colors." },
  { version: "3.6.1", date: "2027-01-02", note: "Tablet: the notification bell is back on the top bar. Phone: Projects, All columns, shows each project as a card with named values; the Undo message is no longer squeezed." },
  { version: "3.6.2", date: "2027-01-02", note: "Phones and tablets: the version bar now sits at the end of the page, so it can no longer hang over the middle of the screen while scrolling." },
  { version: "3.7.0", date: "2027-01-02", note: "Projects table works more like a spreadsheet on a computer: drag (or Shift+click, Shift+arrows) to select a block of cells, Ctrl+C copies it into Excel, and Ctrl+V pastes into the editable columns (password once, with Undo)." },
  { version: "3.8.0", date: "2027-01-02", note: "Products and Ingredients lists work from the keyboard like a spreadsheet: click a cell, move with the arrow keys or Tab, Enter or F2 opens the record to edit, Ctrl+C copies the cell." },
  { version: "3.9.0", date: "2027-01-02", note: "Column widths can be dragged on a computer in Projects, Products and Ingredients: pull the right edge of a heading, double-click it to reset. Widths are remembered in this browser." },
  { version: "3.10.0", date: "2027-01-02", note: "Ctrl+Z (Cmd+Z on a Mac) takes back your latest table edits on a computer: cells, pastes, pictures and review ticks in Projects, and drag-filled cells in Sample Submissions, newest first. It does not overwrite a later change, and while typing in a box it still undoes the typing." },
  { version: "3.11.0", date: "2027-01-02", note: "The Back button (browser or phone) now steps between Forge's own pages, and the address names the open page, so a link can open a project or recipe directly. A new page starts at the top, and BD Pricing no longer shows red warnings for fields that are simply not filled in yet." },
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
