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
  { version: "3.9.0", date: "2027-01-02", note: "Column widths can be dragged on a computer in Projects, Products and Ingredients: pull the right edge of a heading, double-click it to reset. Widths are remembered in this browser." },
  { version: "3.10.0", date: "2027-01-02", note: "Ctrl+Z (Cmd+Z on a Mac) takes back your latest table edits on a computer: cells, pastes, pictures and review ticks in Projects, and drag-filled cells in Sample Submissions, newest first. It does not overwrite a later change, and while typing in a box it still undoes the typing." },
  { version: "3.11.0", date: "2027-01-02", note: "The Back button (browser or phone) now steps between Forge's own pages, and the address names the open page, so a link can open a project or recipe directly. A new page starts at the top, and BD Pricing no longer shows red warnings for fields that are simply not filled in yet." },
  { version: "3.12.0", date: "2027-01-02", note: "Ingredients with no allergen information now say \"Allergen not checked\", apart from \"None\" (checked), with a one-press \"No allergens\" button. The Home calendar opens as Week and remembers the view you last chose on this device. Sample Submissions shows where each one stands (Preparing, Sent, Waiting feedback, Feedback received), worked out from what is already filled in, with a \"Waiting feedback\" filter." },
  { version: "3.13.0", date: "2027-01-02", note: "Home: Needs Attention and Sample follow-up now sit at the top, side by side on a computer; \"Do first\" shows the first five with \"Show all\". The Active Projects card counts the same projects as the Active tab on the Projects page (everything not Completed or Cancelled), with the number In Progress underneath, and opens that tab." },
  { version: "3.14.0", date: "2027-01-02", note: "\"Copy link\" on a project page (next to Print) and on a recipe (in More) copies the address of that page, ready to paste into a chat or an email. The person opening it needs a Forge account." },
  { version: "3.15.0", date: "2027-01-02", note: "Home: a My Work / Team Overview switch (My Work shows the projects where you are PD or Owner, with their tasks, reminders and numbers); a Customize button to hide boxes and change their order, saved with your account; the calendar shows one window with the rest folded away; statistics and charts sit in an Analytics section that opens on request; the statistics open their lists, and \"Updated This Week\" shows every one of those items." },
  { version: "3.16.0", date: "2027-01-02", note: "Projects: the table now remembers your columns, filters and sorting with your account, and they follow you to another computer; PD, Owner and factory sales rep names no longer break in the middle of a word" },
  { version: "3.16.1", date: "2027-01-02", note: "Projects on a phone: the search box in the Table view has its own line again, so there is room to type" },
  { version: "3.17.0", date: "2027-01-02", note: "Projects: a project's page now shows its development stage (Request to Launch, press a step to set it), the next action, target date and people in charge at the top, with Folder, Print, Copy link and Delete under More. In the Table view, drag a column's edge to resize it and choose Comfortable or Compact rows." },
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
