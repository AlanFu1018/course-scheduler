import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { syllabusDbPlanningSource } from '../src/syllabus-source.ts';

test('seed script restores plannable fixtures and exposes the two intentional gaps', async t => {
  const python = ['python', 'python3'].find(cmd => spawnSync(cmd, ['--version'], { windowsHide: true }).status === 0);
  if (!python) return t.skip('Python unavailable');
  const dir = await mkdtemp(join(tmpdir(), 'seed-syllabus-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'seed.sqlite3');
  const script = fileURLToPath(new URL('../scripts/seed_syllabus_db.py', import.meta.url));
  const seed = (...args: string[]) => {
    const run = spawnSync(python, ['-X', 'utf8', script, '--db', path, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, 0, run.stderr);
  };
  seed('--user', 'second_user');
  seed('--reset');
  const db = new DatabaseSync(path);
  try {
    const source = syllabusDbPlanningSource(db);
    const input = await source.load('u_0001');
    assert.equal(input.courses.length, 7, JSON.stringify(input.data_warnings));
    assert.deepEqual(input.user_courses.map(s => s.course_key), input.courses.map(c => c.course_key));
    assert.deepEqual(input.user_courses[0].speed, { default: { factor: 1, samples: 0 }, by_task_type: {} });
    assert.deepEqual(input.user_courses[0].chapter_mastery, {});
    const rowsWithLearning = db.prepare(`SELECT count(*) AS n FROM user_course_states
      WHERE json_type(data_json,'$.speed') IS NOT NULL OR json_type(data_json,'$.chapter_mastery') IS NOT NULL`);
    assert.equal(rowsWithLearning.get()!.n, 0);
    assert.equal(input.user.schema_version, '2.0');
    assert.deepEqual(input.user.semesters?.['115-1'], { start_date: '2026-09-07', end_date: '2026-12-25' });
    assert.equal(input.user.availability[0].valid_from, null);
    assert.equal(input.user.availability[0].valid_to, null);
    assert.equal(input.user.availability[0].weekly_slots.length, 7);
    const skipped = input.data_warnings!.skipped_courses;
    assert.deepEqual(skipped.map(c => c.course_key), ['self_incomplete', 'self_networks']);
    assert.deepEqual(input.data_warnings!.excluded_assessments, []);
    const stored = db.prepare('SELECT data_json FROM courses WHERE user_id=? AND course_key=?');
    for (const warning of skipped) {
      const { readiness } = JSON.parse(String(stored.get('u_0001', warning.course_key)!.data_json));
      assert.equal(readiness.plannable, false);
      assert.ok(readiness.missing.length);
      assert.deepEqual(warning.reasons, readiness.missing.map((item: { message: string }) => warning.name + '：' + item.message));
    }
    assert.match(skipped[0].reasons.join(), /日期|起日|開始日|開課日/);
    assert.match(skipped[1].reasons.join(), /日期|截止日/);
    assert.match(skipped[1].reasons.join(), /配分/);
    const networks = JSON.parse(String(stored.get('u_0001', 'self_networks')!.data_json));
    assert.ok(networks.source.analysis_id && networks.source.sources.length);
    const homework = networks.assessments.find((a: { id: string }) => a.id === 'hw-1');
    assert.equal(homework.date.value, null);
    assert.equal(homework.weight.value, null);
    assert.ok(input.courses.every(c => c.readiness?.plannable && c.readiness.missing.length === 0
      && Number.isFinite(Date.parse(c.readiness.checked_at))));
    const other = await source.load('second_user');
    db.prepare("UPDATE user_course_states SET data_json=json_set(data_json,'$.target_grade',0,'$.speed.default.factor',2) WHERE user_id=?").run('u_0001');
    db.prepare("UPDATE courses SET data_json=json_remove(data_json,'$.readiness') WHERE user_id=?").run('u_0001');
    seed('--reset');
    assert.equal(rowsWithLearning.get()!.n, 0);
    const restored = await source.load('u_0001');
    // Rechecking on reset may produce a fresh timestamp.
    for (const course of restored.courses) {
      assert.ok(Number.isFinite(Date.parse(course.readiness!.checked_at)));
      course.readiness!.checked_at = input.courses.find(c => c.course_key === course.course_key)!.readiness!.checked_at;
    }
    assert.deepEqual(restored, input);
    assert.deepEqual(await source.load('second_user'), other);
  } finally { db.close(); }
});
