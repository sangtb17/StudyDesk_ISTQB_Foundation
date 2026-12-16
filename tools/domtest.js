#!/usr/bin/env node
/**
 * domtest.js — smoke test giao diện với DOM giả lập (không cần npm/jsdom)
 * Nạp core.js + bank.js + app.js, chạy các luồng chính và bắt lỗi runtime.
 * Chạy: node tools/domtest.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
/* app shell: repo dùng index.html (bản cũ tên SangTB_StudyDesk_ISTQB.html) */
const SHELL_CANDIDATES = ['index.html', 'SangTB_StudyDesk_ISTQB.html'];
const shellPath = SHELL_CANDIDATES.map((f) => path.join(ROOT, f)).find((p) => fs.existsSync(p));
if (!shellPath) {
  console.log('✖ Không tìm thấy file HTML của app (index.html)');
  process.exit(1);
}
const HTML = fs.readFileSync(shellPath, 'utf8');

let pass = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  fails.push(name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : ''));
}

/* ───── DOM giả lập ───── */
const htmlIds = new Set();
for (const m of HTML.matchAll(/\bid="([^"]+)"/g)) htmlIds.add(m[1]);

const elements = new Map();
const listeners = [];
function el(tag, id) {
  if (elements.has(id)) return elements.get(id);
  const node = {
    tagName: (tag || 'DIV').toUpperCase(),
    id: id || '',
    innerHTML: '',
    textContent: '',
    hidden: false,
    checked: false,
    value: '',
    src: '',
    files: [],
    options: [],
    style: {},
    dataset: {},
    children: [],
    _classes: new Set(),
    addEventListener() {},
    removeEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
    remove() {},
    click() {},
    focus() {},
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getAttribute(n) { return this[n] === undefined ? '' : this[n]; },
    setAttribute(n, v) { this[n] = v; },
    getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
  };
  node.classList = {
    add: (c) => node._classes.add(c),
    remove: (c) => node._classes.delete(c),
    toggle: (c, f) => {
      if (f === undefined) { node._classes.has(c) ? node._classes.delete(c) : node._classes.add(c); }
      else if (f) node._classes.add(c); else node._classes.delete(c);
    },
    contains: (c) => node._classes.has(c)
  };
  elements.set(id, node);
  return node;
}

htmlIds.forEach((id) => el('div', id));
const views = ['dashboard', 'exam', 'bank', 'mistakes', 'review', 'progress', 'settings']
  .map((v) => el('section', 'view-' + v));

const documentStub = {
  documentElement: { setAttribute() {}, getAttribute() { return 'light'; } },
  body: el('body', '__body'),
  activeElement: null,
  hidden: false,
  getElementById: (id) => elements.get(id) || el('div', id),
  querySelector: (sel) => {
    const id = (sel.match(/#([\w-]+)/) || [])[1];
    if (id) return elements.get(id) || el('div', id);
    return el('div', '__q_' + String(sel).replace(/\W/g, '_'));
  },
  querySelectorAll: (sel) => {
    if (sel === '.view') return views;
    return [];
  },
  createElement: (tag) => el(tag, '__created_' + Math.random()),
  addEventListener: (type, fn) => { listeners.push({ type: type, fn: fn }); },
  removeEventListener: () => {}
};

const store = new Map();
const localStorageStub = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear()
};

const sandbox = {
  document: documentStub,
  localStorage: localStorageStub,
  console: console,
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  alert: (m) => { fails.push('alert(): ' + m); },
  confirm: () => true,
  location: { href: 'file:///test.html', origin: 'file://', protocol: 'file:', host: '' },
  scrollTo: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  Date: Date,
  Math: Math,
  JSON: JSON,
  Blob: function Blob(parts) { this.parts = parts; },
  URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
  FileReader: function FileReader() { this.readAsText = () => { if (this.onload) this.onload(); }; },
  navigator: { userAgent: 'node-domtest' },
  encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent,
  isFinite: isFinite,
  Number: Number,
  String: String,
  Object: Object,
  Array: Array,
  Set: Set,
  Map: Map
};
sandbox.window = sandbox;      // trong trình duyệt window === globalThis
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function load(file) {
  const code = fs.readFileSync(path.join(ROOT, 'assets', file), 'utf8');
  vm.runInContext(code, sandbox, { filename: file });
}

let bootError = null;
try {
  load('core.js');
  load('bank.js');
  load('sync.js');
  load('app.js');
} catch (e) {
  bootError = e;
}
ok('nạp 4 file script không lỗi', !bootError, bootError && bootError.message);
if (bootError) {
  console.log('✖ boot error:', bootError && bootError.stack);
  process.exit(1);
}

const T = sandbox.StudyDesk && sandbox.StudyDesk.__test;
ok('StudyDesk.__test tồn tại', !!T);
if (!T) {
  console.log('✖ không lấy được hook kiểm thử');
  process.exit(1);
}

function step(name, fn) {
  try {
    fn();
  } catch (e) {
    fails.push(name + ' → ' + e.message);
  }
}

/* ───── mô phỏng sự kiện DOM thật ───── */
function fire(type, target, extra) {
  const evt = Object.assign({
    type: type,
    target: target,
    preventDefault() {},
    stopPropagation() {},
    altKey: false, ctrlKey: false, metaKey: false, key: ''
  }, extra || {});
  listeners.filter((l) => l.type === type).forEach((l) => l.fn(evt));
}

function clickTarget(dataset, opts) {
  opts = opts || {};
  const node = {
    tagName: opts.tag || 'BUTTON',
    id: opts.id || '',
    dataset: dataset || {},
    style: {},
    files: [],
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    getAttribute() { return ''; },
    closest(sel) {
      if (sel === '[data-act]') return dataset && dataset.act ? node : null;
      if (String(sel).indexOf('data-view') >= 0) return dataset && dataset.view ? node : null;
      return null;
    }
  };
  return node;
}

function click(dataset, opts) {
  fire('click', clickTarget(dataset, opts));
}

function key(k, opts) {
  fire('keydown', clickTarget({}, { tag: 'BODY' }), Object.assign({ key: k }, opts || {}));
}

/* ═══════════ kịch bản kiểm thử ═══════════ */
step('init()', () => T.init());
if (fails.length) {
  console.log('✖ Lỗi ngay khi khởi tạo:');
  fails.forEach((f) => console.log('   - ' + f));
  process.exit(1);
}
ok('Tổng quan render thẻ số liệu', (elements.get('dashStats').innerHTML || '').length > 50);
ok('Độ sẵn sàng render', (elements.get('dashReadiness').innerHTML || '').indexOf('gauge') > 0);

/* ═══ HỒI QUY: click nút điều hướng sidebar phải chuyển được view ═══ */
click({ act: 'go', view: 'bank' });
ok('Click "Ngân hàng" → chuyển view bank', T.getCur() === 'bank', T.getCur());
click({ act: 'go', view: 'exam' });
ok('Click "Làm đề" → chuyển view exam', T.getCur() === 'exam', T.getCur());
click({ view: 'progress' });
ok('Nav thiếu data-act vẫn chuyển view (fallback)', T.getCur() === 'progress', T.getCur());
click({ act: 'go', view: 'mistakes' });
ok('Click "Sổ lỗi sai" → view mistakes', T.getCur() === 'mistakes', T.getCur());
click({ act: 'go', view: 'dashboard' });
ok('Click "Tổng quan" → view dashboard', T.getCur() === 'dashboard', T.getCur());

/* ═══ AUDIT TĨNH: mọi data-act đều phải có handler ═══ */
const appSrc = fs.readFileSync(path.join(ROOT, 'assets', 'app.js'), 'utf8');
const handled = new Set();
for (const m of appSrc.matchAll(/case '([a-z0-9-]+)':/g)) handled.add(m[1]);
handled.add('reason');           // textarea xử lý ở sự kiện change
handled.add('zoom');             // click vào <img data-act="zoom">
const usedActs = new Set();
for (const m of HTML.matchAll(/data-act="([a-z0-9-]+)"/g)) usedActs.add(m[1]);
for (const m of appSrc.matchAll(/data-act="([a-z0-9-]+)"/g)) usedActs.add(m[1]);
const unhandled = Array.from(usedActs).filter((a) => !handled.has(a));
ok('Mọi data-act trong HTML/JS đều có handler', unhandled.length === 0, unhandled);

const buttonsNoAct = (HTML.match(/<button[^>]*>/g) || []).filter((b) => b.indexOf('data-act') < 0);
ok('Không còn nút HTML nào thiếu data-act', buttonsNoAct.length === 0, buttonsNoAct);

step('go(bank)', () => T.go('bank'));
ok('Ngân hàng render danh sách', (elements.get('bankList').innerHTML || '').length > 200);
ok('Ngân hàng đếm đúng số câu', (elements.get('bankCount').textContent || '').indexOf('/ ' + sandbox.StudyDesk.bank.questions.length) > 0,
  elements.get('bankCount').textContent);
ok('bankFilters trả đủ câu', T.bankFilters().length >= 600, T.bankFilters().length);

step('go(exam)', () => T.go('exam'));
ok('Pool info hiển thị số câu', /câu khả dụng/.test(elements.get('examPoolInfo').textContent || ''),
  elements.get('examPoolInfo').textContent);

step('setMode(exam) + setCount(10)', () => { T.setMode('exam'); T.setCount(10); T.renderExamSetup(); });
step('startExam()', () => T.startExam());
const sess = T.getSession();
ok('Tạo session thi thử 10 câu', !!sess && sess.qids.length === 10, sess && sess.qids.length);
ok('Thi thử có giới hạn thời gian', !!sess && sess.limitSec > 0, sess && sess.limitSec);
ok('Runner render phương án', (elements.get('examRunner').innerHTML || '').indexOf('choice') > 0);

/* đề lấy ngẫu nhiên → đảm bảo câu đầu là câu MỘT đáp án để kiểm tra ghi tiến độ không bị flaky */
function forceSingleAnswerFirst() {
  const qids = T.getSession() ? T.getSession().qids : [];
  const isMulti = (id) => {
    const q = sandbox.StudyDesk.bank.questions.find((x) => x.id === id);
    return !!(q && Array.isArray(q.answers) && q.answers.length > 1);
  };
  if (qids.length > 1 && isMulti(qids[0])) {
    const j = qids.findIndex((id) => !isMulti(id));
    if (j > 0) { const t = qids[0]; qids[0] = qids[j]; qids[j] = t; }
  }
}
forceSingleAnswerFirst();

const q0 = T.getSession() ? T.getSession().qids[0] : null;
step('chooseAnswer(0)', () => T.chooseAnswer(0));
ok('Ghi đáp án vào session', !!T.getSession() && Object.keys(T.getSession().answers).length === 1);
ok('Tiến độ câu được ghi nhận', !!(q0 && T.getState().progress[q0]));
ok('Đếm câu hôm nay = 1', (T.getState().daily[sandbox.StudyDesk.core.today()] || {}).answered === 1);

step('gotoQuestion(1) + toggleFlag', () => { T.gotoQuestion(1); T.toggleFlag(); });
ok('Đánh dấu câu hoạt động', !!T.getSession() && Object.keys(T.getSession().flags).length === 1);

step('submitExam(true)', () => T.submitExam(true));
const st2 = T.getState();
ok('Lưu 1 lượt làm bài', st2.attempts.length === 1, st2.attempts.length);
ok('Xoá session sau khi nộp', T.getSession() === null);
ok('Kết quả render điểm', /resultscore/.test(elements.get('examResult').innerHTML || ''));
ok('LAST_RESULT có perQ 10 câu', !!T.getResult() && T.getResult().res.perQ.length === 10);
ok('Câu chưa trả lời tính là sai', st2.attempts[0].correct <= 1, st2.attempts[0].correct);

/* luyện tập tức thì */
step('practice: go(exam) + start', () => { T.go('exam'); T.setMode('practice'); T.setCount(5); T.startExam(); });
ok('Practice bật instant feedback', !!T.getSession() && T.getSession().instant === true);
forceSingleAnswerFirst();   // tránh flaky khi câu đầu random là câu nhiều đáp án
step('trả lời trong practice', () => T.chooseAnswer(1));
ok('Practice hiện feedback', (elements.get('examRunner').innerHTML || '').indexOf('feedback') > 0);
step('kết thúc practice', () => { T.getState().session = null; T.renderExam(); });

/* các view còn lại */
step('go(mistakes)', () => T.go('mistakes'));
/*
 * HỒI QUY: sổ lỗi sai hiện TẤT CẢ phương án A/B/C/D (tô xanh đáp án đúng, mờ phương án khác)
 * để đối chiếu với lời giải — không chỉ in mỗi đáp án đúng.
 */
const mL = elements.get('mistakeList').innerHTML || '';
ok('Sổ lỗi sai hiện danh sách phương án', /class="choices"/.test(mL) && /choice locked/.test(mL) && /choice locked[^"]*correct/.test(mL),
  mL.slice(0, 120));
(function checkMistakeAllOptions() {
  const st = T.getState();
  const openIds = Object.keys(st.mistakes || {})
    .filter((qid) => !st.mistakes[qid].deleted && !st.mistakes[qid].fixed);
  const expected = openIds.reduce((s, qid) => {
    const q = sandbox.StudyDesk.bank.questions.find((x) => x.id === qid);
    return s + (q ? q.options.length : 0);
  }, 0);
  const got = (mL.match(/class="choice locked/g) || []).length;
  ok('Sổ lỗi sai hiện đủ phương án cho mọi câu', expected > 0 && got === expected, { got: got, expected: expected });
})();
step('go(review)', () => T.go('review'));
step('go(progress)', () => T.go('progress'));
ok('Render heatmap', (elements.get('heatmap').innerHTML || '').length > 50);
ok('Render bảng lịch sử', (elements.get('attemptTable').innerHTML || '').indexOf('<table') > 0);
step('go(settings)', () => T.go('settings'));
ok('Cài đặt hiện thông tin ngân hàng', /câu khả dụng/.test(elements.get('bankInfo').textContent || ''));
ok('Panel đồng bộ có nút đăng nhập Google', /google-signin/.test(elements.get('syncPanel').innerHTML || ''),
  elements.get('syncPanel').innerHTML && elements.get('syncPanel').innerHTML.slice(0, 80));
ok('Header hiện nút đăng nhập khi chưa có tài khoản', /google-signin/.test(elements.get('authSlot').innerHTML || ''));
step('go(dashboard)', () => T.go('dashboard'));
ok('Tổng quan có biểu đồ hoặc empty', (elements.get('dashChart').innerHTML || '').length > 20);

/* đề gốc: phải lấy đủ số câu của đề, không bị giới hạn bởi count */
const firstExam = sandbox.StudyDesk.bank.exams.find((e) => e.kind === 'exam');
step('chọn đề gốc', () => { T.setMode('examset'); T.pickExam(firstExam.id); T.renderExamSetup(); });
step('startExam(examset)', () => T.startExam());
ok('Đề gốc lấy đúng số câu gốc', !!T.getSession() && T.getSession().qids.length === firstExam.qids.length,
  { got: T.getSession() && T.getSession().qids.length, want: firstExam.qids.length });
step('nộp đề gốc', () => T.submitExam(true));
ok('Có 2 lượt làm bài', T.getState().attempts.length === 2, T.getState().attempts.length);

/* đề gốc đã nộp → thẻ đề được đánh dấu ✓ */
step('mở lại thiết lập đề gốc', () => { T.setMode('examset'); T.renderExamSetup(); });
const exPanel = elements.get('examModePanel').innerHTML || '';
ok('Đề đã nộp có đánh dấu done', /class="examcard[^"]*\bdone\b/.test(exPanel), exPanel.slice(0, 120));
ok('Đề đã làm hiện ✓ + điểm cao nhất', /✓ (Đạt|Chưa đạt) · cao nhất [\d.]+%/.test(exPanel),
  (exPanel.match(/examdone[^<]*/) || [])[0]);
ok('Chỉ đánh dấu đúng 1 đề đã làm', (exPanel.match(/class="examcard[^"]*\bdone\b/g) || []).length === 1,
  (exPanel.match(/class="examcard[^"]*\bdone\b/g) || []).length);
ok('Đề chưa đạt có class fail (tô đỏ)', /class="examcard[^"]*\bfail\b/.test(exPanel),
  (exPanel.match(/class="examcard[^"]*/) || [])[0]);
ok('Điểm cao nhất làm tròn 1 chữ số', !/cao nhất \d+\.\d{2,}/.test(exPanel),
  (exPanel.match(/cao nhất [^<]*/) || [])[0]);
ok('Có dòng tổng kết số đề đã làm',
  exPanel.indexOf('Đã làm 1/' + sandbox.StudyDesk.bank.exams.length + ' đề') >= 0,
  (exPanel.match(/Đã làm \d+\/\d+ đề/) || [])[0]);

/* nạp lại state (mô phỏng tải lại trang) */
step('reloadState()', () => T.reloadState());
ok('Nạp lại giữ 2 lượt', T.getState().attempts.length === 2, T.getState().attempts.length);
step('render lại đề gốc sau khi nạp', () => { T.setMode('examset'); T.renderExamSetup(); });
ok('Đánh dấu đề đã làm vẫn còn sau khi nạp lại',
  /class="examcard[^"]*\bdone\b/.test(elements.get('examModePanel').innerHTML || ''));

/* làm lại cùng đề → cộng dồn số lần và giữ điểm cao nhất */
step('giả lập lượt làm lại điểm cao hơn', () => {
  T.getState().attempts.push({
    id: 'a-retry', at: new Date().toISOString(), date: sandbox.StudyDesk.core.today(), mode: 'examset',
    label: 'Đề gốc', examId: firstExam.id, total: firstExam.qids.length,
    correct: firstExam.qids.length, percent: 90, passed: true, durationSec: 60, perQ: []
  });
  T.setMode('examset'); T.renderExamSetup();
});
const retryPanel = elements.get('examModePanel').innerHTML || '';
ok('Đếm đủ số lần làm lại đề', /· đã làm 2 lần/.test(retryPanel), (retryPanel.match(/đã làm \d+ lần/) || [])[0]);
ok('Hiện điểm cao nhất trong các lần', /✓ Đạt · cao nhất 90%/.test(retryPanel), (retryPanel.match(/✓[^<]*/) || [])[0]);
ok('Vẫn chỉ 1 đề được đánh dấu', (retryPanel.match(/class="examcard[^"]*\bdone\b/g) || []).length === 1,
  (retryPanel.match(/class="examcard[^"]*\bdone\b/g) || []).length);
ok('Đạt rồi thì bỏ class fail', !/class="examcard[^"]*\bfail\b/.test(retryPanel),
  (retryPanel.match(/class="examcard[^"]*/) || [])[0]);
step('bỏ lượt giả lập', () => { T.getState().attempts.pop(); });
const raw = localStorageStub.getItem('sangtb_studydesk_v2');
ok('localStorage có state v2', !!raw && raw.length > 100, raw && raw.length);
ok('State gọn, không nhúng 672 câu', !!raw && raw.length < 400000, raw && raw.length);

const stats = sandbox.StudyDesk.stats;
ok('Stats đếm 2 lượt', !!stats && stats.attempts === 2, stats && stats.attempts);
ok('Readiness trong 0..100', !!stats && stats.readiness >= 0 && stats.readiness <= 100, stats && stats.readiness);
ok('Có ghi nhận câu đã làm', !!stats && stats.answered >= 1, stats && stats.answered);

/* ═══ ĐỒNG BỘ GOOGLE DRIVE: merge dữ liệu tải về (không cần mạng) ═══ */
const S2 = sandbox.StudyDeskSync;
ok('sync.js nạp được cùng app', !!S2 && typeof S2.mergeDocs === 'function');
ok('Chưa đăng nhập → stateKey là key khách', T.stateKey() === 'sangtb_studydesk_v2', T.stateKey());
step('applyCloudDoc(merge local + remote)', () => {
  const local = S2.buildDoc(T.getState(), 'may-nay');
  const remote = S2.buildDoc({
    progress: { rq1: { seen: 2, correct: 2, box: 1, due: '2030-01-01', lastSeen: '2026-02-02' } },
    attempts: [{ id: 'remote-a1', at: '2026-02-02T08:00:00.000Z', date: '2026-02-02', percent: 90, total: 10, correct: 9 }],
    mistakes: { rq1: { count: 1, reason: 'lỗi trên điện thoại', fixed: false, lastWrong: '2026-02-02' } },
    daily: { '2026-02-02': { answered: 10, correct: 9, minutes: 11 } },
    custom: [], hidden: []
  }, 'may-kia');
  T.applyCloudDoc(S2.mergeDocs(local, remote));
});
ok('Đồng bộ: nhận tiến độ câu từ Drive', !!(T.getState().progress.rq1));
ok('Đồng bộ: nhận lượt thi từ Drive', T.getState().attempts.some((a) => a.id === 'remote-a1'));
ok('Đồng bộ: nhận ghi chú lỗi từ Drive', (T.getState().mistakes.rq1 || {}).reason === 'lỗi trên điện thoại');
ok('Đồng bộ: nhận ngày học từ Drive', !!(T.getState().daily['2026-02-02']));
ok('Đồng bộ: giữ nguyên lượt thi cũ trên máy', T.getState().attempts.length >= 3, T.getState().attempts.length);
step('syncNow() khi chưa đăng nhập', () => { T.syncNow({}); });
ok('Chưa đăng nhập → panel vẫn hướng dẫn đăng nhập, không gọi Drive',
  /google-signin/.test(elements.get('syncPanel').innerHTML || ''));
ok('Chưa đăng nhập → getAuth() rỗng', T.getAuth() === null);
ok('Client ID Google đã cấu hình sẵn trong sync.js', /\.apps\.googleusercontent\.com$/.test(S2.clientId()), S2.clientId());
ok('Chưa đăng nhập → chưa có token Google', S2.hasToken() === false);
step('signOut() khi chưa có token', () => { S2.signOut(); });
ok('signOut() an toàn khi chưa đăng nhập', S2.hasToken() === false);

/* ═══ BỘ ĐẾM THEO THIẾT BỊ: sai 2 lần → count = 2, ghi shard của máy này ═══ */
const devId = T.deviceId();
ok('deviceId ổn định trên máy', typeof devId === 'string' && devId.length > 3 && devId === T.deviceId(), devId);

const singleQ = sandbox.StudyDesk.bank.questions.find((x) => !Array.isArray(x.answers) || x.answers.length < 2);
const wrongPick = (singleQ.answer + 1) % singleQ.options.length;
const shardQid = singleQ.id;
const makeSession = () => ({
  id: 's-dev', mode: 'practice', label: 'Kiểm thử thiết bị', qids: [shardQid],
  answers: {}, flags: {}, index: 0, startedAt: 0, elapsedSec: 0, limitSec: 0, counted: {}, instant: false
});
delete T.getState().mistakes[shardQid];
delete T.getState().progress[shardQid];
T.getState().session = makeSession();
click({ act: 'choose', i: String(wrongPick) });
T.getState().session = makeSession();
click({ act: 'choose', i: String(wrongPick) });

const mAfter = T.getState().mistakes[shardQid];
ok('sai 2 lần → đếm đúng 2 lần', !!mAfter && mAfter.count === 2, mAfter && mAfter.count);
ok('sai 2 lần → shard theo thiết bị', !!mAfter && !!mAfter.by && mAfter.by[devId] === 2, mAfter && mAfter.by);
ok('progress ghi shard thiết bị', ((T.getState().progress[shardQid].by || {})[devId] || {}).seen === 2);
ok('daily ghi shard thiết bị', ((T.getState().daily[sandbox.StudyDesk.core.today()].by || {})[devId] || {}).answered >= 2);

step('khắc phục lỗi', () => click({ act: 'toggle-fixed', qid: shardQid }));
ok('khắc phục: có fixed + fixedAt', !!T.getState().mistakes[shardQid].fixed && !!T.getState().mistakes[shardQid].fixedAt);

step('applyCloudDoc: gộp dữ liệu máy khác', () => {
  const remote = S2.buildDoc({
    mistakes: { [shardQid]: { count: 1, by: { devRemote: 1 }, reason: '', fixed: false, lastWrong: '2026-03-20' } },
    progress: { [shardQid]: { seen: 1, correct: 0, box: 0, due: '2026-03-21', lastSeen: '2026-03-20', by: { devRemote: { seen: 1, correct: 0 } } } },
    daily: {}, custom: [], hidden: []
  }, 'devRemote');
  T.applyCloudDoc(S2.mergeDocs(S2.buildDoc(T.getState(), devId), remote));
});
ok('đồng bộ: số lần sai cộng dồn từ máy khác', T.getState().mistakes[shardQid].count === 3,
  T.getState().mistakes[shardQid].count);
ok('đồng bộ: số câu đã làm cộng dồn từ máy khác', T.getState().progress[shardQid].seen === 3,
  T.getState().progress[shardQid].seen);
ok('đồng bộ: bất biến count = Σ by', T.getState().mistakes[shardQid].count ===
  Object.keys(T.getState().mistakes[shardQid].by).reduce((s, k) => s + T.getState().mistakes[shardQid].by[k], 0));

/* ═══ LUỒNG ĐẦY ĐỦ CHỈ BẰNG CLICK (kiểm tra mọi nút đều bấm được) ═══ */
const attemptsBefore = T.getState().attempts.length;
click({ act: 'go', view: 'exam' });
click({ act: 'set-mode', mode: 'practice' });
ok('Click chọn chế độ Luyện tập', T.getState().ui.mode === 'practice', T.getState().ui.mode);
click({ act: 'start-exam' });
ok('Click "Bắt đầu làm bài" tạo được bài', !!T.getSession(), !!T.getSession());
click({ act: 'choose', i: '2' });
ok('Click phương án ghi nhận đáp án', !!T.getSession() && Object.keys(T.getSession().answers).length === 1);
click({ act: 'flag' });
ok('Click đánh dấu câu', !!T.getSession() && Object.keys(T.getSession().flags).length === 1);
click({ act: 'next' });
ok('Click "Câu tiếp" sang câu 2', !!T.getSession() && T.getSession().index === 1, T.getSession() && T.getSession().index);
click({ act: 'jump', i: '0' });
ok('Click số câu trong bảng nhảy về câu 1', !!T.getSession() && T.getSession().index === 0);
click({ act: 'submit' });
ok('Click "Nộp bài" lưu lượt mới', T.getState().attempts.length === attemptsBefore + 1, T.getState().attempts.length);
click({ act: 'toggle-theme' });
ok('Click đổi nền tối', T.getState().settings.theme === 'dark', T.getState().settings.theme);
click({ act: 'toggle-theme' });
ok('Click đổi lại nền sáng', T.getState().settings.theme === 'light', T.getState().settings.theme);
click({ act: 'go', view: 'review' });
ok('Click "Ôn tập" hiển thị danh sách', (elements.get('reviewList').innerHTML || '').length > 0);
const failsBeforeDue = fails.length;
click({ act: 'practice-due' });
ok('Click "Ôn ngay câu đến hạn" không lỗi', fails.length === failsBeforeDue);

/* ═══ ÔN TẬP CÁCH QUÃNG: chọn số câu cần ôn + chọn ngày muốn ôn ═══ */
const RV = sandbox.StudyDesk.core;
const rvToday = RV.today();
const rvBankQs = sandbox.StudyDesk.bank.questions
  .filter((q) => !Array.isArray(q.answers) || q.answers.length < 2).slice(0, 4);
ok('Có đủ 4 câu đơn để kiểm thử ôn tập', rvBankQs.length === 4, rvBankQs.length);
rvBankQs.forEach((q, i) => {
  T.getState().progress[q.id] = {
    seen: 1, correct: 0, box: i % 3,
    due: i < 3 ? RV.addDays(rvToday, -i) : RV.addDays(rvToday, 1),
    lastSeen: RV.addDays(rvToday, -3)
  };
});
T.getState().ui.review = { count: 'all', until: '' };
click({ act: 'go', view: 'review' });
ok('Ôn tập: khối tuỳ chọn có chọn số câu + ngày',
  /data-ui="rv-count"/.test(elements.get('reviewControls').innerHTML || '') &&
  /data-ui="rv-until"/.test(elements.get('reviewControls').innerHTML || ''));
ok('Ôn tập mặc định: lấy 3 câu đến hạn hôm nay', T.reviewPoolIds().length === 3, T.reviewPoolIds());
ok('Ôn tập: câu quá hạn lâu nhất đứng đầu', T.reviewPoolIds()[0] === rvBankQs[2].id, T.reviewPoolIds());
ok('Ôn tập: pill hiện số câu sẽ ôn', /3 câu sẽ ôn/.test(elements.get('reviewDueLabel').textContent || ''),
  elements.get('reviewDueLabel').textContent);
const rvTodayPool = T.reviewPoolIds();
ok('Ôn tập: câu sắp đến hạn (ngày mai) chưa vào danh sách hôm nay',
  rvTodayPool.indexOf(rvBankQs[3].id) < 0, rvTodayPool);
click({ act: 'review-until', days: '3' });
ok('Ôn tập: chip +3 ngày → until = hôm nay + 3', T.getState().ui.review.until === RV.addDays(rvToday, 3),
  T.getState().ui.review.until);
ok('Ôn tập: chọn ngày tương lai kéo cả câu sắp đến hạn (ôn trước)',
  T.reviewPoolIds().indexOf(rvBankQs[3].id) >= 0 && T.reviewPoolIds().length > rvTodayPool.length,
  T.reviewPoolIds());
ok('Ôn tập: câu ôn trước có nhãn Ôn trước', /Ôn trước/.test(elements.get('reviewList').innerHTML || ''));
click({ act: 'review-until', days: '0' });
ok('Ôn tập: chip Hôm nay đưa until về hôm nay', T.getState().ui.review.until === rvToday, T.getState().ui.review.until);
T.getState().ui.review.count = 2;
ok('Ôn tập: giới hạn 2 câu ưu tiên quá hạn lâu nhất', T.reviewSelectedIds(), [rvBankQs[2].id, rvBankQs[1].id]);
click({ act: 'go', view: 'review' });
ok('Ôn tập: câu ngoài nhóm đã chọn được ghi chú', /ngoài nhóm đã chọn/.test(elements.get('reviewList').innerHTML || ''));
click({ act: 'practice-due' });
ok('Ôn tập: bắt đầu ôn đúng 2 câu đã chọn', !!T.getSession() && T.getSession().qids.length === 2,
  T.getSession() && T.getSession().qids.length);
ok('Ôn tập: session chế độ đến hạn', !!T.getSession() && T.getSession().mode === 'due', T.getSession() && T.getSession().mode);
ok('Ôn tập: nhãn bài có số câu', /Ôn đến hạn · 2 câu/.test((T.getSession() || {}).label || ''), (T.getSession() || {}).label);
/* chế độ "Đến hạn ôn" ở Làm đề dùng chung tuỳ chọn */
T.getState().session = null;
click({ act: 'go', view: 'exam' });
click({ act: 'set-mode', mode: 'due' });
ok('Làm đề: chế độ Đến hạn ôn có chọn số câu + ngày',
  /data-ui="ex-rv-count"/.test(elements.get('examModePanel').innerHTML || '') &&
  /data-ui="ex-rv-until"/.test(elements.get('examModePanel').innerHTML || ''));
click({ act: 'start-exam' });
ok('Làm đề: Đến hạn ôn cũng giới hạn 2 câu', !!T.getSession() && T.getSession().qids.length === 2,
  T.getSession() && T.getSession().qids.length);
T.getState().session = null;
T.getState().ui.review = { count: 'all', until: '' };
click({ act: 'set-mode', mode: 'practice' });

/* ═══ CÂU NHIỀU ĐÁP ÁN: chọn đủ 2 mới tính đúng (chấm theo tập hợp) ═══ */
const Core = sandbox.StudyDesk.core;
const multiQ = sandbox.StudyDesk.bank.questions.find((q) => Array.isArray(q.answers) && q.answers.length >= 2);
ok('Ngân hàng có câu nhiều đáp án', !!multiQ);

function openMultiSession(instant) {
  T.getState().session = {
    id: 's-multi', mode: 'practice', label: 'Kiểm thử câu nhiều đáp án', qids: [multiQ.id],
    answers: {}, flags: {}, index: 0, startedAt: 0, elapsedSec: 0,
    limitSec: 0, counted: {}, instant: !!instant
  };
  click({ act: 'restart-mode' });   // xoá LAST_RESULT rồi render lại runner
  return T.getSession();
}

if (multiQ) {
  const need = multiQ.answers.length;
  const sess = openMultiSession(true);
  ok('Runner hiện pill "Chọn ' + need + ' đáp án"',
    (elements.get('examRunner').innerHTML || '').indexOf('pill amber">Chọn ' + need + ' đáp án') > 0);

  click({ act: 'choose', i: String(multiQ.answers[0]) });
  ok('Chọn 1/' + need + ' đáp án được ghi vào session',
    Array.isArray(sess.answers[multiQ.id]) && sess.answers[multiQ.id].length === 1, sess.answers[multiQ.id]);
  ok('Phương án đã chọn có class multi + selected',
    /class="choice multi[^"]*selected[^"]*"/.test(elements.get('examRunner').innerHTML || ''));
  ok('Chưa đủ đáp án → chưa lộ lời giải', (elements.get('examRunner').innerHTML || '').indexOf('feedback') < 0);
  ok('Chưa đủ đáp án → chưa ghi tiến độ', !T.getState().progress[multiQ.id]);

  click({ act: 'choose', i: String(multiQ.answers[1]) });
  ok('Chọn đủ ' + need + ' → hiện feedback', (elements.get('examRunner').innerHTML || '').indexOf('feedback') > 0);
  ok('Chọn đủ ' + need + ' → ghi tiến độ đúng',
    !!(T.getState().progress[multiQ.id] && T.getState().progress[multiQ.id].correct === 1), T.getState().progress[multiQ.id]);
  ok('Chọn đủ ' + need + ' → lưu đúng tập đáp án',
    JSON.stringify(sess.answers[multiQ.id]) === JSON.stringify(multiQ.answers.slice().sort((a, b) => a - b)), sess.answers[multiQ.id]);
  const markedCorrect = ((elements.get('examRunner').innerHTML || '').match(/class="choice multi[^"]*correct[^"]*"/g) || []).length;
  ok('Runner tô đúng cả ' + need + ' đáp án đúng', markedCorrect === need, markedCorrect);

  click({ act: 'choose', i: String(multiQ.answers[0]) });
  ok('Luyện tập: đã chốt thì không bỏ chọn được', sess.answers[multiQ.id].length === need, sess.answers[multiQ.id]);

  /* chế độ thi (instant=false): chọn/bỏ chọn tự do, chặn chọn quá số đáp án */
  const s2 = openMultiSession(false);
  const spareIdx = multiQ.options.map((_, i) => i).find((i) => multiQ.answers.indexOf(i) < 0);
  multiQ.answers.forEach((i) => click({ act: 'choose', i: String(i) }));
  ok('Chế độ thi: chọn đủ ' + need + ' đáp án', Array.isArray(s2.answers[multiQ.id]) && s2.answers[multiQ.id].length === need, s2.answers[multiQ.id]);
  click({ act: 'choose', i: String(spareIdx) });
  ok('Chặn chọn quá số đáp án', s2.answers[multiQ.id].length === need, s2.answers[multiQ.id]);
  click({ act: 'choose', i: String(multiQ.answers[0]) });
  ok('Chế độ thi: bỏ chọn được', s2.answers[multiQ.id].length === need - 1, s2.answers[multiQ.id]);
  click({ act: 'choose', i: String(multiQ.answers[0]) });
  ok('Chế độ thi: chọn lại được', s2.answers[multiQ.id].length === need, s2.answers[multiQ.id]);

  const attemptsBeforeMulti = T.getState().attempts.length;
  click({ act: 'submit' });
  const lastAttempt = T.getState().attempts[T.getState().attempts.length - 1];
  ok('Nộp bài lưu lượt mới', T.getState().attempts.length === attemptsBeforeMulti + 1, T.getState().attempts.length);
  ok('Chấm đúng khi chọn đủ tập đáp án', !!lastAttempt && lastAttempt.correct === 1 && lastAttempt.total === 1,
    lastAttempt && [lastAttempt.correct, lastAttempt.total]);
  ok('Kết quả hiển thị đáp án đúng dạng nhiều lựa chọn',
    /Đáp án đúng/.test(elements.get('examResult').innerHTML || '') || /choice multi/.test(elements.get('examResult').innerHTML || ''));

  /* chọn đủ nhưng SAI cặp → vẫn tính sai (chấm theo tập hợp) */
  const s3 = openMultiSession(false);
  const sparePair = multiQ.options.map((_, i) => i).filter((i) => multiQ.answers.indexOf(i) < 0).slice(0, need);
  sparePair.forEach((i) => click({ act: 'choose', i: String(i) }));
  ok('Chọn đủ số đáp án nhưng sai cặp vẫn ghi nhận đủ', s3.answers[multiQ.id].length === sparePair.length, s3.answers[multiQ.id]);
  click({ act: 'submit' });
  const wrongAttempt = T.getState().attempts[T.getState().attempts.length - 1];
  ok('Chọn sai cặp → chấm 0/' + multiQ.answers.length, !!wrongAttempt && wrongAttempt.correct === 0, wrongAttempt && wrongAttempt.correct);
}

/* ═══ THÔNG ĐIỆP LỖI ĐĂNG NHẬP phải hướng dẫn được người dùng ═══ */
ok('Lỗi popup bị chặn → hướng dẫn cho phép popup',
  /chặn cửa sổ đăng nhập/i.test(T.syncErrorText(new Error('Google: popup_failed_to_open'))));
ok('Lỗi origin_mismatch → nhắc Authorized JavaScript origins',
  /Authorized JavaScript origins/i.test(T.syncErrorText(new Error('Google: origin_mismatch'))));
ok('Lỗi interaction_required → nhắc Đồng bộ ngay',
  /Đồng bộ ngay/i.test(T.syncErrorText(new Error('Google: interaction_required'))));
ok('Lỗi thiếu scope → nhắc drive.appdata',
  /drive\.appdata/i.test(T.syncErrorText(new Error('Google: invalid_scope'))));
ok('Chẩn đoán có clientId + trạng thái Google',
  !!S2.diagnostics().clientId && typeof S2.diagnostics().tokenClient === 'boolean');
ok('Chẩn đoán: chưa nạp token client trước khi gọi prepare()', S2.diagnostics().tokenClient === false);

/* ═══ ĐĂNG NHẬP GOOGLE: mô phỏng popup + Drive (không cần mạng) ═══ */
const sessStore = new Map();
sandbox.sessionStorage = {
  getItem: (k) => (sessStore.has(k) ? sessStore.get(k) : null),
  setItem: (k, v) => { sessStore.set(k, String(v)); },
  removeItem: (k) => { sessStore.delete(k); },
  clear: () => sessStore.clear()
};
const fetchLog = [];
sandbox.fetch = (url, init) => {
  const u = String(url);
  fetchLog.push(((init && init.method) || 'GET') + ' ' + u);
  let body = {};
  if (/userinfo/.test(u)) body = { sub: 'u-demo', email: 'demo@gmail.com', name: 'Demo', picture: '' };
  else if (/upload\/drive\/v3\/files/.test(u)) body = { id: 'file-demo', modifiedTime: '2026-12-09T00:00:00.000Z' };
  else if (/drive\/v3\/files\?/.test(u)) body = { files: [] };
  else if (/drive\/v3\/files\//.test(u)) body = { app: 'studydesk-istqb', data: {} };
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body))
  });
};
sandbox.google = {
  accounts: {
    oauth2: {
      initTokenClient: (cfg) => ({
        requestAccessToken: (req) => {
          fetchLog.push('popup ' + JSON.stringify(req || {}));
          cfg.callback({ access_token: 'tok-demo', expires_in: 3600, scope: 'demo' });
        }
      })
    }
  }
};

/* ═══════════ tổng kết ═══════════ */
function summary() {
  console.log('');
  console.log('--------------------------------------------------');
  if (!fails.length) {
    console.log('PASS ' + pass + '/' + pass + ' kiem tra UI');
    process.exit(0);
  } else {
    console.log('FAIL ' + fails.length + '/' + (pass + fails.length) + ':');
    fails.forEach((f) => console.log('   - ' + f));
    process.exit(1);
  }
}

Promise.resolve()
  .then(() => S2.prepare())
  .then(() => {
    ok('prepare(): token client sẵn sàng trước khi bấm nút', S2.diagnostics().tokenClient === true);
    T.signInGoogle();
    return new Promise((res) => setTimeout(res, 150));   // đợi chuỗi promise đăng nhập + đồng bộ
  })
  .then(() => {
    const acc = T.getAuth();
    ok('Đăng nhập Google: nhận được tài khoản', !!acc && acc.email === 'demo@gmail.com', acc);
    ok('Đăng nhập: đổi localStorage sang key theo tài khoản',
      T.stateKey() === 'sangtb_studydesk_v2:u-demo', T.stateKey());
    ok('Đăng nhập: đã gọi Drive API', fetchLog.some((u) => /drive\/v3\/files/.test(u)), fetchLog.length);
    ok('Đăng nhập: đã tạo file đồng bộ trên Drive', fetchLog.some((u) => /upload\/drive\/v3\/files/.test(u)));
    ok('Đăng nhập: header hiện email tài khoản',
      /demo@gmail\.com/.test(elements.get('authSlot').innerHTML || ''));
    ok('Đăng nhập: pill báo đã đồng bộ gần đây',
      /Đồng bộ/.test(elements.get('syncPill').textContent || ''), elements.get('syncPill').textContent);
    ok('Đăng nhập: syncInfo được lưu bền (có fileId)',
      /fileId/.test(localStorageStub.getItem('sangtb_studydesk_syncinfo:u-demo') || ''));
    ok('Đăng nhập: chẩn đoán báo có token', S2.diagnostics().hasToken === true);
    click({ act: 'toggle-fixed', qid: shardQid });
    ok('Đăng nhập: mọi thay đổi được lên lịch đẩy Drive', T.hasPendingSync() === true);
  })
  /* ── Phase 2: so sánh máy này ↔ Drive, ghi đè, xuất chẩn đoán ── */
  .then(() => T.compareSync())
  .then(() => {
    const cmp = T.getCompare();
    ok('So sánh: có đủ 3 bộ số local/Drive/sau-gộp', !!cmp && !!cmp.local && !!cmp.remote && !!cmp.merged);
    ok('So sánh: Drive trống → câu lỗi "chỉ có ở máy này"',
      !!cmp && cmp.onlyRemote.length === 0 && cmp.onlyLocal.length >= 1,
      cmp && [cmp.onlyLocal.length, cmp.onlyRemote.length]);
    ok('So sánh: panel hiện bảng so sánh',
      /So sánh với Google Drive/.test(elements.get('syncPanel').innerHTML || ''));
    const pushBefore = fetchLog.filter((u) => /upload\/drive/.test(u)).length;
    T.forcePush();
    return new Promise((res) => setTimeout(res, 80)).then(() => ({ pushBefore: pushBefore }));
  })
  .then((ctx) => {
    const pushAfter = fetchLog.filter((u) => /upload\/drive/.test(u)).length;
    ok('Ghi đè Drive: phát thêm đúng 1 lần upload', pushAfter === ctx.pushBefore + 1, [ctx.pushBefore, pushAfter]);
    const failsBefore = fails.length;
    T.exportDiag();
    ok('JSON chẩn đoán: xuất được không lỗi', fails.length === failsBefore);
  })
  /* ── Kéo về / Đẩy lên ── */
  .then(() => {
    /* Drive giả lập có dữ liệu của máy khác */
    sandbox.fetch = (url, init) => {
      const u = String(url);
      const method = (init && init.method) || 'GET';
      fetchLog.push(method + ' ' + u);
      let body = {};
      if (/userinfo/.test(u)) body = { sub: 'u-demo', email: 'demo@gmail.com', name: 'Demo', picture: '' };
      else if (/upload\/drive\/v3\/files/.test(u)) body = { id: 'file-demo', modifiedTime: new Date().toISOString() };
      else if (/alt=media/.test(u)) body = {
        app: 'studydesk-istqb', v: 2, at: '2026-12-09T10:00:00.000Z', dev: 'devRemote',
        data: {
          mistakes: { 'q-remote': { count: 1, by: { devRemote: 1 }, reason: 'từ máy kia', fixed: true, fixedAt: '', lastWrong: '2026-03-01' } },
          progress: { 'q-remote': { seen: 1, correct: 0, box: 0, due: '2026-03-02', lastSeen: '2026-03-01', by: { devRemote: { seen: 1, correct: 0 } } } },
          attempts: [{ id: 'att-remote', at: '2026-12-09T09:00:00.000Z', date: '2026-12-09', percent: 80, total: 10, correct: 8 }],
          daily: {}, custom: [], hidden: []
        }
      };
      else if (/drive\/v3\/files\?/.test(u)) body = { files: [{ id: 'file-demo', name: 'istqb-studydesk-v2.json', modifiedTime: '2026-12-09T10:00:00.000Z' }] };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
    };
    const uploadsBefore = fetchLog.filter((u) => /upload\/drive/.test(u)).length;
    return T.pullOnly().then(() => ({ uploadsBefore: uploadsBefore }));
  })
  .then((ctx) => {
    const uploadsAfter = fetchLog.filter((u) => /upload\/drive/.test(u)).length;
    ok('Kéo về: nhận câu lỗi từ Drive', !!T.getState().mistakes['q-remote']);
    ok('Kéo về: nhận lượt thi từ Drive', T.getState().attempts.some((a) => a.id === 'att-remote'));
    ok('Kéo về: KHÔNG ghi lên Drive', uploadsAfter === ctx.uploadsBefore, [ctx.uploadsBefore, uploadsAfter]);
    ok('Kéo về: panel ghi "Lần cuối: Kéo về"',
      /Lần cuối: <b>Kéo về<\/b>/.test(elements.get('syncPanel').innerHTML || ''));
    const beforePush = fetchLog.filter((u) => /upload\/drive/.test(u)).length;
    return T.pushMerge().then(() => beforePush);
  })
  .then((beforePush) => {
    const afterPush = fetchLog.filter((u) => /upload\/drive/.test(u)).length;
    ok('Đẩy lên: có ghi lên Drive', afterPush === beforePush + 1, [beforePush, afterPush]);
    ok('Đẩy lên: panel ghi "Lần cuối: Đẩy lên"',
      /Lần cuối: <b>Đẩy lên<\/b>/.test(elements.get('syncPanel').innerHTML || ''));
    ok('Panel có 2 nút Kéo về / Đẩy lên',
      /data-act="sync-pull"/.test(elements.get('syncPanel').innerHTML || '') &&
      /data-act="sync-push"/.test(elements.get('syncPanel').innerHTML || ''));
  })
  /* ── lỗi mạng phải hiện banner, không im lặng ── */
  .then(() => {
    const goodFetch = sandbox.fetch;
    const realConsole = sandbox.console;
    sandbox.fetch = () => Promise.reject(new Error('mất mạng'));
    sandbox.console = { log: realConsole.log, warn: realConsole.warn, error: () => {} };
    return T.syncNow({}).then(() => { sandbox.fetch = goodFetch; sandbox.console = realConsole; });
  })
  .then(() => {
    ok('Lỗi đồng bộ: pill chuyển "Lỗi đồng bộ"',
      elements.get('syncPill').textContent === 'Lỗi đồng bộ', elements.get('syncPill').textContent);
    ok('Lỗi đồng bộ: banner cảnh báo hiện ở header',
      /Chưa đồng bộ được/.test(elements.get('syncWarnSlot').innerHTML || ''));
    ok('Lỗi đồng bộ: lỗi được lưu lại (không im lặng)', /mất mạng/.test(T.getSyncInfo().error || ''),
      T.getSyncInfo().error);
  })
  .catch((e) => { fails.push('luồng đăng nhập (async) → ' + (e && e.message)); })
  .then(summary);
