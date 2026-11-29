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
    const run = spawnSync(python, [script, '--db', path, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, 0, run.stderr);
  };
  seed('--user', 'second_user');
  seed('--reset');
  const db = new DatabaseSync(path);
  try {
    const source = syllabusDbPlanningSource(db);
    const input = await source.load('u_0001');
    assert.equal(input.courses.length, 8);
    assert.deepEqual(input.user_courses.map(s => s.course_key), input.courses.map(c => c.course_key));
    assert.equal(input.user.schema_version, '2.0');
    assert.equal(input.user.availability[0].valid_from, null);
    assert.equal(input.user.availability[0].valid_to, null);
    assert.equal(input.user.availability[0].weekly_slots.length, 7);
    assert.deepEqual(input.data_warnings?.skipped_courses.map(c => c.course_key), ['self_incomplete']);
    assert.deepEqual(input.data_warnings?.excluded_assessments.map(a => [a.course_key, a.assessment_id]),
      [['self_networks', 'hw-1']]);
    const networks = input.courses.find(c => c.course_key === 'self_networks')!;
    assert.ok(networks.source?.analysis_id);
    assert.ok(networks.source.sources?.length);
    assert.ok(networks.assessments.length && networks.assessments.every(a => a.id !== 'hw-1'));
    const stored = db.prepare('SELECT data_json FROM courses WHERE user_id=? AND course_key=?')
      .get('u_0001', networks.course_key)!;
    const homework = JSON.parse(String(stored.data_json)).assessments.find(a => a.id === 'hw-1');
    assert.equal(homework.date.value, null);
    assert.equal(homework.weight.value, null);
    const other = await source.load('second_user');
    db.prepare("UPDATE user_course_states SET data_json=json_set(data_json,'$.speed.default.factor',2) WHERE user_id=?").run('u_0001');
    seed('--reset');
    assert.deepEqual(await source.load('u_0001'), input);
    assert.deepEqual(await source.load('second_user'), other);
  } finally { db.close(); }
});
