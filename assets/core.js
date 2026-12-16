/* ============================================================
   core.js — logic thuần của StudyDesk (không phụ thuộc DOM)
   Dùng được cả trong trình duyệt (window.Core) và Node (require)
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof root !== 'undefined' && root) root.Core = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ───────── ngày tháng (luôn theo giờ máy, không dùng UTC) ───────── */
  const pad2 = (n) => String(n).padStart(2, '0');

  function today(d) {
    const x = d ? (d instanceof Date ? d : new Date(d)) : new Date();
    return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate());
  }

  function parseDate(str) {
    const parts = String(str).split('-').map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1, 12, 0, 0, 0);
  }

  function addDays(dateStr, n) {
    const d = parseDate(dateStr);
    d.setDate(d.getDate() + Number(n || 0));
    return today(d);
  }

  function diffDays(a, b) {
    return Math.round((parseDate(a) - parseDate(b)) / 86400000);
  }

  function fmtDate(str) {
    if (!str) return '—';
    const p = String(str).split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }

  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return (h ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(s);
  }

  function fmtMinutes(min) {
    min = Math.round(min || 0);
    if (min < 60) return min + ' phút';
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h + 'h' + (m ? ' ' + m + 'p' : '');
  }

  /* ───────── ngẫu nhiên ───────── */
  function shuffle(arr, rnd) {
    const a = arr.slice();
    const r = typeof rnd === 'function' ? rnd : Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function sample(arr, n, rnd) {
    if (!n || n >= arr.length) return arr.slice();
    return shuffle(arr, rnd).slice(0, n);
  }

  const CHAPTER_NAMES = {
    1: 'Chương 1 · Fundamentals of Testing',
    2: 'Chương 2 · Testing Throughout the SDLC',
    3: 'Chương 3 · Static Testing',
    4: 'Chương 4 · Test Analysis and Design',
    5: 'Chương 5 · Managing the Test Activities',
    6: 'Chương 6 · Test Tools'
  };

  function chapterLabel(ch) {
    return CHAPTER_NAMES[ch] || 'Chưa rõ chương';
  }

  /* ───────── chọn câu cho bài luyện ─────────
     opts: { mode, chapters[], examId, count, shuffleQ, wrongIds[], dueIds[], questions[], exams[] } */
  function buildExam(opts) {
    const questions = opts.questions || [];
    const exams = opts.exams || [];
    const mode = opts.mode || 'practice';
    const count = opts.count && opts.count !== 'all' ? Number(opts.count) : 0;
    let pool = [];

    if (mode === 'examset') {
      const ex = exams.find((e) => e.id === opts.examId);
      if (!ex) return { qids: [], error: 'Không tìm thấy bộ đề.' };
      pool = ex.qids.slice();
      if (count) pool = pool.slice(0, count);
    } else if (mode === 'wrong') {
      pool = (opts.wrongIds || []).slice();
      if (opts.shuffleQ !== false) pool = shuffle(pool);
      if (count) pool = pool.slice(0, count);
    } else if (mode === 'due') {
      pool = (opts.dueIds || []).slice();
      /* dueIds do app truyền vào đã sắp theo ưu tiên (quá hạn lâu nhất trước) → cắt N trước rồi mới trộn */
      if (count) pool = pool.slice(0, count);
      if (opts.shuffleQ !== false) pool = shuffle(pool);
    } else {
      const chs = (opts.chapters && opts.chapters.length) ? opts.chapters.map(Number) : null;
      pool = questions
        .filter((q) => !chs || chs.indexOf(Number(q.chapter)) >= 0)
        .map((q) => q.id);
      if (opts.shuffleQ !== false) pool = shuffle(pool);
      if (count) pool = pool.slice(0, count);
    }

    return { qids: pool, error: pool.length ? null : 'Không có câu hỏi phù hợp với lựa chọn.' };
  }

  /* ───────── câu hỏi 1 đáp án / nhiều đáp án ─────────
     Bank v2: câu nhiều đáp án có `answers: [i, j]` (+ `answer` = answers[0] để tương thích)
     Câu cũ / câu tự thêm chỉ có `answer` (số) → coi như mảng 1 phần tử. */
  function correctSet(q) {
    if (!q) return [];
    if (Array.isArray(q.answers) && q.answers.length) {
      return q.answers.map(Number).sort(function (a, b) { return a - b; });
    }
    const n = Number(q.answer);
    return isFinite(n) && n >= 0 ? [n] : [];
  }

  function requiredCount(q) {
    return correctSet(q).length;
  }

  function isMulti(q) {
    return correctSet(q).length > 1;
  }

  /* chuẩn hoá lựa chọn của người học: null | số | mảng → mảng đã sắp xếp */
  function chosenSet(chosen) {
    if (chosen === null || chosen === undefined) return [];
    if (Array.isArray(chosen)) return chosen.map(Number).sort(function (a, b) { return a - b; });
    const n = Number(chosen);
    return isFinite(n) ? [n] : [];
  }

  function isEmptyChosen(chosen) {
    return chosenSet(chosen).length === 0;
  }

  /* đã chọn đủ số đáp án cần chọn chưa (dùng cho "đã trả lời", thanh tiến độ) */
  function isComplete(q, chosen) {
    const need = requiredCount(q);
    return need > 0 && chosenSet(chosen).length >= need;
  }

  /* đúng khi tập lựa chọn TRÙNG KHỚP HOÀN TOÀN với tập đáp án đúng */
  function isCorrect(q, chosen) {
    const want = correctSet(q);
    const got = chosenSet(chosen);
    if (!want.length || got.length !== want.length) return false;
    for (let i = 0; i < want.length; i++) if (want[i] !== got[i]) return false;
    return true;
  }

  /* ───────── chấm điểm ───────── */
  function scoreExam(questions, answers, passMark) {
    const mark = Number(passMark || 65);
    const perQ = [];
    let correct = 0;
    for (const q of questions) {
      const has = Object.prototype.hasOwnProperty.call(answers || {}, q.id);
      const chosen = has ? answers[q.id] : null;
      const ok = has && isCorrect(q, chosen);
      if (ok) correct++;
      perQ.push({ qid: q.id, chosen: chosen, ok: ok });
    }
    const total = questions.length;
    const percent = total ? (correct / total) * 100 : 0;
    return { correct, total, percent, passed: percent >= mark, perQ };
  }

  /* ───────── ôn tập cách quãng (Leitner) ───────── */
  const BOX_INTERVALS = [1, 3, 7, 14, 30];

  function nextBox(box, isCorrect, fromDate) {
    const base = fromDate || today();
    const cur = Number(box || 0);
    if (isCorrect) {
      const next = Math.min(cur + 1, BOX_INTERVALS.length - 1);
      return { box: next, due: addDays(base, BOX_INTERVALS[next]) };
    }
    return { box: 0, due: addDays(base, BOX_INTERVALS[0]) };
  }

  function dueReviews(progress, dateStr) {
    const d = dateStr || today();
    return Object.keys(progress || {})
      .filter((qid) => progress[qid] && progress[qid].due && progress[qid].due <= d);
  }

  /* hàng đợi ôn tập tính tới ngày `dateStr`:
     quá hạn lâu nhất trước → hộp thấp trước → mã câu (đúng thứ tự ưu tiên Leitner) */
  function reviewQueue(progress, dateStr) {
    const d = dateStr || today();
    const out = [];
    Object.keys(progress || {}).forEach((qid) => {
      const p = progress[qid];
      if (!p || !p.due || p.due > d) return;
      out.push({ qid: qid, due: p.due, box: Number(p.box) || 0 });
    });
    out.sort((a, b) => String(a.due).localeCompare(String(b.due)) || (a.box - b.box) || a.qid.localeCompare(b.qid));
    return out;
  }

  /* ───────── thống kê & tiến độ ───────── */
  function computeStats(state, questions, opts) {
    const qs = questions || [];
    const passMark = (opts && opts.passMark) || (state.settings && state.settings.passMark) || 65;
    const progress = state.progress || {};
    const attempts = (state.attempts || []).slice();
    const daily = state.daily || {};
    const day = today();

    let seenTotal = 0, correctTotal = 0, seenQuestions = 0;
    const perChapterMap = {};
    for (const q of qs) {
      const p = progress[q.id];
      const ch = q.chapter || 0;
      if (!perChapterMap[ch]) perChapterMap[ch] = { ch: ch, questions: 0, seenQuestions: 0, seen: 0, correct: 0 };
      perChapterMap[ch].questions++;
      if (p && p.seen) {
        seenQuestions++;
        seenTotal += p.seen;
        correctTotal += p.correct || 0;
        perChapterMap[ch].seenQuestions++;
        perChapterMap[ch].seen += p.seen;
        perChapterMap[ch].correct += p.correct || 0;
      }
    }

    const accuracy = seenTotal ? (correctTotal / seenTotal) * 100 : 0;
    const coverage = qs.length ? (seenQuestions / qs.length) * 100 : 0;

    const last5 = attempts.slice(-5);
    const recentAcc = last5.length ? last5.reduce((s, a) => s + (a.percent || 0), 0) / last5.length : 0;
    const stability = last5.length ? (last5.filter((a) => (a.percent || 0) >= passMark).length / last5.length) * 100 : 0;
    const readiness = Math.round(0.5 * recentAcc + 0.3 * coverage + 0.2 * stability);

    let streak = 0;
    let cursor = day;
    if (!(daily[cursor] && daily[cursor].answered > 0)) cursor = addDays(day, -1);
    while (daily[cursor] && daily[cursor].answered > 0) {
      streak++;
      cursor = addDays(cursor, -1);
    }

    const minutes = Object.keys(daily).reduce((s, k) => s + (daily[k].minutes || 0), 0);
    const todayStat = daily[day] || { answered: 0, correct: 0, minutes: 0 };

    const perChapter = Object.keys(perChapterMap).map((k) => {
      const c = perChapterMap[k];
      return {
        ch: c.ch,
        label: c.ch ? chapterLabel(c.ch) : 'Chưa rõ chương',
        questions: c.questions,
        seenQuestions: c.seenQuestions,
        accuracy: c.seen ? (c.correct / c.seen) * 100 : 0,
        coverage: c.questions ? (c.seenQuestions / c.questions) * 100 : 0
      };
    }).sort((a, b) => a.ch - b.ch);

    const series = attempts.slice(-20).map((a) => ({
      date: a.date || today(a.at),
      percent: a.percent || 0,
      label: (a.label || a.mode || '') + (a.total ? ' · ' + a.total + 'c' : '')
    }));

    const qIndex = {};
    qs.forEach((q) => { qIndex[q.id] = q; });
    const hardest = Object.keys(progress).map((qid) => {
      const p = progress[qid];
      const q = qIndex[qid];
      if (!q) return null;
      return {
        qid: qid,
        text: q.text,
        seen: p.seen || 0,
        correct: p.correct || 0,
        accuracy: p.seen ? ((p.correct || 0) / p.seen) * 100 : 0
      };
    }).filter((x) => x && x.seen >= 2 && x.accuracy < 60)
      .sort((a, b) => (a.accuracy - b.accuracy) || (b.seen - a.seen))
      .slice(0, 8);

    const due = dueReviews(progress, day).filter((qid) => !!qIndex[qid]);
    const mistakes = state.mistakes || {};
    const openMistakes = Object.keys(mistakes).filter((qid) => !mistakes[qid].deleted && !mistakes[qid].fixed);

    return {
      totalQuestions: qs.length,
      attempts: attempts.length,
      answered: seenTotal,
      correct: correctTotal,
      accuracy: accuracy,
      coverage: coverage,
      readiness: readiness,
      streak: streak,
      daysStudied: Object.keys(daily).length,
      minutes: minutes,
      todayStat: todayStat,
      perChapter: perChapter,
      series: series,
      hardest: hardest,
      dueCount: due.length,
      dueIds: due,
      openMistakes: openMistakes.length,
      avgPercent: attempts.length ? attempts.reduce((s, a) => s + (a.percent || 0), 0) / attempts.length : 0,
      bestPercent: attempts.reduce((s, a) => Math.max(s, a.percent || 0), 0)
    };
  }

  /* ───────── heatmap n ngày gần nhất ───────── */
  function heatmapSeries(daily, days, endDate) {
    const out = [];
    const end = endDate || today();
    for (let i = days - 1; i >= 0; i--) {
      const d = addDays(end, -i);
      out.push({ date: d, answered: (daily[d] && daily[d].answered) || 0 });
    }
    return out;
  }

  /* ───────── cài đặt mặc định ───────── */
  function defaultSettings() {
    return {
      theme: 'light',
      passMark: 65,
      examMinutes: 60,
      dailyGoal: 20,
      instantFeedback: true,
      autoNext: true
    };
  }

  /* ───────── migrate dữ liệu v1 → v2 ───────── */
  function migrateV1(old) {
    const v2 = {
      version: 2,
      bankVersion: 0,
      settings: defaultSettings(),
      custom: [],
      hidden: [],
      progress: {},
      attempts: [],
      mistakes: {},
      daily: {},
      session: null
    };
    if (!old || typeof old !== 'object') return v2;

    const chNum = (s) => {
      const m = /(\d)/.exec(String(s || ''));
      return m ? Number(m[1]) : null;
    };

    (old.questions || []).forEach((q, i) => {
      v2.custom.push({
        id: q.id || 'c_' + i,
        text: q.text || '',
        options: Array.isArray(q.options) ? q.options.slice() : [],
        answer: Number(q.answer || 0),
        explanation: q.explanation || '',
        chapter: chNum(q.chapter)
      });
    });

    (old.attempts || []).forEach((a, i) => {
      const date = a.date || today();
      v2.attempts.push({
        id: a.id || 'a_' + i,
        at: date,
        date: date,
        mode: 'practice',
        label: a.name || 'Luyện tập (v1)',
        total: a.total || 0,
        correct: a.correct || 0,
        percent: a.percent || 0,
        passed: (a.percent || 0) >= 65,
        durationSec: (a.minutes || 0) * 60,
        perQ: []
      });
      if (!v2.daily[date]) v2.daily[date] = { answered: 0, correct: 0, minutes: 0 };
      v2.daily[date].answered += a.total || 0;
      v2.daily[date].correct += a.correct || 0;
      v2.daily[date].minutes += a.minutes || 0;
    });

    (old.mistakes || []).forEach((m) => {
      if (!m.qid) return;
      v2.mistakes[m.qid] = {
        count: 1,
        reason: m.reason || '',
        fixed: !!m.fixed,
        lastWrong: m.created || today()
      };
      if (!v2.progress[m.qid]) v2.progress[m.qid] = { seen: 0, correct: 0, box: 0, due: today(), lastSeen: m.created || today() };
      v2.progress[m.qid].box = 0;
      v2.progress[m.qid].due = m.created ? addDays(m.created, 1) : addDays(today(), 1);
    });

    (old.reviews || []).forEach((r) => {
      if (!r.qid) return;
      if (!v2.progress[r.qid]) v2.progress[r.qid] = { seen: 0, correct: 0, box: 0, due: today(), lastSeen: today() };
      v2.progress[r.qid].box = r.stage || 0;
      v2.progress[r.qid].due = r.next || today();
    });

    return v2;
  }

  /* ───────── bộ đếm chia theo thiết bị ─────────
     Mỗi bộ đếm giữ phần đóng góp của từng thiết bị trong `by`; tổng (seen/correct/
     answered/minutes/count) luôn = tổng các phần ⇒ merge nhiều máy là CỘNG DỒN chính xác
     và idempotent (đồng bộ nhiều lần không làm tăng số). */
  function shardsOf(entry, fields) {
    if (entry && entry.by && typeof entry.by === 'object') return entry.by;
    const legacy = {};
    (fields || []).forEach((f) => { legacy[f] = Number(entry && entry[f]) || 0; });
    return { legacy: legacy };
  }

  function sumShard(by, field) {
    return Object.keys(by || {}).reduce((s, k) => s + (Number((by[k] || {})[field]) || 0), 0);
  }

  function sumCounts(by) {
    return Object.keys(by || {}).reduce((s, k) => s + (Number(by[k]) || 0), 0);
  }

  function applyTotals(entry, by, fields) {
    entry.by = by;
    (fields || []).forEach((f) => { entry[f] = sumShard(by, f); });
    return entry;
  }

  function bumpProgress(p, dev, ok) {
    const e = p || {};
    const by = shardsOf(e, ['seen', 'correct']);
    const id = String(dev || 'unknown');
    if (!by[id]) by[id] = { seen: 0, correct: 0 };
    by[id].seen = (Number(by[id].seen) || 0) + 1;
    if (ok) by[id].correct = (Number(by[id].correct) || 0) + 1;
    return applyTotals(e, by, ['seen', 'correct']);
  }

  function bumpDaily(d, dev, patch) {
    const e = d || {};
    const fields = ['answered', 'correct', 'minutes'];
    const by = shardsOf(e, fields);
    const id = String(dev || 'unknown');
    if (!by[id]) by[id] = { answered: 0, correct: 0, minutes: 0 };
    fields.forEach((f) => {
      const n = Number((patch || {})[f]) || 0;
      if (n) by[id][f] = (Number(by[id][f]) || 0) + n;
    });
    return applyTotals(e, by, fields);
  }

  /* ghi 1 lần trả lời SAI: tăng bộ đếm của thiết bị, mở lại lỗi, xoá tombstone */
  function bumpMistake(m, dev, dateStr) {
    const e = m || {};
    const by = (e.by && typeof e.by === 'object') ? e.by : { legacy: Number(e.count) || 0 };
    const id = String(dev || 'unknown');
    by[id] = (Number(by[id]) || 0) + 1;
    e.by = by;
    e.count = sumCounts(by);
    e.lastWrong = dateStr || today();
    e.lastWrongAt = new Date().toISOString();   // mốc có giờ để merge phân xử chính xác
    e.fixed = false;
    e.fixedAt = '';
    e.deleted = false;
    e.deletedAt = '';
    return e;
  }

  /* thêm shard cho dữ liệu cũ (chưa có `by`) mà không đổi tổng */
  function normalizeShards(state) {
    if (!state || typeof state !== 'object') return state;
    const progress = state.progress || {};
    Object.keys(progress).forEach((k) => {
      const p = progress[k] || {};
      applyTotals(p, shardsOf(p, ['seen', 'correct']), ['seen', 'correct']);
      progress[k] = p;
    });
    const daily = state.daily || {};
    Object.keys(daily).forEach((k) => {
      const d = daily[k] || {};
      applyTotals(d, shardsOf(d, ['answered', 'correct', 'minutes']), ['answered', 'correct', 'minutes']);
      daily[k] = d;
    });
    const mistakes = state.mistakes || {};
    Object.keys(mistakes).forEach((k) => {
      const m = mistakes[k] || {};
      m.by = (m.by && typeof m.by === 'object') ? m.by : { legacy: Number(m.count) || 0 };
      m.count = sumCounts(m.by);
      if (m.reason === undefined) m.reason = '';
      if (m.reasonAt === undefined) m.reasonAt = '';
      if (m.fixed === undefined) m.fixed = false;
      if (m.fixedAt === undefined) m.fixedAt = '';
      if (m.lastWrong === undefined) m.lastWrong = '';
      if (m.lastWrongAt === undefined) m.lastWrongAt = '';
      if (m.deleted === undefined) m.deleted = false;
      if (m.deletedAt === undefined) m.deletedAt = '';
      mistakes[k] = m;
    });
    return state;
  }

  return {
    today: today,
    parseDate: parseDate,
    addDays: addDays,
    diffDays: diffDays,
    fmtDate: fmtDate,
    fmtDuration: fmtDuration,
    fmtMinutes: fmtMinutes,
    shuffle: shuffle,
    sample: sample,
    buildExam: buildExam,
    correctSet: correctSet,
    requiredCount: requiredCount,
    isMulti: isMulti,
    chosenSet: chosenSet,
    isEmptyChosen: isEmptyChosen,
    isComplete: isComplete,
    isCorrect: isCorrect,
    scoreExam: scoreExam,
    BOX_INTERVALS: BOX_INTERVALS,
    nextBox: nextBox,
    /* bộ đếm chia theo thiết bị */
    shardsOf: shardsOf,
    sumShard: sumShard,
    sumCounts: sumCounts,
    bumpProgress: bumpProgress,
    bumpDaily: bumpDaily,
    bumpMistake: bumpMistake,
    normalizeShards: normalizeShards,
    dueReviews: dueReviews,
    reviewQueue: reviewQueue,
    computeStats: computeStats,
    heatmapSeries: heatmapSeries,
    migrateV1: migrateV1,
    defaultSettings: defaultSettings,
    chapterLabel: chapterLabel,
    CHAPTER_NAMES: CHAPTER_NAMES
  };
});
