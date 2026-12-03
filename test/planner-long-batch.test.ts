import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { checkpointRun } from '../src/checkpoints.ts';
import { filePlanningSource } from '../src/data.ts';
import { LlmRequestTooLarge } from '../src/errors.ts';
import { estimateTokens } from '../src/llm.ts';
import { generateTaskDraft } from '../src/planner.ts';

const courseKey = 'self_networks';
const scope = { from: '2026-09-07', to: '2026-12-25', course_keys: [courseKey] };
const file = (name: string) => new URL('data/' + name + '.json', import.meta.url);
async function semesterInput() {
  const dir = new URL('data/', import.meta.url);
  const files = (await readdir(dir)).filter(name => /^2_course\..+\.json$/.test(name));
  return filePlanningSource({ courses: files.map(name => new URL(name, dir)), userState: file('3_user_state') }).load('u_0001');
}
type Focus = { id: string; course_key: string; from: string; topic: string };
function outline(weeks: { from: string }[]) {
  return { weeks: weeks.map(({ from }) => ({ from, focus: [{ course_key: courseKey, topic: `第 ${from} 週的教材` }] })) };
}
function tasks(focuses: Focus[], titleSuffix = '') {
  return { tasks: focuses.map(f => ({
    focus_id: f.id, course_key: f.course_key, title: f.topic + titleSuffix,
    chapters: ['Ch1'], assessment_id: null, deadline: f.from, type: 'reading', phase: 'learn',
    priority: 1, reason: f.topic, estimate: { base_minutes: 30, difficulty_mult: 1, familiarity_mult: 1, speed_factor: 1 },
  })) };
}

test('a full semester retains every focus when previous tasks outgrow the single-course request budget', async () => {
  const input = await semesterInput();
  const limit = 3000;
  const compacted: number[] = [];
  let weekCount = 0;
  const result = await generateTaskDraft(input, scope, { model: 'offline', maxRequestTokens: limit,
    async generate(prompt, schema) {
      assert.ok(estimateTokens(prompt, schema) <= limit);
      const data = JSON.parse(prompt.split('\n')[1]);
      if (data.weeks) { weekCount = data.weeks.length; return outline(data.weeks); }
      if (data.previous_work_summary) {
        assert.equal(data.outline, undefined);
        assert.deepEqual(data.previous_work_summary.chapters, ['Ch1']);
        compacted.push(data.previous_work_summary.task_count);
      }
      return tasks(data.batch_focus, '先完成例題，再回顧章末重點。'.repeat(80));
    } }, new Date());
  assert.ok(weekCount >= 16);
  assert.ok(compacted.length > 0 && compacted[0] > 0);
  assert.equal(result.tasks.length, weekCount);
  assert.equal(new Set(Object.values(result.focuses).map(f => f.id)).size, weekCount);
  assert.deepEqual(result.tasks.map(task => result.focuses[task.task_id].topic + '先完成例題，再回顧章末重點。'.repeat(80)),
    result.tasks.map(task => task.title));
});

test('a single course splits on focus IDs and resumes only unfinished work after a provider rejection', async t => {
  const input = await semesterInput();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const run = checkpointRun(db, scope, () => {});
  const batchScope = { ...scope, to: '2026-09-20' };
  const calls: string[][] = [];
  let interrupted = true;
  async function generate(prompt: string, schema: object) {
    const data = JSON.parse(prompt.split('\n')[1]);
    if (data.weeks) return outline(data.weeks);
    const ids: string[] = data.batch_focus.map((f: Focus) => f.id);
    calls.push(ids);
    if (ids.length > 1) throw new LlmRequestTooLarge('Groq', estimateTokens(prompt, schema), 3000, true);
    assert.equal(data.batch.length, 1);
    if (interrupted && ids[0].startsWith('2026-09-14')) throw Error('service interrupted');
    return tasks(data.batch_focus);
  }
  const plan = () => generateTaskDraft(input, batchScope, { model: 'offline', generate }, new Date(), run);
  await assert.rejects(plan(), /service interrupted/);
  const first = '2026-09-07/1', second = '2026-09-14/1';
  assert.deepEqual(calls, [[first, second], [first, second], [first], [second]]);
  interrupted = false;
  calls.length = 0;
  const result = await plan();
  assert.deepEqual(calls, [[second]]);
  assert.deepEqual(result.tasks.map(t => result.focuses[t.task_id].id), [first, second]);
  assert.deepEqual(run.completedSteps().map(s => s.step), ['outline', 'tasks-0']);
});

test('resume reads a legacy successful course group before enforcing the current prompt budget', async t => {
  const input = await semesterInput();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const cache = checkpointRun(db, scope, () => {});
  const firstWeek = { ...scope, to: '2026-09-13' };
  const crashingRun = { ...cache, step<T>(key: string, compute: () => Promise<T>) {
    return cache.step(key, async () => {
      const value = await compute();
      if (key === 'tasks-0') throw Error('interrupted before batch save');
      return value;
    });
  } };
  await assert.rejects(generateTaskDraft(input, firstWeek, { model: 'offline', async generate(prompt) {
    const data = JSON.parse(prompt.split('\n')[1]);
    return data.weeks ? outline(data.weeks) : tasks(data.batch_focus);
  } }, new Date(), crashingRun), /interrupted before batch save/);
  const saved = db.prepare('SELECT data FROM planning_steps WHERE step=?').get('group/tasks-0/["self_networks"]')!;
  const previous = JSON.parse(String(saved.data)).rows[0];
  const resumed = await generateTaskDraft(input, firstWeek, { model: 'offline', maxRequestTokens: 1,
    async generate() { throw Error('unexpected request for saved group'); } }, new Date(), cache);
  assert.deepEqual(resumed.tasks.map(t => t.task_id), [previous.id]);
});
