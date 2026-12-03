import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { checkpointRun } from '../src/checkpoints.ts';
import { filePlanningSource } from '../src/data.ts';
import { LlmUnavailable } from '../src/errors.ts';
import { estimateTokens, FallbackLlmService, GeminiLlmService, GroqLlmService } from '../src/llm.ts';
import { generateTaskDraft } from '../src/planner.ts';
import type { StageUpdate } from '../src/planning-progress.ts';

const file = (name: string) => new URL('data/' + name + '.json', import.meta.url);
const scope = { from: '2026-09-07', to: '2026-09-13', course_keys: [] };
async function fixture() {
  const dir = new URL('data/', import.meta.url);
  const files = (await readdir(dir)).filter(name => /^2_course\..+\.json$/.test(name));
  const source = filePlanningSource({ courses: files.map(name => new URL(name, dir)), userState: file('3_user_state') });
  const input = await source.load('u_0001');
  const course = input.courses.find(c => c.course_key === 'self_networks')!;
  const state = input.user_courses.find(s => s.course_key === course.course_key)!;
  input.courses = ['a', 'b', 'c'].map(course_key => ({ ...course, course_key }));
  input.user_courses = input.courses.map(({ course_key }) => ({ ...state, course_key, active: true }));
  return input;
}

type Call = { stage: string; keys: string[]; tokens: number; prompt: string };
const tooLarge = () => Response.json({ error: { code: 'rate_limit_exceeded', type: 'tokens' } }, { status: 413 });
function backend(t: TestContext, intercept?: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    assert.equal(new URL(url).hostname, 'api.groq.com');
    const body = JSON.parse(String(init.body));
    const prompt = body.messages[0].content;
    const data = JSON.parse(prompt.split('\n')[1]);
    const keys: string[] = data.courses.map((c: { course_key: string }) => c.course_key);
    const call = { stage: data.weeks ? 'outline' : 'tasks', keys, prompt, tokens: estimateTokens(prompt, body.response_format.json_schema.schema) };
    calls.push(call);
    const failure = intercept?.(call);
    if (failure) return failure;
    assert.doesNotMatch(prompt, /"(?:evidence|meta|source|sources|readiness|raw_text_hash|note|status|updated_at|user_id|active|sessions)":/);
    assert.deepEqual(data.user_courses.map((s: { course_key: string }) => s.course_key), keys);
    const course = data.courses[0];
    assert.deepEqual(course.weekly_schedule[0], { week: 1, date_range: [scope.from, scope.to], topics: ['網路分層、封包與延遲'], chapters: ['Ch1'] });
    assert.deepEqual(course.course.textbook.chapters[0], { id: 'Ch1', title: '網路分層、封包與延遲' });
    assert.equal(course.grading[0].weight, 60);
    assert.deepEqual(course.assessments[0].scope, ['Ch2', 'Ch3']);
    assert.equal(course.assessments[0].date, '2026-09-28');
    assert.equal(data.user_courses[0].chapter_mastery, undefined);
    const result = data.weeks ? { weeks: [{ from: scope.from, focus: keys.map(course_key => ({ course_key, topic: '閱讀' })) }] }
      : { tasks: data.batch_focus.map(({ id, course_key }: { id: string; course_key: string }) => ({
        focus_id: id, course_key, title: course_key, type: 'reading', phase: 'learn', assessment_id: null,
        reason: '閱讀章節', chapters: ['Ch1'], priority: 1, deadline: scope.to,
        estimate: { base_minutes: 30, difficulty_mult: 1, familiarity_mult: 1, speed_factor: 1 },
      })) };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });
  return calls;
}

test('compact prompts, greedy course groups and merged focus IDs preserve the large-budget plan shape', async t => {
  const input = await fixture();
  for (const course of input.courses) course.course = { ...course.course, name: '課'.repeat(4000) };
  const calls = backend(t);
  const logs: string[] = [];
  const run = { step: <T>(_: string, compute: () => Promise<T>) => compute(), progress() {},
    log(message: string, level?: 'debug') { if (level === 'debug') logs.push(message); } };
  const plan = (limit: number) => generateTaskDraft(input, scope,
    new GroqLlmService('fake', undefined, undefined, limit), new Date(), run);
  const large = await plan(200000);
  assert.deepEqual(calls.map(c => c.stage), ['outline', 'tasks']);
  const limit = calls[0].tokens - 1;
  calls.length = logs.length = 0;
  const split = await plan(limit);
  assert.ok(calls.every(c => c.tokens <= limit));
  assert.deepEqual(calls.filter(c => c.stage === 'outline').map(c => c.keys), [['a', 'b'], ['c']]);
  assert.ok(calls.filter(c => c.stage === 'tasks').length >= 2);
  assert.deepEqual(Object.values(split.focuses), Object.values(large.focuses));
  assert.deepEqual(Object.values(split.focuses).map(f => f.id), ['1', '2', '3'].map(i => scope.from + '/' + i));
  assert.equal(logs.length, calls.length);
  assert.ok(logs.every(line => /提示 \d+ 字元，含 schema 約 \d+ tokens/.test(line)));
});

test('auto splits a Groq TPM 413 once and resumes a partially completed task batch', async t => {
  const input = await fixture();
  let interrupted = true;
  const calls = backend(t, ({ keys, stage }) => {
    if (keys.length === 3) return tooLarge();
    if (stage === 'tasks' && keys[0] === 'c' && interrupted) return new Response(null, { status: 400 });
  });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const updates: StageUpdate[] = [];
  const run = { ...checkpointRun(db, input, () => {}), stage: (event: StageUpdate) => updates.push(event) };
  const plan = () => generateTaskDraft(input, scope,
    new FallbackLlmService([new GroqLlmService('fake'), new GeminiLlmService('unused')]), new Date(), run);
  await assert.rejects(plan(), /Groq HTTP 400/);
  assert.ok(updates.some(event => 'detail' in event && event.detail === '資料較多，分成 2 組處理'));
  assert.deepEqual(calls.map(c => c.stage + ':' + c.keys.join('')), [
    'outline:abc', 'outline:ab', 'outline:c', 'tasks:abc', 'tasks:ab', 'tasks:c',
  ]);
  calls.length = 0;
  interrupted = false;
  const result = await plan();
  assert.deepEqual(calls.map(c => c.keys), [['c']]);
  const steps = run.completedSteps();
  assert.deepEqual(steps.map(s => s.step), ['outline', 'tasks-0']);
  assert.deepEqual(JSON.parse(steps[0].data).rows[0].focus.map((f: { id: string }) => f.id),
    Object.values(result.focuses).map(f => f.id));
});

test('a deadline correction on the smaller fallback fits without resending the rejected task list', async t => {
  const input = await fixture();
  let invalid = true;
  const calls = backend(t, call => {
    if (call.stage !== 'tasks' || !invalid) return;
    invalid = false;
    const { batch_focus: [focus] } = JSON.parse(call.prompt.split('\n')[1]);
    const task = { focus_id: focus.id, course_key: focus.course_key, assessment_id: null,
      title: '期中考複習', type: 'reading', phase: 'learn', chapters: [], deadline: '2099-12-31',
      reason: '多餘的舊回應'.repeat(1800) };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ tasks: [task] }) } }] });
  });
  const unavailable = { model: 'primary', maxRequestTokens: 200000,
    async generate() { throw new LlmUnavailable('busy', 503, 60); } };
  const llm = new FallbackLlmService([unavailable, new GroqLlmService('fake', undefined, undefined, 3500)]);
  const plan = await generateTaskDraft(input, { ...scope, course_keys: ['a'] }, llm, new Date());
  const tasks = calls.filter(call => call.stage === 'tasks');
  assert.equal(tasks.length, 2);
  assert.ok(tasks[1].tokens <= 3500);
  assert.match(tasks[1].prompt.slice(tasks[0].prompt.length), /期中考複習：deadline 收到 2099-12-31，允許範圍為/);
  assert.doesNotMatch(tasks[1].prompt, /多餘的舊回應/);
  assert.equal(plan.tasks[0].deadline, scope.to);
});

test('distinguishes the configured single-request input budget from a provider HTTP 413', async t => {
  const input = await fixture();
  const calls = backend(t, tooLarge);
  const remoteError = /Groq 拒絕這次請求（HTTP 413）。輸入加上預留輸出估計約 \d+ tokens/;
  const plan = (keys: string[], limit: number) => generateTaskDraft(input, { ...scope, course_keys: keys },
    new GroqLlmService('fake', undefined, undefined, limit), new Date());
  await assert.rejects(plan(['a'], 10), /Groq 提示與回應格式估計約 \d+ tokens，超過本機設定的單次輸入上限 10 tokens/);
  assert.equal(calls.length, 0);
  await assert.rejects(plan(['a'], 7000), remoteError);
  await assert.rejects(plan([], 7000), remoteError);
  assert.deepEqual(calls.map(c => c.keys), [['a'], ['a', 'b', 'c'], ['a', 'b']]);
});

test('a smaller fallback budget still permits a split after a real Groq 413', async t => {
  const input = await fixture();
  for (const course of input.courses) course.course = { ...course.course, name: '課'.repeat(1500) };
  let fallback = false;
  const calls = backend(t, call => fallback && call.stage === 'outline' && call.keys.length === 2 ? tooLarge() : undefined);
  await generateTaskDraft(input, scope, new GroqLlmService('fake'), new Date());
  const limit = calls[0].tokens - 1;
  calls.length = 0;
  fallback = true;
  const primary = { model: 'primary', maxRequestTokens: 200000,
    async generate() { throw new LlmUnavailable('daily quota', 429, 1); } };
  const llm = new FallbackLlmService([primary, new GroqLlmService('fake', undefined, undefined, limit)]);
  const plan = await generateTaskDraft(input, scope, llm, new Date());
  assert.deepEqual(calls.filter(c => c.stage === 'outline').map(c => c.keys), [['a', 'b'], ['a'], ['b'], ['c']]);
  assert.ok(calls.every(c => c.tokens <= limit));
  assert.equal(plan.tasks.length, 3);
});
