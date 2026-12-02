import { setCalendarPlan } from './weekly-calendar.js';
import { loadInput, showDataWarnings } from './planning-input.js';

const form = document.querySelector('#planner');
const result = document.querySelector('#result');
const status = document.querySelector('#status');
const sourceInfo = document.querySelector('#source-info');
const currentUserKey = 'course-scheduler.current-user';
const userField = form.elements.namedItem('user_id');
const submit = form.querySelector('button[type="submit"]');
const decisionPanel = document.querySelector('#decision');
const decisionButtons = decisionPanel.querySelectorAll('button[data-action]');
const missedButton = document.querySelector('#check-missed');
const completionResult = document.querySelector('#completion-result');
const missedResult = document.querySelector('#missed-result');
let draftId = null;
let accountRevision = 0;
let viewRevision = 0;
try {
  userField.value = localStorage.getItem(currentUserKey) || '';
} catch { /* Browser storage is optional. */ }

userField.addEventListener('input', () => {
  accountRevision++;
  viewRevision++;
  result.hidden = true;
  showDataWarnings();
  draftId = null;
  setCalendarPlan(null);
  status.textContent = '尚未產生計畫';
});
userField.addEventListener('change', restorePlan);
document.querySelector('#load-input').addEventListener('click', restorePlan);

const shortDate = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function requestJson(path, body) {
  const response = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

const blockTime = block => `${block.date} ${block.start_time}–${block.end_time}`;

function completionForm(task, blocks) {
  const details = element('details', undefined, 'completion-form');
  const fields = element('form');
  function field(label, input) {
    const wrapper = element('label', label);
    wrapper.append(input);
    fields.append(wrapper);
    return input;
  }
  function number(label, max, value) {
    const input = element('input');
    Object.assign(input, { type: 'number', required: true, min: 1, max, value });
    return field(label, input);
  }
  const block = element('select');
  block.add(new Option('整個任務', ''));
  for (const b of blocks) block.add(new Option(blockTime(b), b.block_id));
  if (blocks.length) field('回報範圍', block);
  const minutes = number('實際分鐘數', 1440, '');
  const difficulty = number('難度（1–5）', 5, 3);
  const understanding = number('理解程度（1–5）', 5, 3);
  const review = element('input');
  review.type = 'checkbox';
  field('需要再複習', review);
  const send = element('button', '送出回報');
  send.type = 'submit';
  fields.append(send);
  fields.addEventListener('submit', event => {
    event.preventDefault();
    const body = { actual_minutes: minutes.valueAsNumber, difficulty: difficulty.valueAsNumber,
      understanding: understanding.valueAsNumber, need_review: review.checked, block_id: block.value || null };
    submitFeedback(`/api/tasks/${encodeURIComponent(task.task_id)}/completions`, body, completionResult, report => {
      const flagged = task.chapters.filter(ch => report.user_course.chapter_mastery[ch]?.need_review);
      return [element('strong', `已回報「${task.title}」`),
        element('p', `本課速度係數：${report.user_course.speed.default.factor} 倍`),
        element('p', '需複習章節：' + (flagged.join('、') || '無')),
        element('p', '新增複習任務：' + (report.review_task?.title ?? '無'))];
    });
  });
  details.append(element('summary', '回報完成'), fields);
  return details;
}

function checkMissed(plan) {
  submitFeedback('/api/plans/latest/missed', {}, missedResult, report => {
    const titles = new Map(plan.tasks.map(task => [task.task_id, task.title]));
    const blocks = new Map(plan.schedule_blocks.map(b => [b.block_id, b]));
    const rows = [element('strong', `本次檢查：錯過 ${report.missed_blocks.length} 個時段、${report.missed_tasks.length} 項任務`)];
    for (const id of report.missed_blocks) {
      const b = blocks.get(id);
      rows.push(element('p', '時段：' + (b ? `${blockTime(b)}　${titles.get(b.task_id) ?? b.task_id}` : id)));
    }
    for (const id of report.missed_tasks) rows.push(element('p', '任務：' + (titles.get(id) ?? id)));
    return rows;
  });
}

async function submitFeedback(path, body, panel, describe) {
  if (submit.disabled || draftId) return;
  const revision = ++viewRevision;
  const user_id = userField.value.trim();
  submit.disabled = true;
  panel.textContent = '處理中…';
  try {
    const report = await requestJson(path, { ...body, user_id });
    if (revision !== viewRevision) return;
    const decision = report.reschedule;
    panel.replaceChildren(...describe(report), element('p', decision.reasons.join('；') || '目前無需重新排程。'));
    if (decision.needed) {
      const adjust = element('button', '依回饋重新排程');
      adjust.type = 'button';
      adjust.addEventListener('click', () => adjustPlan(undefined, decision));
      panel.append(adjust);
    }
    await loadLatestPlan(user_id, revision, true);
    if (revision === viewRevision && report.user_course) await loadInput();
  } catch (error) {
    if (revision === viewRevision) {
      panel.textContent = error.message;
      if (body.block_id && error.status === 409 && error.message === '這段已回報過') {
        await loadLatestPlan(user_id, revision, true);
      }
    }
  } finally {
    submit.disabled = false;
    if (revision === viewRevision) panel.focus();
  }
}

function missedControls(task, expired = true) {
  const controls = element('div', undefined, 'actions');
  const date = element('input');
  date.type = 'date';
  date.setAttribute('aria-label', task.title + '的新期限');
  const skip = element('button', '跳過'), extend = element('button', '延後期限');
  async function edit(action) {
    if (submit.disabled) return;
    if (action === 'extend' && !date.value) {
      date.required = true;
      date.reportValidity();
      return;
    }
    const revision = ++viewRevision;
    submit.disabled = true;
    try {
      await requestJson(`/api/tasks/${encodeURIComponent(task.task_id)}/${action}`,
        { user_id: userField.value.trim(), ...(action === 'extend' && { deadline: date.value }) });
      if (revision !== viewRevision) return;
      await loadLatestPlan(userField.value.trim(), revision);
    } catch (error) {
      if (revision === viewRevision) status.textContent = error.message;
    } finally { submit.disabled = false; }
  }
  skip.addEventListener('click', () => edit('skip'));
  extend.addEventListener('click', () => edit('extend'));
  controls.append(skip);
  if (expired) controls.append(date, extend);
  return controls;
}

function renderSummary(plan) {
  const container = document.querySelector('#summary');
  const notes = plan.notes;
  if (!Array.isArray(notes)) {
    // 舊版計畫沒有分段摘要，直接顯示原文。
    container.replaceChildren(element('p', plan.schedule.summary, 'summary-text'));
    return;
  }
  const items = notes.map(note => {
    const item = element('li', undefined, 'summary-period');
    item.append(element('strong', `${shortDate(note.from)}～${shortDate(note.to)}`), element('p', note.summary));
    if (note.issues.length) {
      const details = element('details', undefined, 'summary-issues');
      details.append(element('summary', `有 ${note.issues.length} 項任務未排入`));
      const list = element('ul');
      list.append(...note.issues.map((issue, index) => {
        const row = element('li', issue);
        const task = plan.tasks.find(t => t.task_id === note.issue_task_ids?.[index]);
        if (task?.status === 'missed' && task.deadline < plan.schedule.scope.from) row.append(missedControls(task));
        return row;
      }));
      details.append(list);
      item.append(details);
    }
    return item;
  });
  const pending = plan.tasks.filter(task => task.status === 'pending');
  const children = [element('ol', undefined, 'summary-periods')];
  children[0].append(...items);
  if (!items.length) children[0].append(element('li', plan.schedule.summary));
  if (pending.length) {
    const details = element('details', undefined, 'summary-pending');
    details.append(element('summary', `${pending.length} 項任務未能完整排入，保留為待排`));
    const list = element('ul');
    list.append(...pending.map(task => element('li', `${task.title}（截止 ${shortDate(task.deadline)}，${task.estimate.minutes} 分鐘）`)));
    details.append(list);
    children.push(details);
  }
  container.replaceChildren(...children);
}

function copyableRule(rule, title) {
  const details = element('details');
  const json = JSON.stringify(rule, null, 2);
  const copy = element('button', '複製規則');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(json); copy.textContent = '已複製'; }
    catch { copy.textContent = '請選取規則文字複製'; }
  });
  details.append(element('summary', title), element('pre', json), copy);
  return details;
}

function lowerTargets(courses) {
  const list = element('ul');
  list.append(...courses.map(c => element('li', `${c.name}（目標 ${c.target_grade} 分，任務共 ${c.minutes} 分鐘）`)));
  return [element('h4', '降低目標成績'), list, element('p', '調整目標成績後，請重新產生計畫（會重新呼叫 Gemini）。')];
}

function renderDecision(plan) {
  const range = i => `${shortDate(i.from)}～${shortDate(i.to)}`;
  const numbers = i => `需要 ${i.required_minutes} 分鐘，可用 ${i.available_minutes} 分鐘，還差 ${i.missing_minutes} 分鐘`;
  function intervalDetails(i) {
    const rows = [element('p', range(i) + ' · ' + numbers(i)),
      element('p', '涉及課程：' + i.courses.map(c => c.name).join('、'))];
    if (i.reason) {
      const titles = plan.tasks.filter(t => i.task_ids.includes(t.task_id)).map(t => t.title);
      rows.push(element('p', i.reason + '：' + titles.join('、')));
    }
    return rows;
  }
  document.querySelector('#decision-message').textContent = plan.message;
  const sections = document.querySelector('#decision-sections');
  sections.replaceChildren();
  if (plan.overall) {
    const overall = plan.overall;
    const block = element('section');
    block.append(element('h3', '整體時間不足'), element('p', '整個規劃期間 · ' + numbers(overall)));
    for (const i of overall.intervals) block.append(...intervalDetails(i));
    const adjust = overall.suggestions.adjust_regular_time;
    block.append(element('h4', '調整平常的可用時間'),
      element('p', `每週需增加 ${adjust.weekly_extra_minutes} 分鐘的可用時間。`),
      element('p', adjust.raise_daily_max_to === null ? '請擴充每週時段，並確認每日上限足夠。'
        : `沿用現有時段時，將平常規則的每日上限至少提高到 ${adjust.raise_daily_max_to} 分鐘。`),
      element('p', '修改學習設定中原本的時段規則，保留各規則的有效日期。'),
      copyableRule(adjust.availability_rule, '平常時段規則 JSON'), ...lowerTargets(overall.suggestions.lower_target));
    sections.append(block);
  }
  for (const i of plan.short_term) {
    const block = element('section');
    block.append(element('h3', '短期時間不足'), ...intervalDetails(i), element('h4', '加開非常時期時段'));
    const { add_time, extend_exam_buffer, lower_target } = i.suggestions;
    if (add_time) {
      block.append(element('p', add_time.raise_daily_max_to === null
        ? `每日上限設為 ${add_time.availability_rule.daily_max_minutes} 分鐘，並在每個可用日增加 ${add_time.extra_minutes_per_day} 分鐘的時段。`
        : `將每日上限提高至 ${add_time.raise_daily_max_to} 分鐘。`),
      element('p', '請在學習設定中新增這條規則。'), copyableRule(add_time.availability_rule, '非常時期規則 JSON'));
    } else {
      block.append(element('p', '現有日期限制或行事曆無法加開足夠時段。請確認設定或調整規劃範圍。'));
    }
    if (extend_exam_buffer) block.append(element('h4', '提早開始準備'),
      element('p', `將考前保留天數從 ${extend_exam_buffer.current_days} 天延長到 ${extend_exam_buffer.suggested_days} 天。`));
    block.append(...lowerTargets(lower_target));
    sections.append(block);
  }
}

function showPlan(plan, keepFeedback = false) {
  showDataWarnings(plan.data_warnings);
  const labels = { scheduled: '已排', pending: '待排', done: '已完成', missed: '已錯過', skipped: '已跳過', superseded: '已取代' };
  draftId = plan.status === 'needs_decision' ? plan.draft_id : null;
  decisionPanel.hidden = !draftId;
  document.querySelector('#result .summary').hidden = Boolean(draftId);
  if (draftId) renderDecision(plan);
  else renderSummary(plan);
  const courseChanges = document.querySelector('#course-changes');
  const changeLabels = { dates_only: '課程或評量日期已變更', content_changed: '評量內容或目標成績已變更',
    reactivated: '課程已重新啟用', deactivated: '課程已停用或無法排程', source_updated: '課程資料已更新' };
  courseChanges.replaceChildren();
  for (const reason of plan.reschedule?.reasons ?? []) {
    if (reason.code !== 'course_updated') continue;
    const row = element('p', reason.course_key + '：' + changeLabels[reason.kind] + ' ');
    if (!draftId && ['content_changed', 'reactivated'].includes(reason.kind)) {
      const button = element('button', '重新產生此課');
      button.type = 'button';
      button.onclick = () => adjustPlan(undefined, { endpoint: '/api/plans/latest/regenerate-course', course_key: reason.course_key });
      row.append(button);
    }
    courseChanges.append(row);
  }
  if (!keepFeedback) {
    completionResult.replaceChildren();
    missedResult.replaceChildren();
  }
  missedButton.hidden = Boolean(draftId);
  missedButton.onclick = () => checkMissed(plan);
  const list = document.querySelector('#tasks');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
  list.replaceChildren(...plan.tasks.map(task => {
    const item = element('li');
    const course = element('span', task.course_key, 'course-chip task-course');
    course.dataset.taskCourse = task.course_key;
    item.append(element('strong', task.title), course,
      element('p', `${labels[task.status] ?? task.status} · ${task.estimate.minutes} 分鐘 · 截止 ${task.deadline}\n${task.pending_reason ?? task.reason}`));
    if (!draftId && ['scheduled', 'pending'].includes(task.status)) {
      const blocks = plan.schedule_blocks.filter(b => b.task_id === task.task_id && ['planned', 'missed'].includes(b.status ?? 'planned'));
      item.append(completionForm(task, blocks));
    }
    if (!draftId && task.status === 'missed') item.append(missedControls(task, task.deadline < today));
    return item;
  }));
  if (!plan.tasks.length) list.append(element('li', '沒有學習任務'));
  setCalendarPlan(plan);
  result.hidden = false;
}

function restorePlan() {
  const id = userField.value.trim();
  try {
    if (id) localStorage.setItem(currentUserKey, id);
    else localStorage.removeItem(currentUserKey);
  } catch { /* Browser storage is optional. */ }
  if (!id || submit.disabled || draftId) return;
  if (sourceInfo.hidden) {
    sourceInfo.hidden = false;
    requestJson('/api/source-info').then(info => { sourceInfo.textContent = '資料來源：' + info.label; })
      .catch(error => { sourceInfo.textContent = '無法讀取資料來源：' + error.message; });
  }
  return loadLatestPlan(id, ++viewRevision);
}

async function loadLatestPlan(id, revision, keepFeedback = false) {
  try {
    const plan = await requestJson('/api/plans/latest?' + new URLSearchParams({ user_id: id }));
    if (revision !== viewRevision || id !== userField.value.trim()) return;
    if (!plan) return;
    form.elements.namedItem('from').value = plan.schedule.scope.from;
    form.elements.namedItem('to').value = plan.schedule.scope.to;
    form.elements.namedItem('from').dispatchEvent(new Event('input'));
    showPlan(plan, keepFeedback);
    status.textContent = '已載入上次產生的計畫';
  } catch (error) {
    if (revision === viewRevision) status.textContent = `無法載入上次計畫：${error.message}`;
  }
}

async function generatePlan(user_id, from, to, course_keys) {
  const revision = accountRevision;
  viewRevision++;
  submit.disabled = true;
  result.hidden = true;
  setCalendarPlan(null);
  status.textContent = '正在產生計畫…';
  let polling = false;
  let finished = false;
  const timer = setInterval(async () => {
    if (polling || finished || revision !== accountRevision) return;
    polling = true;
    try {
      const response = await fetch('/api/planning-progress?' + new URLSearchParams({ user_id }));
      const { message } = await response.json();
      if (!finished && revision === accountRevision && message) status.textContent = message;
    } catch { /* The plan request reports its own connection status. */ }
    finally { polling = false; }
  }, 1000);
  try {
    const plan = await requestJson('/api/plans', { user_id, scope: { from, to, course_keys } });
    if (revision !== accountRevision) return;
    showPlan(plan);
    status.textContent = draftId ? '時間不足，請選擇下一步' : '已產生計畫';
  } catch (error) {
    if (revision === accountRevision) {
      status.textContent = error.message;
      if (draftId) result.hidden = false;
    }
  } finally {
    finished = true;
    clearInterval(timer);
    submit.disabled = false;
  }
}

async function adjustPlan(action, decision) {
  if (!userField.value.trim()) {
    status.textContent = '請輸入使用者 ID';
    userField.focus();
    return;
  }
  if (submit.disabled || (action && !draftId)) return;
  const revision = ++viewRevision;
  submit.disabled = true;
  decisionButtons.forEach(button => { button.disabled = true; });
  status.textContent = '正在依目前設定重新排程…';
  try {
    const path = action ? `/api/plans/drafts/${encodeURIComponent(draftId)}/decision` : decision?.endpoint ?? '/api/plans/latest/adjust';
    const plan = await requestJson(path, { user_id: userField.value.trim(), action,
      trigger: decision?.trigger, trigger_ref: decision?.trigger_ref, course_key: decision?.course_key });
    if (revision !== viewRevision) return;
    showPlan(plan);
    status.textContent = draftId ? '仍有時間不足的區間，請查看更新後的建議' : '已儲存計畫';
  } catch (error) {
    if (revision === viewRevision) status.textContent = error.message;
  } finally {
    submit.disabled = false;
    decisionButtons.forEach(button => { button.disabled = false; });
  }
}
decisionButtons.forEach(button => button.addEventListener('click', () => adjustPlan(button.dataset.action)));
document.querySelector('#adjust-plan').addEventListener('click', () => adjustPlan());

form.addEventListener('submit', event => {
  event.preventDefault();
  if (submit.disabled) return;
  const data = new FormData(form);
  const { user_id, from, to } = Object.fromEntries(data);
  const keys = data.getAll('course_key');
  if (!keys.length) {
    status.textContent = '請先載入課程，並至少勾選一門要安排自習的課程。';
    return;
  }
  const allSelected = keys.length === form.querySelectorAll('input[name="course_key"]').length;
  generatePlan(user_id.trim(), from, to, allSelected ? [] : keys);
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Service worker:', error));
}
if (userField.value.trim()) {
  restorePlan();
  loadInput();
}

