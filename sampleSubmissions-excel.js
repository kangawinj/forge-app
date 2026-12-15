// Sample Submissions -> Export Excel. Same flat-row ExcelJS pattern as
// materials-excel.js (own copy of the XL_COLORS/border helpers, see that
// file's own comment on why). Two sheets, not one: a submission's own
// header fields (Submissions) and its samples (Samples, one row per
// sample with a Form No. column pointing back to its own submission) --
// samples are genuinely tabular data (many numeric/decision columns per
// row), not something that reads well squeezed into one cell per
// submission the way Comment/Improvement text summaries do elsewhere.
import { datedFileName } from './file-names.js';
import { submissionLabel, sampleProductName, sampleIdFor, linkedProduct, sampleSpec, moneyNumber } from './sampleSubmissions-data.js';

function xlArgb(hex){
  return 'FF' + hex.replace('#','').toUpperCase();
}
const XL_COLORS = {
  headerFill: xlArgb('#16294a'),
  headerText: xlArgb('#ffffff'),
  groupFill: xlArgb('#e8ecf5'),
  groupText: xlArgb('#0c1830'),
  border: xlArgb('#dfe3ea'),
  text: xlArgb('#1c2333')
};
function xlThinBorder(){
  return { style: 'thin', color: { argb: XL_COLORS.border } };
}
function addSectionTitleBar(ws, title, colSpan){
  ws.mergeCells(1, 1, 1, colSpan);
  const cell = ws.getCell(1, 1);
  cell.value = title;
  cell.font = { bold: true, size: 13, color: { argb: XL_COLORS.headerText } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.headerFill } };
  cell.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 26;
}
function addHeaderRow(ws, columns){
  const headerRow = ws.addRow(columns.map(c => c.header));
  headerRow.eachCell(cell => {
    cell.font = { bold: true, size: 11, color: { argb: XL_COLORS.groupText } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.groupFill } };
    cell.border = { top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() };
    cell.alignment = { vertical: 'middle' };
  });
}
function styleDataRow(row){
  row.eachCell(cell => {
    cell.font = { size: 11, color: { argb: XL_COLORS.text } };
    cell.alignment = { wrapText: true, vertical: 'top' };
    cell.border = { top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() };
  });
}

const SUBMISSION_COLUMNS = [
  { header: 'Form No.', key: 'formNo', width: 16 },
  { header: 'Doc. Date', key: 'docDate', width: 12 },
  { header: 'Customer', key: 'customer', width: 20 },
  { header: 'Project Lead', key: 'projectLead', width: 18 },
  { header: 'Destination', key: 'destination', width: 16 },
  { header: 'Samples Delivery Location', key: 'deliveryLocation', width: 22 },
  { header: 'Courier', key: 'courier', width: 14 },
  { header: 'Tracking No.', key: 'trackingNo', width: 18 },
  { header: 'Expected Receipt', key: 'expectedReceipt', width: 16 },
  { header: 'Coordinator', key: 'coordinator', width: 16 },
  { header: 'Storage', key: 'shipmentStorage', width: 16 },
  { header: 'Purpose', key: 'purpose', width: 22 },
  { header: 'Present. Date', key: 'presentDate', width: 14 },
  { header: 'Receiver', key: 'receiver', width: 16 },
  { header: 'Handling', key: 'handling', width: 16 },
  { header: 'Status', key: 'status', width: 14 },
  { header: 'Docs Requested', key: 'docs', width: 26 },
  { header: 'Feedback Owner', key: 'feedbackOwner', width: 16 },
  { header: 'Feedback Due', key: 'feedbackDue', width: 14 },
  { header: 'Next Review', key: 'nextReview', width: 14 },
  { header: 'Notes', key: 'notes', width: 26 },
  { header: 'Prepared By', key: 'preparedBy', width: 22 },
  { header: 'Received By', key: 'receivedBy', width: 22 },
  { header: 'Sample Count', key: 'sampleCount', width: 14 }
];

const SAMPLE_COLUMNS = [
  { header: 'Form No.', key: 'formNo', width: 16 },
  { header: 'Sample ID', key: 'sampleId', width: 16 },
  { header: 'Product', key: 'product', width: 26 },
  { header: 'Sample Status', key: 'developmentStatus', width: 16 },
  { header: 'Lot No.', key: 'lotNo', width: 14 },
  { header: 'Requested Qty', key: 'requestedQty', width: 14 },
  { header: 'Actual Qty Sent', key: 'actualQtySent', width: 14 },
  { header: 'Net Wt/Bag', key: 'netWtPerBag', width: 14 },
  { header: 'Storage', key: 'storage', width: 14 },
  { header: 'Taste', key: 'taste', width: 10 },
  { header: 'Texture', key: 'texture', width: 10 },
  { header: 'Appearance', key: 'appearance', width: 10 },
  { header: 'Convenience', key: 'convenience', width: 10 },
  { header: 'Decision', key: 'decision', width: 14 },
  { header: 'Feedback', key: 'feedback', width: 26 },
  { header: 'Owner', key: 'owner', width: 16 },
  { header: 'Due Date', key: 'dueDate', width: 14 },
  { header: 'Next Action', key: 'nextAction', width: 22 },
  { header: 'Certification', key: 'certification', width: 16 },
  { header: 'Lead Time', key: 'leadTime', width: 12 },
  { header: 'Currency', key: 'currency', width: 10 },
  { header: 'Customer Comment', key: 'customerComment', width: 26 },
  { header: 'Remarks', key: 'remarks', width: 24 }
];

function docsText(docs){
  if(!docs || typeof docs !== 'object') return '';
  const picked = [];
  if(docs.specification) picked.push('Specification');
  if(docs.quotation) picked.push('Quotation');
  if(docs.taxInvoice){
    const d = docs.taxInvoiceDetails || {};
    const details = [d.carrierName, d.flightNo, d.portOfLoading && d.portOfDestination ? `${d.portOfLoading} -> ${d.portOfDestination}` : ''].filter(Boolean).join(', ');
    picked.push('Tax Invoice' + (details ? ` (${details})` : ''));
  }
  if(docs.other) picked.push('Other' + (docs.otherDetails ? `: ${docs.otherDetails}` : ''));
  return picked.join(', ');
}

function personDateText(name, date){
  return [name, date].filter(Boolean).join(' · ');
}

export async function exportSampleSubmissionsToExcel(submissions){
  if(!window.ExcelJS){
    alert('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();

  const sorted = [...submissions].sort((a,b) => (b.docDate||'').localeCompare(a.docDate||''));

  const wsSub = wb.addWorksheet('Submissions');
  wsSub.columns = SUBMISSION_COLUMNS.map(c => ({ width: c.width }));
  addSectionTitleBar(wsSub, 'Sample Submissions', SUBMISSION_COLUMNS.length);
  addHeaderRow(wsSub, SUBMISSION_COLUMNS);
  sorted.forEach(s => {
    const row = wsSub.addRow([
      s.formNo || '', s.docDate || '', s.customer || '', s.projectLead || '',
      s.destination || '', [s.deliveryCompany, s.deliveryLocation].filter(Boolean).join(' — '), s.courier || '', s.trackingNo || '',
      s.expectedReceipt || '', s.coordinator || '', s.shipmentStorage || '', s.purpose || '',
      s.presentDate || '', s.receiver || '', s.handling || '', s.status || '',
      docsText(s.docs), s.feedbackOwner || '', s.feedbackDue || '', s.nextReview || '', s.notes || '',
      personDateText(s.preparedByName, s.docDate || s.preparedByDate), personDateText(s.receivedByName, s.receivedByDate),
      (s.samples || []).length
    ]);
    styleDataRow(row);
  });

  const wsSamples = wb.addWorksheet('Samples');
  wsSamples.columns = SAMPLE_COLUMNS.map(c => ({ width: c.width }));
  addSectionTitleBar(wsSamples, 'Samples', SAMPLE_COLUMNS.length);
  addHeaderRow(wsSamples, SAMPLE_COLUMNS);
  sorted.forEach(s => {
    (s.samples || []).forEach(row => {
      const sampleId = row.seq ? `${s.formNo || 'SS-----'}-S${String(row.seq).padStart(2, '0')}` : '';
      const r = wsSamples.addRow([
        s.formNo || '', sampleId, sampleProductName(row),
        row.developmentStatus || '', row.lotNo || '',
        row.requestedQty || '', row.actualQtySent || '', row.netWtPerBag || '', row.storage || '',
        row.taste || '', row.texture || '', row.appearance || '', row.convenience || '',
        row.decision || '', row.feedback || '', row.owner || '', row.dueDate || '', row.nextAction || '',
        row.certification || '', row.leadTime || '', row.currency || '', row.customerComment || '', row.remarks || ''
      ]);
      styleDataRow(r);
    });
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = datedFileName('Sample Submissions.xlsx');
  a.click();
  URL.revokeObjectURL(url);
}

// ---- One submission -> Excel: one sheet laid out like the page (the form on top, then the samples table with the same
// columns in the same order and each sample's picture in its cell, then Notes and Acknowledgement). ----
const SAMPLE_SHEET_COLUMNS = [
  ['No.', 6, (s, r, i) => i + 1],
  ['Sample ID', 18, (s, r) => sampleIdFor(s, r)],
  ['Product', 30, (s, r) => sampleProductName(r)],
  ['Sample Code', 16, (s, r, i, sp) => sp.sampleCode],
  ['Image', 16, () => ''],
  ['Sample Status', 16, (s, r) => r.developmentStatus || ''],
  ['Lot No.', 14, (s, r) => r.lotNo || ''],
  ['Requested Qty (bags)', 14, (s, r) => numOrText(r.requestedQty)],
  ['Actual Qty Sent (bags)', 14, (s, r) => numOrText(r.actualQtySent)],
  ['Net Wt./Bag (g)', 14, (s, r) => r.netWtPerBag || ''],
  ['Storage', 16, (s, r) => r.storage || ''],
  ['Remarks', 24, (s, r) => r.remarks || ''],
  ['Approved Cooking Instruction', 40, (s, r, i, sp) => sp.cookingInstruction],
  ['Composition (Approx.)', 40, (s, r, i, sp) => sp.composition],
  ['Allergen Statement', 28, (s, r, i, sp) => sp.allergens],
  ['Country of Origin', 16, (s, r, i, sp) => sp.processedArea],
  ['Factory', 24, (s, r, i, sp) => sp.factory],
  ['Certification / Standard', 18, (s, r) => r.certification || ''],
  ['Standards / Packing Style', 24, (s, r, i, sp) => sp.packingStyle],
  ['Size', 14, (s, r, i, sp) => sp.size],
  ['MOQ (ctn)', 10, (s, r, i, sp) => numOrText(sp.moq)],
  ['Currency', 10, (s, r) => r.currency || ''],
  ['EXW Price', 12, (s, r, i, sp) => numOrText(sp.exwPrice, true)],
  ['Sales Price', 12, (s, r, i, sp) => numOrText(sp.salesPrice, true)],
  ['Lead Time', 14, (s, r) => r.leadTime || ''],
  ['Product Remarks', 28, (s, r, i, sp) => sp.remarks],
  ['Customer Comment / Selling Point', 28, (s, r) => r.customerComment || '']
];
const PRICE_COLUMNS = ['EXW Price', 'Sales Price'];
function numOrText(v, money){
  const n = moneyNumber(v);
  return n === null ? String(v ?? '') : n;
}

export async function exportSubmissionToExcel(s, activity = []){
  if(!window.ExcelJS){
    alert('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();
  const label = submissionLabel(s);
  const ws = wb.addWorksheet((s.formNo || 'Submission').slice(0, 31), { views: [{ showGridLines: false }] });
  ws.columns = SAMPLE_SHEET_COLUMNS.map(c => ({ width: c[1] }));
  const NCOL = SAMPLE_SHEET_COLUMNS.length;
  const INFO_END = 12;                                  // the form part above the table uses the first 12 columns
  const GROUPS = [[1, 3], [4, 6], [7, 10], [11, 12]];   // the four "boxes" of the page's information grid
  const span = (a, b) => [GROUPS[a][0], GROUPS[b][1]];
  const FIELD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: xlArgb('#f1f3f0') } };
  const box = () => ({ top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() });
  const date = v => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(String(v || ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ' ' + m[4] : ''}` : String(v || '');
  };
  let r = 0;
  const merged = (row, c1, c2) => { if(c2 > c1) ws.mergeCells(row, c1, row, c2); return ws.getCell(row, c1); };
  const lines = (text, width) => String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / width)), 0);
  const heading = text => {
    r += 1;
    const c = merged(r, 1, INFO_END); c.value = text;
    c.font = { bold: true, size: 12, color: { argb: XL_COLORS.groupText } };
    ws.getRow(r).height = 22;
  };
  // one boxed field: small label above, the value below
  const field = (labelText, value, from, to, rows) => {
    const lc = ws.getCell(r + 1, from);
    merged(r + 1, from, to).value = labelText;
    lc.font = { size: 9, color: { argb: xlArgb('#5b6577') } };
    lc.alignment = { vertical: 'bottom' };
    const vr = r + 2;
    const vc = merged(vr, from, to);
    vc.value = value === undefined || value === null ? '' : value;
    for(let c = from; c <= to; c++){ const cell = ws.getCell(vr, c); cell.fill = FIELD_FILL; cell.border = box(); }
    vc.font = { size: 11, color: { argb: XL_COLORS.text } };
    vc.alignment = { vertical: 'top', wrapText: true };
    ws.getRow(vr).height = Math.max(ws.getRow(vr).height || 0, rows ? rows * 15 + 6 : 21);
  };
  const fieldRow = items => {   // items: [label, value, firstGroup, lastGroup?, rows?]
    const rows = Math.max(...items.map(i => i[4] || 1));
    items.forEach(([l, v, a, b]) => { const [from, to] = span(a, b === undefined ? a : b); field(l, v, from, to, rows > 1 ? rows : 0); });
    r += 3;
  };

  // title
  r = 1;
  const t = merged(1, 1, INFO_END);
  t.value = label;
  t.font = { bold: true, size: 14, color: { argb: XL_COLORS.headerText } };
  t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.headerFill } };
  t.alignment = { vertical: 'middle', indent: 1 };
  for(let c = 1; c <= INFO_END; c++) ws.getCell(1, c).fill = t.fill;
  ws.getRow(1).height = 28;
  const n = (s.samples || []).length;
  const count = merged(2, 1, INFO_END);
  count.value = `${n} sample${n === 1 ? '' : 's'}`;
  count.font = { size: 10, color: { argb: xlArgb('#5b6577') } };
  r = 2;

  heading('Document and delivery information');
  fieldRow([['Form No.', s.formNo || '', 0], ['Customer', s.customer || '', 1], ['Destination', s.destination || '', 2], ['Present. Date', date(s.presentDate), 3]]);
  fieldRow([['Project Lead', s.projectLead || '', 0], ['Coordinator', s.coordinator || '', 1], ['Expected Receipt', date(s.expectedReceipt), 3]]);
  fieldRow([['Samples Delivery Company', s.deliveryCompany || '', 0, 1], ['Samples Delivery Location', s.deliveryLocation || '', 2, 3]]);

  // Docs Request, ticked / unticked like the page
  const d = s.docs || {};
  const tick = (on, text) => `${on ? '☑' : '☐'} ${text}`;
  fieldRow([['Docs Request', [tick(d.specification, 'Specification'), tick(d.quotation, 'Quotation'), tick(d.taxInvoice, 'Tax Invoice'), tick(d.other, 'Other Documents')].join('      '), 0, 3]]);
  const ti = d.taxInvoiceDetails || {};
  if(d.taxInvoice){
    fieldRow([['Carrier / Shipper Name', ti.carrierName || '', 0], ['Flight No.', ti.flightNo || '', 1], ['Port of Loading', ti.portOfLoading || '', 2]]);
    fieldRow([['Port of Destination', ti.portOfDestination || '', 0], ['Departure Date & Time (Origin Country)', date(ti.departureDateTime), 1, 2], ['Arrival Date & Time (Destination Country)', date(ti.arrivalDateTime), 3]]);
  }
  if(d.other) fieldRow([['Other Documents Details', d.otherDetails || '', 0, 3]]);

  // Shipping documents (only the ones that are switched on)
  const SHIP = [['shipperName', 'Shipper (ship from)'], ['consigneeName', 'Consignee (ship to)'], ['shipperAddress', 'Shipper address / contact'], ['consigneeAddress', 'Consignee address / contact'],
    ['cartons', 'Cartons'], ['grossWeightKg', 'Gross Weight (kg)'], ['cartonSize', 'Carton Size'], ['hsCode', 'HS Code'], ['countryOfOrigin', 'Country of Origin'], ['invoiceCurrency', 'Invoice Currency'], ['exportReason', 'Reason for Export']];
  const shipOn = s.shipDocsOn === undefined ? (SHIP.some(([k]) => s[k]) || (s.samples || []).some(x => x.unitValue)) : !!s.shipDocsOn;
  r += 1;
  const sc = merged(r, 1, INFO_END);
  sc.value = tick(shipOn, 'Shipping documents (Packing List / Sample Invoice)');
  sc.font = { bold: true, size: 11, color: { argb: XL_COLORS.groupText } };
  r -= 0;
  if(shipOn){
    const has = SHIP.filter(([k]) => s[k]);
    for(let i = 0; i < has.length; i += 2){
      const pair = has.slice(i, i + 2);
      fieldRow(pair.map(([k, l], j) => [l, s[k], j * 2, j * 2 + 1, /address/i.test(k) ? Math.max(2, lines(s[k], 50)) : 1]));
    }
  } else r += 0;
  if(activity.length){
    r += 1;
    const ac = merged(r, 1, INFO_END);
    ac.value = activity.join('   |   ');
    ac.font = { size: 9, color: { argb: xlArgb('#5b6577') } };
  }
  r += 1;
  fieldRow([['Purpose', s.purpose || '', 0, 3, Math.max(1, lines(s.purpose, 150))]]);

  // the samples table: same columns, same order as the page
  r += 1;
  const sh = merged(r, 1, INFO_END);
  sh.value = 'Samples included in this submission';
  sh.font = { bold: true, size: 12, color: { argb: XL_COLORS.groupText } };
  ws.getRow(r).height = 22;
  r += 1;
  const head = ws.getRow(r);
  SAMPLE_SHEET_COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c[0].toUpperCase();
    cell.font = { bold: true, size: 10, color: { argb: xlArgb('#5b6577') } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.groupFill } };
    cell.border = box();
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  head.height = 30;
  const imageCol = SAMPLE_SHEET_COLUMNS.findIndex(c => c[0] === 'Image');
  (s.samples || []).forEach((smp, i) => {
    const p = linkedProduct(smp), sp = sampleSpec(smp);
    r += 1;
    const row = ws.getRow(r);
    SAMPLE_SHEET_COLUMNS.forEach((c, ci) => {
      const cell = row.getCell(ci + 1);
      cell.value = c[2](s, smp, i, sp);
      cell.font = { size: 11, color: { argb: XL_COLORS.text } };
      cell.alignment = { wrapText: true, vertical: 'middle' };
      cell.border = box();
      if(PRICE_COLUMNS.includes(c[0]) && typeof cell.value === 'number') cell.numFmt = '#,##0.00';
    });
    row.height = 64;
    const src = smp.photo || (p && (p.rmImage || p.ideaMenuImage)) || '';
    const m = /^data:image\/(png|jpe?g|gif);base64,/i.exec(src);
    if(m){
      const id = wb.addImage({ base64: src, extension: m[1].toLowerCase().startsWith('jp') ? 'jpeg' : m[1].toLowerCase() });
      ws.addImage(id, { tl: { col: imageCol + 0.08, row: r - 1 + 0.06 }, ext: { width: 80, height: 76 } });
    }
  });
  if(!n){ r += 1; const e = merged(r, 1, NCOL); e.value = 'No samples added yet'; e.font = { italic: true, color: { argb: xlArgb('#5b6577') } }; }

  r += 1;
  fieldRow([['Notes', s.notes || '', 0, 3, Math.max(2, lines(s.notes, 150))]]);

  heading('Acknowledgement');
  r += 1;
  const pb = merged(r, 1, 6); pb.value = 'Prepared by'; pb.font = { bold: true, size: 11, color: { argb: XL_COLORS.groupText } };
  const rb = merged(r, 7, INFO_END); rb.value = 'Received by'; rb.font = pb.font;
  fieldRow([['Name', s.preparedByName || '', 0], ['Date', date(s.docDate || s.preparedByDate), 1], ['Name', s.receivedByName || '', 2], ['Date', date(s.receivedByDate), 3]]);

  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = datedFileName(`${[s.formNo || 'Sample Submission', s.customer].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}.xlsx`);
  a.click();
  URL.revokeObjectURL(url);
}
