/* ============================================================
   sync.js — đồng bộ tiến độ qua Google Drive (appDataFolder)
   Phần 1: logic thuần (buildDoc / mergeDocs / applyData / fingerprint)
           → chạy được trong Node để kiểm thử
   Phần 2: Google Identity Services (token model) + Drive REST v3
           → chỉ gọi khi người dùng bấm đăng nhập (không tải gì lúc mở web)
   Không dùng thư viện ngoài.
   ============================================================ */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof root !== 'undefined' && root) root.StudyDeskSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  /* OAuth Client ID (loại "Web application") — có thể dán trong web, không cần sửa code */
  const DEFAULT_CLIENT_ID = '771131044160-7mkjrq75oele40qflmpvc3a7f2v5kf7n.apps.googleusercontent.com';
  const CLIENT_ID_KEY = 'sangtb_studydesk_clientid';
  const TOKEN_KEY = 'sangtb_studydesk_token';
  const FILE_NAME = 'istqb-studydesk-v2.json';
  const SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.appdata';
  const FIELDS = ['progress', 'attempts', 'mistakes', 'daily', 'custom', 'hidden'];
  const MAX_ATTEMPTS = 500;

  /* ───────────────── tiện ích ───────────────── */
  function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
  function str(v) { return v == null ? '' : String(v); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function maxIso(a, b) { const x = str(a); const y = str(b); return x > y ? x : y; }

  function pickData(state) {
    const s = state || {};
    const out = {};
    FIELDS.forEach((k) => {
      const v = s[k];
      if (k === 'attempts' || k === 'custom' || k === 'hidden') out[k] = Array.isArray(v) ? v : [];
      else out[k] = isObj(v) ? v : {};
    });
    return out;
  }

  function buildDoc(state, dev) {
    return {
      app: 'studydesk-istqb',
      v: 2,
      at: new Date().toISOString(),
      dev: str(dev),
      bankVersion: num(state && state.bankVersion),
      data: pickData(state)
    };
  }

  /* ── merge: CỘNG DỒN chính xác theo từng thiết bị (shard `by`) ── */
  function progressShards(p) {
    if (p && p.by && typeof p.by === 'object') return p.by;
    return { legacy: { seen: num(p && p.seen), correct: num(p && p.correct) } };
  }

  function dailyShards(d) {
    if (d && d.by && typeof d.by === 'object') return d.by;
    return { legacy: { answered: num(d && d.answered), correct: num(d && d.correct), minutes: num(d && d.minutes) } };
  }

  function mistakeShards(m) {
    if (m && m.by && typeof m.by === 'object') return m.by;
    return { legacy: num(m && m.count) };
  }

  /* gộp shard: mỗi thiết bị lấy max ⇒ đồng bộ lặp lại nhiều lần không làm tăng số */
  function mergeShardMaps(a, b, fields) {
    const out = {};
    [a, b].forEach((src) => {
      if (!isObj(src)) return;
      Object.keys(src).forEach((dev) => {
        const row = isObj(src[dev]) ? src[dev] : {};
        const cur = out[dev] || {};
        fields.forEach((f) => { cur[f] = Math.max(num(cur[f]), num(row[f])); });
        out[dev] = cur;
      });
    });
    return out;
  }

  function mergeCountMap(a, b) {
    const out = {};
    [a, b].forEach((src) => {
      if (!isObj(src)) return;
      Object.keys(src).forEach((dev) => { out[dev] = Math.max(num(out[dev]), num(src[dev])); });
    });
    return out;
  }

  function totalsOf(by, fields) {
    const out = {};
    fields.forEach((f) => { out[f] = 0; });
    Object.keys(by || {}).forEach((dev) => {
      const row = isObj(by[dev]) ? by[dev] : {};
      fields.forEach((f) => { out[f] += num(row[f]); });
    });
    return out;
  }

  function mergeProgress(a, b) {
    const out = {};
    const add = (src) => {
      if (!isObj(src)) return;
      Object.keys(src).forEach((qid) => {
        const p = src[qid] || {};
        const shards = progressShards(p);
        const lastSeen = str(p.lastSeen);
        const cur = out[qid];
        if (!cur) {
          out[qid] = {
            by: mergeShardMaps(shards, null, ['seen', 'correct']),
            box: num(p.box),
            due: str(p.due),
            lastSeen: lastSeen
          };
          return;
        }
        cur.by = mergeShardMaps(cur.by, shards, ['seen', 'correct']);
        /* lịch ôn (box/due) lấy bản có lastSeen mới hơn */
        if (lastSeen > str(cur.lastSeen)) {
          cur.box = num(p.box);
          cur.due = str(p.due);
          cur.lastSeen = lastSeen;
        }
      });
    };
    add(a); add(b);
    Object.keys(out).forEach((qid) => {
      const t = totalsOf(out[qid].by, ['seen', 'correct']);
      out[qid].seen = t.seen;
      out[qid].correct = t.correct;
    });
    return out;
  }

  function mergeDaily(a, b) {
    const out = {};
    const add = (src) => {
      if (!isObj(src)) return;
      Object.keys(src).forEach((d) => {
        const shards = dailyShards(src[d] || {});
        const cur = out[d];
        if (!cur) {
          out[d] = { by: mergeShardMaps(shards, null, ['answered', 'correct', 'minutes']) };
          return;
        }
        cur.by = mergeShardMaps(cur.by, shards, ['answered', 'correct', 'minutes']);
      });
    };
    add(a); add(b);
    Object.keys(out).forEach((d) => {
      const t = totalsOf(out[d].by, ['answered', 'correct', 'minutes']);
      out[d].answered = t.answered;
      out[d].correct = t.correct;
      out[d].minutes = t.minutes;
    });
    return out;
  }

  /* ── phân xử trạng thái lỗi ĐỐI XỨNG: merge(a,b) === merge(b,a) ⇒ 2 máy hội tụ ── */
  function wrongAt(m) {
    const at = str(m && m.lastWrongAt);
    if (at) return at;
    const d = str(m && m.lastWrong);
    return d ? d + 'T00:00:00.000Z' : '';
  }

  function pickFixed(x, y) {
    const fx = str(x.fixedAt);
    const fy = str(y.fixedAt);
    const wx = wrongAt(x);
    const wy = wrongAt(y);
    if (fx && fy) {
      if (fx !== fy) return fx > fy ? x : y;
      if (x.fixed !== y.fixed) return x.fixed ? x : y;
      return x;
    }
    if (fx && !fy) return fx >= wy ? x : y;      // sửa SAU lần sai cuối của bên kia
    if (!fx && fy) return fy >= wx ? y : x;
    /* dữ liệu cũ không có mốc thời gian → "đã khắc phục" thắng */
    if (x.fixed !== y.fixed) return x.fixed ? x : y;
    return wx >= wy ? x : y;
  }

  function pickDeleted(x, y) {
    const dx = str(x.deletedAt);
    const dy = str(y.deletedAt);
    const wx = wrongAt(x);
    const wy = wrongAt(y);
    if (dx && dy) {
      if (dx !== dy) return dx > dy ? x : y;
      return x.deleted ? x : y;
    }
    if (dx && !dy) return dx >= wy ? x : y;      // xoá SAU lần sai cuối của bên kia
    if (!dx && dy) return dy >= wx ? y : x;
    if (x.deleted !== y.deleted) return x.deleted ? x : y;
    return x;
  }

  function pickReason(x, y) {
    const rx = str(x.reason);
    const ry = str(y.reason);
    if (!rx) return y;
    if (!ry) return x;
    return str(x.reasonAt) >= str(y.reasonAt) ? x : y;
  }

  function mergeMistakes(a, b) {
    const out = {};
    const add = (src) => {
      if (!isObj(src)) return;
      Object.keys(src).forEach((qid) => {
        const m = src[qid] || {};
        const rec = {
          by: mistakeShards(m),
          reason: str(m.reason),
          reasonAt: str(m.reasonAt),
          fixed: !!m.fixed,
          fixedAt: str(m.fixedAt),
          lastWrong: str(m.lastWrong),
          lastWrongAt: str(m.lastWrongAt),
          deleted: !!m.deleted,
          deletedAt: str(m.deletedAt)
        };
        const cur = out[qid];
        if (!cur) { out[qid] = rec; return; }
        const fw = pickFixed(cur, rec);
        const dw = pickDeleted(cur, rec);
        const rw = pickReason(cur, rec);
        out[qid] = {
          by: mergeCountMap(cur.by, rec.by),
          reason: str(rw.reason),
          reasonAt: maxIso(cur.reasonAt, rec.reasonAt),
          fixed: !!fw.fixed,
          fixedAt: str(fw.fixedAt),
          lastWrong: maxIso(cur.lastWrong, rec.lastWrong),
          lastWrongAt: maxIso(wrongAt(cur), wrongAt(rec)),
          deleted: !!dw.deleted,
          deletedAt: str(dw.deletedAt)
        };
      });
    };
    add(a); add(b);
    Object.keys(out).forEach((qid) => {
      out[qid].count = Object.keys(out[qid].by || {}).reduce((s, k) => s + num(out[qid].by[k]), 0);
    });
    return out;
  }

  function mergeAttempts(a, b) {
    const seen = {};
    const out = [];
    const push = (list) => {
      (Array.isArray(list) ? list : []).forEach((at) => {
        if (!isObj(at)) return;
        const id = str(at.id) || (str(at.date) + '|' + num(at.total) + '|' + num(at.correct) + '|' + str(at.label));
        if (seen[id]) return;
        seen[id] = true;
        out.push(at);
      });
    };
    push(a); push(b);
    out.sort((x, y) => {
      const kx = str(x.at || x.date);
      const ky = str(y.at || y.date);
      if (kx < ky) return -1;
      if (kx > ky) return 1;
      return 0;
    });
    return out.slice(-MAX_ATTEMPTS);
  }

  function mergeById(a, b) {
    const seen = {};
    const out = [];
    const push = (list) => (Array.isArray(list) ? list : []).forEach((q) => {
      if (!isObj(q)) return;
      const id = str(q.id);
      if (!id || seen[id]) return;
      seen[id] = true;
      out.push(q);
    });
    push(a); push(b);
    return out;
  }

  function mergeList(a, b) {
    const seen = {};
    const out = [];
    [a, b].forEach((list) => (Array.isArray(list) ? list : []).forEach((v) => {
      const id = str(v);
      if (!id || seen[id]) return;
      seen[id] = true;
      out.push(id);
    }));
    return out;
  }

  function mergeDocs(local, remote) {
    const a = (local && local.data) || {};
    const b = (remote && remote.data) || {};
    return {
      app: 'studydesk-istqb',
      v: 2,
      at: maxIso(local && local.at, remote && remote.at),
      dev: str((local && local.dev) || (remote && remote.dev)),
      bankVersion: Math.max(num(local && local.bankVersion), num(remote && remote.bankVersion)),
      data: {
        progress: mergeProgress(a.progress, b.progress),
        attempts: mergeAttempts(a.attempts, b.attempts),
        mistakes: mergeMistakes(a.mistakes, b.mistakes),
        daily: mergeDaily(a.daily, b.daily),
        custom: mergeById(a.custom, b.custom),
        hidden: mergeList(a.hidden, b.hidden)
      }
    };
  }

  function applyData(state, data) {
    if (!state || !isObj(data)) return state;
    FIELDS.forEach((k) => {
      if (!(k in data)) return;
      if (k === 'attempts' || k === 'custom' || k === 'hidden') state[k] = (Array.isArray(data[k]) ? data[k] : []).slice();
      else state[k] = Object.assign({}, data[k] || {});
    });
    return state;
  }

  /* vân tay dữ liệu: chỉ đẩy lên Drive khi thật sự có thay đổi */
  function fingerprint(doc) {
    const text = JSON.stringify((doc && doc.data) || {});
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = (h * 0x01000193) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8) + ':' + text.length;
  }

  function docStats(doc) {
    const d = (doc && doc.data) || {};
    return {
      attempts: (d.attempts || []).length,
      questions: Object.keys(d.progress || {}).length,
      days: Object.keys(d.daily || {}).length,
      custom: (d.custom || []).length,
      at: str(doc && doc.at)
    };
  }

  /* ── tóm tắt số liệu để đối chiếu máy này ↔ Drive ── */
  function summaryOf(data) {
    const d = data || {};
    const mistakes = isObj(d.mistakes) ? d.mistakes : {};
    const ids = Object.keys(mistakes).filter((qid) => !mistakes[qid].deleted);
    const daily = isObj(d.daily) ? d.daily : {};
    return {
      mistakesOpen: ids.filter((qid) => !mistakes[qid].fixed).length,
      mistakesAll: ids.length,
      attempts: Array.isArray(d.attempts) ? d.attempts.length : 0,
      questions: isObj(d.progress) ? Object.keys(d.progress).length : 0,
      minutes: Object.keys(daily).reduce((s, k) => s + num((daily[k] || {}).minutes), 0)
    };
  }

  /* so sánh dữ liệu máy này với dữ liệu trên Drive (không ghi gì) */
  function diffDocs(local, remote) {
    const a = (local && local.data) || {};
    const b = (remote && remote.data) || {};
    const misA = isObj(a.mistakes) ? a.mistakes : {};
    const misB = isObj(b.mistakes) ? b.mistakes : {};
    const onlyLocal = [];
    const onlyRemote = [];
    const stateDiff = [];

    Object.keys(misA).forEach((qid) => {
      const x = misA[qid] || {};
      if (x.deleted) return;
      const y = misB[qid];
      if (!y) { onlyLocal.push(qid); return; }
      if (!!x.fixed !== !!y.fixed || !!x.deleted !== !!y.deleted) {
        stateDiff.push({
          qid: qid,
          local: { fixed: !!x.fixed, deleted: !!x.deleted },
          remote: { fixed: !!y.fixed, deleted: !!y.deleted }
        });
      }
    });
    Object.keys(misB).forEach((qid) => {
      const y = misB[qid] || {};
      if (y.deleted) return;
      if (!misA[qid]) onlyRemote.push(qid);
    });

    return {
      local: summaryOf(a),
      remote: summaryOf(b),
      merged: summaryOf(mergeDocs(local, remote).data),
      onlyLocal: onlyLocal,
      onlyRemote: onlyRemote,
      stateDiff: stateDiff
    };
  }

  /* ═════════════ Google Drive (chỉ chạy trong trình duyệt) ═════════════ */
  let tokenCache = null;
  let gisLoader = null;
  let tokenClient = null;      // client tạo sẵn → requestAccessToken() gọi được ngay trong cú click
  let pending = null;          // lần xin token đang chờ { promise, resolve, reject }
  let lastError = '';          // lỗi Google gần nhất (hiển thị ở phần chẩn đoán)

  function session() {
    try { return (typeof sessionStorage !== 'undefined' && sessionStorage) || null; } catch (e) { return null; }
  }

  function clientId() {
    let saved = '';
    try { saved = localStorage.getItem(CLIENT_ID_KEY) || ''; } catch (e) { saved = ''; }
    return saved || DEFAULT_CLIENT_ID;
  }

  function setClientId(id) {
    try { localStorage.setItem(CLIENT_ID_KEY, str(id).trim()); } catch (e) { /* ignore */ }
  }

  function readToken() {
    if (tokenCache) return tokenCache;
    const st = session();
    if (!st) return null;
    try {
      const raw = st.getItem(TOKEN_KEY);
      if (!raw) return null;
      const t = JSON.parse(raw);
      if (!t || !t.access_token) return null;
      tokenCache = t;
      return t;
    } catch (e) { return null; }
  }

  function saveToken(t) {
    tokenCache = t;
    const st = session();
    try { if (st) st.setItem(TOKEN_KEY, JSON.stringify(t)); } catch (e) { /* ignore */ }
  }

  function clearToken() {
    tokenCache = null;
    const st = session();
    try { if (st) st.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
  }

  function loadGis() {
    if (typeof document === 'undefined') return Promise.reject(new Error('Chỉ dùng được trong trình duyệt'));
    if (root.google && root.google.accounts && root.google.accounts.oauth2) return Promise.resolve();
    if (gisLoader) return gisLoader;
    gisLoader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoader = null;
        reject(new Error('Không tải được thư viện đăng nhập Google — kiểm tra mạng rồi thử lại'));
      };
      const host = document.head || document.body;
      if (!host) { gisLoader = null; reject(new Error('Không chèn được script Google')); return; }
      host.appendChild(s);
    });
    return gisLoader;
  }

  /* Tạo token client MỘT LẦN và giữ sẵn — nhờ vậy requestAccessToken() được gọi
     ĐỒNG BỘ ngay trong cú click, không bị trình duyệt chặn popup (lỗi hay gặp trên Safari/iOS). */
  function prepare() {
    if (tokenClient) return Promise.resolve(tokenClient);
    if (!clientId()) return Promise.reject(new Error('Chưa có Google Client ID'));
    return loadGis().then(() => {
      if (tokenClient) return tokenClient;
      tokenClient = root.google.accounts.oauth2.initTokenClient({
        client_id: clientId(),
        scope: SCOPE,
        callback: (resp) => {
          const job = pending;
          pending = null;
          if (!job) return;
          if (!resp || resp.error) {
            lastError = str(resp && resp.error) || 'error';
            job.reject(new Error('Google từ chối quyền truy cập: ' + lastError));
            return;
          }
          saveToken({
            access_token: resp.access_token,
            expires_at: Date.now() + Math.max(60, num(resp.expires_in) - 120) * 1000,
            scope: str(resp.scope)
          });
          lastError = '';
          job.resolve(resp.access_token);
        },
        error_callback: (err) => {
          const job = pending;
          pending = null;
          lastError = str((err && (err.type || err.message)) || 'không lấy được token');
          if (job) job.reject(new Error('Google: ' + lastError));
        }
      });
      return tokenClient;
    });
  }

  function requestToken(opts) {
    opts = opts || {};
    if (pending) return pending.promise;
    const open = () => {
      let resolveFn = null;
      let rejectFn = null;
      const promise = new Promise((resolve, reject) => { resolveFn = resolve; rejectFn = reject; });
      pending = { promise: promise, resolve: resolveFn, reject: rejectFn };
      const req = {};
      if (opts.silent) req.prompt = '';
      try {
        tokenClient.requestAccessToken(req);   /* gọi đồng bộ, ngay trong cú click */
      } catch (e) {
        pending = null;
        lastError = str((e && e.message) || e);
        rejectFn(e);
      }
      return promise;
    };
    if (tokenClient) return open();
    return prepare().then(open);
  }

  /* opts.force = true → nếu chưa có token hợp lệ thì mở hộp thoại Google (cần cú click của người dùng);
     mặc định chỉ xin im lặng để không làm phiền khi đồng bộ nền */
  function getToken(opts) {
    opts = opts || {};
    const cached = readToken();
    if (cached && cached.expires_at > Date.now() + 5000) return Promise.resolve(cached.access_token);
    return requestToken({ silent: !opts.force });
  }

  /* thông tin để hiển thị ở phần chẩn đoán trên UI */
  function diagnostics() {
    const t = readToken();
    const loc = (typeof location !== 'undefined') ? location : null;
    return {
      origin: loc ? str(loc.origin || (loc.protocol + '//' + loc.host)) : '',
      protocol: loc ? str(loc.protocol) : '',
      clientId: clientId(),
      gisReady: !!(tokenClient || (root.google && root.google.accounts && root.google.accounts.oauth2)),
      tokenClient: !!tokenClient,
      hasToken: !!t,
      tokenExpiresIn: t ? Math.max(0, Math.round((num(t.expires_at) - Date.now()) / 1000)) : 0,
      lastError: lastError
    };
  }

  function api(token, url, init) {
    const opt = init || {};
    opt.headers = Object.assign({ Authorization: 'Bearer ' + token }, opt.headers || {});
    return fetch(url, opt).then((r) => {
      if (r.ok) return r;
      return r.text().then((body) => {
        throw new Error('Drive API ' + r.status + ': ' + str(body).slice(0, 160));
      });
    });
  }

  function userInfo(token) {
    return api(token, 'https://www.googleapis.com/oauth2/v3/userinfo')
      .then((r) => r.json())
      .then((u) => ({ sub: str(u.sub), email: str(u.email), name: str(u.name), picture: str(u.picture) }));
  }

  function findFile(token) {
    const q = encodeURIComponent("name='" + FILE_NAME + "' and trashed=false");
    const fields = encodeURIComponent('files(id,name,modifiedTime,size)');
    return api(token, 'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=10&fields=' + fields + '&q=' + q)
      .then((r) => r.json())
      .then((j) => ((j && j.files && j.files.length) ? j.files[0] : null));
  }

  function download(token, id) {
    return api(token, 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media')
      .then((r) => r.json());
  }

  function upload(token, fileId, text) {
    if (fileId) {
      return api(token, 'https://www.googleapis.com/upload/drive/v3/files/' + encodeURIComponent(fileId) +
        '?uploadType=media&fields=id,modifiedTime', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: text
      }).then((r) => r.json());
    }
    const boundary = 'studydesk' + Date.now().toString(36);
    const meta = JSON.stringify({ name: FILE_NAME, mimeType: 'application/json', parents: ['appDataFolder'] });
    const body =
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta + '\r\n' +
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + text + '\r\n' +
      '--' + boundary + '--';
    return api(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime', {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body: body
    }).then((r) => r.json());
  }

  function signIn() {
    return requestToken({ silent: false }).then((token) => userInfo(token));
  }

  function signOut() {
    const t = readToken();
    try {
      if (t && root.google && root.google.accounts && root.google.accounts.oauth2) {
        root.google.accounts.oauth2.revoke(t.access_token, () => { /* ignore */ });
      }
    } catch (e) { /* ignore */ }
    clearToken();
  }

  /* tải file đồng bộ về → {file, doc} (doc = null nếu Drive còn trống) */
  function pull(opts) {
    opts = opts || {};
    return getToken(opts).then((token) =>
      findFile(token).then((file) => {
        if (!file) return { file: null, doc: null };
        return download(token, file.id).then((doc) => ({ file: file, doc: doc }));
      })
    );
  }

  function push(doc, fileId) {
    return getToken().then((token) => upload(token, fileId, JSON.stringify(doc)));
  }

  /* pull → merge → push: một vòng đồng bộ hoàn chỉnh */
  function sync(localDoc, opts) {
    opts = opts || {};
    return pull(opts).then((remote) => {
      const merged = remote.doc ? mergeDocs(localDoc, remote.doc) : localDoc;
      const sameData = remote.doc && fingerprint(remote.doc) === fingerprint(merged);
      const fileId = (remote.file && remote.file.id) || '';
      if (sameData) return { doc: merged, fileId: fileId, pushed: false, remote: remote.doc };
      return push(merged, fileId).then((up) => ({
        doc: merged,
        fileId: str(up && up.id) || fileId,
        pushed: true,
        remote: remote.doc
      }));
    });
  }

  return {
    DEFAULT_CLIENT_ID: DEFAULT_CLIENT_ID,
    FILE_NAME: FILE_NAME,
    SCOPE: SCOPE,
    FIELDS: FIELDS,
    /* ── logic thuần ── */
    pickData: pickData,
    buildDoc: buildDoc,
    mergeDocs: mergeDocs,
    applyData: applyData,
    fingerprint: fingerprint,
    docStats: docStats,
    summaryOf: summaryOf,
    diffDocs: diffDocs,
    /* ── Google Drive ── */
    clientId: clientId,
    setClientId: setClientId,
    hasToken: () => !!readToken(),
    loadGis: loadGis,
    prepare: prepare,
    diagnostics: diagnostics,
    requestToken: requestToken,
    signIn: signIn,
    signOut: signOut,
    pull: pull,
    push: push,
    sync: sync
  };
});
