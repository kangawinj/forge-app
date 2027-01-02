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
  { version: "3.23.0", date: "2027-01-02", note: "Memo list redesigned: memos grouped by month as rows with a date block instead of a wide table (the Edit button no longer falls off the screen), Folder settings moved into the ... menu, and on phones Open folder is in that menu too." },
  { version: "3.23.1", date: "2027-01-02", note: "Project priority is shown as a coloured word (Critical, High, Normal) instead of the numbers 1-3: Projects table, Photos, By PD, project page, filter and Home." },
  { version: "3.23.2", date: "2027-01-02", note: "Screen readers can now name the boxes in Sample Submissions (by column and row) and the recipe pickers on Compare Recipes" },
  { version: "3.24.0", date: "2027-01-02", note: "Home has a + Update button that opens the Monthly Update box directly (a Monthly Update now counts for this month); Ingredients shows the mostly used columns with a Columns menu; smallest text is 12px; Ctrl K shown beside Search" },
  { version: "3.24.1", date: "2027-01-02", note: "The last small notes on BD Pricing are 12px too" },
  { version: "3.24.2", date: "2027-01-02", note: "Fixed: what you typed in a project you are editing no longer disappears when a Monthly Update, cooking step or other row is added" },
  { version: "3.24.3", date: "2027-01-02", note: "Filters and search: a search with no match now says so and offers to clear it on Recipes, Projects (Photos and Monthly updates), Ingredients and Products; the Ingredients and Products side panel no longer shows a record that is not in the list; the search boxes on Recipes, Ingredients and Products have a clear button and Esc; the PD filter shows Everyone or My projects when nothing is chosen." },
  { version: "3.24.4", date: "2027-01-02", note: "PD filter: people who only see their own projects now get My projects and the names, without a Select All row." },
  { version: "3.25.0", date: "2027-01-02", note: "Filters on Ingredients and Products are now groups that open and close, with several ticks per group and Apply filters / Clear buttons; long groups have their own search and Show all. Recipes has the same filters panel (product type, status, customer, destination, sales, allergen)." },
  { version: "3.25.1", date: "2027-01-02", note: "Recipes filters now count recipes, not Trials: the numbers match the category cards, and a filtered list shows one entry per recipe with its matching Trials inside." },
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
