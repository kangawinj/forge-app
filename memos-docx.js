// Builds the Word file of a Memo from the team's own "Meeting Memo" form (templates/meeting-memo-form.docx, a copy of
// 000000_Meeting Memo Form.docx): the header table gets Topic / Date / Company Name, Address / Participants (+ a Detail row,
// like the memos written by hand), and the Detail text and the photos go underneath it.
//
// Detail text, one line per paragraph:
//   # Heading            -> bold, underlined heading
//   - item / * item      -> bullet; indent with 2 spaces per level for a sub-bullet
//   1. item              -> numbered list (consecutive lines are one list, starting at 1)
//   **bold** anywhere    -> bold words
//   an empty line        -> an empty paragraph
// Everything else is a normal paragraph. Photos (with an optional caption) go two per row at the end under "Photos".

let jszipPromise = null;
function loadJSZip(){
  if(window.JSZip) return Promise.resolve(window.JSZip);
  if(!jszipPromise) jszipPromise = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    s.onload = () => res(window.JSZip);
    s.onerror = () => { jszipPromise = null; rej(new Error('could not load the zip library')); };
    document.head.appendChild(s);
  });
  return jszipPromise;
}

const FONT = '<w:rFonts w:ascii="Angsana New" w:hAnsi="Angsana New" w:cs="Angsana New"/>';
const xml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// "2026-11-19" -> "19/11/2026"
export function memoDateText(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}
// 20261119_Meeting Memo_BAZZ_Visited Prosper Foods.docx -- the same naming as the files already in the Memo folder
export function memoFileName(memo){
  const d = (memo.date || '').replace(/-/g, '') || '00000000';
  const clean = s => String(s || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  let name = [d, 'Meeting Memo', clean(memo.author), clean(memo.topic)].filter(Boolean).join('_');
  if(name.length > 180) name = name.slice(0, 180).trim();
  return name + '.docx';
}

// runs of one line, with **bold** parts
function runs(text, { size = 32, bold = false, underline = false, italic = false } = {}){
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g).filter(p => p !== '');
  if(!parts.length) parts.push('');
  return parts.map(p => {
    const b = bold || /^\*\*[^*]+\*\*$/.test(p);
    const t = /^\*\*[^*]+\*\*$/.test(p) ? p.slice(2, -2) : p;
    return `<w:r><w:rPr>${FONT}${b ? '<w:b/><w:bCs/>' : ''}${italic ? '<w:i/><w:iCs/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${underline ? '<w:u w:val="single"/>' : ''}</w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;
  }).join('');
}
const para = (text, opt = {}, pPr = '') => `<w:p><w:pPr>${pPr}<w:rPr>${FONT}<w:sz w:val="${opt.size || 32}"/><w:szCs w:val="${opt.size || 32}"/></w:rPr></w:pPr>${text === '' ? '' : runs(text, opt)}</w:p>`;

// the Detail text as Word paragraphs; numbered lists get their own numbering instances (returned so they can be added)
// "[Photo 2]" on a line of its own in the Detail = photo 2 of the memo placed right there (in the Word file and the preview)
export const PHOTO_LINE = /^\[photo\s*(\d+)\]$/i;
export function inlinePhotoNumbers(detail){
  return new Set(String(detail || '').split('\n').map(l => PHOTO_LINE.exec(l.trim())).filter(Boolean).map(m => +m[1]));
}
function detailXml(detail, nextNumId){
  const out = [], nums = [];
  let listNum = null;
  String(detail || '').replace(/\r/g, '').split('\n').forEach(raw => {
    const line = raw.replace(/\t/g, '  ');
    const trimmed = line.trim();
    const indent = Math.min(2, Math.floor((line.length - line.trimStart().length) / 2));
    let m;
    if(!(m = /^(\d+)[.)]\s+(.*)$/.exec(trimmed))) listNum = null;
    if(trimmed === ''){ out.push(para('')); return; }
    if((m = PHOTO_LINE.exec(trimmed))){ out.push(`@@MEMOPHOTO_${m[1]}@@`); return; }   // filled in with the picture later
    if((m = /^#{1,3}\s+(.*)$/.exec(trimmed))){ out.push(para(m[1], { bold: true, underline: true }, '<w:spacing w:before="120"/>')); return; }
    if((m = /^[-*•]\s+(.*)$/.exec(trimmed))){
      out.push(para(m[1], {}, `<w:numPr><w:ilvl w:val="${indent}"/><w:numId w:val="12"/></w:numPr>`));   // numId 12 = the form's bullet list
      return;
    }
    if((m = /^(\d+)[.)]\s+(.*)$/.exec(trimmed))){
      if(listNum === null){ listNum = nextNumId + nums.length; nums.push({ id: listNum, start: Math.max(1, +m[1] || 1) }); }
      out.push(para(m[2], {}, `<w:numPr><w:ilvl w:val="${indent}"/><w:numId w:val="${listNum}"/></w:numPr>`));
      return;
    }
    out.push(para(trimmed));
  });
  return { xml: out.join(''), nums };
}

function imageSize(dataUrl){
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
    img.onerror = () => resolve({ w: 4, h: 3 });
    img.src = dataUrl;
  });
}
function drawingXml(rid, n, cx, cy){
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${2000 + n}" name="Photo ${n}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${2000 + n}" name="photo${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

// the value cell of the header-table row whose label matches: its empty paragraph is replaced by `lines`
function fillRow(doc, labelRe, lines, size){
  const rows = doc.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || [];
  const row = rows.find(r => labelRe.test((r.match(/<w:t[^>]*>[^<]*<\/w:t>/g) || []).join('').replace(/<[^>]+>/g, '')));
  if(!row) return doc;
  const cells = row.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || [];
  if(cells.length < 2) return doc;
  const cell = cells[1];
  const tcPr = (cell.match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/) || [''])[0];
  const body = (lines.length ? lines : ['']).map(l => typeof l === 'string' ? para(l, { size }) : para(l.text, { size, bold: l.bold, underline: l.underline })).join('');
  const newRow = row.replace(cell, () => `<w:tc>${tcPr}${body}</w:tc>`);   // function forms: the text may contain "$"
  return doc.replace(row, () => newRow);
}

// memo: { topic, date, companyName, companyAddress, participants, detail }; photos: [{ dataUrl, caption }]
export async function buildMemoDocx(memo, photos){
  const JSZip = await loadJSZip();
  const res = await fetch('templates/meeting-memo-form.docx', { cache: 'no-cache' });
  if(!res.ok) throw new Error('The Meeting Memo form (templates/meeting-memo-form.docx) could not be loaded');
  const zip = await JSZip.loadAsync(await res.arrayBuffer());
  let doc = await zip.file('word/document.xml').async('string');
  let rels = await zip.file('word/_rels/document.xml.rels').async('string');
  let types = await zip.file('[Content_Types].xml').async('string');
  let numbering = zip.file('word/numbering.xml') ? await zip.file('word/numbering.xml').async('string') : null;
  const lines = v => String(v || '').replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean);

  doc = fillRow(doc, /^Topic:/, lines(memo.topic), 28);
  doc = fillRow(doc, /^Date:/, [memoDateText(memo.date)], 28);
  doc = fillRow(doc, /^Company Name/, [...lines(memo.companyName), ...lines(memo.companyAddress)], 28);
  // participants: each company bold + underlined, then its people numbered (like the memos written by hand)
  const groups = Array.isArray(memo.participantGroups) ? memo.participantGroups : [];
  const partLines = groups.length
    ? groups.flatMap(g => [...(g.company ? [{ text: g.company, bold: true, underline: true }] : []), ...(g.people || []).map((p, i) => `${i + 1}. ${[p.prefix, p.name].filter(Boolean).join(' ')}${p.position ? ' – ' + p.position : ''}`)])
    : lines(memo.participants);
  doc = fillRow(doc, /^Participants/, partLines, 28);
  // a "Detail:" row under Participants, as on the memos written by hand
  const rows = doc.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || [];
  const partRow = rows.find(r => /Participants/.test(r));
  if(partRow){
    const cells = partRow.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || [];
    if(cells.length >= 2){
      const head = partRow.slice(0, partRow.indexOf('<w:tc>'));
      const label = cells[0].replace('<w:t>Participants</w:t>', '<w:t>Detail</w:t>');
      const tcPr = (cells[1].match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/) || [''])[0];
      const detailRow = (head + label + `<w:tc>${tcPr}${para('', { size: 28 })}</w:tc></w:tr>`)
        .replace(/ w14:paraId="[0-9A-F]+"/g, '').replace(/ w14:textId="[0-9A-F]+"/g, '');
      doc = doc.replace(partRow, () => partRow + detailRow);
    }
  }


  // Detail paragraphs (numbered lists get numbering instances 100, 101, ... based on the form's decimal list)
  const det = detailXml(memo.detail, 100);
  if(det.nums.length && numbering){
    const add = det.nums.map(n => `<w:num w:numId="${n.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`).join('');
    numbering = numbering.replace('</w:numbering>', add + '</w:numbering>');
    zip.file('word/numbering.xml', numbering);
  }

  // photos: those named in the Detail ("[Photo 2]") sit there, the others two per row in a borderless table at the end
  const all = photos || [];
  const inlineNos = inlinePhotoNumbers(memo.detail);
  const usableAt = n => { const p = all[n - 1]; return p && /^data:image\/(jpeg|jpg|png);base64,/.test(p.dataUrl || '') ? p : null; };
  const registered = new Map();
  const register = async n => {
    if(registered.has(n)) return registered.get(n);
    const p = usableAt(n);
    if(!p){ registered.set(n, null); return null; }
    const ext = /^data:image\/png/.test(p.dataUrl) ? 'png' : 'jpeg';
    const rid = `rIdMemoPhoto${n}`;
    zip.file(`word/media/memo_photo_${n}.${ext}`, p.dataUrl.split(',')[1], { base64: true });
    rels = rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/memo_photo_${n}.${ext}"/></Relationships>`);
    if(!new RegExp(`Extension="${ext}"`, 'i').test(types)) types = types.replace('<Default ', `<Default Extension="${ext}" ContentType="image/${ext}"/><Default `);
    const r = { p, rid, ...(await imageSize(p.dataUrl)) };
    registered.set(n, r);
    return r;
  };
  // in the text: the size it had in Word when known, otherwise up to about 14 x 10 cm
  let detXml = det.xml;
  for(const n of inlineNos){
    const r = await register(n);
    const token = `@@MEMOPHOTO_${n}@@`;
    let xmlPic;
    if(r){
      let cx = r.p.cx, cy = r.p.cy;
      if(!(cx > 0 && cy > 0)){ const k = Math.min(5.5 * 914400 / r.w, 4 * 914400 / r.h); cx = r.w * k; cy = r.h * k; }
      const fit = Math.min(1, 6.0 * 914400 / cx);
      xmlPic = `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${drawingXml(r.rid, n, Math.round(cx * fit), Math.round(cy * fit))}</w:p>`
        + (r.p.caption ? para(r.p.caption, { size: 28, italic: true }, '<w:jc w:val="center"/>') : '');
    }else xmlPic = para(`[Photo ${n}]`);
    detXml = detXml.split(token).join(xmlPic);
  }
  let photoXml = '';
  const endNos = all.map((_, i) => i + 1).filter(n => !inlineNos.has(n) && usableAt(n));
  if(endNos.length){
    const MAX_W = 2.95 * 914400, MAX_H = 2.6 * 914400;   // EMU: about 7.5 x 6.6 cm per photo
    const cellsXml = [];
    for(const n of endNos){
      const r = await register(n);
      const k = Math.min(MAX_W / r.w, MAX_H / r.h);
      const cx = Math.round(r.w * k), cy = Math.round(r.h * k);
      cellsXml.push(`<w:tc><w:tcPr><w:tcW w:w="2500" w:type="pct"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${drawingXml(r.rid, n, cx, cy)}</w:p>${para(r.p.caption ? `${n}. ${r.p.caption}` : `${n}.`, { size: 28, italic: true }, '<w:jc w:val="center"/>')}</w:tc>`);
    }
    if(cellsXml.length % 2) cellsXml.push(`<w:tc><w:tcPr><w:tcW w:w="2500" w:type="pct"/></w:tcPr>${para('')}</w:tc>`);
    const none = '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>';
    let trs = '';
    for(let i = 0; i < cellsXml.length; i += 2) trs += `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellsXml[i]}${cellsXml[i + 1]}</w:tr>`;
    photoXml = para('Photos', { bold: true, underline: true }, '<w:spacing w:before="240"/>')
      + `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${none}</w:tblBorders><w:tblLook w:val="0000"/></w:tblPr><w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>${trs}</w:tbl>`
      + para('');
  }

  // what came after the table (one empty paragraph) becomes the Detail text and the photos
  doc = doc.replace(/(<\/w:tbl>)([\s\S]*?)(<w:sectPr)/, (all, endTbl, between, sect) => `${endTbl}${detXml || para('')}${photoXml}${sect}`);
  zip.file('word/document.xml', doc);
  zip.file('word/_rels/document.xml.rels', rels);
  zip.file('[Content_Types].xml', types);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// ---------- On-screen preview: the memo laid out like the Word file (the form's logo, blue title bar, label rows, Detail, photos) ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const boldHtml = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
let previewLogo = null;
async function formLogo(){
  if(previewLogo !== null) return previewLogo;
  try{
    const JSZip = await loadJSZip();
    const res = await fetch('templates/meeting-memo-form.docx', { cache: 'no-cache' });
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const f = zip.file('word/media/image1.png');
    previewLogo = f ? 'data:image/png;base64,' + await f.async('base64') : '';
  }catch(e){ previewLogo = ''; }
  return previewLogo;
}
function detailHtml(detail, photos){
  const out = [];
  let counters = null;
  String(detail || '').replace(/\r/g, '').split('\n').forEach(raw => {
    const line = raw.replace(/\t/g, '  ');
    const trimmed = line.trim();
    const indent = Math.min(2, Math.floor((line.length - line.trimStart().length) / 2));
    const pad = `padding-left:${0.9 + indent * 1.2}em;`;
    let m;
    if(!(m = /^(\d+)[.)]\s+(.*)$/.exec(trimmed))) counters = null;
    if(trimmed === ''){ out.push('<div class="mp-line">&nbsp;</div>'); return; }
    if((m = PHOTO_LINE.exec(trimmed))){
      const p = (photos || [])[+m[1] - 1];
      if(p && /^data:image\//.test(p.dataUrl || '')){
        const w = p.cx > 0 ? Math.min(160, p.cx / 36000) : 0;   // EMU -> mm, as wide as it was in Word
        out.push(`<div class="mp-inline-photo"><img src="${p.dataUrl}" alt="" style="${w ? `width:${w.toFixed(1)}mm;` : ''}">${p.caption ? `<div class="mp-inline-cap">${esc(p.caption)}</div>` : ''}</div>`);
      }else out.push(`<div class="mp-line">${esc(trimmed)}</div>`);
      return;
    }
    if((m = /^#{1,3}\s+(.*)$/.exec(trimmed))){ out.push(`<div class="mp-line mp-head">${boldHtml(m[1])}</div>`); return; }
    if((m = /^[-*•]\s+(.*)$/.exec(trimmed))){ out.push(`<div class="mp-line mp-li" style="${pad}"><span class="mp-mark">${['•', '◦', '▪'][indent]}</span>${boldHtml(m[1])}</div>`); return; }
    if((m = /^(\d+)[.)]\s+(.*)$/.exec(trimmed))){
      if(!counters) counters = [0, 0, 0];
      if(counters[indent] === 0) counters[indent] = Math.max(1, +m[1] || 1) - 1;   // a list starts from the number typed on its first line
      counters[indent]++;
      for(let i = indent + 1; i < 3; i++) counters[i] = 0;
      out.push(`<div class="mp-line mp-li" style="${pad}"><span class="mp-mark">${counters[indent]}.</span>${boldHtml(m[2])}</div>`);
      return;
    }
    out.push(`<div class="mp-line">${boldHtml(trimmed)}</div>`);
  });
  return out.join('');
}
export async function memoPreviewHtml(memo, photos){
  const lines = v => String(v || '').replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean);
  const groups = Array.isArray(memo.participantGroups) ? memo.participantGroups : [];
  const partHtml = groups.length
    ? groups.map(g => `${g.company ? `<div><b><u>${esc(g.company)}</u></b></div>` : ''}${(g.people || []).map((p, i) => `<div>${i + 1}. ${esc([p.prefix, p.name].filter(Boolean).join(' '))}${p.position ? ' – ' + esc(p.position) : ''}</div>`).join('')}`).join('')
    : lines(memo.participants).map(l => `<div>${esc(l)}</div>`).join('');
  const inlineNos = inlinePhotoNumbers(memo.detail);
  const endPhotos = (photos || []).map((p, i) => ({ p, n: i + 1 })).filter(({ p, n }) => p && /^data:image\//.test(p.dataUrl || '') && !inlineNos.has(n));
  const logo = await formLogo();
  return `
    <div class="mp-doc" data-logo="${logo}">
      <div class="mp-flow">
        <table class="mp-table">
          <tr><td colspan="2" class="mp-title">Meeting Memo</td></tr>
          <tr><td class="mp-label">Topic:</td><td>${lines(memo.topic).map(esc).join('<br>')}</td></tr>
          <tr><td class="mp-label">Date:</td><td>${esc(memoDateText(memo.date))}</td></tr>
          <tr><td class="mp-label">Company Name,<br>Address,:</td><td>${[...lines(memo.companyName), ...lines(memo.companyAddress)].map(esc).join('<br>')}</td></tr>
          <tr><td class="mp-label">Participants:</td><td>${partHtml}</td></tr>
          <tr><td class="mp-label">Detail</td><td></td></tr>
        </table>
        ${detailHtml(memo.detail, photos)}
        ${endPhotos.length ? `<div class="mp-line mp-head" style="margin-top:14px;">Photos</div>` : ''}
        ${Array.from({ length: Math.ceil(endPhotos.length / 2) }, (_, r) => `<div class="mp-photos">${endPhotos.slice(r * 2, r * 2 + 2).map(({ p, n }) => `<figure><img src="${p.dataUrl}" alt=""><figcaption>${n}.${p.caption ? ' ' + esc(p.caption) : ''}</figcaption></figure>`).join('')}</div>`).join('')}
      </div>
    </div>`;
}
// Splits the preview into Letter-size pages (the Word form's paper), each with the logo on top and "1 of 3" at the bottom right
// like the form's footer. Call once the preview is on screen (it measures the lines). Page breaks are close to Word's, not exact.
export async function paginateMemoPreview(docEl){
  const flow = docEl.querySelector('.mp-flow');
  if(!flow) return;
  await Promise.all(Array.from(flow.querySelectorAll('img')).map(img => img.decode ? img.decode().catch(() => {}) : null));
  try{ await document.fonts.ready; }catch(e){ /* fonts API missing */ }
  const blocks = Array.from(flow.children);
  flow.remove();
  const logo = docEl.dataset.logo || '';
  const pages = [];
  const newPage = () => {
    const p = document.createElement('div');
    p.className = 'mp-page';
    p.innerHTML = `${logo ? `<div class="mp-header"><img src="${logo}" alt=""></div>` : ''}<div class="mp-body"></div><div class="mp-footer"></div>`;
    docEl.appendChild(p);
    pages.push(p);
    return p.querySelector('.mp-body');
  };
  let body = newPage();
  for(const b of blocks){
    body.appendChild(b);
    if(body.scrollHeight > body.clientHeight + 1 && body.children.length > 1){
      body.removeChild(b);
      // a blank line is not carried to the top of the next page
      if(b.classList.contains('mp-line') && !b.textContent.trim()) continue;
      body = newPage();
      body.appendChild(b);
    }
  }
  pages.forEach((p, i) => { p.querySelector('.mp-footer').textContent = `${i + 1} of ${pages.length}`; });
}

// ---------- Reading a memo back from its Word file (after it was edited in Word) ----------
// Returns the parts it can find: { topic, date, companyName, companyAddress, participantGroups, detail, photos }.
// photos: every picture in the file outside the form table (in the text or in the photo table), in order, with its caption
// when it sits in the photo table ("2. caption" under it).
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const wq = (el, tag) => Array.from(el.getElementsByTagNameNS(W, tag));
const wattr = (el, name) => el ? (el.getAttributeNS(W, name) ?? el.getAttribute('w:' + name)) : null;
const kids = (el, tag) => Array.from(el.childNodes).filter(n => n.nodeType === 1 && n.namespaceURI === W && n.localName === tag);
const onOff = el => !!el && !['0', 'false', 'none'].includes(String(wattr(el, 'val') ?? 'true'));
function paraInfo(p){
  const runs = wq(p, 'r').filter(r => !r.closest || !r.closest('del'));
  const parts = runs.map(r => {
    const rPr = kids(r, 'rPr')[0];
    let text = '';
    Array.from(r.childNodes).forEach(n => {
      if(n.namespaceURI !== W) return;
      if(n.localName === 't') text += n.textContent;
      else if(n.localName === 'tab') text += ' ';
      else if(n.localName === 'br') text += ' ';
    });
    return { text, bold: onOff(rPr && kids(rPr, 'b')[0]), underline: onOff(rPr && kids(rPr, 'u')[0]) };
  }).filter(x => x.text !== '');
  const plain = parts.map(x => x.text).join('');
  const visible = parts.filter(x => x.text.trim());
  const allBold = visible.length > 0 && visible.every(x => x.bold);
  const allUnder = visible.length > 0 && visible.every(x => x.underline);
  // **bold** marks for bold parts inside an otherwise plain line
  let marked = '';
  if(allBold) marked = plain.trim() ? `**${plain.trim()}**` : plain;
  else{
    const merged = [];
    parts.forEach(x => { const last = merged[merged.length - 1]; if(last && last.bold === x.bold) last.text += x.text; else merged.push({ ...x }); });
    marked = merged.map(x => x.bold && x.text.trim() ? x.text.replace(/^(\s*)(.*?)(\s*)$/, '$1**$2**$3') : x.text).join('');
  }
  const pPr = kids(p, 'pPr')[0];
  const numPr = pPr && kids(pPr, 'numPr')[0];
  const numId = numPr ? wattr(kids(numPr, 'numId')[0], 'val') : null;
  const ilvl = numPr ? +(wattr(kids(numPr, 'ilvl')[0], 'val') || 0) : 0;
  return { plain: plain.trim(), marked: marked.trim(), allBold, allUnder, numId: numId && numId !== '0' ? numId : null, ilvl: Math.min(2, ilvl) };
}
export async function readMemoDocx(fileOrBlob){
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(await fileOrBlob.arrayBuffer());
  const parse = s => new DOMParser().parseFromString(s, 'application/xml');
  const doc = parse(await zip.file('word/document.xml').async('string'));
  // which numbering is a bullet list and which a numbered one
  const bulletNum = new Set();
  const numStart = new Map();
  if(zip.file('word/numbering.xml')){
    const nd = parse(await zip.file('word/numbering.xml').async('string'));
    const absBullet = new Map();
    const absStart = new Map();
    wq(nd, 'abstractNum').forEach(a => {
      const lv0 = wq(a, 'lvl').find(l => (wattr(l, 'ilvl') || '0') === '0');
      absBullet.set(wattr(a, 'abstractNumId'), !!lv0 && wattr(wq(lv0, 'numFmt')[0], 'val') === 'bullet');
      absStart.set(wattr(a, 'abstractNumId'), lv0 && wq(lv0, 'start')[0] ? +wattr(wq(lv0, 'start')[0], 'val') || 1 : 1);
    });
    wq(nd, 'num').forEach(n => {
      const abs = wattr(wq(n, 'abstractNumId')[0], 'val');
      if(absBullet.get(abs)) bulletNum.add(wattr(n, 'numId'));
      const ov = wq(n, 'lvlOverride').find(o => (wattr(o, 'ilvl') || '0') === '0');
      const so = ov && wq(ov, 'startOverride')[0];
      numStart.set(wattr(n, 'numId'), so ? +wattr(so, 'val') || 1 : (absStart.get(abs) || 1));
    });
  }
  const body = wq(doc, 'body')[0];
  const out = {};
  const blipNo = new Map();   // picture element -> photo number
  const blocks = Array.from(body.childNodes).filter(n => n.nodeType === 1 && n.namespaceURI === W && (n.localName === 'tbl' || n.localName === 'p'));
  const formTbl = blocks.find(b => b.localName === 'tbl');
  if(formTbl){
    kids(formTbl, 'tr').forEach(tr => {
      const cells = kids(tr, 'tc');
      if(cells.length < 2) return;
      const label = wq(cells[0], 'p').map(p => paraInfo(p).plain).join(' ').trim();
      const paras = wq(cells[1], 'p').map(paraInfo).filter(x => x.plain);
      if(/^Topic/i.test(label)) out.topic = paras.map(x => x.plain).join(' ');
      else if(/^Date/i.test(label)){
        const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(paras.map(x => x.plain).join(' '));
        if(m) out.date = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      }else if(/^Company/i.test(label)){
        out.companyName = paras[0] ? paras[0].plain : '';
        out.companyAddress = paras.slice(1).map(x => x.plain).join('\n');
      }else if(/^Participants/i.test(label)){
        const groups = [];
        paras.forEach(x => {
          const m = /^\d+[.)]\s*(.*)$/.exec(x.plain);
          if(m || x.numId){
            if(!groups.length) groups.push({ company: '', people: [] });
            const [name, ...rest] = (m ? m[1] : x.plain).split(/\s+[–-]\s+/);
            groups[groups.length - 1].people.push({ name: name.trim(), position: rest.join(' - ').trim() });
          }else groups.push({ company: x.plain, people: [] });
        });
        out.participantGroups = groups;
      }
    });
  }
  // pictures: the images the document's text points to (not the header logo), each once, in reading order
  const rels = zip.file('word/_rels/document.xml.rels') ? parse(await zip.file('word/_rels/document.xml.rels').async('string')) : null;
  const relTarget = new Map(rels ? Array.from(rels.getElementsByTagName('Relationship')).map(r => [r.getAttribute('Id'), r.getAttribute('Target')]) : []);
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  out.photos = [];
  const seen = new Map();   // image file -> photo number
  const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
  for(const blip of Array.from(body.getElementsByTagNameNS(A, 'blip'))){
    if(formTbl && formTbl.contains(blip)) continue;
    const rid = blip.getAttributeNS(R, 'embed') || blip.getAttribute('r:embed');
    const target = rid && relTarget.get(rid);
    if(!target) continue;
    if(seen.has(target)){ blipNo.set(blip, seen.get(target)); continue; }
    const path = target.startsWith('/') ? target.slice(1) : 'word/' + target.replace(/^\.\//, '');
    const ext = (path.split('.').pop() || '').toLowerCase();
    const f = MIME[ext] && zip.file(path);
    if(!f) continue;   // EMF / WMF drawings and missing files are left out
    seen.set(target, out.photos.length + 1);
    blipNo.set(blip, out.photos.length + 1);
    let caption = '';
    const cell = blip.closest ? blip.closest('tc') : null;
    if(cell){
      const own = blip.closest('p');
      const after = wq(cell, 'p').filter(p => p !== own && (own.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING)).map(p => paraInfo(p).plain).find(Boolean);
      if(after) caption = after.replace(/^\d+[.)]\s*/, '').trim();
    }
    let fr = blip.parentNode;
    while(fr && fr.nodeType === 1 && !(fr.namespaceURI === WP && (fr.localName === 'inline' || fr.localName === 'anchor'))) fr = fr.parentNode;
    const extent = fr && fr.nodeType === 1 ? Array.from(fr.childNodes).find(c => c.localName === 'extent') : null;
    out.photos.push({ dataUrl: `data:${MIME[ext]};base64,` + await f.async('base64'), caption, cx: extent ? +extent.getAttribute('cx') || 0 : 0, cy: extent ? +extent.getAttribute('cy') || 0 : 0 });
  }
  // the Detail: everything after the form table, up to the "Photos" heading / photo table
  const lines = [];
  let lastPic = 0;
  const isCaptionPara = p => {
    const jc = wq(p, 'jc')[0];
    if(!jc || wattr(jc, 'val') !== 'center') return false;
    const rs = wq(p, 'r').filter(r => wq(r, 't').some(t => t.textContent.trim()));
    return rs.length > 0 && rs.every(r => { const i = wq(r, 'i')[0]; return i && !/^(0|false)$/.test(wattr(i, 'val') || ''); });
  };
  let started = false;
  const running = new Map();   // numId -> [level 0, 1, 2 counters]: a Word list keeps counting through the document
  for(const b of blocks){
    if(!started){ if(b === formTbl) started = true; continue; }
    if(b.localName === 'tbl') break;
    const x = paraInfo(b);
    if(/^Photos$/i.test(x.plain) && x.allBold) break;
    const picNos = Array.from(b.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'blip')).map(bl => blipNo.get(bl)).filter(Boolean);
    if(picNos.length){   // a picture in the text: "[Photo n]" where it is (after the line's own text, if any)
      if(x.plain) lines.push(x.marked);
      picNos.forEach(n => lines.push(`[Photo ${n}]`));
      lastPic = x.plain ? 0 : picNos[picNos.length - 1];
      continue;
    }
    // the centred italic line right under a picture is its caption (as Forge writes it), not Detail text
    if(lastPic && x.plain && isCaptionPara(b)){ out.photos[lastPic - 1].caption = x.plain; lastPic = 0; continue; }
    lastPic = 0;
    const pad = '  '.repeat(x.ilvl);
    if(x.numId && bulletNum.has(x.numId)){ lines.push(`${pad}- ${x.marked}`); continue; }
    if(x.numId){
      let counters = running.get(x.numId);
      if(!counters){ counters = [(numStart.get(x.numId) || 1) - 1, 0, 0]; running.set(x.numId, counters); }
      counters[x.ilvl]++;
      for(let i = x.ilvl + 1; i < 3; i++) counters[i] = 0;
      lines.push(`${pad}${counters[x.ilvl]}. ${x.marked}`);
      continue;
    }
    if(!x.plain){ lines.push(''); continue; }
    if(x.allBold && x.allUnder){ lines.push(`# ${x.plain}`); continue; }
    lines.push(x.marked);
  }
  while(lines.length && lines[lines.length - 1] === '') lines.pop();
  while(lines.length && lines[0] === '') lines.shift();
  const inText = inlinePhotoNumbers(lines.join('\n'));
  out.photos.forEach((p, i) => { if(!inText.has(i + 1)){ p.cx = 0; p.cy = 0; } });   // the size only matters for a picture in the text
  if(started) out.detail = lines.join('\n');
  return out;
}
