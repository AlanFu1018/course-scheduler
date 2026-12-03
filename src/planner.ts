import { randomUUID } from 'node:crypto';
import { availableDays, shiftDate } from './availability.ts';
import type { Day, Scope } from './availability.ts';
import { check, isDate, timeMinutes } from './data.ts';
import type { Course, DataWarnings, PlanningInput } from './data.ts';
import { estimateTokens, type LlmService } from './llm.ts';
import { LlmRequestTooLarge, LlmResponseError, RequestError } from './errors.ts';
import { assessmentDeadline, promptCourse, promptState } from './planner-prompt.ts';
import { blockMinutes, dayCapacity, scheduleTasks, dateRestriction, isExamPreparation, unfinishedBlockMinutes,
  minimumBlock, minimumStudyMinutes, reviewTypes, weekStart, shortDate } from './scheduler.ts';
import { assessShortfall } from './shortfall.ts';
import type { Block, SavedBlock } from './scheduler.ts';
import { estimateBasis, estimatedMinutes } from './estimate.ts';
import type { Estimate } from './estimate.ts';
import type { StageUpdate } from './planning-progress.ts';
import type { Completion, Trigger } from './feedback.ts';
import { adjustedDeadline, courseChanges, courseVersions, needsRegeneration, placementVersions,
  type CourseChange, type CourseVersions } from './course-versions.ts';

const taskTypes = ['reading', 'notes', 'examples', 'past_exam', 'mock_exam', 'error_review', 'final_review', 'homework', 'review'] as const;
const phases = ['learn', 'practice', 'sprint'] as const;
type TaskDraft = {
  course_key: string; assessment_id: string | null; type: typeof taskTypes[number];
  phase: typeof phases[number]; title: string; chapters: string[]; estimate: Estimate;
  deadline: string; priority: number; reason: string;
};
export type Task = Omit<TaskDraft, 'estimate'> & {
  estimate: Estimate & { minutes: number }; task_id: string; user_id: string; plan_id: string;
  schema_version: string; status: 'pending' | 'scheduled' | 'done' | 'missed' | 'skipped' | 'superseded';
  source: 'ai' | 'auto_review' | 'user'; parent_task_id: string | null;
  remaining_minutes?: number; unplaced_minutes?: number; pending_reason?: string;
  completions: Completion[]; created_at: string; updated_at: string;
};

const string = { type: 'string' };
const number = { type: 'number' };
const array = (items: object) => ({ type: 'array', items });
const object = (properties: Record<string, object>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
function batchSchema(focusIds: string[], courses: Course[]) {
  const ids = [...new Set(courses.flatMap(c => c.course.textbook.chapters.map(ch => ch.id)))];
  // With no chapter IDs, validateTask filters every reference from the returned array.
  const chapters = array(ids.length ? { ...string, enum: ids } : string);
  return object({ tasks: array(object({
    focus_id: { ...string, enum: focusIds },
    course_key: string, assessment_id: { type: ['string', 'null'] },
    type: { ...string, enum: taskTypes }, phase: { ...string, enum: phases },
    title: string, chapters, deadline: string, priority: number, reason: string,
    estimate: object({ base_minutes: number, difficulty_mult: number, familiarity_mult: number, speed_factor: number }),
  })) });
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDateBounds(value: unknown, first: string, last: string) {
  check(isDate(value) && first <= value && value <= last, `日期超出允許範圍：${value}`);
}

function estimateMinutes(estimate: Estimate) {
  const minutes = estimatedMinutes(estimate);
  check(Number.isSafeInteger(minutes) && minutes > 0, '公式算出的估時必須為正整數');
  return minutes;
}

export function phaseForType(type: TaskDraft['type']) {
  return type === 'reading' || type === 'notes' ? 'learn' : 'practice';
}

function validateTask(task: TaskDraft, courses: Course[], scope: Scope, log: PlanningRun['log']): TaskDraft {
    const course = courses.find(course => course.course_key === task?.course_key);
    check(course && taskTypes.includes(task.type) && phases.includes(task.phase), '任務課程、類型或階段無效');
    const assessment = course.assessments.find(item => item.id === task.assessment_id);
    check(task.assessment_id === null || assessment, '任務引用了未知評量');
    check(Array.isArray(task.chapters) && task.chapters.every(id => typeof id === 'string'), '任務章節必須為字串清單');
    const chapters = task.chapters.filter(id => {
      const known = course.course.textbook.chapters.some(chapter => chapter.id === id);
      if (!known) log?.(`${task.title}：移除未知章節 ${id}`);
      return known;
    });
    const earliest = course.start_date > scope.from ? course.start_date : scope.from;
    const limit = assessment ? assessmentDeadline(assessment) : course.end_date;
    const latest = limit < course.end_date ? limit : course.end_date;
    check(isDate(task.deadline) && earliest <= task.deadline && task.deadline <= latest,
      `deadline 收到 ${task.deadline}，允許範圍為 ${earliest} 至 ${latest}`);
    check(text(task.title) && text(task.reason) && Number.isFinite(task.priority) && task.priority >= 0 && task.priority <= 1,
      '任務名稱、理由或優先度無效');
    const { base_minutes, difficulty_mult, familiarity_mult, speed_factor } = task.estimate;
    check([base_minutes, difficulty_mult, familiarity_mult, speed_factor].every(value => Number.isFinite(value) && value > 0),
      '估時參數必須為正數');
    estimateMinutes(task.estimate);
    let type = task.type;
    if (isExamPreparation(task) && assessment?.type !== 'exam') {
      log?.(`${task.title}：${type} 只用於考試，改為 review`);
      type = 'review';
    }
    let phase = task.phase;
    if (phase === 'sprint' && !(assessment?.type === 'exam' && reviewTypes.has(type))) {
      phase = phaseForType(type);
      log?.(`${task.title}：sprint 不適用，改為 ${phase}`);
    }
    return {
      course_key: task.course_key, assessment_id: task.assessment_id, type, phase,
      title: task.title, chapters, deadline: task.deadline, priority: task.priority, reason: task.reason,
      estimate: { base_minutes, difficulty_mult, familiarity_mult, speed_factor },
    };
}

type PlacementTask = Pick<Task, 'task_id' | 'title' | 'course_key' | 'assessment_id' | 'type' | 'phase' | 'deadline' | 'status'>
  & { estimate: { minutes: number }; remaining_minutes?: number };

export function validatePlacement(blocks: (Block & Partial<SavedBlock>)[], tasks: PlacementTask[], days: Day[], courses: Course[]) {
  const taskById = new Map(tasks.map(task => [task.task_id, task]));
  const dayByDate = new Map(days.map(day => [day.date, day]));
  const totals = new Map<string, number>();
  const locked = new Map<string, number>();
  const blocksByDate = new Map<string, { start: number; end: number; label: string; fixed: boolean }[]>();
  const errors: string[] = [];
  for (const block of blocks) {
    if (block.status === 'cancelled') continue;
    const task = taskById.get(block.task_id);
    const day = dayByDate.get(block.date);
    if (!task) throw new Error('時段引用了未知任務');
    const start = timeMinutes(block.start_time);
    const end = timeMinutes(block.end_time);
    const duration = end - start;
    const label = `${task.title}（${block.date} ${block.start_time}–${block.end_time}）`;
    const fixed = block.status === 'done' || Boolean(block.locked && (block.status ?? 'planned') === 'planned');
    const intervals = blocksByDate.get(block.date) ?? [];
    intervals.push({ start, end, label, fixed });
    blocksByDate.set(block.date, intervals);
    if (fixed) {
      locked.set(task.task_id, (locked.get(task.task_id) ?? 0) + unfinishedBlockMinutes(block));
      continue;
    }
    if (!day) throw new Error('時段引用了不可排日期');
    if (duration < minimumBlock(day) || duration > day.session_minutes) {
      errors.push(`${label}：長度 ${duration} 分鐘，每段須為 ${minimumBlock(day)} 至 ${day.session_minutes} 分鐘`);
    }
    if (!day.slots.some(slot => timeMinutes(slot.start_time) <= start && end <= timeMinutes(slot.end_time))) {
      errors.push(`${label}：超出可用時間或與上課、行事曆衝突`);
    }
    const course = courses.find(course => course.course_key === task.course_key)!;
    const restriction = dateRestriction(task, course, day);
    if (restriction) errors.push(`${label}：${restriction}`);
    totals.set(task.task_id, (totals.get(task.task_id) ?? 0) + duration);
  }
  for (const [date, intervals] of blocksByDate) {
    if (intervals.every(b => b.fixed)) continue;
    const day = dayByDate.get(date)!;
    intervals.sort((a, b) => a.start - b.start);
    const used = intervals.reduce((sum, interval) => sum + interval.end - interval.start, 0);
    if (used > day.daily_max_minutes) errors.push(`${date}：共 ${used} 分鐘，超過單日上限 ${day.daily_max_minutes} 分鐘`);
    for (let index = 1; index < intervals.length; index++) {
      const gap = intervals[index].start - intervals[index - 1].end;
      if (gap < day.break_minutes && !(intervals[index].fixed && intervals[index - 1].fixed)) {
        errors.push(`${intervals[index - 1].label} 與 ${intervals[index].label}：${gap < 0 ? '重疊' : `只間隔 ${gap} 分鐘`}，須間隔至少 ${day.break_minutes} 分鐘`);
      }
    }
  }
  for (const task of tasks) {
    const expected = task.status === 'scheduled'
      ? Math.max(0, (task.remaining_minutes ?? task.estimate.minutes) - Math.round(locked.get(task.task_id) ?? 0)) : 0;
    if ((totals.get(task.task_id) ?? 0) !== expected) errors.push(task.title + ' 的排程分鐘數不符');
  }
  if (errors.length) throw new Error(errors.join('\n'));
}

async function generateValidated<T>(
  llm: LlmService, run: PlanningRun, prompt: string, schema: object, validate: (value: unknown) => T,
) {
  const { log } = run;
  async function request(instruction: string) {
    const started = Date.now();
    const value = await llm.generate(instruction, schema, message => log?.(message, 'debug'));
    if (log) {
      const data = value as { weeks?: unknown[]; tasks?: TaskDraft[] } | null;
      let detail = '回應格式待驗證';
      if (Array.isArray(data?.weeks)) detail = `逐週重點 ${data.weeks.length} 週`;
      if (Array.isArray(data?.tasks)) detail = `任務 ${data.tasks.length} 項 · ${data.tasks.slice(0, 3).map(t => String(t?.title ?? '').slice(0, 60)).join('、')}`;
      log(`${llm.provider ?? llm.model} 回傳（${((Date.now() - started) / 1000).toFixed(1)} 秒）${detail}`);
    }
    return value;
  }
  const first = await request(prompt);
  try {
    return validate(first);
  } catch (error) {
    log?.(`${llm.provider ?? llm.model} 回應驗證失敗，要求修正：${(error as Error).message}`);
    run.stage?.({ detail: '正在重新確認 AI 的安排' });
    const correction = `\n上次回應不符合規則：${(error as Error).message}。請重新輸出完整 JSON。`;
    const baseTokens = estimateTokens(prompt, schema);
    function correctionFor(limit: number) {
      const available = Math.max(0, limit - baseTokens) * 3;
      return prompt + correction.slice(0, available);
    }
    const instruction = correctionFor(llm.responsePromptLimit ?? llm.maxRequestTokens ?? Infinity);
    let second: unknown;
    try {
      second = await request(instruction);
    } catch (sizeError) {
      // The provider can change between the original response and its correction.
      if (!(sizeError instanceof LlmRequestTooLarge) || sizeError.providerRejected
        || baseTokens > sizeError.limit || estimateTokens(instruction, schema) <= sizeError.limit) throw sizeError;
      second = await request(correctionFor(sizeError.limit));
    }
    try {
      return validate(second);
    } catch (retryError) {
      log?.(`修正後驗證仍失敗：${(retryError as Error).message}`);
      if (retryError instanceof RequestError) throw new LlmResponseError(`${llm.provider ?? llm.model} 修正後驗證仍失敗：${retryError.message}`, { cause: retryError });
      throw retryError;
    }
  }
}

type Week = { from: string; to: string };
type TaskFocus = { id: string; from: string; topic: string };
type CourseFocus = TaskFocus & { course_key: string };

function validateBatch(response: unknown, focuses: CourseFocus[], courses: Course[], scope: Scope, log: PlanningRun['log']) {
  const raw = (response as { tasks?: (TaskDraft & { focus_id: string })[] } | null)?.tasks;
  check(Array.isArray(raw), '模型回應缺少任務清單');
  const errors: string[] = [];
  const rows = [];
  for (const task of raw) {
    try {
      const focus = focuses.find(f => f.id === task?.focus_id);
      check(focus, `未知的學習重點 ${task?.focus_id}，可選 ${focuses.map(f => f.id).join('、')}`);
      check(focus.course_key === task.course_key, `重點「${focus.topic}」屬於 ${focus.course_key}`);
      rows.push({ draft: validateTask(task, courses, scope, log), focus, id: `t_${randomUUID()}` });
    } catch (error) {
      errors.push(`${task?.title ?? '未命名任務'}：${(error as Error).message}`);
    }
  }
  const missing = focuses.filter(f => !rows.some(r => r.focus.id === f.id));
  if (missing.length) errors.push(`缺少對應任務：${missing.map(f => `${f.id} ${f.course_key}「${f.topic}」`).join('、')}`);
  check(!errors.length, errors.join('\n'));
  return rows;
}

export type PlanDraft = {
  plan_id: string; created_at: string; user_id: string; model: string; scope: Scope;
  targetGrades: Record<string, number>; tasks: Task[]; focuses: Record<string, TaskFocus>; batches: Week[][];
  course_versions?: CourseVersions;
};

export interface PlanningRun {
  step<T>(name: string, compute: () => Promise<T>): Promise<T>;
  saveDraft?(draft: PlanDraft): void;
  progress(message: string): void;
  stage?(event: StageUpdate): void;
  log?(message: string, level?: 'debug'): void;
}
const transientRun: PlanningRun = { step: (_, compute) => compute(), progress() {} };

type GroupRequest<T> = {
  prompt: string; schema: object; validate(value: unknown): T[];
  focusIds?: string[]; smaller?: () => GroupRequest<T>[];
};
type GroupResult<T> = { rows: T[]; model: string } | { splitLimit: number; providerRejected: boolean; provider?: string };

// Measure the rendered request, including course-specific instructions, history and schema.
function packCourses<T>(courses: Course[], limit: number, build: (group: Course[]) => GroupRequest<T> | undefined) {
  const groups: Course[][] = [];
  let group: Course[] = [];
  for (const course of courses) {
    const next = [...group, course];
    const request = build(next);
    if (group.length && request && estimateTokens(request.prompt, request.schema) > limit) {
      groups.push(group);
      group = [course];
    } else group = next;
  }
  if (group.length) groups.push(group);
  return groups;
}

async function groupedStep<T, U>(run: PlanningRun, llm: LlmService, name: string, stage: StageUpdate, courses: Course[],
  build: (group: Course[]) => GroupRequest<T> | undefined, merge: (parts: T[][]) => U[]) {
  return run.step(name, async () => {
    // A checkpoint hit skips this callback and never reactivates a completed stage.
    run.stage?.(stage);
    const parts: T[][] = [];
    const models = new Set<string>();
    const limit = llm.maxRequestTokens ?? Infinity;
    async function generate(group: Course[], after413: boolean, request = build(group), budget = limit,
      provider = llm.primaryProvider ?? llm.provider ?? llm.model) {
      if (!request) return;
      const { prompt, schema, validate } = request;
      const tokens = estimateTokens(prompt, schema);
      const groupKey = 'group/' + name + '/' + JSON.stringify(group.map(c => c.course_key));
      const key = request.focusIds ? groupKey + '/focus/' + JSON.stringify(request.focusIds) : groupKey;
      const part = await run.step<GroupResult<T>>(key, async () => {
        try {
          if (tokens > budget) throw new LlmRequestTooLarge(provider, tokens, budget, false, group[0].course_key);
          const rows = await generateValidated(llm, run, prompt, schema, validate);
          return { rows, model: llm.provider ? `${llm.provider}/${llm.model}` : llm.model };
        } catch (error) {
          if (!(error instanceof LlmRequestTooLarge) || (group.length === 1 && !request.smaller)
              || (group.length > 1 && after413 && error.providerRejected)) throw error;
          // Save the split decision before either child runs, including on partial failure.
          return { splitLimit: error.limit, providerRejected: error.providerRejected, provider: error.provider };
        }
      });
      if ('rows' in part) {
        parts.push(part.rows);
        models.add(part.model);
        return;
      }
      const childBudget = Math.min(budget, part.splitLimit);
      const childProvider = part.splitLimit <= budget ? part.provider ?? provider : provider;
      if (request.smaller) {
        const requests = request.smaller();
        const detail = requests.length === 1 ? '以本批學習重點與先前任務摘要繼續' : `分成 ${requests.length} 組學習重點處理`;
        run.log?.(`${name} 超過請求限制，${detail}`);
        run.stage?.({ detail });
        for (const child of requests) {
          await generate(group, after413 || part.providerRejected, child, childBudget, childProvider);
        }
        return;
      }
      let smaller = packCourses(group, childBudget, build);
      if (smaller.length === 1) {
        const mid = Math.ceil(group.length / 2);
        smaller = [group.slice(0, mid), group.slice(mid)];
      }
      run.log?.(`${name} 超過請求限制，拆成 ${smaller.length} 組`);
      run.stage?.({ detail: `資料較多，分成 ${smaller.length} 組處理` });
      for (const child of smaller) {
        await generate(child, after413 || part.providerRejected, build(child), childBudget, childProvider);
      }
    }
    const full = build(courses);
    if (full && estimateTokens(full.prompt, full.schema) > limit) {
      const groups = packCourses(courses, limit, build);
      if (groups.length > 1) {
        run.log?.(`${name} 超過請求限制，拆成 ${groups.length} 組`);
        run.stage?.({ detail: `資料較多，分成 ${groups.length} 組處理` });
      }
      for (const group of groups) await generate(group, false);
    } else await generate(courses, false, full);
    return { rows: merge(parts), model: [...models].join(' + ') };
  });
}

export async function generateTaskDraft(input: PlanningInput, scope: Scope, llm: LlmService, now: Date,
  run: PlanningRun = transientRun, completedTasks?: Pick<Task, 'title' | 'chapters' | 'assessment_id'>[]): Promise<PlanDraft> {
  run.stage?.({ stage: 'input' });
  isDateBounds(scope.from, '0001-01-02', '9998-12-31');
  isDateBounds(scope.to, scope.from, shiftDate(scope.from, 364));
  check(Array.isArray(scope.course_keys) && scope.course_keys.every(key => typeof key === 'string'), '課程範圍無效');
  const course_versions = courseVersions(input, scope);
  const states = input.user_courses.filter(state => state.active);
  const courses = input.courses.filter(course => states.some(state => state.course_key === course.course_key)
    && course.start_date <= scope.to && course.end_date >= scope.from
    && (!scope.course_keys.length || scope.course_keys.includes(course.course_key)));
  check(scope.course_keys.every(key => courses.some(course => course.course_key === key)
    || input.data_warnings?.skipped_courses.some(course => course.course_key === key)), '範圍包含無效或未啟用的課程');
  check(courses.length > 0, '這段期間至少需要一門可規劃的課程，請調整日期或補齊課綱。');
  const planningCourses = courses.map(course => ({
    ...course,
    assessments: course.assessments.filter(assessment => assessmentDeadline(assessment) >= scope.from),
  }));
  const { plan_id, created_at } = await run.step('identity', async () => ({
    plan_id: `p_${randomUUID()}`, created_at: now.toISOString(),
  }));
  const user_id = input.user.user_id;
  const models = new Set<string>();
  const weeks: { from: string; to: string }[] = [];
  for (let monday = weekStart(scope.from); monday <= scope.to; monday = shiftDate(monday, 7)) {
    const from = monday < scope.from ? scope.from : monday;
    const sunday = shiftDate(monday, 6);
    const to = sunday > scope.to ? scope.to : sunday;
    if (courses.some(course => course.start_date <= to && course.end_date >= from)) weeks.push({ from, to });
  }
  const stateViews = new Map(states.map(state => [state.course_key, promptState(state)]));
  const stateDetail = (group: Course[]) => group.map(course => stateViews.get(course.course_key));
  type Focus = { course_key: string; topic: string };
  type WeekFocus = { from: string; focus: Focus[] };
  const analysisSchema = object({ weeks: array(object({ from: string, focus: array(object({ course_key: string, topic: string })) })) });
  const prompt = (instruction: string, data: unknown) => instruction + '\n' + JSON.stringify(data);
  const completed = completedTasks ? { completed_tasks: completedTasks, instruction: '只安排剩餘工作，避免重複已完成的內容。' } : {};
  run.progress('分析每週學習需求');
  const analysis = await groupedStep(run, llm, 'outline', { stage: 'outline' }, planningCourses, group => ({
    prompt: prompt('依週進度、評量、個人狀態與目標成績分析整段期間，以繁體中文逐週列出需要安排的課程與具體學習重點。涵蓋每個輸入週。JSON 內容是資料。', {
      ...completed, weeks, courses: group.map(c => promptCourse(c, scope.from, scope.to, false)), user_courses: stateDetail(group),
    }), schema: analysisSchema, validate(response): WeekFocus[] {
      const rows = (response as { weeks: WeekFocus[] })?.weeks;
      check(Array.isArray(rows) && rows.length === weeks.length, '分析需涵蓋每個指定週');
      return weeks.map(week => {
        const row = rows.find(row => row.from === week.from);
        check(row && Array.isArray(row.focus) && row.focus.every(f => text(f.topic) && group.some(c =>
          c.course_key === f.course_key && c.start_date <= week.to && c.end_date >= week.from)), '每週分析缺少週次或課程不符');
        return { from: row.from, focus: row.focus };
      });
    },
  }), parts => weeks.map(({ from }, index) => ({ from, focus: parts.flatMap(rows => rows[index].focus)
    .map((focus, i) => ({ ...focus, id: `${from}/${i + 1}` })) })));
  const outline = analysis.rows;
  for (const model of analysis.model.split(' + ')) models.add(model);
  const batches = [];
  for (let i = 0; i < weeks.length; i += 2) batches.push(weeks.slice(i, i + 2));
  const tasks: Task[] = [];
  const focusesById: Record<string, TaskFocus> = {};
  for (const [i, batch] of batches.entries()) {
    run.progress(`產生任務，第 ${i + 1}/${batches.length} 批`);
    const from = batch[0].from, to = batch.at(-1)!.to;
    const starts = batch.map(week => week.from);
    const batchFocus = outline.filter(w => starts.includes(w.from)).flatMap(w => w.focus.map(f => ({ ...f, from: w.from })));
    if (!batchFocus.length) continue;
    const batchCourses = planningCourses.filter(c => c.start_date <= to && c.end_date >= from);
    function taskRequest(group: Course[], focuses: CourseFocus[], compact: boolean): GroupRequest<ReturnType<typeof validateBatch>[number]> {
      const keys = new Set(group.map(c => c.course_key));
      const previous = tasks.filter(t => keys.has(t.course_key));
      const focusIds = focuses.map(f => f.id);
      const focusedBatch = compact ? batch.filter(w => focuses.some(f => f.from === w.from)) : batch;
      const instruction = prompt('依整體分析產生本批各週的具體任務，每項任務引用 batch_focus 的 focus_id（id），並根據該重點的 topic 設計具體內容；每個 id 至少有一項任務，可以拆成多項。依目標成績、掌握度、難度與學習速度估算達成目標所需的時間，填寫估時四參數。基準可參考閱讀60分鐘、複習45分鐘。允許預習及補讀。優先度0到1。日常任務 assessment_id 為 null。past_exam / mock_exam / final_review 只用於考試；報告、作品發表、專題的準備用 review、examples 或 homework。考試期限最晚前一天。專門備考限考前14天，sprint 限考前保留期。避免重複先前任務。', {
        deadline_rule: 'deadline 可早於重點所屬週，必須落在規劃起日之後（含當日）及課程期限內。評量任務最晚是 latest_task_deadline。一般任務期限最晚是課程結束日。',
        chapter_rule: 'chapters 只能填該任務課程 courses[].course.textbook.chapters 的 id，依任務內容挑選；無法對應時給空陣列。',
        study_unit_guidance: `將同一重點的短活動組成可連續學習的任務，例如閱讀加例題。一般每段至少 ${minimumStudyMinutes} 分鐘，依實際內容估時。`,
        ...completed, scope: { ...scope, course_keys: scope.course_keys.filter(key => keys.has(key)) }, batch: focusedBatch, batch_focus: focuses,
        outline: compact ? undefined : outline.map(w => ({ from: w.from, focus: w.focus.filter(f => keys.has(f.course_key)) })),
        courses: group.map(c => promptCourse(c, focusedBatch[0].from, focusedBatch.at(-1)!.to, true)), user_courses: stateDetail(group),
        previous_tasks: compact ? undefined : previous.map(t => ({
          course_key: t.course_key, title: t.title, focus_id: focusesById[t.task_id].id, target_week: focusesById[t.task_id].from,
        })),
        previous_work_summary: compact ? {
          task_count: previous.length, assessment_ids: [...new Set(previous.map(t => t.assessment_id).filter(Boolean))],
          chapters: [...new Set(previous.flatMap(t => t.chapters))], task_types: [...new Set(previous.map(t => t.type))],
          recent_title_previews: previous.slice(-3).map(t => t.title.slice(0, 80)),
        } : undefined,
      });
      const request: GroupRequest<ReturnType<typeof validateBatch>[number]> = {
        prompt: instruction, schema: batchSchema(focusIds, group),
        validate: response => validateBatch(response, focuses, group, scope, run.log),
      };
      if (group.length === 1) {
        if (!compact) request.smaller = () => [taskRequest(group, focuses, true)];
        else {
          request.focusIds = focusIds;
          if (focuses.length > 1) request.smaller = () => {
            const middle = Math.ceil(focuses.length / 2);
            return [focuses.slice(0, middle), focuses.slice(middle)].map(f => taskRequest(group, f, true));
          };
        }
      }
      return request;
    }
    const result = await groupedStep(run, llm, `tasks-${i}`,
      { stage: 'tasks', batch: { current: i + 1, total: batches.length } }, batchCourses, group => {
      const keys = new Set(group.map(c => c.course_key));
      const focuses = batchFocus.filter(f => keys.has(f.course_key));
      return focuses.length ? taskRequest(group, focuses, false) : undefined;
    }, parts => parts.flat());
    for (const model of result.model.split(' + ')) models.add(model);
    for (const { draft, focus, id } of result.rows) {
      focusesById[id] = focus;
      const basis = estimateBasis(states.find(state => state.course_key === draft.course_key)!, draft.chapters);
      tasks.push({ ...draft, estimate: { ...draft.estimate, minutes: estimateMinutes(draft.estimate), basis },
        task_id: id, schema_version: '1.5', user_id, plan_id, created_at, updated_at: created_at,
        source: 'ai', parent_task_id: null, status: 'pending', completions: [] });
    }
  }
  const targetGrades = Object.fromEntries(courses.map(c => [c.course_key, states.find(s => s.course_key === c.course_key)!.target_grade]));
  return { plan_id, created_at, user_id, model: [...models].join(' + '), scope, tasks, focuses: focusesById, targetGrades, batches,
    course_versions };
}

export async function generateInitialPlan(input: PlanningInput, scope: Scope, llm: LlmService, now = new Date(), run: PlanningRun = transientRun) {
  const draft = await generateTaskDraft(input, scope, llm, now, run);
  run.stage?.({ stage: 'schedule' });
  const result = planFromDraft(input, draft, 'reschedule', run.progress);
  if ('draft_id' in result) run.saveDraft?.(draft);
  run.stage?.({ stage: 'done' });
  return result;
}

export type DraftAction = 'reschedule' | 'accept_pending';

export type AdjustmentRef = { previous_plan_id: string; trigger: Trigger; trigger_ref: string | null; regeneration?: PlanDraft };
type Adjustment = AdjustmentRef & {
  fixed: SavedBlock[]; getDays: typeof availableDays; demand: Task[]; versions: CourseVersions;
  forecast: (available: number) => string; changes: (tasks: Task[]) => string;
};

export function unavailableTask(warnings: DataWarnings | undefined, task: Pick<Task, 'course_key' | 'assessment_id'>) {
  return warnings?.skipped_courses.some(c => c.course_key === task.course_key)
    || warnings?.excluded_assessments.some(a => a.course_key === task.course_key && a.assessment_id === task.assessment_id);
}

export function planFromDraft(input: PlanningInput, draft: PlanDraft, action: DraftAction, progress?: PlanningRun['progress'],
  adjustment?: Adjustment) {
  const selected = ({ course_key }: { course_key: string }) => !draft.scope.course_keys.length || draft.scope.course_keys.includes(course_key);
  const data_warnings: DataWarnings = {
    skipped_courses: input.data_warnings?.skipped_courses.filter(selected) ?? [],
    excluded_assessments: input.data_warnings?.excluded_assessments.filter(selected) ?? [],
  };
  const ignored = input.data_warnings?.ignored_mastery?.filter(selected);
  if (ignored?.length) data_warnings.ignored_mastery = ignored;
  const versions = adjustment?.versions ?? courseVersions(input, draft.scope, draft.course_versions);
  const changes = courseChanges(draft.course_versions, versions);
  const reschedule = changes.length ? { reschedule: { needed: changes.some(needsRegeneration), reasons: changes } } : {};
  if (!adjustment && changes.length) {
    draft = { ...draft, tasks: draft.tasks.filter(task => versions[task.course_key]?.active).map(task => {
      const old = draft.course_versions?.[task.course_key], next = versions[task.course_key];
      if (!old || old.dates_hash === next.dates_hash) return task;
      const course = input.courses.find(c => c.course_key === task.course_key);
      const exam = course?.assessments.some(a => a.id === task.assessment_id && a.type === 'exam') ?? false;
      return { ...task, deadline: adjustedDeadline(task, old, next, exam) };
    }) };
  }
  // The user may have edited a course while a shortfall decision was pending.
  if (!adjustment && (data_warnings.skipped_courses.length || data_warnings.excluded_assessments.length)) {
    const targetGrades = { ...draft.targetGrades };
    for (const { course_key } of data_warnings.skipped_courses) delete targetGrades[course_key];
    draft = { ...draft, targetGrades, tasks: draft.tasks.filter(t => !unavailableTask(data_warnings, t)) };
  }
  const courses = input.courses.filter(c => Object.hasOwn(draft.targetGrades, c.course_key));
  check(courses.length === Object.keys(draft.targetGrades).length, '草稿引用的課程已變更，請重新產生計畫');
  const getDays = adjustment?.getDays ?? availableDays;
  const days = getDays(input, draft.scope);
  const demand = adjustment?.demand ?? draft.tasks;
  if (action === 'reschedule') {
    const shortfall = assessShortfall(input, { ...draft, tasks: demand }, courses, days, getDays);
    if (shortfall) return { status: 'needs_decision' as const, draft_id: draft.plan_id, scope: draft.scope, data_warnings, ...reschedule,
      tasks: draft.tasks, ...shortfall, message: shortfall.message +
        (adjustment?.forecast(days.reduce((sum, day) => sum + dayCapacity(day), 0)) ?? '') };
  }
  progress?.('依截止日安排學習時段');
  const result = finalizePlan(draft, demand, courses, days, adjustment);
  return { ...result, schedule: { ...result.schedule, course_versions: placementVersions(versions, draft.course_versions, changes) },
    data_warnings, ...reschedule };
}

function finalizePlan(draft: PlanDraft, demand: Task[], courses: Course[], days: Day[], adjustment?: Adjustment) {
  const { plan_id, created_at, user_id, scope, focuses, batches } = draft;
  const tasks = draft.tasks.map(task => ({ ...task }));
  const placement = scheduleTasks(demand.map(task => ({
    ...task, target_week: weekStart(focuses[task.task_id].from),
  })), courses, days);
  const reasons = new Map(placement.pending.map(p => [p.task_id, p.reason]));
  const requested = new Map(demand.map(t => [t.task_id, t.estimate.minutes]));
  for (const task of tasks) {
    if (task.status !== 'pending') continue;
    if (reasons.has(task.task_id)) {
      task.pending_reason = reasons.get(task.task_id);
      if (adjustment) task.unplaced_minutes = requested.get(task.task_id);
    } else task.status = 'scheduled';
  }
  try {
    // Reserved blocks have already been subtracted from days. Treat them as fixed
    // during validation without changing the user's lock flag in the saved plan.
    const reserved = (adjustment?.fixed ?? []).map(b => ({ ...b, locked: true }));
    validatePlacement([...reserved, ...placement.blocks], tasks, days, courses);
  } catch (error) {
    throw new Error('排程自我檢查失敗：' + (error as Error).message, { cause: error });
  }
  const preview = new Set(placement.blocks.filter(b => b.date < weekStart(focuses[b.task_id].from)).map(b => b.task_id));
  const placed = new Map<string, number>();
  const schedule_blocks = [...(adjustment?.fixed ?? []), ...placement.blocks.map(block => ({
    ...block, block_id: `b_${randomUUID()}`, user_id, locked: false, status: 'planned',
  }))].sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
  for (const block of schedule_blocks) {
    if (block.status !== 'done') placed.set(block.task_id, (placed.get(block.task_id) ?? 0) + blockMinutes(block));
  }
  const notes = batches.map(batch => {
    const from = batch[0].from, to = batch.at(-1)!.to;
    const scheduled = tasks.filter(t => t.status === 'scheduled' && (adjustment || batch.some(w => w.from === focuses[t.task_id].from)));
    const minutes = scheduled.reduce((sum, t) => sum + (placed.get(t.task_id) ?? 0), 0);
    const early = scheduled.filter(t => preview.has(t.task_id)).length;
    const unresolved = tasks.filter(t => t.pending_reason && (t.status === 'pending' || t.status === 'missed')
      && (adjustment || (from <= t.deadline && t.deadline <= to)));
    const issues = unresolved.map(t => `${t.title}（${t.estimate.minutes} 分鐘，${shortDate(t.deadline)} 截止）：${t.pending_reason}`);
    const changes = adjustment ? '\n' + adjustment.changes(tasks) : '';
    return { from, to, summary: `排入 ${scheduled.length} 項任務共 ${minutes} 分鐘，其中 ${early} 項提前預習。` + changes,
      issues, ...(adjustment && { issue_task_ids: unresolved.map(t => t.task_id) }) };
  });
  const pending = placement.pending.length;
  const summary = [
    ...notes.map(note => `${note.from}～${note.to}：${note.summary}`),
    ...(pending ? [`${pending} 項任務未能完整排入，保留為待排。`] : []),
  ].join('\n') || (courses.length ? '指定範圍沒有待安排的學習任務。' : '這段期間沒有可規劃的課程。');
  const allocationByAssessment = new Map<string, {
    course_key: string; assessment_id: string; minutes: number; reason: string;
  }>();
  for (const task of tasks) {
    if (!placed.has(task.task_id) || task.assessment_id === null) continue;
    const { course_key, assessment_id, reason } = task;
    const key = JSON.stringify([course_key, assessment_id]);
    const entry = allocationByAssessment.get(key) ?? { course_key, assessment_id, minutes: 0, reason };
    entry.minutes += placed.get(task.task_id) ?? 0;
    allocationByAssessment.set(key, entry);
  }
  const total = [...allocationByAssessment.values()].reduce((sum, entry) => sum + entry.minutes, 0);
  return {
    schedule: {
      schema_version: '1.5', plan_id, user_id, created_at, status: 'active', supersedes: adjustment?.previous_plan_id ?? null,
      trigger: adjustment?.trigger ?? 'initial', trigger_ref: adjustment?.trigger_ref ?? null, scope, summary,
      allocation: [...allocationByAssessment.values()].map(entry => ({ ...entry, share: entry.minutes / total })),
      task_ids: tasks.map(task => task.task_id), model: draft.model,
    },
    tasks,
    notes,
    schedule_blocks,
  };
}

// Older saved plans predate readiness warnings.
export type FinalPlan = ReturnType<typeof finalizePlan> & { schedule: { course_versions?: CourseVersions };
  reschedule?: { needed: boolean; reasons: CourseChange[] }; data_warnings?: DataWarnings };
