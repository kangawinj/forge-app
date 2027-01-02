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
  { version: "3.15.0", date: "2027-01-02", note: "Home: a My Work / Team Overview switch (My Work shows the projects where you are PD or Owner, with their tasks, reminders and numbers); a Customize button to hide boxes and change their order, saved with your account; the calendar shows one window with the rest folded away; statistics and charts sit in an Analytics section that opens on request; the statistics open their lists, and \"Updated This Week\" shows every one of those items." },
  { version: "3.16.0", date: "2027-01-02", note: "Projects: the table now remembers your columns, filters and sorting with your account, and they follow you to another computer; PD, Owner and factory sales rep names no longer break in the middle of a word" },
  { version: "3.16.1", date: "2027-01-02", note: "Projects on a phone: the search box in the Table view has its own line again, so there is room to type" },
  { version: "3.17.0", date: "2027-01-02", note: "Projects: a project's page now shows its development stage (Request to Launch, press a step to set it), the next action, target date and people in charge at the top, with Folder, Print, Copy link and Delete under More. In the Table view, drag a column's edge to resize it and choose Comfortable or Compact rows." },
  { version: "3.17.1", date: "2027-01-02", note: "Projects: Compact rows in the Table view stay on one line, with long names cut short." },
  { version: "3.17.2", date: "2027-01-02", note: "Phone: the Back button works again on pages showing a long read-only text. Activity entries and notice boxes have an even border all round." },
  { version: "3.17.3", date: "2027-01-02", note: "Phone: Compare Recipes no longer scrolls sideways. Tablet: the Edit and More buttons in Sample Submissions have a normal height. The small column-filter and part arrows are easier to tap." },
  { version: "3.18.0", date: "2027-01-02", note: "One page layout: list pages are full white pages with the same side margins, page titles are the same size and start at the same spot, and search boxes and toolbar buttons are one height. Memo row buttons sit on one line, and on phones the New/Add button is at the top right beside the page title." },
  { version: "3.18.1", date: "2027-01-02", note: "Projects list view: the Monthly updates and Export buttons are now the same height as the other toolbar controls." },
  { version: "3.19.0", date: "2027-01-02", note: "Dates now read year first (2027 Jan 2). Recipes lists the ten recipes edited last. Home: Incomplete data and Recent Activity sit under Sample follow-up. One look for what is selected, one mark for empty values, + Add and + Add country where something is missing, the same words on New and Export Excel buttons, and page titles that match the menu. Excel, Word and printed customer documents are unchanged." },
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
    <span>Last updated ${escapeHtml(APP_UPDATED.replace(/^(\d+)-(\d+)-(\d+)$/, (_, y, m, d) => `${y} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m - 1]} ${+d}`))}</span>
  `;
}
