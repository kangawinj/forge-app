// Projects -> Export Excel. Same flat-row ExcelJS pattern as
// materials-excel.js/products-excel.js (own copy of the XL_COLORS/border
// helpers, see that file's own comment on why). One row per project --
// Requirements' structured fields are flattened into their own columns
// (lossless, just wide) and Monthly Updates are summarized to a count +
// latest entry rather than one column per update, which would make a
// project with a long history unreadable as a single row.
import { datedFileName } from './file-names.js';
import { recipes, recipeDisplayLabel, fullCode, formatActivityDateTime } from './app.js';
import { getRequirements, certificateSummaryText } from './projects-requirements.js';
import { PROJECT_STATUS_LABELS, muPlanSummaryLine, migrateMonthlyUpdate } from './projects-data.js';
import { tell } from './dialogs.js';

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

const COLUMNS = [
  { header: 'Project Code', key: 'projectCode', width: 13 },
  { header: 'Project Name', key: 'name', width: 26 },
  { header: 'Status', key: 'status', width: 16 },
  { header: 'Requested Date', key: 'requestDate', width: 14 },
  { header: 'Customer', key: 'customer', width: 20 },
  { header: 'Destination', key: 'destination', width: 16 },
  { header: 'Owner Sales Rep', key: 'ownerSalesRep', width: 18 },
  { header: 'Factory Sales Rep', key: 'factorySalesRep', width: 18 },
  { header: 'Responsible Person (PD)', key: 'responsiblePerson', width: 18 },
  { header: 'Factory', key: 'factory', width: 18 },
  { header: 'Products', key: 'products', width: 34 },
  { header: 'Flavor or Filling', key: 'flavorFilling', width: 24 },
  { header: 'Composition', key: 'composition', width: 24 },
  { header: 'Recipe', key: 'recipe', width: 24 },
  { header: 'Packaging Condition', key: 'packagingCondition', width: 24 },
  { header: 'Storage Condition', key: 'storageCondition', width: 20 },
  { header: 'Shelf Life', key: 'shelfLife', width: 14 },
  { header: 'Cooking Condition', key: 'cookingCondition', width: 30 },
  { header: 'Certificate', key: 'certificate', width: 22 },
  { header: 'Requirements Note', key: 'reqNote', width: 26 },
  { header: 'Monthly Updates', key: 'muCount', width: 14 },
  { header: 'Latest Update', key: 'latestUpdate', width: 34 },
  { header: 'Created By', key: 'createdBy', width: 22 },
  { header: 'Last Updated', key: 'lastUpdated', width: 30 }
];

function productsText(products){
  if(!Array.isArray(products) || !products.length) return '';
  return products.map(prod => {
    const r = recipes.find(x => x.id === prod.recipeId);
    const label = r ? `${recipeDisplayLabel(r)}${fullCode(r) ? ' · ' + fullCode(r) : ''}` : 'Recipe not found';
    return `${label} — ${prod.stage || 'Requested'}`;
  }).join('\n');
}

function cookingConditionText(cc){
  if(!Array.isArray(cc) || !cc.length) return '';
  return cc.map(g => {
    const steps = (g.steps || []).filter(Boolean).map((s,i) => `${i+1}. ${s}`).join(' ');
    return [g.method, steps].filter(Boolean).join(' — ');
  }).join('\n');
}

function latestUpdateText(monthlyUpdates){
  if(!Array.isArray(monthlyUpdates) || !monthlyUpdates.length) return '';
  const sorted = [...monthlyUpdates].map(migrateMonthlyUpdate).sort((a,b) => (b.date||'').localeCompare(a.date||''));
  const mu = sorted[0];
  const parts = [mu.date, muPlanSummaryLine(mu)];
  if(mu.actionTaken) parts.push('Action: ' + mu.actionTaken);
  return parts.filter(Boolean).join('\n');
}

export async function exportProjectsToExcel(projects){
  if(!window.ExcelJS){
    tell('Excel export isn\'t available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();
  const ws = wb.addWorksheet('Projects');
  ws.columns = COLUMNS.map(c => ({ width: c.width }));
  addSectionTitleBar(ws, 'Projects', COLUMNS.length);

  const headerRow = ws.addRow(COLUMNS.map(c => c.header));
  headerRow.eachCell(cell => {
    cell.font = { bold: true, size: 11, color: { argb: XL_COLORS.groupText } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.groupFill } };
    cell.border = { top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() };
    cell.alignment = { vertical: 'middle' };
  });

  const sorted = [...projects].filter(p => !p.isUnassignedBucket).sort((a,b) => (a.projectCode || '~').localeCompare(b.projectCode || '~') || (a.name||'').localeCompare(b.name||''));
  sorted.forEach(p => {
    const req = getRequirements(p);
    const lastUpdated = (p.updatedBy && p.updatedAt !== p.createdAt)
      ? `${p.updatedBy}${p.updatedAt ? ' · ' + formatActivityDateTime(p.updatedAt) : ''}`
      : '';
    const row = ws.addRow([
      p.projectCode || '',
      p.name || '',
      PROJECT_STATUS_LABELS[p.status] || p.status || '',
      p.requestDate || '',
      p.customerName || '',
      p.destinationCountry || '',
      p.ownerSalesRep || '',
      p.factorySalesRep || '',
      p.responsiblePerson || '',
      p.factoryName || '',
      productsText(p.products),
      req.flavorFilling || '',
      req.composition || '',
      req.recipe || '',
      req.packagingCondition || '',
      req.storageCondition || '',
      req.shelfLife || '',
      cookingConditionText(req.cookingCondition),
      certificateSummaryText(req.certificate),
      req.note || '',
      (p.monthlyUpdates || []).length,
      latestUpdateText(p.monthlyUpdates),
      p.createdBy || '',
      lastUpdated
    ]);
    row.eachCell(cell => {
      cell.font = { size: 11, color: { argb: XL_COLORS.text } };
      cell.alignment = { wrapText: true, vertical: 'top' };
      cell.border = { top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() };
    });
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = datedFileName('Projects.xlsx');
  a.click();
  URL.revokeObjectURL(url);
}

// Projects by Status (List view) -> Excel, laid out like the page: the Excel-tracker columns, one section row per
// status, then the Monthly Update columns. `model` is built by projects.js from the very rows the page shows:
//   { title, headers: [...], widths: [...], groups: [{ label, rows: [{ cells: [...], image: dataUrl|'', monthPhotos: { columnIndex: [dataUrl, ...] } }] }] }
// monthPhotos are the photos attached to a Monthly Update; they sit as small thumbnails along the bottom of that month's cell.
// The project photo (if any) is placed at the left of the Product Name cell, like the thumbnail on the page.
// A photo for the sheet at its FULL stored resolution (the picture itself is embedded untouched, so it stays sharp when
// it is enlarged in Excel); only the size it is shown at is small: it fits inside a box x box square, keeping its
// proportions. (Before, each photo was redrawn into a tiny square picture, which fell apart when enlarged.)
function prepareStatusPhoto(dataUrl, box){
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const w0 = img.naturalWidth, h0 = img.naturalHeight;
      const k = Math.min(box / w0, box / h0);
      const shown = { width: Math.max(1, Math.round(w0 * k)), height: Math.max(1, Math.round(h0 * k)) };
      const m = /^data:image\/(png|jpe?g|gif);base64,/i.exec(dataUrl);
      if(m){ resolve({ base64: dataUrl, extension: m[1].toLowerCase().replace('jpg', 'jpeg'), ...shown }); return; }
      const canvas = document.createElement('canvas');   // another format (webp ...): same size, as PNG
      canvas.width = w0; canvas.height = h0;
      canvas.getContext('2d').drawImage(img, 0, 0);
      resolve({ base64: canvas.toDataURL('image/png'), extension: 'png', ...shown });
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function exportProjectsStatusTableToExcel(model){
  if(!window.ExcelJS){
    tell('Excel export is not available right now (ExcelJS failed to load) -- check your connection and try again.');
    return;
  }
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Forge';
  wb.created = new Date();
  const ws = wb.addWorksheet('Projects by Status');
  ws.columns = model.widths.map(w => ({ width: w }));
  const span = model.headers.length;
  addSectionTitleBar(ws, model.title, span);

  const head = ws.addRow(model.headers);
  head.height = 32;
  head.eachCell(cell => {
    cell.font = { bold: true, size: 11, color: { argb: xlArgb('#0c2b30') } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: xlArgb('#bfeff3') } };
    cell.border = { top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 2 }];     // title + header rows, and No. + Project Code + Product Name, stay in view

  const centered = new Set([0, 1, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16]);   // No., Project Code, Reviewed, Status, Priority, Initiated by, Target Market, Category, Owner, PD, Date, Cooked, Factory
  const PHOTO_PX = 34;
  const THUMB_PX = 44;
  const nameWidth = model.widths[2] || 30;
  // rough number of text lines a row needs (so the row is tall enough for the photo and its wrapped text)
  const linesOf = (text, width) => String(text || '').split('\n').reduce((s, p) => s + Math.max(1, Math.ceil(p.length / Math.max(6, width * 1.1))), 0);
  for(const g of model.groups){
    const bar = ws.addRow([g.label]);
    ws.mergeCells(bar.number, 1, bar.number, span);
    bar.height = 22;
    bar.getCell(1).font = { bold: true, size: 11, color: { argb: XL_COLORS.groupText } };
    bar.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XL_COLORS.groupFill } };
    bar.getCell(1).alignment = { vertical: 'middle', indent: 1 };
    for(const item of g.rows){
      const row = ws.addRow(item.cells);
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cell.border = { top: xlThinBorder(), bottom: xlThinBorder(), left: xlThinBorder(), right: xlThinBorder() };
        cell.font = { size: 11, color: { argb: XL_COLORS.text }, bold: col === 3 };
        cell.alignment = { vertical: col === 3 ? 'middle' : 'top', wrapText: true, horizontal: centered.has(col - 1) ? 'center' : 'left', indent: col === 3 ? 4 : 0 };
        if(item.reviewed) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDFF3E4' } };   // reviewed projects: the whole row green
      });
      const lines = Math.max(...item.cells.map((v, i) => linesOf(v, i === 2 ? nameWidth - 6 : (model.widths[i] || 12))));
      const monthPhotoCols = Object.keys(item.monthPhotos || {}).filter(c => (item.monthPhotos[c] || []).length);
      // a strip for the month photos is reserved under the text of the tallest cell
      row.height = Math.max(PHOTO_PX * 0.75 + 8, lines * 14.5 + 6) + (monthPhotoCols.length ? THUMB_PX * 0.75 + 8 : 0);
      const img = item.image ? await prepareStatusPhoto(item.image, PHOTO_PX) : null;
      if(img){
        const EMU = 9525;
        const yOff = Math.max(3, Math.round((row.height / 0.75 - PHOTO_PX) / 2));
        const id = wb.addImage({ base64: img.base64, extension: img.extension });
        ws.addImage(id, {
          tl: { nativeCol: 2, nativeColOff: (4 + Math.round((PHOTO_PX - img.width) / 2)) * EMU, nativeRow: row.number - 1, nativeRowOff: (yOff + Math.round((PHOTO_PX - img.height) / 2)) * EMU },
          ext: { width: img.width, height: img.height },
          editAs: 'oneCell'
        });
      }
      // photos of the Monthly Updates: a row of small thumbnails at the bottom of each month cell
      for(const col of monthPhotoCols){
        const rowPx = row.height / 0.75;
        const yOff = Math.round(rowPx - THUMB_PX - 4);
        let k = 0;
        for(const dataUrl of item.monthPhotos[col].slice(0, 6)){
          const thumb = await prepareStatusPhoto(dataUrl, THUMB_PX);
          if(!thumb) continue;
          const EMU = 9525;
          const xOff = 4 + k * (THUMB_PX + 4);
          const id = wb.addImage({ base64: thumb.base64, extension: thumb.extension });
          ws.addImage(id, {
            tl: { nativeCol: Number(col), nativeColOff: (xOff + Math.round((THUMB_PX - thumb.width) / 2)) * EMU, nativeRow: row.number - 1, nativeRowOff: (yOff + Math.round((THUMB_PX - thumb.height) / 2)) * EMU },
            ext: { width: thumb.width, height: thumb.height },
            editAs: 'oneCell'
          });
          k++;
        }
      }
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = datedFileName((model.fileName || 'Projects by Status').replace(/[\\/:*?"<>|]/g, '-') + '.xlsx');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
