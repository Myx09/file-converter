// file-converter – everything runs locally in the browser.
// Libraries are loaded on demand from free public CDNs.

const CDN = {
  heic2any: 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
  jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  autotable: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js',
  mammoth: 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
  pdfjs: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  pdfjsWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
  fontRegular: 'https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans.ttf',
  fontBold: 'https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans-Bold.ttf',
  draco: 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/',
};
const FFMPEG_SOURCES = [
  { core: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js', wasm: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm' },
  { core: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js', wasm: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm' },
];

/* ------------------------------------------------------------------ helpers */
const $ = (s, r = document) => r.querySelector(s);
const ext = (n) => ((/\.([^./\\]+)$/.exec(n) || [])[1] || '').toLowerCase();
const baseName = (n) => n.replace(/\.[^./\\]+$/, '') || 'file';
const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
const safeName = (s) => String(s).replace(/[^\p{L}\p{N} ._-]+/gu, '_').trim() || 'sheet';
const parseXml = (t) => new DOMParser().parseFromString(t, 'application/xml');

function fmtSize(b) {
  if (b < 1024) return b + ' B';
  const u = ['KB', 'MB', 'GB'];
  let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < 2);
  return b.toLocaleString('en-US', { maximumFractionDigits: b < 10 ? 1 : 0 }) + ' ' + u[i];
}
function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
/* ------------------------------------------------------------------ consent
   Before anything is loaded from a third-party server (CDN), the visitor is asked.
   Conversions that need no external library never show the dialog. */
const CONSENT_KEY = 'file-converter-cdn-consent';
let consentGiven = false;
try { consentGiven = localStorage.getItem(CONSENT_KEY) === 'yes'; } catch {}
let consentPrompt = null;
class ConsentError extends Error {}
function ensureConsent() {
  if (consentGiven) return Promise.resolve();
  if (consentPrompt) return consentPrompt;
  consentPrompt = new Promise((resolve, reject) => {
    const dlg = document.getElementById('consent');
    const remember = document.getElementById('consent-remember');
    const finish = (ok) => {
      dlg.removeEventListener('close', onClose);
      if (dlg.open) dlg.close();
      consentPrompt = null;
      if (ok) {
        consentGiven = true;
        if (remember.checked) { try { localStorage.setItem(CONSENT_KEY, 'yes'); } catch {} }
        resolve();
      } else {
        reject(new ConsentError('Cancelled – this conversion needs a tool from an external server. Click “Convert” again to choose.'));
      }
    };
    const onClose = () => finish(false);
    document.getElementById('consent-yes').onclick = () => finish(true);
    document.getElementById('consent-no').onclick = () => finish(false);
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
  return consentPrompt;
}
function revokeConsent() {
  consentGiven = false;
  try { localStorage.removeItem(CONSENT_KEY); } catch {}
}

const scriptCache = {};
async function loadScript(src) {
  await ensureConsent();
  if (!scriptCache[src]) {
    scriptCache[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => {
        delete scriptCache[src];
        s.remove();
        reject(new Error('Could not load a required library from ' + new URL(src).hostname + '. Are you online?'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptCache[src];
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    const img = new Image();
    img.onload = () => { if (typeof src !== 'string') setTimeout(() => URL.revokeObjectURL(url), 1000); resolve(img); };
    img.onerror = () => { if (typeof src !== 'string') URL.revokeObjectURL(url); reject(new Error('Could not read the image.')); };
    img.src = url;
  });
}
const canvasToBlob = (c, type, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not create the image.'))), type, q));
async function readTextSmart(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}
function dirOf(p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
function joinPath(dir, rel) {
  rel = rel.split('#')[0];
  try { rel = decodeURIComponent(rel); } catch {}
  if (rel.startsWith('/')) return rel.slice(1);
  const out = [];
  for (const p of (dir ? dir.split('/') : []).concat(rel.split('/'))) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop(); else out.push(p);
  }
  return out.join('/');
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };

/* ----------------------------------------------------------------- settings */
const STORE_KEY = 'file-converter-settings';
const settings = { quality: 90, svgScale: 2, mp3: 192, fastVideo: true, csvSep: ',', target: '' };
try { Object.assign(settings, JSON.parse(localStorage.getItem(STORE_KEY) || '{}')); } catch {}
function saveSettings() { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch {} }
const sepChar = () => (settings.csvSep === 'tab' ? '\t' : settings.csvSep);

/* ================================================================== IMAGES */
async function convertImage(file, from, to) {
  let src = file;
  if (from === 'heic' || from === 'heif') {
    await loadScript(CDN.heic2any);
    const out = await window.heic2any({ blob: file, toType: 'image/png' });
    src = Array.isArray(out) ? out[0] : out;
  } else if (from === 'svg') {
    src = await prepareSvg(file);
  }
  const img = await loadImage(src);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error('Unknown image size.');
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (to === 'jpg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(img, 0, 0, w, h);
  const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[to];
  const blob = await canvasToBlob(c, mime, settings.quality / 100);
  if (blob.type !== mime) throw new Error(`Your browser cannot create ${to.toUpperCase()} images.`);
  return { blob };
}

async function prepareSvg(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.localName !== 'svg') throw new Error('Invalid SVG file.');
  const wAttr = svg.getAttribute('width') || '', hAttr = svg.getAttribute('height') || '';
  let w = /%/.test(wAttr) ? 0 : parseFloat(wAttr);
  let h = /%/.test(hAttr) ? 0 : parseFloat(hAttr);
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const hasVb = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  if (!(w > 0) && !(h > 0)) { if (hasVb) { w = vb[2]; h = vb[3]; } else { w = 512; h = 512; } }
  else if (!(w > 0)) w = h * (hasVb ? vb[2] / vb[3] : 1);
  else if (!(h > 0)) h = w * (hasVb ? vb[3] / vb[2] : 1);
  if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const s = Number(settings.svgScale) || 1;
  svg.setAttribute('width', Math.round(w * s));
  svg.setAttribute('height', Math.round(h * s));
  if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
}

/* =============================================================== PDF WRITER */
const fontCache = {};
async function fetchB64(url) {
  if (fontCache[url]) return fontCache[url];
  await ensureConsent();
  const r = await fetch(url);
  if (!r.ok) throw new Error('font');
  return (fontCache[url] = bytesToB64(new Uint8Array(await r.arrayBuffer())));
}

class PdfFlow {
  static async create(title) {
    await loadScript(CDN.jspdf);
    await loadScript(CDN.autotable);
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true });
    let fam = 'helvetica', unicode = false;
    try {
      const [r, b] = await Promise.all([fetchB64(CDN.fontRegular), fetchB64(CDN.fontBold)]);
      doc.addFileToVFS('DejaVuSans.ttf', r); doc.addFont('DejaVuSans.ttf', 'DejaVu', 'normal');
      doc.addFileToVFS('DejaVuSans-Bold.ttf', b); doc.addFont('DejaVuSans-Bold.ttf', 'DejaVu', 'bold');
      fam = 'DejaVu'; unicode = true;
    } catch (e) { console.warn('Unicode font not loaded, using Helvetica', e); }
    if (title) doc.setProperties({ title });
    return new PdfFlow(doc, fam, unicode);
  }
  constructor(doc, fam, unicode) {
    this.doc = doc; this.fam = fam; this.unicode = unicode;
    this.M = 56;
    this.W = doc.internal.pageSize.getWidth();
    this.H = doc.internal.pageSize.getHeight();
    this.y = this.M; this.empty = true;
  }
  get cw() { return this.W - 2 * this.M; }
  clean(s) {
    s = String(s).replace(/\u00a0/g, ' ');
    if (this.unicode) return s;
    return s.replace(/[“”„‟″]/g, '"').replace(/[‘’‚‛′]/g, "'").replace(/[–—]/g, '-')
      .replace(/…/g, '...').replace(/[•·]/g, '-').replace(/[^\x00-\xff]/g, '?');
  }
  ensure(h) { if (this.y + h > this.H - this.M) { this.doc.addPage(); this.y = this.M; } }
  newPage() { if (!this.empty && this.y > this.M) { this.doc.addPage(); this.y = this.M; } }
  space(h) { this.y += h; }
  text(str, o = {}) {
    str = this.clean(str);
    if (!str.trim()) return;
    const size = o.size || 11, indent = o.indent || 0, lh = size * 1.4;
    const d = this.doc;
    d.setFont(this.fam, o.bold ? 'bold' : 'normal');
    d.setFontSize(size);
    d.setTextColor(20, 20, 20);
    const width = this.cw - indent;
    const lines = o.pre
      ? str.split('\n').flatMap((l) => (l === '' ? [''] : d.splitTextToSize(l, width)))
      : d.splitTextToSize(str, width);
    if (o.before && !this.empty) this.y += o.before;
    if (o.keep) this.ensure(lh * lines.length + 40);
    for (const line of lines) {
      this.ensure(lh);
      d.text(line, this.M + indent, this.y, { baseline: 'top' });
      this.y += lh;
    }
    this.y += o.after ?? size * 0.6;
    this.empty = false;
  }
  async image(src) {
    const img = await loadImage(src);
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return;
    const k = Math.min(1, 2000 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    let pw = w * 0.75, ph = h * 0.75;
    const s = Math.min(1, this.cw / pw, (this.H - 2 * this.M) / ph);
    pw *= s; ph *= s;
    this.ensure(ph);
    this.doc.addImage(c.toDataURL('image/jpeg', 0.85), 'JPEG', this.M, this.y, pw, ph);
    this.y += ph + 8;
    this.empty = false;
  }
  table(rows) {
    rows = rows.filter((r) => r.length);
    if (!rows.length) return;
    const n = Math.max(...rows.map((r) => r.length));
    const body = rows.map((r) => { const a = r.map((c) => this.clean(c)); while (a.length < n) a.push(''); return a; });
    this.doc.autoTable({
      startY: this.y, body, theme: 'grid',
      margin: { left: this.M, right: this.M, top: this.M, bottom: this.M },
      styles: { font: this.fam, fontSize: 9, cellPadding: 4, lineColor: [200, 200, 200], lineWidth: 0.5, textColor: [20, 20, 20] },
    });
    this.y = this.doc.lastAutoTable.finalY + 10;
    this.empty = false;
  }
  blob() { return this.doc.output('blob'); }
}

/* Walks HTML (from DOCX or EPUB) and writes it into a PdfFlow. */
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'figure', 'figcaption', 'blockquote',
  'ul', 'ol', 'li', 'table', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'body', 'dl', 'dt', 'dd', 'center', 'address']);
const H_SIZE = { h1: 22, h2: 18, h3: 15, h4: 13, h5: 12, h6: 11 };
const SKIP = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noscript']);
const isImgTag = (t) => t === 'img' || t === 'image' || t === 'svg';
const BLOCK_SEL = [...BLOCK, 'img', 'svg', 'image'].join(',');

async function renderHtml(flow, root, resolveImg) {
  const BR = '\uE000';
  const tagOf = (el) => (el.localName || '').toLowerCase();

  async function image(el) {
    try { const src = await resolveImg(el); if (src) await flow.image(src); }
    catch (e) { console.warn('Image skipped', e); }
  }
  async function listItem(li, marker, indent) {
    let buf = '';
    const rest = [];
    for (const c of li.childNodes) {
      if (c.nodeType === 1 && ['ul', 'ol', 'table', 'pre', 'img', 'svg'].includes(tagOf(c))) rest.push(c);
      else buf += c.textContent;
    }
    flow.text(`${marker} ${norm(buf)}`, { indent, after: 3 });
    for (const c of rest) await walk(c, indent);
  }
  async function container(node, indent) {
    let buf = '';
    const flush = () => {
      const t = buf.replace(/\s+/g, ' ').replace(new RegExp(` ?${BR} ?`, 'g'), '\n').trim();
      if (t) flow.text(t, { indent, pre: t.includes('\n') });
      buf = '';
    };
    for (const c of node.childNodes) {
      if (c.nodeType === 3 || c.nodeType === 4) { buf += c.nodeValue; continue; }
      if (c.nodeType !== 1) continue;
      const tag = tagOf(c);
      if (SKIP.has(tag)) continue;
      if (tag === 'br') { buf += BR; continue; }
      if (BLOCK.has(tag) || isImgTag(tag)) { flush(); await walk(c, indent); continue; }
      if (c.querySelector && c.querySelector(BLOCK_SEL)) { flush(); await container(c, indent); continue; }
      buf += c.textContent;
    }
    flush();
  }
  async function walk(node, indent) {
    if (node.nodeType !== 1) return;
    const tag = tagOf(node);
    if (SKIP.has(tag)) return;
    if (H_SIZE[tag]) {
      flow.text(norm(node.textContent), { size: H_SIZE[tag], bold: true, before: H_SIZE[tag] * 0.6, keep: true, indent });
      for (const im of node.querySelectorAll('img')) await image(im);
      return;
    }
    if (isImgTag(tag)) return image(node);
    if (tag === 'hr') return flow.space(10);
    if (tag === 'pre') return flow.text(node.textContent.replace(/\t/g, '    '), { pre: true, size: 9.5, indent });
    if (tag === 'table') {
      const rows = [...node.querySelectorAll('tr')].map((tr) =>
        [...tr.children].filter((c) => /^t[dh]$/.test(tagOf(c))).map((c) => norm(c.textContent)));
      return flow.table(rows);
    }
    if (tag === 'ul' || tag === 'ol') {
      let i = 0;
      for (const li of node.children) {
        if (tagOf(li) !== 'li') { await walk(li, indent + 14); continue; }
        i++;
        await listItem(li, tag === 'ol' ? `${i}.` : '•', indent + 14);
      }
      return flow.space(4);
    }
    if (tag === 'blockquote') return container(node, indent + 20);
    return container(node, indent);
  }
  await container(root, 0);
}

/* =============================================================== DOCUMENTS */
async function docxToPdf(file, job) {
  await loadScript(CDN.mammoth);
  job.status('Reading document…');
  const res = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${res.value}</body></html>`, 'text/html');
  const flow = await PdfFlow.create(baseName(file.name));
  job.status('Creating PDF…');
  await renderHtml(flow, doc.body, (el) => el.getAttribute('src'));
  return { blob: flow.blob() };
}

async function txtToPdf(file) {
  const text = await readTextSmart(file);
  const flow = await PdfFlow.create(baseName(file.name));
  flow.text(text.replace(/\r\n?/g, '\n').replace(/\t/g, '    '), { pre: true, size: 10.5, after: 0 });
  return { blob: flow.blob() };
}

async function epubToPdf(file, job) {
  await loadScript(CDN.jszip);
  const zip = await window.JSZip.loadAsync(file);
  const read = (p) => { const f = zip.file(p); return f ? f.async('string') : null; };
  const containerXml = await read('META-INF/container.xml');
  if (!containerXml) throw new Error('Not a valid EPUB file.');
  const opfPath = parseXml(containerXml).getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path');
  const opfText = opfPath && (await read(opfPath));
  if (!opfText) throw new Error('EPUB table of contents not found.');
  const opf = parseXml(opfText);
  const opfDir = dirOf(opfPath);
  const manifest = {};
  for (const it of opf.getElementsByTagNameNS('*', 'item')) {
    manifest[it.getAttribute('id')] = { href: joinPath(opfDir, it.getAttribute('href') || ''), type: it.getAttribute('media-type') };
  }
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map((r) => manifest[r.getAttribute('idref')]).filter(Boolean);
  if (!spine.length) throw new Error('The EPUB contains no chapters.');
  const title = opf.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || baseName(file.name);

  const flow = await PdfFlow.create(title);
  let i = 0;
  for (const ch of spine) {
    i++;
    job.status(`Chapter ${i} of ${spine.length}…`);
    job.progress(i / spine.length);
    const raw = await read(ch.href);
    if (!raw) continue;
    let doc = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = new DOMParser().parseFromString(raw, 'text/html');
    const body = doc.getElementsByTagNameNS('*', 'body')[0] || doc.documentElement;
    flow.newPage();
    await renderHtml(flow, body, async (el) => {
      let target = el;
      if ((el.localName || '').toLowerCase() === 'svg') target = el.getElementsByTagNameNS('*', 'image')[0];
      if (!target) return null;
      const href = target.getAttribute('src') || target.getAttribute('href') || target.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (!href) return null;
      if (/^data:/.test(href)) return href;
      const p = joinPath(dirOf(ch.href), href);
      const f = zip.file(p);
      if (!f) return null;
      return new Blob([await f.async('uint8array')], { type: MIME[ext(p)] || 'application/octet-stream' });
    });
  }
  return { blob: flow.blob() };
}

/* PDF reading (pdf.js) */
async function loadPdf(file) {
  await loadScript(CDN.pdfjs);
  const lib = window.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = CDN.pdfjsWorker;
  return lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
}

async function pdfPageParagraphs(page) {
  const tc = await page.getTextContent();
  const lines = [];
  for (const it of tc.items) {
    if (!('str' in it) || !it.str) continue;
    const x = it.transform[4], y = it.transform[5];
    const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - y) < Math.max(last.size, size) * 0.5) {
      if (x - last.endX > size * 0.2 && !/\s$/.test(last.text) && !/^\s/.test(it.str)) last.text += ' ';
      last.text += it.str;
      last.endX = x + (it.width || 0);
      last.size = Math.max(last.size, size);
    } else {
      lines.push({ y, text: it.str, endX: x + (it.width || 0), size });
    }
  }
  const paras = [];
  let cur = null, prev = null;
  for (const ln of lines) {
    const text = ln.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const gap = prev ? prev.y - ln.y : 0;
    const newPara = !cur || gap < 0 || gap > prev.size * 1.8 || Math.abs(ln.size - prev.size) > 1;
    if (newPara) {
      cur = { text, size: ln.size };
      paras.push(cur);
    } else if (/[A-Za-zÀ-ÿ]-$/.test(cur.text) && /^[a-zà-ÿ]/.test(text)) {
      cur.text = cur.text.slice(0, -1) + text;
    } else {
      cur.text += ' ' + text;
    }
    prev = ln;
  }
  return paras;
}

function xmlEsc(s) {
  return String(s)
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}
function wPara(text, { size, bold, pageBreakBefore } = {}) {
  const sz = size ? `<w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/>` : '';
  return `<w:p>${pageBreakBefore ? '<w:pPr><w:pageBreakBefore/></w:pPr>' : ''}<w:r><w:rPr>${bold ? '<w:b/>' : ''}${sz}</w:rPr><w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p>`;
}
function wImage(rid, n, cx, cy, pageBreakBefore) {
  return `<w:p>${pageBreakBefore ? '<w:pPr><w:pageBreakBefore/></w:pPr>' : ''}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Page ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="page${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';

async function buildDocx(bodyXml, media) {
  await loadScript(CDN.jszip);
  const zip = new window.JSZip();
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  zip.file('[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  const rels = media.map((m) => `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('');
  zip.file('word/_rels/document.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels}</Relationships>`);
  zip.file('word/styles.xml', STYLES_XML);
  zip.file('word/document.xml', `${X}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  for (const m of media) zip.file('word/media/' + m.name, m.data);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

async function renderPdfPageJpeg(page) {
  const vp = page.getViewport({ scale: 1.6 });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await canvasToBlob(c, 'image/jpeg', 0.85);
  return { data: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}

async function pdfToDocx(file, job) {
  const pdf = await loadPdf(file);
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    job.status(`Reading page ${p} of ${pdf.numPages}…`);
    job.progress((p - 1) / pdf.numPages);
    const page = await pdf.getPage(p);
    const paras = await pdfPageParagraphs(page);
    const chars = paras.reduce((n, x) => n + x.text.length, 0);
    pages.push(chars < 5 ? { image: await renderPdfPageJpeg(page) } : { paras });
  }
  const sizes = [];
  for (const pg of pages) for (const pa of pg.paras || []) for (let i = 0; i < Math.min(pa.text.length, 500); i += 20) sizes.push(pa.size);
  sizes.sort((a, b) => a - b);
  const body = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 11;

  let xml = '', imgCount = 0;
  const media = [];
  const maxW = 5760720, maxH = 9 * 914400; // EMU
  pages.forEach((pg, idx) => {
    const brk = idx > 0;
    if (pg.image) {
      imgCount++;
      const id = 'rIdImg' + imgCount;
      media.push({ id, name: `page${imgCount}.jpeg`, data: pg.image.data });
      let cx = maxW, cy = Math.round(maxW * pg.image.h / pg.image.w);
      if (cy > maxH) { cy = maxH; cx = Math.round(maxH * pg.image.w / pg.image.h); }
      xml += wImage(id, imgCount, cx, cy, brk);
      return;
    }
    pg.paras.forEach((pa, j) => {
      const heading = pa.size >= body * 1.25 && pa.text.length < 200;
      xml += wPara(pa.text, heading
        ? { size: Math.min(28, Math.max(13, pa.size)), bold: true, pageBreakBefore: brk && j === 0 }
        : { pageBreakBefore: brk && j === 0 });
    });
  });
  if (!xml) xml = wPara('');
  const blob = await buildDocx(xml, media);
  return { blob, note: imgCount ? `Done · ${imgCount} scanned page(s) added as images` : null };
}

async function pdfToTxt(file, job) {
  const pdf = await loadPdf(file);
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    job.status(`Reading page ${p} of ${pdf.numPages}…`);
    job.progress(p / pdf.numPages);
    const paras = await pdfPageParagraphs(await pdf.getPage(p));
    out.push(paras.map((x) => x.text).join('\n\n'));
  }
  return { blob: new Blob([out.join('\n\n\f\n\n')], { type: 'text/plain;charset=utf-8' }) };
}

/* ================================================================ FFMPEG */
const FF = {
  worker: null, ready: null, pending: null, onProgress: null,
  async ensure() {
    if (this.ready) return this.ready;
    await ensureConsent();
    if (this.ready) return this.ready;
    this.worker = new Worker('ffmpeg-worker.js');
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'progress') { if (this.onProgress && data.progress >= 0 && data.progress <= 1) this.onProgress(data.progress); return; }
      if (data.type === 'log') return;
      const p = this.pending;
      this.pending = null;
      if (!p) return;
      if (data.type === 'error') p.reject(new Error(data.message)); else p.resolve(data);
    };
    this.worker.onerror = (e) => {
      const p = this.pending;
      this.pending = null;
      this.kill();
      if (p) p.reject(new Error(e.message || 'Video engine error.'));
    };
    this.ready = this.call({ type: 'load', sources: FFMPEG_SOURCES }).catch((e) => { this.kill(); throw e; });
    return this.ready;
  },
  call(msg, transfer) {
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      this.worker.postMessage(msg, transfer || []);
    });
  },
  kill() { if (this.worker) this.worker.terminate(); this.worker = null; this.ready = null; },
  async run(file, attempts, output, onProgress) {
    await this.ensure();
    this.onProgress = onProgress;
    const inName = 'input.' + (ext(file.name) || 'bin');
    const data = await file.arrayBuffer();
    try {
      const res = await this.call({
        type: 'exec',
        input: { name: inName, data },
        attempts: attempts.map((a) => a.map((x) => (x === '{in}' ? inName : x))),
        output,
      }, [data]);
      return new Uint8Array(res.data);
    } catch (e) {
      this.kill();
      throw e;
    } finally {
      this.onProgress = null;
    }
  },
};

async function convertVideo(file, from, job) {
  job.status('Loading video engine (~30 MB, first time only)…');
  await FF.ensure();
  job.status('Converting…');
  job.progress(0);
  const out = 'output.mp4';
  const attempts = [];
  if (settings.fastVideo && ['mov', 'mkv', 'm4v', 'ts', 'flv', '3gp', 'mp4'].includes(from)) {
    attempts.push(['-i', '{in}', '-map', '0:v:0?', '-map', '0:a:0?', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  }
  attempts.push(['-i', '{in}', '-map', '0:v:0?', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
    '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  const data = await FF.run(file, attempts, out, (p) => job.progress(p));
  return { blob: new Blob([data], { type: 'video/mp4' }) };
}

async function convertAudio(file, to, job) {
  job.status('Loading audio engine (~30 MB, first time only)…');
  await FF.ensure();
  job.status('Converting…');
  job.progress(0);
  const out = 'output.' + to;
  const args = to === 'mp3'
    ? ['-i', '{in}', '-vn', '-c:a', 'libmp3lame', '-b:a', settings.mp3 + 'k', '-map_metadata', '0', '-id3v2_version', '3', out]
    : ['-i', '{in}', '-vn', '-c:a', 'pcm_s16le', out];
  const data = await FF.run(file, [args], out, (p) => job.progress(p));
  return { blob: new Blob([data], { type: to === 'mp3' ? 'audio/mpeg' : 'audio/wav' }) };
}

/* ================================================================== DATA */
function csvField(v, sep) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') v = JSON.stringify(v);
  v = String(v);
  return (v.includes(sep) || /["\r\n]/.test(v)) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
function toCsv(header, rows) {
  const sep = sepChar();
  const lines = [];
  if (header) lines.push(header.map((h) => csvField(h, sep)).join(sep));
  for (const r of rows) lines.push(r.map((v) => csvField(v, sep)).join(sep));
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}
function detectDelimiter(text) {
  const lines = text.slice(0, 50000).split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
  let best = ',', bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => l.split(d).length - 1);
    if (!counts.length || !counts[0]) continue;
    const score = counts.filter((c) => c === counts[0]).length * 1000 + counts[0];
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}
function parseCsv(text, d) {
  const rows = [];
  let row = [], f = '', q = false, fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"' && fieldStart) { q = true; fieldStart = false; }
    else if (c === d) { row.push(f); f = ''; fieldStart = true; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = ''; fieldStart = true;
    } else { f += c; fieldStart = false; }
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function typedValue(v, d) {
  const t = v.trim();
  if (t.length < 16 && /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (d === ';' && t.length < 20 && /^-?(\d{1,3}(\.\d{3})+|\d+),\d+$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (t === 'true') return true;
  if (t === 'false') return false;
  return v;
}
async function readCsvFile(file) {
  const text = await readTextSmart(file);
  const d = ext(file.name) === 'tsv' ? '\t' : detectDelimiter(text);
  const rows = parseCsv(text, d).filter((r) => r.some((c) => c.trim() !== ''));
  return rows.map((r) => r.map((v) => typedValue(v, d)));
}
function aoaToXlsxBlob(aoa, sheetName = 'Sheet1') {
  const XLSX = window.XLSX;
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const n = Math.max(0, ...aoa.map((r) => r.length));
  ws['!cols'] = Array.from({ length: n }, (_, c) => ({
    wch: Math.min(60, Math.max(8, ...aoa.slice(0, 200).map((r) => String(r[c] ?? '').length + 2))),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, safeName(sheetName).slice(0, 31));
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function zipOutputs(file, outs, to) {
  if (outs.length === 1) return { blob: outs[0].blob };
  await loadScript(CDN.jszip);
  const zip = new window.JSZip();
  const used = new Set();
  for (const o of outs) {
    let name = `${baseName(file.name)}_${safeName(o.name)}.${to}`, k = 2;
    while (used.has(name)) name = `${baseName(file.name)}_${safeName(o.name)}_${k++}.${to}`;
    used.add(name);
    zip.file(name, o.blob);
  }
  return {
    blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }),
    name: `${baseName(file.name)}_${to}.zip`,
    note: `Done · ${outs.length} files bundled as ZIP`,
  };
}

async function sheetConvert(file, to) {
  await loadScript(CDN.xlsx);
  const XLSX = window.XLSX;
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  if (to === 'json') {
    const result = {};
    for (const n of wb.SheetNames) result[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: null });
    const data = wb.SheetNames.length === 1 ? result[wb.SheetNames[0]] : result;
    return { blob: new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }) };
  }
  const outs = wb.SheetNames.map((n) => ({
    name: n,
    blob: new Blob(['\ufeff' + XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: sepChar(), RS: '\r\n', blankrows: false })], { type: 'text/csv;charset=utf-8' }),
  })).filter((o) => o.blob.size > 5);
  if (!outs.length) throw new Error('The spreadsheet is empty.');
  return zipOutputs(file, outs, 'csv');
}

async function csvConvert(file, to) {
  const rows = await readCsvFile(file);
  if (!rows.length) throw new Error('The CSV file is empty.');
  if (to === 'xlsx') {
    await loadScript(CDN.xlsx);
    return { blob: aoaToXlsxBlob(rows, baseName(file.name)) };
  }
  const [head, ...body] = rows;
  const keys = head.map((h, i) => String(h).trim() || `column${i + 1}`);
  const data = body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] === undefined || r[i] === '' ? null : r[i]])));
  return { blob: new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }) };
}

function flatten(v, prefix, out) {
  if (v === null || typeof v !== 'object') { out[prefix || 'value'] = v; return out; }
  if (Array.isArray(v)) {
    out[prefix || 'value'] = v.every((x) => x === null || typeof x !== 'object') ? v.join('; ') : JSON.stringify(v);
    return out;
  }
  const entries = Object.entries(v);
  if (!entries.length && prefix) { out[prefix] = ''; return out; }
  for (const [k, x] of entries) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  return out;
}
function jsonRecords(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    const arrays = Object.values(data).filter((v) => Array.isArray(v) && v.length && v.some((x) => x && typeof x === 'object'));
    if (arrays.length === 1) return arrays[0];
  }
  return [data];
}
async function parseJsonFile(file) {
  const text = (await readTextSmart(file)).trim();
  try { return JSON.parse(text); }
  catch (e) {
    try { return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)); } // JSON Lines
    catch { throw new Error('Invalid JSON: ' + e.message); }
  }
}
async function jsonConvert(file, to) {
  const records = jsonRecords(await parseJsonFile(file)).map((r) => flatten(r, '', {}));
  const header = [];
  const seen = new Set();
  for (const r of records) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); header.push(k); }
  const rows = records.map((r) => header.map((k) => (r[k] === undefined ? '' : r[k])));
  if (to === 'xlsx') {
    await loadScript(CDN.xlsx);
    return { blob: aoaToXlsxBlob([header, ...rows], baseName(file.name)) };
  }
  return { blob: new Blob([toCsv(header, rows)], { type: 'text/csv;charset=utf-8' }) };
}

function xmlNodeToJs(el) {
  const obj = {};
  for (const a of el.attributes) obj['@' + a.name] = a.value;
  const kids = [...el.children];
  const text = [...el.childNodes].filter((n) => n.nodeType === 3 || n.nodeType === 4).map((n) => n.nodeValue).join('').trim();
  if (!kids.length) {
    if (!el.attributes.length) return text;
    if (text) obj['#text'] = text;
    return obj;
  }
  const multi = new Set();
  for (const k of kids) {
    const name = k.nodeName;
    const v = xmlNodeToJs(k);
    if (Object.prototype.hasOwnProperty.call(obj, name)) {
      if (!multi.has(name)) { obj[name] = [obj[name]]; multi.add(name); }
      obj[name].push(v);
    } else obj[name] = v;
  }
  if (text) obj['#text'] = text;
  return obj;
}
async function xmlToJson(file) {
  const doc = parseXml(await readTextSmart(file));
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error('Invalid XML: ' + norm(err.textContent).slice(0, 160));
  const root = doc.documentElement;
  return { blob: new Blob([JSON.stringify({ [root.nodeName]: xmlNodeToJs(root) }, null, 2)], { type: 'application/json' }) };
}

/* SQL dump -> CSV (INSERT statements and PostgreSQL COPY blocks) */
const cleanIdent = (s) => s.trim().replace(/[`"[\]]/g, '').split('.').pop();
function splitTopLevel(s) {
  const parts = [];
  let depth = 0, q = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; cur += c; continue; }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
function parseSqlValues(s) {
  const rows = [];
  let i = 0;
  const n = s.length;
  const ws = () => { while (i < n && /\s/.test(s[i])) i++; };
  const readString = () => {
    i++;
    let out = '';
    while (i < n) {
      const c = s[i];
      if (c === '\\') { const e = s[i + 1]; out += ({ n: '\n', r: '\r', t: '\t', 0: '\0', b: '\b', Z: '\x1a' })[e] ?? e; i += 2; continue; }
      if (c === "'") { if (s[i + 1] === "'") { out += "'"; i += 2; continue; } i++; break; }
      out += c; i++;
    }
    return out;
  };
  while (i < n) {
    ws();
    if (s[i] !== '(') break;
    i++;
    const row = [];
    while (i < n) {
      ws();
      if (/[EeNn]/.test(s[i]) && s[i + 1] === "'") i++;
      let v;
      if (s[i] === "'") v = readString();
      else {
        const start = i;
        let depth = 0;
        while (i < n) {
          const c = s[i];
          if (c === "'") { readString(); continue; }
          if (c === '(') depth++;
          else if (c === ')') { if (depth === 0) break; depth--; }
          else if (c === ',' && depth === 0) break;
          i++;
        }
        const raw = s.slice(start, i).trim();
        v = /^NULL$/i.test(raw) ? null : raw;
      }
      row.push(v);
      ws();
      if (s[i] === ',') { i++; continue; }
      if (s[i] === ')') { i++; break; }
      break;
    }
    rows.push(row);
    ws();
    if (s[i] === ',') { i++; continue; }
    break;
  }
  return rows;
}
function parseSqlDump(sql) {
  const tables = new Map();
  const table = (name) => { if (!tables.has(name)) tables.set(name, { cols: null, rows: [] }); return tables.get(name); };
  const IDENT = '((?:[`"\\[][^`"\\]]+[`"\\]]|[\\w$]+)(?:\\.(?:[`"\\[][^`"\\]]+[`"\\]]|[\\w$]+))*)';
  const reCreate = new RegExp('^CREATE\\s+(?:TEMPORARY\\s+|UNLOGGED\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?' + IDENT + '\\s*\\(', 'i');
  const reInsert = new RegExp('^(?:INSERT|REPLACE)\\s+(?:LOW_PRIORITY\\s+|DELAYED\\s+|HIGH_PRIORITY\\s+)?(?:IGNORE\\s+)?INTO\\s+' + IDENT + '\\s*(\\(([^)]*)\\))?\\s*VALUES\\s*', 'i');
  const reCopy = new RegExp('^COPY\\s+' + IDENT + '\\s*(?:\\(([^)]*)\\))?\\s+FROM\\s+stdin', 'i');

  const addRows = (t, cols, rows) => {
    if (cols) {
      if (!t.cols) t.cols = [...cols];
      const idx = cols.map((c) => { let k = t.cols.indexOf(c); if (k < 0) { t.cols.push(c); k = t.cols.length - 1; } return k; });
      rows = rows.map((r) => { const a = []; idx.forEach((k, j) => { a[k] = r[j]; }); return a; });
    }
    for (const r of rows) t.rows.push(r);
  };
  const handle = (stmt) => {
    const s = stmt.trim();
    if (!s) return;
    let m;
    if ((m = reCreate.exec(s))) {
      const body = s.slice(m[0].length, s.lastIndexOf(')'));
      const cols = splitTopLevel(body).map((d) => d.trim())
        .filter((d) => d && !/^(PRIMARY|KEY|UNIQUE|CONSTRAINT|INDEX|FOREIGN|CHECK|FULLTEXT|SPATIAL|EXCLUDE|LIKE)\b/i.test(d))
        .map((d) => cleanIdent((d.match(/^([`"[][^`"\]]+[`"\]]|\S+)/) || [d])[1]));
      const t = table(cleanIdent(m[1]));
      if (!t.cols) t.cols = cols;
    } else if ((m = reInsert.exec(s))) {
      const cols = m[3] ? splitTopLevel(m[3]).map(cleanIdent) : null;
      addRows(table(cleanIdent(m[1])), cols, parseSqlValues(s.slice(m[0].length)));
    }
  };

  const n = sql.length;
  let i = 0, parts = [], segStart = 0;
  const stmtText = () => parts.join('') + sql.slice(segStart, i);
  while (i < n) {
    const c = sql[i];
    if ((c === '-' && sql[i + 1] === '-') || (c === '#' && !stmtText().trim())) {
      parts.push(sql.slice(segStart, i));
      const e = sql.indexOf('\n', i);
      i = e < 0 ? n : e + 1; segStart = i; continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      parts.push(sql.slice(segStart, i));
      const e = sql.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2; segStart = i; continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '\\' && c === "'") { j += 2; continue; }
        if (sql[j] === c) { if (sql[j + 1] === c) { j += 2; continue; } break; }
        j++;
      }
      i = j + 1; continue;
    }
    if (c === ';') {
      const stmt = stmtText();
      i++; parts = []; segStart = i;
      const cm = reCopy.exec(stmt.trim());
      if (cm) {
        const nl = sql.indexOf('\n', i);
        let pos = nl < 0 ? n : nl + 1;
        const rows = [];
        while (pos < n) {
          let e = sql.indexOf('\n', pos);
          if (e < 0) e = n;
          const line = sql.slice(pos, e).replace(/\r$/, '');
          pos = e + 1;
          if (line === '\\.') break;
          rows.push(line.split('\t').map((f) => (f === '\\N' ? null : f.replace(/\\(.)/g, (_, x) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v' })[x] ?? x))));
        }
        addRows(table(cleanIdent(cm[1])), cm[2] ? splitTopLevel(cm[2]).map(cleanIdent) : null, rows);
        i = Math.min(pos, n); segStart = i;
      } else handle(stmt);
      continue;
    }
    i++;
  }
  handle(stmtText());
  return tables;
}
async function sqlToCsv(file) {
  const tables = parseSqlDump(await readTextSmart(file));
  const outs = [];
  for (const [name, t] of tables) {
    if (!t.rows.length) continue;
    const width = Math.max(t.cols ? t.cols.length : 0, ...t.rows.map((r) => r.length));
    const header = Array.from({ length: width }, (_, k) => (t.cols && t.cols[k]) || `column${k + 1}`);
    const rows = t.rows.map((r) => Array.from({ length: width }, (_, k) => (r[k] === undefined ? '' : r[k])));
    outs.push({ name, blob: new Blob([toCsv(header, rows)], { type: 'text/csv;charset=utf-8' }) });
  }
  if (!outs.length) throw new Error('No table data (INSERT or COPY statements) found.');
  const res = await zipOutputs(file, outs, 'csv');
  if (outs.length === 1 && tables.size > 1) res.name = `${baseName(file.name)}_${safeName(outs[0].name)}.csv`;
  return res;
}

/* ==================================================================== 3D */
async function glbToGltf(file) {
  const buf = await file.arrayBuffer();
  const dv = new DataView(buf);
  if (buf.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a valid GLB file.');
  let off = 12, json = null, bin = null;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const chunk = new Uint8Array(buf, off + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  if (!json) throw new Error('The GLB file has no JSON chunk.');
  if (bin && json.buffers && json.buffers[0] && json.buffers[0].uri === undefined) {
    json.buffers[0].uri = 'data:application/octet-stream;base64,' + bytesToB64(bin);
  }
  return { blob: new Blob([JSON.stringify(json, null, 2)], { type: 'model/gltf+json' }) };
}

async function modelToObj(file, kind) {
  await ensureConsent();
  const THREE = await import('three');
  const { OBJExporter } = await import('three/addons/exporters/OBJExporter.js');
  const buf = await file.arrayBuffer();
  let obj;
  if (kind === 'stl') {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    obj = new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial());
  } else if (kind === 'fbx') {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    obj = new FBXLoader().parse(buf, '');
  } else {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath(CDN.draco);
    loader.setDRACOLoader(draco);
    obj = (await loader.parseAsync(buf, '')).scene;
  }
  obj.updateMatrixWorld(true);
  const text = new OBJExporter().parse(obj);
  if (!text.trim()) throw new Error('The model contains no exportable geometry.');
  return { blob: new Blob([text], { type: 'text/plain' }) };
}

/* ============================================================ FORMAT TABLE */
const IMG_IN = ['png', 'jpg', 'jpeg', 'webp', 'heic', 'heif', 'svg', 'gif', 'bmp', 'avif', 'ico'];
const VIDEO_IN = ['mov', 'mkv', 'avi', 'webm', 'flv', 'wmv', 'm4v', '3gp', 'mpg', 'mpeg', 'ts', 'mp4'];
const AUDIO_IN = ['wav', 'flac', 'm4a', 'ogg', 'oga', 'aac', 'opus', 'wma', 'aiff', 'aif', 'mp3'];

const TARGET_GROUPS = [
  { label: 'Image', items: [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WEBP']] },
  { label: 'Document', items: [['pdf', 'PDF'], ['docx', 'DOCX (Word)'], ['txt', 'TXT']] },
  { label: 'Video', items: [['mp4', 'MP4']] },
  { label: 'Audio', items: [['mp3', 'MP3'], ['wav', 'WAV']] },
  { label: 'Data', items: [['csv', 'CSV'], ['xlsx', 'XLSX (Excel)'], ['json', 'JSON']] },
  { label: '3D model', items: [['obj', 'OBJ'], ['gltf', 'GLTF']] },
];

// Returns { targetFormat: converterFunction } for an input extension.
function convertersFor(e) {
  const t = {};
  if (IMG_IN.includes(e)) {
    for (const to of ['jpg', 'png', 'webp']) if (to !== e && !(to === 'jpg' && e === 'jpeg')) t[to] = (f) => convertImage(f, e, to);
  }
  if (VIDEO_IN.includes(e)) {
    t.mp4 = (f, j) => convertVideo(f, e, j);
    t.mp3 = (f, j) => convertAudio(f, 'mp3', j);
  }
  if (AUDIO_IN.includes(e)) {
    if (e !== 'mp3') t.mp3 = (f, j) => convertAudio(f, 'mp3', j);
    if (e !== 'wav') t.wav = (f, j) => convertAudio(f, 'wav', j);
  }
  switch (e) {
    case 'docx': t.pdf = docxToPdf; break;
    case 'pdf': t.docx = pdfToDocx; t.txt = pdfToTxt; break;
    case 'txt': case 'md': case 'log': t.pdf = txtToPdf; break;
    case 'epub': t.pdf = epubToPdf; break;
    case 'xlsx': case 'xls': case 'ods': t.csv = (f) => sheetConvert(f, 'csv'); t.json = (f) => sheetConvert(f, 'json'); break;
    case 'csv': case 'tsv': t.xlsx = (f) => csvConvert(f, 'xlsx'); t.json = (f) => csvConvert(f, 'json'); break;
    case 'json': t.csv = (f) => jsonConvert(f, 'csv'); t.xlsx = (f) => jsonConvert(f, 'xlsx'); break;
    case 'xml': t.json = xmlToJson; break;
    case 'sql': t.csv = sqlToCsv; break;
    case 'glb': t.gltf = glbToGltf; t.obj = (f) => modelToObj(f, 'glb'); break;
    case 'stl': t.obj = (f) => modelToObj(f, 'stl'); break;
    case 'fbx': t.obj = (f) => modelToObj(f, 'fbx'); break;
  }
  return t;
}
const UNSUPPORTED = {
  blend: 'BLEND files can only be opened by Blender itself. In Blender use File → Export → FBX.',
  doc: 'The old Word format (.doc) isn’t supported. Save it as .docx first.',
  ppt: 'PowerPoint files aren’t supported.',
  pptx: 'PowerPoint files aren’t supported.',
};
function categoryOf(e) {
  if (IMG_IN.includes(e)) return 'img';
  if (VIDEO_IN.includes(e)) return 'video';
  if (AUDIO_IN.includes(e)) return 'audio';
  if (['docx', 'pdf', 'txt', 'md', 'log', 'epub', 'doc'].includes(e)) return 'doc';
  if (['xlsx', 'xls', 'ods', 'csv', 'tsv', 'json', 'xml', 'sql'].includes(e)) return 'data';
  if (['glb', 'gltf', 'stl', 'fbx', 'obj', 'blend'].includes(e)) return '3d';
  return '';
}

const FORMAT_GROUPS = [
  { cat: 'img', title: 'Images', pairs: [['PNG', 'JPG'], ['HEIC', 'JPG'], ['WEBP', 'PNG'], ['SVG', 'PNG']], extra: 'Any image (also GIF, BMP, AVIF) to JPG, PNG or WEBP.' },
  { cat: 'doc', title: 'Documents', pairs: [['DOCX', 'PDF'], ['PDF', 'DOCX'], ['TXT', 'PDF'], ['EPUB', 'PDF']], extra: 'Also PDF → TXT.' },
  { cat: 'video', title: 'Video', pairs: [['MOV', 'MP4'], ['MKV', 'MP4'], ['AVI', 'MP4'], ['WEBM', 'MP4']], extra: 'Extract the sound of any video as MP3.' },
  { cat: 'audio', title: 'Audio', pairs: [['WAV', 'MP3'], ['FLAC', 'MP3'], ['M4A', 'MP3'], ['OGG', 'MP3']], extra: 'Also AAC, OPUS, WMA, AIFF – and anything to WAV.' },
  { cat: 'data', title: 'Data & spreadsheets', pairs: [['XLSX', 'CSV'], ['CSV', 'XLSX'], ['JSON', 'CSV'], ['XML', 'JSON'], ['SQL', 'CSV']], extra: 'Also XLSX/CSV ↔ JSON.' },
  { cat: '3d', title: '3D models', pairs: [['FBX', 'OBJ'], ['GLB', 'GLTF'], ['STL', 'OBJ'], ['BLEND', 'FBX', true]], extra: 'BLEND needs Blender itself – not possible in a browser.' },
];

/* ===================================================================== UI */
const jobs = [];
const queue = [];
let running = false;
const listEl = $('#jobs');
const targetEl = $('#target');
const startBtn = $('#start');
const hintEl = $('#hint');

function buildTargetSelect() {
  targetEl.innerHTML = '';
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = 'Choose target format…';
  targetEl.appendChild(ph);
  for (const g of TARGET_GROUPS) {
    const og = document.createElement('optgroup');
    og.label = g.label;
    for (const [v, l] of g.items) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = l;
      og.appendChild(o);
    }
    targetEl.appendChild(og);
  }
}
function availableTargets() {
  const set = new Set();
  for (const j of jobs) for (const k of Object.keys(j.converters)) set.add(k);
  return set;
}
function refreshTargets() {
  const avail = availableTargets();
  for (const o of targetEl.querySelectorAll('option[value]:not([value=""])')) {
    o.disabled = jobs.length > 0 && !avail.has(o.value);
  }
  for (const og of targetEl.querySelectorAll('optgroup')) {
    og.hidden = jobs.length > 0 && ![...og.children].some((o) => !o.disabled);
  }
  const cur = targetEl.value;
  if (jobs.length && (!cur || !avail.has(cur))) {
    // pick the best target for the most recently added file
    const last = [...jobs].reverse().find((j) => Object.keys(j.converters).length);
    if (last) {
      const keys = Object.keys(last.converters);
      targetEl.value = keys.includes(settings.target) ? settings.target : keys[0];
    } else targetEl.value = '';
  }
}

function addFiles(fileList) {
  const files = [...fileList].filter((f) => f && f.size !== undefined);
  for (const file of files) {
    const e = ext(file.name);
    const job = { file, e, converters: convertersFor(e), state: 'ready', result: null, resultTarget: null, url: null };
    jobs.push(job);
    renderJob(job);
  }
  refreshTargets();
  updateJobsForTarget();
  updateUI();
}

function renderJob(job) {
  const li = document.createElement('li');
  li.className = 'job';
  li.innerHTML = `
    <div class="job-badge"></div>
    <div class="job-main">
      <div class="job-name"></div>
      <div class="job-meta"><span class="job-size"></span><span>·</span><span class="job-status"></span></div>
      <div class="bar" hidden><i></i></div>
    </div>
    <div class="job-side">
      <a class="btn small ok dl" hidden>Download</a>
      <button class="icon-btn remove" type="button" title="Remove" aria-label="Remove">×</button>
    </div>`;
  const badge = $('.job-badge', li);
  badge.textContent = (job.e || '?').toUpperCase().slice(0, 4);
  badge.dataset.cat = categoryOf(job.e);
  $('.job-name', li).textContent = job.file.name;
  $('.job-name', li).title = job.file.name;
  $('.job-size', li).textContent = fmtSize(job.file.size);
  $('.remove', li).onclick = () => removeJob(job);
  job.el = li;
  job.status = (t) => { $('.job-status', li).textContent = t; };
  job.progress = (r) => {
    const bar = $('.bar', li);
    bar.hidden = false;
    bar.classList.toggle('indet', r == null);
    if (r != null) bar.firstElementChild.style.width = Math.round(Math.min(1, Math.max(0, r)) * 100) + '%';
  };
  listEl.appendChild(li);
}

function setState(job, state) {
  job.state = state;
  const li = job.el;
  li.dataset.state = state;
  $('.bar', li).hidden = state !== 'working';
  $('.remove', li).disabled = state === 'working';
  const dl = $('.dl', li);
  dl.hidden = state !== 'done';
}

// Re-evaluate every file against the currently selected target format.
function updateJobsForTarget() {
  const to = targetEl.value;
  for (const job of jobs) {
    if (job.state === 'working' || job.state === 'queued') continue;
    if (job.state === 'error' && job.errorTarget === to) continue;
    if (!Object.keys(job.converters).length) {
      setState(job, 'unsupported');
      job.status(UNSUPPORTED[job.e] || `.${job.e || '?'} files aren’t supported.`);
    } else if (job.result && job.resultTarget === to) {
      setState(job, 'done');
      job.status(job.result.note || 'Done');
    } else if (!to) {
      setState(job, 'ready');
      job.status('Choose a target format');
    } else if (!job.converters[to]) {
      setState(job, 'skip');
      job.status(`Can’t convert ${job.e.toUpperCase()} to ${to.toUpperCase()} – possible: ${Object.keys(job.converters).map((k) => k.toUpperCase()).join(', ')}`);
    } else {
      setState(job, 'ready');
      const big = job.e && VIDEO_IN.includes(job.e) && job.file.size > 700 * 1024 * 1024;
      job.status(big ? `Ready → ${to.toUpperCase()} · very large, may fail in the browser` : `Ready → ${to.toUpperCase()}`);
    }
  }
}

function removeJob(job) {
  if (job.state === 'working') return;
  if (job.url) URL.revokeObjectURL(job.url);
  jobs.splice(jobs.indexOf(job), 1);
  const qi = queue.indexOf(job);
  if (qi >= 0) queue.splice(qi, 1);
  job.el.remove();
  refreshTargets();
  updateJobsForTarget();
  updateUI();
}

function friendlyError(err) {
  const m = String((err && err.message) || err || 'Unknown error');
  if (err instanceof ConsentError) return m;
  if (/memory|allocation|RangeError/i.test(m)) return 'Not enough memory – the file is too large for the browser.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'A required tool could not be downloaded. Check your internet connection.';
  return m;
}

async function runJob(job, to) {
  setState(job, 'working');
  job.status('Starting…');
  job.progress(null);
  try {
    const r = await job.converters[to](job.file, job);
    if (job.url) URL.revokeObjectURL(job.url);
    job.result = { blob: r.blob, name: r.name || `${baseName(job.file.name)}.${to}`, note: r.note };
    job.resultTarget = to;
    job.url = URL.createObjectURL(r.blob);
    const dl = $('.dl', job.el);
    dl.href = job.url;
    dl.download = job.result.name;
    dl.textContent = `Download · ${fmtSize(r.blob.size)}`;
    setState(job, 'done');
    job.status(r.note || `Done → ${job.result.name}`);
  } catch (err) {
    console.error(err);
    setState(job, 'error');
    job.errorTarget = to;
    job.status(err instanceof ConsentError ? friendlyError(err) : 'Error: ' + friendlyError(err));
  }
  updateUI();
}

async function pump() {
  if (running) return;
  running = true;
  updateUI();
  while (queue.length) {
    const { job, to } = queue.shift();
    if (!jobs.includes(job)) continue;
    await runJob(job, to);
  }
  running = false;
  updateJobsForTarget();
  updateUI();
}

function startAll() {
  const to = targetEl.value;
  if (!to) return;
  for (const job of jobs) {
    if ((job.state === 'ready' || job.state === 'error') && job.converters[to]) {
      setState(job, 'queued');
      job.status('Waiting…');
      queue.push({ job, to });
    }
  }
  pump();
}

async function downloadZip() {
  const done = jobs.filter((j) => j.state === 'done' && j.result);
  if (!done.length) return;
  const btn = $('#zip');
  btn.disabled = true;
  btn.textContent = 'Packing…';
  try {
    await loadScript(CDN.jszip);
    const zip = new window.JSZip();
    const used = new Set();
    for (const j of done) {
      let name = j.result.name, k = 2;
      while (used.has(name)) name = `${baseName(j.result.name)} (${k++}).${ext(j.result.name)}`;
      used.add(name);
      zip.file(name, j.result.blob);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'converted-files.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (e) {
    alert(friendlyError(e));
  } finally {
    btn.textContent = 'Download all (ZIP)';
    updateUI();
  }
}

function updateUI() {
  $('#jobs-section').hidden = !jobs.length;
  const to = targetEl.value;
  const convertible = jobs.filter((j) => (j.state === 'ready' || j.state === 'error') && to && j.converters[to]).length;
  startBtn.disabled = running || !convertible;
  startBtn.textContent = running ? 'Converting…' : convertible > 1 ? `Convert ${convertible} files` : 'Convert';
  $('#zip').disabled = jobs.filter((j) => j.state === 'done').length < 2;
  $('#clear').disabled = running;

  hintEl.classList.remove('warn');
  if (!jobs.length) hintEl.textContent = 'Add files, then pick a target format.';
  else if (!to) hintEl.textContent = 'Pick a target format.';
  else if (running) hintEl.textContent = 'Converting – keep this tab open.';
  else if (!convertible && !jobs.some((j) => j.state === 'done')) {
    hintEl.textContent = `None of your files can be converted to ${to.toUpperCase()}.`;
    hintEl.classList.add('warn');
  } else {
    hintEl.textContent = '';
  }
}

function renderFormats() {
  const host = $('#formats');
  const colors = { img: 'var(--c-img)', doc: 'var(--c-doc)', video: 'var(--c-video)', audio: 'var(--c-audio)', data: 'var(--c-data)', '3d': 'var(--c-3d)' };
  for (const g of FORMAT_GROUPS) {
    const card = document.createElement('div');
    card.className = 'fcard';
    const h = document.createElement('h3');
    h.innerHTML = `<i style="background:${colors[g.cat]}"></i>`;
    h.append(g.title);
    const pairs = document.createElement('div');
    pairs.className = 'pairs';
    for (const [a, b, no] of g.pairs) {
      const s = document.createElement('span');
      s.className = 'pair' + (no ? ' no' : '');
      s.textContent = `${a} → ${b}`;
      pairs.appendChild(s);
    }
    const p = document.createElement('p');
    p.textContent = g.extra;
    card.append(h, pairs, p);
    host.appendChild(card);
  }
}

function bindSettings() {
  for (const el of document.querySelectorAll('[data-setting]')) {
    const key = el.dataset.setting;
    if (el.type === 'checkbox') el.checked = !!settings[key];
    else el.value = String(settings[key]);
    el.addEventListener('input', () => {
      settings[key] = el.type === 'checkbox' ? el.checked : (el.type === 'range' ? Number(el.value) : el.value);
      saveSettings();
      if (key === 'quality') $('#q-out').textContent = el.value + '%';
    });
  }
  $('#q-out').textContent = settings.quality + '%';
}

function bindDrop() {
  const drop = $('#drop');
  const input = $('#file');
  const overlay = $('#drop-overlay');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });

  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; drop.classList.add('over'); });
  window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) { overlay.hidden = true; drop.classList.remove('over'); } });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    overlay.hidden = true;
    drop.classList.remove('over');
    addFiles(e.dataTransfer.files);
  });
  window.addEventListener('paste', (e) => {
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length) addFiles(files);
  });
}

function init() {
  buildTargetSelect();
  targetEl.addEventListener('change', () => {
    if (targetEl.value) { settings.target = targetEl.value; saveSettings(); }
    updateJobsForTarget();
    updateUI();
  });
  startBtn.addEventListener('click', startAll);
  $('#zip').addEventListener('click', downloadZip);
  $('#clear').addEventListener('click', () => {
    if (running) return;
    for (const j of jobs) if (j.url) URL.revokeObjectURL(j.url);
    jobs.length = 0;
    queue.length = 0;
    listEl.innerHTML = '';
    refreshTargets();
    updateUI();
  });
  const resetBtn = $('#consent-reset');
  const showConsentState = () => {
    resetBtn.textContent = consentGiven ? 'Withdraw consent for external servers' : 'No consent given for external servers';
    resetBtn.disabled = !consentGiven;
  };
  resetBtn.addEventListener('click', () => { revokeConsent(); showConsentState(); });
  $('#consent-yes').addEventListener('click', () => setTimeout(showConsentState));
  showConsentState();
  bindSettings();
  bindDrop();
  renderFormats();
  refreshTargets();
  updateUI();
}

init();
