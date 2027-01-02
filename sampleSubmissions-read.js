// Sample Submissions on a computer: the list on the left, and the chosen submission shown as plain text (not as a greyed-out
// form) on the right. The form itself, the samples table and everything that happens on a click stay in sampleSubmissions.js.
import { EMPTY, escapeHtml, icon, bangkokTodayStr } from './app.js';
import { sampleIdFor, sampleProductName } from './sampleSubmissions-data.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dateParts = iso => /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
function fmtDate(iso){
  const m = dateParts(iso);
  return m ? `${m[1]} ${MONTHS[+m[2] - 1].slice(0, 3)} ${+m[3]}` : '';
}
const countText = n => `${n} sample${n === 1 ? '' : 's'}`;

/* ---------- the list ---------- */
// latest presentation first; a submission without a date yet (a new one) comes before them all
export function submissionsByDate(list){
  const key = s => dateParts(s.presentDate) ? s.presentDate.slice(0, 10) : '9999';
  return [...list].sort((a, b) => key(b).localeCompare(key(a)) || String(b.formNo || '').localeCompare(String(a.formNo || '')) || (b.updatedAt || 0) - (a.updatedAt || 0));
}
// Where a submission stands, worked out from what is already filled in
export function submissionStatus(s, today){
  if((s.samples || []).some(r => [r.customerComment, r.feedback, r.decision].some(v => String(v || '').trim()))) return { key: 'feedback', label: 'Feedback received' };
  const day = d => dateParts(d) ? d.slice(0, 10) : '';
  const presented = day(s.presentDate) <= today ? day(s.presentDate) : '';
  const since = presented || day(s.receivedByDate);
  if(since){
    const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(since)) / 86400000));
    return { key: 'waiting', label: `Waiting feedback${days ? ` · ${days} day${days === 1 ? '' : 's'}` : ''}` };
  }
  return String(s.trackingNo || '').trim() ? { key: 'sent', label: 'Sent' } : { key: 'preparing', label: 'Preparing' };
}
export function statusChipHtml(s){
  const st = submissionStatus(s, bangkokTodayStr());
  return `<span class="ssub-status ${st.key}">${st.label}</span>`;
}
export const isWaitingFeedback = s => submissionStatus(s, bangkokTodayStr()).key === 'waiting';
export function statusFiltersHtml(list, waitingOnly){
  if(!list.length) return '';
  const btn = (value, label, on) => `<button type="button" class="ssub-filter" data-ssub-waiting="${value}" aria-pressed="${on}">${label}</button>`;
  return btn(0, `All ${list.length}`, !waitingOnly) + btn(1, `Waiting feedback ${list.filter(isWaitingFeedback).length}`, waitingOnly);
}
export function sideListHtml(list, { selectedId, editingId, search, waitingOnly }){
  const words = (search || '').toLowerCase().split(/\s+/).filter(Boolean);
  const found = submissionsByDate(list).filter(s => {
    if(waitingOnly && !isWaitingFeedback(s)) return false;
    const text = [s.formNo, s.customer, s.destination, s.projectLead].join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
  if(!found.length) return list.length ? `<div class="ssub-side-empty">${words.length ? 'No submission matches the search' : 'Nothing is waiting for feedback'}</div>` : '';
  let month = null;
  return found.map(s => {
    const m = dateParts(s.presentDate);
    const title = m ? `${MONTHS[+m[2] - 1]} ${m[1]}` : 'No date yet';
    const head = title === month ? '' : `${month === null ? '' : '</div>'}<h2>${title}</h2><div class="ssub-side-group">`;
    month = title;
    return `${head}
      <button type="button" class="ssub-pick" data-pick-submission="${escapeHtml(s.id)}"${s.id === selectedId ? ' aria-current="true"' : ''}>
        <span class="ssub-pick-name">${escapeHtml(s.customer || 'No customer yet')}</span>
        <span class="ssub-pick-info"><span>${escapeHtml(s.formNo || 'No number yet')}, ${countText((s.samples || []).length)}</span><span>${s.id === editingId ? '<b>Editing</b>' : (m ? `${MONTHS[+m[2] - 1].slice(0, 3)} ${+m[3]}` : '')}</span></span>
        ${statusChipHtml(s)}
      </button>`;
  }).join('') + '</div>';
}

/* ---------- the chosen submission ---------- */
// Edit (Save to Drive while editing) with everything else in the ... menu; used by the wide and the narrow header alike
export function headActionsHtml({ isEditing, shipOn, size = '' }){
  return `
      <div class="ssub-head-actions">
        <div class="ssub-more">
          <button type="button" class="btn${size}" data-role="more" aria-label="More" aria-haspopup="menu" aria-expanded="false" title="More">${icon('ellipsis', 18)}</button>
          <div class="ssub-more-menu" role="menu" hidden>
            <button type="button" role="menuitem" data-role="print-submission">${icon('printer', 15)} Print</button>
            <button type="button" role="menuitem" data-role="duplicate-submission" title="Make a new submission with the same content">${icon('copy', 15)} Duplicate</button>
            <button type="button" role="menuitem" data-role="excel-submission" title="Download this submission and its samples as an Excel file">${icon('download', 15)} Export Excel</button>
            ${shipOn ? `
            <button type="button" role="menuitem" data-role="ship-doc" data-kind="packing">${icon('clipboard-check', 15)} Packing List</button>
            <button type="button" role="menuitem" data-role="ship-doc" data-kind="invoice">${icon('clipboard-check', 15)} Sample Invoice</button>` : ''}
            ${isEditing ? `<button type="button" role="menuitem" class="danger" data-role="delete-submission">${icon('x', 15)} Delete</button>` : ''}
          </div>
        </div>
        ${isEditing
          ? `<button type="button" class="btn btn-primary${size}" data-role="save-submission" title="Save in Forge and write the submission's Excel file into the Drive folder on this computer">Save to Drive</button>`
          : `<button type="button" class="btn btn-primary${size}" data-role="edit-submission">Edit</button>`}
      </div>`;
}
export function readHeaderHtml(ms, { isEditing, shipOn }){
  return `
    <div class="ssub-head">
      <div class="ssub-head-name">
        <h2>${escapeHtml(ms.customer || 'No customer yet')}</h2>
        <div>${escapeHtml(ms.formNo || 'Form No. is assigned automatically')}${isEditing ? '<span class="ssub-editing">Editing</span>' : ''}</div>
      </div>
      ${headActionsHtml({ isEditing, shipOn })}
    </div>`;
}
export function wireMoreMenu(block){
  const btn = block.querySelector('[data-role="more"]');
  if(!btn) return;
  const menu = block.querySelector('.ssub-more-menu');
  const close = () => {
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const outside = e => { if(!e.target.closest('.ssub-more')) close(); };
  const onKey = e => { if(e.key === 'Escape'){ e.stopPropagation(); close(); btn.focus(); } };
  btn.addEventListener('click', () => {
    if(!menu.hidden){ close(); return; }
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', onKey, true);
  });
  menu.addEventListener('click', e => { if(e.target.closest('button')) close(); });
}

// every field is listed; one that is still empty shows a dash
function facts(rows){
  return `<dl class="ssub-facts">${rows.map(([label, value, wide]) => {
    const text = String(value ?? '').trim();
    return `<div class="ssub-fact${wide && text.length > 40 ? ' wide' : ''}"><dt>${label}</dt><dd${text ? '' : ' class="none"'}>${text ? escapeHtml(text) : EMPTY}</dd></div>`;
  }).join('')}</dl>`;
}
const signed = (name, date) => [name, fmtDate(date)].filter(v => String(v || '').trim()).join(', ');
const dateTime = v => dateParts(v) ? [fmtDate(v), String(v).slice(11, 16)].filter(Boolean).join(', ') : v;

export function readSectionHtml(ms, { shipOn, activity, samplesTable }){
  const docs = ms.docs, tax = docs.taxInvoiceDetails || {};
  const picked = [docs.specification && 'Specification', docs.quotation && 'Quotation', docs.taxInvoice && 'Tax Invoice', docs.other && 'Other documents'].filter(Boolean).join(', ');
  return `
    ${facts([
      ['Destination', ms.destination], ['Presented', fmtDate(ms.presentDate)], ['Expected receipt', fmtDate(ms.expectedReceipt)],
      ['Project lead', ms.projectLead], ['Coordinator', ms.coordinator],
      ['Delivery company', ms.deliveryCompany, true], ['Delivery location', ms.deliveryLocation, true], ['Docs requested', picked, true],
      ...(docs.other ? [['Other documents', docs.otherDetails, true]] : []),
      ['Purpose', ms.purpose, true], ['Prepared by', signed(ms.preparedByName, ms.docDate)], ['Received by', signed(ms.receivedByName, ms.receivedByDate)]
    ])}
    ${docs.taxInvoice ? `<h3 class="ssub-h3">Tax invoice</h3>${facts([
      ['Carrier / shipper', tax.carrierName], ['Flight no.', tax.flightNo], ['Port of loading', tax.portOfLoading], ['Port of destination', tax.portOfDestination],
      ['Departure (origin time)', dateTime(tax.departureDateTime)], ['Arrival (destination time)', dateTime(tax.arrivalDateTime)]
    ])}` : ''}
    ${samplesTable}
    ${String(ms.notes || '').trim() ? `<h3 class="ssub-h3">Notes</h3><p class="ssub-notes ssub-fact">${escapeHtml(ms.notes)}</p>` : ''}
    ${shipOn ? `<h3 class="ssub-h3">Shipping documents</h3>${facts([
      ['Shipper', ms.shipperName], ['Shipper address', ms.shipperAddress, true], ['Consignee', ms.consigneeName || (ms.customer ? `${ms.customer} (the customer)` : '')], ['Consignee address', ms.consigneeAddress, true],
      ['Cartons', ms.cartons], ['Gross weight (kg)', ms.grossWeightKg], ['Carton size (cm)', ms.cartonSize], ['HS code', ms.hsCode],
      ['Country of origin', ms.countryOfOrigin || 'Thailand'], ['Invoice currency', ms.invoiceCurrency || 'USD'], ['Reason for export', ms.exportReason || 'FREE SAMPLES - NO COMMERCIAL VALUE', true]
    ])}
    <table class="compare-table ssub-customs-read">
      <thead><tr><th>No.</th><th>Sample ID</th><th>Product</th><th>Qty (bags)</th><th>Unit value for customs (per bag)</th></tr></thead>
      <tbody>${ms.samples.map((row, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(sampleIdFor(ms, row))}</td><td>${escapeHtml(sampleProductName(row)) || EMPTY}</td>
        <td>${escapeHtml(String((row.actualQtySent !== '' && row.actualQtySent != null ? row.actualQtySent : row.requestedQty) || '—'))}</td><td>${escapeHtml(String(row.unitValue || '—'))}</td></tr>`).join('')}</tbody>
    </table>` : ''}
    ${activity.length ? `<p class="ssub-activity">${activity.join(' &nbsp;·&nbsp; ')}</p>` : ''}`;
}
