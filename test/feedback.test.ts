import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { filePlanningSource, sqlitePlanningSource } from '../src/data.ts';
import type { PlanningInput, UserCourse } from '../src/data.ts';
import { afterCompletion, afterCourseUpdate, afterUserAdjust, applyCompletion, markMissed, nextSpeed, parseCompletion,
  completionPercent, releasedSlotAvailability, rescheduleScope, reviewDeadline, reviewEstimate, updateUserCourse } from '../src/feedback.ts';
import type { Block, FeedbackTask } from '../src/feedback.ts';
import { GeminiLlmService } from '../src/llm.ts';
import { planHistory } from '../src/plan-history.ts';
import { planFromDraft } from '../src/planner.ts';
import type { PlanDraft } from '../src/planner.ts';
import { MASTERY_MULT, estimatedMinutes, speedFor } from '../src/estimate.ts';
import { createPlanningServer } from '../src/server.ts';
import { withLocalServer } from './local-server.ts';

const userId = 'u_0001';

test('independent progress accepts repeated reports and downward corrections without learning time', () => {
  const at = new Date('2026-11-24T01:00:00Z');
  let current = task({ task_id: 'progress' });
  let blocks: Block[] = [{ task_id: current.task_id, user_id: userId, block_id: 'future',
    date: '2026-11-25', start_time: '10:00', end_time: '11:00', status: 'planned' }];
  for (const [i, percent] of [0, 45, 45, 20, 100, 60].entries()) {
    const body = { cumulative_completion_percent: percent, request_id: `request-${i}` };
    const report = parseCompletion(current, body, at, blocks);
    assert.equal(report.actual_minutes, null);
    const before = structuredClone(state());
    assert.deepEqual(updateUserCourse(before, current, report, at).state, before);
    ({ task: current, blocks } = applyCompletion(current, blocks, report, at));
    assert.equal(current.status, percent === 100 ? 'done' : 'scheduled');
    const retry = applyCompletion(current, blocks, report, at);
    assert.equal(retry.task.completions.length, i + 1);
    assert.equal(blocks[0].status, percent === 100 ? 'cancelled' : 'planned');
    assert.equal(blocks[0].released_by_completion, percent === 100 ? true : undefined);
  }
  for (const value of [-1, 101, 1.5, '60', null]) {
    assert.throws(() => parseCompletion(current, { cumulative_completion_percent: value, request_id: 'bad' }, at), /0–100/);
  }
});
const ds = 'self_data-structures';

test('progress metadata is optional, validated and part of the retry identity', () => {
  const at = new Date('2026-11-24T01:00:00Z');
  const current = task({ task_id: 'metadata' });
  const body = { cumulative_completion_percent: 50, request_id: 'metadata', actual_minutes: 28, difficulty: 4, understanding: 2 };
  const report = parseCompletion(current, body, at);
  assert.deepEqual([report.actual_minutes, report.difficulty, report.understanding], [28, 4, { _all: 2 }]);
  const applied = applyCompletion(current, [], report, at);
  assert.equal(applyCompletion(applied.task, [], parseCompletion(current, body, at), at).task.completions.length, 1);
  assert.throws(() => applyCompletion(applied.task, [], parseCompletion(current, { ...body, actual_minutes: 29 }, at), at), /請求識別/);
  for (const metadata of [{ actual_minutes: 0 }, { actual_minutes: 1.5 }, { difficulty: 6 },
    { understanding: [] }, { understanding: {} }, { understanding: { Ch99: 3 } }, { understanding: 0 }]) {
    assert.throws(() => parseCompletion(current, { ...body, ...metadata }, at));
  }
});
const dataDir = new URL('data/', import.meta.url);
const fixtures = filePlanningSource({
  courses: (await readdir(dataDir)).filter(name => /^2_course\..+\.json$/.test(name)).sort().map(name => new URL(name, dataDir)),
  userState: new URL('3_user_state.json', dataDir),
});

function task(over: Partial<FeedbackTask> & { task_id: string }): FeedbackTask {
  return {
    user_id: userId, course_key: ds, assessment_id: 'final', type: 'reading', title: over.task_id, chapters: ['Ch11'],
    deadline: '2026-12-21', estimate: { base_minutes: 60, difficulty_mult: 1, familiarity_mult: 1, speed_factor: 1, minutes: 60 },
    status: 'scheduled', completions: [], ...over,
  };
}

function state(over: Partial<UserCourse> = {}): UserCourse & Record<string, unknown> {
  return {
    schema_version: '1.5', user_id: userId, course_key: ds, active: true, familiarity: 3, difficulty: 4, target_grade: 85,
    speed: { default: { factor: 1, samples: 0 }, by_task_type: {} }, chapter_mastery: {}, ...over,
  } as UserCourse & Record<string, unknown>;
}

test('reading speed follows actual time with a moving average and stays in bounds', () => {
  // 0.7 × 1.0 + 0.3 × (1.0 × 70/45) ≈ 1.17（第一筆也用移動平均，避免一次異常就大幅改變）
  assert.deepEqual(nextSpeed({ factor: 1, samples: 0 }, 45, 70), { factor: 1.17, samples: 1 });
  assert.deepEqual(nextSpeed({ factor: 1, samples: 5 }, 45, 70), { factor: 1.17, samples: 6 });
  // 預估當時用的係數是 1.5，觀察到的係數 = 1.5 × 70/45
  assert.deepEqual(nextSpeed({ factor: 1, samples: 5 }, 45, 70, 1.5), { factor: 1.4, samples: 6 });
  assert.equal(nextSpeed({ factor: 1, samples: 0 }, 60, 6000).factor, 1.45, '比值上限 2.5');
  assert.equal(nextSpeed({ factor: 1, samples: 0 }, 60, 1).factor, 0.82, '比值下限 0.4');
  assert.equal(nextSpeed({ factor: 2.9, samples: 3 }, 60, 150).factor, 3, '係數上限 3');
});

test('completion input is validated and records the estimate at report time', () => {
  const t = task({ task_id: 't1', chapters: ['Ch8', 'Ch9'], deadline: '2026-11-24' });
  const now = new Date('2026-11-24T15:30:00Z'); // 台灣時間 11/24 23:30，仍在期限內
  const c = parseCompletion(t, { actual_minutes: 90, difficulty: 4, understanding: { Ch8: 2 }, need_review: false }, now);
  assert.deepEqual([c.estimated_minutes, c.on_time, c.block_id, c.comment], [60, true, null, null]);
  assert.equal(parseCompletion(t, { actual_minutes: 30, difficulty: 3, understanding: 4,
    completed_at: '2026-11-24T16:30:00Z' }, now).on_time, false, '台灣時間已是 11/25');
  assert.deepEqual(parseCompletion(t, { actual_minutes: 30, difficulty: 3, understanding: 4 }, now).understanding, { _all: 4 });
  for (const [body, pattern] of [
    [{ actual_minutes: 0, difficulty: 3, understanding: 3 }, /actual_minutes/],
    [{ actual_minutes: 30, difficulty: 6, understanding: 3 }, /difficulty/],
    [{ actual_minutes: 30, difficulty: 3, understanding: { Ch1: 3 } }, /不包含章節 Ch1/],
    [{ actual_minutes: 30, difficulty: 3, understanding: { Ch8: 0 } }, /Ch8 的理解程度/],
    [{ actual_minutes: 30, difficulty: 3 }, /understanding/],
  ] as const) assert.throws(() => parseCompletion(t, body, now), pattern);
});

test('per-block reports finish the task only after every block is done', () => {
  const t = task({ task_id: 't1' });
  const blocks: Block[] = ['b1', 'b2'].map(id => ({ block_id: id, task_id: 't1', user_id: userId, date: '2026-11-20',
    start_time: id === 'b1' ? '19:00' : '20:00', end_time: id === 'b1' ? '19:50' : '20:50', status: 'planned' }));
  const now = new Date('2026-11-20T13:00:00Z');
  const c = (block_id: string | null) => ({ ...parseCompletion(t, { actual_minutes: 50, difficulty: 3, understanding: 4 }, now), block_id });
  const first = applyCompletion(t, blocks, c('b1'), now);
  assert.equal(first.task.status, 'scheduled');
  assert.deepEqual(first.blocks.map(b => b.status), ['done', 'planned']);
  const second = applyCompletion(first.task, first.blocks, c('b2'), now);
  assert.equal(second.task.status, 'done');
  assert.equal(second.task.completions.length, 2);
  assert.throws(() => applyCompletion(second.task, second.blocks, c(null), now), /done，不能再回報/);
  assert.throws(() => applyCompletion(t, blocks, c('other'), now), /不屬於這個任務/);
});

test('block percentages edit one stable slot and never complete unplaced work', () => {
  const at = new Date('2026-11-20T01:00:00Z');
  const original = task({ task_id: 'split' });
  const initial: Block[] = ['b1', 'b2'].map((block_id, i) => ({ block_id, task_id: original.task_id,
    user_id: userId, date: '2026-11-21', start_time: i ? '15:30' : '15:00', end_time: i ? '16:00' : '15:30', status: 'planned' }));
  let current = original, blocks = initial;
  const report = (id: string, value: number, request: string) => parseCompletion(current, {
    block_id: id, block_completion_percent: value, request_id: request,
  }, at, blocks);
  const first = report('b1', 60, 'one');
  ({ task: current, blocks } = applyCompletion(current, blocks, first, at));
  assert.equal(blocks[0].completion_percent, 60);
  assert.equal(blocks[1], initial[1]);
  assert.equal(current.completions[0].estimated_minutes, 30);
  assert.equal(completionPercent(current), undefined);
  assert.equal(applyCompletion(current, blocks, report('b1', 60, 'one'), at).task, current);
  assert.throws(() => applyCompletion(current, blocks, report('b2', 60, 'one'), at), /請求識別/);
  assert.throws(() => applyCompletion(current, blocks, report('b1', 61, 'one'), at), /請求識別/);
  const bothKeys = { cumulative_completion_percent: 100, block_completion_percent: 50, block_id: 'b1', request_id: 'bad' };
  assert.throws(() => parseCompletion(current, bothKeys, at, blocks));
  for (const value of [-1, 101, 40.5, '30', null]) {
    assert.throws(() => parseCompletion(current, { block_id: 'b1', block_completion_percent: value, request_id: 'bad' }, at, blocks));
  }
  assert.throws(() => report('absent', 10, 'absent'), /不屬於/);
  assert.throws(() => parseCompletion(current, { block_id: 'b1', block_completion_percent: 80 }, at, blocks), /request_id/);
  ({ task: current, blocks } = applyCompletion(current, blocks, report('b1', 100, 'finish-one'), at));
  assert.equal(current.status, 'scheduled');
  const finish = report('b2', 100, 'finish-two');
  assert.notEqual(applyCompletion({ ...current, unplaced_minutes: 15 }, blocks, finish, at).task.status, 'done');
  assert.notEqual(applyCompletion(original, [initial[1]], finish, at).task.status, 'done');
  const afterAdjustment = { ...original, remaining_minutes: 30, estimate: { ...original.estimate, minutes: 50 },
    completions: [first] };
  assert.equal(applyCompletion(afterAdjustment, [initial[1]], finish, at).task.status, 'done');
  ({ task: current, blocks } = applyCompletion(current, blocks, finish, at));
  assert.equal(current.status, 'done');
  ({ task: current, blocks } = applyCompletion(current, blocks, report('b1', 25, 'correct'), at));
  assert.deepEqual(blocks.map(b => [b.block_id, b.status, b.completion_percent]), [['b1', 'planned', 25], ['b2', 'done', 100]]);
  assert.equal(current.status, 'scheduled');
  // The original request remains idempotent even after the slot moves in a replan.
  const replay = parseCompletion(current, { block_id: 'b1', block_completion_percent: 60, request_id: 'one' }, at, []);
  assert.equal(applyCompletion(current, [], replay, at).task, current);
});

test('correcting old whole completion restores available slots and keeps changed calendars or bookings intact', () => {
  const at = new Date('2026-11-20T01:00:00Z');
  const current = task({ task_id: 'old', status: 'done', completions: [{ cumulative_completion_percent: 100,
    completed_at: at.toISOString(), request_id: 'whole' }] });
  const slot = { user_id: userId, date: '2026-11-21', start_time: '10:00', end_time: '10:30', status: 'cancelled',
    task_id: 'old', released_by_completion: true };
  const blocks: Block[] = [{ ...slot, block_id: 'occupied' }, { ...slot, date: '2026-11-22', block_id: 'free' },
    { ...slot, date: '2026-11-23', block_id: 'calendar' }, { ...slot, task_id: 'other', block_id: 'new',
      start_time: '10:20', end_time: '11:00', status: 'planned', released_by_completion: undefined }];
  const snapshot = (body: object) => parseCompletion(current, { request_id: 'correct', ...body }, at, blocks);
  const corrected = applyCompletion(current, blocks, snapshot({ cumulative_completion_percent: 40 }), at, b => b.block_id !== 'calendar');
  assert.deepEqual(corrected.blocks.map(b => b.status), ['cancelled', 'planned', 'cancelled', 'planned']);
  assert.equal(corrected.blocks[1].released_by_completion, undefined);
  const one = applyCompletion(current, blocks, snapshot({ block_id: 'free', block_completion_percent: 40 }), at);
  assert.deepEqual(one.blocks.map(b => b.status), ['cancelled', 'planned', 'cancelled', 'planned']);
  assert.equal(completionPercent(one.task), undefined);
  assert.equal(one.task.status, 'pending');
  const restored = applyCompletion(one.task, one.blocks.filter(b => b.task_id === current.task_id),
    snapshot({ cumulative_completion_percent: 40, request_id: 'restore-remaining' }), at);
  assert.equal(restored.task.status, 'scheduled');
  assert.ok(restored.blocks.every(b => b.status === 'planned'));
  for (const percent of [50, 100]) {
    const occupied = applyCompletion(current, blocks, snapshot({ block_id: 'occupied', block_completion_percent: percent }), at);
    assert.deepEqual(occupied.blocks[0], { ...blocks[0], completion_percent: percent });
    assert.equal(occupied.blocks[3], blocks[3]);
  }
});

test('releasing and restoring a slot respects the current scheduling rules and course dates', async () => {
  const input = await fixtures.load(userId);
  const current = task({ task_id: 'restore', deadline: '2026-12-25', assessment_id: null });
  const course = input.courses.find(c => c.course_key === ds)!;
  const date = '2026-11-22';
  const scope = { from: date, to: date, course_keys: [] };
  const target: Block = { task_id: 'restore', user_id: userId, block_id: 'released', date, start_time: '19:00', end_time: '19:30' };
  input.user.availability = [{ ...input.user.availability[0], valid_from: null, valid_to: null, weekly_slots: [{
    weekday: 7, start_time: '18:00', end_time: '23:00' }], daily_max_minutes: 60, session_minutes: 45, break_minutes: 10 }];
  input.user.date_overrides = [];
  input.calendar_events = [];
  for (const c of input.courses) c.course.sessions = [];
  const can = (occupied: Block[] = []) => releasedSlotAvailability(input, current, scope)(target, occupied);
  const other = (start_time: string, end_time: string) => ({ ...target, block_id: 'other', task_id: 'other', start_time, end_time });
  assert.equal(can([other('19:40', '20:10')]), true);
  assert.equal(can([other('19:35', '20:05')]), false, 'rest period is too short');
  assert.equal(can([other('20:00', '20:45')]), false, 'daily study time is already committed');
  input.user.availability[0].session_minutes = 20;
  assert.equal(can(), false);
  input.user.availability[0].session_minutes = 45;
  current.assessment_id = 'removed';
  assert.equal(can(), false);
  current.assessment_id = course.assessments[0].id;
  course.assessments[0].date.value = '2026-11-21';
  assert.equal(can(), false);
  current.assessment_id = null;
  course.end_date = '2026-11-21';
  assert.equal(can(), false);
  course.end_date = '2026-12-25';
  input.user_courses.find(s => s.course_key === ds)!.active = false;
  assert.equal(can(), false);
});

test('mastery averages old and new scores and low understanding triggers a review task', () => {
  const t = task({ task_id: 't1', type: 'examples', chapters: ['Ch8', 'Ch9', 'Ch10'] });
  const before = state({ chapter_mastery: { Ch8: { level: 4, need_review: false } } });
  const now = new Date('2026-11-20T13:00:00Z');
  const c = parseCompletion(t, { actual_minutes: 120, difficulty: 4, understanding: { Ch8: 1, Ch9: 4, Ch10: 2 } }, now);
  const { state: after, review_chapters } = updateUserCourse(before, t, c, now);
  assert.deepEqual(review_chapters, ['Ch8', 'Ch10']);
  assert.equal(after.chapter_mastery.Ch8.level, 3, '(4 + 1) / 2 = 2.5 → 3');
  assert.equal(after.chapter_mastery.Ch9.need_review, false);
  assert.equal(after.chapter_mastery.Ch10.level, 3, '首次平均整科熟悉度 3 與理解 2，2.5 進位');
  assert.deepEqual([after.speed.default, after.speed.by_task_type.examples], [{ factor: 1.3, samples: 1 }, { factor: 1.3, samples: 1 }]);
  assert.equal(before.speed.default.samples, 0, '不修改傳入的狀態');
  assert.deepEqual(reviewEstimate(after, ['Ch8', 'Ch10']),
    { base_minutes: 60, basis: { difficulty: 4, familiarity_level: 3 }, difficulty_mult: 1.1, familiarity_mult: 1,
      speed_factor: 1.3, minutes: 85 });
});

test('auto-review gives three days unless limited by the assessment, course or plan', () => {
  const t = task({ task_id: 'review' });
  assert.equal(reviewDeadline(t, '2026-11-20', '2026-12-25'), '2026-12-21');
  for (const deadline of ['2026-11-19', '2026-11-20', '2026-11-21']) {
    assert.equal(reviewDeadline({ ...t, deadline }, '2026-11-20', '2026-12-25'), '2026-11-23');
  }
  assert.equal(reviewDeadline(t, '2026-11-20', '2026-12-25', '2026-12-24', '2026-11-21'), '2026-11-21');
  assert.equal(reviewDeadline(t, '2026-11-20', '2026-12-25', '2026-11-22'), '2026-11-22');
  assert.equal(reviewDeadline(t, '2026-11-20', '2026-11-21', '2026-12-25'), '2026-11-21');
  assert.equal(reviewDeadline(t, '2026-11-20', '2026-11-19'), '2026-11-20');
});

test('a legacy completion uses the pre-report course speed for both observations', () => {
  const t = task({ task_id: 'legacy' }), at = new Date('2026-11-20T12:00:00Z');
  const c = parseCompletion(t, { actual_minutes: 60, difficulty: 3, understanding: 4 }, at);
  delete c.speed_factor;
  const before = state({ speed: { default: { factor: 1.5, samples: 6 }, by_task_type: { reading: { factor: 2, samples: 3 } } } });
  assert.deepEqual(updateUserCourse(before, t, c, at).state.speed, {
    default: { factor: 1.5, samples: 7 }, by_task_type: { reading: { factor: 1.85, samples: 4 } },
  });
});

test('reschedule decisions only fire on meaningful changes', () => {
  const t = task({ task_id: 't1' });
  const now = new Date('2026-11-20T13:00:00Z');
  const done = (actual: number) => parseCompletion(t, { actual_minutes: actual, difficulty: 3, understanding: 4 }, now);
  assert.equal(afterCompletion(t, done(65), []).needed, false, '差不多準時完成不用重排');
  assert.match(afterCompletion(t, done(90), []).reasons[0], /多 50%/);
  assert.match(afterCompletion(t, done(40), []).reasons[0], /少 33%/);
  assert.match(afterCompletion(t, done(60), ['Ch11']).reasons[0], /Ch11 需要複習/);
  assert.equal(afterUserAdjust({ familiarity: 3, note: 'a' }, { familiarity: 3, note: 'b' }, ds).needed, false);
  assert.deepEqual(afterUserAdjust({ familiarity: 3 }, { familiarity: 2 }, ds).reasons, ['熟悉度改變']);
  const a = (id: string, date: string, scope = ['Ch1']) => ({ id, date: { value: date }, scope: { value: scope } });
  assert.deepEqual(afterCourseUpdate(ds, [a('mid', '2026-11-01'), a('hw', '2026-11-02')],
    [a('mid', '2026-11-08'), a('quiz', '2026-11-03')]).reasons,
  ['mid 日期 2026-11-01 → 2026-11-08', '新增評量 quiz', '刪除評量 hw']);
});

test('missed blocks use local time and scope keeps finished work and locked blocks', () => {
  const tasks = [task({ task_id: 'a' }), task({ task_id: 'b' }), task({ task_id: 'c', status: 'done' })];
  const b = (id: string, taskId: string, date: string, end: string, locked = false, status = 'planned'): Block =>
    ({ block_id: id, task_id: taskId, user_id: userId, date, start_time: '19:00', end_time: end, locked, status });
  const blocks = [b('a1', 'a', '2026-11-20', '19:50'), b('a2', 'a', '2026-11-21', '19:50'),
    b('b1', 'b', '2026-11-20', '21:00'), b('c1', 'c', '2026-11-19', '19:50', false, 'done'), b('b2', 'b', '2026-11-22', '19:50', true)];
  // 台灣 11/20 20:30：a1 已過，b1 還沒結束
  const result = markMissed(tasks, blocks, new Date('2026-11-20T12:30:00Z'));
  assert.deepEqual([result.missed_blocks, result.missed_tasks], [['a1'], []], 'a 還有 11/21 的時段，任務不算錯過');
  const later = markMissed(result.tasks, result.blocks, new Date('2026-11-21T14:00:00Z'));
  assert.deepEqual([later.missed_blocks, later.missed_tasks], [['a2', 'b1'], ['a']]);
  assert.deepEqual(rescheduleScope(later.tasks, later.blocks, '2026-11-21', '2026-12-25'),
    { scope: { from: '2026-11-21', to: '2026-12-25', course_keys: [] }, carry_task_ids: ['a', 'b'], locked_block_ids: ['b2'] });
});

test('estimates are recomputed with the latest speed using the planner formula', () => {
  const t = task({ task_id: 't', type: 'past_exam',
    estimate: { base_minutes: 60, difficulty_mult: 1.2, familiarity_mult: 1.1, speed_factor: 1, minutes: 80 } });
  const s = state({ speed: { default: { factor: 1.15, samples: 6 }, by_task_type: { past_exam: { factor: 1.3, samples: 2 } } } });
  assert.equal(speedFor(s, t.type), 1.15, '樣本不到 3 用整體速度');
  assert.equal(estimatedMinutes({ ...t.estimate, speed_factor: speedFor(s, t.type) } as never), 90);
  s.speed.by_task_type.past_exam.samples = 3;
  assert.equal(speedFor(s, t.type), 1.3, '樣本 ≥ 3 才用該類型的速度');
});

function legacyDatabase(input: PlanningInput) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(user_id TEXT PRIMARY KEY, data TEXT);
    CREATE TABLE courses(user_id TEXT, course_key TEXT, data TEXT);
    CREATE TABLE user_courses(user_id TEXT, course_key TEXT, data TEXT);
    CREATE TABLE calendar_events(event_id TEXT, user_id TEXT, source_id TEXT, start_at TEXT, end_at TEXT,
      all_day INTEGER, uid TEXT, synced_at TEXT);`);
  db.prepare('INSERT INTO users VALUES (?, ?)').run(userId, JSON.stringify(input.user));
  for (const c of input.courses) db.prepare('INSERT INTO courses VALUES (?, ?, ?)').run(userId, c.course_key, JSON.stringify(c));
  for (const s of input.user_courses) db.prepare('INSERT INTO user_courses VALUES (?, ?, ?)').run(userId, s.course_key, JSON.stringify(s));
  return db;
}

/** 用 Alan 的 planFromDraft 和 test/data 產生一份真的初始計畫 */
async function setup(path = ':memory:') {
  const input = await fixtures.load(userId);
  const created = '2026-11-15T12:00:00.000Z';
  const est = (minutes: number) => ({ base_minutes: minutes, difficulty_mult: 1, familiarity_mult: 1, speed_factor: 1, minutes });
  const planTask = (id: string, over: Record<string, unknown>) => ({
    task_id: id, schema_version: '1.5', user_id: userId, plan_id: 'p_initial', course_key: ds, assessment_id: 'final',
    type: 'reading', phase: 'learn', title: id, chapters: ['Ch11'], estimate: est(60), deadline: '2026-12-21',
    priority: 0.6, reason: '測試', source: 'ai', parent_task_id: null, status: 'pending', completions: [],
    created_at: created, updated_at: created, ...over,
  });
  const tasks = [
    planTask('t_hw', { assessment_id: 'hw-2', type: 'homework', phase: 'practice', chapters: ['Ch8', 'Ch9', 'Ch10'],
      deadline: '2026-11-24', estimate: est(60), priority: 0.8 }),
    planTask('t_read', { chapters: ['Ch11'], estimate: est(50) }),
    planTask('t_ex', { type: 'examples', phase: 'practice', chapters: ['Ch12'], estimate: est(50) }),
  ];
  const draft = {
    plan_id: 'p_initial', created_at: created, user_id: userId, model: 'fake-model',
    scope: { from: '2026-11-16', to: '2026-12-25', course_keys: [] },
    targetGrades: { [ds]: input.user_courses.find(s => s.course_key === ds)!.target_grade },
    tasks,
    focuses: { t_hw: { id: 't_hw', from: '2026-11-16', topic: '作業二' }, t_read: { id: 't_read', from: '2026-11-23', topic: 'Ch11' },
      t_ex: { id: 't_ex', from: '2026-11-30', topic: 'Ch12' } },
    batches: [[{ from: '2026-11-16', to: '2026-11-22' }, { from: '2026-11-23', to: '2026-11-29' }],
      [{ from: '2026-11-30', to: '2026-12-06' }, { from: '2026-12-07', to: '2026-12-13' }],
      [{ from: '2026-12-14', to: '2026-12-20' }, { from: '2026-12-21', to: '2026-12-25' }]],
  } as unknown as PlanDraft;
  const initial = planFromDraft(input, draft, 'accept_pending');
  assert.ok('schedule' in initial);
  const plans = new DatabaseSync(path);
  planHistory(plans).save(initial, []);
  return { plans, initial, input };
}

test('fixture completion rolls back both writes on failure and accumulates samples after retry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fixture-feedback-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { plans, initial } = await setup(join(dir, '.planning-checkpoints.sqlite'));
  try {
    await withLocalServer(dir, {}, async base => {
      const complete = (taskId: string) => fetch(new URL(`api/tasks/${taskId}/completions`, base), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user_id: userId, actual_minutes: 60, difficulty: 3, understanding: 4 }),
      });
      plans.exec("CREATE TRIGGER fail_learning BEFORE INSERT ON learning_states BEGIN SELECT RAISE(ABORT,'write failed'); END");
      assert.equal((await complete('t_read')).status, 500);
      assert.deepEqual(planHistory(plans).read(userId), initial);
      assert.equal(plans.prepare('SELECT count(*) AS n FROM learning_states').get()!.n, 0);
      plans.exec('DROP TRIGGER fail_learning');
      for (const [taskId, samples] of [['t_read', 1], ['t_ex', 2]] as const) {
        const res = await complete(taskId);
        assert.equal(res.status, 200);
        assert.equal((await res.json()).user_course.speed.default.samples, samples);
      }
      const response = await fetch(new URL(`api/users/${userId}/courses/${ds}`, base), {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"active":false}',
      });
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /課綱覆核頁/);
    });
  } finally { plans.close(); }
});

test('HTTP block reporting learns once on completion and preserves both progress and review history on retry', async t => {
  const { plans, initial, input } = await setup();
  const server = createPlanningServer(fixtures, plans, { now: () => new Date('2026-11-16T00:00:00Z') });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); plans.close(); });
  const block = initial.schedule_blocks.find(b => b.task_id === 't_read')!;
  const path = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/tasks/t_read/completions`;
  const send = async (percent: number, request: string) => {
    const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: userId, block_id: block.block_id, block_completion_percent: percent,
        request_id: request, actual_minutes: 50, difficulty: 4, understanding: 2 }) });
    return { status: response.status, data: await response.json() };
  };
  const history = planHistory(plans);
  const samples = () => history.mergeCourse(input.user_courses.find(s => s.course_key === ds)!).speed.default.samples;
  const start = samples();
  assert.equal((await send(55, 'partial')).status, 200);
  assert.equal(samples(), start);
  const responses = await Promise.all([send(100, 'complete'), send(100, 'complete')]);
  assert.deepEqual(responses.map(r => r.status), [200, 200]);
  assert.ok(responses.some(r => r.data.review_task?.source === 'auto_review'));
  assert.equal(samples(), start + 1);
  assert.equal((await send(30, 'complete')).status, 409);
  assert.equal((await send(30, 'correction')).status, 200);
  assert.equal((await send(100, 'again')).status, 200);
  assert.equal(samples(), start + 1);
  const latest = history.read(userId)!;
  assert.equal(latest.tasks.filter(t => t.parent_task_id === 't_read').length, 1);
  assert.deepEqual(latest.tasks.find(t => t.task_id === 't_read')!.completions.map(c => c.block_completion_percent), [55, 100, 30, 100]);
  assert.equal(latest.schedule_blocks.find(b => b.block_id === block.block_id)!.completion_percent, 100);
});

test('HTTP flow: report → update speed and mastery → adjust keeps done work and locked blocks', async t => {
  const llm = t.mock.method(GeminiLlmService.prototype, 'generate', () => { throw new Error('unexpected Gemini call'); });
  const { plans, initial, input } = await setup();
  const db = legacyDatabase(input);
  assert.deepEqual(initial.tasks.map(t => t.status), ['scheduled', 'scheduled', 'scheduled']);
  let clock = new Date('2026-11-17T14:30:00Z'); // 台灣 11/17（二）22:30
  const server = createPlanningServer(sqlitePlanningSource(db), plans, { legacyDb: db, now: () => clock });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (method: string, path: string, body: unknown) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() as Record<string, any> };
  };
  const latest = () => JSON.parse(String(plans.prepare('SELECT data FROM saved_plans ORDER BY rowid DESC LIMIT 1').get()!.data));
  try {
    // 1. 作業花了兩倍時間、Ch8 沒讀懂
    const report = await call('POST', '/api/tasks/t_hw/completions', { user_id: userId, actual_minutes: 120, difficulty: 4,
      understanding: { Ch8: 2, Ch9: 4, Ch10: 3 }, comment: '第八章很卡' });
    assert.equal(report.status, 200);
    assert.equal(report.data.task.status, 'done');
    assert.deepEqual(report.data.user_course.speed.default, { factor: 1.3, samples: 1 });
    assert.deepEqual(report.data.user_course.chapter_mastery.Ch8.need_review, true);
    assert.deepEqual(report.data.review_task.chapters, ['Ch8']);
    assert.equal(report.data.review_task.source, 'auto_review');
    assert.equal(report.data.reschedule.needed, true);
    assert.match(report.data.reschedule.reasons.join(), /多 100%.*Ch8 需要複習/);
    assert.deepEqual(report.data.reschedule.scope.from, '2026-11-17');
    assert.equal((await call('POST', '/api/tasks/t_hw/completions', { user_id: userId, actual_minutes: 10, difficulty: 1,
      understanding: 5 })).status, 409, '完成的任務不能再回報');
    assert.equal((await call('POST', '/api/tasks/t_nope/completions', { user_id: userId, actual_minutes: 10, difficulty: 1,
      understanding: 5 })).status, 404);
    const legacyState = () => sqlitePlanningSource(db).courseState(userId, ds);
    assert.equal((await legacyState())!.speed!.default.samples, 0);

    // 2. 使用者把 t_ex 的一個時段鎖住
    const stored = latest();
    const lockedBlock = stored.schedule_blocks.find((b: Block) => b.task_id === 't_ex');
    lockedBlock.locked = true;
    plans.prepare('UPDATE saved_plans SET data = ? WHERE plan_id = ?').run(JSON.stringify(stored), stored.schedule.plan_id);

    // 3. 部分重排
    assert.equal(report.data.reschedule.endpoint, '/api/plans/latest/adjust');
    const resched = await call('POST', report.data.reschedule.endpoint,
      { user_id: userId, trigger: report.data.reschedule.trigger, trigger_ref: 't_hw' });
    assert.equal(resched.status, 200, JSON.stringify(resched.data).slice(0, 500));
    const next = resched.data;
    assert.equal(next.schedule.supersedes, 'p_initial');
    assert.deepEqual([next.schedule.trigger, next.schedule.trigger_ref], ['completion_feedback', 't_hw']);
    const byId = Object.fromEntries(next.tasks.map((t: FeedbackTask) => [t.task_id, t]));
    assert.equal(byId.t_hw.status, 'done', '完成的任務保留');
    assert.equal(byId.t_hw.completions.length, 1);
    assert.equal(byId.t_ex.status, 'scheduled', '有鎖定時段的任務也排好');
    assert.equal(byId.t_read.estimate.speed_factor, 1.3, '用新的速度重算估時');
    assert.equal(byId.t_read.estimate.minutes, 65);
    const review = next.tasks.find((t: FeedbackTask) => t.source === 'auto_review');
    assert.equal(review.status, 'scheduled', '複習任務被排進時段');
    const blocks: Block[] = next.schedule_blocks;
    assert.ok(blocks.some(b => b.block_id === lockedBlock.block_id && b.locked), '鎖定時段原樣保留');
    for (const b of blocks.filter(b => b.block_id !== lockedBlock.block_id && b.date === lockedBlock.date)) {
      assert.ok(b.end_time <= lockedBlock.start_time || b.start_time >= lockedBlock.end_time, '新時段不和鎖定時段重疊');
    }
    assert.ok(blocks.filter(b => !b.locked && (b.status ?? 'planned') === 'planned').every(b => b.date >= '2026-11-17'),
      '新排的時段都在今天以後');
    const minutes = (id: string) => blocks.filter(b => b.task_id === id && (b.status ?? 'planned') === 'planned')
      .reduce((sum, b) => sum + (Date.parse(`2000-01-01T${b.end_time}`) - Date.parse(`2000-01-01T${b.start_time}`)) / 60000, 0);
    assert.equal(minutes('t_read'), 65, '重排後時段總長等於新估時');
    const history = plans.prepare('SELECT data FROM saved_plans ORDER BY rowid').all().map(r => JSON.parse(String(r.data)));
    assert.deepEqual(history.map(p => p.schedule.status), ['superseded', 'active'], '舊版保留並標成 superseded');

    // 4. 過了幾天沒回報 → 錯過 → 需要重排
    clock = new Date('2026-12-02T15:00:00Z');
    const missed = await call('POST', '/api/plans/latest/missed', { user_id: userId });
    assert.equal(missed.status, 200);
    assert.ok(missed.data.missed_blocks.length > 0);
    assert.equal(missed.data.reschedule.trigger, 'missed_tasks');
    assert.equal(missed.data.reschedule.needed, true);
    const again = await call('POST', '/api/plans/latest/adjust', { user_id: userId, trigger: 'missed_tasks' });
    assert.equal(again.status, 200);
    assert.ok(again.data.schedule_blocks.filter((b: Block) => (b.status ?? 'planned') === 'planned' && !b.locked)
      .every((b: Block) => b.date >= '2026-12-02'));

    // 5. 使用者調整熟悉度
    const adjust = await call('PUT', `/api/users/${userId}/courses/${ds}`, { familiarity: 2 });
    assert.deepEqual([adjust.status, adjust.data.user_course.familiarity, adjust.data.reschedule.reasons], [200, 2, ['熟悉度改變']]);
    assert.deepEqual(adjust.data.user_course.speed, report.data.user_course.speed);
    assert.equal((await legacyState())!.familiarity, 2);
    assert.equal((await legacyState())!.speed!.default.samples, 0);
    const carried: FeedbackTask = again.data.tasks.find((t: FeedbackTask) => t.task_id === 't_read');
    assert.equal(carried.course_key, ds);
    assert.ok(carried.chapters.every(id => !adjust.data.user_course.chapter_mastery[id]));
    const old = carried.estimate;
    const expected = estimatedMinutes({ ...old, familiarity_mult: old.familiarity_mult *
      (MASTERY_MULT[adjust.data.user_course.familiarity - 1] / MASTERY_MULT[old.basis!.familiarity_level - 1]) });
    assert.ok(expected > old.minutes);
    const revised = await call('POST', '/api/plans/latest/adjust', { user_id: userId, ...adjust.data.reschedule });
    assert.equal(revised.status, 200);
    assert.equal(revised.data.tasks.find((t: FeedbackTask) => t.task_id === carried.task_id).estimate.minutes, expected);
    assert.equal((await call('PUT', `/api/users/${userId}/courses/${ds}`, { familiarity: 9 })).status, 400);
    assert.equal((await call('POST', '/api/plans/latest/adjust', { user_id: userId, trigger: 'nope' })).status, 400);
    assert.equal((await call('POST', '/api/plans/latest/adjust', { user_id: 'u_none' })).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    plans.close();
    db.close();
    assert.equal(llm.mock.callCount(), 0);
  }
});
