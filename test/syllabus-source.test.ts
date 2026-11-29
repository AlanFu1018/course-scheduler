import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateAdjustedPlan } from '../src/adjust.ts';
import { availableDays } from '../src/availability.ts';
import { readPlanningFile, type User, type UserCourse } from '../src/data.ts';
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
  user: User & { created_at: string; updated_at: string }; user_courses: (UserCourse & { updated_at: string })[];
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
  course.weekly_schedule[0].date_range = [];
  delete course.weekly_schedule[1].date_range;
  delete course.assessments[0].date.week;
  course.assessments[0].weight.value = 20;
  course.assessments[1].date.value = null;
  course.assessments[1].weight.value = null;
  course.assessments.push({ ...structuredClone(course.assessments[0]), id: 'extra', weight: { value: null } });
  insert(course);
  insert({ ...template, course_key: courseKey }, 'other');
  insert({ ...template, course_key: 'incomplete', course: { ...template.course, name: '資料結構' },
    start_date: null, end_date: null });
  return { db, dir, path, insert, source: syllabusDbPlanningSource(db) };
}

function mockLlm(minutes = 30) {
  return { model: 'test', async generate(prompt: string) {
    const data = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
    assert.deepEqual(data.courses.map((c: { course_key: string }) => c.course_key), [courseKey]);
    assert.ok(data.courses[0].assessments.every((a: { id: string }) => a.id !== 'final'));
    if (data.weeks) return { weeks: [{ from: scope.from, focus: [{ course_key: courseKey, topic: 'Ch1' }] }] };
    return { tasks: [{ focus_id: data.batch_focus[0].id, course_key: courseKey, assessment_id: 'midterm',
      title: '閱讀第一章', chapters: ['Ch1'], type: 'reading', phase: 'learn', priority: 0.5,
      reason: '期中考範圍', deadline: scope.to, estimate: { base_minutes: minutes, difficulty_mult: 1,
        familiarity_mult: 1, speed_factor: 1 } }] };
  } };
}

test('2.0 readiness uses stored keys, open bounds and only the available syllabus evidence', async t => {
  const { source, db, insert } = await database(t);
  try {
    insert({ ...template, course_key: 'bad-total', grading: template.grading.slice(1) });
    insert({ ...template, course_key: 'empty', course: { ...template.course, textbook: { chapters: [] } },
      assessments: [], weekly_schedule: [] });
    const input = await source.load(userId);
    assert.deepEqual(input.calendar_events, []);
    assert.equal(input.user.calendar_sources.length, 1);
    assert.deepEqual(input.user_courses.map(s => s.course_key), [courseKey]);
    assert.deepEqual(input.courses.map(c => c.course_key), [courseKey]);
    const [course] = input.courses;
    assert.deepEqual(course.source?.sources, template.source.sources);
    assert.equal(course.source?.syllabus_url, template.source.sources[0].url);
    assert.deepEqual(course.assessments.map(a => [a.id, a.weight?.value, a.date.week]),
      [['midterm', 20, 9], ['hw-1', 30, 6], ['extra', 20, 9]]);
    assert.deepEqual(course.weekly_schedule.map(w => w.date_range),
      [['2026-09-07', '2026-09-13'], ['2026-09-14', '2026-09-20']]);
    assert.deepEqual(availableDays(input, scope)[0].slots, [{ start_time: '23:30', end_time: '24:00' }]);
    assert.deepEqual(input.data_warnings?.excluded_assessments, [{ course_key: courseKey, assessment_id: 'final',
      reason: '計算機網路：期末考沒有日期，暫不安排這項評量' }]);
    const skipped = input.data_warnings!.skipped_courses;
    assert.deepEqual(skipped.map(c => c.course_key), ['bad-total', 'empty', 'incomplete']);
    assert.match(skipped[0].reasons.join(), /配分總和須為 100/);
    assert.match(skipped[1].reasons.join(), /缺少可規劃/);
    assert.deepEqual(skipped[2].reasons, ['資料結構：缺少課程開始與結束日期']);
    assert.deepEqual((await source.load('other')).courses.map(c => c.course_key), [courseKey]);
    await assert.rejects(source.load('missing'), /找不到使用者/);
    const change = db.prepare("UPDATE users SET data_json=json_set(data_json,'$.availability[0].weekly_slots[0].end_time',?) WHERE user_id=?");
    change.run('24:01', userId);
    await assert.rejects(source.load(userId), /無效時間/);
  } finally { db.close(); }
});

test('initial, decision and adjusted plans report incomplete data even when a saved task becomes unusable', async t => {
  const { source, db } = await database(t);
  try {
    db.prepare("UPDATE courses SET data_json=json_set(data_json,'$.assessments[0].date.week',1) WHERE user_id=? AND course_key=?")
      .run(userId, courseKey);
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
    db.prepare("UPDATE courses SET data_json=json_set(data_json,'$.assessments[0].date.value',null) WHERE course_key=?").run(courseKey);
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

test('local server prefers SYLLABUS_DB_PATH and commits completion to Ryan’s state row', async t => {
  const { db, dir, path, source } = await database(t);
  try {
    const input = await source.load(userId);
    const plan = await generateInitialPlan(input, scope, mockLlm(), now);
    assert.ok('schedule' in plan);
    const plans = new DatabaseSync(join(dir, '.planning-checkpoints.sqlite'));
    try { planHistory(plans).save(plan, []); } finally { plans.close(); }
    const server = spawn(process.execPath, [fileURLToPath(new URL('../src/server.ts', import.meta.url))], {
      cwd: dir, env: { ...process.env, SYLLABUS_DB_PATH: path, PLANNING_DB_PATH: join(dir, 'unused'), PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    const closed = once(server, 'close');
    let stderr = '';
    server.stderr.on('data', chunk => { stderr += chunk; });
    try {
      const lines = createInterface({ input: server.stdout });
      const first = await Promise.race([once(lines, 'line'), closed.then(() => { throw new Error(stderr); })]);
      const base = String(first[0]);
      const res = await fetch(new URL(`api/tasks/${plan.tasks[0].task_id}/completions`, base), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user_id: userId, actual_minutes: 60, difficulty: 3, understanding: 2 }),
      });
      const report = await res.json();
      assert.equal(res.status, 200, JSON.stringify(report));
      const row = db.prepare('SELECT data_json, updated_at FROM user_course_states WHERE user_id=? AND course_key=?').get(userId, courseKey)!;
      const stored = JSON.parse(String(row.data_json));
      assert.equal(stored.updated_at, row.updated_at);
      assert.deepEqual(stored, { ...input.user_courses[0], updated_at: row.updated_at,
        speed: { default: { factor: 1.3, samples: 1 }, by_task_type: { reading: { factor: 1.3, samples: 1 } } },
        chapter_mastery: { Ch1: { level: 2, need_review: true, updated_at: row.updated_at } } });
      assert.equal(stored.schema_version, '2.0');
      assert.equal((await source.load('other')).user_courses[0].speed.default.samples, 0);
      const latest = await (await fetch(new URL('api/plans/latest?user_id=' + userId, base))).json();
      assert.equal(latest.tasks[0].status, 'done');
      assert.deepEqual(latest.data_warnings, plan.data_warnings);
      assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='saved_plans'").get(), undefined);
    } finally { server.kill(); await closed; }
  } finally { db.close(); }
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
state["user"]["availability"][0]["weekly_slots"] = [{"weekday":1,"start_time":"23:30","end_time":"24:00"}]
user_state.save_state(user_id, state)
analysis = json.load(sys.stdin)
draft = personal_course.draft_course(analysis, user_id)
personal_course.save_course(draft, analysis)
`;
  const analysis = await readPlanningFile(new URL('../doc_template/1_syllabus_analysis_v2.jsonc', import.meta.url));
  const run = spawnSync(python, ['-X', 'utf8', '-c', script, path, userId], {
    cwd: pythonDir, input: JSON.stringify(analysis), encoding: 'utf8', windowsHide: true,
  });
  assert.equal(run.status, 0, run.stderr);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const input = await syllabusDbPlanningSource(db).load(userId);
    assert.equal(input.courses[0].course_key, template.course_key);
    assert.equal(input.user_courses[0].speed.default.factor, 1);
    assert.deepEqual(input.data_warnings, { skipped_courses: [], excluded_assessments: [] });
    assert.equal(availableDays(input, scope)[0].slots[0].end_time, '24:00');
  } finally { db.close(); }
});

test('reviewed dates are reconciled per assessment and a bad chapter only skips its own course', async t => {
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

    const input = await source.load(userId);
    assert.deepEqual(input.courses.map(c => c.course_key), ['outside', 'stale', courseKey]);
    assert.deepEqual(input.user_courses.map(s => s.course_key), input.courses.map(c => c.course_key));
    assert.deepEqual(input.courses[0].assessments.map(a => a.id), ['hw-1']);
    assert.deepEqual(input.courses[1].assessments[0].date, { value: '2026-09-14', week: 2 });
    const warnings = input.data_warnings!;
    assert.deepEqual(warnings.adjusted_fields, [{ course_key: 'stale', assessment_id: 'midterm', field: 'date.week',
      reason: '計算機網路：期中考依日期 2026-09-14，由第 1 週更正為第 2 週' }]);
    const excluded = warnings.excluded_assessments.filter(a => a.course_key === 'outside');
    assert.deepEqual(excluded.map(a => a.assessment_id), ['midterm', 'final']);
    assert.ok(excluded.every(a => a.reason.includes('超出課程期間')));
    assert.match(warnings.skipped_courses.find(c => c.course_key === 'broken')!.reasons.join(), /章節無效/);
    const stored = db.prepare("SELECT json_extract(data_json,'$.assessments[0].date.week') AS week FROM courses WHERE user_id=? AND course_key='stale'").get(userId)!;
    assert.equal(stored.week, 1);
    const plan = await generateInitialPlan(input, { ...scope, course_keys: [courseKey, 'broken'] }, mockLlm(), now);
    assert.ok('schedule' in plan);
    assert.equal(plan.tasks[0].course_key, courseKey);
    assert.equal(plan.tasks[0].status, 'scheduled');
    assert.equal(plan.data_warnings.adjusted_fields, undefined);
  } finally { db.close(); }
});
