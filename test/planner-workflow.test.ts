import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const workflow = await readFile(new URL('../frontend/dist/planner-workflow.js', import.meta.url), 'utf8');

test('a duplicate block report refreshes the PWA plan and only that conflict becomes a toast', async () => {
  const messages: string[] = [];
  const latest = { schedule: { scope: { from: '2026-12-01', to: '2026-12-07' } }, tasks: [], schedule_blocks: [] };
  let error = Object.assign(new Error('這段已回報過'), { status: 409 });
  let reads = 0;
  const state = { needsRefresh: false, plan: null };
  const context = {
    state, Syllabus: { userId: () => 'student' }, render() {}, FormData: Map,
    showToast: (message: string) => messages.push(message),
    PlannerAPI: {
      post(path: string, body: { block_id: string }) {
        assert.equal(path, 'tasks/task-1/completions');
        assert.equal(body.block_id, 'block-1');
        throw error;
      },
      get(path: string) { assert.equal(path, 'plans/latest'); reads++; return latest; },
    },
  };
  const report = runInNewContext(workflow + '\ntaskMutation', context);
  const button = { dataset: { id: 'task-1', block: 'block-1' }, form: { reportValidity: () => true,
    elements: { actual_minutes: { value: '30' }, difficulty: { value: '3' }, understanding: { value: '4' } } } };
  await report('api-report', button);
  assert.equal(state.plan, latest);
  assert.equal(state.needsRefresh, false);
  assert.equal(reads, 1);
  assert.match(messages[0], /已經回報完成/);

  error = Object.assign(new Error('這個任務目前是 done，不能再回報完成'), { status: 409 });
  await assert.rejects(report('api-report', button), error);
  assert.equal(reads, 2);
  assert.equal(messages.length, 1);
});
