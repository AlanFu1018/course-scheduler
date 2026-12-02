import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { withLocalServer } from './local-server.ts';
import { generateAdjustedPlan } from '../src/adjust.ts';
import { availableDays } from '../src/availability.ts';
import { mergeUserCourse, readPlanningFile, type SourceUserCourse, type User } from '../src/data.ts';
import { planHistory } from '../src/plan-history.ts';
import { generateInitialPlan, planFromDraft, type PlanDraft } from '../src/planner.ts';
import { syllabusDbPlanningSource } from '../src/syllabus-source.ts';

const pythonDir = new URL('../syllabus_extracting/', import.meta.url);
// Execute storage.connection()'s literal DDL so the Node-only tests always run
// against the checked-in schema, including the foreign keys.
const storage = await readFile(new URL('storage.py', pythonDir), 'utf8');
const ddl = storage.match(/db\.executescript\("""([\s\S]+?)"""\)/)![1];
const template = await readPlanningFile(new URL('../doc_template/2_course.jsonc', import.meta.url)) as Record<string, any>;
const stateTemplate = await readPlanningFile(new URL('../doc_template/3_user_state.jsonc', import.meta.url)) as {
  user: User & { created_at: string; updated_at: string }; user_courses: (SourceUserCourse & { updated_at: string })[];
};
const userId = '_learner';
const courseKey = 'stored-section-key';
const scope = { from: '2026-09-14', to: '2026-09-14', course_keys: [] as string[] };
const now = new Date('2026-09-14T00:00:00Z');

async function tempDirectory(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'syllabus-planner-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function database(t: TestContext) {
  const dir = await tempDirectory(t);
  const path = join(dir, 'syllabus.sqlite3');
  const db = new DatabaseSync(path);
  db.exec(ddl);
  const user = { ...structuredClone(stateTemplate.user), user_id: userId };
  user.availability[0].weekly_slots = [{ weekday: 1, start_time: '23:30', end_time: '24:00' }];
  const putUser = db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)');
  for (const id of [userId, 'other']) {
    putUser.run(id, user.created_at, user.updated_at, JSON.stringify({ ...user, user_id: id }));
  }
  function insert(course: Record<string, any>, id = userId) {
    course = { ...course, user_id: id };
    const key = course.course_key;
    const state = { ...stateTemplate.user_courses[0], user_id: id, course_key: key };
    db.prepare('INSERT INTO courses VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, key, course.source.analysis_id,
      course.schema_version, course.created_at, course.updated_at, JSON.stringify(course));
    db.prepare('INSERT INTO user_course_states VALUES (?, ?, ?, ?)').run(id, key, state.updated_at, JSON.stringify(state));
  }
  const course = structuredClone(template);
  course.course_key = courseKey;
  course.start_date = '2026-09-09'; // Wednesday: the second week still starts on Monday the 14th.
  insert(course);
  insert({ ...template, course_key: courseKey }, 'other');
  insert({ ...template, course_key: 'incomplete', course: { ...template.course, name: '資料結構' },
    start_date: null, end_date: null, readiness: { ...template.readiness, plannable: false, missing: [
      { field: 'start_date', message: '請填寫開課日期' }, { field: 'end_date', message: '請填寫結束日期' },
    ] } });
  return { db, dir, path, insert, source: syllabusDbPlanningSource(db) };
}

test('first start waits for the syllabus database and reads it when it appears', async t => {
  const { db, dir, path } = await database(t);
  db.close();
  const newPath = join(dir, 'first-run.sqlite3');
  await withLocalServer(dir, { SYLLABUS_DB_PATH: newPath }, async base => {
    const input = new URL('/api/planning-input?user_id=' + userId, base);
    assert.equal((await fetch(base)).status, 200);
    const missing = await fetch(input);
    assert.equal(missing.status, 503);
    assert.match((await missing.json()).error, /課綱資料庫尚未建立/);
    await assert.rejects(stat(newPath), { code: 'ENOENT' });
    await copyFile(path, newPath);
    const ready = await fetch(input);
    assert.equal(ready.status, 200);
    assert.equal((await ready.json()).courses[0].course_key, courseKey);
  });
});

function mockLlm(minutes = 30) {
  return { model: 'test', async generate(prompt: string) {
    const data = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
    assert.deepEqual(data.courses.map((c: { course_key: string }) => c.course_key), [courseKey]);
    assert.deepEqual(data.courses[0].assessments.map((a: { id: string }) => a.id), ['midterm', 'final', 'hw-1', 'exam-quiz']);
    if (data.weeks) return { weeks: [{ from: scope.from, focus: [{ course_key: courseKey, topic: 'Ch1' }] }] };
    return { tasks: [{ focus_id: data.batch_focus[0].id, course_key: courseKey, assessment_id: 'midterm',
      title: '閱讀第一章', chapters: ['Ch1'], type: 'reading', phase: 'learn', priority: 0.5,
      reason: '期中考範圍', deadline: scope.to, estimate: { base_minutes: minutes, difficulty_mult: 1,
        familiarity_mult: 1, speed_factor: 1 } }] };
  } };
}

test('2.0 loads prepared courses, forwards missing messages and directs legacy rows to recheck', async t => {
  const { source, db, insert } = await database(t);
  try {
    insert({ ...template, course_key: 'legacy', readiness: undefined });
    const input = await source.load(userId);
    assert.deepEqual(input.calendar_events, []);
    assert.equal(input.user.calendar_sources.length, 1);
    assert.deepEqual(input.user_courses.map(s => s.course_key), [courseKey]);
    assert.deepEqual(input.courses.map(c => c.course_key), [courseKey]);
    const [course] = input.courses;
    assert.deepEqual(course.source?.sources, template.source.sources);
    assert.equal(course.source?.syllabus_url, template.source.sources[0].url);
    assert.deepEqual(course.assessments, template.assessments);
    assert.deepEqual(course.weekly_schedule, template.weekly_schedule);
    assert.deepEqual(availableDays(input, scope)[0].slots, [{ start_time: '23:30', end_time: '24:00' }]);
    assert.deepEqual(input.data_warnings?.excluded_assessments, []);
    const skipped = input.data_warnings!.skipped_courses;
    assert.deepEqual(skipped.map(c => c.course_key), ['incomplete', 'legacy']);
    assert.deepEqual(skipped[0].reasons, ['資料結構：請填寫開課日期', '資料結構：請填寫結束日期']);
    assert.match(skipped[1].reasons[0], /^計算機網路：.*覆核頁.*重新儲存.*python syllabus_extracting\/personal_course\.py --recheck/);
    assert.deepEqual((await source.load('other')).courses.map(c => c.course_key), [courseKey]);
    await assert.rejects(source.load('missing'), /找不到使用者/);
    const change = db.prepare("UPDATE users SET data_json=json_set(data_json,'$.availability[0].weekly_slots[0].end_time',?) WHERE user_id=?");
    change.run('24:01', userId);
    await assert.rejects(source.load(userId), /無效時間/);
  } finally { db.close(); }
});

test('Ryan saves a shortfall rule and the 2.0 source applies its slots and limits only within its dates', async t => {
  const python = ['python', 'python3'].find(cmd => spawnSync(cmd, ['--version'], { windowsHide: true }).status === 0);
  if (!python) { t.skip('Python unavailable'); return; }
  const { db, path, source } = await database(t);
  try {
    const saveRule = (rule: User['availability'][number]) => {
      const script = `
import json, sys
from pathlib import Path
import storage, user_state
storage.DB_PATH = Path(sys.argv[1])
state = user_state.read_state(sys.argv[2])
state["user"]["availability"].append(json.load(sys.stdin))
user_state.save_state(sys.argv[2], state)
`;
      const result = spawnSync(python, ['-B', '-X', 'utf8', '-c', script, path, userId], {
        cwd: pythonDir, input: JSON.stringify(rule), encoding: 'utf8', windowsHide: true,
      });
      assert.equal(result.status, 0, result.stderr);
    };
    const permanent = (await source.load(userId)).user.availability[0];
    const temporary = { ...permanent, valid_from: '2026-09-21', valid_to: '2026-09-22',
      weekly_slots: [{ weekday: 2, start_time: '20:00', end_time: '22:00' }],
      daily_max_minutes: 80, session_minutes: 40, break_minutes: 5, exam_buffer_days: 1 };
    saveRule(temporary);
    const input = await source.load(userId);
    assert.deepEqual(input.user.availability, [permanent, temporary]);
    const days = availableDays(input, { ...scope, to: '2026-09-28' });
    assert.deepEqual(days.map(d => d.date), [scope.from, temporary.valid_to, '2026-09-28']);
    assert.deepEqual(days[1], { date: temporary.valid_to, slots: [{ start_time: '20:00', end_time: '22:00' }],
      daily_max_minutes: 80, session_minutes: 40, break_minutes: 5, exam_buffer_days: 1 });
    assert.deepEqual(days[2], { ...days[0], date: '2026-09-28' });

    const planScope = { ...scope, to: '2026-09-15' };
    const impossible = await generateInitialPlan(input, planScope, mockLlm(1445), now);
    assert.ok('short_term' in impossible);
    assert.equal(impossible.short_term[0].suggestions.add_time, null);
    const shortfall = await generateInitialPlan(input, planScope, mockLlm(60), now);
    assert.ok('short_term' in shortfall);
    const suggestion = shortfall.short_term[0].suggestions.add_time!;
    assert.deepEqual(suggestion.availability_rule, { ...permanent, valid_from: scope.from, valid_to: scope.from });
    saveRule(suggestion.availability_rule);
    const saved = await source.load(userId);
    assert.deepEqual(saved.user.availability, [permanent, temporary, suggestion.availability_rule]);
    const retry = await generateInitialPlan(saved, planScope, mockLlm(60), now);
    assert.ok('short_term' in retry);
    assert.equal(retry.short_term[0].suggestions.add_time, null);
  } finally { db.close(); }
});

test('skipped classes with valid meeting times still reserve availability outside the selected courses', async t => {
  const { source, db, insert } = await database(t);
  try {
    const meeting = { weekday: 1, start_time: '23:35', end_time: '23:45' };
    const course = { ...template, course: { ...template.course, sessions: [meeting] } };
    const missing = { ...template.readiness, plannable: false, missing: [{ field: 'grading', message: '請補配分' }] };
    insert({ ...course, course_key: 'skipped', readiness: missing });
    insert({ ...course, course_key: 'invalid', grading: [],
      course: { ...course.course, sessions: [{ ...meeting, start_time: '23:50', end_time: '24:00' }] } });
    for (const key of ['inactive', 'no-period', 'invalid-session']) {
      insert({ ...course, course_key: key, readiness: missing, end_date: key === 'no-period' ? null : course.end_date,
        course: { ...course.course, sessions: [{ ...meeting, start_time: '23:30',
          end_time: key === 'invalid-session' ? '25:00' : '24:00' }] } });
    }
    db.prepare("UPDATE user_course_states SET data_json=json_set(data_json,'$.active',json('false')) WHERE course_key='inactive'").run();
    const input = await source.load(userId);
    assert.deepEqual(availableDays(input, { ...scope, course_keys: [courseKey] })[0].slots, [
      { start_time: '23:30', end_time: '23:35' }, { start_time: '23:45', end_time: '23:50' },
    ]);
  } finally { db.close(); }
});

test('unknown chapters in merged learning state are ignored and reported for the selected course', async t => {
  const { source, db, insert } = await database(t);
  try {
    insert({ ...template, course_key: 'unselected' });
    const mastery = { Ch1: { level: 4, need_review: false }, old: { level: 2, need_review: true } };
    const input = await source.load(userId, state => mergeUserCourse(state, { chapter_mastery: mastery }));
    assert.ok(input.user_courses.every(s => Object.keys(s.chapter_mastery).join() === 'Ch1'));
    assert.ok(mastery.old);
    assert.deepEqual(input.data_warnings!.ignored_mastery?.map(w => [w.course_key, w.chapter_id]),
      [[courseKey, 'old'], ['unselected', 'old']]);
    const plan = await generateInitialPlan(input, { ...scope, course_keys: [courseKey] }, mockLlm(), now);
    assert.ok('schedule' in plan);
    assert.deepEqual(plan.data_warnings.ignored_mastery?.map(w => w.course_key), [courseKey]);
    assert.match(plan.data_warnings.ignored_mastery![0].reason, /計算機網路.*old.*掌握度/);
  } finally { db.close(); }
});

test('initial, decision and adjusted plans report incomplete data even when a saved task becomes unusable', async t => {
  const { source, db } = await database(t);
  try {
    const input = await source.load(userId);
    const selected = { ...scope, course_keys: [courseKey, 'incomplete'] };
    const plan = await generateInitialPlan(input, selected, mockLlm(), now);
    assert.ok('schedule' in plan);
    assert.deepEqual(plan.data_warnings, input.data_warnings);
    assert.equal(plan.schedule_blocks.length, 1);
    assert.equal(plan.schedule_blocks[0].end_time, '24:00');
    let saved!: PlanDraft;
    const decision = await generateInitialPlan(input, selected, mockLlm(60), now, {
      step: (_, compute) => compute(), progress() {}, saveDraft(draft) { saved = draft; },
    });
    assert.equal('draft_id' in decision, true);
    assert.deepEqual(decision.data_warnings, plan.data_warnings);
    db.prepare("UPDATE courses SET data_json=json_set(data_json,'$.readiness',json(?)) WHERE course_key=?")
      .run(JSON.stringify({ ...template.readiness, plannable: false, missing: [
        { field: 'assessments[0].date.value', message: '請填寫期中考日期' },
      ] }), courseKey);
    const edited = await source.load(userId);
    const accepted = planFromDraft(edited, saved, 'accept_pending');
    assert.ok('schedule' in accepted);
    assert.deepEqual(accepted.tasks, []);
    assert.deepEqual(accepted.data_warnings, edited.data_warnings);
    const adjusted = generateAdjustedPlan(edited, plan, { now, trigger: 'course_update', trigger_ref: courseKey });
    assert.ok('schedule' in adjusted);
    assert.equal(adjusted.tasks[0].status, 'superseded');
    assert.deepEqual(adjusted.schedule_blocks, []);
    assert.deepEqual(adjusted.data_warnings, edited.data_warnings);
  } finally { db.close(); }
});

test('local server prefers SYLLABUS_DB_PATH and leaves Ryan’s file unchanged when saving learning results', async t => {
  const { db, dir, path, source } = await database(t);
  const plans = new DatabaseSync(join(dir, '.planning-checkpoints.sqlite'));
  try {
    db.prepare(`UPDATE user_course_states SET data_json=json_set(data_json,
      '$.speed', json('{"default":{"factor":1.5,"samples":4},"by_task_type":{}}'),
      '$.chapter_mastery.Ch1', json('{"level":4,"need_review":false}')) WHERE user_id=? AND course_key=?`)
      .run(userId, courseKey);
    const original = await readFile(path);
    const input = await source.load(userId);
    const plan = await generateInitialPlan(input, scope, mockLlm(), now);
    assert.ok('schedule' in plan);
    planHistory(plans).save(plan, []);
    await withLocalServer(dir, { SYLLABUS_DB_PATH: path, PLANNING_DB_PATH: join(dir, 'unused') }, async base => {
      const settings = async (id: string) => (await (await fetch(new URL('api/planning-input?user_id=' + id, base))).json()).courses[0].settings;
      assert.deepEqual((await settings(userId)).speed.default, { factor: 1.5, samples: 4 });
      const edit = await fetch(new URL(`api/users/${userId}/courses/${courseKey}`, base), {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ familiarity: 1 }),
      });
      assert.equal(edit.status, 409);
      assert.match((await edit.json()).error, /課綱覆核頁.*PUT \/api\/v1\/user-state/);
      const res = await fetch(new URL(`api/tasks/${plan.tasks[0].task_id}/completions`, base), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user_id: userId, actual_minutes: 60, difficulty: 3, understanding: 2 }),
      });
      const report = await res.json();
      assert.equal(res.status, 200, JSON.stringify(report));
      const row = plans.prepare('SELECT data, updated_at FROM learning_states WHERE user_id=? AND course_key=?').get(userId, courseKey)!;
      const stored = JSON.parse(String(row.data));
      assert.equal(row.updated_at, report.user_course.updated_at);
      assert.deepEqual(stored, {
        speed: { default: { factor: 1.65, samples: 5 }, by_task_type: { reading: { factor: 1.65, samples: 1 } } },
        chapter_mastery: { Ch1: { level: 3, need_review: true, updated_at: row.updated_at } } });
      const learned = await settings(userId);
      assert.deepEqual(learned.speed.default, stored.speed.default);
      assert.deepEqual(learned.speed.by_task_type, [{ type: 'reading', ...stored.speed.by_task_type.reading }]);
      assert.equal(learned.chapter_mastery[0].level, 3);
      assert.equal((await settings('other')).speed.default.samples, 0);
      const latest = await (await fetch(new URL('api/plans/latest?user_id=' + userId, base))).json();
      assert.equal(latest.tasks[0].status, 'done');
      assert.deepEqual(latest.data_warnings, plan.data_warnings);
      assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='saved_plans'").get(), undefined);
    });
    assert.deepEqual(await readFile(path), original);
  } finally { plans.close(); db.close(); }
});

test('Python onboarding and reviewed course can be read directly by Node', async t => {
  const python = ['python', 'python3'].find(cmd => spawnSync(cmd, ['--version'], { windowsHide: true }).status === 0);
  if (!python) { t.skip('Python unavailable'); return; }
  const path = join(await tempDirectory(t), 'python.sqlite3');
  const script = `
import json, sys
from pathlib import Path
import storage, user_state, personal_course
storage.DB_PATH = Path(sys.argv[1])
user_id = sys.argv[2]
state = user_state.new_state(user_id)
state["user"]["semesters"] = {"115-1": {"start_date": "2026-09-07", "end_date": "2026-12-25"}}
state["user"]["availability"][0]["weekly_slots"] = [{"weekday":1,"start_time":"23:30","end_time":"24:00"}]
user_state.save_state(user_id, state)
analysis = json.load(sys.stdin)
draft = personal_course.draft_course(analysis, user_id)
personal_course.save_course(draft, analysis)
`;
  const analysis = await readPlanningFile(new URL('../doc_template/1_syllabus_analysis_v2.jsonc', import.meta.url));
  const run = spawnSync(python, ['-B', '-X', 'utf8', '-c', script, path, userId], {
    cwd: pythonDir, input: JSON.stringify(analysis), encoding: 'utf8', windowsHide: true,
  });
  assert.equal(run.status, 0, run.stderr);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const input = await syllabusDbPlanningSource(db).load(userId);
    assert.deepEqual(input.courses.map(c => c.course_key), [template.course_key], JSON.stringify(input.data_warnings));
    const quiz = input.courses[0].assessments.find(a => a.id === 'exam-quiz');
    assert.equal(quiz?.type, 'exam');
    assert.equal(quiz.weight?.value, 10);
    assert.equal(input.user_courses[0].speed.default.factor, 1);
    assert.deepEqual(input.data_warnings, { skipped_courses: [], excluded_assessments: [] });
    assert.equal(availableDays(input, scope)[0].slots[0].end_time, '24:00');
  } finally { db.close(); }
});

test('structural validation skips each invalid plannable course without repairing it', async t => {
  const { source, db, insert } = await database(t);
  try {
    const stale = structuredClone(template);
    stale.course_key = 'stale';
    stale.start_date = '2026-09-09'; // Week 1 begins on Monday Sep 7.
    stale.assessments[0].date = { value: '2026-09-14', week: 1 };
    insert(stale);
    const outside = structuredClone(template);
    outside.course_key = 'outside';
    outside.assessments[0].date.value = '2026-09-06';
    outside.assessments[1].date.value = '2026-12-26';
    insert(outside);
    const broken = structuredClone(template);
    broken.course_key = 'broken';
    broken.assessments[0].scope.value = ['unknown'];
    insert(broken);
    const undatedWeek = structuredClone(template);
    undatedWeek.weekly_schedule[0].date_range = [];
    insert({ ...undatedWeek, course_key: 'missing-range' });
    const unweighted = structuredClone(template);
    unweighted.assessments[0].weight.value = null;
    insert({ ...unweighted, course_key: 'missing-weight' });

    const input = await source.load(userId);
    assert.deepEqual(input.courses.map(c => c.course_key), [courseKey]);
    assert.deepEqual(input.user_courses.map(s => s.course_key), [courseKey]);
    const reasons = Object.fromEntries(input.data_warnings!.skipped_courses.map(c => [c.course_key, c.reasons.join()]));
    assert.match(reasons.broken, /章節無效/);
    assert.match(reasons.stale, /週次與日期不一致/);
    assert.match(reasons.outside, /日期或章節無效/);
    assert.match(reasons['missing-range'], /每週進度的日期或章節無效/);
    assert.match(reasons['missing-weight'], /評量配分無效/);
    assert.deepEqual(input.data_warnings!.excluded_assessments, []);
    const stored = db.prepare("SELECT json_extract(data_json,'$.assessments[0].date.week') AS week FROM courses WHERE user_id=? AND course_key='stale'").get(userId)!;
    assert.equal(stored.week, 1);
    const plan = await generateInitialPlan(input, { ...scope, course_keys: [courseKey, 'broken'] }, mockLlm(), now);
    assert.ok('schedule' in plan);
    assert.equal(plan.tasks[0].course_key, courseKey);
    assert.equal(plan.tasks[0].status, 'scheduled');
    assert.deepEqual(plan.data_warnings.skipped_courses.map(c => c.course_key), ['broken']);
  } finally { db.close(); }
});
test('prepared and contradictory courses keep independent readiness at each grading tolerance boundary', async t => {
  const { release, A, B, user_id, slot } = await import('./support/release.mjs');
  const r = await release(t);
  await r.onboard();
  await r.edit(({user}) => { user.availability[0].weekly_slots = [slot(3,'09:00','12:00')]; });
  const writer = new DatabaseSync(r.sourcePath);
  try {
    for (const [weight,ok] of [[19.99,true],[20.01,true],[19.989,false],[20.011,false]] as const) {
      const course = await r.get('v1/user-courses?semester=1151&serial_no=52015');
      course.grading[2].weight.value = weight;
      await r.put('user-courses',{ semester:'1151', serial_no:'52015', course },ok ? 200 : 400);
      // A contradictory legacy producer can claim plannable even for an invalid total.
      writer.prepare("UPDATE courses SET data_json=json_set(data_json,'$.grading[2].weight.value',?) WHERE user_id=? AND course_key=?")
        .run(weight,user_id,A);
      const input = await r.source.load(user_id);
      assert.equal(input.courses.some(c => c.course_key === A),ok);
      assert.ok(input.courses.some(c => c.course_key === B));
      const warnings = input.data_warnings.skipped_courses;
      assert.equal(warnings.some(w => w.course_key === A),!ok);
      const days = availableDays(input,{ from:'2026-09-09',to:'2026-09-09',course_keys:[B] });
      assert.deepEqual(days[0].slots,[{start_time:'09:00',end_time:'10:00'},{start_time:'10:50',end_time:'12:00'}]);
    }
  } finally { writer.close(); }
});

test('read-only Python schema preserves an old course key and its learning history across recheck', async t => {
  const { release, user_id } = await import('./support/release.mjs');
  const r = await release(t);
  await r.init();
  await r.edit(({user}) => { user.semesters['115-2'] = {start_date:'2026-09-07',end_date:null}; });
  const serial_no = '52016', semester = '1152';
  const course = await r.get('v1/user-courses/draft?semester=1152&serial_no=52016');
  const key = '115-2_CE3007-B_52016';
  assert.equal(course.course_key,key);
  await r.put('user-courses',{semester,serial_no,course});
  for (const [table,keys] of [['users',['user_id']],['courses',['user_id','course_key']],['user_course_states',['user_id','course_key']]] as const) {
    const columns = r.sourceDb.prepare('PRAGMA table_info(' + table + ')').all();
    assert.deepEqual(columns.filter(c => c.pk).map(c => c.name), keys);
    assert.ok(columns.some(c => c.name === 'data_json'));
  }
  const plan = await r.post('plans',{scope:{from:'2026-09-07',to:'2026-09-20',course_keys:[key]}});
  await r.post('tasks/' + plan.tasks[0].task_id + '/completions',{actual_minutes:30,difficulty:3,understanding:5});
  const before = await r.get('plans/latest');
  const writer = new DatabaseSync(r.sourcePath);
  writer.prepare("UPDATE courses SET data_json=json_remove(data_json,'$.readiness') WHERE course_key=?").run(key);
  writer.close();
  assert.match((await r.source.load(user_id)).data_warnings.skipped_courses[0].reasons[0], /--recheck/);
  const migrated = spawnSync('python',['-B','-X','utf8','personal_course.py','--recheck','--user',user_id],
    {cwd:pythonDir,env:r.env,encoding:'utf8',windowsHide:true});
  assert.equal(migrated.status,0,migrated.stderr);
  const [restored] = (await r.source.load(user_id)).courses;
  assert.equal(restored.course_key,key);
  assert.deepEqual(restored.assessments.map(a => a.id),course.assessments.map(a => a.id));
  assert.deepEqual(restored.course.textbook.chapters,course.course.textbook.chapters);
  assert.deepEqual((await r.get('plans/latest')).tasks,before.tasks);
  assert.equal((await r.get('planning-input')).courses[0].settings.chapter_mastery[0].id,'Ch1');
});

