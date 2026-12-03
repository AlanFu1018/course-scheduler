import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, browserCase, nav, sizes } from './browser.mjs';
import { scope, slot } from '../../test/support/release.mjs';

for (const size of sizes) test('weekly plan explains its counts and scrolls long pending reasons at ' + size.width, async t => {
  const r = await browserCase(t, size);
  await r.onboard();
  await r.edit(({ user }) => { user.availability[0].weekly_slots = [slot(1, '19:00', '20:00'), slot(5, '19:00', '20:00')]; });
  const generate = r.model.generate.bind(r.model);
  r.model.generate = async prompt => {
    const result = await generate(prompt);
    if (!result.tasks) return result;
    return { tasks: result.tasks.flatMap((task, taskIndex) => Array.from({ length: 8 }, (_, i) => ({
      ...task, title: `封包交換與傳輸延遲・第 ${taskIndex + 1} 章習題 ${i + 1}`,
    }))) };
  };
  const draft = await r.post('plans', { scope });
  const accepted = await r.post('plans/drafts/' + draft.draft_id + '/decision', { action: 'accept_pending' });
  await r.post('tasks/' + accepted.schedule_blocks[0].task_id + '/skip');
  const plan = await r.get('plans/latest');
  const tasks = plan.tasks.filter(task => !['skipped', 'superseded'].includes(task.status));
  const blocks = plan.schedule_blocks.filter(block => block.status !== 'cancelled');
  const skipped = new Set(plan.data_warnings.skipped_courses.map(course => course.course_key));
  const issues = plan.notes.flatMap(note => note.issues);
  assert.ok(issues.length > 10 && blocks.length && skipped.size, 'fixture includes placed blocks, pending tasks and course warnings');
  assert.ok(blocks.length < plan.schedule_blocks.length && tasks.length < plan.tasks.length);

  await r.open();
  await nav(r.page, 'calendar');
  const opener = action(r.page, 'show-analysis-reasons');
  await opener.click();
  const dialog = r.page.getByRole('dialog');
  const heading = dialog.getByRole('heading', { name: '這份計畫是怎麼排的' });
  const close = dialog.getByRole('button', { name: '我看完了' });
  await heading.waitFor();
  const content = (await dialog.innerText()).replace(/\s+/g, '');
  assert.match(content, /期間14天/);
  assert.ok(content.includes(`任務${tasks.length}項・${blocks.length}段`));
  assert.ok(content.includes(`略過${skipped.size}門`));
  assert.match(content, /怎麼分配的/);
  assert.match(content, /逐科資料提醒/);
  const summary = plan.notes[0].summary.replace(/\s+/g, '');
  assert.equal(content.split(summary).length - 1, 1, 'the schedule and its batch notes share this summary');
  const pending = dialog.locator('details').filter({ has: r.page.locator('summary', { hasText: '待排原因' }) });
  assert.equal(await pending.evaluate(el => el.open), false);
  await r.shot('redesign/reasons');

  await pending.locator('summary').click();
  assert.equal(await pending.evaluate(el => el.open), true);
  const lastPending = tasks.findLast(task => task.status === 'pending');
  assert.ok((await pending.innerText()).includes(lastPending.title));
  const body = dialog.locator('.reasons-body');
  const before = await Promise.all([heading.boundingBox(), close.boundingBox()]);
  const distance = await body.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(distance > 100, 'long reasons scroll within the dialog body');
  for (const [index, element] of [heading, close].entries()) {
    const rect = await element.boundingBox();
    assert.ok(rect.y >= 0 && rect.y + rect.height <= size.height + 1);
    assert.ok(Math.abs(rect.y - before[index].y) < 1, 'header and footer stay in place');
  }
  await close.click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await opener.evaluate(el => el === document.activeElement), true);
});
