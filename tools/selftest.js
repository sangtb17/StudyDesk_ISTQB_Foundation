#!/usr/bin/env node
/**
 * selftest.js — kiểm thử core.js + bất biến của ngân hàng câu hỏi
 * Chạy: node tools/selftest.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const Core = require(path.join(ROOT, 'assets', 'core.js'));

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  fails.push(name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : ''));
}

function eq(name, actual, expected) {
  ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}

function near(name, actual, expected, tol) {
  ok(name, Math.abs(actual - expected) <= (tol === undefined ? 0.01 : tol), { actual, expected });
}

/* ═══════════ 1. ngày tháng ═══════════ */
eq('today() dạng YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(Core.today()), true);
eq('addDays +1', Core.addDays('2026-01-31', 1), '2026-02-01');
eq('addDays -1 qua năm', Core.addDays('2026-01-01', -1), '2025-12-31');
eq('addDays +30', Core.addDays('2026-02-01', 30), '2026-03-03');
eq('diffDays', Core.diffDays('2026-03-03', '2026-02-01'), 30);
eq('fmtDate', Core.fmtDate('2026-12-08'), '08/12/2026');
eq('fmtDuration 65s', Core.fmtDuration(65), '01:05');
eq('fmtDuration 3725s', Core.fmtDuration(3725), '1:02:05');

/* ═══════════ 2. chấm điểm ═══════════ */
const qs = [
  { id: 'a', answer: 0, options: ['x', 'y', 'z', 'w'] },
  { id: 'b', answer: 1, options: ['x', 'y', 'z', 'w'] },
  { id: 'c', answer: 2, options: ['x', 'y', 'z', 'w'] },
  { id: 'd', answer: 3, options: ['x', 'y', 'z', 'w'] }
];
let r = Core.scoreExam(qs, { a: 0, b: 1, c: 2, d: 3 }, 65);
eq('score 4/4', [r.correct, r.total, r.percent, r.passed], [4, 4, 100, true]);

r = Core.scoreExam(qs, { a: 0, b: 1, c: 2 }, 65);
eq('score bỏ trống 1 câu (75%)', [r.correct, r.total, Math.round(r.percent), r.passed], [3, 4, 75, true]);
eq('perQ câu bỏ trống ok=false', r.perQ.find((x) => x.qid === 'd').ok, false);
eq('perQ câu bỏ trống chosen=null', r.perQ.find((x) => x.qid === 'd').chosen, null);

r = Core.scoreExam([qs[0], qs[1]], { a: 0, b: 3 }, 65);
eq('50% không đạt mốc 65', [r.correct, r.passed], [1, false]);

const twenty = Array.from({ length: 20 }, (_, i) => ({ id: 'q' + i, answer: 1, options: ['a', 'b'] }));
const ans20 = {};
for (let i = 0; i < 13; i++) ans20['q' + i] = 1;
r = Core.scoreExam(twenty, ans20, 65);
eq('13/20 = 65% → passed', [r.correct, r.percent, r.passed], [13, 65, true]);

/* ═══════════ 2b. câu nhiều đáp án (chọn 2) ═══════════ */
const mq = { id: 'm', options: ['a', 'b', 'c', 'd'], answer: 0, answers: [0, 2], type: 'multi' };
eq('correctSet đọc answers', Core.correctSet(mq), [0, 2]);
eq('correctSet fallback answer (câu 1 đáp án)', Core.correctSet(qs[1]), [1]);
eq('isMulti', [Core.isMulti(mq), Core.isMulti(qs[1])], [true, false]);
eq('requiredCount', [Core.requiredCount(mq), Core.requiredCount(qs[1])], [2, 1]);
eq('chosenSet chuẩn hoá số', Core.chosenSet(2), [2]);
eq('chosenSet sắp xếp mảng', Core.chosenSet([3, 1]), [1, 3]);
eq('chosenSet null → rỗng', Core.chosenSet(null), []);
eq('isCorrect đủ 2 (khác thứ tự)', Core.isCorrect(mq, [2, 0]), true);
eq('isCorrect thiếu 1 → sai', Core.isCorrect(mq, [0]), false);
eq('isCorrect thừa 1 → sai', Core.isCorrect(mq, [0, 1, 2]), false);
eq('isCorrect chọn sai cặp → sai', Core.isCorrect(mq, [0, 1]), false);
eq('isComplete cần đủ 2', [Core.isComplete(mq, [0]), Core.isComplete(mq, [0, 2])], [false, true]);
eq('isEmptyChosen', [Core.isEmptyChosen(null), Core.isEmptyChosen([]), Core.isEmptyChosen([2])], [true, true, false]);

r = Core.scoreExam([mq], { m: [0, 2] }, 65);
eq('scoreExam multi đúng đủ', [r.correct, r.percent], [1, 100]);
r = Core.scoreExam([mq], { m: [2, 0] }, 65);
eq('scoreExam multi đảo thứ tự vẫn đúng', r.correct, 1);
r = Core.scoreExam([mq], { m: [0] }, 65);
eq('scoreExam multi thiếu đáp án → sai', [r.correct, r.perQ[0].chosen], [0, [0]]);
r = Core.scoreExam([mq], { m: [0, 1, 2] }, 65);
eq('scoreExam multi thừa đáp án → sai', r.correct, 0);
r = Core.scoreExam([mq], {}, 65);
eq('scoreExam multi bỏ trống → sai', [r.correct, r.perQ[0].chosen], [0, null]);

/* ═══════════ 3. chọn câu cho bài luyện ═══════════ */
const bankQs = [
  { id: 'q1', chapter: 1 }, { id: 'q2', chapter: 1 }, { id: 'q3', chapter: 2 },
  { id: 'q4', chapter: 3 }, { id: 'q5', chapter: 6 }, { id: 'q6', chapter: null }
];
const bankExams = [{ id: 'E1', qids: ['q4', 'q1', 'q3'] }];

let b = Core.buildExam({ mode: 'chapter', chapters: [1], questions: bankQs, shuffleQ: false });
eq('lọc theo chương 1', b.qids.slice().sort(), ['q1', 'q2']);

b = Core.buildExam({ mode: 'practice', chapters: [], count: 3, questions: bankQs, shuffleQ: false });
eq('giới hạn số câu', b.qids.length, 3);

b = Core.buildExam({ mode: 'examset', examId: 'E1', exams: bankExams, questions: bankQs });
eq('đề gốc giữ nguyên thứ tự', b.qids, ['q4', 'q1', 'q3']);

b = Core.buildExam({ mode: 'examset', examId: 'NOPE', exams: bankExams, questions: bankQs });
eq('đề không tồn tại → lỗi', !!b.error, true);

b = Core.buildExam({ mode: 'wrong', wrongIds: ['q2', 'q5'], questions: bankQs, shuffleQ: false });
eq('chế độ câu sai', b.qids.slice().sort(), ['q2', 'q5']);

b = Core.buildExam({ mode: 'chapter', chapters: [9], questions: bankQs });
eq('chương không có câu → lỗi', !!b.error, true);

/* ═══════════ 4. ôn tập cách quãng ═══════════ */
let nb = Core.nextBox(0, true, '2026-03-01');
eq('đúng lần 1: box 1, hẹn 3 ngày', [nb.box, nb.due], [1, '2026-03-04']);
nb = Core.nextBox(4, true, '2026-03-01');
eq('đúng ở box cao nhất: giữ box 4, hẹn 30 ngày', [nb.box, nb.due], [4, '2026-03-31']);
nb = Core.nextBox(3, false, '2026-03-01');
eq('sai: box về 0, hẹn 1 ngày', [nb.box, nb.due], [0, '2026-03-02']);
eq('BOX_INTERVALS', Core.BOX_INTERVALS, [1, 3, 7, 14, 30]);
eq('dueReviews lọc đúng hạn', Core.dueReviews({
  a: { due: '2026-03-01' }, b: { due: '2026-03-05' }, c: { due: '' }
}, '2026-03-02').sort(), ['a']);

/* hàng đợi ôn tập: quá hạn lâu nhất trước → hộp thấp trước; lọc theo ngày muốn ôn */
const rq = Core.reviewQueue({
  a: { due: '2026-03-01', box: 2 }, b: { due: '2026-03-01', box: 0 }, c: { due: '2026-02-28', box: 4 },
  d: { due: '2026-03-10', box: 1 }, e: { box: 0 }, f: null
}, '2026-03-02');
eq('reviewQueue lọc tới ngày + sắp ưu tiên', rq.map((x) => x.qid), ['c', 'b', 'a']);
eq('reviewQueue giữ due/box', [rq[0].due, rq[0].box], ['2026-02-28', 4]);
eq('reviewQueue an toàn null', Core.reviewQueue(null, '2026-03-02'), []);
eq('reviewQueue mặc định hôm nay', Core.reviewQueue({ a: { due: Core.today(), box: 0 } }).map((x) => x.qid), ['a']);
const dueBuilt = Core.buildExam({ mode: 'due', dueIds: ['c', 'b', 'a'], count: 2, shuffleQ: false });
eq('buildExam chế độ đến hạn cắt N theo thứ tự ưu tiên', dueBuilt.qids, ['c', 'b']);

/* ═══════════ 5. thống kê ═══════════ */
const todayStr = Core.today();
const yest = Core.addDays(todayStr, -1);
const daily = {};
daily[yest] = { answered: 10, correct: 7, minutes: 12 };
daily[todayStr] = { answered: 10, correct: 8, minutes: 9 };

const state = {
  settings: { passMark: 65 },
  progress: {
    q1: { seen: 4, correct: 3, box: 1, due: todayStr },
    q2: { seen: 2, correct: 2, box: 2, due: '2030-01-01' },
    q3: { seen: 2, correct: 0, box: 0, due: todayStr },
    q5: { seen: 0, correct: 0 }
  },
  attempts: [
    { date: yest, percent: 70, total: 10 },
    { date: todayStr, percent: 80, total: 10 }
  ],
  daily: daily,
  mistakes: { q3: { fixed: false }, q5: { fixed: true } }
};
const st = Core.computeStats(state, bankQs);
near('accuracy = 5/8', st.accuracy, 62.5);
near('coverage = 3/6', st.coverage, 50);
eq('streak 2 ngày', st.streak, 2);
eq('todayStat', st.todayStat, { answered: 10, correct: 8, minutes: 9 });
eq('openMistakes', st.openMistakes, 1);
eq('dueCount', st.dueCount, 2);
eq('attempts', st.attempts, 2);
ok('readiness trong 0..100', st.readiness >= 0 && st.readiness <= 100, st.readiness);
near('readiness công thức (0.5*75 + 0.3*50 + 0.2*100)', st.readiness, Math.round(0.5 * 75 + 0.3 * 50 + 0.2 * 100), 0);
eq('hardest xếp câu yếu nhất lên đầu', st.hardest[0].qid, 'q3');
eq('perChapter có nhóm chưa rõ chương', st.perChapter.some((c) => c.ch === 0), true);
eq('heatmap trả đủ số ngày', Core.heatmapSeries({}, 7).length, 7);

const emptySt = Core.computeStats({ settings: {}, progress: {}, attempts: [], daily: {}, mistakes: {} }, []);
eq('state rỗng không lỗi', [emptySt.accuracy, emptySt.coverage, emptySt.streak, emptySt.readiness], [0, 0, 0, 0]);

/* ═══════════ 6. migrate v1 → v2 ═══════════ */
const v1 = {
  questions: [{ id: 'x1', text: 'Q?', chapter: 'Chương 3', options: ['a', 'b'], answer: 1, explanation: 'e' }],
  attempts: [{ id: 'at1', date: '2026-01-05', name: 'Luyện Chương 1', chapter: 'Chương 1', total: 10, correct: 7, percent: 70, minutes: 8 }],
  mistakes: [{ id: 'm1', qid: 'x1', question: 'Q?', chapter: 'Chương 3', chosen: 0, answer: 1, created: '2026-01-05', reason: 'nhầm', fixed: false }],
  reviews: [{ id: 'r1', mid: 'm1', qid: 'x1', next: '2026-01-06', stage: 1, done: false }]
};
const mig = Core.migrateV1(v1);
eq('migrate: version 2', mig.version, 2);
eq('migrate: giữ câu hỏi cá nhân', [mig.custom.length, mig.custom[0].chapter], [1, 3]);
eq('migrate: giữ attempts', [mig.attempts.length, mig.attempts[0].percent], [1, 70]);
eq('migrate: mistakes theo qid', Object.keys(mig.mistakes), ['x1']);
eq('migrate: reason giữ nguyên', mig.mistakes.x1.reason, 'nhầm');
eq('migrate: reviews → progress.box', mig.progress.x1.box, 1);
eq('migrate: daily tổng hợp', mig.daily['2026-01-05'], { answered: 10, correct: 7, minutes: 8 });
eq('migrate: null an toàn', Core.migrateV1(null).version, 2);

/* ═══════════ 6b. đồng bộ Google Drive (assets/sync.js) ═══════════ */
const Sync = require(path.join(ROOT, 'assets', 'sync.js'));

const stateA = {
  bankVersion: 2,
  progress: { q1: { seen: 2, correct: 1, box: 1, due: '2026-03-05', lastSeen: '2026-03-01' } },
  attempts: [
    { id: 'a1', at: '2026-03-01T08:00:00.000Z', date: '2026-03-01', percent: 70, total: 10 },
    { id: 'a2', at: '2026-03-02T08:00:00.000Z', date: '2026-03-02', percent: 80, total: 10 }
  ],
  mistakes: { q1: { count: 1, reason: 'nhầm', fixed: false, lastWrong: '2026-03-01' } },
  daily: { '2026-03-01': { answered: 10, correct: 7, minutes: 12 } },
  custom: [{ id: 'c1', text: 'Q' }],
  hidden: ['q9']
};
const stateB = {
  progress: { q1: { seen: 3, correct: 3, box: 2, due: '2026-03-09', lastSeen: '2026-03-04' } },
  attempts: [
    { id: 'a2', at: '2026-03-02T08:00:00.000Z', date: '2026-03-02', percent: 80, total: 10 },
    { id: 'a3', at: '2026-03-04T08:00:00.000Z', date: '2026-03-04', percent: 90, total: 20 }
  ],
  mistakes: { q1: { count: 2, reason: '', fixed: true, lastWrong: '2026-03-04' }, q2: { count: 1, fixed: false } },
  daily: { '2026-03-01': { answered: 6, correct: 6, minutes: 20 }, '2026-03-04': { answered: 4, correct: 4, minutes: 5 } },
  custom: [{ id: 'c1', text: 'Q' }, { id: 'c2', text: 'Q2' }],
  hidden: ['q9', 'q10']
};
const docA = Sync.buildDoc(stateA, 'may-tinh');
const docB = Sync.buildDoc(stateB, 'dien-thoai');
const mergedDoc = Sync.mergeDocs(docA, docB);

eq('sync: 6 nhóm dữ liệu đồng bộ', Sync.FIELDS, ['progress', 'attempts', 'mistakes', 'daily', 'custom', 'hidden']);
eq('sync: buildDoc đóng đúng 6 nhóm', Object.keys(docA.data).sort(),
  ['attempts', 'custom', 'daily', 'hidden', 'mistakes', 'progress']);
eq('sync: attempts union theo id, sắp theo thời gian', mergedDoc.data.attempts.map((a) => a.id), ['a1', 'a2', 'a3']);
eq('sync: progress lấy bản mới hơn', [
  mergedDoc.data.progress.q1.seen, mergedDoc.data.progress.q1.correct,
  mergedDoc.data.progress.q1.box, mergedDoc.data.progress.q1.due, mergedDoc.data.progress.q1.lastSeen
], [3, 3, 2, '2026-03-09', '2026-03-04']);
eq('sync: daily không cộng dồn khi chưa có shard', [
  mergedDoc.data.daily['2026-03-01'].answered, mergedDoc.data.daily['2026-03-01'].correct,
  mergedDoc.data.daily['2026-03-01'].minutes
], [10, 7, 20]);
eq('sync: mistakes gộp count + giữ reason + fixed mới hơn', [
  mergedDoc.data.mistakes.q1.count, mergedDoc.data.mistakes.q1.reason,
  mergedDoc.data.mistakes.q1.fixed, mergedDoc.data.mistakes.q1.lastWrong
], [2, 'nhầm', true, '2026-03-04']);
eq('sync: mistakes giữ bản riêng của mỗi máy', Object.keys(mergedDoc.data.mistakes).sort(), ['q1', 'q2']);
eq('sync: custom union theo id', mergedDoc.data.custom.map((q) => q.id), ['c1', 'c2']);
eq('sync: hidden union', mergedDoc.data.hidden.slice().sort(), ['q10', 'q9']);
eq('sync: merge không sửa dữ liệu gốc', [docA.data.progress.q1.seen, stateB.progress.q1.seen], [2, 3]);
eq('sync: mergeDocs(null, null) an toàn', Sync.mergeDocs(null, null).data.attempts, []);

eq('sync: fingerprint ổn định', Sync.fingerprint(mergedDoc) === Sync.fingerprint(JSON.parse(JSON.stringify(mergedDoc))), true);
ok('sync: fingerprint đổi khi dữ liệu đổi', Sync.fingerprint(docA) !== Sync.fingerprint(docB));

const appliedState = Sync.applyData({ progress: {}, attempts: [], mistakes: {}, daily: {}, custom: [], hidden: [] }, mergedDoc.data);
eq('sync: applyData ghi đủ 6 nhóm', [appliedState.attempts.length, Object.keys(appliedState.progress).length], [3, 1]);
eq('sync: docStats đếm lượt thi', Sync.docStats(mergedDoc).attempts, 3);

const manyA = {
  attempts: Array.from({ length: 500 }, (_, i) => ({
    id: 'x' + i,
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
  }))
};
const manyB = { attempts: [{ id: 'zz', at: '2027-01-01T00:00:00.000Z' }] };
const capped = Sync.mergeDocs({ data: manyA }, { data: manyB }).data.attempts;
eq('sync: gộp 501 lượt → cắt còn 500', capped.length, 500);
eq('sync: sau khi cắt vẫn giữ lượt mới nhất', capped[capped.length - 1].id, 'zz');

/* ═══════════ 6c. bộ đếm chia theo thiết bị → đồng bộ nhiều máy chính xác ═══════════ */
const legacyState = Core.normalizeShards({
  progress: { q1: { seen: 2, correct: 1, box: 1, due: '2026-03-05', lastSeen: '2026-03-01' } },
  daily: { '2026-03-01': { answered: 4, correct: 3, minutes: 6 } },
  mistakes: { q1: { count: 2, reason: 'x', fixed: false, lastWrong: '2026-03-01' } }
});
eq('shard: legacy progress → by', legacyState.progress.q1.by, { legacy: { seen: 2, correct: 1 } });
eq('shard: legacy daily → by', legacyState.daily['2026-03-01'].by,
  { legacy: { answered: 4, correct: 3, minutes: 6 } });
eq('shard: legacy mistakes → by', legacyState.mistakes.q1.by, { legacy: 2 });
eq('shard: migrate không đổi tổng', [
  legacyState.progress.q1.seen, legacyState.progress.q1.correct,
  legacyState.daily['2026-03-01'].minutes, legacyState.mistakes.q1.count
], [2, 1, 6, 2]);
eq('shard: field mới có giá trị mặc định', [
  legacyState.mistakes.q1.fixedAt, legacyState.mistakes.q1.deleted, legacyState.mistakes.q1.deletedAt
], ['', false, '']);

const pShard = legacyState.progress.q1;
Core.bumpProgress(pShard, 'devA', true);
Core.bumpProgress(pShard, 'devA', false);
eq('bump progress: tổng = legacy + devA', [pShard.seen, pShard.correct], [4, 2]);
eq('bump progress: devA đếm riêng', pShard.by.devA, { seen: 2, correct: 1 });
eq('bump progress: giữ shard legacy', pShard.by.legacy, { seen: 2, correct: 1 });
const dShard = legacyState.daily['2026-03-01'];
Core.bumpDaily(dShard, 'devA', { answered: 2, correct: 2, minutes: 3 });
eq('bump daily: cộng dồn đúng', [dShard.answered, dShard.correct, dShard.minutes], [6, 5, 9]);
const mShard = legacyState.mistakes.q1;
Core.bumpMistake(mShard, 'devA', '2026-03-02');
eq('bump mistake: count = Σ by', mShard.count, 3);
eq('bump mistake: mở lại lỗi + lastWrong', [mShard.fixed, mShard.lastWrong], [false, '2026-03-02']);

/* hai máy làm song song trong cùng ngày */
const devAState = {
  progress: { q1: { seen: 2, correct: 1, box: 1, due: '2026-03-05', lastSeen: '2026-03-01', by: { devA: { seen: 2, correct: 1 } } } },
  daily: { '2026-03-01': { answered: 7, correct: 5, minutes: 13, by: { devA: { answered: 7, correct: 5, minutes: 13 } } } },
  mistakes: { q1: { count: 2, by: { devA: 2 }, reason: '', fixed: false, lastWrong: '2026-03-01' } }
};
const devBState = {
  progress: { q1: { seen: 1, correct: 1, box: 3, due: '2026-03-09', lastSeen: '2026-03-06', by: { devB: { seen: 1, correct: 1 } } } },
  daily: { '2026-03-01': { answered: 2, correct: 2, minutes: 4, by: { devB: { answered: 2, correct: 2, minutes: 4 } } } },
  mistakes: { q1: { count: 1, by: { devB: 1 }, reason: '', fixed: false, lastWrong: '2026-03-06' } }
};
const docDevA = Sync.buildDoc(devAState, 'devA');
const docDevB = Sync.buildDoc(devBState, 'devB');
const merged2 = Sync.mergeDocs(docDevA, docDevB);
eq('2 máy: số lần sai cộng dồn', merged2.data.mistakes.q1.count, 3);
eq('2 máy: số câu đã làm cộng dồn', [merged2.data.progress.q1.seen, merged2.data.progress.q1.correct], [3, 2]);
eq('2 máy: phút học cộng dồn', [
  merged2.data.daily['2026-03-01'].minutes, merged2.data.daily['2026-03-01'].answered
], [17, 9]);
eq('2 máy: lịch ôn lấy bản mới hơn', [
  merged2.data.progress.q1.box, merged2.data.progress.q1.due
], [3, '2026-03-09']);
eq('2 máy: bất biến count = Σ by', merged2.data.mistakes.q1.count,
  Object.keys(merged2.data.mistakes.q1.by).reduce((s, k) => s + merged2.data.mistakes.q1.by[k], 0));
eq('2 máy: bất biến seen = Σ by.seen', merged2.data.progress.q1.seen,
  Object.keys(merged2.data.progress.q1.by).reduce((s, k) => s + merged2.data.progress.q1.by[k].seen, 0));
eq('2 máy: bất biến minutes = Σ by.minutes', merged2.data.daily['2026-03-01'].minutes,
  Object.keys(merged2.data.daily['2026-03-01'].by).reduce((s, k) => s + merged2.data.daily['2026-03-01'].by[k].minutes, 0));
eq('2 máy: merge idempotent (đồng bộ lặp lại không tăng số)',
  JSON.stringify(Sync.mergeDocs(merged2, docDevB).data), JSON.stringify(merged2.data));
eq('2 máy: gộp thêm máy thứ 3 vẫn đúng', Sync.mergeDocs(merged2, Sync.buildDoc(
  { mistakes: { q1: { count: 1, by: { devC: 1 }, lastWrong: '2026-03-07' } } }, 'devC'
)).data.mistakes.q1.count, 4);

/* khắc phục / xoá / sai lại: sự kiện mới hơn thắng */
const fixedDoc = Sync.buildDoc({ mistakes: { q1: { count: 1, by: { devA: 1 }, fixed: true, fixedAt: '2026-03-05T10:00:00.000Z', lastWrong: '2026-03-01' } } }, 'devA');
const openDoc = Sync.buildDoc({ mistakes: { q1: { count: 1, by: { devB: 1 }, fixed: false, fixedAt: '', lastWrong: '2026-03-01' } } }, 'devB');
const fixedMerged = Sync.mergeDocs(fixedDoc, openDoc).data.mistakes.q1;
eq('khắc phục: bản đánh dấu sau thắng', [fixedMerged.fixed, fixedMerged.count], [true, 2]);
eq('khắc phục: sai lại sau đó → mở lại', Sync.mergeDocs(fixedDoc, Sync.buildDoc(
  { mistakes: { q1: { count: 1, by: { devB: 1 }, fixed: false, lastWrong: '2026-03-09' } } }, 'devB'
)).data.mistakes.q1.fixed, false);
const tombDoc = Sync.buildDoc({ mistakes: { q1: { count: 1, by: { devC: 1 }, deleted: true, deletedAt: '2026-03-10T00:00:00.000Z', lastWrong: '2026-03-01' } } }, 'devC');
eq('xoá: tombstone thắng bản cũ', Sync.mergeDocs(tombDoc, fixedDoc).data.mistakes.q1.deleted, true);
eq('xoá: tombstone vẫn giữ tổng số lần sai', Sync.mergeDocs(tombDoc, fixedDoc).data.mistakes.q1.count, 2);
eq('openMistakes bỏ qua tombstone', Core.computeStats({
  settings: {}, progress: {}, attempts: [], daily: {},
  mistakes: { a: { deleted: true, fixed: false }, b: { fixed: false }, c: { fixed: true } }
}, []).openMistakes, 1);

/* ── so sánh máy này ↔ Drive (summaryOf / diffDocs) ── */
const sumA = Sync.summaryOf(docDevA.data);
eq('summaryOf: sổ lỗi / lượt thi / câu đã làm', [
  sumA.mistakesOpen, sumA.mistakesAll, sumA.attempts, sumA.questions
], [1, 1, 0, 1]);
const remoteMixed = Sync.buildDoc({
  mistakes: {
    q1: { count: 1, by: { devB: 1 }, fixed: true, fixedAt: '2026-03-07T00:00:00.000Z', lastWrong: '2026-03-01' },
    q2: { count: 1, by: { devB: 1 }, lastWrong: '2026-03-06' }
  }
}, 'devB');
const diffMixed = Sync.diffDocs(docDevA, remoteMixed);
eq('diffDocs: câu chỉ có ở máy này', diffMixed.onlyLocal, []);
eq('diffDocs: câu chỉ có trên Drive', diffMixed.onlyRemote, ['q2']);
eq('diffDocs: câu khác trạng thái khắc phục', diffMixed.stateDiff.map((x) => x.qid), ['q1']);
eq('diffDocs: sau khi gộp đủ 2 câu, còn 1 câu chưa khắc phục', [
  diffMixed.merged.mistakesAll, diffMixed.merged.mistakesOpen
], [2, 1]);
eq('diffDocs: Drive trống → mọi câu nằm ở máy này', Sync.diffDocs(docDevA, null).onlyLocal, ['q1']);

/* ── merge lỗi phải ĐỐI XỨNG & HỘI TỤ (2 máy không đảo trạng thái qua lại) ── */
const legacyFixed = { mistakes: { q1: { count: 1, by: { devA: 1 }, fixed: true, fixedAt: '', lastWrong: '2026-03-01' } } };
const legacyOpen = { mistakes: { q1: { count: 1, by: { devB: 1 }, fixed: false, fixedAt: '', lastWrong: '2026-03-01' } } };
const mAB = Sync.mergeDocs(Sync.buildDoc(legacyFixed, 'devA'), Sync.buildDoc(legacyOpen, 'devB')).data.mistakes.q1;
const mBA = Sync.mergeDocs(Sync.buildDoc(legacyOpen, 'devB'), Sync.buildDoc(legacyFixed, 'devA')).data.mistakes.q1;
eq('đối xứng: hoà không mốc → "đã khắc phục" thắng', [mAB.fixed, mBA.fixed], [true, true]);
eq('đối xứng: count vẫn cộng dồn 2 máy', [mAB.count, mBA.count], [2, 2]);

const fixAfter = { mistakes: { q1: { count: 1, by: { devA: 1 }, fixed: true, fixedAt: '2026-03-07T10:00:00.000Z', lastWrong: '2026-03-01' } } };
const wrongBefore = { mistakes: { q1: { count: 1, by: { devB: 1 }, fixed: false, fixedAt: '', lastWrong: '2026-03-06', lastWrongAt: '2026-03-06T09:00:00.000Z' } } };
const wrongAfterFix = { mistakes: { q1: { count: 1, by: { devC: 1 }, fixed: false, fixedAt: '', lastWrong: '2026-03-08', lastWrongAt: '2026-03-08T09:00:00.000Z' } } };
eq('sửa SAU lần sai cuối → đã khắc phục (cả 2 thứ tự)', [
  Sync.mergeDocs(Sync.buildDoc(fixAfter, 'devA'), Sync.buildDoc(wrongBefore, 'devB')).data.mistakes.q1.fixed,
  Sync.mergeDocs(Sync.buildDoc(wrongBefore, 'devB'), Sync.buildDoc(fixAfter, 'devA')).data.mistakes.q1.fixed
], [true, true]);
eq('sai lại SAU khi sửa → mở lại (cả 2 thứ tự)', [
  Sync.mergeDocs(Sync.buildDoc(fixAfter, 'devA'), Sync.buildDoc(wrongAfterFix, 'devC')).data.mistakes.q1.fixed,
  Sync.mergeDocs(Sync.buildDoc(wrongAfterFix, 'devC'), Sync.buildDoc(fixAfter, 'devA')).data.mistakes.q1.fixed
], [false, false]);

const unfixedLater = { mistakes: { q1: { count: 1, by: { devA: 1 }, fixed: false, fixedAt: '2026-03-09T10:00:00.000Z', lastWrong: '2026-03-01' } } };
eq('bấm "Mở lại" (có mốc) → không bị bật lại', [
  Sync.mergeDocs(Sync.buildDoc(unfixedLater, 'devA'), Sync.buildDoc(legacyFixed, 'devB')).data.mistakes.q1.fixed,
  Sync.mergeDocs(Sync.buildDoc(legacyFixed, 'devB'), Sync.buildDoc(unfixedLater, 'devA')).data.mistakes.q1.fixed
], [false, false]);

const deleteAt = { mistakes: { q1: { count: 1, by: { devA: 1 }, deleted: true, deletedAt: '2026-03-02T10:00:00.000Z', lastWrong: '2026-03-01' } } };
eq('xoá lỗi → ẩn; sai lại sau đó → hiện lại', [
  Sync.mergeDocs(Sync.buildDoc(deleteAt, 'devA'), Sync.buildDoc(legacyFixed, 'devB')).data.mistakes.q1.deleted,
  Sync.mergeDocs(Sync.buildDoc(deleteAt, 'devA'), Sync.buildDoc(wrongAfterFix, 'devC')).data.mistakes.q1.deleted
], [true, false]);

/* mô phỏng 2 máy đẩy/kéo 3 vòng → phải hội tụ về cùng trạng thái */
let devAState2 = { mistakes: { q1: { count: 2, by: { devA: 2 }, fixed: false, lastWrong: '2026-03-01' } } };
let devBState2 = { mistakes: { q1: { count: 1, by: { devB: 1 }, fixed: true, lastWrong: '2026-03-01' } } };
let cloudDoc = null;
for (let i = 0; i < 3; i++) {
  devAState2 = Sync.mergeDocs(Sync.buildDoc(devAState2, 'devA'), cloudDoc).data;   // A kéo + gộp
  cloudDoc = Sync.buildDoc(devAState2, 'devA');                                    // A đẩy
  devBState2 = Sync.mergeDocs(Sync.buildDoc(devBState2, 'devB'), cloudDoc).data;   // B kéo + gộp
  cloudDoc = Sync.buildDoc(devBState2, 'devB');                                    // B đẩy
}
eq('hội tụ: 3 vòng push/pull → 2 máy + Drive cùng trạng thái', [
  devAState2.mistakes.q1.fixed, devBState2.mistakes.q1.fixed, cloudDoc.data.mistakes.q1.fixed
], [true, true, true]);
eq('hội tụ: số lần sai cộng dồn đúng và không tăng thêm', [
  devAState2.mistakes.q1.count, devBState2.mistakes.q1.count, cloudDoc.data.mistakes.q1.count
], [3, 3, 3]);

/* ═══════════ 7. bất biến ngân hàng câu hỏi ═══════════ */
global.window = {};
require(path.join(ROOT, 'assets', 'bank.js'));
const bank = global.window.ISTQB_BANK;

ok('bank tồn tại', !!bank && Array.isArray(bank.questions), typeof bank);
ok('bank có >= 600 câu', bank.questions.length >= 600, bank.questions.length);
ok('bank có >= 20 đề full', bank.exams.filter((e) => e.kind === 'exam').length >= 20, bank.exams.length);

const ids = new Set();
let badAnswer = 0, badOptions = 0, leftoverMarker = 0, dupId = 0, emptyText = 0;
for (const q of bank.questions) {
  if (ids.has(q.id)) dupId++;
  ids.add(q.id);
  if (!(q.answer >= 0 && q.answer < q.options.length)) badAnswer++;
  if (!Array.isArray(q.options) || q.options.length < 2) badOptions++;
  if (/Đáp án đúng|DAP AN DUNG|BAN DA CHON|Thí sinh đã chọn/.test(q.text + ' ' + q.options.join(' '))) leftoverMarker++;
  if (!q.text || q.text.length < 3) emptyText++;
}
eq('không có id trùng', dupId, 0);
eq('mọi đáp án trong phạm vi option', badAnswer, 0);
eq('mọi câu có >=2 option', badOptions, 0);
eq('không sót marker trong nội dung', leftoverMarker, 0);
eq('không có câu rỗng', emptyText, 0);

const badChapter = bank.questions.filter((q) => q.chapter !== null && !(q.chapter >= 1 && q.chapter <= 6));
eq('chapter thuộc 1..6 hoặc null', badChapter.length, 0);

/* câu nhiều đáp án: answers hợp lệ, type khớp, answer = answers[0] */
let badAnswers = 0, badType = 0, multiQuestions = 0, multiInExamSets = 0;
const multiIds = new Set();
for (const q of bank.questions) {
  const ans = q.answers;
  if (!Array.isArray(ans) || !ans.length) { badAnswers++; continue; }
  if (ans.some((i) => !(i >= 0 && i < q.options.length))) badAnswers++;
  if (new Set(ans).size !== ans.length) badAnswers++;
  if (q.answer !== ans[0]) badAnswers++;
  if (q.type !== (ans.length >= 2 ? 'multi' : 'single')) badType++;
  if (ans.length >= 2) { multiQuestions++; multiIds.add(q.id); }
}
eq('mọi câu có answers hợp lệ (phạm vi, không trùng, answer = answers[0])', badAnswers, 0);
eq('type khớp với số đáp án đúng', badType, 0);
ok('có câu nhiều đáp án', multiQuestions >= 10, multiQuestions);
for (const ex of bank.exams) if (ex.qids.some((qid) => multiIds.has(qid))) multiInExamSets++;
ok('đề gốc có chứa câu nhiều đáp án', multiInExamSets >= 1, multiInExamSets);

let missingFromExams = 0;
let examTotalQ = 0;
for (const ex of bank.exams) {
  for (const qid of ex.qids) {
    examTotalQ++;
    if (!ids.has(qid)) missingFromExams++;
  }
}
eq('qids trong đề đều tồn tại', missingFromExams, 0);
ok('tổng câu trong các đề > 0', examTotalQ > 0, examTotalQ);

const missingImg = [];
for (const q of bank.questions) {
  const tokens = (q.text + ' ' + q.options.join(' ')).match(/\[\[IMG:([^\]]+)\]\]/g) || [];
  for (const t of tokens) {
    const name = t.replace(/^\[\[IMG:/, '').replace(/\]\]$/, '');
    if (!fs.existsSync(path.join(ROOT, 'assets', 'img', name))) missingImg.push(name);
  }
}
eq('mọi ảnh được tham chiếu đều tồn tại', missingImg.length, 0);

const withImg = bank.questions.filter((q) => q.imgs.length).length;
ok('có câu hỏi kèm hình', withImg > 0, withImg);

const b2 = Core.buildExam({ mode: 'examset', examId: bank.exams[0].id, exams: bank.exams, questions: bank.questions });
eq('buildExam trên bank thật trả đúng số câu', b2.qids.length, bank.exams[0].qids.length);

/* ═══════════ tổng kết ═══════════ */
console.log('');
console.log('──────────────────────────────────────────────');
console.log(`Câu hỏi ngân hàng : ${bank.questions.length} (${withImg} câu có hình)`);
console.log(`Bộ đề            : ${bank.exams.length} (${bank.exams.filter((e) => e.kind === 'exam').length} đề full)`);
console.log('──────────────────────────────────────────────');
if (fails.length === 0) {
  console.log(`✔ PASS ${pass}/${pass} kiểm tra`);
  process.exit(0);
} else {
  console.log(`✖ FAIL ${fails.length} / ${pass + fails.length} kiểm tra:`);
  fails.forEach((f) => console.log('   - ' + f));
  process.exit(1);
}
