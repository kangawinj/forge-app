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
  { version: "3.17.3", date: "2027-01-02", note: "Phone: Compare Recipes no longer scrolls sideways. Tablet: the Edit and More buttons in Sample Submissions have a normal height. The small column-filter and part arrows are easier to tap." },
  { version: "3.18.0", date: "2027-01-02", note: "One page layout: list pages are full white pages with the same side margins, page titles are the same size and start at the same spot, and search boxes and toolbar buttons are one height. Memo row buttons sit on one line, and on phones the New/Add button is at the top right beside the page title." },
  { version: "3.18.1", date: "2027-01-02", note: "Projects list view: the Monthly updates and Export buttons are now the same height as the other toolbar controls." },
  { version: "3.19.0", date: "2027-01-02", note: "Dates now read year first (2027 Jan 2). Recipes lists the ten recipes edited last. Home: Incomplete data and Recent Activity sit under Sample follow-up. One look for what is selected, one mark for empty values, + Add and + Add country where something is missing, the same words on New and Export Excel buttons, and page titles that match the menu. Excel, Word and printed customer documents are unchanged." },
  { version: "3.19.1", date: "2027-01-02", note: "Month headings read year first too (2027 January). The Excel export keeps its month names as before." },
  { version: "3.19.2", date: "2027-01-02", note: "Sample Evaluation: each test shows only Edit and Export Excel. Perform Evaluation, Share External Evaluation, Summary Test, Print and Delete are hidden for now." },
  { version: "3.19.3", date: "2027-01-02", note: "Sample Evaluation: each test shows Edit, Export Excel and a \"...\" button that holds Perform Evaluation, Share External Evaluation, Summary Test, Print and Delete." },
  { version: "3.20.0", date: "2027-01-02", note: "Reference Lists: renaming or deleting an entry now says where its name is used (projects, tests, sample submissions, recipes, products, ingredients, companies, contacts) -- those records keep the name; unsaved add or edit input asks before it is discarded, and typing is kept when a location is added. Clearer category names: Companies, Contacts, Countries, Cooking Instructions, Storage Conditions, Sensory Attributes, Trial Code Format, Allergens by Country, Priority Levels." },
  { version: "3.20.1", date: "2027-01-02", note: "Reference Lists: the \"used in\" warning also counts memos." },
  { version: "3.21.0", date: "2027-01-02", note: "Reference Lists: lists sit in three groups (one drop-down on a phone), Companies and Contacts are compact rows that unfold with an Edit button, contact fields are labelled, a missing country can be added from the company form, and tap targets are larger on phones" },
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
