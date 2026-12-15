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

// ---- One submission -> Excel: the header details on one sheet, and the samples table exactly as it is on screen (same
// columns, same order, the picture of each sample in its own cell) on the other. ----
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

export async function exportSubmissionToExcel(s){
  if(!window.ExcelJS){
    alert('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();
  const title = s.formNo || 'Sample Submission';

  // sheet 1: the details of the submission, one per line
  const ws1 = wb.addWorksheet('Submission');
  ws1.columns = [{ width: 26 }, { width: 60 }];
  addSectionTitleBar(ws1, title, 2);
  const details = [
    ['Form No.', s.formNo], ['Doc. Date', s.docDate], ['Customer', s.customer], ['Destination', s.destination],
    ['Present. Date', s.presentDate], ['Project Lead', s.projectLead], ['Coordinator', s.coordinator],
    ['Expected Receipt', s.expectedReceipt], ['Samples Delivery Company', s.deliveryCompany], ['Samples Delivery Location', s.deliveryLocation],
    ['Courier', s.courier], ['Tracking No.', s.trackingNo], ['Docs Request', docsText(s.docs)], ['Purpose', s.purpose], ['Notes', s.notes],
    ['Prepared by', personDateText(s.preparedByName, s.docDate || s.preparedByDate)], ['Received by', personDateText(s.receivedByName, s.receivedByDate)],
    ['Samples', (s.samples || []).length]
  ];
  details.forEach(([k, v]) => {
    const row = ws1.addRow([k, v ?? '']);
    styleDataRow(row);
    row.getCell(1).font = { bold: true, size: 11, color: { argb: XL_COLORS.groupText } };
    row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.groupFill } };
  });

  // sheet 2: the samples
  const ws2 = wb.addWorksheet('Samples');
  ws2.columns = SAMPLE_SHEET_COLUMNS.map(c => ({ width: c[1] }));
  addSectionTitleBar(ws2, `${title} -- samples`, SAMPLE_SHEET_COLUMNS.length);
  addHeaderRow(ws2, SAMPLE_SHEET_COLUMNS.map(c => ({ header: c[0] })));
  const imageCol = SAMPLE_SHEET_COLUMNS.findIndex(c => c[0] === 'Image');
  (s.samples || []).forEach((r, i) => {
    const p = linkedProduct(r), sp = sampleSpec(r);
    const row = ws2.addRow(SAMPLE_SHEET_COLUMNS.map(c => c[2](s, r, i, sp)));
    styleDataRow(row);
    SAMPLE_SHEET_COLUMNS.forEach((c, ci) => { if(PRICE_COLUMNS.includes(c[0]) && typeof row.getCell(ci + 1).value === 'number') row.getCell(ci + 1).numFmt = '#,##0.00'; });
    const src = r.photo || (p && (p.rmImage || p.ideaMenuImage)) || '';
    const m = /^data:image\/(png|jpe?g|gif);base64,/i.exec(src);
    if(m){
      const id = wb.addImage({ base64: src, extension: m[1].toLowerCase().startsWith('jp') ? 'jpeg' : m[1].toLowerCase() });
      row.height = 64;
      ws2.addImage(id, { tl: { col: imageCol + 0.08, row: row.number - 1 + 0.06 }, ext: { width: 80, height: 76 } });
    }
  });
  ws2.views = [{ state: 'frozen', xSplit: 4, ySplit: 2 }];   // headings, and No. / Sample ID / Product / Sample Code, stay in view

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = datedFileName(`${title}.xlsx`);
  a.click();
  URL.revokeObjectURL(url);
}
