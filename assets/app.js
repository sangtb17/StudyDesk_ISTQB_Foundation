/* ============================================================
   app.js — StudyDesk ISTQB v2: storage + UI
   Yêu cầu: core.js và bank.js đã nạp trước
   ============================================================ */
'use strict';

const Core = window.Core;
const BANK = window.ISTQB_BANK || { questions: [], exams: [], chapterNames: {}, version: 0 };
const KEY = 'sangtb_studydesk_v2';
const LEGACY_KEY = 'sangtb_studydesk_v1';
const SNAP_KEYS = ['sangtb_studydesk_v2_snap0', 'sangtb_studydesk_v2_snap1', 'sangtb_studydesk_v2_snap2'];
/* đồng bộ Google Drive: mỗi tài khoản Google có key localStorage + file Drive riêng */
const Sync = window.StudyDeskSync || null;
const ACCOUNT_KEY = 'sangtb_studydesk_account';

let S = null;          // state
let ALL = [];          // câu hỏi đang dùng (bank + tự thêm - ẩn)
let QIDX = {};         // qid -> question
let STATS = null;      // cache thống kê
let timerId = null;    // interval của runner
let AUTH = null;       // { sub, email, name, picture } — tài khoản Google đang dùng
let SYNCING = false;   // đang đồng bộ (chống chạy song song)
let syncTimer = null;  // debounce đẩy dữ liệu lên Drive
let syncInfo = { at: '', fileId: '', error: '', email: '' };
let COMPARE = null;      // kết quả "So sánh với Drive"
let COMPARING = false;

const SYNCINFO_KEY = 'sangtb_studydesk_syncinfo';
function syncInfoKey() { const sub = accountSub(); return sub ? SYNCINFO_KEY + ':' + sub : SYNCINFO_KEY; }

function saveSyncInfo() {
  try { localStorage.setItem(syncInfoKey(), JSON.stringify(syncInfo)); } catch (e) { /* ignore */ }
}

function loadSyncInfo() {
  syncInfo = { at: '', fileId: '', error: '', email: AUTH ? (AUTH.email || '') : '', lastAction: '', changed: null };
  try {
    const raw = localStorage.getItem(syncInfoKey());
    if (raw) {
      const o = JSON.parse(raw) || {};
      syncInfo = {
        at: String(o.at || ''),
        fileId: String(o.fileId || ''),
        error: String(o.error || ''),
        email: String(o.email || (AUTH ? AUTH.email : '') || ''),
        lastAction: String(o.lastAction || ''),
        changed: o.changed || null
      };
    }
  } catch (e) { /* ignore */ }
  return syncInfo;
}

/* "3 phút trước", "hôm qua"… */
function sinceText(iso) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return '';
  const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (sec < 60) return 'vừa xong';
  if (sec < 3600) return Math.round(sec / 60) + ' phút trước';
  if (sec < 86400) return Math.round(sec / 3600) + ' giờ trước';
  if (sec < 172800) return 'hôm qua';
  return new Date(iso).toLocaleDateString('vi-VN');
}
const $ = (id) => document.getElementById(id);

/* ══════════════════ STATE & LƯU TRỮ ══════════════════ */
function defaults() {
  return {
    version: 2,
    bankVersion: BANK.version || 0,
    settings: Core.defaultSettings(),
    ui: { mode: 'exam', examId: null, chapters: [], examCount: 40, count: 20, shuffle: true, mistakeFilter: 'open', resultFilter: 'all', bankFilter: { q: '', ch: 'all', exam: 'all' }, review: { count: 'all', until: '' } },
    custom: [],
    hidden: [],
    progress: {},
    attempts: [],
    mistakes: {},
    daily: {},
    session: null,
    meta: { lastSnap: '' }
  };
}

function normalizeState(st) {
  const d = defaults();
  const out = Object.assign({}, d, st || {});
  out.settings = Object.assign({}, d.settings, st && st.settings);
  out.ui = Object.assign({}, d.ui, st && st.ui);
  out.ui.review = Object.assign({ count: 'all', until: '' }, (st && st.ui && st.ui.review) || {});
  out.meta = Object.assign({}, d.meta, st && st.meta);
  ['custom', 'hidden', 'attempts'].forEach((k) => { if (!Array.isArray(out[k])) out[k] = []; });
  ['progress', 'mistakes', 'daily'].forEach((k) => { if (!out[k] || typeof out[k] !== 'object') out[k] = {}; });
  if (Core && Core.normalizeShards) Core.normalizeShards(out);   // thêm bộ đếm theo thiết bị cho dữ liệu cũ
  out.version = 2;
  out.bankVersion = BANK.version || 0;
  return out;
}

function loadState() {
  let st = null;
  let migrated = false;
  try {
    const raw = localStorage.getItem(stateKey());
    if (raw) st = JSON.parse(raw);
  } catch (e) { /* hỏng → thử legacy */ }

  if (!st) {
    try {
      const old = localStorage.getItem(LEGACY_KEY);
      if (old) {
        st = Core.migrateV1(JSON.parse(old));
        migrated = true;
      }
    } catch (e) { /* ignore */ }
  }
  if (!st) st = defaults();
  if (st.session && (!Array.isArray(st.session.qids) || !st.session.qids.length || st.session.submitted)) st.session = null;
  const out = normalizeState(st);
  if (migrated) setTimeout(() => toast('Đã chuyển dữ liệu từ bản cũ sang bản mới'), 800);
  return out;
}

let saveTimer = null;
function save() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}

let APPLYING_CLOUD = false;

function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    localStorage.setItem(stateKey(), JSON.stringify(S));
  } catch (e) {
    toast('Không lưu được dữ liệu: bộ nhớ trình duyệt đầy. Hãy xuất bản sao lưu!');
  }
  /* đã đăng nhập Google → đẩy lên Drive sau khi ngừng thao tác (đang làm bài thì chờ lâu hơn) */
  if (AUTH && Sync && !APPLYING_CLOUD) queueSync(S.session ? 15000 : 4000);
}

function rotateSnapshot(force) {
  const SNAP_KEYS = snapKeys();
  const today = Core.today();
  if (!force && S.meta.lastSnap === today) return;
  try {
    const payload = JSON.stringify({ at: new Date().toISOString(), state: S });
    for (let i = SNAP_KEYS.length - 1; i > 0; i--) {
      const prev = localStorage.getItem(SNAP_KEYS[i - 1]);
      if (prev) localStorage.setItem(SNAP_KEYS[i], prev); else localStorage.removeItem(SNAP_KEYS[i]);
    }
    localStorage.setItem(SNAP_KEYS[0], payload);
    S.meta.lastSnap = today;
    saveNow();
  } catch (e) { /* hết chỗ thì bỏ qua */ }
}

/* ══════════════════ TÀI KHOẢN GOOGLE & ĐỒNG BỘ DRIVE ══════════════════ */
function accountSub() { return (AUTH && AUTH.sub) ? String(AUTH.sub) : ''; }

const DEVICE_KEY = 'sangtb_studydesk_dev';

/* id thiết bị (cố định trên máy này) — dùng để CỘNG DỒN chính xác giữa các máy */
function deviceId() {
  try {
    let d = localStorage.getItem(DEVICE_KEY);
    if (!d) {
      d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      localStorage.setItem(DEVICE_KEY, d);
    }
    return d;
  } catch (e) { return 'local'; }
}

/* mỗi tài khoản Google → một key localStorage riêng (nhiều người dùng chung máy vẫn tách dữ liệu) */
function stateKey() { const sub = accountSub(); return sub ? KEY + ':' + sub : KEY; }
function snapKeys() {
  const sub = accountSub();
  return SNAP_KEYS.map((k) => (sub ? k + ':' + sub : k));
}

function persistAccount(u) {
  try {
    if (u) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(u));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch (e) { /* ignore */ }
}

function restoreAccount() {
  try {
    const raw = localStorage.getItem(ACCOUNT_KEY);
    if (!raw) return null;
    const u = JSON.parse(raw);
    if (u && u.sub) { AUTH = u; return u; }
  } catch (e) { /* ignore */ }
  return null;
}

function syncErrorText(e) {
  const raw = (e && e.message) ? e.message : String(e || 'lỗi không rõ');
  const origin = (typeof location !== 'undefined' && location.origin) ? location.origin : 'origin này';
  if (/popup_failed_to_open|popup_closed|could not open popup/i.test(raw)) {
    return 'Trình duyệt đã chặn cửa sổ đăng nhập Google. Bấm biểu tượng "popup bị chặn" trên thanh địa chỉ → chọn "Luôn cho phép" cho trang này, rồi bấm lại.';
  }
  if (/origin_mismatch/i.test(raw)) {
    return 'Origin ' + origin + ' chưa được khai báo trong OAuth client — thêm vào Authorized JavaScript origins (Google Cloud Console).';
  }
  if (/idpiframe_initialization_failed/i.test(raw)) {
    return 'Google bị chặn cookie bên thứ ba — cho phép cookie cho accounts.google.com rồi thử lại.';
  }
  if (/invalid_scope/i.test(raw)) {
    return 'Thiếu scope drive.appdata trong OAuth consent screen (Google Cloud Console).';
  }
  if (/access_denied/i.test(raw)) {
    return 'Bạn đã huỷ đăng nhập, hoặc tài khoản chưa nằm trong Test users của OAuth consent screen.';
  }
  if (/invalid_client|unauthorized_client|deleted_client/i.test(raw)) {
    return 'Client ID không hợp lệ, hoặc chưa bật Google Drive API cho project.';
  }
  if (/redirect_uri_mismatch/i.test(raw)) {
    return 'Redirect URI chưa khai báo trong OAuth client (Google Cloud Console).';
  }
  if (/drive api/i.test(raw)) {
    return 'Google Drive API báo lỗi: ' + raw;
  }
  if (/interaction_required|login_required|phiên google/i.test(raw)) {
    return 'Phiên Google đã hết — bấm "Đồng bộ ngay" để kết nối lại.';
  }
  if (/Không tải được thư viện|Không chèn được/i.test(raw)) {
    return 'Không tải được thư viện đăng nhập Google (mạng chặn hoặc adblock). Kiểm tra mạng rồi bấm lại.';
  }
  return raw;
}

function renderAuth() {
  const slot = $('authSlot');
  if (!slot) return;
  if (AUTH) {
    const av = AUTH.picture
      ? '<img src="' + esc(AUTH.picture) + '" alt="" referrerpolicy="no-referrer">'
      : '<span class="authavatar">' + esc(String(AUTH.name || AUTH.email || 'G').slice(0, 1).toUpperCase()) + '</span>';
    slot.innerHTML =
      '<span class="authchip" title="' + esc(AUTH.email || '') + '">' + av +
        '<span class="authemail">' + esc(AUTH.email || AUTH.name || 'Google') + '</span></span>' +
      '<button class="secondary sm" data-act="sync-now">' + (SYNCING ? 'Đang đồng bộ…' : '⟳ Đồng bộ') + '</button>' +
      '<button class="ghost sm" data-act="google-signout">Đăng xuất</button>';
  } else {
    slot.innerHTML = '<button class="secondary" data-act="google-signin">Đăng nhập Google</button>';
  }
  renderSyncWarn();
}

/* banner vàng khi đồng bộ nền thất bại (thay vì im lặng) */
function renderSyncWarn() {
  const slot = $('syncWarnSlot');
  if (!slot) return;
  if (!AUTH || !syncInfo.error) { slot.innerHTML = ''; return; }
  slot.innerHTML =
    '<div class="banner" style="border-color:color-mix(in srgb, var(--amber) 35%, transparent)">' +
      '<div style="flex:1 1 240px"><b>Chưa đồng bộ được với Google Drive</b> — máy khác có thể chưa thấy dữ liệu mới.' +
        '<div class="tiny" style="margin-top:2px">' + esc(syncInfo.error) + '</div></div>' +
      '<div class="actions">' +
        '<button class="secondary sm" data-act="sync-now">Thử lại</button>' +
        '<button class="ghost sm" data-act="go" data-view="settings">Mở cài đặt</button>' +
      '</div>' +
    '</div>';
}

function renderSyncPanel() {
  const panel = $('syncPanel');
  if (!panel) return;
  if (document.activeElement && document.activeElement.id === 'setClientId') return; // đang nhập → không vẽ lại
  const cid = Sync ? Sync.clientId() : '';
  const stats = (AUTH && Sync) ? Sync.docStats(Sync.buildDoc(S, deviceId())) : null;
  const last = syncInfo.at ? sinceText(syncInfo.at) : '';

  let html = '';
  if (!Sync) {
    html += '<div class="notice red">Không nạp được <code>assets/sync.js</code> — kiểm tra thư mục <code>assets/</code>.</div>';
  } else if (!AUTH) {
    html += '<div class="notice blue">Chưa đăng nhập. Bấm “Đăng nhập Google” để tiến độ tự đồng bộ giữa điện thoại và máy tính.</div>';
  }
  if (Sync && !cid) {
    html += '<div class="field" style="margin-top:12px"><label>Google OAuth Client ID (chỉ cần nhập 1 lần)</label>' +
      '<input id="setClientId" placeholder="xxxxxxxx.apps.googleusercontent.com" autocomplete="off"></div>';
  }
  html += '<div class="actions" style="margin-top:12px">';
  if (AUTH) {
    html += '<button class="secondary" data-act="sync-pull">⬇ Kéo về máy</button>' +
      '<button data-act="sync-push">⬆ Đẩy lên Drive</button>' +
      '<button class="secondary sm" data-act="sync-now">⟳ Đồng bộ ngay</button>' +
      '<button class="secondary sm" data-act="sync-compare">' + (COMPARING ? 'Đang so sánh…' : '⇄ So sánh') + '</button>' +
      '<button class="secondary sm" data-act="sync-push-force">↑ Ghi đè Drive</button>' +
      '<button class="secondary sm" data-act="google-signout">Đăng xuất</button>';
  } else if (Sync) {
    html += '<button data-act="google-signin">Đăng nhập bằng Google</button>';
  }
  if (Sync && !cid) html += '<button class="secondary sm" data-act="sync-save-clientid">Lưu Client ID</button>';
  if (Sync) html += '<button class="ghost sm" data-act="sync-diag-export">Tải JSON chẩn đoán</button>';
  html += '</div>';

  html += '<div class="syncline">' + (AUTH
    ? 'Đang đồng bộ: <b>' + esc(AUTH.email || AUTH.name || 'Google') + '</b>' +
      (last ? ' · lần cuối ' + esc(last) : ' · chưa đồng bộ') +
      (syncInfo.fileId ? ' · file ' + esc(String(syncInfo.fileId).slice(0, 8)) + '…' : '') +
      (stats ? ' · ' + stats.attempts + ' lượt thi · ' + stats.questions + ' câu đã làm' : '')
    : 'Dữ liệu được lưu trong thư mục ẩn của app trong Drive của chính bạn — mỗi tài khoản Google một bộ dữ liệu riêng.') + '</div>';

  if (AUTH && syncInfo.lastAction) {
    const actLabel = { pull: 'Kéo về', push: 'Đẩy lên', sync: 'Đồng bộ', override: 'Ghi đè Drive' }[syncInfo.lastAction] || 'Đồng bộ';
    html += '<div class="syncline" style="font-size:12px">Lần cuối: <b>' + esc(actLabel) + '</b>' +
      (syncInfo.at ? ' · ' + esc(sinceText(syncInfo.at)) : '') +
      (syncInfo.changed ? ' · ' + esc(changeText(syncInfo.changed)) : '') + '</div>';
  }

  const diag = Sync ? Sync.diagnostics() : null;
  if (diag) {
    const bits = [];
    bits.push('origin ' + (diag.origin || '?'));
    bits.push('Client ID ' + (diag.clientId ? diag.clientId.slice(0, 14) + '…' : 'chưa có'));
    bits.push('Google ' + (diag.tokenClient ? 'sẵn sàng' : (diag.gisReady ? 'đã tải' : 'chưa tải')));
    bits.push('token ' + (diag.hasToken ? 'có (' + diag.tokenExpiresIn + 's)' : 'chưa'));
    if (diag.lastError) bits.push('lỗi cuối: ' + diag.lastError);
    html += '<div class="syncline" style="font-size:12px">Chẩn đoán: ' + esc(bits.join(' · ')) + '</div>';
    if (diag.protocol && diag.protocol !== 'https:' && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(diag.origin || '')) {
      html += '<div class="notice red" style="margin-top:8px">Trang phải mở bằng <b>https</b> (GitHub Pages). Với <code>file://</code> hoặc <code>http://</code> Google sẽ chặn đăng nhập.</div>';
    }
  }

  if (AUTH && COMPARE) html += compareHtml(COMPARE);

  if (SYNCING) html += '<div class="syncline">Đang đồng bộ…</div>';
  if (syncInfo.error) html += '<div class="notice red" style="margin-top:10px">' + esc(syncInfo.error) + '</div>';
  panel.innerHTML = html;

  const pill = $('syncPill');
  if (pill) {
    if (!AUTH) { pill.textContent = 'Chưa đăng nhập'; pill.className = 'pill muted'; }
    else if (syncInfo.error) { pill.textContent = 'Lỗi đồng bộ'; pill.className = 'pill red'; }
    else if (!syncInfo.at) { pill.textContent = 'Chưa đồng bộ'; pill.className = 'pill amber'; }
    else { pill.textContent = 'Đồng bộ ' + sinceText(syncInfo.at); pill.className = 'pill green'; }
  }
  renderSyncWarn();
}

/* ══ So sánh dữ liệu máy này với Drive ══ */
function compareHtml(cmp) {
  if (!cmp) return '';
  const cell = (a, b) => (a === b ? '<span class="pill green">khớp</span>' : '<span class="pill red">lệch</span>');
  const rows = [
    ['Câu lỗi <b>chưa khắc phục</b>', cmp.local.mistakesOpen, cmp.remote.mistakesOpen],
    ['Tổng câu trong sổ lỗi', cmp.local.mistakesAll, cmp.remote.mistakesAll],
    ['Lượt thi', cmp.local.attempts, cmp.remote.attempts],
    ['Câu đã làm', cmp.local.questions, cmp.remote.questions],
    ['Phút học', cmp.local.minutes, cmp.remote.minutes]
  ].map((r) => [r[0], String(r[1]), String(r[2]), cell(r[1], r[2])]);

  const listOf = (title, ids) => {
    if (!ids.length) return '';
    const shown = ids.slice(0, 12).map((qid) => {
      const q = qOf(qid);
      return '• ' + esc(truncate(q ? q.text : qid, 90));
    }).join('<br>');
    return '<div class="syncline"><b>' + esc(title) + ' (' + ids.length + ')</b><br>' + shown +
      (ids.length > 12 ? '<br>… và ' + (ids.length - 12) + ' câu nữa' : '') + '</div>';
  };

  return '<hr class="hr">' +
    '<div class="card-head" style="margin-bottom:8px"><h2>So sánh với Google Drive</h2>' +
      '<span class="pill muted">' + esc(cmp.fileDesc || '') + '</span></div>' +
    tableHtml(['', 'Máy này', 'Drive', ''], rows) +
    listOf('Chỉ có ở máy này', cmp.onlyLocal) +
    listOf('Chỉ có trên Drive', cmp.onlyRemote) +
    listOf('Khác trạng thái khắc phục / xoá', cmp.stateDiff.map((x) => x.qid)) +
    '<div class="syncline" style="font-size:12px">Sau khi gộp: ' + cmp.merged.mistakesOpen +
      ' câu lỗi chưa khắc phục · ' + cmp.merged.attempts + ' lượt thi · ' + cmp.merged.questions + ' câu đã làm</div>';
}

function compareSync() {
  if (!Sync || !AUTH) { toast('Hãy đăng nhập Google trước'); return Promise.resolve(false); }
  if (COMPARING) return Promise.resolve(false);
  COMPARING = true;
  COMPARE = null;
  renderSyncPanel();
  const localDoc = Sync.buildDoc(S, deviceId());
  return Sync.pull({ force: true })
    .then((remote) => {
      const cmp = Sync.diffDocs(localDoc, remote.doc);
      cmp.fileDesc = remote.doc
        ? 'Drive: ' + (remote.file && remote.file.modifiedTime
          ? new Date(remote.file.modifiedTime).toLocaleString('vi-VN') : 'có dữ liệu')
        : 'Drive chưa có file';
      COMPARE = cmp;
      if (!remote.doc) toast('Drive chưa có dữ liệu đồng bộ');
      return true;
    })
    .catch((e) => {
      syncInfo.error = syncErrorText(e);
      saveSyncInfo();
      toast(syncInfo.error, 6000);
      return false;
    })
    .then((v) => { COMPARING = false; renderSyncPanel(); return v; });
}

/* ghi đè file trên Drive bằng dữ liệu của máy này (dùng khi Drive bị lệch/hỏng) */
function forcePush() {
  if (!Sync || !AUTH) { toast('Hãy đăng nhập Google trước'); return; }
  if (!confirm('GHI ĐÈ dữ liệu trên Google Drive bằng dữ liệu của MÁY NÀY?\nDữ liệu Drive hiện tại sẽ bị thay thế (máy khác sẽ nhận bản này khi đồng bộ).')) return;
  Sync.push(Sync.buildDoc(S, deviceId()), syncInfo.fileId || '')
    .then((up) => {
      syncInfo = {
        at: new Date().toISOString(),
        fileId: (up && up.id) || syncInfo.fileId || '',
        error: '',
        email: (AUTH && AUTH.email) || '',
        lastAction: 'override',
        changed: null
      };
      saveSyncInfo();
      COMPARE = null;
      toast('Đã ghi đè dữ liệu trên Google Drive');
      renderSyncPanel();
    })
    .catch((e) => {
      syncInfo.error = syncErrorText(e);
      saveSyncInfo();
      toast(syncInfo.error, 6000);
      renderSyncPanel();
    });
}

/* xuất file JSON chẩn đoán để gửi khi cần hỗ trợ */
function exportDiag() {
  const doc = Sync ? Sync.buildDoc(S, deviceId()) : null;
  const payload = {
    at: new Date().toISOString(),
    app: 'studydesk-istqb',
    account: AUTH ? { email: AUTH.email, sub: AUTH.sub } : null,
    syncInfo: syncInfo,
    diag: Sync ? Sync.diagnostics() : null,
    localSummary: doc ? Sync.summaryOf(doc.data) : null,
    compare: COMPARE
  };
  download('StudyDesk_chan_doan_' + Core.today() + '.json', JSON.stringify(payload, null, 2), 'application/json');
  toast('Đã tải JSON chẩn đoán');
}

/* đếm thay đổi giữa 2 bản tóm tắt để báo "kéo về / đẩy lên được gì" */
function diffCounts(before, after) {
  const b = before || {};
  const a = after || {};
  return {
    mistakes: (a.mistakesAll || 0) - (b.mistakesAll || 0),
    fixed: (b.mistakesOpen || 0) - (a.mistakesOpen || 0),   // >0 = có thêm câu được khắc phục
    attempts: (a.attempts || 0) - (b.attempts || 0),
    questions: (a.questions || 0) - (b.questions || 0),
    minutes: (a.minutes || 0) - (b.minutes || 0)
  };
}

function changeText(ch) {
  const c = ch || {};
  const bits = [];
  if (c.fixed > 0) bits.push('+' + c.fixed + ' câu khắc phục');
  if (c.fixed < 0) bits.push(Math.abs(c.fixed) + ' câu mở lại');
  if (c.attempts > 0) bits.push('+' + c.attempts + ' lượt thi');
  if (c.questions > 0) bits.push('+' + c.questions + ' câu đã làm');
  if (c.minutes > 0) bits.push('+' + c.minutes + ' phút');
  if (c.mistakes > 0) bits.push('+' + c.mistakes + ' câu vào sổ lỗi');
  return bits.length ? bits.join(' · ') : 'không có thay đổi';
}

/* ⬇ KÉO VỀ: lấy dữ liệu trên Drive, gộp vào máy — KHÔNG đẩy lên */
function pullOnly() {
  if (!Sync || !AUTH) { toast('Hãy đăng nhập Google trước'); return Promise.resolve(false); }
  if (SYNCING) return Promise.resolve(false);
  SYNCING = true;
  renderAuth(); renderSyncPanel();
  const before = Sync.summaryOf(Sync.buildDoc(S, deviceId()).data);
  return Sync.pull({ force: true })
    .then((remote) => {
      if (!remote.doc) { toast('Drive chưa có dữ liệu để kéo về'); return false; }
      const changed = applyCloudDoc(Sync.mergeDocs(Sync.buildDoc(S, deviceId()), remote.doc));
      const after = Sync.summaryOf(Sync.buildDoc(S, deviceId()).data);
      syncInfo = {
        at: new Date().toISOString(),
        fileId: (remote.file && remote.file.id) || syncInfo.fileId || '',
        error: '',
        email: (AUTH && AUTH.email) || '',
        lastAction: 'pull',
        changed: diffCounts(before, after)
      };
      saveSyncInfo();
      if (changed) { if (CUR === 'exam' && S.session) renderBadges(); else refresh(); }
      toast('⬇ Đã kéo từ Drive: ' + changeText(syncInfo.changed));
      return true;
    })
    .catch((e) => {
      syncInfo.error = syncErrorText(e);
      saveSyncInfo();
      if (typeof console !== 'undefined' && console.error) console.error('[StudyDesk pull]', e && (e.message || e));
      toast(syncInfo.error, 6000);
      return false;
    })
    .then((v) => { SYNCING = false; renderAuth(); renderSyncPanel(); return v; });
}

/* ⬆ ĐẨY LÊN: kéo về + gộp (không mất dữ liệu máy khác) rồi ghi lên Drive */
function pushMerge() {
  if (!Sync || !AUTH) { toast('Hãy đăng nhập Google trước'); return Promise.resolve(false); }
  if (SYNCING) return Promise.resolve(false);
  SYNCING = true;
  renderAuth(); renderSyncPanel();
  const before = Sync.summaryOf(Sync.buildDoc(S, deviceId()).data);
  return Sync.sync(Sync.buildDoc(S, deviceId()), { force: true })
    .then((res) => {
      applyCloudDoc(res.doc);
      const after = Sync.summaryOf(Sync.buildDoc(S, deviceId()).data);
      syncInfo = {
        at: new Date().toISOString(),
        fileId: res.fileId || syncInfo.fileId || '',
        error: '',
        email: (AUTH && AUTH.email) || '',
        lastAction: 'push',
        changed: diffCounts(before, after)
      };
      saveSyncInfo();
      COMPARE = null;
      toast(res.pushed
        ? '⬆ Đã đẩy lên Drive: ' + after.mistakesAll + ' câu lỗi · ' + after.attempts + ' lượt thi'
        : 'Drive đã có dữ liệu mới nhất');
      if (CUR === 'exam' && S.session) renderBadges(); else refresh();
      return true;
    })
    .catch((e) => {
      syncInfo.error = syncErrorText(e);
      saveSyncInfo();
      if (typeof console !== 'undefined' && console.error) console.error('[StudyDesk push]', e && (e.message || e));
      toast(syncInfo.error, 6000);
      return false;
    })
    .then((v) => { SYNCING = false; renderAuth(); renderSyncPanel(); return v; });
}

function applyCloudDoc(doc) {
  if (!Sync || !doc || !doc.data) return false;
  const before = Sync.fingerprint(Sync.buildDoc(S, ''));
  APPLYING_CLOUD = true;
  let changed = false;
  try {
    Sync.applyData(S, doc.data);
    if (Core.normalizeShards) Core.normalizeShards(S);
    changed = before !== Sync.fingerprint(Sync.buildDoc(S, ''));
    rebuildAll();
    if (changed) { saveNow(); rotateSnapshot(true); }
  } finally {
    APPLYING_CLOUD = false;
  }
  return changed;
}

function queueSync(delay) {
  if (!Sync || !AUTH) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncTimer = null; syncNow({ silent: true }); }, typeof delay === 'number' ? delay : 4000);
}

/* pull → merge → push (một vòng đồng bộ) */
function syncNow(opts) {
  opts = opts || {};
  if (!Sync || !AUTH) {
    if (!opts.silent) toast(!Sync ? 'Chưa nạp assets/sync.js' : 'Hãy đăng nhập Google trước');
    return Promise.resolve(false);
  }
  if (SYNCING) return Promise.resolve(false);
  if (typeof navigator !== 'undefined' && navigator && navigator.onLine === false) {
    if (!opts.silent) toast('Đang offline — sẽ đồng bộ khi có mạng');
    return Promise.resolve(false);
  }

  SYNCING = true;
  syncInfo.error = '';
  renderAuth();
  renderSyncPanel();

  const before = Sync.summaryOf(Sync.buildDoc(S, deviceId()).data);

  return Sync.sync(Sync.buildDoc(S, deviceId()), { force: !!opts.force })
    .then((res) => {
      const changed = applyCloudDoc(res.doc);
      const after = Sync.summaryOf(Sync.buildDoc(S, deviceId()).data);
      syncInfo = {
        at: new Date().toISOString(),
        fileId: res.fileId || '',
        error: '',
        email: (AUTH && AUTH.email) || '',
        lastAction: 'sync',
        changed: diffCounts(before, after)
      };
      saveSyncInfo();
      COMPARE = null;
      if (changed) {
        if (CUR === 'exam' && S.session) renderBadges(); else refresh();
      }
      if (!opts.silent) toast(res.pushed ? 'Đã đẩy tiến độ lên Google Drive' : 'Đã tải tiến độ mới nhất từ Drive');
      return true;
    })
    .catch((e) => {
      syncInfo.error = syncErrorText(e);
      saveSyncInfo();
      if (typeof console !== 'undefined' && console.error) console.error('[StudyDesk sync]', e && (e.message || e));
      if (!opts.silent) toast(syncInfo.error, 6000);
      return false;
    })
    .then((val) => {
      SYNCING = false;
      renderAuth();
      renderSyncPanel();
      return val;
    });
}

function saveClientId() {
  if (!Sync) { toast('Chưa nạp assets/sync.js'); return; }
  const el = $('setClientId');
  const val = el ? String(el.value || '').trim() : '';
  if (!val) { toast('Hãy dán OAuth Client ID từ Google Cloud Console'); return; }
  Sync.setClientId(val);
  renderSyncPanel();
  toast('Đã lưu Client ID — bấm "Đăng nhập bằng Google"');
}

function signInGoogle() {
  if (!Sync) { toast('Chưa nạp assets/sync.js'); return; }
  if (!Sync.clientId()) {
    toast('Chưa có Google Client ID — dán vào ô bên dưới rồi lưu');
    go('settings');
    return;
  }
  toast('Đang mở cửa sổ đăng nhập Google…');
  Sync.signIn()
    .then((u) => switchAccount(u))
    .catch((e) => {
      if (typeof console !== 'undefined' && console.error) console.error('[StudyDesk sign-in]', e && (e.message || e));
      syncInfo.error = syncErrorText(e);
      renderSyncPanel();
      toast(syncInfo.error, 6000);
    });
}

/* đổi sang dữ liệu của tài khoản vừa đăng nhập rồi đồng bộ */
function switchAccount(u) {
  if (!u || !u.sub) { toast('Không lấy được thông tin tài khoản Google'); return; }
  const prevSub = accountSub();
  /* dữ liệu khách (chưa đăng nhập) được gộp vào tài khoản này — không mất bài nào */
  const guestDoc = (!prevSub && S && Sync) ? Sync.buildDoc(S, deviceId()) : null;
  if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
  saveNow();
  AUTH = u;
  persistAccount(u);
  loadSyncInfo();
  COMPARE = null;
  S = loadState();
  if (guestDoc) applyCloudDoc(Sync.mergeDocs(Sync.buildDoc(S, deviceId()), guestDoc));
  applyTheme();
  rebuildAll();
  renderAuth();
  renderSyncPanel();
  go(CUR);
  toast('Đã đăng nhập: ' + (u.email || u.name || 'Google'));
  syncNow({ silent: true });
}

function signOutGoogle() {
  if (!confirm('Đăng xuất tài khoản Google?\nDữ liệu vẫn giữ trên máy này và trong Drive của bạn.')) return;
  if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
  saveNow();                       // ghi vào key của tài khoản đang dùng
  if (Sync) Sync.signOut();
  AUTH = null;
  persistAccount(null);
  syncInfo = { at: '', fileId: '', error: '', email: '' };
  COMPARE = null;
  S = loadState();
  applyTheme();
  rebuildAll();
  renderAuth();
  renderSyncPanel();
  go(CUR);
  toast('Đã đăng xuất — đang dùng dữ liệu khách trên máy này');
}

/* ══════════════════ QUẦN THỂ CÂU HỎI ══════════════════ */
function rebuildAll() {
  const hidden = new Set(S.hidden || []);
  const custom = (S.custom || []).map((q) => Object.assign({}, q, { custom: true, exams: [] }));
  ALL = BANK.questions.filter((q) => !hidden.has(q.id)).concat(custom);
  QIDX = {};
  ALL.forEach((q) => { QIDX[q.id] = q; });
  STATS = Core.computeStats(S, ALL, { passMark: S.settings.passMark });
}

function qOf(id) { return QIDX[id] || null; }
function chName(ch) { return (BANK.chapterNames && BANK.chapterNames[ch]) || Core.chapterLabel(ch); }

/* số câu đã trả lời ĐỦ (câu nhiều đáp án chỉ tính khi đã chọn đủ số đáp án) */
function answeredCount(qids, answers) {
  const ans = answers || {};
  return (qids || []).filter((qid) =>
    Core.isComplete(qOf(qid), Object.prototype.hasOwnProperty.call(ans, qid) ? ans[qid] : null)).length;
}

/* ══════════════════ TIỆN ÍCH GIAO DIỆN ══════════════════ */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const IMG_TOKEN = /\[\[IMG:([^\]]+)\]\]/g;

function withImages(text) {
  return esc(text).replace(IMG_TOKEN, (m, name) =>
    '<img src="assets/img/' + encodeURIComponent(name) + '" alt="Hình minh hoạ câu hỏi" loading="lazy" data-act="zoom">');
}

function plain(text) {
  return String(text || '').replace(IMG_TOKEN, '[hình] ').replace(/\s+/g, ' ').trim();
}

function truncate(s, n) {
  const t = plain(s);
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function pct(x) { return (Math.round(x * 10) / 10) + '%'; }

let toastTimer = null;
function toast(msg, ms) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
}

function applyTheme() {
  const t = S.settings.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  const btn = document.querySelector('[data-act="toggle-theme"]');
  if (btn) btn.textContent = t === 'dark' ? '☀ Nền sáng' : '◐ Nền tối';
  const sel = $('setTheme');
  if (sel) sel.value = t;
}

function ring(size, stroke, pctVal, color) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const val = Math.max(0, Math.min(100, pctVal || 0));
  const dash = (val / 100) * c;
  return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' +
    '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="' + stroke + '"/>' +
    '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="' + stroke +
    '" stroke-linecap="round" stroke-dasharray="' + dash + ' ' + c + '"/>' +
    '</svg>';
}

/* biểu đồ đường SVG */
function lineChart(series, passMark) {
  if (!series || !series.length) return '<div class="empty">Chưa có dữ liệu. Hoàn thành một bài luyện để xem biểu đồ.</div>';
  const W = 520, H = 170, PL = 30, PR = 8, PT = 10, PB = 22;
  const iw = W - PL - PR;
  const ih = H - PT - PB;
  const n = series.length;
  const x = (i) => PL + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
  const y = (v) => PT + ih - (v / 100) * ih;
  let path = '';
  series.forEach((p, i) => {
    path += (i ? ' L' : 'M') + x(i).toFixed(1) + ' ' + y(p.percent).toFixed(1);
  });
  const area = n > 1 ? path + ' L' + x(n - 1).toFixed(1) + ' ' + (PT + ih) + ' L' + x(0).toFixed(1) + ' ' + (PT + ih) + ' Z' : '';

  let grid = '';
  [0, 25, 50, 75, 100].forEach((v) => {
    grid += '<line class="gridline" x1="' + PL + '" y1="' + y(v).toFixed(1) + '" x2="' + (W - PR) + '" y2="' + y(v).toFixed(1) + '"/>';
    grid += '<text class="lbl" x="2" y="' + (y(v) + 3).toFixed(1) + '">' + v + '</text>';
  });

  const pass = passMark || 65;
  const passLine = '<line class="passline" x1="' + PL + '" y1="' + y(pass).toFixed(1) + '" x2="' + (W - PR) + '" y2="' + y(pass).toFixed(1) + '"/>';

  let dots = '';
  series.forEach((p, i) => {
    dots += '<circle class="dot" cx="' + x(i).toFixed(1) + '" cy="' + y(p.percent).toFixed(1) + '" r="3">' +
      '<title>' + esc(Core.fmtDate(p.date)) + ' · ' + pct(p.percent) + (p.label ? ' · ' + esc(p.label) : '') + '</title></circle>';
  });

  let labels = '';
  const step = Math.max(1, Math.ceil(n / 5));
  series.forEach((p, i) => {
    if (i % step === 0 || i === n - 1) {
      labels += '<text class="lbl" x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' +
        esc(Core.fmtDate(p.date).slice(0, 5)) + '</text>';
    }
  });

  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Biểu đồ điểm theo thời gian">' +
    grid + (area ? '<path class="area" d="' + area + '"/>' : '') + passLine +
    '<path class="line" d="' + path + '"/>' + dots + labels + '</svg>';
}

function heatmapHtml(daily) {
  const cells = Core.heatmapSeries(daily, 84);
  const max = cells.reduce((m, c) => Math.max(m, c.answered), 0);
  const level = (n) => (n === 0 ? 0 : n < 5 ? 1 : n < 12 ? 2 : n < 25 ? 3 : 4);
  let html = '<div class="hm">';
  cells.forEach((c) => {
    html += '<i data-l="' + level(c.answered) + '" title="' + esc(Core.fmtDate(c.date)) + ': ' + c.answered + ' câu"></i>';
  });
  html += '</div>';
  html += '<div class="hmlegend"><span>Ít</span><i></i><i data-l="1"></i><i data-l="2"></i><i data-l="3"></i><i data-l="4"></i>' +
    '<span>Nhiều</span><span style="margin-left:auto">Cao nhất: ' + max + ' câu/ngày</span></div>';
  return html;
}

/* ══════════════════ ĐIỀU HƯỚNG ══════════════════ */
const TITLES = {
  dashboard: ['Tổng quan học tập', 'Theo dõi hành trình chinh phục ISTQB Foundation.', 'Study workspace'],
  exam: ['Làm đề', 'Thi thử đề gốc, luyện theo chương hoặc ôn câu sai.', 'Practice engine'],
  bank: ['Ngân hàng câu hỏi', 'Toàn bộ câu hỏi trích từ bộ đề + câu bạn tự thêm.', 'Question bank'],
  mistakes: ['Sổ lỗi sai', 'Nhìn lại lỗi để biến sai sót thành kiến thức.', 'Mistake log'],
  review: ['Ôn tập cách quãng', 'Ôn đúng thời điểm để ghi nhớ lâu hơn.', 'Spaced repetition'],
  progress: ['Tiến độ học tập', 'Số liệu chi tiết qua từng ngày và từng bài.', 'Progress analytics'],
  settings: ['Dữ liệu & cài đặt', 'Sao lưu, khôi phục và tuỳ chỉnh trải nghiệm.', 'Settings']
};

let CUR = 'dashboard';

function go(view) {
  CUR = view;
  if (view !== 'exam') LAST_RESULT = null;
  document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
  const sec = $('view-' + view);
  if (sec) sec.classList.add('active');
  document.querySelectorAll('#nav button[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  const t = TITLES[view] || TITLES.dashboard;
  $('pageTitle').textContent = t[0];
  $('pageSub').textContent = t[1];
  $('pageEyebrow').textContent = t[2];
  if (view === 'exam' && S.session) startTimerLoop();
  refresh();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function refresh() {
  rebuildAll();
  renderBadges();
  renderResumeBanner();
  if (CUR === 'dashboard') renderDashboard();
  if (CUR === 'exam') renderExam();
  if (CUR === 'bank') renderBank();
  if (CUR === 'mistakes') renderMistakes();
  if (CUR === 'review') renderReviews();
  if (CUR === 'progress') renderProgress();
  if (CUR === 'settings') renderSettings();
}

function renderBadges() {
  const setBadge = (id, val) => {
    const el = $(id);
    if (!el) return;
    if (val) { el.textContent = val; el.hidden = false; } else { el.hidden = true; }
  };
  setBadge('navBankBadge', ALL.length);
  setBadge('navMistakeBadge', STATS.openMistakes || 0);
  setBadge('navDueBadge', STATS.dueCount || 0);
  setBadge('navExamBadge', S.session ? 'đang làm' : '');
}

/* ══════════════════ TỔNG QUAN ══════════════════ */
function renderDashboard() {
  const st = STATS;
  const goal = Number(S.settings.dailyGoal) || 20;
  const todayDone = st.todayStat.answered || 0;
  const goalPct = Math.min(100, (todayDone / goal) * 100);

  $('dashStats').innerHTML = [
    statCard('Lượt làm đề', String(st.attempts), 'Tổng số bài đã nộp'),
    statCard('Điểm trung bình', st.attempts ? pct(st.avgPercent) : '—', 'Cao nhất ' + (st.attempts ? pct(st.bestPercent) : '—')),
    statCard('Độ chính xác', st.answered ? pct(st.accuracy) : '—', st.correct + '/' + st.answered + ' câu đúng'),
    statCard('Chuỗi ngày học', st.streak + ' ngày', 'Tổng ' + st.daysStudied + ' ngày có ghi nhận')
  ].join('');

  const ready = st.readiness || 0;
  const color = ready >= 75 ? 'var(--green)' : ready >= 60 ? 'var(--amber)' : 'var(--red)';
  const verdict = ready >= 75 ? 'Sẵn sàng thi' : ready >= 60 ? 'Gần sẵn sàng' : 'Cần luyện thêm';
  const pill = $('dashReadinessPill');
  pill.textContent = verdict;
  pill.className = 'pill ' + (ready >= 75 ? 'green' : ready >= 60 ? 'amber' : 'red');

  const last5 = st.series.slice(-5);
  const last5Acc = last5.length ? last5.reduce((s, x) => s + x.percent, 0) / last5.length : 0;
  const last5Pass = last5.length ? (last5.filter((x) => x.percent >= S.settings.passMark).length / last5.length) * 100 : 0;

  $('dashReadiness').innerHTML =
    '<div class="gaugewrap">' +
      '<div class="gauge">' + ring(134, 12, ready, color) +
        '<div class="val"><b>' + ready + '</b><span>/100</span></div></div>' +
      '<div style="flex:1 1 200px;min-width:190px">' +
        barRow('Điểm 5 bài gần nhất', st.attempts ? pct(last5Acc) : '—', last5Acc, '') +
        barRow('Độ phủ ngân hàng', st.coverage.toFixed(0) + '%', st.coverage, 'green') +
        barRow('Đạt mốc ' + S.settings.passMark + '%', st.attempts ? Math.round(last5Pass) + '%' : '—', last5Pass, 'amber') +
        '<div class="tiny" style="margin-top:8px">Đã trả lời ' + st.answered + ' lượt câu · ' +
          st.totalQuestions + ' câu trong ngân hàng · tích luỹ ' + Core.fmtMinutes(st.minutes) + '</div>' +
      '</div>' +
    '</div>';

  $('dashGoal').innerHTML =
    '<div class="gaugewrap">' +
      '<div class="goalring">' + ring(96, 9, goalPct, 'var(--blue)') +
        '<div class="val"><b>' + todayDone + '/' + goal + '</b><span>câu hôm nay</span></div></div>' +
      '<div style="flex:1 1 190px">' +
        '<div class="small">' + (todayDone >= goal ? '✔ Đã đạt mục tiêu hôm nay.' : 'Còn ' + (goal - todayDone) + ' câu nữa để đạt mục tiêu.') + '</div>' +
        '<div class="small" style="margin-top:6px">Hôm nay: ' + (st.todayStat.correct || 0) + '/' + todayDone + ' câu đúng · ' + (st.todayStat.minutes || 0) + ' phút</div>' +
      '</div>' +
    '</div>';

  $('dashToday').textContent = Core.fmtDate(Core.today());
  const tasks = [];
  if (st.openMistakes) tasks.push(['Ôn ' + st.openMistakes + ' câu trong sổ lỗi sai', 'mistakes']);
  if (st.dueCount) tasks.push(['Có ' + st.dueCount + ' câu đến hạn ôn hôm nay', 'review']);
  if (!S.attempts.length) tasks.push(['Làm bài thi thử đầu tiên (40 câu, cần 65% để đạt)', 'exam']);
  if (st.coverage < 30 && st.totalQuestions) tasks.push(['Độ phủ mới ' + st.coverage.toFixed(0) + '% — luyện thêm vài chương khác', 'exam']);
  if (todayDone < goal) tasks.push(['Còn ' + (goal - todayDone) + ' câu để đạt mục tiêu hôm nay', 'exam']);
  if (!tasks.length) tasks.push(['Mọi thứ đang tốt — làm một đề mới để giữ phong độ', 'exam']);

  $('dashTasks').innerHTML = tasks.slice(0, 5).map((t) =>
    '<div class="row listitem" style="margin:8px 0">' +
      '<div style="flex:1 1 200px"><b style="font-size:13.5px">' + esc(t[0]) + '</b></div>' +
      '<button class="secondary sm" data-act="go" data-view="' + t[1] + '">Đi tới</button>' +
    '</div>').join('');

  renderDashRest();
}

function renderDashRest() {
  const st = STATS;
  const chs = st.perChapter.filter((c) => c.questions > 0);
  $('dashChapters').innerHTML = chs.length ? chs.map((c) => {
    const acc = c.seenQuestions ? c.accuracy : 0;
    const label = c.ch ? 'C' + c.ch : 'Khác';
    return '<div class="barrow">' +
      '<span class="name" title="' + esc(c.label) + '">' + esc(label) + '</span>' +
      '<div><div class="bar ' + (acc >= 75 ? 'green' : acc >= 55 ? '' : 'red') + '"><span style="width:' + acc.toFixed(1) + '%"></span></div>' +
      '<div class="tiny" style="margin-top:3px">' + c.seenQuestions + '/' + c.questions + ' câu · phủ ' + c.coverage.toFixed(0) + '%</div></div>' +
      '<b>' + (c.seenQuestions ? acc.toFixed(0) + '%' : '—') + '</b>' +
    '</div>';
  }).join('') : '<div class="empty">Chưa có dữ liệu chương.</div>';

  $('dashSeriesPill').textContent = st.series.length ? st.series.length + ' lần gần nhất' : 'chưa có';
  $('dashChart').innerHTML = lineChart(st.series, S.settings.passMark);

  const recent = S.attempts.slice(-5).reverse();
  $('dashRecent').innerHTML = recent.length ? tableHtml(
    ['Ngày', 'Bài', 'Đúng', 'Điểm', 'Thời gian'],
    recent.map((a) => [
      esc(Core.fmtDate(a.date)),
      esc(a.label || a.mode),
      a.correct + '/' + a.total,
      '<b style="color:' + ((a.percent || 0) >= S.settings.passMark ? 'var(--green)' : 'var(--red)') + '">' + pct(a.percent) + '</b>',
      Core.fmtDuration(a.durationSec)
    ])
  ) : '<div class="empty">Chưa có lần làm đề nào. Bắt đầu bài luyện đầu tiên nhé.</div>';
}

function statCard(label, value, foot) {
  return '<div class="card"><div class="stat-label">' + esc(label) + '</div>' +
    '<div class="stat-value">' + esc(value) + '</div><div class="stat-foot">' + esc(foot) + '</div></div>';
}

function barRow(label, valueText, valuePct, cls) {
  return '<div class="barrow"><span class="name">' + esc(label) + '</span>' +
    '<div class="bar ' + (cls || '') + '"><span style="width:' + Math.max(0, Math.min(100, valuePct || 0)).toFixed(1) + '%"></span></div>' +
    '<b>' + esc(valueText) + '</b></div>';
}

function tableHtml(headers, rows) {
  return '<div class="tablewrap"><table><thead><tr>' +
    headers.map((h) => '<th>' + h + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
}

/* ══════════════════ BANNER: TIẾP TỤC BÀI ĐANG LÀM ══════════════════ */
function renderResumeBanner() {
  const slot = $('resumeSlot');
  const s = S.session;
  if (!s || !s.qids || !s.qids.length) { slot.innerHTML = ''; return; }
  const done = answeredCount(s.qids, s.answers);
  slot.innerHTML =
    '<div class="banner">' +
      '<div style="flex:1 1 240px"><b>Bạn đang có bài làm dở</b> — ' + esc(s.label || '') +
        ' · câu ' + (s.index + 1) + '/' + s.qids.length + ' · đã trả lời ' + done + ' câu' +
        '<div class="tiny" style="margin-top:2px">Tiến độ được lưu tự động, kể cả khi tắt trình duyệt.</div>' +
      '</div>' +
      '<div class="actions">' +
        '<button class="sm" data-act="resume">Tiếp tục làm</button>' +
        '<button class="secondary sm" data-act="discard">Bỏ bài này</button>' +
      '</div>' +
    '</div>';
}

/* ══════════════════ LÀM ĐỀ: THIẾT LẬP ══════════════════ */
const MODES = [
  { id: 'exam', name: 'Thi thử chuẩn', hint: 'Đề trộn ngẫu nhiên, có giới hạn thời gian, không xem đáp án' },
  { id: 'examset', name: 'Đề gốc', hint: 'Làm lại đúng bộ câu của một đề trong bộ đề' },
  { id: 'chapter', name: 'Theo chương', hint: 'Chọn 1 hoặc nhiều chương để luyện sâu' },
  { id: 'practice', name: 'Luyện tập', hint: 'Hiện đáp án và giải thích ngay khi chọn' },
  { id: 'wrong', name: 'Câu từng sai', hint: 'Chỉ những câu trong sổ lỗi chưa khắc phục' },
  { id: 'due', name: 'Đến hạn ôn', hint: 'Câu cần ôn theo lịch cách quãng — chọn số câu và ngày muốn ôn' }
];

function renderExam() {
  if (LAST_RESULT) {
    $('examSetup').hidden = true;
    $('examRunner').innerHTML = '';
    $('examResult').innerHTML = resultHtml(LAST_RESULT);
    return;
  }
  if (S.session) {
    $('examSetup').hidden = true;
    $('examResult').innerHTML = '';
    $('examRunner').innerHTML = runnerHtml();
    startTimerLoop();
    return;
  }
  $('examSetup').hidden = false;
  $('examRunner').innerHTML = '';
  $('examResult').innerHTML = '';
  renderExamSetup();
}

function chaptersWithCounts() {
  const counts = {};
  ALL.forEach((q) => { const k = q.chapter || 0; counts[k] = (counts[k] || 0) + 1; });
  return Object.keys(counts).map(Number).sort((a, b) => a - b).map((ch) => ({
    ch: ch,
    label: ch ? chName(ch) : 'Chưa rõ chương',
    count: counts[ch]
  }));
}

/* Lịch sử làm "Đề gốc": examId → { count, best, last, passed } */
function examHistory() {
  const passMark = Number(S.settings.passMark) || 65;
  const hist = {};
  (S.attempts || []).forEach((a) => {
    if (!a || a.mode !== 'examset' || !a.examId) return;
    const h = hist[a.examId] || { count: 0, best: 0, last: '', passed: false };
    const score = Number(a.percent) || 0;
    h.count += 1;
    h.best = Math.max(h.best, score);
    if (!h.last || String(a.at || '') > String(h.last)) h.last = String(a.at || '');
    if (a.passed || score >= passMark) h.passed = true;
    hist[a.examId] = h;
  });
  return hist;
}

/* thẻ chọn đề gốc — đề đã nộp bài được đánh dấu ✓ */
function examCardHtml(e, hist) {
  const h = hist ? hist[e.id] : null;
  const when = h && h.last ? sinceText(h.last) : '';
  const best = h ? pct(h.best) : '';
  const tip = h ? 'Đã làm ' + h.count + ' lần · cao nhất ' + best + (when ? ' · ' + when : '') : 'Chưa làm đề này';
  const st = h ? (h.passed ? ' done' : ' done fail') : '';
  return '<button class="examcard' + (S.ui.examId === e.id ? ' on' : '') + st + '"' +
    ' data-act="pick-exam" data-id="' + esc(e.id) + '" title="' + esc(tip) + '">' +
    '<b>' + esc(e.title) + '</b>' +
    '<span>' + e.qids.length + ' câu' + (h ? ' · đã làm ' + h.count + ' lần' : '') + '</span>' +
    (h ? '<span class="examdone">✓ ' + (h.passed ? 'Đạt' : 'Chưa đạt') + ' · cao nhất ' + best +
      (when ? ' · ' + esc(when) : '') + '</span>' : '') +
    '</button>';
}

function selectField(id, label, options, value) {
  const list = options.slice();
  if (!list.some((o) => String(o[0]) === String(value))) list.push([value, String(value)]);
  return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><select id="' + id + '" data-ui="' + id + '">' +
    list.map((o) => '<option value="' + o[0] + '"' + (String(o[0]) === String(value) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') +
    '</select></div>';
}

function renderExamSetup() {
  const ui = S.ui;
  if (!MODES.some((m) => m.id === ui.mode)) ui.mode = 'exam';

  $('examModeTabs').innerHTML = MODES.map((m) =>
    '<button data-act="set-mode" data-mode="' + m.id + '" class="' + (ui.mode === m.id ? 'active' : '') + '">' + esc(m.name) + '</button>'
  ).join('');

  const chs = chaptersWithCounts();
  const panel = [];
  const hint = '<div class="notice blue">' + esc((MODES.find((m) => m.id === ui.mode) || MODES[0]).hint) + '</div>';

  if (ui.mode === 'exam') {
    panel.push(hint);
    panel.push('<div class="formgrid three">' +
      selectField('ex-count', 'Số câu', [[20, '20 câu'], [30, '30 câu'], [40, '40 câu (chuẩn)'], [60, '60 câu']], ui.examCount || 40) +
      selectField('ex-minutes', 'Thời gian', [[30, '30 phút'], [60, '60 phút (chuẩn)'], [90, '90 phút'], [0, 'Không giới hạn']], S.settings.examMinutes) +
      '<div class="field"><label>Trộn thứ tự câu</label><select data-ui="shuffle">' +
        '<option value="1"' + (ui.shuffle ? ' selected' : '') + '>Có</option>' +
        '<option value="0"' + (ui.shuffle ? '' : ' selected') + '>Không</option></select></div>' +
      '</div>');
  } else if (ui.mode === 'examset') {
    panel.push(hint);
    const fullExams = BANK.exams.filter((e) => e.kind === 'exam');
    const chExams = BANK.exams.filter((e) => e.kind === 'chapter');
    const hist = examHistory();
    const doneN = BANK.exams.filter((e) => hist[e.id]).length;
    panel.push('<div class="small" style="margin:6px 0 2px">' +
      '<span class="pill ' + (doneN ? 'green' : 'muted') + '">Đã làm ' + doneN + '/' + BANK.exams.length + ' đề</span>' +
      '<span class="tiny" style="margin-left:8px">Thẻ có dấu ✓: xanh = đã đạt, đỏ = chưa đạt.</span></div>');
    panel.push('<div class="small" style="margin:6px 0 4px"><b>Đề full exam</b> (' + fullExams.length + ')</div>');
    panel.push('<div class="examcards">' + fullExams.map((e) => examCardHtml(e, hist)).join('') + '</div>');
    if (chExams.length) {
      panel.push('<div class="small" style="margin:14px 0 4px"><b>Đề theo chương</b> (' + chExams.length + ')</div>');
      panel.push('<div class="examcards">' + chExams.map((e) => examCardHtml(e, hist)).join('') + '</div>');
    }
  } else if (ui.mode === 'chapter' || ui.mode === 'practice') {
    panel.push(hint);
    panel.push('<div class="chkgrid">' + chs.map((c) =>
      '<label class="chk"><input type="checkbox" data-ch="' + c.ch + '"' + (ui.chapters.indexOf(c.ch) >= 0 ? ' checked' : '') + '>' +
        '<span>' + esc(c.label) + ' <span class="tiny">(' + c.count + ')</span></span></label>').join('') + '</div>');
    panel.push('<div class="tiny">Không chọn chương nào = lấy toàn bộ ngân hàng.</div>');
    panel.push('<div class="formgrid three" style="margin-top:10px">' +
      selectField('ex-count2', 'Số câu', [['all', 'Tất cả câu phù hợp'], [10, '10 câu'], [20, '20 câu'], [30, '30 câu'], [40, '40 câu']], ui.count || 20) +
      '<div class="field"><label>Trộn thứ tự câu</label><select data-ui="shuffle">' +
        '<option value="1"' + (ui.shuffle ? ' selected' : '') + '>Có</option>' +
        '<option value="0"' + (ui.shuffle ? '' : ' selected') + '>Không</option></select></div>' +
      '</div>');
  } else if (ui.mode === 'wrong') {
    panel.push(hint);
    panel.push('<div class="gaugewrap">' +
      '<div class="goalring">' + ring(96, 9, STATS.openMistakes ? 100 : 0, 'var(--amber)') +
        '<div class="val"><b>' + STATS.openMistakes + '</b><span>câu lỗi</span></div></div>' +
      '<div class="small" style="flex:1 1 200px">' +
        (STATS.openMistakes ? 'Hệ thống lấy các câu bạn từng trả lời sai và chưa đánh dấu khắc phục.'
          : 'Chưa có câu lỗi nào. Hãy làm một bài thi thử trước.') +
      '</div></div>');
  } else if (ui.mode === 'due') {
    const until = reviewUntil();
    const custom = until !== Core.today();
    const pool = reviewQueueItems();
    const picked = reviewSelectedIds();
    panel.push(hint);
    panel.push('<div class="gaugewrap">' +
      '<div class="goalring">' + ring(96, 9, picked.length ? 100 : 0, 'var(--blue)') +
        '<div class="val"><b>' + picked.length + '</b><span>câu sẽ ôn</span></div></div>' +
      '<div class="small" style="flex:1 1 200px">' +
        (picked.length
          ? 'Ôn đúng hạn giúp ghi nhớ lâu hơn. Trả lời đúng sẽ giãn lịch ôn ra. Tuỳ chọn hiện tại lấy ' +
            picked.length + '/' + pool.length + ' câu' + (custom ? ' tính tới ' + esc(Core.fmtDate(until)) : '.')
          : 'Không có câu nào đến hạn' + (custom ? ' tính tới ' + esc(Core.fmtDate(until)) : ' hôm nay') +
            '. Quay lại sau, chọn ngày xa hơn hoặc luyện đề mới.') +
      '</div></div>');
    panel.push(reviewOptionsFields('ex-rv-'));
  }

  $('examModePanel').innerHTML = panel.join('');

  const built = Core.buildExam(examOptsForMode());
  const n = built.qids.length || 0;
  $('examPoolInfo').textContent = n + ' câu khả dụng';
  $('startExamBtn').disabled = !n;
  $('examStartHint').textContent = n
    ? (ui.mode === 'exam' ? 'Có giới hạn thời gian' : 'Không giới hạn thời gian')
    : (built.error || '');
}

function examOptsForMode() {
  const ui = S.ui;
  const wrongIds = Object.keys(S.mistakes || {}).filter((qid) => !S.mistakes[qid].fixed && QIDX[qid]);
  const limited = ui.mode === 'exam' || ui.mode === 'chapter' || ui.mode === 'practice';
  return {
    mode: ui.mode,
    chapters: ui.mode === 'chapter' || ui.mode === 'practice' ? (ui.chapters || []) : [],
    examId: ui.examId,
    count: ui.mode === 'due'
      ? reviewLimit()
      : (limited ? (ui.mode === 'exam' ? (ui.examCount || 40) : (ui.count || 20)) : 0),
    shuffleQ: ui.shuffle !== false,
    wrongIds: wrongIds,
    dueIds: reviewPoolIds(),
    questions: ALL,
    exams: BANK.exams
  };
}

/* ══════════════════ RUNNER ══════════════════ */
let LAST_RESULT = null;

function startExam() {
  const built = Core.buildExam(examOptsForMode());
  if (!built.qids.length) { toast(built.error || 'Không có câu hỏi phù hợp'); return; }

  const ui = S.ui;
  const isExam = ui.mode === 'exam' || ui.mode === 'examset';
  let minutes = 0;
  if (ui.mode === 'exam') {
    const el = $('ex-minutes');
    const v = el && el.value !== '' ? Number(el.value) : NaN;
    minutes = Number.isFinite(v) && v >= 0 ? v : (Number(S.settings.examMinutes) || 60);
  } else if (ui.mode === 'examset') {
    minutes = Math.ceil(built.qids.length * 1.5);
  }

  const examTitle = (BANK.exams.find((e) => e.id === ui.examId) || {}).title;
  const dueUntil = reviewUntil();
  const labels = {
    exam: 'Thi thử · ' + built.qids.length + ' câu',
    examset: examTitle || 'Đề gốc',
    chapter: 'Luyện theo chương',
    practice: 'Luyện tập',
    wrong: 'Câu từng sai',
    due: 'Ôn đến hạn · ' + built.qids.length + ' câu' + (dueUntil !== Core.today() ? ' · tới ' + Core.fmtDate(dueUntil) : '')
  };

  LAST_RESULT = null;
  S.session = {
    id: 's' + Date.now().toString(36),
    mode: ui.mode,
    label: labels[ui.mode] || 'Luyện tập',
    examId: ui.mode === 'examset' ? ui.examId : null,
    qids: built.qids.slice(),
    answers: {},
    flags: {},
    index: 0,
    startedAt: Date.now(),
    elapsedSec: 0,
    limitSec: minutes > 0 ? Math.round(minutes * 60) : 0,
    counted: {},
    instant: !isExam && S.settings.instantFeedback !== false
  };
  saveNow();
  go('exam');
}

function stopTimerLoop() {
  if (timerId) { clearInterval(timerId); timerId = null; }
}

function startTimerLoop() {
  stopTimerLoop();
  timerId = setInterval(() => {
    const s = S.session;
    if (!s) { stopTimerLoop(); return; }
    s.elapsedSec = (s.elapsedSec || 0) + 1;
    updateTimerLabel();
    if (s.limitSec && s.elapsedSec >= s.limitSec) {
      stopTimerLoop();
      toast('Hết giờ — bài được nộp tự động');
      submitExam(true);
      return;
    }
    if (s.elapsedSec % 10 === 0) saveNow();
  }, 1000);
}

function timerText(s) {
  if (s.limitSec) return Core.fmtDuration(Math.max(0, s.limitSec - s.elapsedSec));
  return Core.fmtDuration(s.elapsedSec || 0);
}

function updateTimerLabel() {
  const el = $('runnerTimer');
  const s = S.session;
  if (!el || !s) return;
  el.textContent = (s.limitSec ? '⏳ ' : '⏱ ') + timerText(s);
  let cls = 'timer';
  if (s.limitSec) {
    const left = s.limitSec - s.elapsedSec;
    if (left <= 60) cls += ' crit';
    else if (left <= 300) cls += ' warn';
  }
  el.className = cls;
}

function runnerHtml() {
  const s = S.session;
  if (!s) return '';
  const q = qOf(s.qids[s.index]);
  if (!q) {
    return '<div class="empty">Câu hỏi này không còn trong ngân hàng. ' +
      '<button class="sm" data-act="quit">Thoát bài</button></div>';
  }

  const total = s.qids.length;
  const multi = Core.isMulti(q);
  const need = Core.requiredCount(q);
  const correctIdx = Core.correctSet(q);
  const pickedOf = (raw) => Core.chosenSet(raw);
  const answered = answeredCount(s.qids, s.answers);
  const chosenRaw = Object.prototype.hasOwnProperty.call(s.answers, q.id) ? s.answers[q.id] : null;
  const chosenList = pickedOf(chosenRaw);
  const isPicked = (i) => chosenList.indexOf(i) >= 0;
  const complete = Core.isComplete(q, chosenRaw);
  const revealed = s.instant && complete;
  const flag = !!s.flags[q.id];

  const grid = s.qids.map((qid, i) => {
    const raw = Object.prototype.hasOwnProperty.call(s.answers, qid) ? s.answers[qid] : null;
    const qq = qOf(qid);
    const done = Core.isComplete(qq, raw);
    const cls = [];
    if (s.instant && done && qq) cls.push(Core.isCorrect(qq, raw) ? 'right' : 'wrong');
    else if (done) cls.push('done');
    if (s.flags[qid]) cls.push('flag');
    if (i === s.index) cls.push('cur');
    return '<button class="' + cls.join(' ') + '" data-act="jump" data-i="' + i + '" title="Câu ' + (i + 1) + '">' + (i + 1) + '</button>';
  }).join('');

  const choices = q.options.map((opt, i) => {
    const cls = ['choice'];
    if (multi) cls.push('multi');
    if (isPicked(i)) cls.push('selected');
    if (revealed) {
      if (correctIdx.indexOf(i) >= 0) cls.push('correct');
      else if (isPicked(i)) cls.push('incorrect');
      else cls.push('dim');
      cls.push('locked');
    }
    return '<div class="' + cls.join(' ') + '" data-act="choose" data-i="' + i + '" role="button" tabindex="0" aria-pressed="' + (isPicked(i) ? 'true' : 'false') + '">' +
      '<span class="key">' + String.fromCharCode(65 + i) + '</span>' +
      '<span class="opt-text">' + withImages(opt) + '</span></div>';
  }).join('');

  let feedback = '';
  if (revealed) {
    const ok = Core.isCorrect(q, chosenRaw);
    const letters = correctIdx.map((i) => String.fromCharCode(65 + i)).join(', ');
    const answerText = correctIdx.map((i) => esc(plain(q.options[i]))).join(' · ');
    feedback = '<div class="feedback ' + (ok ? 'ok' : 'no') + '">' +
      '<b>' + (ok ? '✔ Chính xác!' : '✖ Chưa đúng') + '</b> — đáp án đúng: <b>' +
      letters + '. ' + answerText + '</b>' +
      '<div class="why">' + (q.explanation ? withImages(q.explanation) : '<span class="small">Câu này chưa có lời giải trong file gốc.</span>') + '</div>' +
      '</div>';
  }

  return '<div class="runner">' +
    '<div class="runner-bar">' +
      '<span class="pill">' + esc(s.label) + '</span>' +
      '<span class="counter">Câu <b>' + (s.index + 1) + '</b>/' + total + ' · đã trả lời ' + answered + '</span>' +
      '<span class="spacer"></span>' +
      '<span class="timer" id="runnerTimer">' + (s.limitSec ? '⏳ ' : '⏱ ') + timerText(s) + '</span>' +
      '<button class="' + (flag ? 'secondary' : 'ghost') + ' sm" data-act="flag" title="Đánh dấu câu (F)">⚑ ' + (flag ? 'Bỏ đánh dấu' : 'Đánh dấu') + '</button>' +
      '<button class="ghost sm" data-act="quit">Thoát</button>' +
    '</div>' +
    '<div class="qprogress"><span style="width:' + (((s.index + 1) / total) * 100).toFixed(1) + '%"></span></div>' +
    '<div class="qwrap">' +
      '<div class="qmeta">' +
        '<span class="pill ' + (q.chapter ? '' : 'muted') + '">' + esc(q.chapter ? chName(q.chapter) : 'Chưa rõ chương') + '</span>' +
        (multi ? '<span class="pill amber">Chọn ' + need + ' đáp án</span>' : '') +
        (q.custom ? '<span class="pill amber">Tự thêm</span>' : '') +
        '<span class="small">' + (s.instant ? 'Luyện tập — hiện đáp án ngay' : 'Chế độ thi — nộp bài mới chấm') + '</span>' +
      '</div>' +
      '<div class="qtext">' + withImages(q.text) + '</div>' +
      '<div class="choices">' + choices + '</div>' +
      feedback +
      '<div class="qnav">' +
        '<button class="secondary sm" data-act="prev"' + (s.index === 0 ? ' disabled' : '') + '>← Câu trước</button>' +
        '<button class="ghost sm" data-act="clear"' + (chosenList.length === 0 || revealed ? ' disabled' : '') + '>Xoá chọn</button>' +
        '<span class="push">' +
          (s.index < total - 1 ? '<button data-act="next">Câu tiếp →</button>' : '') +
          '<button class="' + (s.index === total - 1 ? 'success' : 'secondary sm') + '" data-act="submit">Nộp bài ✓</button>' +
        '</span>' +
      '</div>' +
      '<div class="tiny" style="margin-top:10px">Phím tắt: <span class="kbd">1</span>–<span class="kbd">5</span> / <span class="kbd">A</span>–<span class="kbd">E</span> chọn (câu ' + need + ' đáp án: bấm để chọn/bỏ chọn) · ' +
        '<span class="kbd">←</span><span class="kbd">→</span> chuyển câu · <span class="kbd">F</span> đánh dấu · <span class="kbd">Ctrl</span>+<span class="kbd">Enter</span> nộp bài</div>' +
    '</div>' +
    '<div class="card" style="margin-top:12px">' +
      '<div class="card-head" style="margin-bottom:8px"><h2>Bảng câu hỏi</h2>' +
        '<span class="tiny">' + answered + '/' + total + ' đã trả lời · ' + Object.keys(s.flags).length + ' đánh dấu</span></div>' +
      '<div class="qgrid">' + grid + '</div>' +
    '</div>' +
  '</div>';
}

/* ── ghi nhận trả lời: cập nhật tiến độ + sổ lỗi + lịch ôn NGAY ── */
function recordAnswer(q, chosen) {
  const s = S.session;
  if (!s) return;
  if (s.counted[q.id]) return;   // chỉ tính lần trả lời đầu tiên
  s.counted[q.id] = true;

  const ok = Core.isCorrect(q, chosen);
  const dev = deviceId();
  const p = S.progress[q.id] || { seen: 0, correct: 0, box: 0, due: Core.today(), lastSeen: '' };
  Core.bumpProgress(p, dev, ok);          // đếm theo thiết bị, tổng = Σ các máy
  p.lastSeen = Core.today();
  const nb = Core.nextBox(p.box || 0, ok);
  p.box = nb.box;
  p.due = nb.due;
  S.progress[q.id] = p;

  const d = Core.today();
  if (!S.daily[d]) S.daily[d] = { answered: 0, correct: 0, minutes: 0 };
  Core.bumpDaily(S.daily[d], dev, { answered: 1, correct: ok ? 1 : 0 });

  if (!ok) {
    const m = S.mistakes[q.id] || { count: 0, reason: '', fixed: false };
    Core.bumpMistake(m, dev, d);          // count = Σ by, mở lại lỗi
    S.mistakes[q.id] = m;
  } else if (S.mistakes[q.id] && (s.mode === 'due' || s.mode === 'wrong')) {
    S.mistakes[q.id].fixed = true;
    S.mistakes[q.id].fixedAt = new Date().toISOString();
  }
  save();
}

function rerenderRunner() {
  if (!S.session) return;
  $('examRunner').innerHTML = runnerHtml();
  updateTimerLabel();
}

function chooseAnswer(i) {
  const s = S.session;
  if (!s) return;
  const q = qOf(s.qids[s.index]);
  if (!q) return;

  /* câu nhiều đáp án: bấm để chọn / bỏ chọn, chốt khi đã chọn đủ */
  if (Core.isMulti(q)) {
    const need = Core.requiredCount(q);
    const cur = Core.chosenSet(s.answers[q.id]);
    if (s.instant && Core.isComplete(q, cur)) return;        // luyện tập: đã chốt đáp án
    const pos = cur.indexOf(i);
    if (pos >= 0) cur.splice(pos, 1);
    else if (cur.length < need) cur.push(i);
    else { toast('Câu này chỉ chọn ' + need + ' đáp án — bỏ chọn một đáp án trước'); return; }
    if (cur.length) s.answers[q.id] = cur.slice().sort((a, b) => a - b);
    else delete s.answers[q.id];
    if (Core.isComplete(q, cur)) recordAnswer(q, cur);       // chỉ tính khi chọn đủ
    saveNow();
    rerenderRunner();
    return;
  }

  if (s.instant && Object.prototype.hasOwnProperty.call(s.answers, q.id)) return; // luyện tập: chốt đáp án
  s.answers[q.id] = i;
  recordAnswer(q, i);
  saveNow();
  rerenderRunner();
}

function clearAnswer() {
  const s = S.session;
  if (!s) return;
  const q = qOf(s.qids[s.index]);
  if (!q || s.instant) return;
  delete s.answers[q.id];
  saveNow();
  rerenderRunner();
}

function gotoQuestion(i) {
  const s = S.session;
  if (!s) return;
  s.index = Math.max(0, Math.min(s.qids.length - 1, i));
  saveNow();
  rerenderRunner();
}

function toggleFlag() {
  const s = S.session;
  if (!s) return;
  const qid = s.qids[s.index];
  if (s.flags[qid]) delete s.flags[qid]; else s.flags[qid] = 1;
  saveNow();
  rerenderRunner();
}

function quitExam() {
  const s = S.session;
  if (!s) return;
  if (!confirm('Thoát bài? Các câu đã trả lời vẫn được tính vào tiến độ, nhưng bài này không được lưu thành một lượt thi.')) return;
  stopTimerLoop();
  S.session = null;
  LAST_RESULT = null;
  saveNow();
  renderExam();
  renderResumeBanner();
  renderBadges();
  toast('Đã thoát bài');
}

function resumeSession() {
  if (!S.session) return;
  go('exam');
  toast('Tiếp tục bài đang làm');
}

function discardSession() {
  if (!S.session) return;
  if (!confirm('Bỏ bài đang làm? Các câu đã trả lời vẫn được tính vào tiến độ.')) return;
  stopTimerLoop();
  S.session = null;
  saveNow();
  renderResumeBanner();
  renderBadges();
  toast('Đã bỏ bài đang làm');
}

/* ══════════════════ NỘP BÀI & KẾT QUẢ ══════════════════ */
function submitExam(auto) {
  const s = S.session;
  if (!s) return;
  const questions = s.qids.map(qOf).filter(Boolean);
  if (!questions.length) { S.session = null; saveNow(); renderExam(); return; }

  const answered = answeredCount(s.qids, s.answers);
  if (!auto && answered < questions.length) {
    if (!confirm('Nộp bài? Bạn còn ' + (questions.length - answered) + ' câu chưa trả lời (sẽ tính là sai).')) return;
  }

  stopTimerLoop();
  const res = Core.scoreExam(questions, s.answers, S.settings.passMark);
  const d = Core.today();

  if (!S.daily[d]) S.daily[d] = { answered: 0, correct: 0, minutes: 0 };
  Core.bumpDaily(S.daily[d], deviceId(), { minutes: Math.max(1, Math.round((s.elapsedSec || 0) / 60)) });

  const attempt = {
    id: 'a' + Date.now().toString(36),
    at: new Date().toISOString(),
    date: d,
    mode: s.mode,
    label: s.label,
    examId: s.mode === 'examset' ? (s.examId || S.ui.examId) : null,
    total: res.total,
    correct: res.correct,
    percent: res.percent,
    passed: res.passed,
    durationSec: s.elapsedSec || 0,
    perQ: res.perQ
  };
  S.attempts.push(attempt);
  if (S.attempts.length > 500) S.attempts = S.attempts.slice(-500);

  res.perQ.forEach((pr) => {
    if (pr.ok) return;
    const m = S.mistakes[pr.qid] || { count: 0, reason: '', fixed: false };
    if (!m.count) { m.count = 1; m.lastWrong = d; }
    m.fixed = false;
    S.mistakes[pr.qid] = m;
  });

  LAST_RESULT = {
    attempt: attempt,
    res: res,
    questions: questions,
    answers: Object.assign({}, s.answers),
    flags: Object.assign({}, s.flags),
    auto: !!auto
  };
  S.session = null;
  S.ui.resultFilter = 'all';
  saveNow();
  rotateSnapshot(true);
  queueSync(1500);
  renderExam();
  renderResumeBanner();
  renderBadges();
  toast(auto ? 'Hết giờ — đã nộp bài tự động' : 'Đã lưu kết quả bài làm');
}

function resultHtml(R) {
  if (!R) return '';
  const a = R.attempt;
  const filter = S.ui.resultFilter || 'all';
  const passMark = S.settings.passMark;

  const items = R.res.perQ.map((pr, i) => ({ pr: pr, q: QIDX[pr.qid] || R.questions[i], idx: i })).filter((x) => x.q);

  const counts = {
    all: items.length,
    wrong: items.filter((x) => !x.pr.ok).length,
    right: items.filter((x) => x.pr.ok).length,
    blank: items.filter((x) => Core.isEmptyChosen(x.pr.chosen)).length,
    flag: items.filter((x) => R.flags[x.q.id]).length
  };

  const shown = items.filter((x) => {
    if (filter === 'wrong') return !x.pr.ok;
    if (filter === 'right') return x.pr.ok;
    if (filter === 'blank') return Core.isEmptyChosen(x.pr.chosen);
    if (filter === 'flag') return !!R.flags[x.q.id];
    return true;
  });

  const list = shown.length ? shown.map((x) => {
    const q = x.q;
    const chosen = x.pr.chosen;
    const correctIdx = Core.correctSet(q);
    const pickedIdx = Core.chosenSet(chosen);
    const multiQ = Core.isMulti(q);
    const opts = q.options.map((opt, i) => {
      let cls = 'choice';
      if (multiQ) cls += ' multi';
      if (correctIdx.indexOf(i) >= 0) cls += ' correct';
      else if (pickedIdx.indexOf(i) >= 0) cls += ' incorrect';
      else cls += ' dim';
      return '<div class="' + cls + '"><span class="key">' + String.fromCharCode(65 + i) + '</span>' +
        '<span class="opt-text">' + withImages(opt) + '</span></div>';
    }).join('');
    return '<div class="listitem ' + (x.pr.ok ? 'correct' : 'wrong') + '">' +
      '<div class="card-head" style="margin-bottom:6px">' +
        '<span class="pill ' + (x.pr.ok ? 'green' : 'red') + '">' +
          (x.pr.ok ? 'Đúng' : Core.isEmptyChosen(chosen) ? 'Bỏ trống' : 'Sai') + '</span>' +
        '<span class="tiny">Câu ' + (x.idx + 1) + (q.chapter ? ' · ' + esc(chName(q.chapter)) : '') +
          (multiQ ? ' · chọn ' + Core.requiredCount(q) + ' đáp án (bạn chọn ' + pickedIdx.length + ')' : '') +
          (R.flags[q.id] ? ' · ⚑ đã đánh dấu' : '') + '</span>' +
      '</div>' +
      '<h3>' + withImages(q.text) + '</h3>' +
      '<div class="choices" style="margin:10px 0 6px">' + opts + '</div>' +
      '<div class="explain" style="margin-top:8px">' + (q.explanation
        ? '<b>Lời giải:</b> ' + withImages(q.explanation)
        : '<span class="tiny">Câu này chưa có lời giải trong file gốc.</span>') + '</div>' +
      '<div class="actions"><button class="secondary sm" data-act="open-mistake" data-qid="' + esc(q.id) + '">Xem trong sổ lỗi</button></div>' +
    '</div>';
  }).join('') : '<div class="empty">Không có câu nào trong nhóm này.</div>';

  const filterBtn = (key, label) =>
    '<button class="' + (filter === key ? '' : 'secondary') + ' sm" data-act="result-filter" data-f="' + key + '">' +
      label + ' (' + counts[key] + ')</button>';

  return '<div class="runner">' +
    '<div class="qwrap">' +
      '<div class="resulthead">' +
        '<div class="resultscore ' + (a.percent >= passMark ? 'pass' : 'fail') + '">' + pct(a.percent) + '</div>' +
        '<div class="resultmeta">' + (a.passed ? '✔ Đạt mốc ' : '✖ Chưa đạt mốc ') + passMark + '% · ' +
          a.correct + '/' + a.total + ' câu đúng · ' + Core.fmtDuration(a.durationSec) + ' · ' + esc(a.label) + '</div>' +
        (R.auto ? '<div class="notice" style="margin-top:10px">Bài được nộp tự động vì hết thời gian.</div>' : '') +
      '</div>' +
      '<div class="qprogress" style="margin-top:14px"><span style="width:' + a.percent.toFixed(1) + '%"></span></div>' +
      '<div class="actions" style="margin-top:14px;justify-content:center">' +
        '<button data-act="restart-mode">Làm bài mới</button>' +
        '<button class="secondary" data-act="practice-wrong">Luyện các câu sai</button>' +
        '<button class="secondary" data-act="go" data-view="progress">Xem tiến độ</button>' +
      '</div>' +
    '</div>' +
    '<div class="card" style="margin-top:14px">' +
      '<div class="card-head"><h2>Phân tích đáp án</h2>' +
        '<span class="tiny">Ngày ' + esc(Core.fmtDate(a.date)) + '</span></div>' +
      '<div class="filterbar">' +
        filterBtn('all', 'Tất cả') + filterBtn('wrong', 'Sai') + filterBtn('right', 'Đúng') +
        filterBtn('blank', 'Bỏ trống') + filterBtn('flag', 'Đánh dấu') +
      '</div>' +
      list +
    '</div>' +
  '</div>';
}

/* ══════════════════ NGÂN HÀNG ══════════════════ */
let bankShown = 30;

function fillBankSelects() {
  const chSel = $('bankChapter');
  if (chSel && !chSel.options.length) {
    chSel.innerHTML = '<option value="all">Tất cả chương</option>' +
      chaptersWithCounts().map((c) => '<option value="' + c.ch + '">' + esc(c.label) + ' (' + c.count + ')</option>').join('');
  }
  const exSel = $('bankExam');
  if (exSel && !exSel.options.length) {
    exSel.innerHTML = '<option value="all">Tất cả bộ đề</option>' +
      BANK.exams.map((e) => '<option value="' + esc(e.id) + '">' + esc(e.title) + ' (' + e.qids.length + ')</option>').join('');
  }
  const f = S.ui.bankFilter || { q: '', ch: 'all', exam: 'all' };
  if (chSel && document.activeElement !== chSel) chSel.value = f.ch || 'all';
  if (exSel && document.activeElement !== exSel) exSel.value = f.exam || 'all';
  const s = $('bankSearch');
  if (s && document.activeElement !== s) s.value = f.q || '';
}

function bankFilters() {
  const f = S.ui.bankFilter || {};
  const q = String(f.q || '').toLowerCase().trim();
  const ch = f.ch || 'all';
  const ex = f.exam || 'all';
  return ALL.filter((x) => {
    if (ch !== 'all' && String(x.chapter || 0) !== String(ch)) return false;
    if (ex !== 'all' && (x.exams || []).indexOf(ex) < 0) return false;
    if (q) {
      const hay = (x.text + ' ' + x.options.join(' ') + ' ' + (x.explanation || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}

function renderBank() {
  fillBankSelects();
  const list = bankFilters();
  $('bankCount').textContent = list.length + ' / ' + ALL.length + ' câu';

  if (!list.length) {
    $('bankList').innerHTML = '<div class="empty">Không có câu hỏi nào khớp bộ lọc.</div>';
    return;
  }

  const shown = list.slice(0, bankShown);
  $('bankList').innerHTML = shown.map((q) => {
    const p = S.progress[q.id];
    const acc = p && p.seen ? Math.round((p.correct / p.seen) * 100) + '%' : '—';
    const correctIdx = Core.correctSet(q);
    return '<div class="listitem">' +
      '<div class="card-head" style="margin-bottom:6px">' +
        '<span class="pill ' + (q.chapter ? '' : 'muted') + '">' + esc(q.chapter ? chName(q.chapter) : 'Chưa rõ chương') + '</span>' +
        (Core.isMulti(q) ? '<span class="pill amber">' + Core.requiredCount(q) + ' đáp án</span>' : '') +
        '<span class="tiny">' + (p && p.seen ? 'Đã làm ' + p.seen + ' lần · đúng ' + acc : 'Chưa làm') +
          (q.custom ? ' · câu tự thêm' : '') + '</span>' +
      '</div>' +
      '<h3>' + withImages(q.text) + '</h3>' +
      '<div class="small">' + q.options.map((o, i) =>
        '<div style="' + (correctIdx.indexOf(i) >= 0 ? 'color:var(--green);font-weight:650' : '') + '">' +
          String.fromCharCode(65 + i) + '. ' + withImages(o) + (correctIdx.indexOf(i) >= 0 ? ' ✓' : '') + '</div>').join('') + '</div>' +
      (q.explanation ? '<div class="explain" style="margin-top:8px"><b>Lời giải:</b> ' + withImages(q.explanation) + '</div>' : '') +
      '<div class="actions">' +
        (q.custom
          ? '<button class="danger sm" data-act="del-custom" data-qid="' + esc(q.id) + '">Xoá câu này</button>'
          : '<button class="danger sm" data-act="hide-bank" data-qid="' + esc(q.id) + '">Ẩn khỏi ngân hàng</button>') +
      '</div>' +
    '</div>';
  }).join('') +
  (list.length > shown.length
    ? '<div class="center" style="margin-top:12px"><button class="secondary sm" data-act="bank-more">' +
      'Xem thêm ' + Math.min(30, list.length - shown.length) + ' câu (' + (list.length - shown.length) + ' còn lại)</button></div>'
    : '');
}

function addQuestionBoxHtml() {
  const chs = chaptersWithCounts();
  return '<div class="card" style="margin-top:10px;background:color-mix(in srgb, var(--bg) 55%, var(--card))">' +
    '<div class="field"><label>Nội dung câu hỏi</label><textarea id="qText" placeholder="Nhập câu hỏi…"></textarea></div>' +
    '<div class="formgrid">' +
      '<div class="field"><label>Chương</label><select id="qChapter">' +
        chs.filter((c) => c.ch).map((c) => '<option value="' + c.ch + '">' + esc(c.label) + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label>Đáp án đúng</label><select id="qAnswer">' +
        '<option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></div>' +
    '</div>' +
    '<div class="field"><label>Các phương án (mỗi dòng một đáp án)</label>' +
      '<textarea id="qOptions" placeholder="A. …&#10;B. …&#10;C. …&#10;D. …"></textarea></div>' +
    '<div class="field"><label>Lời giải / kiến thức cần nhớ</label>' +
      '<textarea id="qExplain" placeholder="Vì sao đáp án đúng? Các đáp án khác sai ở đâu?"></textarea></div>' +
    '<div class="actions"><button class="sm" data-act="save-question">Lưu câu hỏi</button>' +
      '<button class="secondary sm" data-act="toggle-add-question">Đóng</button></div>' +
  '</div>';
}

/* ══════════════════ LUYỆN NHANH (dùng cho nút hành động) ══════════════════ */
function startQuick(qids, label, opts) {
  opts = opts || {};
  if (!qids.length) { toast('Không có câu hỏi nào phù hợp'); return; }
  LAST_RESULT = null;
  S.session = {
    id: 's' + Date.now().toString(36),
    mode: opts.mode || 'practice',
    label: label,
    qids: qids.slice(),
    answers: {},
    flags: {},
    index: 0,
    startedAt: Date.now(),
    elapsedSec: 0,
    limitSec: opts.limitSec || 0,
    counted: {},
    instant: opts.instant !== undefined ? opts.instant : true
  };
  saveNow();
  go('exam');
}

/* ══════════════════ SỔ LỖI SAI ══════════════════ */
function mistakeEntries() {
  return Object.keys(S.mistakes || {})
    .filter((qid) => !S.mistakes[qid].deleted)
    .map((qid) => {
    const m = S.mistakes[qid];
    return { qid: qid, q: qOf(qid), count: m.count || 1, reason: m.reason || '', fixed: !!m.fixed, lastWrong: m.lastWrong || '' };
  }).sort((a, b) => String(b.lastWrong).localeCompare(String(a.lastWrong)));
}

/* danh sách đầy đủ phương án A/B/C/D — tô xanh đáp án đúng, làm mờ phương án khác */
function mistakeChoicesHtml(q) {
  const correctIdx = Core.correctSet(q);
  const multiQ = Core.isMulti(q);
  return q.options.map((opt, i) => {
    let cls = 'choice locked' + (multiQ ? ' multi' : '');
    cls += correctIdx.indexOf(i) >= 0 ? ' correct' : ' dim';
    return '<div class="' + cls + '"><span class="key">' + String.fromCharCode(65 + i) + '</span>' +
      '<span class="opt-text">' + withImages(opt) + '</span></div>';
  }).join('');
}

function renderMistakes() {
  const all = mistakeEntries();
  const open = all.filter((x) => !x.fixed);
  const filter = S.ui.mistakeFilter || 'open';
  const list = all.filter((x) => (filter === 'all' ? true : filter === 'fixed' ? x.fixed : !x.fixed));

  $('mistakeCount').textContent = open.length + ' câu chưa khắc phục';

  if (!list.length) {
    $('mistakeList').innerHTML = '<div class="empty">' +
      (all.length ? 'Không có câu nào trong nhóm này.' : 'Chưa có lỗi sai nào. Sau khi nộp bài, câu sai sẽ tự xuất hiện ở đây.') +
      '</div>';
    return;
  }

  $('mistakeList').innerHTML = list.map((x) => {
    const q = x.q;
    const p = S.progress[x.qid];
    const chosenTxt = q && p && p.lastSeen ? '' : '';
    return '<div class="listitem ' + (x.fixed ? 'correct' : 'wrong') + '">' +
      '<div class="card-head" style="margin-bottom:6px">' +
        '<span class="pill ' + (x.fixed ? 'green' : 'red') + '">' + (x.fixed ? 'Đã khắc phục' : 'Sai ' + x.count + ' lần') + '</span>' +
        '<span class="tiny">' + (q && q.chapter ? esc(chName(q.chapter)) : 'Chưa rõ chương') +
          (x.lastWrong ? ' · sai gần nhất ' + esc(Core.fmtDate(x.lastWrong)) : '') + '</span>' +
      '</div>' +
      (q
        ? '<h3>' + withImages(q.text) + '</h3>' +
          '<div class="small">Đáp án đúng' + (Core.isMulti(q) ? ' (chọn ' + Core.requiredCount(q) + ')' : '') +
            ': <b style="color:var(--green)">' +
            Core.correctSet(q).map((i) => String.fromCharCode(65 + i)).join(', ') +
            '</b></div>' +
          '<div class="choices" style="margin:10px 0 6px">' + mistakeChoicesHtml(q) + '</div>' +
          (q.explanation ? '<div class="explain" style="margin-top:8px"><b>Lời giải:</b> ' + withImages(q.explanation) + '</div>' : '')
        : '<h3>Câu hỏi không còn trong ngân hàng</h3>' + chosenTxt) +
      '<div class="field" style="margin-top:10px"><label>Nguyên nhân / quy tắc cần nhớ</label>' +
        '<textarea data-act="reason" data-qid="' + esc(x.qid) + '" placeholder="Ví dụ: nhầm điều kiện biên, đọc thiếu chữ NOT…">' + esc(x.reason) + '</textarea></div>' +
      '<div class="actions">' +
        '<button class="' + (x.fixed ? 'secondary' : 'success') + ' sm" data-act="toggle-fixed" data-qid="' + esc(x.qid) + '">' +
          (x.fixed ? 'Mở lại lỗi' : 'Đánh dấu đã khắc phục') + '</button>' +
        (q ? '<button class="secondary sm" data-act="practice-one" data-qid="' + esc(x.qid) + '">Luyện lại câu này</button>' : '') +
        '<button class="danger sm" data-act="del-mistake" data-qid="' + esc(x.qid) + '">Xoá khỏi sổ</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

/* ══════════════════ ÔN TẬP CÁCH QUÃNG ══════════════════ */
/* tuỳ chọn ôn tập: số câu cần ôn + ngày muốn ôn (mọi câu đến hạn tính tới ngày đó) */
function reviewUntil() {
  const u = S.ui.review && S.ui.review.until;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(u || '')) ? u : Core.today();
}

function reviewLimit() {
  const c = S.ui.review && S.ui.review.count;
  return !c || c === 'all' ? 0 : (Number(c) || 0);
}

function reviewQueueItems() {
  return Core.reviewQueue(S.progress, reviewUntil()).filter((x) => QIDX[x.qid]);
}

function reviewPoolIds() {
  return reviewQueueItems().map((x) => x.qid);
}

function reviewSelectedIds() {
  const ids = reviewPoolIds();
  const n = reviewLimit();
  return n ? ids.slice(0, n) : ids;
}

/* khối chọn số câu + ngày ôn (dùng chung cho trang Ôn tập và chế độ "Đến hạn ôn") */
function reviewOptionsFields(prefix) {
  const p = prefix || 'rv-';
  const today = Core.today();
  const until = reviewUntil();
  const chip = (days, text) => {
    const d = Core.addDays(today, days);
    return '<button class="' + (d === until ? '' : 'secondary ') + 'sm" data-act="review-until" data-days="' + days + '">' + text + '</button>';
  };
  return '<div class="formgrid three">' +
    selectField(p + 'count', 'Số câu', [['all', 'Tất cả câu đến hạn'], [10, '10 câu'], [20, '20 câu'], [30, '30 câu'], [50, '50 câu']], S.ui.review.count || 'all') +
    '<div class="field"><label for="' + p + 'until">Ôn câu đến hạn tính tới ngày</label>' +
      '<input type="date" id="' + p + 'until" data-ui="' + p + 'until" value="' + esc(until) + '"></div>' +
    '<div class="field"><label>Chọn nhanh ngày</label><div class="actions">' +
      chip(0, 'Hôm nay') + chip(3, '+3 ngày') + chip(7, '+7 ngày') + '</div></div>' +
    '</div>' +
    '<div class="tiny">Chọn hôm nay để ôn đúng lịch; chọn ngày sau để ôn trước các câu sắp đến hạn. ' +
    'Khi giới hạn số câu, hệ thống ưu tiên câu quá hạn lâu nhất rồi tới hộp thấp nhất.</div>';
}

function renderReviews() {
  const today = Core.today();
  const until = reviewUntil();
  const custom = until !== today;
  const items = reviewQueueItems();
  const selected = reviewSelectedIds();
  const picked = {};
  selected.forEach((qid) => { picked[qid] = true; });
  const soon = Object.keys(S.progress || {})
    .filter((qid) => QIDX[qid] && S.progress[qid].due && S.progress[qid].due > until)
    .map((qid) => ({ qid: qid, due: S.progress[qid].due, box: S.progress[qid].box || 0 }))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 20);

  if ($('reviewControls')) $('reviewControls').innerHTML = reviewOptionsFields();

  $('reviewDueLabel').textContent = selected.length + ' câu sẽ ôn';
  $('reviewDueLabel').className = 'pill ' + (selected.length ? (custom ? 'amber' : 'red') : 'muted');
  if ($('reviewStartHint')) {
    $('reviewStartHint').textContent = selected.length
      ? selected.length + '/' + items.length + ' câu · ' + (custom ? 'tới ' + Core.fmtDate(until) : 'hôm nay ' + Core.fmtDate(today))
      : 'Không có câu nào đến hạn tới ngày này';
  }
  if ($('reviewStartBtn')) $('reviewStartBtn').disabled = !selected.length;

  const dueHtml = items.length ? items.map((x) => {
    const qid = x.qid;
    const q = QIDX[qid];
    const p = S.progress[qid] || {};
    const late = x.due <= today;
    return '<div class="listitem">' +
      '<div class="card-head" style="margin-bottom:6px">' +
        '<span class="pill ' + (late ? 'red' : 'amber') + '">' + (late ? 'Đến hạn ' : 'Ôn trước · ') + esc(Core.fmtDate(x.due)) + '</span>' +
        '<span class="tiny">Hộp ' + ((p.box || 0) + 1) + '/5 · ' + esc(q.chapter ? chName(q.chapter) : 'Chưa rõ chương') +
          (picked[qid] || !selected.length ? '' : ' · ngoài nhóm đã chọn') + '</span>' +
      '</div>' +
      '<h3>' + withImages(q.text) + '</h3>' +
      '<div class="actions"><button class="sm" data-act="practice-one" data-qid="' + esc(qid) + '">Ôn câu này</button></div>' +
    '</div>';
  }).join('') : '<div class="empty">' + (custom
    ? 'Không có câu nào đến hạn tính tới ngày ' + esc(Core.fmtDate(until)) + '.'
    : 'Hôm nay không có câu nào đến hạn. Hãy luyện thêm để tạo lịch ôn mới.') + '</div>';

  $('reviewList').innerHTML = dueHtml +
    (soon.length
      ? '<hr class="hr"><div class="card-head" style="margin-bottom:8px"><h2>Sắp đến hạn</h2>' +
        '<span class="tiny">' + soon.length + ' câu</span></div>' +
        soon.map((s) => {
          const q = QIDX[s.qid];
          return '<div class="row" style="padding:7px 0;border-bottom:1px solid var(--line)">' +
            '<div style="flex:1 1 240px" class="small">' + withImages(truncate(q.text, 110)) + '</div>' +
            '<span class="pill muted nowrap">' + esc(Core.fmtDate(s.due)) + ' · hộp ' + (s.box + 1) + '</span>' +
          '</div>';
        }).join('')
      : '');
}

/* ══════════════════ TIẾN ĐỘ ══════════════════ */
function renderProgress() {
  const st = STATS;
  $('progressStats').innerHTML = [
    statCard('Thời gian luyện', Core.fmtMinutes(st.minutes), 'Tích luỹ từ khi bắt đầu'),
    statCard('Tỷ lệ đúng', st.answered ? pct(st.accuracy) : '—', st.correct + '/' + st.answered + ' lượt câu'),
    statCard('Độ phủ ngân hàng', st.coverage.toFixed(0) + '%', st.totalQuestions + ' câu trong ngân hàng'),
    statCard('Lỗi đang theo dõi', String(st.openMistakes), 'Câu sai chưa khắc phục')
  ].join('');

  $('heatPill').textContent = st.daysStudied + ' ngày có hoạt động';
  $('heatmap').innerHTML = heatmapHtml(S.daily);

  $('progressChart').innerHTML = lineChart(st.series, S.settings.passMark);

  $('hardList').innerHTML = st.hardest.length
    ? st.hardest.map((h) =>
      '<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">' +
        '<div style="flex:1 1 240px" class="small">' + withImages(truncate(h.text, 110)) + '</div>' +
        '<span class="pill red nowrap">' + h.accuracy.toFixed(0) + '% · ' + h.correct + '/' + h.seen + '</span>' +
      '</div>').join('') +
      '<div class="actions" style="margin-top:12px"><button class="sm" data-act="practice-hard">Luyện nhóm câu này</button></div>'
    : '<div class="empty">Chưa có câu nào bị sai lặp lại. Tốt lắm!</div>';

  const rows = S.attempts.slice().reverse();
  $('attemptTable').innerHTML = rows.length ? tableHtml(
    ['Ngày', 'Bài', 'Đúng', 'Điểm', 'Thời gian', ''],
    rows.map((a) => [
      esc(Core.fmtDate(a.date)),
      esc(a.label || a.mode),
      a.correct + '/' + a.total,
      '<b style="color:' + ((a.percent || 0) >= S.settings.passMark ? 'var(--green)' : 'var(--red)') + '">' + pct(a.percent) + '</b>',
      Core.fmtDuration(a.durationSec),
      '<button class="secondary sm" data-act="view-attempt" data-id="' + esc(a.id) + '">Xem</button>'
    ])
  ) : '<div class="empty">Chưa có dữ liệu tiến độ. Hãy hoàn thành một bài luyện.</div>';
}

function viewAttempt(id) {
  const a = S.attempts.find((x) => x.id === id);
  if (!a) { toast('Không tìm thấy lượt làm bài này'); return; }
  const perQ = (a.perQ || []).filter((p) => qOf(p.qid));
  if (!perQ.length) { toast('Lượt làm này không lưu chi tiết từng câu'); return; }
  LAST_RESULT = {
    attempt: a,
    res: { correct: a.correct, total: a.total, percent: a.percent, passed: a.passed, perQ: perQ },
    questions: perQ.map((p) => qOf(p.qid)),
    answers: {},
    flags: {},
    auto: false
  };
  go('exam');
}

/* ══════════════════ CÀI ĐẶT ══════════════════ */
function renderSettings() {
  const SNAP_KEYS = snapKeys();
  renderSyncPanel();
  const s = S.settings;
  if (document.activeElement !== $('setPassMark')) $('setPassMark').value = s.passMark;
  if (document.activeElement !== $('setDailyGoal')) $('setDailyGoal').value = s.dailyGoal;
  if (document.activeElement !== $('setExamMinutes')) $('setExamMinutes').value = s.examMinutes;
  $('setInstant').checked = s.instantFeedback !== false;
  $('setTheme').value = s.theme === 'dark' ? 'dark' : 'light';

  let snapCount = 0;
  let lastAt = '';
  SNAP_KEYS.forEach((k) => {
    const raw = localStorage.getItem(k);
    if (!raw) return;
    snapCount++;
    try {
      const o = JSON.parse(raw);
      if (!lastAt || o.at > lastAt) lastAt = o.at;
    } catch (e) { /* ignore */ }
  });
  $('snapInfo').textContent = snapCount + '/3 bản';
  $('snapDetail').textContent = snapCount
    ? 'Tự động xoay vòng mỗi ngày. Gần nhất: ' + (lastAt ? new Date(lastAt).toLocaleString('vi-VN') : '—')
    : 'Chưa có snapshot nào. Bấm "Tạo snapshot" để lưu ngay.';

  const customN = (S.custom || []).length;
  const hiddenN = (S.hidden || []).length;
  const genAt = new Date(BANK.generatedAt || Date.now());
  const genText = genAt.toLocaleDateString('vi-VN') + ' ' +
    genAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  $('bankInfo').textContent = ALL.length + ' câu khả dụng · ' + BANK.questions.length + ' câu từ bộ đề gốc · ' +
    customN + ' câu tự thêm' + (hiddenN ? ' · ' + hiddenN + ' câu đã ẩn' : '') +
    ' · ' + BANK.exams.length + ' bộ đề. Ngân hàng tạo lúc ' + genText + '.';
}

/* ══════════════════ DỮ LIỆU: XUẤT / NHẬP / XOÁ ══════════════════ */
function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function exportData() {
  const payload = { app: 'studydesk-istqb', version: 2, exportedAt: new Date().toISOString(), state: S };
  download('SangTB_ISTQB_Backup_' + Core.today() + '.json', JSON.stringify(payload, null, 2), 'application/json');
  toast('Đã tải bản sao lưu JSON');
}

function exportCustom() {
  if (!S.custom.length) { toast('Bạn chưa thêm câu hỏi nào'); return; }
  download('ISTQB_cau_hoi_tu_them_' + Core.today() + '.json', JSON.stringify(S.custom, null, 2), 'application/json');
  toast('Đã xuất ' + S.custom.length + ' câu hỏi tự thêm');
}

function exportCsv() {
  if (!S.attempts.length) { toast('Chưa có lượt làm bài nào để xuất'); return; }
  const head = ['Ngay', 'Bai', 'Dung', 'Tong', 'Diem', 'Dat', 'Giay'];
  const lines = S.attempts.map((a) => [
    a.date, '"' + String(a.label || a.mode).replace(/"/g, '""') + '"',
    a.correct, a.total, (Math.round((a.percent || 0) * 10) / 10), a.passed ? 'co' : 'khong', a.durationSec || 0
  ].join(','));
  download('ISTQB_tien_do_' + Core.today() + '.csv', head.join(',') + '\n' + lines.join('\n'), 'text/csv;charset=utf-8');
  toast('Đã xuất CSV');
}

function importStateFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const raw = parsed && parsed.state ? parsed.state : parsed;
      let next;
      if (raw && raw.version === 2) next = normalizeState(raw);
      else if (raw && (raw.questions || raw.attempts || raw.mistakes)) next = Core.migrateV1(raw);
      else throw new Error('format');

      if (!confirm('Nhập bản sao lưu sẽ THAY THẾ toàn bộ dữ liệu hiện tại. Tiếp tục?')) return;
      S = next;
      applyTheme();
      rebuildAll();
      saveNow();
      rotateSnapshot(true);
      go('dashboard');
      toast('Khôi phục dữ liệu thành công');
    } catch (e) {
      alert('File JSON không đúng định dạng bản sao lưu của StudyDesk.');
    }
  };
  reader.readAsText(file);
}

function resetProgress() {
  if (!confirm('Xoá toàn bộ tiến độ (câu đã làm, lịch sử thi, sổ lỗi, lịch ôn)?\nCâu hỏi tự thêm và cài đặt được giữ lại.')) return;
  S.progress = {};
  S.mistakes = {};
  S.daily = {};
  S.attempts = [];
  S.session = null;
  saveNow();
  refresh();
  toast('Đã xoá toàn bộ tiến độ');
}

function resetAll() {
  const SNAP_KEYS = snapKeys();
  if (!confirm('XOÁ TẤT CẢ: câu hỏi tự thêm, tiến độ, lịch sử, cài đặt, snapshot?\nKhông thể hoàn tác.')) return;
  localStorage.removeItem(stateKey());
  SNAP_KEYS.forEach((k) => localStorage.removeItem(k));
  S = defaults();
  applyTheme();
  rebuildAll();
  saveNow();
  go('dashboard');
  toast('Đã đưa ứng dụng về trạng thái ban đầu');
}

function saveQuestion() {
  const text = $('qText').value.trim();
  const optsRaw = $('qOptions').value.split('\n').map((x) => x.trim()).filter(Boolean);
  const answer = Number($('qAnswer').value || 0);
  if (text.length < 5) { toast('Nhập nội dung câu hỏi (ít nhất 5 ký tự)'); return; }
  if (optsRaw.length < 2) { toast('Cần ít nhất 2 phương án'); return; }
  if (!(answer >= 0 && answer < optsRaw.length)) { toast('Đáp án đúng không hợp lệ'); return; }

  const opts = optsRaw.map((o) => o.replace(/^[A-E]\s*[.)]\s*/, '').trim());
  S.custom.push({
    id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    text: text,
    options: opts,
    answer: answer,
    explanation: $('qExplain').value.trim(),
    chapter: Number($('qChapter').value) || null
  });
  saveNow();
  rebuildAll();
  $('qText').value = '';
  $('qOptions').value = '';
  $('qExplain').value = '';
  $('addQuestionBox').hidden = true;
  refresh();
  toast('Đã lưu câu hỏi vào ngân hàng');
}

function zoomImage(src) {
  $('imgModalPic').src = src;
  $('imgModal').classList.add('open');
}

function clampNum(v, min, max, def) {
  const n = Number(v);
  if (!isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function saveSettings() {
  S.settings.passMark = clampNum($('setPassMark').value, 1, 100, 65);
  S.settings.dailyGoal = clampNum($('setDailyGoal').value, 1, 500, 20);
  S.settings.examMinutes = clampNum($('setExamMinutes').value, 5, 240, 60);
  S.settings.instantFeedback = $('setInstant').checked;
  S.settings.theme = $('setTheme').value === 'dark' ? 'dark' : 'light';
  applyTheme();
  saveNow();
  refresh();
  toast('Đã lưu cài đặt');
}

function restoreSnapshot() {
  const SNAP_KEYS = snapKeys();
  const raw = localStorage.getItem(SNAP_KEYS[0]);
  if (!raw) { toast('Chưa có snapshot nào để khôi phục'); return; }
  if (!confirm('Khôi phục snapshot gần nhất? Dữ liệu hiện tại sẽ bị thay thế.')) return;
  try {
    const o = JSON.parse(raw);
    S = normalizeState(o.state || o);
    applyTheme();
    rebuildAll();
    saveNow();
    go('dashboard');
    toast('Đã khôi phục snapshot gần nhất');
  } catch (e) {
    toast('Snapshot bị lỗi, không khôi phục được');
  }
}

/* ══════════════════ ĐIỀU PHỐI HÀNH ĐỘNG ══════════════════ */
function handleAction(act, el) {
  const ds = el.dataset || {};
  switch (act) {
    case 'go': go(ds.view); break;

    case 'toggle-theme':
      S.settings.theme = S.settings.theme === 'dark' ? 'light' : 'dark';
      applyTheme(); save();
      break;

    case 'export': exportData(); break;
    case 'export-custom': exportCustom(); break;
    case 'export-csv': exportCsv(); break;

    case 'quick-practice':
      startQuick(Core.sample(ALL.map((q) => q.id), 10), 'Luyện nhanh 10 câu');
      break;

    case 'resume': resumeSession(); break;
    case 'discard': discardSession(); break;

    case 'set-mode':
      S.ui.mode = ds.mode;
      save(); renderExamSetup();
      break;

    case 'pick-exam':
      S.ui.examId = ds.id;
      save(); renderExamSetup();
      break;

    case 'start-exam': startExam(); break;

    case 'choose': chooseAnswer(Number(ds.i)); break;
    case 'clear': clearAnswer(); break;
    case 'next': if (S.session) gotoQuestion(S.session.index + 1); break;
    case 'prev': if (S.session) gotoQuestion(S.session.index - 1); break;
    case 'jump': gotoQuestion(Number(ds.i)); break;
    case 'flag': toggleFlag(); break;
    case 'submit': submitExam(false); break;
    case 'quit': quitExam(); break;

    case 'result-filter':
      S.ui.resultFilter = ds.f;
      save(); renderExam();
      break;

    case 'restart-mode':
      LAST_RESULT = null;
      renderExam();
      break;

    case 'practice-wrong': {
      const ids = Object.keys(S.mistakes || {}).filter((qid) => !S.mistakes[qid].fixed && QIDX[qid]);
      startQuick(ids, 'Luyện câu từng sai', { mode: 'wrong' });
      break;
    }
    case 'practice-due': {
      const ids = reviewSelectedIds();
      const until = reviewUntil();
      const custom = until !== Core.today();
      startQuick(Core.shuffle(ids), 'Ôn đến hạn · ' + ids.length + ' câu' + (custom ? ' · tới ' + Core.fmtDate(until) : ''), { mode: 'due' });
      break;
    }
    case 'review-until': {
      if (!S.ui.review) S.ui.review = { count: 'all', until: '' };
      S.ui.review.until = Core.addDays(Core.today(), Number(ds.days) || 0);
      save();
      if (CUR === 'review') renderReviews(); else renderExamSetup();
      break;
    }
    case 'practice-one': {
      const qid = ds.qid;
      startQuick([qid], 'Ôn 1 câu · ' + (QIDX[qid] && QIDX[qid].chapter ? chName(QIDX[qid].chapter) : 'luyện tập'), { mode: 'due' });
      break;
    }
    case 'practice-filtered':
      startQuick(bankFilters().map((q) => q.id), 'Luyện theo bộ lọc', { mode: 'practice' });
      break;
    case 'practice-hard':
      startQuick(STATS.hardest.map((h) => h.qid), 'Luyện câu hay sai', { mode: 'wrong' });
      break;

    case 'filter-mistakes':
      S.ui.mistakeFilter = ds.f;
      save(); renderMistakes();
      break;

    case 'toggle-fixed': {
      const m = S.mistakes[ds.qid];
      if (m) {
        m.fixed = !m.fixed;
        m.fixedAt = new Date().toISOString();   // mốc để merge biết máy nào đổi sau
        m.deleted = false;
        if (m.fixed) {
          const p = S.progress[ds.qid];
          if (p) { p.due = Core.addDays(Core.today(), 30); p.box = Core.BOX_INTERVALS.length - 1; }
        }
        saveNow(); refresh();
      }
      break;
    }

    case 'del-mistake':
      if (confirm('Xoá câu này khỏi sổ lỗi sai?\n(câu sẽ quay lại nếu bạn trả lời sai tiếp)')) {
        const m = S.mistakes[ds.qid];
        if (m) {
          m.deleted = true;                     // tombstone để máy khác cũng ẩn
          m.deletedAt = new Date().toISOString();
          saveNow(); refresh();
        }
      }
      break;

    case 'open-mistake':
      go('mistakes');
      break;

    case 'view-attempt': viewAttempt(ds.id); break;

    case 'toggle-add-question': {
      const box = $('addQuestionBox');
      if (box.hidden) { box.innerHTML = addQuestionBoxHtml(); box.hidden = false; }
      else { box.hidden = true; }
      break;
    }

    case 'save-question': saveQuestion(); break;

    case 'hide-bank':
      if (confirm('Ẩn câu này khỏi ngân hàng? (có thể khôi phục bằng cách xoá dữ liệu)')) {
        S.hidden.push(ds.qid);
        saveNow(); rebuildAll(); renderBank(); renderBadges();
      }
      break;

    case 'del-custom':
      if (confirm('Xoá câu hỏi tự thêm này?')) {
        S.custom = S.custom.filter((q) => q.id !== ds.qid);
        saveNow(); rebuildAll(); refresh();
      }
      break;

    case 'bank-more':
      bankShown += 30;
      renderBank();
      break;

    case 'save-settings': saveSettings(); break;
    case 'snapshot-now':
      rotateSnapshot(true);
      renderSettings();
      toast('Đã tạo snapshot');
      break;
    case 'restore-snapshot': restoreSnapshot(); break;

    /* ── đồng bộ Google Drive ── */
    case 'google-signin': signInGoogle(); break;
    case 'google-signout': signOutGoogle(); break;
    case 'sync-now': syncNow({ force: true }); break;
    case 'sync-pull': pullOnly(); break;
    case 'sync-push': pushMerge(); break;
    case 'sync-save-clientid': saveClientId(); break;
    case 'sync-compare': compareSync(); break;
    case 'sync-push-force': forcePush(); break;
    case 'sync-diag-export': exportDiag(); break;

    case 'clear-attempts':
      if (confirm('Xoá toàn bộ lịch sử làm bài? Tiến độ từng câu vẫn được giữ.')) {
        S.attempts = [];
        saveNow(); refresh();
      }
      break;

    case 'reset-progress': resetProgress(); break;
    case 'reset-all': resetAll(); break;

    case 'zoom': zoomImage(el.getAttribute('src')); break;
    case 'close-modal': $('imgModal').classList.remove('open'); break;

    default: break;
  }
}

/* ══════════════════ GẮN SỰ KIỆN ══════════════════ */
function bindEvents() {
  document.addEventListener('click', (e) => {
    // 1) nút điều hướng sidebar (dự phòng nếu thiếu data-act)
    const navBtn = e.target.closest('#nav button[data-view]');
    if (navBtn) {
      e.preventDefault();
      go(navBtn.dataset.view);
      return;
    }
    // 2) mọi phần tử có data-act
    const el = e.target.closest('[data-act]');
    if (!el) {
      if (e.target.id === 'imgModal') $('imgModal').classList.remove('open');
      return;
    }
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
    e.preventDefault();
    handleAction(el.dataset.act, el);
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    const ds = t.dataset || {};

    if (ds.ui === 'ex-count') { S.ui.examCount = Number(t.value); save(); renderExamSetup(); return; }
    if (ds.ui === 'ex-count2') { S.ui.count = t.value === 'all' ? 'all' : Number(t.value); save(); renderExamSetup(); return; }
    if (ds.ui === 'ex-minutes') { S.settings.examMinutes = Number(t.value) || 60; save(); renderExamSetup(); return; }
    if (ds.ui === 'shuffle') { S.ui.shuffle = t.value === '1'; save(); return; }
    if (ds.ui === 'rv-count' || ds.ui === 'ex-rv-count') {
      if (!S.ui.review) S.ui.review = { count: 'all', until: '' };
      S.ui.review.count = t.value === 'all' ? 'all' : Number(t.value);
      save();
      if (CUR === 'review') renderReviews(); else renderExamSetup();
      return;
    }
    if (ds.ui === 'rv-until' || ds.ui === 'ex-rv-until') {
      if (!S.ui.review) S.ui.review = { count: 'all', until: '' };
      S.ui.review.until = t.value || '';
      save();
      if (CUR === 'review') renderReviews(); else renderExamSetup();
      return;
    }
    if (ds.ch !== undefined) {
      const ch = Number(ds.ch);
      const arr = S.ui.chapters || [];
      const i = arr.indexOf(ch);
      if (t.checked && i < 0) arr.push(ch);
      if (!t.checked && i >= 0) arr.splice(i, 1);
      S.ui.chapters = arr;
      save(); renderExamSetup();
      return;
    }
    if (t.id === 'bankChapter') { S.ui.bankFilter.ch = t.value; bankShown = 30; save(); renderBank(); return; }
    if (t.id === 'bankExam') { S.ui.bankFilter.exam = t.value; bankShown = 30; save(); renderBank(); return; }
    if (t.id === 'importFile') { importStateFile(t.files && t.files[0]); t.value = ''; return; }
    if (ds.act === 'reason') {
      const m = S.mistakes[ds.qid];
      if (m) { m.reason = t.value; m.reasonAt = new Date().toISOString(); saveNow(); toast('Đã lưu ghi chú'); }
      return;
    }
  });

  let searchTimer = null;
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'bankSearch') return;
    const val = e.target.value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      S.ui.bankFilter.q = val;
      bankShown = 30;
      save();
      renderBank();
    }, 220);
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toUpperCase();
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape' && $('imgModal').classList.contains('open')) {
      $('imgModal').classList.remove('open');
      return;
    }
    if (!S.session || CUR !== 'exam' || typing || e.altKey) return;

    const k = e.key;
    const lower = k.toLowerCase();

    if (/^[1-5]$/.test(k)) { chooseAnswer(Number(k) - 1); e.preventDefault(); return; }
    if (lower.length === 1 && 'abcde'.indexOf(lower) >= 0) { chooseAnswer(lower.charCodeAt(0) - 97); e.preventDefault(); return; }
    if (k === 'ArrowRight') { gotoQuestion(S.session.index + 1); e.preventDefault(); return; }
    if (k === 'ArrowLeft') { gotoQuestion(S.session.index - 1); e.preventDefault(); return; }
    if (lower === 'f') { toggleFlag(); e.preventDefault(); return; }
    if (k === 'Enter' && (e.ctrlKey || e.metaKey)) { submitExam(false); e.preventDefault(); return; }
    if (k === 'Enter') { gotoQuestion(S.session.index + 1); e.preventDefault(); }
  });

  window.addEventListener('beforeunload', saveNow);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { saveNow(); queueSync(0); }
    else if (AUTH) syncNow({ silent: true });
  });
}

/* ══════════════════ KHỞI TẠO ══════════════════ */
function init() {
  if (!window.Core || !window.ISTQB_BANK) {
    document.body.innerHTML = '<div style="padding:40px;font:16px system-ui">' +
      'Không nạp được <code>assets/core.js</code> hoặc <code>assets/bank.js</code>.<br>' +
      'Hãy kiểm tra thư mục <code>assets/</code> nằm cạnh file HTML.</div>';
    return;
  }
  restoreAccount();
  loadSyncInfo();
  S = loadState();
  applyTheme();
  rebuildAll();
  bindEvents();
  go(CUR);
  renderAuth();
  renderSyncPanel();
  if (AUTH) setTimeout(() => { syncNow({ silent: true }); }, 1500);
  /* nạp sẵn thư viện Google + tạo token client → bấm nút là cửa sổ đăng nhập mở ngay (không bị chặn popup) */
  if (Sync) setTimeout(() => { Sync.prepare().catch(() => { /* offline thì bỏ qua */ }); }, 800);

  rotateSnapshot(false);
  setInterval(() => rotateSnapshot(false), 30 * 60 * 1000);

  if (S.session) {
    const done = answeredCount(S.session.qids, S.session.answers);
    setTimeout(() => toast('Có bài làm dở: ' + done + '/' + S.session.qids.length + ' câu — bấm "Tiếp tục làm"'), 900);
  }
}

document.addEventListener('DOMContentLoaded', init);

/* công khai vài hàm để tiện debug trong console + phục vụ tự kiểm thử */
window.StudyDesk = {
  get state() { return S; },
  get stats() { return STATS; },
  bank: BANK,
  save: saveNow,
  core: Core,
  __test: {
    init: init,
    go: go,
    startExam: startExam,
    chooseAnswer: chooseAnswer,
    gotoQuestion: gotoQuestion,
    toggleFlag: toggleFlag,
    submitExam: submitExam,
    renderExam: renderExam,
    renderExamSetup: renderExamSetup,
    bankFilters: bankFilters,
    reviewUntil: reviewUntil,
    reviewQueueItems: reviewQueueItems,
    reviewPoolIds: reviewPoolIds,
    reviewSelectedIds: reviewSelectedIds,
    renderReviews: renderReviews,
    saveQuestion: saveQuestion,
    refresh: refresh,
    setMode: (m) => { S.ui.mode = m; renderExamSetup(); },
    setCount: (n) => { S.ui.count = n; S.ui.examCount = n; },
    pickExam: (id) => { S.ui.examId = id; },
    getResult: () => LAST_RESULT,
    getSession: () => S.session,
    getCur: () => CUR,
    getState: () => S,
    setState: (n) => { S = n; rebuildAll(); },
    reloadState: () => { S = loadState(); rebuildAll(); },
    applyCloudDoc: applyCloudDoc,
    syncNow: syncNow,
    saveClientId: saveClientId,
    signInGoogle: signInGoogle,
    syncErrorText: syncErrorText,
    compareSync: compareSync,
    pullOnly: pullOnly,
    pushMerge: pushMerge,
    forcePush: forcePush,
    exportDiag: exportDiag,
    getCompare: () => COMPARE,
    getSyncInfo: () => syncInfo,
    loadSyncInfo: loadSyncInfo,
    stateKey: stateKey,
    deviceId: deviceId,
    hasPendingSync: () => syncTimer !== null,
    getAuth: () => AUTH
  }
};
