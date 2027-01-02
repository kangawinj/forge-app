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
  { version: "3.19.3", date: "2027-01-02", note: "Sample Evaluation: each test shows Edit, Export Excel and a \"...\" button that holds Perform Evaluation, Share External Evaluation, Summary Test, Print and Delete." },
  { version: "3.20.0", date: "2027-01-02", note: "Reference Lists: renaming or deleting an entry now says where its name is used (projects, tests, sample submissions, recipes, products, ingredients, companies, contacts) -- those records keep the name; unsaved add or edit input asks before it is discarded, and typing is kept when a location is added. Clearer category names: Companies, Contacts, Countries, Cooking Instructions, Storage Conditions, Sensory Attributes, Trial Code Format, Allergens by Country, Priority Levels." },
  { version: "3.20.1", date: "2027-01-02", note: "Reference Lists: the \"used in\" warning also counts memos." },
  { version: "3.21.0", date: "2027-01-02", note: "Reference Lists: lists sit in three groups (one drop-down on a phone), Companies and Contacts are compact rows that unfold with an Edit button, contact fields are labelled, a missing country can be added from the company form, and tap targets are larger on phones" },
  { version: "3.21.1", date: "2027-01-02", note: "Trash: a recipe removed for good now takes its Version History with it. Reference Lists: the \"used in\" warning also counts BD Pricing proposals" },
  { version: "3.22.0", date: "2027-01-02", note: "Excel import now reads Companies and Contacts. Recipe page: breadcrumb, and it waits for its lists after a reload or a copied link instead of showing blank Product Type and Project. Company edit form buttons moved to the bottom. Security: Content-Security-Policy added in report-only mode." },
  { version: "3.22.1", date: "2027-01-02", note: "Content-Security-Policy (report-only) now allows the PDF attachment preview." },
  { version: "3.22.2", date: "2027-01-02", note: "Security: the Content-Security-Policy is now enforced -- the browser blocks code from places Forge does not use." },
  { version: "3.22.3", date: "2027-01-02", note: "Reference Lists, Contacts (screen and Excel export): sorted A-Z by real name instead of nickname." },
  { version: "3.23.0", date: "2027-01-02", note: "Memo list redesigned: memos grouped by month as rows with a date block instead of a wide table (the Edit button no longer falls off the screen), Folder settings moved into the ... menu, and on phones Open folder is in that menu too." },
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
