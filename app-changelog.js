// App name, changelog history, and the footer that displays it. Split
// out of app.js so the routine "add a CHANGELOG entry on every edit"
// maintenance step never touches core app.js -- see app.js's own
// top-of-file comment for the overall file split.
import { escapeHtml } from './app.js';

/* MAINTENANCE: every time this file is edited, add a new entry to CHANGELOG
   below (bump the version, today's date, one short line on what changed).
   The footer at the bottom of the page always displays the latest entry.
   Only recent entries live here, to keep the first load light; the rest are in app-changelog-history.js. */
export const APP_NAME = "Forge";
export const CHANGELOG = [
  { version: "3.0.1096", date: "2026-12-28", note: "Recipes: the Cooking Guideline boxes are only as tall as their text." },
  { version: "3.0.1097", date: "2026-12-28", note: "Products: a recipe line picked under another picked line now goes into Sub 1 / Sub 2." },
  { version: "3.0.1098", date: "2026-12-28", note: "Products: a line with sub-ingredients shows its full %, and Sum Total counts it once." },
  { version: "3.0.1099", date: "2026-12-28", note: "Products and Sample Submissions: in Composition, sub-ingredients are indented with a dash under their main ingredient." },
  { version: "3.0.1100", date: "2026-12-28", note: "Sample Submissions: wider Composition column (table, print form and Excel) and a narrower MOQ column." },
  { version: "3.0.1101", date: "2026-12-28", note: "A new version no longer reloads the page by itself: a \"New version\" button appears (under the version number) and the user presses it when ready." },
  { version: "3.0.1102", date: "2026-12-28", note: "Reference Lists: a new Cooking Method takes its steps in the add form, before Save." },
  { version: "3.0.1103", date: "2026-12-28", note: "A new version now needs one press of New version, not two." },
  { version: "3.0.1104", date: "2026-12-28", note: "Products on a phone: the list shows code and name only; Edit is inside the product details." },
  { version: "3.0.1105", date: "2026-12-28", note: "Products on a phone: the photo is back beside the code and name." },
  { version: "3.0.1106", date: "2026-12-28", note: "Ingredients on a phone: the list shows photo, code and names only, like Products." },
  { version: "3.0.1107", date: "2026-12-28", note: "Ingredient Library: double-click a row to edit it." },
  { version: "3.1.0", date: "2026-12-28", note: "Ingredient Library: a Filters panel like the Products page (vendor, manufacturer, brand, allergen, used by, missing info)." },
  { version: "3.2.0", date: "2026-12-28", note: "Products linked to a recipe take its allergens from the Ingredient Library, and warn when one is not listed or cannot be checked." },
  { version: "3.3.0", date: "2027-01-01", note: "Products: a \"Label text\" button makes a draft ingredient declaration in Thai and English from the Composition and the Ingredient Library, with allergens, copy buttons and a list of what still needs checking." },
  { version: "3.3.1", date: "2027-01-01", note: "Easier to read: semibold instead of heavy headings, nothing under 11px, headings in normal case, slightly darker grey text, recipe names in the main text colour, and the red warning bar sits at the bottom with a close button instead of covering the menu." },
  { version: "3.3.2", date: "2027-01-01", note: "Easier with a keyboard and screen reader: popups take the focus, keep Tab inside and close with Escape; calendar days can be reached with Tab; search boxes and the customer request form have field names; the smallest buttons are bigger." },
  { version: "3.3.3", date: "2027-01-02", note: "The public project request page (submit.html) is closed for now: it says the form is not open and saves nothing, and the database takes no new requests from outside. Its code is kept for later use." },
  { version: "3.3.4", date: "2027-01-02", note: "The name fields for who does the work and who is PD now show \"e.g. Yano\" as the example, matching the names in Contact Directory." },
  { version: "3.3.5", date: "2027-01-02", note: "Recipe lines now follow the ingredient by its ID, not by the text of its name: after an ingredient is renamed, the line stays linked and shows the new name." },
  { version: "3.3.6", date: "2027-01-02", note: "Faster first load: the long version history is no longer downloaded when the app opens, only when you point at the version line at the bottom." },
];
export const APP_VERSION = CHANGELOG[CHANGELOG.length - 1].version;
export const APP_UPDATED = CHANGELOG[CHANGELOG.length - 1].date;

// newest first, one line each
const historyText = list => list.slice().reverse().map(c => `v${c.version} (${c.date}): ${c.note}`).join('\n');
export function renderFooter(){
  const el = document.getElementById('appFooter');
  if(!el) return;
  el.title = historyText(CHANGELOG);
  // the older history is a large file: fetched only when someone points at the footer
  el.addEventListener('pointerenter', () => import('./app-changelog-history.js')
    .then(m => { el.title = historyText([...m.OLDER_CHANGELOG, ...CHANGELOG]); })
    .catch(() => {}), { once: true });
  el.innerHTML = `
    <span>${escapeHtml(APP_NAME)}</span>
    <span class="fv-version">v${escapeHtml(APP_VERSION)}</span>
    <span class="fv-dot">·</span>
    <span>Last updated ${escapeHtml(APP_UPDATED)}</span>
  `;
}
