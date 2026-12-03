import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action, browserCase, nav, sizes } from './browser.mjs';
import { LlmUnavailable } from '../../src/errors.ts';
import { A } from '../../test/support/release.mjs';

const titles = ['讀取課程資料', '分析每週學習目標', '安排讀書任務', '排入可讀時段', '完成'];

for (const size of sizes) test('generation stages, legacy regeneration and retry at ' + size.width, async t => {
  const r = await browserCase(t, size);
  const { page } = r;
  await r.onboard();
  await r.edit(({ user }) => { user.setup_progress = { stage: 4, highest_stage: 4, plan_id: null }; });
  await r.open();
  await page.locator('#plan-end-date').fill('2026-10-11');

  // Hold input, outline, and each of the three real task batches until the browser observes them.
  const gates = Array.from({ length: 5 }, () => Promise.withResolvers());
  const failBatch = Promise.withResolvers();
  const retryBatch = Promise.withResolvers();
  let call = 0, regenerationBatches = 0, regenerationOutlines = 0;
  const load = r.source.load.bind(r.source);
  t.mock.method(r.source, 'load', async (...args) => { await gates[0].promise; return load(...args); });
  r.model.generate = async function (prompt) {
    const data = JSON.parse(prompt.split('\n')[1]);
    if (data.batch_focus) this.notify('等待配額後重試', 'AI 暫時忙碌，約 10 秒後繼續');
    if (data.completed_tasks) {
      if (data.weeks) regenerationOutlines++;
      else if (++regenerationBatches === 1) {
        await failBatch.promise;
        throw new LlmUnavailable('Groq HTTP 503，建議等待 10 秒。已保留批次進度。', 503, 10);
      } else await retryBatch.promise;
    } else await gates[++call].promise;
    if (data.weeks) return { weeks: data.weeks.map(({ from }) =>
      ({ from, focus: [{ course_key: A, topic: '閱讀封包章節' }] })) };
    return { tasks: data.batch_focus.map(f => ({
      focus_id: f.id, course_key: A, title: f.topic, assessment_id: null, type: 'reading', phase: 'learn',
      chapters: [], priority: 1, deadline: data.scope.to, reason: '依每週目標閱讀',
      estimate: { base_minutes: 30, difficulty_mult: 1, familiarity_mult: 1, speed_factor: 1 },
    })) };
  };

  const loader = page.getByRole('dialog', { name: '正在產生讀書計畫' });
  async function checkLine(title) {
    await loader.getByText(title, { exact: true }).waitFor();
    assert.equal(await loader.getByRole('status').count(), 1);
    assert.equal(await loader.getByRole('status').getAttribute('aria-live'), 'polite');
    assert.equal((await loader.getByRole('status').innerText()).trim(), title);
    assert.deepEqual(await loader.getByRole('listitem').allTextContents(), ['分析每週需求','產生計畫','前往今日安排']);
    const phase = titles.indexOf(title);
    assert.deepEqual(await loader.locator('.planning-steps li').evaluateAll(rows => rows.map(row => row.dataset.phase)),
      phase < 0 ? ['waiting','waiting','waiting'] : phase < 2 ? ['current','waiting','waiting'] :
        phase < 4 ? ['done','current','waiting'] : ['done','done','done']);
  }
  async function capture(title, name) {
    await checkLine(title);
    const box = await loader.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= size.width && box.y >= 0 && box.y + box.height <= size.height);
    await r.shot('stages/' + name);
  }
  const polls = '**/api/planning-progress?*';
  try {
    await page.evaluate(() => {
      window.stageTitles = [];
      new MutationObserver(() => {
        const dialog = document.querySelector('.planning-loader[open]');
        if (dialog) window.stageTitles.push(dialog.querySelector('[data-planning-progress]').innerText.trim());
      }).observe(document.body, { childList: true, characterData: true, subtree: true });
    });
    await action(page, 'finish-setup').click();
    await capture(titles[0], 'input');
    gates[0].resolve();
    await capture(titles[1], 'outline');
    for (let batch = 1; batch <= 3; batch++) {
      const polled = page.waitForResponse(async res => {
        if (!res.url().includes('/api/planning-progress?')) return false;
        const snapshot = await res.json();
        return snapshot.batch?.current === batch && snapshot.batch.total === 3 && snapshot.detail.includes('AI 暫時忙碌');
      });
      gates[batch].resolve();
      await polled;
      await capture(titles[2], 'tasks-' + batch);
    }
    // Hold the browser clock for the two short terminal stages while encoding each screenshot.
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 2000));
    gates[4].resolve();
    await capture(titles[3], 'schedule');
    await page.clock.runFor(550);
    await capture(titles[4], 'done');
    await page.clock.runFor(650);
    await page.locator('.today-dashboard h1').waitFor();
    assert.deepEqual(await page.evaluate(() => window.stageTitles.filter((s, i, all) => !i || s !== all[i - 1])), titles);
    await page.clock.resume();

    await r.edit(s => { s.user_courses.find(c => c.course_key === A).target_grade = 90; });
    await r.open();
    await nav(page, 'courses');
    await page.locator('.course-overview-card').filter({ hasText: '網路概論 A' }).getByRole('button').click();
    const regenerate = action(page, 'regenerate-course');
    await page.route(polls, route => route.fulfill({ json: { message: '第 1/3 批，等待重試，AI 暫時忙碌' } }));
    await regenerate.click();
    await checkLine('產生計畫中…');
    failBatch.resolve();
    const error = page.getByRole('alert');
    await error.filter({ hasText: '暫時無法產生計畫（HTTP 503），已保留設定。請稍後再試。' }).waitFor();
    assert.doesNotMatch(await error.innerText(), /批|等待|AI 暫時忙碌/);
    assert.ok(await regenerate.isEnabled());
    await r.shot('stages/error-tasks');
    await page.unroute(polls);
    await regenerate.click();
    await checkLine(titles[2]);
    retryBatch.resolve();
    await checkLine(titles[4]);
    await page.locator('.today-dashboard h1').waitFor();
    assert.equal(regenerationOutlines, 1);
    assert.equal(regenerationBatches, 4);
  } finally {
    for (const gate of [...gates, failBatch, retryBatch]) gate.resolve();
  }
});
