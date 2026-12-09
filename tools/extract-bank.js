#!/usr/bin/env node
/**
 * extract-bank.js — Trích ngân hàng câu hỏi ISTQB từ các file đề gốc
 *
 * Nguồn:  Theo_Chuong/*  +  Bo_de/*   (.doc = HTML export, .docx = Word/zip)
 * Đích:   assets/bank.js  +  assets/img/*  +  reports/bank-qa.md
 *
 * Chạy:   node tools/extract-bank.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIRS = [path.join(ROOT, 'Theo_Chuong'), path.join(ROOT, 'Bo_de')];
const ASSET_DIR = path.join(ROOT, 'assets');
const IMG_DIR = path.join(ASSET_DIR, 'img');
const BANK_FILE = path.join(ASSET_DIR, 'bank.js');
const INDEX_FILE = path.join(ROOT, 'index.html');
const REPORT_FILE = path.join(ROOT, 'reports', 'bank-qa.md');
/* asset được gắn ?v=<hash> trong index.html để trình duyệt không dùng bản cache sau mỗi lần sinh lại */
const VERSIONED_ASSETS = ['assets/styles.css', 'assets/core.js', 'assets/sync.js', 'assets/bank.js', 'assets/app.js'];

/* ─────────────── marker trong file export ─────────────── */
// đáp án đúng: các format dùng ngoặc vuông [..] (.doc) hoặc ngoặc tròn (..) (.docx) + 3 kiểu chữ khác nhau
const MARK_CORRECT = /[\[(]\s*(?:đáp án đúng|dap an dung|bạn đã chọn\s*-\s*đúng|ban da chon\s*-\s*dung)\s*[\])]/i;
// marker cần xoá khỏi nội dung
const MARK_ANY = /[\[(]\s*(?:đáp án đúng|dap an dung|thí sinh đã chọn|thi sinh da chon|bạn đã chọn\s*-\s*(?:đúng|sai)|ban da chon\s*-\s*(?:dung|sai))\s*[\])]/gi;

const HEADING = /^(?:cau hoi|câu hỏi)\s+(\d+)$/i;
const OPT_START = /^([a-eA-E])\s*[.)]\s*(.*)$/;
const EXPLAIN = /^(?:loi giai|lời giải)\s*[::]\s*/i;
const MULTI = /(which\s+(?:two|three)|choose\s+two|two\s+most|two\s+of\s+the\s+following|chọn\s+(?:hai|ba)|hai\s+đáp\s+án|two\s+correct)/i;

/* ─────────────── tiện ích ─────────────── */
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', ndash: '–', mdash: '—', middot: '·', times: '×',
  divide: '÷', deg: '°', copy: '©', reg: '®', trade: '™', sup2: '²', sup3: '³'
};

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, g) => {
    if (g[0] === '#') {
      const hex = g[1] === 'x' || g[1] === 'X';
      const code = parseInt(hex ? g.slice(2) : g.slice(1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    const v = NAMED[g] !== undefined ? NAMED[g] : NAMED[g.toLowerCase()];
    return v === undefined ? m : v;
  });
}

function collapse(s) {
  return String(s).replace(/[ \t\u00a0\u2000-\u200b]+/g, ' ').trim();
}

function sha1(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

/* gắn ?v=<hash> cho các asset trong index.html (idempotent) → tránh cache cũ trên GitHub Pages */
function cacheBustIndex(overrides) {
  if (!fs.existsSync(INDEX_FILE)) return [];
  const before = fs.readFileSync(INDEX_FILE, 'utf8');
  let after = before;
  const tags = [];
  for (const rel of VERSIONED_ASSETS) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    /* override: hash theo dữ liệu (bank.js) thay vì toàn file, để chạy lại không đổi dữ liệu ⇒ URL không đổi */
    const tag = (overrides && overrides.get(rel)) || sha1(fs.readFileSync(abs)).slice(0, 8);
    tags.push({ rel, tag });
    const safe = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    /* khớp "assets/x.js" hoặc "assets/x.js?v=cũ" (cả nháy đơn và nháy kép) */
    const re = new RegExp('(["\'])' + safe + '(?:\\?v=[^"\']*)?\\1', 'g');
    after = after.replace(re, (m, q) => q + rel + '?v=' + tag + q);
  }
  if (after !== before) fs.writeFileSync(INDEX_FILE, after, 'utf8');
  return tags;
}

/* đọc file .doc (HTML export) — tự nhận UTF-8 / UTF-16LE / UTF-16BE */
function readHtmlFile(file) {
  const buf = fs.readFileSync(file);
  const head = buf.slice(0, 4);
  if (head[0] === 0xff && head[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (head[0] === 0xfe && head[1] === 0xff) {
    const sw = Buffer.from(buf.slice(2));
    sw.swap16();
    return sw.toString('utf16le');
  }
  // UTF-16LE không BOM: byte lẻ = 0
  let zeros = 0;
  const probe = Math.min(buf.length, 4000);
  for (let i = 1; i < probe; i += 2) if (buf[i] === 0) zeros++;
  if (zeros > probe / 6) return buf.toString('utf16le');
  let s = buf.toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s;
}

/* đọc entry của file .docx (zip) — không cần thư viện ngoài */
function readZip(file) {
  const buf = fs.readFileSync(file);
  const entries = new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('không phải file zip: ' + file);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const cmtLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const raw = buf.slice(dataStart, dataStart + compSize);
    try {
      entries.set(name, method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw));
    } catch (e) { /* entry hỏng → bỏ qua */ }
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return entries;
}

/* .docx → chuỗi HTML giả (p / br / img) để dùng lại toLines() + tokenizeImages() */
function readDocxHtml(file) {
  const zip = readZip(file);
  const doc = zip.get('word/document.xml');
  if (!doc) throw new Error('thiếu word/document.xml: ' + file);
  let xml = doc.toString('utf8');

  /* bảng Word → mỗi hàng 1 dòng "ô 1 | ô 2 | …" (giữ nguyên xuống dòng trong smartJoin) */
  xml = xml.replace(/<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>/g, (m, body) => {
    const rows = body
      .replace(/<w:p\b[^>]*\/>/g, '')
      .replace(/<\/w:p>/g, ' ')
      .replace(/<\/w:tc>/g, ' | ')
      .split(/<\/w:tr>/)
      .map((row) => decodeEntities(row.replace(/<[^>]*>/g, ' ')).replace(/[ \t\u00a0]+/g, ' ').trim())
      .map((row) => row.replace(/(?:\s*\|\s*)+$/, ''))
      .filter(Boolean);
    return '<p>' + rows.join('<br>') + '</p>';
  });

  /* ảnh nhúng (r:embed → word/media/...) */
  const rels = zip.get('word/_rels/document.xml.rels');
  const relMap = new Map();
  if (rels) {
    for (const m of rels.toString('utf8').matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /\bId="([^"]+)"/.exec(m[0]);
      const tgt = /\bTarget="([^"]+)"/.exec(m[0]);
      if (id && tgt && !/^https?:/i.test(tgt[1])) relMap.set(id[1], 'word/' + tgt[1].replace(/^\.?\//, ''));
    }
  }
  xml = xml.replace(/<a:blip\b[^>]*\br:embed="([^"]+)"[^>]*\/?>/g, (m, id) => {
    const target = relMap.get(id);
    return target ? '<img src="' + target + '">' : ' ';
  });

  xml = xml.replace(/<w:tab\b[^>]*\/>/g, ' ')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '<br>')
    .replace(/<w:p\b[^>]*\/>/g, '')
    .replace(/<w:p\b[^>]*>/g, '<p>')
    .replace(/<\/w:p>/g, '</p>');

  return { html: xml, zip };
}

/* đọc 1 file đề bất kể định dạng: .doc (HTML export) hay .docx (Word/zip) */
function readSource(file) {
  if (/\.docx$/i.test(file)) return readDocxHtml(file);
  return { html: readHtmlFile(file), zip: null };
}

/* đọc ảnh: data-uri base64, entry trong .docx, hoặc đường dẫn tương đối cạnh file nguồn */
function loadImage(src, docDir, zip) {
  if (!src) return null;
  src = decodeEntities(src).trim();
  const data = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(src);
  if (data) {
    try {
      const buf = Buffer.from(data[2].replace(/\s+/g, ''), 'base64');
      if (!buf.length) return null;
      let ext = data[1].toLowerCase();
      if (ext === 'jpeg') ext = 'jpg';
      if (ext === 'svg+xml') ext = 'svg';
      return { buf, ext };
    } catch (e) { return null; }
  }
  if (/^https?:/i.test(src)) return null; // không tải mạng
  const clean = decodeURIComponent(src.split('#')[0].split('?')[0]).replace(/\\/g, '/');
  if (zip) {
    /* ảnh nằm trong chính file .docx (word/media/...) */
    const hit = zip.get(clean) || zip.get(clean.replace(/^\.?\//, ''));
    if (hit) {
      let ext = path.extname(clean).slice(1).toLowerCase() || 'png';
      if (ext === 'jpeg') ext = 'jpg';
      return { buf: hit, ext };
    }
    return null;
  }
  const candidates = [
    path.join(docDir, clean),
    path.join(docDir, path.basename(clean)),
    path.join(docDir, clean.split('/').pop().replace(/^_files\//, ''))
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        let ext = path.extname(p).slice(1).toLowerCase() || 'png';
        if (ext === 'jpeg') ext = 'jpg';
        return { buf: fs.readFileSync(p), ext };
      }
    } catch (e) { /* ignore */ }
  }
  return null;
}

/* thay <img> bằng token [[IMG:n]] và thu buffer ảnh của file */
function tokenizeImages(html, docDir, sink, zip) {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const m = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const src = m ? (m[1] || m[2] || m[3] || '') : '';
    const img = loadImage(src, docDir, zip);
    if (!img) return ' ';
    sink.push(img);
    return ` [[IMG:${sink.length - 1}]] `;
  });
}

/* HTML → mảng dòng văn bản (mỗi dòng = 1 paragraph/option) */
function toLines(html) {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ');
  s = s.replace(/<head\b[\s\S]*?<\/head>/gi, ' ');
  s = s.replace(/<(?:xml|o:OfficeDocumentSettings)\b[\s\S]*?<\/(?:xml|o:OfficeDocumentSettings)>/gi, ' ');
  // pragraph-level tags → xuống dòng
  s = s.replace(/<\/?(?:div|p|br|h[1-6]|tr|td|th|table|tbody|thead|tfoot|ul|ol|li|hr|section|article|blockquote|center|pre|dd|dt|dl)\b[^>]*>/gi, '\n');
  // tag inline → bỏ hẳn (không tạo dòng mới)
  s = s.replace(/<\/?(?:span|b|i|u|strong|em|font|sup|sub|a|label|small|big|o:p|w:[a-z]+|m:[a-z]+|st1:[a-z]+|v:[a-z]+)\b[^>]*>/gi, '');
  s = s.replace(/<[^>]*>/g, '');
  s = decodeEntities(s);
  return s
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/[ \t\u00a0\u2000-\u200b]+/g, ' ').trim())
    .filter(Boolean);
}

/* ─────────────── metadata từ tên file ─────────────── */
function fileMeta(file) {
  const base = path.basename(file);
  const family = /FL(20\d\d)/i.exec(base);
  const fam = family ? 'FL' + family[1] : 'ISTQB';

  let m = /(?:chuong|chapter)[_\s-]*(\d)/i.exec(base);
  if (m) {
    const ch = parseInt(m[1], 10);
    const setM = /(232425|262728|2324|2627)/.exec(base);
    return {
      kind: 'chapter',
      chapter: ch,
      examId: `${fam}-C${ch}${setM ? '-' + setM[1] : ''}`,
      title: `Chương ${ch} · ${fam}${setM ? ' · ' + setM[1] : ''}`
    };
  }

  m = /FL(20\d\d)[_\s-]*exam[_\s-]*(\d+)/i.exec(base);
  if (m) {
    const no = m[2];
    return {
      kind: 'exam',
      chapter: null,
      examId: `FL${m[1]}-${no}`,
      title: `FL${m[1]} · Đề ${no}`
    };
  }

  return { kind: 'unknown', chapter: null, examId: base.replace(/\.doc$/i, ''), title: base };
}

/* ─────────────── chương từ lời giải ("Refer 4.3.2") ─────────────── */
function chapterFromExplanation(exp) {
  if (!exp) return null;
  const m = /(?:refer|tham khảo|tham khao|xem)\s*[::]?\s*(?:section\s*)?(\d)(?:\s*[.)]\s*\d|\s*\.)/i.exec(exp);
  if (m) {
    const ch = parseInt(m[1], 10);
    if (ch >= 1 && ch <= 6) return ch;
  }
  const m2 = /(?:^|\s)([1-6])\.\s?\d(?:\.\d)?/.exec(exp);
  if (m2) {
    const ch = parseInt(m2[1], 10);
    if (ch >= 1 && ch <= 6) return ch;
  }
  return null;
}

/* ─────────────── làm sạch option / text ─────────────── */
function cleanOption(s) {
  let out = String(s).replace(MARK_ANY, ' ');
  out = out.replace(/[ \t\u00a0]+/g, ' ').trim();
  out = out.replace(/^[A-E]\s*[.)]\s*/, ''); // bỏ nhãn "A." trùng lặp từ file gốc
  return out.trim();
}

function cleanText(s) {
  return String(s)
    .replace(MARK_ANY, ' ')
    .split(/\n/)
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

/* File Word bị ngắt dòng cứng (~60 ký tự) → nối lại, chỉ giữ xuống dòng ở list item / dòng bảng */
function smartJoin(lines) {
  let out = '';
  const LIST_START = /^(?:\(?(?:\d{1,2}|[ivx]{1,5})[.)]|[•*\-–—]|TC\s?\d+\s*[.:)]|[A-Z]{1,4}\d*\s*[.:)]\s)/i;
  for (const rawLine of lines) {
    const l = rawLine.trim();
    if (!l) continue;
    if (!out) { out = l; continue; }
    /* dòng bảng (ô ngăn bằng " | ") và list item luôn đứng riêng 1 dòng */
    if (LIST_START.test(l) || / \| /.test(l) || /[::]$/.test(out)) out += '\n' + l;
    else out += ' ' + l;
  }
  return out;
}

/* ─────────────── parse 1 block câu hỏi ─────────────── */
function parseBlock(lines) {
  const qLines = [];
  const rawOpts = [];
  const expLines = [];
  let expecting = 0;   // 0 = 'a', 1 = 'b', ...
  let inExplain = false;

  for (const ln of lines) {
    if (inExplain) { expLines.push(ln); continue; }

    const em = EXPLAIN.exec(ln);
    if (em) {
      inExplain = true;
      const rest = ln.slice(em[0].length).trim();
      if (rest) expLines.push(rest);
      continue;
    }

    const om = OPT_START.exec(ln);
    const letter = om ? om[1].toLowerCase().charCodeAt(0) - 97 : -1;

    if (om && letter === expecting && rawOpts.length < 5) {
      expecting++;
      rawOpts.push(om[2].trim());
    } else if (rawOpts.length) {
      rawOpts[rawOpts.length - 1] = (rawOpts[rawOpts.length - 1] + ' ' + ln).trim();
    } else {
      qLines.push(ln);
    }
  }

  const text = cleanText(smartJoin(qLines)).replace(/^(?:đề bài|de bai)\s*:\s*/i, '');
  const options = rawOpts.map(cleanOption).filter(Boolean);
  const explanation = cleanText(smartJoin(expLines));

  // nếu có option bị filter(Boolean) bỏ đi thì phải lùi index
  const kept = rawOpts.map(cleanOption);
  let answerMap = 0;
  const rawToClean = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i]) rawToClean[i] = answerMap++;
    else rawToClean[i] = -1;
  }

  // câu nhiều đáp án: MỌI option mang marker đáp án đúng (>= 2 ⇒ phải chọn nhiều)
  const answers = [];
  for (let i = 0; i < rawOpts.length; i++) {
    if (!MARK_CORRECT.test(rawOpts[i])) continue;
    const idx = rawToClean[i];
    if (idx >= 0 && answers.indexOf(idx) < 0) answers.push(idx);
  }
  answers.sort((a, b) => a - b);

  return {
    text,
    options,
    answer: answers.length ? answers[0] : -1,
    answers: answers,
    explanation,
    multi: answers.length >= 2,
    /* gợi ý từ chữ trong đề ("which TWO …"), chỉ dùng cho báo cáo QA */
    asksMulti: MULTI.test(text) || options.some((o) => MULTI.test(o))
  };
}

/* ─────────────── chuẩn hoá để dedupe ─────────────── */
/* bỏ dấu câu, dấu nháy cong, gạch ngang dài, giữ chữ + số (kể cả tiếng Việt) */
function normContent(t) {
  return String(t)
    .replace(/\[\[IMG:[^\]]+\]\]/gi, ' hinh ')
    .toLowerCase()
    .replace(/[’‘‛′`´]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/[^a-z0-9\u00c0-\u1ef9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const normText = normContent;
const normOpt = normContent;

/* key dedupe: phần đầu câu (220 ký tự) + bộ option đã sắp xếp */
function dedupeKey(text, options) {
  const head = normContent(text).slice(0, 220);
  const opts = options.map(normContent).filter(Boolean).sort().join(' § ');
  return head + ' || ' + opts;
}

function stableId(key) {
  return 'q' + sha1(Buffer.from(key, 'utf8')).slice(0, 10);
}

/* ═══════════════ LUỒNG CHÍNH ═══════════════ */

const CHAPTERS = [
  { n: 1, name: 'Chương 1 · Fundamentals of Testing' },
  { n: 2, name: 'Chương 2 · Testing Throughout the SDLC' },
  { n: 3, name: 'Chương 3 · Static Testing' },
  { n: 4, name: 'Chương 4 · Test Analysis and Design' },
  { n: 5, name: 'Chương 5 · Managing the Test Activities' },
  { n: 6, name: 'Chương 6 · Test Tools' }
];

function listSourceFiles() {
  const out = [];
  for (const dir of SRC_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!/\.docx?$/i.test(name)) continue;
      const abs = path.join(dir, name);
      try { if (fs.statSync(abs).isFile()) out.push(abs); } catch (e) { /* ignore */ }
    }
  }
  return out.sort();
}

function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  for (const ln of lines) {
    if (HEADING.test(ln)) {
      if (cur && cur.length) blocks.push(cur);
      cur = [];
    } else if (cur) {
      cur.push(ln);
    }
  }
  if (cur && cur.length) blocks.push(cur);
  return blocks;
}

function hashImagesFor(record) {
  const idx = new Set();
  const scan = (s) => {
    const re = /\[\[IMG:(\d+)\]\]/g;
    let m;
    while ((m = re.exec(String(s))) !== null) idx.add(parseInt(m[1], 10));
  };
  scan(record.text);
  record.options.forEach(scan);
  const out = [];
  for (const n of idx) {
    const img = record.sink[n];
    if (img) out.push({ n, sha: sha1(img.buf), buf: img.buf, ext: img.ext });
  }
  return out;
}

function bestRecordScore(r) {
  return (
    (r.options.length === 4 ? 6 : r.options.length) +
    (r.explanation ? 4 : 0) +
    (r.chapter ? 2 : 0) +
    (r.images.length ? 1 : 0) +
    /* bản ghi có đủ cặp đáp án đúng được ưu tiên khi dedupe câu nhiều đáp án */
    (r.answers && r.answers.length >= 2 ? 3 : 0) +
    Math.min(r.text.length, 400) / 400
  );
}

function main() {
  const files = listSourceFiles();
  if (!files.length) {
    console.error('Không tìm thấy file .doc/.docx nào trong:', SRC_DIRS.join(', '));
    process.exit(1);
  }

  const records = [];
  const examEntries = new Map();
  const perFile = [];
  const skipped = { asksMultiSingle: [], noAnswer: [], badOptions: [], notHtml: [], noHeadings: [] };

  for (const file of files) {
    const meta = fileMeta(file);
    const stat = { file: path.basename(file), meta, total: 0, ok: 0, multi: 0, noAnswer: 0, images: 0 };
    let raw = '', zipMap = null;
    try {
      const src = readSource(file);
      raw = src.html;
      zipMap = src.zip;
    } catch (e) { raw = ''; }
    if (!/<(html|body|div|p|h1|h2)\b/i.test(raw)) {
      skipped.notHtml.push(stat.file);
      perFile.push(stat);
      continue;
    }

    const sink = [];
    const blocks = splitBlocks(toLines(tokenizeImages(raw, path.dirname(file), sink, zipMap)));
    stat.images = sink.length;
    if (!blocks.length) { skipped.noHeadings.push(stat.file); perFile.push(stat); continue; }

    const exam = { id: meta.examId, title: meta.title, kind: meta.kind, chapter: meta.chapter, keys: [] };

    for (const block of blocks) {
      stat.total++;
      const q = parseBlock(block);
      if (!q.text || q.options.length < 2) { skipped.badOptions.push({ file: stat.file, text: q.text }); continue; }
      if (!q.answers.length) {
        stat.noAnswer++;
        skipped.noAnswer.push({ file: stat.file, text: q.text.slice(0, 90) });
        continue;
      }
      if (q.multi) stat.multi++;
      if (q.asksMulti && !q.multi) {
        skipped.asksMultiSingle.push({ file: stat.file, text: q.text.slice(0, 90), answer: q.answer });
      }

      const rec = {
        text: q.text,
        options: q.options,
        answer: q.answer,
        answers: q.answers,
        multi: q.multi,
        explanation: q.explanation,
        chapter: meta.chapter || chapterFromExplanation(q.explanation),
        examId: meta.examId,
        source: stat.file,
        sink,
        images: []
      };
      rec.images = hashImagesFor(rec);
      rec.key = dedupeKey(rec.text, rec.options) + ' ||img:' + rec.images.map((i) => i.sha).join(',');

      records.push(rec);
      exam.keys.push(rec.key);
      stat.ok++;
    }

    if (exam.keys.length) examEntries.set(exam.id, exam);
    perFile.push(stat);
  }

  /* ── map chương theo nội dung (fallback) ── */
  const chapterByText = new Map();
  const shortKey = (t) => normText(t).slice(0, 70);
  for (const r of records) {
    if (!r.chapter) continue;
    const k = normText(r.text);
    if (!chapterByText.has(k)) chapterByText.set(k, r.chapter);
    const sk = shortKey(r.text);
    if (!chapterByText.has(sk)) chapterByText.set(sk, r.chapter);
  }

  /* ── gom nhóm dedupe ── */
  const groups = new Map();
  for (const r of records) {
    if (!groups.has(r.key)) groups.set(r.key, []);
    groups.get(r.key).push(r);
  }

  /* ── chọn bản tốt nhất + serialize ── */
  const questions = [];
  const assetBuffers = new Map(); // tên file -> buffer
  const qidByKey = new Map();

  for (const [key, list] of groups) {
    const sorted = list.slice().sort((a, b) => bestRecordScore(b) - bestRecordScore(a));
    const best = sorted[0];
    const id = stableId(key);
    qidByKey.set(key, id);

    const chapter =
      best.chapter ||
      sorted.map((r) => r.chapter).find(Boolean) ||
      chapterByText.get(normText(best.text)) ||
      chapterByText.get(shortKey(best.text)) ||
      null;

    const usedNames = [];
    const resolveTokens = (s) => String(s).replace(/\[\[IMG:(\d+)\]\]/gi, (m, n) => {
      const img = best.sink[parseInt(n, 10)];
      if (!img) return '';
      const hash = sha1(img.buf);
      const name = hash.slice(0, 10) + '.' + (img.ext || 'png');
      if (!assetBuffers.has(name)) assetBuffers.set(name, img.buf);
      if (!usedNames.includes(name)) usedNames.push(name);
      return `[[IMG:${name}]]`;
    });

    questions.push({
      id,
      text: resolveTokens(best.text),
      options: best.options.map(resolveTokens),
      /* type: 'multi' ⇒ phải chọn đủ answers.length đáp án; 'single' ⇒ chọn 1 */
      type: best.answers.length >= 2 ? 'multi' : 'single',
      answers: best.answers.slice(),
      answer: best.answer,
      explanation: resolveTokens(best.explanation || ''),
      chapter,
      exams: [...new Set(sorted.map((r) => r.examId))],
      imgs: usedNames,
      source: best.source
    });
  }

  /* ── index đề gốc (giữ đúng thứ tự câu) ── */
  const exams = [];
  for (const exam of examEntries.values()) {
    const qids = [];
    for (const k of exam.keys) {
      const id = qidByKey.get(k);
      if (id && !qids.includes(id)) qids.push(id);
    }
    if (qids.length >= 5) {
      exams.push({ id: exam.id, title: exam.title, kind: exam.kind, chapter: exam.chapter, qids });
    }
  }
  exams.sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'exam' ? -1 : 1));

  /* ── ghi ảnh ── */
  fs.mkdirSync(IMG_DIR, { recursive: true });
  for (const f of fs.readdirSync(IMG_DIR)) {
    if (/\.(png|jpe?g|gif|svg|webp)$/i.test(f) && !assetBuffers.has(f)) fs.unlinkSync(path.join(IMG_DIR, f));
  }
  let imgBytes = 0;
  for (const [name, buf] of assetBuffers) {
    fs.writeFileSync(path.join(IMG_DIR, name), buf);
    imgBytes += buf.length;
  }

  /* ── ghi bank.js ── */
  const bank = {
    version: 2,   // v2: thêm `answers` + `type` cho câu nhiều đáp án
    generatedAt: new Date().toISOString(),
    chapterNames: CHAPTERS.reduce((o, c) => { o[c.n] = c.name; return o; }, {}),
    questions,
    exams
  };
  const jsBody = '/* AUTO-GENERATED bởi tools/extract-bank.js — KHÔNG sửa tay.\n' +
    `   ${questions.length} câu · ${exams.length} bộ đề · ${assetBuffers.size} ảnh\n` +
    '   Chạy lại: node tools/extract-bank.js */\n' +
    'window.ISTQB_BANK = ' + JSON.stringify(bank) + ';\n';
  fs.mkdirSync(ASSET_DIR, { recursive: true });
  fs.writeFileSync(BANK_FILE, jsBody, 'utf8');
  /* version của bank.js bám theo dữ liệu (questions + exams), không tính generatedAt */
  const dataTag = sha1(JSON.stringify({ questions, exams })).slice(0, 8);
  const busted = cacheBustIndex(new Map([['assets/bank.js', dataTag]]));

  /* ── thống kê cho báo cáo ── */
  const chCount = {};
  let noChapter = 0, noExplain = 0, withImages = 0, multiCount = 0;
  for (const q of questions) {
    if (q.chapter) chCount[q.chapter] = (chCount[q.chapter] || 0) + 1; else noChapter++;
    if (!q.explanation) noExplain++;
    if (q.imgs.length) withImages++;
    if (q.answers.length >= 2) multiCount++;
  }

  const L = [];
  L.push('# Báo cáo trích ngân hàng câu hỏi ISTQB');
  L.push('');
  L.push(`- Thời điểm: ${bank.generatedAt}`);
  L.push(`- File nguồn: ${files.length} (.doc/.docx trong Theo_Chuong + Bo_de)`);
  L.push(`- Instance đọc được: **${perFile.reduce((s, x) => s + x.total, 0)}**`);
  L.push(`- **Câu unique xuất bản: ${questions.length}**`);
  L.push(`- Bộ đề: ${exams.length} (đề full: ${exams.filter((e) => e.kind === 'exam').length} · đề theo chương: ${exams.filter((e) => e.kind === 'chapter').length})`);
  L.push(`- Câu có hình: ${withImages} · Ảnh trích ra: ${assetBuffers.size} file (${(imgBytes / 1048576).toFixed(2)} MB)`);
  L.push(`- Câu nhiều đáp án (chọn 2): **${multiCount}** · Loại bỏ: thiếu đáp án ${skipped.noAnswer.length} · <2 option ${skipped.badOptions.length}`);
  L.push('');
  L.push('## Phân bố theo chương');
  L.push('');
  L.push('| Chương | Số câu |');
  L.push('|---|---|');
  for (const c of CHAPTERS) L.push(`| ${c.name} | ${chCount[c.n] || 0} |`);
  L.push(`| Chưa xác định | ${noChapter} |`);
  L.push('');
  L.push('## Theo file nguồn');
  L.push('');
  L.push('| File | Câu | OK | Multi | Thiếu ĐA | Ảnh | Bộ đề |');
  L.push('|---|---|---|---|---|---|---|');
  for (const s of perFile) L.push(`| ${s.file} | ${s.total} | ${s.ok} | ${s.multi} | ${s.noAnswer} | ${s.images} | ${s.meta.examId} — ${s.meta.title} |`);
  L.push('');
  if (multiCount) {
    L.push('## Câu nhiều đáp án (phải chọn đủ, chấm theo tập hợp)');
    L.push('');
    L.push('| Đáp án đúng | Câu hỏi | Nguồn |');
    L.push('|---|---|---|');
    for (const q of questions) {
      if (q.answers.length < 2) continue;
      const letters = q.answers.map((i) => String.fromCharCode(65 + i)).join(', ');
      L.push(`| ${letters} | ${q.text.replace(/\s+/g, ' ').slice(0, 110)} | \`${q.source}\` |`);
    }
    L.push('');
  }
  if (skipped.asksMultiSingle.length) {
    L.push('## Có chữ "TWO" nhưng file gốc chỉ đánh dấu 1 đáp án (giữ dạng chọn 1 — nên soát tay)');
    L.push('');
    for (const m of skipped.asksMultiSingle) {
      L.push(`- \`${m.file}\` — ${m.text} _(đáp án: ${String.fromCharCode(65 + m.answer)})_`);
    }
    L.push('');
  }
  if (skipped.noAnswer.length) {
    L.push('## Câu không xác định được đáp án đúng');
    L.push('');
    for (const m of skipped.noAnswer) L.push(`- \`${m.file}\` — ${m.text}`);
    L.push('');
  }
  if (skipped.noHeadings.length || skipped.notHtml.length) {
    L.push('## File bị bỏ qua');
    L.push('');
    for (const f of skipped.noHeadings) L.push(`- ${f} — không thấy tiêu đề "Cau hoi N"`);
    for (const f of skipped.notHtml) L.push(`- ${f} — không phải HTML export`);
    L.push('');
  }
  L.push('## Ghi chú');
  L.push('');
  L.push(`- ${noExplain} câu chưa có lời giải trong file gốc → web hiện "Chưa có lời giải".`);
  L.push('- Chương suy ra từ tên file (đề theo chương) hoặc từ "Refer N.x.x" trong lời giải, hoặc khớp nội dung với câu đã biết chương.');
  L.push(`- ${multiCount} câu có từ 2 đáp án đúng trở lên (marker trong file gốc) → web cho chọn nhiều, chỉ tính đúng khi chọn đủ và không thừa.`);
  L.push(`- ${skipped.asksMultiSingle.length} câu có chữ "TWO" nhưng file gốc chỉ đánh dấu 1 đáp án → giữ dạng chọn 1 (danh sách ở trên để soát tay).`);
  L.push('');
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, L.join('\n'), 'utf8');

  /* ── log + assert ── */
  console.log(`✔ ${questions.length} câu unique → assets/bank.js (${(jsBody.length / 1024).toFixed(0)} KB)`);
  console.log(`✔ ${exams.length} bộ đề (${exams.filter((e) => e.kind === 'exam').length} đề full)`);
  console.log(`✔ ${assetBuffers.size} ảnh → assets/img/ (${(imgBytes / 1048576).toFixed(2)} MB)`);
  console.log('✔ Báo cáo: reports/bank-qa.md');
  if (busted.length) console.log('✔ index.html: ' + busted.map((t) => t.rel.replace('assets/', '') + '?v=' + t.tag).join(' · '));
  console.log(`  nhiều đáp án ${multiCount} · thiếu đáp án ${skipped.noAnswer.length} · <2 option ${skipped.badOptions.length} · thiếu giải thích ${noExplain} · chưa rõ chương ${noChapter}`);

  let broken = 0;
  const ids = new Set();
  for (const q of questions) {
    const ans = Array.isArray(q.answers) ? q.answers : [];
    if (!q.text || !Array.isArray(q.options) || q.options.length < 2) broken++;
    else if (!ans.length || ans.some((i) => !(i >= 0 && i < q.options.length))) broken++;
    else if (new Set(ans).size !== ans.length) broken++;
    else if (q.answer !== ans[0]) broken++;
    else if (q.type !== (ans.length >= 2 ? 'multi' : 'single')) broken++;
    else if (/Đáp án đúng|DAP AN DUNG|BAN DA CHON/i.test(q.text + ' ' + q.options.join(' '))) broken++;
    else if (ids.has(q.id)) broken++;
    ids.add(q.id);
  }
  if (broken) { console.error(`✖ ${broken} câu không hợp lệ!`); process.exit(1); }
  console.log('✔ Validate: đáp án trong phạm vi, không trùng, không sót marker, id không trùng.');
}

if (require.main === module) main();

module.exports = {
  readHtmlFile,
  readZip,
  readDocxHtml,
  readSource,
  toLines,
  splitBlocks,
  parseBlock,
  tokenizeImages,
  chapterFromExplanation,
  fileMeta,
  dedupeKey,
  normText,
  cacheBustIndex
};
