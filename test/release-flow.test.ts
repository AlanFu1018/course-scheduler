import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { release, A, B, C, scope, user_id, slot } from './support/release.mjs';

test('progress API stores independent snapshots, retries once and reopens completed work', async t => {
  const r = await release(t);
  await r.onboard();
  const plan = await r.post('plans', { scope });
  const task = plan.tasks[0];
  const path = 'tasks/' + task.task_id + '/completions';
  const learning = r.db.prepare('SELECT * FROM learning_states').all();
  for (const [i, percent] of [60, 60, 100, 40].entries()) {
    const body = { cumulative_completion_percent: percent, request_id: `progress-${i}`,
      actual_minutes: i === 2 ? null : 28, difficulty: 4, understanding: 2 };
    await r.post(path, body);
    const result = await r.post(path, body);
    assert.equal(result.task.completions.length, i + 1);
    assert.equal(result.task.status, percent === 100 ? 'done' : i === 3 ? 'pending' : task.status);
    assert.deepEqual([result.task.completions.at(-1).actual_minutes, result.task.completions.at(-1).difficulty,
      result.task.completions.at(-1).understanding], [body.actual_minutes, 4, { _all: 2 }]);
  }
  assert.deepEqual(r.db.prepare('SELECT * FROM learning_states').all(), learning);
  const latest = await r.get('plans/latest');
  assert.equal(latest.tasks[0].completions.at(-1).cumulative_completion_percent, 40);
  assert.equal(latest.schedule_blocks.some(b => b.task_id === task.task_id && b.status === 'done'), false);
});

test('history includes the range and whole-task reporting completes the outstanding blocks', async t => {
  const r = await release(t);
  await r.onboard();
  const plan = await r.post('plans', { scope });
  const [record] = await r.get('plans');
  assert.deepEqual(record, { plan_id: plan.schedule.plan_id, created_at: plan.schedule.created_at,
    from: scope.from, to: scope.to });
  const task = plan.tasks.find(t => t.estimate.minutes === 60);
  const blocks = plan.schedule_blocks.filter(b => b.task_id === task.task_id);
  const path = 'tasks/' + task.task_id + '/completions';
  const report = { actual_minutes: 30, understanding: 4, difficulty: 3 };
  await r.post(path, { ...report, block_id: blocks[0].block_id });
  await r.post(path, report);
  const latest = await r.get('plans/latest');
  assert.deepEqual(latest.schedule_blocks.filter(b => b.task_id === task.task_id).map(b => b.status), ['done', 'done']);
  const completed = latest.tasks.find(t => t.task_id === task.task_id);
  assert.equal(completed.status, 'done');
  assert.deepEqual(completed.completions.map(c => c.block_id), [blocks[0].block_id, null]);
});

test('one user reviews, reports, regenerates and resolves a shortfall through both services', async t => {
  const r = await release(t);
  const state = () => r.get('v1/user-state');
  const latest = () => r.get('plans/latest');
  assert.equal((await state()).exists, false);
  const first = await r.init();
  assert.deepEqual(await r.init(), first);
  const rule = first.state.user.availability[0];
  assert.deepEqual(rule.weekly_slots, Array.from({ length: 7 }, (_, i) => slot(i + 1, '08:00', '23:00')));
  assert.deepEqual([rule.session_minutes, rule.daily_max_minutes, rule.exam_buffer_days, rule.break_minutes], [50,180,3,10]);
  assert.equal((await r.get('source-info')).label, '課綱資料庫');
  assert.equal(await latest(), null);
  const path = 'v1/user-courses/draft?semester=1151&serial_no=52015';
  assert.ok((await r.get(path)).readiness.missing.some(m => m.field === 'start_date'));
  const valid = await r.settings();
  await r.edit(s => { s.user.semesters['115-1'].start_date = '2026-02-29'; }, 400);
  assert.deepEqual((await state()).state, valid.state);
  assert.deepEqual((await r.get('v1/courses/catalog?semester=1151')).map(c => c.serial_no), ['52015','52016','52017']);
  assert.equal((await r.get('v1/courses/by-slot?semester=1151&weekday=3&period=3'))[0].serial_no, '52015');
  const a = await r.review('52015');
  assert.deepEqual(a.weekly_schedule.map(w => w.date_range).filter((_, i) => i === 0 || i === 15),
    [['2026-09-07','2026-09-13'], ['2026-12-21','2026-12-27']]);
  assert.equal(a.end_date, '2026-12-27');
  assert.deepEqual(a.assessments.map(x => [x.weight.value, x.date.value]),
    [[8,'2026-12-23'], [12,'2026-12-23'], [30,'2026-10-28'], [50,'2026-12-23']]);
  assert.deepEqual(a.assessments.map(x => x.weight.status), ['confirmed','estimated','estimated','estimated']);
  assert.equal(a.course.sessions[0].weekday, 3);
  assert.deepEqual(a.readiness.missing, []);
  assert.ok(Number.isFinite(Date.parse(a.readiness.checked_at)));
  await r.review('52016');
  const c = await r.review('52017');
  assert.equal(c.readiness.plannable, false);
  const row = r.sourceDb.prepare('SELECT data_json FROM courses WHERE user_id=? AND course_key=?').get(user_id,A);
  assert.deepEqual(JSON.parse(String(row!.data_json)), a);
  const original = await readFile(r.sourcePath);
  assert.equal(r.calls.length, 0);
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  r.model.beforeReply = () => { entered.resolve(); return resume.promise; };
  const generating = r.post('plans', { scope });
  await Promise.race([entered.promise, generating]);
  try { assert.match((await r.get('planning-progress')).message, /分析/); } finally { resume.resolve(); }
  const plan = await generating;
  assert.equal((await r.get('planning-progress')).message, null);
  assert.equal(plan.schedule.supersedes, null);
  assert.deepEqual(plan.data_warnings.skipped_courses.map(w => w.course_key), [C]);
  assert.deepEqual(plan.data_warnings.excluded_assessments, []);
  for (const call of r.calls) assert.deepEqual(call.courses.map(c => c.course_key), [A,B]);
  assert.equal(r.calls.length, 2);
  assert.equal((await latest()).schedule.plan_id, plan.schedule.plan_id);
  const parent = plan.tasks.find(t => t.course_key === A && t.estimate.minutes === 60);
  const blocks = plan.schedule_blocks.filter(b => b.task_id === parent.task_id);
  assert.deepEqual(blocks.map(b => [b.date,b.start_time,b.end_time]),
    [[scope.from,'19:00','19:30'],[scope.from,'19:30','20:00']]);
  r.clock.instant = '2026-09-07T20:00:00+08:00';
  const endpoint = 'tasks/' + parent.task_id + '/completions';
  const report = { block_id: blocks[0].block_id, actual_minutes: 30, understanding: 2, difficulty: 3 };
  const result = await r.post(endpoint, report);
  assert.deepEqual(result.user_course.speed.default, { factor: 1, samples: 1 });
  assert.equal(result.user_course.chapter_mastery.Ch1.level, 3);
  assert.equal(result.review_task.parent_task_id, parent.task_id);
  const rows = () => ['saved_plans','learning_states'].map(table => r.db.prepare('SELECT * FROM ' + table).all());
  const saved = rows();
  assert.equal((await r.post(endpoint, report, 409)).error, '這段已回報過');
  assert.deepEqual(rows(), saved);
  assert.deepEqual((await latest()).schedule_blocks.filter(b => b.task_id === parent.task_id).map(b => b.status), ['done','planned']);
  await r.post(endpoint, { ...report, block_id: blocks[1].block_id, understanding: 5 });
  const adjusted = await r.post('plans/latest/adjust', { trigger: result.reschedule.trigger, trigger_ref: result.reschedule.trigger_ref });
  assert.equal(adjusted.schedule.supersedes, plan.schedule.plan_id);
  assert.equal(adjusted.tasks.find(t => t.task_id === parent.task_id).status, 'done');
  assert.ok(adjusted.tasks.some(t => t.parent_task_id === parent.task_id));
  assert.deepEqual(await readFile(r.sourcePath), original);
  const edited = await r.review('52015', c => { c.assessments[0].date.value = '2026-12-22'; });
  assert.equal(edited.assessments[0].date.status, 'user_supplied');
  assert.deepEqual(edited.assessments.map(x => x.id), a.assessments.map(x => x.id));
  assert.equal((await latest()).reschedule.reasons[0].kind, 'dates_only');
  await r.post('plans/latest/adjust');
  await r.edit(s => { s.user_courses.find(c => c.course_key === A).target_grade = 90; });
  assert.deepEqual((await latest()).reschedule.reasons, [{ code: 'course_updated', course_key: A, kind: 'content_changed' }]);
  assert.equal(r.calls.length, 2);
  const learned = rows()[1];
  const stages = [];
  r.model.beforeReply = async () => { stages.push(await r.get('planning-progress')); };
  const fresh = await r.post('plans/latest/regenerate-course', { course_key: A });
  stages.push(await r.get('planning-progress'));
  assert.deepEqual(stages.map(p => p.stage), ['outline', 'tasks', 'done']);
  assert.deepEqual(stages[0].stages.map(s => s.key), ['input', 'outline', 'tasks', 'schedule', 'done']);
  assert.deepEqual(stages.map(p => p.index), [1, 2, 4]);
  assert.equal(new Set(stages.map(p => p.started_at)).size, 1);
  assert.deepEqual(stages[1].batch, { current: 1, total: 1 });
  r.model.beforeReply = undefined;
  assert.equal(r.calls.length, 4);
  for (const call of r.calls.slice(2)) {
    assert.deepEqual(call.courses.map(c => c.course_key), [A]);
    assert.equal(call.user_courses[0].target_grade, 90);
    assert.deepEqual(call.completed_tasks.map(t => t.title), [parent.title]);
  }
  assert.deepEqual(rows()[1], learned);
  r.clock.instant = '2026-09-08T08:00:00+08:00';
  await r.edit(({user}) => { user.availability[0].weekly_slots[1] = slot(2,'19:00','20:00'); });
  const draft = await r.post('plans/latest/adjust');
  assert.equal((await latest()).schedule.plan_id, fresh.schedule.plan_id);
  assert.equal(draft.overall, null);
  assert.equal(draft.short_term.length, 1);
  const [gap] = draft.short_term;
  assert.deepEqual([gap.required_minutes,gap.available_minutes,gap.missing_minutes], [90,60,30]);
  const decision = 'plans/drafts/' + draft.draft_id + '/decision';
  assert.equal((await r.post(decision, { action: 'reschedule' })).draft_id, draft.draft_id);
  await r.post(decision, { user_id: 'other', action: 'reschedule' }, 404);
  const before = await state();
  const extra = gap.suggestions.add_time.availability_rule;
  const replacement = { ...extra, weekly_slots: [slot(2,'19:00','20:00'),slot(2,'20:30','21:00')] };
  await r.edit(({user}) => user.availability.push({ ...replacement, weekly_slots: [slot(2,'20:15','21:00')] }), 400);
  assert.deepEqual(await state(), before);
  await r.edit(({user}) => user.availability.push(replacement));
  assert.deepEqual((await state()).state.user.availability, [...before.state.user.availability, replacement]);
  const final = await r.post(decision, { action: 'reschedule' });
  assert.equal(final.schedule.plan_id, draft.draft_id);
  assert.equal(final.schedule.supersedes, fresh.schedule.plan_id);
  assert.ok(final.schedule_blocks.some(b => b.date === '2026-09-08' && b.start_time === '20:30'));
  assert.deepEqual(final.tasks.filter(t => t.status === 'pending'), []);
  assert.deepEqual(final.tasks.find(t => t.task_id === parent.task_id).completions,
    adjusted.tasks.find(t => t.task_id === parent.task_id).completions);
  await r.post(decision, { action: 'reschedule' }, 404);
  assert.equal((await latest()).schedule.plan_id, draft.draft_id);
  assert.equal(r.calls.length, 4);
});

test('withdrawing and reactivating through Ryan regenerates only the selected course', async t => {
  const r = await release(t);
  await r.onboard();
  const initial = await r.post('plans', { scope });
  const change = active => r.edit(s => { s.user_courses.find(c => c.course_key === A).active = active; });
  await change(false);
  const inactive = await r.post('plans/latest/adjust');
  assert.equal(inactive.schedule.course_versions[A].active, false);
  assert.ok(inactive.tasks.filter(t => t.course_key === A).every(t => t.status === 'superseded'));
  assert.ok(inactive.schedule_blocks.every(b => initial.tasks.find(t => t.task_id === b.task_id).course_key === B));
  await change(true);
  assert.deepEqual((await r.get('plans/latest')).reschedule.reasons, [{ code: 'course_updated', course_key: A, kind: 'reactivated' }]);
  const fresh = await r.post('plans/latest/regenerate-course', { course_key: A });
  assert.equal(fresh.schedule.supersedes, inactive.schedule.plan_id);
  assert.equal(fresh.schedule.course_versions[A].active, true);
  assert.ok(fresh.tasks.some(t => t.course_key === A && t.title.startsWith('新版') && t.status === 'scheduled'));
  const control = inactive.tasks.find(t => t.course_key === B);
  assert.deepEqual(fresh.tasks.find(t => t.task_id === control.task_id), { ...control, plan_id: fresh.schedule.plan_id });
  assert.deepEqual(fresh.schedule_blocks.filter(b => b.task_id === control.task_id),
    inactive.schedule_blocks.filter(b => b.task_id === control.task_id));
  assert.equal(r.calls.length, 4);
  for (const call of r.calls.slice(2)) assert.deepEqual(call.courses.map(c => c.course_key), [A]);
});

test('published range is inclusive at the Node HTTP entry', async t => {
  const r = await release(t);
  await r.init();
  assert.match((await r.post('plans', { scope }, 400)).error, /至少需要一門/);
  assert.equal(r.calls.length, 0);
  await r.settings();
  await r.review('52015');
  for (const [to,status] of [['2027-09-06',200],['2027-09-07',400],['2027-09-08',400]] as const) {
    const res = await r.post('plans',{ scope:{...scope,to} },status);
    if (status === 200) assert.equal(res.schedule.scope.to,to);
    else assert.match(res.error,/日期/);
  }
});

