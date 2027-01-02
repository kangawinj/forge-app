// The top of a project's own page: the development stage bar, the three summary boxes and the More menu.
import { escapeHtml, icon, formatDateLong, bangkokTodayStr } from './app.js';
import { migrateMonthlyUpdate, PROJECT_DEV_STAGES } from './projects-data.js';

// p.devStage is the stage someone picked; a project nobody has picked one for shows every step in grey
export function devStageBarHtml(p){
  const now = PROJECT_DEV_STAGES.indexOf(p.devStage);
  return `<div class="proj-stages" role="group" aria-label="Development stage">${PROJECT_DEV_STAGES.map((stage, i) => `
    <button type="button" class="proj-stage${i < now ? ' done' : i === now ? ' now' : ''}" data-role="set-dev-stage" data-stage="${stage}" aria-pressed="${i === now}" title="${i === now ? 'Current stage. Press again to clear it' : `Set ${stage} as the current stage`}">
      <span class="proj-stage-dot">${i < now ? icon('check', 14) : i + 1}</span><span class="proj-stage-name">${stage}</span>
    </button>`).join('')}</div>`;
}

// The newest activity update that has a Next Action written in it
function latestNextAction(p){
  return (p.monthlyUpdates || []).map(migrateMonthlyUpdate).filter(u => u.nextAction.trim())
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')))[0] || null;
}

function countdown(p){
  if(!p.targetEndDate || p.status === 'Completed' || p.status === 'Cancelled') return { text: '', late: false };
  const days = Math.round((new Date(p.targetEndDate + 'T00:00:00') - new Date(bangkokTodayStr() + 'T00:00:00')) / 86400000);
  if(Number.isNaN(days)) return { text: '', late: false };
  const many = n => `${n} day${n === 1 ? '' : 's'}`;
  return { text: days === 0 ? 'Due today' : days > 0 ? `${many(days)} left` : `${many(-days)} overdue`, late: days < 0 };
}

// addBtn(label, selector): the page's "Add" link, which opens the form with the cursor in that field
export function projectSummaryHtml(p, addBtn){
  const next = latestNextAction(p);
  const nextSub = next ? [
    next.nextActionOwner || next.nextActionWho,
    next.nextActionDue ? `due ${formatDateLong(next.nextActionDue)}` : '',
    next.date ? `from the ${formatDateLong(next.date)} update` : ''
  ].filter(Boolean).join(' · ') : '';
  const left = countdown(p);
  const person = (label, value, selector) => `<span>${label}: ${value ? escapeHtml(value) : addBtn(label, selector)}</span>`;
  const tile = (cls, title, value, sub) => `
    <div class="proj-tile ${cls}">
      <div class="proj-tile-title">${title}</div>
      <div class="proj-tile-value">${value}</div>
      ${sub ? `<div class="proj-tile-sub">${sub}</div>` : ''}
    </div>`;
  return `<div class="proj-summary">
    ${tile('next', 'Next action',
      next ? escapeHtml(next.nextAction) : '<button type="button" class="project-add" data-role="add-next-action" aria-label="Add Next action">+ Add</button>',
      escapeHtml(nextSub))}
    ${tile(left.late ? 'late' : '', 'Target date',
      p.targetEndDate ? escapeHtml(formatDateLong(p.targetEndDate)) : addBtn('Target date', '.proj-target-end-date'),
      left.text)}
    ${tile('', 'Responsible',
      p.responsiblePerson ? `${escapeHtml(p.responsiblePerson)} (PD)` : addBtn('Responsible (PD)', '.proj-responsible'),
      `${person('Owner', p.ownerSalesRep, '.proj-owner')} · ${person('Factory rep', p.factorySalesRep, '.proj-factory-rep')}`)}
  </div>`;
}

export function projectMoreHtml(itemsHtml){
  return `<div class="proj-more">
    <button type="button" class="btn" data-role="project-more" aria-haspopup="true" aria-expanded="false">${icon('ellipsis')} More</button>
    <div class="proj-more-menu" hidden>${itemsHtml}</div>
  </div>`;
}

export function wireProjectMore(root){
  const button = root.querySelector('[data-role="project-more"]');
  if(!button) return;
  const menu = button.nextElementSibling;
  const close = () => {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const outside = e => { if(!button.contains(e.target) && !menu.contains(e.target)) close(); };
  const onKey = e => { if(e.key === 'Escape'){ close(); button.focus(); } };
  button.addEventListener('click', () => {
    if(!menu.hidden){ close(); return; }
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', onKey, true);
  });
  menu.addEventListener('click', close);   // after the item's own handler
}
