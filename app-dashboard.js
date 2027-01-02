// The Home dashboard -- metrics, bar charts, Needs Attention, Task
// Tracking, the Activities Calendar, Active Projects, and Product
// Pipeline -- plus the "open from a dashboard card" navigation helpers
// and the top-navbar Home button. Split out of app.js -- see app.js's
// own top-of-file comment for the overall file split.
import { formatYmd,
  escapeHtml, icon, currentUser, uid, mainFeatureView, setMainFeatureView,
  renderMain, renderSidebar, formatActivityDateTime, accountDisplayFromEmail,
  PROJECT_STAGES, countryFlagBadgeHtml, formatDateLong, userProfilesCol,
  isMyActivity, playContentTransition, hasModuleAccess
} from './app.js';
import { setDoc, doc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { recipes, openRecipe, closeRecipe } from './recipes.js';
import { recipeDisplayLabel, allIngredientsInRecipe } from './recipes-data.js';
import { createNewRecipe, renderRecipesListGrid } from './recipes-list.js';
import { ingredientMaster, renderMaterialTable } from './materials.js';
import {
  projects, projectExpandedIds, renderProjectsList, migrateMonthlyUpdate,
  englishOnly, projectNameParts, monthlyUpdateStatus, daysBetween,
  projectProgressPct, statusPillHtml, projectNextAction, setProjectStatusFilter,
  quickAddCalendarPlan, projectHasUpdateThisMonth, projectsInTab
} from './projects.js';
import { priorityRank, priorityTextHtml } from './projects-data.js';
import { trials, trialExpandedIds, renderTrialsList } from './trials.js';
// Circular import back from the Home Calendar split out below -- safe,
// same pattern proven throughout this session's other splits.
import { computeCalendarEvents, calStepView, renderCalendarCardHtml } from './app-dashboard-calendar.js';
import { homeAlertsHtml, followUpCardHtml } from './home-alerts.js';
import {
  arrangeHome, peekWidget, openHomeCustomize, analyticsOpen, setAnalyticsOpen, allCalendarWindows, setAllCalendarWindows,
  isMineScope, setScope, setWorkName, scopeSwitchHtml, workNameHtml, inScopeProject, inScopeTask, inScopeRecipe, inScopeTrial
} from './home-layout.js';

/* ---------- Main render ---------- */
/* Groups items by keyFn into descending counts, keeping only the top
   `limit` labels and folding everything past that into a single "Others"
   bucket — keeps bar lists readable regardless of how many distinct
   countries/customers/reps/materials exist. */
function topGroups(items, keyFn, limit){
  const counts = new Map();
  items.forEach(item => {
    const key = (keyFn(item) || '').trim();
    if(!key) return;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const sorted = [...counts.entries()].sort((a,b) => b[1] - a[1]);
  const top = sorted.slice(0, limit);
  const othersCount = sorted.slice(limit).reduce((s,[,c]) => s + c, 0);
  if(othersCount > 0) top.push(['Others', othersCount]);
  return top.map(([label,count]) => ({ label, count }));
}

/* Trial evaluation scores are free text (e.g. "8/9") rather than a fixed
   scale, so only entries that actually match a number/number pattern can
   be turned into a comparable ratio — anything else is silently skipped. */
function parseScoreRatio(s){
  const m = String(s || '').trim().match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if(!m) return null;
  const num = parseFloat(m[1]), den = parseFloat(m[2]);
  if(!den) return null;
  return num / den;
}

// Trial Results (see v3.0.223) replaced the old freeform "N/M" evaluation
// score with a fixed Accepted/Not accepted Test Result per product — a
// trial made after that rework has no `evaluation` scores to read any
// more, so this prefers the new field (acceptance rate) and only falls
// back to the legacy ratio for trials from before the format changed, so
// the trend below doesn't just go permanently blank from that point on.
function trialAvgScoreRatio(t){
  const results = Object.values(t.productData || {}).map(pd => pd.testResult).filter(Boolean);
  if(results.length){
    return results.filter(r => r === 'Accepted').length / results.length;
  }
  const ratios = (t.evaluation || []).map(e => parseScoreRatio(e.score)).filter(v => v !== null);
  if(!ratios.length) return null;
  return ratios.reduce((s,v) => s+v, 0) / ratios.length;
}

function computeDashboardData(){
  const now = Date.now();
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;
  const nowDate = new Date();
  const curMonth = nowDate.getMonth(), curYear = nowDate.getFullYear();

  const newThisMonth = recipes.filter(r => r.createdAt &&
    new Date(r.createdAt).getMonth() === curMonth && new Date(r.createdAt).getFullYear() === curYear).length;
  const updatedThisWeek = recipes.filter(r => r.updatedAt && (now - r.updatedAt) <= oneWeekMs).length;

  const yields = recipes.map(r => parseFloat(r.yieldPct)).filter(v => !isNaN(v));
  const avgYield = yields.length ? yields.reduce((s,v) => s+v, 0) / yields.length : null;

  const versionCountOf = r => (Array.isArray(r.versionsMeta) ? r.versionsMeta.length : 0) + (Array.isArray(r.versions) ? r.versions.length : 0);
  const totalVersions = recipes.reduce((s,r) => s + versionCountOf(r), 0);

  // Sourced from Projects (not recipes) — Destination Country now lives on
  // the Project since recipes link to a Project instead of carrying their
  // own copy of it (see findProjectForRecipe). Uncapped (no "Others" bucket)
  // since the world-map card plots every country individually.
  const byCountry = topGroups(projects, p => p.destinationCountry, 999);
  const byCustomer = topGroups(recipes, r => r.customerName, 4);
  const bySalesRep = topGroups(recipes, r => r.salesRep, 4);

  const allIngredientRows = recipes.flatMap(r => allIngredientsInRecipe(r));
  const materialUsage = topGroups(allIngredientRows, ing => {
    if(ing.materialId){
      const m = ingredientMaster.find(x => x.id === ing.materialId);
      if(m) return m.nameEn;
    }
    return ing.name;
  }, 5);

  const mostIterated = [...recipes]
    .filter(r => versionCountOf(r) > 0)
    .sort((a,b) => versionCountOf(b) - versionCountOf(a))
    .slice(0, 3)
    .map(r => ({ label: recipeDisplayLabel(r), count: versionCountOf(r) }));

  const recentMaterials = [...ingredientMaster]
    .filter(m => m.createdAt)
    .sort((a,b) => b.createdAt - a.createdAt)
    .slice(0, 3);

  const recentActivity = [...recipes]
    .filter(r => r.updatedAt)
    .sort((a,b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);

  const months = [];
  for(let i = 5; i >= 0; i--){
    const d = new Date(curYear, curMonth - i, 1);
    months.push({ year: d.getFullYear(), month: d.getMonth(), label: d.toLocaleString('en-US',{month:'short'}) });
  }
  const perTrialScore = trials.map(t => ({ t, ratio: trialAvgScoreRatio(t) })).filter(x => x.ratio !== null);
  const trend = months.map(mo => {
    const inMonth = perTrialScore.filter(({t}) => {
      const basis = t.createdAt ? new Date(t.createdAt) : null;
      return basis && basis.getFullYear() === mo.year && basis.getMonth() === mo.month;
    });
    const avg = inMonth.length ? inMonth.reduce((s,{ratio}) => s+ratio, 0) / inMonth.length : null;
    return { label: mo.label, avg };
  });
  const avgTrialScorePct = perTrialScore.length
    ? Math.round(perTrialScore.reduce((s,x) => s+x.ratio, 0) / perTrialScore.length * 100)
    : null;

  const allProducts = projects.flatMap(p => p.products || []);
  // Kept in pipeline order (Requested -> ... -> Cancelled) rather than
  // sorted by count — for a stage funnel, the natural sequence matters more
  // than which stage currently has the most products.
  const productsByStage = PROJECT_STAGES
    .map(stage => ({ label: stage, count: allProducts.filter(prod => prod.stage === stage).length }))
    .filter(g => g.count > 0);

  const recentProjects = [...projects]
    .filter(p => p.updatedAt)
    .sort((a,b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);

  // "Active" means the same as on the Projects page: everything not Completed or Cancelled
  // In My Work the numbers and lists at the top count only this person's work
  const activeProjects = projectsInTab('Active').filter(inScopeProject);
  const activeProjectsCount = activeProjects.length;
  const inProgressCount = activeProjects.filter(p => p.status === 'In Progress').length;
  const inReviewProjectsCount = projectsInTab('In Review').filter(inScopeProject).length;

  // My Work lists every active project of theirs; Team Overview the five changed last
  const sortedActive = [...activeProjects].sort((a,b) => (b.updatedAt||0) - (a.updatedAt||0));
  const topActiveProjects = !isMineScope() ? sortedActive.slice(0, 5)
    : myTableOnlyReview ? sortedActive.filter(p => p.status === 'In Review') : sortedActive;

  // A single merged feed across all 3 editable record types, newest first —
  // there's no "recently opened" tracking anywhere in Forge, so this is
  // built from real edit timestamps instead of fabricating a view-history
  // feature that doesn't exist.
  const allActivity = [
    ...recipes.filter(r => r.updatedAt && inScopeRecipe(r)).map(r => ({ type: 'recipe', icon: 'file-text', id: r.id, name: recipeDisplayLabel(r), updatedAt: r.updatedAt })),
    ...projects.filter(p => p.updatedAt && inScopeProject(p)).map(p => ({ type: 'project', icon: 'folder', id: p.id, name: p.name || 'Untitled project', updatedAt: p.updatedAt })),
    ...trials.filter(t => t.updatedAt && inScopeTrial(t, recipes)).map(t => ({ type: 'trial', icon: 'flask-conical', id: t.id, name: (t.recipeIds||[]).map(id => recipes.find(r=>r.id===id)).filter(Boolean).map(recipeDisplayLabel).join(', ') || 'Untitled test', updatedAt: t.updatedAt }))
  ].sort((a,b) => b.updatedAt - a.updatedAt);
  const weekActivity = allActivity.filter(item => (now - item.updatedAt) <= oneWeekMs);
  const updatedThisWeekAll = weekActivity.length;
  const mergedRecentActivity = showWeekActivity ? weekActivity : allActivity.slice(0, 5);

  return {
    totalRecipes: recipes.length, totalMaterials: ingredientMaster.length, totalProjects: projects.length,
    newThisMonth, updatedThisWeek, avgYield, totalVersions,
    byCountry, byCustomer, bySalesRep, materialUsage, mostIterated, recentMaterials, recentActivity,
    trend, avgTrialScorePct, productsByStage, recentProjects,
    activeProjectsCount, inProgressCount, inReviewProjectsCount, updatedThisWeekAll, topActiveProjects, mergedRecentActivity
  };
}

export function renderBarList(groups, altClass){
  if(!groups.length) return '<div class="dash-empty">No data yet</div>';
  const max = Math.max(...groups.map(g => g.count));
  return groups.map(g => `
    <div class="dash-bar-item">
      <div class="dash-bar-label-row"><span>${escapeHtml(g.label)}</span><span class="dbl-count">${g.count}</span></div>
      <div class="dash-bar-track"><div class="dash-bar-fill${altClass ? ' '+altClass : ''}" style="width:${Math.max(4, Math.round(g.count/max*100))}%"></div></div>
    </div>
  `).join('');
}


// Same flag-badge component used on the Reference Lists page (see
// countryFlagBadgeHtml), reused here so a country reads the same way in
// both places — a ranked bar list rather than a map, sized/ordered by
// project count (topGroups already sorts descending).
function renderCountryBarList(groups){
  if(!groups.length) return '<div class="dash-empty">No data yet</div>';
  const max = Math.max(...groups.map(g => g.count));
  return groups.map(g => {
    const shortLabel = g.label.replace(/\([^)]*\)/g, '').trim() || g.label;
    return `
      <div class="dash-country-row">
        ${countryFlagBadgeHtml(g.label)}
        <div class="dash-country-main">
          <div class="dash-bar-label-row"><span>${escapeHtml(shortLabel)}</span><span class="dbl-count">${g.count}</span></div>
          <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${Math.max(4, Math.round(g.count/max*100))}%"></div></div>
        </div>
      </div>
    `;
  }).join('');
}

// Real, derivable "needs attention" signals — deliberately NOT a fabricated
// due-date/task system (Forge has no due-date field anywhere), just honest
// gaps in data that already exists: projects with no products yet, trials
// nobody has scored, active projects missing this month's update, and
// materials with no price on file (which silently breaks Compare Costing).
//
// Each one belongs to a group, listed here in the order to work through them. A finished project (Cancelled / Completed)
// has nothing left to add: it goes under "Ready to close" instead of hiding what is still urgent.
const ACTION_GROUPS = [
  { key: 'first', title: 'Do first', note: 'In progress, priority 1 or 2, no product yet' },
  { key: 'active', title: 'Active, no product yet', note: 'In Progress or In Review' },
  { key: 'monthly', title: "Add this month's update", note: 'In progress, nothing written this month' },
  { key: 'tests', title: 'Tests to score', note: 'Nobody has scored them yet' },
  { key: 'wait', title: 'Can wait', note: 'Not started, on hold or paused, no product yet' },
  { key: 'prices', title: 'Materials without a price', note: 'Compare Costing cannot count them' },
  { key: 'closing', title: 'Ready to close', note: 'Cancelled or completed, never had a product' }
];
const openActionGroups = new Set(['first']);
const DO_FIRST_SHOWN = 5;
let showAllDoFirst = false;
let showWeekActivity = false;    // Recent Activity lists everything changed this week, after a press on that KPI card
let myTableOnlyReview = false;   // My Work: the projects table shows only those In Review
function computeActionItems(){
  const items = [];
  projects.forEach(p => {
    // the Unassigned holding pen is not a real project, so it never needs a product
    if((p.products || []).length || p.isUnassignedBucket || !inScopeProject(p)) return;
    const status = p.status || 'Not Started';
    const urgent = ['critical', 'high'].includes(p.priority);
    const group = ['Cancelled', 'Completed'].includes(status) ? 'closing'
      : (status === 'In Progress' && urgent) ? 'first'
      : ['In Progress', 'In Review'].includes(status) ? 'active' : 'wait';
    const { product, customer } = projectNameParts(p);
    items.push({ group, title: product, subject: [customer, p.responsiblePerson].filter(Boolean).join(' · '), priority: p.priority, itemType: 'project', itemId: p.id });
  });
  trials.forEach(t => {
    if((t.recipeIds || []).length && trialAvgScoreRatio(t) === null && inScopeTrial(t, recipes)){
      const label = (t.recipeIds || []).map(id => recipes.find(r => r.id === id)).filter(Boolean).map(recipeDisplayLabel).join(', ') || 'Untitled test';
      items.push({ group: 'tests', title: label, subject: '', itemType: 'trial', itemId: t.id });
    }
  });
  projects.forEach(p => {
    if(p.status === 'In Progress' && (p.products || []).length && !projectHasUpdateThisMonth(p) && inScopeProject(p)){
      const { product, customer } = projectNameParts(p);
      items.push({ group: 'monthly', title: product, subject: [customer, p.responsiblePerson].filter(Boolean).join(' · '), itemType: 'project', itemId: p.id });
    }
  });
  // a missing price is nobody's own work, so My Work leaves the list out
  if(!isMineScope()) ingredientMaster.forEach(m => {
    if(m.price === '' || m.price == null){
      items.push({ group: 'prices', title: m.nameEn || 'Untitled material', subject: m.vendorName || '', itemType: 'material', itemId: m.id });
    }
  });
  return items.sort((a, b) => priorityRank(a) - priorityRank(b));
}

// Cross-project view of open tasks — every Activities Updates entry that's
// still "planned" (see monthlyUpdateStatus: no Action Taken recorded yet)
// has a Plan and a date, which together are exactly "a task with a due
// date." Reuses that data instead of a separate task system, bucketed by
// how urgent the date is so a project manager can see what's overdue or
// coming up without opening every project one at a time.
function computeTaskTracking(){
  const todayStr = new Date().toISOString().slice(0, 10);
  const soonCutoffDate = new Date();
  soonCutoffDate.setDate(soonCutoffDate.getDate() + 7);
  const soonCutoffStr = soonCutoffDate.toISOString().slice(0, 10);

  const overdue = [], dueToday = [], dueSoon = [], completedToday = [], readyToClose = [];
  projects.forEach(p => {
    (p.monthlyUpdates || []).map(migrateMonthlyUpdate).forEach(mu => {
      if(!mu.date) return;
      if(!isMyActivity(p, mu) || !inScopeTask(p, mu)) return;
      const { product } = projectNameParts(p);
      const base = { projectId: p.id, projectName: p.isUnassignedBucket ? 'No project yet' : product, projectStatus: p.isUnassignedBucket ? '' : (p.status || 'Not Started'), projectImage: p.image || '', date: mu.date, time: mu.time || '', who: mu.planWho || '', where: mu.planWhere || '' };
      // Uses the entry's own Completed Date (see resolveMuCompletedDate),
      // not its due date — a task logged today that was actually finished
      // yesterday shows up under yesterday, not here, once that date is
      // corrected on the entry itself.
      if(monthlyUpdateStatus(mu) === 'logged'){
        if(mu.completedDate === todayStr){
          // planText set (Task Tracking's other 3 lists never set it) is
          // what tells taskLineHtml to show the Plan → Done two-line format
          // instead of a single line — so it's clear what was asked for
          // and what actually got done, not just the end result alone.
          completedToday.push({ ...base, text: englishOnly(mu.actionTaken) || englishOnly(mu.plan) || 'Untitled task', planText: englishOnly(mu.plan) });
        }
        return;
      }
      const task = { ...base, text: englishOnly(mu.plan) || 'Untitled task', fullText: mu.plan };
      // a cancelled project's open tasks are not late work any more -- they only need closing (or moving elsewhere)
      if(p.status === 'Cancelled'){ readyToClose.push(task); return; }
      if(mu.date < todayStr) overdue.push(task);
      else if(mu.date === todayStr) dueToday.push(task);
      else if(mu.date <= soonCutoffStr) dueSoon.push(task);
    });
  });
  overdue.sort((a, b) => a.date.localeCompare(b.date));
  dueSoon.sort((a, b) => a.date.localeCompare(b.date));
  readyToClose.sort((a, b) => a.date.localeCompare(b.date));
  return { overdue, dueToday, dueSoon, completedToday, readyToClose };
}

// Tracks which date the Home dashboard's Activities Calendar is currently
// showing — which fields of it matter depends on homeCalendarViewMode
// (e.g. Month view only reads year/month, Day view reads the full date).
// Reset to today by the Today button; otherwise carried forward across
// re-renders so paging doesn't snap back to the current period every time
// something else on the dashboard changes.
let homeCalendarViewDate = new Date();
// One of 'day' | 'week' | 'month' | 'year' — same carry-forward-across-
// re-renders treatment as homeCalendarViewDate, right above.
const CAL_VIEW_KEY = 'forgeHomeCalView';
function savedCalView(){
  try{ const v = localStorage.getItem(CAL_VIEW_KEY); if(['day', 'week', 'month', 'year'].includes(v)) return v; }catch(e){}
  return 'week';
}
export let homeCalendarViewMode = savedCalView();
function setCalView(mode){
  homeCalendarViewMode = mode;
  try{ localStorage.setItem(CAL_VIEW_KEY, mode); }catch(e){}
}
// Which people's events the calendar shows — a Set of mu.planWho values,
// empty meaning "everyone" — plus whether its checklist popover is open.
// Same pattern (and carry-forward treatment) as Task Tracking's own Who
// filter (taskTrackingWhoFilters/taskTrackingWhoMenuOpen below); kept as
// a separate Set since filtering the calendar to one person shouldn't
// also filter the Task Tracking lists, or vice versa.
export let homeCalendarWhoFilters = new Set();
export let homeCalendarWhoMenuOpen = false;
// Stand-in for '' (no planWho) in the Who filter's Set/checkbox values --
// an actual empty string is awkward to carry through a checkbox's value
// attribute and back reliably, and doubles as a value CAL_WHO_UNASSIGNED
// itself would never collide with a real person's name.
export const CAL_WHO_UNASSIGNED = '__unassigned__';
// A pane's "show everyone" <select> value -- same reasoning as
// CAL_WHO_UNASSIGNED above (an empty <option value=""> is easy to
// mishandle), kept as a separate sentinel from it since they mean
// opposite things (all vs. specifically nobody).
export const CAL_PANE_ALL = '__all__';
// Side-by-side calendar "windows", each independently showing one
// person's events (or everyone's) so a few people can be monitored at a
// glance -- they all share the same nav (homeCalendarViewDate) and view
// mode (homeCalendarViewMode) above, only the person shown differs per
// pane. Starts with a single All pane, which alone renders identically
// to the old single-calendar layout; +Add window appends more.
export let homeCalendarPanes = [{ id: 'cal-pane-default', who: CAL_PANE_ALL }];
// Called from core app.js's attachMyProfileListener when this account's My
// Profile doc has its own saved calendar layout -- a plain
// `homeCalendarPanes = ...` assignment from outside this module isn't
// possible, ES modules can't reassign a sibling module's `let` binding
// from outside it (same reasoning as openRecipe/setUnlockedRecipeId in
// recipes.js). Takes the raw Firestore array and sanitizes/defaults it
// here (rather than in the core caller) so CAL_PANE_ALL and this shape
// stay this module's own concern.
export function setHomeCalendarPanes(rawPanes){
  homeCalendarPanes = rawPanes.map(p => ({
    id: p?.id || uid(),
    who: typeof p?.who === 'string' && p.who ? p.who : CAL_PANE_ALL,
    expanded: !!p?.expanded
  }));
}

// Task Tracking's Who filter — a Set of names (empty Set means "all"),
// since more than one person can be selected at once. Carried forward
// across re-renders (dashboard stat card clicks, calendar paging, etc.)
// the same way homeCalendarViewDate is, so picking a filter doesn't get
// silently reset by an unrelated dashboard refresh.
let taskTrackingWhoFilters = new Set();
// Whether the Who filter's checklist popover is currently open — kept as
// its own flag (rather than a pure DOM class toggle) so it survives the
// full refreshDashboardHome() re-render a checkbox click triggers, same
// pattern as openProjectFilterMenuKey for the Projects table's column
// filters.
let taskTrackingWhoMenuOpen = false;

// Called from core app.js's document-level "close any open dropdown on an
// outside click" handler -- reading/writing taskTrackingWhoMenuOpen/
// homeCalendarWhoMenuOpen directly from there isn't possible (same
// read-only-imported-binding reasoning as setHomeCalendarPanes above), so
// that handler calls this instead of inlining the two checks itself.
export function closeDashboardWhoMenus(){
  if(taskTrackingWhoMenuOpen){
    taskTrackingWhoMenuOpen = false;
    document.getElementById('taskTrackingWhoMenu')?.classList.remove('open');
  }
  if(homeCalendarWhoMenuOpen){
    homeCalendarWhoMenuOpen = false;
    document.getElementById('calWhoMenu')?.classList.remove('open');
  }
}

export function renderDashboardHome(){
  const d = computeDashboardData();
  const actionItems = computeActionItems();
  const taskTracking = computeTaskTracking();
  // The Who filter's option list is built from every task currently on the
  // board (every list, before filtering) — so selecting one person never
  // makes the others disappear from the toggle row.
  const allTaskTrackingItems = [...taskTracking.overdue, ...taskTracking.dueToday, ...taskTracking.dueSoon, ...taskTracking.completedToday, ...taskTracking.readyToClose];
  const taskTrackingWhoOptions = [...new Set(allTaskTrackingItems.map(t => t.who).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const taskTrackingMatchesFilter = t => !taskTrackingWhoFilters.size || taskTrackingWhoFilters.has(t.who);
  taskTracking.overdue = taskTracking.overdue.filter(taskTrackingMatchesFilter);
  taskTracking.dueToday = taskTracking.dueToday.filter(taskTrackingMatchesFilter);
  taskTracking.dueSoon = taskTracking.dueSoon.filter(taskTrackingMatchesFilter);
  taskTracking.completedToday = taskTracking.completedToday.filter(taskTrackingMatchesFilter);
  taskTracking.readyToClose = taskTracking.readyToClose.filter(taskTrackingMatchesFilter);

  const metrics = [
    { label:'Recipes', value:d.totalRecipes, go:'recipes', module:'recipes' },
    { label:'Projects', value:d.totalProjects, go:'projects', module:'projects' },
    { label:'Materials', value:d.totalMaterials, go:'materials', module:'materials' },
    { label:'New this month', value:d.newThisMonth, go:'recipes', module:'recipes' },
    { label:'Avg yield', value:d.avgYield != null ? `${d.avgYield.toFixed(1)}<span class="dm-suffix">%</span>` : '—' },
    { label:'Versions saved', value:d.totalVersions, go:'versions', module:'recipes' }
  ];

  const trendMax = Math.max(0.0001, ...d.trend.map(t => t.avg || 0));
  const trendHtml = d.trend.map((t,i) => `
    <div class="dash-trend-bar-wrap">
      <div class="dash-trend-bar${i === d.trend.length-1 ? ' current' : ''}" style="height:${t.avg != null ? Math.max(4, Math.round(t.avg/trendMax*100)) : 2}%"></div>
      <div class="dash-trend-label">${escapeHtml(t.label)}</div>
    </div>
  `).join('');

  const recentMaterialsHtml = d.recentMaterials.length
    ? d.recentMaterials.map(m => `<div class="dash-list-row"><span>${escapeHtml(m.nameEn || 'Untitled')}</span><span class="dbl-count">${escapeHtml(formatActivityDateTime(m.createdAt) || '')}</span></div>`).join('')
    : '<div class="dash-empty">No materials yet</div>';

  const mostIteratedHtml = d.mostIterated.length
    ? d.mostIterated.map(x => `<div class="dash-list-row"><span>${escapeHtml(x.label)}</span><span class="dbl-count">${x.count} version${x.count === 1 ? '' : 's'}</span></div>`).join('')
    : '<div class="dash-empty">No saved versions yet</div>';

  const { name: greetingName } = accountDisplayFromEmail(currentUser?.email);
  const todayLabel = formatYmd(new Date());

  const doFirstCount = actionItems.filter(x => x.group === 'first').length;
  const mine = isMineScope();
  const statCards = [
    { icon:'folder', label:'Active Projects', value:d.activeProjectsCount, note:`${d.inProgressCount} In Progress`, action:'filter-active' },
    { icon:'clipboard-check', label:'Pending Review', value:d.inReviewProjectsCount, action:'filter-in-review' },
    { icon:'alert-triangle', label:'Needs Attention', value:doFirstCount, unit:'to do first', note:`${actionItems.length} in total`, action:'scroll-attention' },
    { icon:'refresh-cw', label:'Updated This Week', value:d.updatedThisWeekAll, action:'scroll-activity' }
  ];
  const statCardsHtml = statCards.map(s => `
    <button type="button" class="hd2-stat-card" data-stat-action="${s.action}">
      <span class="hd2-stat-icon">${icon(s.icon, 20)}</span>
      <span class="hd2-stat-text">
        <span class="hd2-stat-label">${escapeHtml(s.label)}</span>
        <span class="hd2-stat-value">${s.value}${s.unit ? ` <span class="hd2-stat-unit">${escapeHtml(s.unit)}</span>` : ''}</span>
        ${s.note ? `<span class="hd2-stat-note">${escapeHtml(s.note)}</span>` : ''}
      </span>
      <span class="hd2-stat-arrow">${icon('chevron-right', 16)}</span>
    </button>
  `).join('');

  // These are honest data gaps (missing products/scores/updates/prices),
  // not date-driven — see computeActionItems() for exactly what each one
  // checks. Actual due-date tracking lives in Task Tracking below instead
  // (see computeTaskTracking), sourced from Activities Updates' Next
  // Action due dates rather than being a separate fabricated system.
  const taskTrackingTodayStr = new Date().toISOString().slice(0, 10);
  const taskLineHtml = (t, showDaysLate) => {
    const late = showDaysLate ? daysBetween(t.date, taskTrackingTodayStr) : 0;
    const dateText = `${formatDateLong(t.date)}${t.time ? `, ${t.time}` : ''}`;
    return `
    <button type="button" class="task-line action-go-btn" data-item-type="project" data-item-id="${escapeHtml(t.projectId)}" data-focus-section="activities">
      <span class="task-when">${late > 0 ? `<b>${late} day${late === 1 ? '' : 's'}</b>` : ''}<span>${escapeHtml(dateText)}</span></span>
      ${t.projectImage
        ? `<img class="task-tracking-thumb" src="${escapeHtml(t.projectImage)}" alt="">`
        : `<span class="task-tracking-thumb task-tracking-thumb-empty">${icon('folder', 18)}</span>`}
      <div class="task-what" title="${escapeHtml(t.fullText || '')}">
        ${t.planText ? `<div class="task-tracking-plan-line"><span class="task-tracking-line-label">Plan:</span> ${escapeHtml(t.planText)}</div>` : ''}
        <div>${escapeHtml(t.text)}</div>
      </div>
      <span class="task-project"><span>${escapeHtml(t.projectName)}</span>${t.projectStatus ? statusPillHtml(t.projectStatus) : ''}</span>
      <span class="task-who"><b>${escapeHtml(t.who || 'No person set')}</b><span>${escapeHtml(t.where)}</span></span>
    </button>`;
  };
  // Only sections with something in them take up room; the line above names the empty ones.
  const taskSectionHtml = ({ items, title, color, note, late }) => items.length ? `
    <section class="task-section" style="--section-color:${color};">
      <div class="task-section-head"><h3>${escapeHtml(title)} ${items.length}</h3>${note ? `<span>${escapeHtml(note)}</span>` : ''}</div>
      ${items.map(t => taskLineHtml(t, late)).join('')}
    </section>` : '';
  const openTaskCount = taskTracking.overdue.length + taskTracking.dueToday.length + taskTracking.dueSoon.length;
  const taskTrackingHtml = `
    <div class="task-tracking-summary">
      ${[['Overdue', taskTracking.overdue], ['Due today', taskTracking.dueToday], ['Due soon (7 days)', taskTracking.dueSoon]]
        .filter(([, items]) => !items.length).map(([label]) => `<span>${label} 0</span>`).join('')}
    </div>
    ${openTaskCount ? '' : '<div class="dash-empty">Nothing overdue or due in the next 7 days</div>'}`
    + taskSectionHtml({ items: taskTracking.overdue, title: 'Overdue', color: 'var(--danger)', late: true })
    + taskSectionHtml({ items: taskTracking.dueToday, title: 'Due today', color: '#a8500b' })
    + taskSectionHtml({ items: taskTracking.completedToday, title: 'Completed today', color: 'var(--ok)' })
    + taskSectionHtml({ items: taskTracking.dueSoon, title: 'Due soon', color: 'var(--primary-dark)' })
    + taskSectionHtml({ items: taskTracking.readyToClose, title: 'Ready to close', color: '#5b6473', note: 'The project was cancelled. Close the task, or move it to another project.', late: true });

  // These are honest data gaps (missing products/scores/updates/prices),
  // not date-driven — see computeActionItems() for exactly what each one
  // checks. Actual due-date tracking lives in Task Tracking above instead.
  const actionItemsHtml = actionItems.length
    ? ACTION_GROUPS.map(g => ({ ...g, items: actionItems.filter(x => x.group === g.key) })).filter(g => g.items.length).map(g => `
        <div class="attn-group attn-${g.key}${openActionGroups.has(g.key) ? ' open' : ''}${g.key === 'first' && showAllDoFirst ? ' all' : ''}">
          <button type="button" class="attn-head" data-attn-group="${g.key}" aria-expanded="${openActionGroups.has(g.key)}">
            <span class="attn-count">${g.items.length}</span>
            <span class="attn-words"><span class="attn-title">${escapeHtml(g.title)}</span><span class="attn-note">${escapeHtml(g.note)}</span></span>
            <span class="attn-chevron">${icon('chevron-down', 16)}</span>
          </button>
          <div class="attn-list">${g.items.map((item, i) => `
            <div class="action-item${g.key === 'first' && i >= DO_FIRST_SHOWN ? ' attn-extra' : ''}">
              ${g.key === 'first' ? `<span class="attn-prio">${priorityTextHtml(item.priority)}</span>` : ''}
              <div class="action-item-body">
                <div class="action-item-title">${escapeHtml(item.title)}</div>
                ${item.subject ? `<div class="action-item-subject">${escapeHtml(item.subject)}</div>` : ''}
              </div>
              <button class="btn btn-sm action-go-btn${g.key === 'monthly' ? ' action-quick-btn' : ''}" data-item-type="${escapeHtml(item.itemType)}" data-item-id="${escapeHtml(item.itemId)}">${g.key === 'monthly' ? '+ Update' : 'Open'}</button>
            </div>`).join('')}${g.key === 'first' && g.items.length > DO_FIRST_SHOWN ? `
            <button type="button" class="btn btn-sm attn-more" data-attn-all data-total="${g.items.length}">${showAllDoFirst ? 'Show fewer' : `Show all ${g.items.length}`}</button>` : ''}
          </div>
        </div>`).join('')
    : `<div class="dash-empty">Nothing needs attention right now ${icon('party-popper', 14)}</div>`;

  const mergedActivityHtml = d.mergedRecentActivity.length
    ? d.mergedRecentActivity.map(item => `
        <div class="dash-activity-row action-go-btn" role="button" tabindex="0" data-item-type="${item.type}" data-item-id="${escapeHtml(item.id)}" style="cursor:pointer;">
          <div class="dash-activity-name">${icon(item.icon, 14)} ${escapeHtml(item.name)}</div>
          <div class="dash-activity-time">${escapeHtml(formatActivityDateTime(item.updatedAt) || '')}</div>
        </div>
      `).join('')
    : '<div class="dash-empty">No activity yet</div>';

  const activeProjectsTableHtml = d.topActiveProjects.length
    ? `
      <div class="dash-table-scroll">
      <table class="dash-projects-table">
        <thead><tr><th>Project</th><th>Customer</th><th>Progress</th><th>Status</th><th>Next action</th><th></th></tr></thead>
        <tbody>
          ${d.topActiveProjects.map(p => `
            <tr>
              <td><b>${escapeHtml(p.name || 'Untitled project')}</b></td>
              <td>${escapeHtml(p.customerName || '—')}</td>
              <td>
                <div class="proj-status-bar-track" style="max-width:120px;"><div class="proj-status-bar-fill" style="width:${projectProgressPct(p)}%;background:var(--accent);"></div></div>
                <span class="dash-progress-pct">${projectProgressPct(p)}%</span>
              </td>
              <td>${statusPillHtml(p.status || 'Not Started')}</td>
              <td class="dash-next-action">${escapeHtml(projectNextAction(p))}</td>
              <td><button class="btn btn-sm action-go-btn" data-item-type="project" data-item-id="${escapeHtml(p.id)}">View</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      </div>
    `
    : `<div class="dash-empty">${isMineScope() && myTableOnlyReview ? 'No projects of yours are in review' : 'No active projects right now'}</div>`;

  const pipelineHtml = d.productsByStage.length
    ? `<div class="pipeline-funnel">${d.productsByStage.map((g,i) => `
        ${i > 0 ? '<div class="pipeline-chevron">›</div>' : ''}
        <div class="pipeline-step">
          <div class="pipeline-step-count">${g.count}</div>
          <div class="pipeline-step-label">${escapeHtml(g.label)}</div>
        </div>
      `).join('')}</div>`
    : '<div class="dash-empty">No products in the pipeline yet</div>';

  const parts = {};
  parts.kpi = `<div class="hd2-stats">${statCardsHtml}</div>`;
  parts.attention = `
    <div class="dash-card" id="needsAttentionCard">
      <div class="dash-card-title">Needs Attention</div>
      ${actionItemsHtml}
    </div>`;
  parts.followup = `<div id="homeFollowUp">${followUpCardHtml()}</div>`;
  parts.recent = `
    <div class="dash-card" id="recentActivityCard">
      <div class="home-card-head">
        <div class="dash-card-title">${showWeekActivity ? `Updated this week (${d.updatedThisWeekAll})` : 'Recent Activity'}</div>
        ${showWeekActivity ? '<button type="button" class="btn btn-sm" data-home-recent>Show recent only</button>' : ''}
      </div>
      <div class="${showWeekActivity ? 'home-week-list' : ''}">${mergedActivityHtml}</div>
    </div>`;
  parts.alerts = `<div id="homeAlerts">${homeAlertsHtml()}</div>`;
  const tableTitle = !mine ? 'Active Projects'
    : myTableOnlyReview ? `My projects in review (${d.topActiveProjects.length})` : `My active projects (${d.topActiveProjects.length})`;
  parts.projects = `
    <div class="dash-card" id="homeProjectsCard" style="margin-bottom:14px;">
      <div class="home-card-head">
        <div class="dash-card-title">${tableTitle}</div>
        ${mine && myTableOnlyReview ? '<button type="button" class="btn btn-sm" data-home-table-all>Show all active</button>' : ''}
      </div>
      ${activeProjectsTableHtml}
    </div>`;
  const open = analyticsOpen();
  parts.analytics = `
    <div class="home-analytics" id="analyticsSection">
      <div class="dash-card home-analytics-head">
        <h2 class="dash-card-title">Analytics</h2>
        <button type="button" class="btn btn-sm" data-home-analytics aria-expanded="${open}">${open ? 'Hide' : 'Show'}</button>
      </div>
      ${open ? analyticsHtml() : ''}
    </div>`;

  function analyticsHtml(){ return `
      <div class="dash-metrics">
        ${metrics.map(m => m.go && hasModuleAccess(m.module) ? `
          <button type="button" class="dash-metric dash-metric-go" data-metric="${m.go}">
            <div class="dash-metric-label">${escapeHtml(m.label)}</div>
            <div class="dash-metric-value">${m.value}</div>
            <span class="dash-metric-arrow">${icon('chevron-right', 14)}</span>
          </button>` : `
          <div class="dash-metric">
            <div class="dash-metric-label">${escapeHtml(m.label)}</div>
            <div class="dash-metric-value">${m.value}</div>
          </div>`).join('')}
      </div>

      <div class="dash-row">
        <div class="dash-card">
          <div class="dash-card-title">By Country / Region</div>
          ${renderCountryBarList(d.byCountry)}
        </div>
      </div>

      <div class="dash-row">
        <div class="dash-card">
          <div class="dash-card-title">Recipes by sales rep</div>
          ${renderBarList(d.bySalesRep)}
        </div>
        <div class="dash-card">
          <div class="dash-card-title">Most-used materials</div>
          ${renderBarList(d.materialUsage, 'alt')}
        </div>
        <div class="dash-card">
          <div class="dash-card-title">Top customers</div>
          ${renderBarList(d.byCustomer, 'alt')}
        </div>
      </div>

      <div class="dash-row">
        <div class="dash-card">
          <div class="dash-card-title">Test acceptance rate, last 6 months${d.avgTrialScorePct != null ? ` <span class="dbl-count">(avg ${d.avgTrialScorePct}%)</span>` : ''}</div>
          ${d.trend.some(t => t.avg != null) ? `<div class="dash-trend">${trendHtml}</div>` : '<div class="dash-empty">No scored test results yet</div>'}
        </div>
        <div class="dash-card" id="mostIteratedCard">
          <div class="dash-card-title">Most-iterated recipes</div>
          ${mostIteratedHtml}
        </div>
      </div>

      <div class="dash-row">
        <div class="dash-card">
          <div class="dash-card-title">Recently added materials</div>
          ${recentMaterialsHtml}
        </div>
      </div>`; }
  parts.tasks = `
      <div class="dash-card" id="taskTrackingCard" style="margin-bottom:14px;">
        <div class="cal-header-bar">
          <div class="dash-card-title" style="margin-bottom:0;">Task Tracking</div>
          <div class="cal-nav">
            <button type="button" class="btn btn-sm btn-primary" id="taskTrackingAddBtn" title="Add a new task/activity, due today">${icon('plus', 12)} Add Task</button>
            <div class="task-tracking-who-filter-wrap">
              <button type="button" class="btn btn-sm${taskTrackingWhoFilters.size ? ' active' : ''}" id="taskTrackingWhoTrigger">
                Who${taskTrackingWhoFilters.size ? ` (${taskTrackingWhoFilters.size})` : ''} ${icon('chevron-down', 12)}
              </button>
              <div class="proj-col-filter-menu${taskTrackingWhoMenuOpen ? ' open' : ''}" id="taskTrackingWhoMenu">
                ${taskTrackingWhoOptions.length ? `
                <div class="proj-col-filter-values">
                  ${taskTrackingWhoOptions.map(w => `
                    <label class="proj-col-filter-item">
                      <input type="checkbox" class="task-tracking-who-cb" value="${escapeHtml(w)}" ${taskTrackingWhoFilters.has(w) ? 'checked' : ''}>
                      ${escapeHtml(w)}
                    </label>
                  `).join('')}
                </div>
                ${taskTrackingWhoFilters.size ? `<button type="button" class="btn btn-sm" id="taskTrackingClearFilters" style="margin-top:6px;width:100%;">Clear filter</button>` : ''}
                ` : `<div class="dash-empty" style="padding:4px;">No one assigned yet</div>`}
              </div>
            </div>
          </div>
        </div>
        ${taskTrackingHtml}
      </div>`;
  parts.calendar = renderCalendarCardHtml(homeCalendarViewDate, computeCalendarEvents());

  return `
    <div class="home-dashboard">
      <h1 class="visually-hidden">Home</h1>
      <div class="hd2-greeting">
        <div>
          <div class="hd2-hello">Hello, ${escapeHtml(greetingName || 'there')}</div>
          <div class="hd2-sub">Your work overview · ${escapeHtml(todayLabel)}</div>
        </div>
        <div class="home-head-tools">
          ${scopeSwitchHtml()}
          <button type="button" class="btn btn-sm" id="homeCustomizeBtn">Customize</button>
        </div>
        ${workNameHtml()}
      </div>

      <div class="hd2-searchrow">
        <input type="text" class="hd2-search" id="hdSearchInput" aria-label="Search recipes, projects and materials" placeholder="Search recipes, projects, materials…">
        <div class="hd2-create-wrap">
          <button type="button" class="btn btn-primary" id="hdCreateBtn">+ Create ${icon('chevron-down', 14)}</button>
          <div class="hd2-create-menu" id="hdCreateMenu">
            <button type="button" class="navbar-account-menu-item" id="hdCreateRecipeBtn">${icon('file-text')} New Recipe</button>
            <button type="button" class="navbar-account-menu-item" id="hdCreateProjectBtn">${icon('folder')} New Project</button>
          </div>
        </div>
      </div>

      ${arrangeHome(parts)}
    </div>
  `;
}

export function refreshDashboardHome(){
  const main = document.getElementById('mainArea');
  main.innerHTML = renderDashboardHome();
  wireDashboardHome();
  playContentTransition(main);
}

export function wireDashboardHome(){
  const main = document.getElementById('mainArea');

  document.getElementById('calToday')?.addEventListener('click', () => {
    homeCalendarViewDate = new Date();
    refreshDashboardHome();
  });
  document.getElementById('calPrevPeriod')?.addEventListener('click', () => {
    homeCalendarViewDate = calStepView(homeCalendarViewDate, homeCalendarViewMode, -1);
    refreshDashboardHome();
  });
  document.getElementById('calNextPeriod')?.addEventListener('click', () => {
    homeCalendarViewDate = calStepView(homeCalendarViewDate, homeCalendarViewMode, 1);
    refreshDashboardHome();
  });
  document.getElementById('calMorePanes')?.addEventListener('click', () => {
    setAllCalendarWindows(!allCalendarWindows());
    refreshDashboardHome();
  });
  document.querySelectorAll('[data-cal-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      setCalView(btn.dataset.calView);
      refreshDashboardHome();
    });
  });
  document.querySelectorAll('[data-cal-jump-month]').forEach(btn => {
    btn.addEventListener('click', () => {
      homeCalendarViewDate = new Date(homeCalendarViewDate.getFullYear(), parseInt(btn.dataset.calJumpMonth, 10), 1);
      setCalView('month');
      refreshDashboardHome();
    });
  });
  document.getElementById('calWhoTrigger')?.addEventListener('click', e => {
    e.stopPropagation();
    homeCalendarWhoMenuOpen = !homeCalendarWhoMenuOpen;
    refreshDashboardHome();
  });
  document.getElementById('calWhoMenu')?.addEventListener('click', e => e.stopPropagation());
  main.querySelectorAll('.cal-who-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      if(cb.checked) homeCalendarWhoFilters.add(cb.value);
      else homeCalendarWhoFilters.delete(cb.value);
      refreshDashboardHome();
    });
  });
  document.getElementById('calWhoSelectAll')?.addEventListener('change', e => {
    // Reads the checkboxes already on the page (== allWhoValues) rather
    // than recomputing that list here -- same set either way, but this
    // way there's only one place (renderCalendarCardHtml) that decides
    // what counts as "everyone".
    const allValues = [...main.querySelectorAll('.cal-who-cb')].map(cb => cb.value);
    if(e.target.checked) allValues.forEach(v => homeCalendarWhoFilters.add(v));
    else homeCalendarWhoFilters.clear();
    refreshDashboardHome();
  });
  document.getElementById('calClearWhoFilters')?.addEventListener('click', () => {
    homeCalendarWhoFilters.clear();
    refreshDashboardHome();
  });
  main.querySelectorAll('.cal-pane-who-select').forEach(sel => {
    sel.addEventListener('change', () => {
      const pane = homeCalendarPanes.find(p => p.id === sel.dataset.calPaneId);
      if(pane) pane.who = sel.value;
      saveCalendarPanes();
      refreshDashboardHome();
    });
  });
  main.querySelectorAll('.cal-pane-remove').forEach(btn => {
    btn.addEventListener('click', () => {
      homeCalendarPanes = homeCalendarPanes.filter(p => p.id !== btn.dataset.calPaneId);
      saveCalendarPanes();
      refreshDashboardHome();
    });
  });
  main.querySelectorAll('.cal-pane-expand-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const pane = homeCalendarPanes.find(p => p.id === btn.dataset.calPaneId);
      if(pane) pane.expanded = !pane.expanded;
      saveCalendarPanes();
      refreshDashboardHome();
    });
  });
  document.getElementById('calAddPane')?.addEventListener('click', () => {
    homeCalendarPanes.push({ id: uid(), who: CAL_PANE_ALL });
    setAllCalendarWindows(true);   // or the new window would be folded away at once
    saveCalendarPanes();
    refreshDashboardHome();
  });
  // Month/Week's day cells (empty space, not an existing event chip --
  // those already navigate to their own project via .action-go-btn) and
  // Day view's own "+ Add Plan" button both start the same quick-add flow
  // (see quickAddCalendarPlan in projects.js): a blank entry on the
  // Unassigned bucket project, opened straight into the Update Activity
  // popup to fill in. Delegated on `main` (not queried per-cell) since a
  // click on a chip still bubbles up through its cell.
  main.querySelectorAll('.cal-cell-clickable').forEach(cell => {
    cell.addEventListener('click', e => {
      if(e.target.closest('.cal-event-wrap')) return;
      quickAddCalendarPlan(cell.dataset.calDate);
    });
  });
  main.querySelectorAll('.cal-day-add-btn').forEach(btn => {
    btn.addEventListener('click', () => quickAddCalendarPlan(btn.dataset.calDate));
  });

  // Same quick-add flow as clicking an empty calendar cell (see the
  // .cal-cell-clickable/.cal-day-add-btn wiring right above) -- a blank
  // entry on the Unassigned bucket project, dated today since there's no
  // specific cell to take the date from here, opened straight into the
  // Update Activity popup to fill in (including moving it off Unassigned
  // once a project's picked).
  document.getElementById('taskTrackingAddBtn')?.addEventListener('click', () => {
    quickAddCalendarPlan(new Date().toISOString().slice(0, 10));
  });
  document.getElementById('taskTrackingWhoTrigger')?.addEventListener('click', e => {
    e.stopPropagation();
    taskTrackingWhoMenuOpen = !taskTrackingWhoMenuOpen;
    refreshDashboardHome();
  });
  document.getElementById('taskTrackingWhoMenu')?.addEventListener('click', e => e.stopPropagation());
  main.querySelectorAll('.task-tracking-who-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      if(cb.checked) taskTrackingWhoFilters.add(cb.value);
      else taskTrackingWhoFilters.delete(cb.value);
      refreshDashboardHome();
    });
  });
  document.getElementById('taskTrackingClearFilters')?.addEventListener('click', () => {
    taskTrackingWhoFilters.clear();
    refreshDashboardHome();
  });

  main.querySelector('[data-attn-all]')?.addEventListener('click', e => {
    showAllDoFirst = !showAllDoFirst;
    e.currentTarget.closest('.attn-group').classList.toggle('all', showAllDoFirst);
    e.currentTarget.textContent = showAllDoFirst ? 'Show fewer' : `Show all ${e.currentTarget.dataset.total}`;
  });
  main.querySelectorAll('[data-attn-group]').forEach(head => {
    head.addEventListener('click', () => {
      const key = head.dataset.attnGroup;
      const open = !openActionGroups.has(key);
      if(open) openActionGroups.add(key); else openActionGroups.delete(key);
      head.parentElement.classList.toggle('open', open);
      head.setAttribute('aria-expanded', String(open));
    });
  });
  main.querySelectorAll('.action-go-btn').forEach(el => {
    el.addEventListener('click', () => {
      const type = el.dataset.itemType, id = el.dataset.itemId;
      if(type === 'project'){
        openProjectFromDashboard(id, el.dataset.focusSection);
        // "+ Update": straight into the Monthly Update box
        if(el.classList.contains('action-quick-btn')) document.querySelector(`#projectsList tbody[data-project-id="${CSS.escape(id)}"] [data-role="quick-monthly-update"]`)?.click();
      }
      else if(type === 'trial') openTrialFromDashboard(id);
      else if(type === 'material') openMaterialFromDashboard(id);
      else if(type === 'recipe') openRecipeFromDashboard(id);
    });
    // a row that is not a real button still has to answer to Enter and Space
    if(el.getAttribute('role') === 'button') el.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); el.click(); } });
  });

  main.querySelectorAll('.hd2-stat-card').forEach(el => {
    el.addEventListener('click', () => {
      const action = el.dataset.statAction;
      if(action === 'filter-active' || action === 'filter-in-review'){
        // the Projects page cannot filter to "PD or Owner is me", so My Work answers with its own table
        if(isMineScope()){
          myTableOnlyReview = action === 'filter-in-review';
          showHomeBox('projects', 'homeProjectsCard');
        }else openProjectsTab(action === 'filter-active' ? 'Active' : 'In Review');
      }else if(action === 'scroll-attention'){
        showHomeBox('attention', 'needsAttentionCard');
      }else if(action === 'scroll-activity'){
        showWeekActivity = true;
        showHomeBox('recent', 'recentActivityCard');
      }
    });
  });

  main.querySelectorAll('[data-home-scope]').forEach(btn => {
    btn.addEventListener('click', () => {
      setScope(btn.dataset.homeScope);
      showWeekActivity = false;
      myTableOnlyReview = false;
      refreshDashboardHome();
    });
  });
  document.getElementById('homeWorkName')?.addEventListener('change', e => {
    setWorkName(e.target.value);
    refreshDashboardHome();
  });
  document.getElementById('homeCustomizeBtn')?.addEventListener('click', () => openHomeCustomize(refreshDashboardHome));
  main.querySelector('[data-home-recent]')?.addEventListener('click', () => {
    showWeekActivity = false;
    refreshDashboardHome();
  });
  main.querySelector('[data-home-table-all]')?.addEventListener('click', () => {
    myTableOnlyReview = false;
    refreshDashboardHome();
  });
  main.querySelector('[data-home-analytics]')?.addEventListener('click', () => {
    setAnalyticsOpen(!analyticsOpen());
    refreshDashboardHome();
    document.querySelector('[data-home-analytics]')?.focus({ preventScroll: true });
  });
  main.querySelectorAll('[data-metric]').forEach(btn => {
    btn.addEventListener('click', () => {
      const go = btn.dataset.metric;
      if(go === 'versions') document.getElementById('mostIteratedCard')?.scrollIntoView({ behavior:'smooth', block:'start' });
      else if(go === 'projects') openProjectsTab('All');
      else{
        setMainFeatureView(go === 'materials' ? 'materials' : 'recipesList');
        renderMain();
        renderSidebar();
        window.scrollTo(0, 0);
      }
    });
  });

  // The sidebar is hidden on the Home dashboard now, so this can't just
  // mirror into it like before — instead it hands off to the full-page
  // Recipes view on the first keystroke and refocuses that view's own
  // search box so typing can continue uninterrupted.
  const searchInputHome = document.getElementById('hdSearchInput');
  searchInputHome?.addEventListener('input', () => {
    const query = searchInputHome.value;
    setMainFeatureView('recipesList');
    renderMain();
    renderSidebar();
    const newInput = document.getElementById('recipesListSearchInput');
    if(newInput){
      newInput.value = query;
      newInput.focus();
      newInput.setSelectionRange(query.length, query.length);
      renderRecipesListGrid();
    }
  });

  const createBtn = document.getElementById('hdCreateBtn');
  const createMenu = document.getElementById('hdCreateMenu');
  createBtn?.addEventListener('click', e => {
    e.stopPropagation();
    createMenu.classList.toggle('open');
  });
  document.getElementById('hdCreateRecipeBtn')?.addEventListener('click', () => {
    createMenu.classList.remove('open');
    createNewRecipe();
  });
  document.getElementById('hdCreateProjectBtn')?.addEventListener('click', () => {
    createMenu.classList.remove('open');
    setMainFeatureView('projects');
    renderMain();
    renderSidebar();
    document.getElementById('btnAddProject')?.click();
  });
}

function openProjectsTab(tab){
  setProjectStatusFilter(tab);
  setMainFeatureView('projects');
  renderMain();
  renderSidebar();
}
// draw the page again, with the box even if it is switched off in Customize, and bring it into view
function showHomeBox(key, id){
  peekWidget(key);
  refreshDashboardHome();
  document.getElementById(id)?.scrollIntoView({ behavior:'smooth', block:'start' });
}

// "Go" targets for dashboard action items / the Active Projects table —
// open the relevant feature view already expanded (and, for a project,
// filtered down to it) instead of just dropping the user on an unfiltered
// list they'd have to search through themselves.
function openProjectFromDashboard(projectId, focusSection){
  setMainFeatureView('projects');
  renderMain();
  renderSidebar();
  projectExpandedIds.add(projectId);
  renderProjectsList();
  window.scrollTo(0, 0);
  if(focusSection === 'activities'){
    document.getElementById(`activities-updates-${projectId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
function openTrialFromDashboard(trialId){
  setMainFeatureView('trials');
  renderMain();
  renderSidebar();
  trialExpandedIds.add(trialId);
  renderTrialsList();
}
function openMaterialFromDashboard(materialId){
  const m = ingredientMaster.find(x => x.id === materialId);
  setMainFeatureView('materials');
  renderMain();
  renderSidebar();
  const input = document.getElementById('materialSearchInput');
  if(input && m && m.nameEn) input.value = m.nameEn;
  renderMaterialTable();
}
export function openRecipeFromDashboard(recipeId){
  openRecipe(recipeId);
  setMainFeatureView(null);
  renderMain();
  renderSidebar();
}

// Persists homeCalendarPanes to this account's own My Profile doc --
// called after every add/remove/who-change/expand-toggle so the layout
// survives a refresh or switching devices, same document
// attachMyProfileListener reads it back from. Silently a no-op while
// signed out (shouldn't happen in practice, since the calendar only
// renders once signed in, but cheap to guard anyway).
function saveCalendarPanes(){
  if(!currentUser) return;
  setDoc(doc(userProfilesCol, currentUser.uid), { calendarPanes: homeCalendarPanes }, { merge: true })
    .catch(err => console.error('Forge: failed to save calendar panes', err));
}

export function goHome(){
  closeRecipe();
  setMainFeatureView(null);
  renderMain();
  renderSidebar();
}
