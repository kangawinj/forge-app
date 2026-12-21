// Sample Submissions -> Export Excel. Same flat-row ExcelJS pattern as
// materials-excel.js (own copy of the XL_COLORS/border helpers, see that
// file's own comment on why). Two sheets, not one: a submission's own
// header fields (Submissions) and its samples (Samples, one row per
// sample with a Form No. column pointing back to its own submission) --
// samples are genuinely tabular data (many numeric/decision columns per
// row), not something that reads well squeezed into one cell per
// submission the way Comment/Improvement text summaries do elsewhere.
import { datedFileName } from './file-names.js';
import { sampleProductName, sampleIdFor, linkedProduct, sampleSpec, moneyNumber } from './sampleSubmissions-data.js';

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

// ---- One submission -> Excel: the same page as the printed Sample Submission Form (sampleSubmissions-docs.js): title, the
// document and delivery table, the samples table with the same columns and each sample's picture, notes and the signature block. ----
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : ''; };
const qty = v => { const n = parseFloat(v); return isFinite(n) ? n : ''; };
const price = v => { const n = moneyNumber(v); return v === '' || v == null ? '' : (n === null ? String(v) : n); };
// [heading, width (characters), value of a sample, alignment]
const FORM_COLUMNS = [
  ['No.', 5, (s, r, i) => i + 1, 'center'], ['Sample ID', 13, (s, r) => sampleIdFor(s, r)], ['Product', 16, (s, r) => sampleProductName(r) || '-'],
  ['Sample code', 9, (s, r, i, sp) => sp.sampleCode], ['Image', 12, () => '', 'center'],
  ['Cooking instruction', 24, (s, r, i, sp) => sp.cookingInstruction], ['Composition', 22, (s, r, i, sp) => sp.composition], ['Allergen', 14, (s, r, i, sp) => sp.allergens],
  ['Origin', 9, (s, r, i, sp) => sp.processedArea], ['Factory', 14, (s, r, i, sp) => sp.factory],
  ['Certif. / standard', 10, (s, r) => r.certification || ''], ['Packing style', 14, (s, r, i, sp) => sp.packingStyle], ['Size', 8, (s, r, i, sp) => sp.size],
  ['Status', 9, (s, r) => r.developmentStatus || ''], ['Lot no.', 8, (s, r) => r.lotNo || ''], ['Req.', 6, (s, r) => qty(r.requestedQty), 'right'], ['Sent', 6, (s, r) => qty(r.actualQtySent), 'right'],
  ['Net/bag (g)', 8, (s, r) => r.netWtPerBag || ''], ['Storage', 10, (s, r) => r.storage || ''],
  ['MOQ (ctn)', 7, (s, r, i, sp) => sp.moq], ['Cur.', 5, (s, r) => r.currency || ''],
  ['EXW price', 9, (s, r, i, sp) => price(sp.exwPrice), 'right'], ['Sales price', 9, (s, r, i, sp) => price(sp.salesPrice), 'right'],
  ['Lead time', 8, (s, r) => r.leadTime || ''], ['Remarks', 12, (s, r) => r.remarks || ''], ['Cust. comment', 14, (s, r) => r.customerComment || '']
];

// the shape of a sheet laid out by buildSubmissionExcel -- the sample table's headings and how many samples it holds, and the
// last row / column that has anything in it. Used to tell a file whose cells were only typed over from one that got rows or
// columns added (see sampleSubmissions-drive.js).
export function sheetSignature(ws){
  let lastRow = 0, lastCol = 0, hdrRow = 0;
  ws.eachRow({ includeEmpty: false }, (row, rn) => {
    row.eachCell({ includeEmpty: false }, (cell, cn) => {
      if(cell.master !== cell) return;   // the covered cells of a merged range
      const v = cell.value;
      if(v === null || v === undefined || v === '') return;
      if(rn > lastRow) lastRow = rn;
      if(cn > lastCol) lastCol = cn;
      if(!hdrRow && cn === 1 && String(v) === 'No.') hdrRow = rn;
    });
  });
  const hdr = [];
  let samples = 0;
  if(hdrRow){
    ws.getRow(hdrRow).eachCell({ includeEmpty: false }, c => hdr.push(String(c.value ?? '')));
    for(let rn = hdrRow + 1; rn <= lastRow; rn++){
      const v = ws.getRow(rn).getCell(1).value;
      if(v !== null && v !== undefined && v !== '' && isFinite(Number(v))) samples++; else break;
    }
  }
  return JSON.stringify({ hdr, samples, lastRow, lastCol });
}

// the cells of a sheet laid out by buildSubmissionExcel as { key: text }: the labelled boxes of the document information
// ("info:Customer"), each sample's cells ("<Sample ID>|<heading>"), the notes and the signature lines. The values Forge wrote are
// kept with the submission, so what a person typed over in Excel later is the difference between the two (sampleSubmissions-drive.js).
const norm = v => {
  if(v === null || v === undefined) return '';
  if(v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if(typeof v === 'object'){
    if(Array.isArray(v.richText)) return v.richText.map(t => t.text).join('').replace(/\r\n/g, '\n').trim();
    if('result' in v) return norm(v.result);
    if('text' in v) return norm(v.text);
    return '';
  }
  return String(v).replace(/\r\n/g, '\n').trim();
};
const INFO_LABELS = ['Form no.', 'Customer', 'Destination', 'Present. date', 'Project lead', 'Coordinator', 'Expected receipt', 'Samples delivery location', 'Purpose', 'Docs requested'];
export function readSheetValues(ws){
  const out = {};
  let hdrRow = 0, lastRow = 0;
  ws.eachRow({ includeEmpty: false }, (row, rn) => {
    row.eachCell({ includeEmpty: false }, (cell, cn) => {
      if(cell.master !== cell) return;
      const v = norm(cell.value);
      if(v) lastRow = Math.max(lastRow, rn);
      if(!hdrRow && cn === 1 && v === 'No.') hdrRow = rn;
    });
  });
  const mergeRight = cell => ws._merges?.[cell.address]?.model?.right || cell.col;
  const infoEnd = hdrRow || lastRow + 1;
  for(let rn = 1; rn < infoEnd; rn++){
    ws.getRow(rn).eachCell({ includeEmpty: false }, (cell, cn) => {
      if(cell.master !== cell) return;
      const label = norm(cell.value);
      if(INFO_LABELS.includes(label)) out['info:' + label] = norm(ws.getCell(rn, mergeRight(cell) + 1).value);
    });
  }
  let rn = hdrRow;
  if(hdrRow){
    const heads = [];
    ws.getRow(hdrRow).eachCell({ includeEmpty: false }, (c, cn) => { heads[cn] = norm(c.value); });
    const idCol = heads.indexOf('Sample ID');
    for(rn = hdrRow + 1; rn <= lastRow; rn++){
      const first = ws.getRow(rn).getCell(1).value;
      if(first === null || first === undefined || first === '' || !isFinite(Number(first))) break;
      const id = norm(ws.getRow(rn).getCell(idCol).value);
      heads.forEach((h, cn) => { if(h) out[`${id}|${h}`] = norm(ws.getRow(rn).getCell(cn).value); });
    }
  }
  for(let r2 = rn; r2 <= lastRow; r2++){
    ws.getRow(r2).eachCell({ includeEmpty: false }, (cell, cn) => {
      if(cell.master !== cell) return;
      const v = norm(cell.value);
      if(/^Notes:/.test(v)) out.notes = v.replace(/^Notes:\s*/, '');
      const who = /^(Prepared|Received) by:/.exec(v);
      if(who){
        out[`sign:${who[1]}`] = v.replace(/^[A-Za-z]+ by:\s*/, '');
        out[`sign:${who[1]} date`] = norm(ws.getRow(r2 + 1).getCell(cn).value).replace(/^Date:\s*/, '');
      }
    });
  }
  return out;
}
// which field of a sample each column of the sheet is: [where, name]
export const SAMPLE_COLUMN_FIELDS = {
  'Sample code': ['spec', 'sampleCode'], 'Cooking instruction': ['spec', 'cookingInstruction'], 'Composition': ['spec', 'composition'],
  'Allergen': ['spec', 'allergens'], 'Origin': ['spec', 'processedArea'], 'Factory': ['spec', 'factory'], 'Certif. / standard': ['row', 'certification'],
  'Packing style': ['spec', 'packingStyle'], 'Size': ['spec', 'size'], 'Status': ['row', 'developmentStatus'], 'Lot no.': ['row', 'lotNo'],
  'Req.': ['row', 'requestedQty'], 'Sent': ['row', 'actualQtySent'], 'Net/bag (g)': ['row', 'netWtPerBag'], 'Storage': ['row', 'storage'],
  'MOQ (ctn)': ['spec', 'moq'], 'Cur.': ['row', 'currency'], 'EXW price': ['spec', 'exwPrice'], 'Sales price': ['spec', 'salesPrice'],
  'Lead time': ['row', 'leadTime'], 'Remarks': ['row', 'remarks'], 'Cust. comment': ['row', 'customerComment'], 'Product': ['product']
};

// the Excel file of a submission: { blob, fileName, signature, cells }, or null when ExcelJS did not load
export async function buildSubmissionExcel(s){
  if(!window.ExcelJS) return null;
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();
  const ws = wb.addWorksheet((s.formNo || 'Submission').slice(0, 31), { views: [{ showGridLines: false }] });
  const N = FORM_COLUMNS.length;
  ws.columns = FORM_COLUMNS.map(c => ({ width: c[1] }));
  const NAVY = xlArgb('#16294a'), LABEL_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: xlArgb('#f2f4f8') } }, HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: xlArgb('#e8ecf5') } };
  const line = () => ({ style: 'thin', color: { argb: xlArgb('#9aa3b2') } });
  const box = () => ({ top: line(), bottom: line(), left: line(), right: line() });
  const merged = (r, c1, c2) => { if(c2 > c1) ws.mergeCells(r, c1, r, c2); return ws.getCell(r, c1); };
  const paint = (r, c1, c2, fn) => { for(let c = c1; c <= c2; c++) fn(ws.getCell(r, c)); };
  const lineCount = (text, chars) => String(text ?? '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / Math.max(chars, 1))), 0);
  let r = 0;

  // title
  r += 1;
  let c = merged(r, 1, N); c.value = 'SAMPLE SUBMISSION'; c.font = { bold: true, size: 20, color: { argb: xlArgb('#111111') } }; c.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(r).height = 34;
  const heading = text => {
    r += 2;
    const h = merged(r, 1, N); h.value = text; h.font = { bold: true, size: 13 }; h.alignment = { vertical: 'bottom' };
    paint(r, 1, N, x => { x.border = { bottom: { style: 'medium', color: { argb: NAVY } } }; });
    ws.getRow(r).height = 22;
  };

  // document and delivery information: three label / value pairs per row, laid over the columns of the samples table below
  heading('Document information');
  const total = FORM_COLUMNS.reduce((a, x) => a + x[1], 0);
  const targets = [0.09, 0.33, 0.42, 0.66, 0.75, 1].map(f => f * total);
  const edges = []; let cum = 0, ti = 0;
  FORM_COLUMNS.forEach((col, i) => { cum += col[1]; while(ti < targets.length && cum >= targets[ti] - 0.01 && edges.length <= ti){ edges.push(i + 1); ti++; } });
  while(edges.length < 6) edges.push(N);
  const spanOf = k => [k === 0 ? 1 : edges[k - 1] + 1, edges[k]];
  const [L1, V1, L2, V2, L3, V3] = [0, 1, 2, 3, 4, 5].map(spanOf);
  const d = s.docs || {}, tax = d.taxInvoiceDetails || {};
  const taxBits = [tax.carrierName, tax.flightNo, tax.portOfLoading && `from ${tax.portOfLoading}`, tax.portOfDestination && `to ${tax.portOfDestination}`].filter(Boolean);
  const picked = [d.specification && 'Specification', d.quotation && 'Quotation', d.taxInvoice && ('Tax Invoice' + (taxBits.length ? ` (${taxBits.join(' · ')})` : '')), d.other && ('Other' + (d.otherDetails ? ` (${d.otherDetails})` : ''))].filter(Boolean);
  const cell = (row, span, value, label, wrapLines) => {
    const x = merged(row, span[0], span[1]);
    x.value = value ?? '';
    x.font = label ? { bold: true, size: 10 } : { size: 11 };
    x.alignment = { vertical: 'top', wrapText: true };
    paint(row, span[0], span[1], y => { y.border = box(); if(label) y.fill = LABEL_FILL; });
  };
  const metaRow = (items) => {   // items: [[labelSpan, valueSpan, label, value], ...]
    r += 1;
    let lines = 1;
    items.forEach(([ls, vs, label, value]) => {
      cell(r, ls, label, true); cell(r, vs, value, false);
      const chars = FORM_COLUMNS.slice(vs[0] - 1, vs[1]).reduce((a, x) => a + x[1], 0);
      lines = Math.max(lines, lineCount(value, chars));
    });
    ws.getRow(r).height = Math.max(18, lines * 15 + 3);
  };
  const span = (a, b) => [a[0], b[1]];
  metaRow([[L1, V1, 'Form no.', s.formNo], [L2, V2, 'Customer', s.customer], [L3, V3, 'Destination', s.destination]]);
  metaRow([[L1, V1, 'Present. date', fmtDate(s.presentDate)], [L2, V2, 'Project lead', s.projectLead], [L3, V3, 'Coordinator', s.coordinator]]);
  metaRow([[L1, V1, 'Expected receipt', fmtDate(s.expectedReceipt)], [L2, V2, 'Samples delivery location', [s.deliveryCompany, s.deliveryLocation].filter(Boolean).join(' — ')]]);
  cell(r, span(L3, V3), '', false);
  metaRow([[L1, span(V1, V3), 'Purpose', s.purpose]]);
  metaRow([[L1, span(V1, V3), 'Docs requested', picked.join(', ') || '-']]);

  // samples
  r += 2;
  const head = ws.getRow(r);
  FORM_COLUMNS.forEach((col, i) => {
    const x = head.getCell(i + 1);
    x.value = col[0]; x.font = { bold: true, size: 9, color: { argb: xlArgb('#444444') } }; x.fill = HEAD_FILL; x.border = box(); x.alignment = { vertical: 'middle', wrapText: true };
  });
  head.height = 30;
  const imageCol = FORM_COLUMNS.findIndex(x => x[0] === 'Image');
  const samples = s.samples || [];
  samples.forEach((smp, i) => {
    r += 1;
    const p = linkedProduct(smp), sp = sampleSpec(smp);
    const row = ws.getRow(r);
    let lines = 4;   // room for the picture
    FORM_COLUMNS.forEach((col, ci) => {
      const x = row.getCell(ci + 1);
      x.value = col[2](s, smp, i, sp);
      x.font = { size: 9 };
      x.alignment = { vertical: 'top', wrapText: true, horizontal: col[3] };
      x.border = box();
      if((col[0] === 'EXW price' || col[0] === 'Sales price') && typeof x.value === 'number') x.numFmt = '#,##0.00';
      lines = Math.max(lines, lineCount(x.value, col[1] * 1.15));
    });
    row.height = Math.min(400, lines * 12 + 6);
    const src = smp.photo || (p && (p.rmImage || p.ideaMenuImage)) || '';
    const m = /^data:image\/(png|jpe?g|gif);base64,/i.exec(src);
    if(m){
      const id = wb.addImage({ base64: src, extension: m[1].toLowerCase().startsWith('jp') ? 'jpeg' : m[1].toLowerCase() });
      ws.addImage(id, { tl: { col: imageCol + 0.1, row: r - 1 + 0.08 }, ext: { width: 72, height: 66 } });
    }
  });
  if(!samples.length){ r += 1; const e = merged(r, 1, N); e.value = 'No samples added'; e.alignment = { horizontal: 'center' }; paint(r, 1, N, y => { y.border = box(); }); }

  // notes
  if(s.notes){
    r += 2;
    const n = merged(r, 1, N);
    n.value = { richText: [{ text: 'Notes: ', font: { bold: true, size: 11 } }, { text: s.notes, font: { size: 11 } }] };
    n.alignment = { vertical: 'top', wrapText: true };
    ws.getRow(r).height = Math.max(18, lineCount(s.notes, total) * 15 + 3);
  }

  // signatures: a line to sign on, then "Prepared by" / "Received by" with their dates
  const left = [1, Math.floor(N / 2) - 1], right = [Math.floor(N / 2) + 2, N];
  r += 3;
  paint(r, left[0], left[1], y => { y.border = { bottom: { style: 'thin', color: { argb: xlArgb('#111111') } } }; });
  paint(r, right[0], right[1], y => { y.border = { bottom: { style: 'thin', color: { argb: xlArgb('#111111') } } }; });
  ws.getRow(r).height = 34;
  const sign = (span, label, name, date) => {
    let x = merged(r + 1, span[0], span[1]); x.value = `${label}: ${name || ''}`; x.font = { size: 11 };
    x = merged(r + 2, span[0], span[1]); x.value = `Date: ${date || ''}`; x.font = { size: 11 };
  };
  sign(left, 'Prepared by', s.preparedByName, fmtDate(s.docDate || s.preparedByDate));
  sign(right, 'Received by', s.receivedByName, fmtDate(s.receivedByDate));
  r += 2;

  ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const fileName = datedFileName(`${[s.formNo, 'Sample Submission', s.customer].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')}.xlsx`);
  return { blob, fileName, signature: sheetSignature(ws), cells: readSheetValues(ws) };
}

export async function exportSubmissionToExcel(s){
  const built = await buildSubmissionExcel(s);
  if(!built){
    alert('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const url = URL.createObjectURL(built.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = built.fileName;
  a.click();
  URL.revokeObjectURL(url);
}
