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
  { version: "3.24.2", date: "2027-01-02", note: "Fixed: what you typed in a project you are editing no longer disappears when a Monthly Update, cooking step or other row is added" },
  { version: "3.24.3", date: "2027-01-02", note: "Filters and search: a search with no match now says so and offers to clear it on Recipes, Projects (Photos and Monthly updates), Ingredients and Products; the Ingredients and Products side panel no longer shows a record that is not in the list; the search boxes on Recipes, Ingredients and Products have a clear button and Esc; the PD filter shows Everyone or My projects when nothing is chosen." },
  { version: "3.24.4", date: "2027-01-02", note: "PD filter: people who only see their own projects now get My projects and the names, without a Select All row." },
  { version: "3.25.0", date: "2027-01-02", note: "Filters on Ingredients and Products are now groups that open and close, with several ticks per group and Apply filters / Clear buttons; long groups have their own search and Show all. Recipes has the same filters panel (product type, status, customer, destination, sales, allergen)." },
  { version: "3.25.1", date: "2027-01-02", note: "Recipes filters now count recipes, not Trials: the numbers match the category cards, and a filtered list shows one entry per recipe with its matching Trials inside." },
  { version: "3.25.2", date: "2027-01-02", note: "Forms: every box now has a name, so tapping its label puts the cursor in it and screen readers can say what it is. The empty Sample Submissions page now names the New button as it appears on screen" },
  { version: "3.26.0", date: "2027-01-02", note: "+ New asks before it creates: a recipe asks for its name, a sample submission asks for a yes. A new project needs a name. Long forms (New Project, Product, Ingredient) are in sections that fold, with Save kept on screen. The recipe section tabs now stay on top on phones and tablets too, and the cost explanation is folded under \"How this is calculated\". Sample Submissions: pick which columns to show (Summary, Product spec, Price and MOQ, All columns). Phone: bigger buttons and boxes, and shorter project cards in Monthly updates" },
  { version: "3.26.1", date: "2027-01-02", note: "New Project: leaving the page now warns as soon as anything is filled in, not only the name. Adding a product row or a photo no longer clears what you typed or closes the open sections" },
  { version: "3.27.0", date: "2027-01-02", note: "Brand names: a company lists the brands it makes or distributes, and searching a brand shows who does. The ingredient Brand box offers brands already in use, warns about a near-miss spelling, and can add a new brand to its manufacturer and distributor. Data check has a Similar brands tab to merge spellings" },
  { version: "3.28.0", date: "2027-01-02", note: "Projects on a phone held sideways: the tools sit in one row and rows are shorter, so four projects are on screen. Computer, iPad and upright phone are unchanged" },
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
