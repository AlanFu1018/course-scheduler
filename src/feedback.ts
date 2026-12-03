// 動態調整：完成回饋 → 更新學習狀況 → 判斷是否需要重新排程
// 對應模組圖下方：#1 完成紀錄與學習回饋、⑤ 學習狀況設定、使用者主觀調整、是否需要重新排程
// 規則依 doc_template/3_user_state.jsonc（speed、chapter_mastery）與 doc_template/5_tasks.jsonc（completions、auto_review）
import { isDate, timeMinutes } from './data.ts';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DIFFICULTY_MULT, MASTERY_MULT, estimateBasis, estimatedMinutes, speedFor } from './estimate.ts';
import type { Estimate } from './estimate.ts';
import type { PlanningInput, UserCourse } from './data.ts';
import { ConflictError, RequestError } from './errors.ts';
import { availableDays, shiftDate, type Day, type Scope } from './availability.ts';
import { blockMinutes, dateRestriction, minimumBlock, reserveStudyTime } from './scheduler.ts';
import { assessmentDeadline } from './planner-prompt.ts';

type ProgressReport = {
  completed_at: string;
  request_id: string;
  actual_minutes?: number | null;
  difficulty?: number | null;
  understanding?: Record<string, number> | null;
};
export type ProgressCompletion = ProgressReport & {
  cumulative_completion_percent: number;
  block_completion_percent?: never;
  block_id?: never;
};
export type BlockProgressCompletion = ProgressReport & {
  cumulative_completion_percent?: never;
  block_id: string;
  block_completion_percent: number;
  estimated_minutes: number;
  speed_factor?: number;
  on_time: boolean;
  need_review: boolean;
};
type LegacyCompletion = {
  cumulative_completion_percent?: never;
  block_completion_percent?: never;
  block_id: string | null;
  completed_at: string;
  on_time: boolean;
  estimated_minutes: number;
  speed_factor?: number;
  actual_minutes: number;
  difficulty: number;
  understanding: Record<string, number>;
  need_review: boolean;
  comment: string | null;
};
export type Completion = ProgressCompletion | BlockProgressCompletion | LegacyCompletion;

export type FeedbackTask = {
  task_id: string; user_id: string; course_key: string; assessment_id: string | null;
  type: string; title: string; chapters: string[]; deadline: string;
  estimate: Estimate & { minutes: number };
  status: string; source?: string; parent_task_id?: string | null;
  completions: Completion[]; updated_at?: string; [key: string]: unknown;
};

export type Block = {
  block_id: string; task_id: string; user_id: string; date: string;
  start_time: string; end_time: string; locked?: boolean; status?: string;
  released_by_completion?: boolean;
  completion_percent?: number;
};

export type Trigger = 'completion_feedback' | 'user_adjust' | 'course_update' | 'calendar_update' | 'missed_tasks';
export type RescheduleDecision = { needed: boolean; trigger: Trigger; trigger_ref: string | null; reasons: string[] };

// 估時偏差超過這個範圍才算「估錯」，需要重排
export const ESTIMATE_TOLERANCE = { low: 0.75, high: 1.33 };
// 理解程度 ≤ 這個值就標記需要複習
export const REVIEW_LEVEL = 2;
// 移動平均的權重：新樣本占 30%，避免一次異常就大幅改變
const SPEED_ALPHA = 0.3;
const REVIEW_BASE_MINUTES = 30;

const level = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5;

// ---------------------------------------------------------------------------
// 1. 完成紀錄
// ---------------------------------------------------------------------------

export function parseCompletion(task: FeedbackTask, body: Record<string, unknown>, now: Date, blocks: Block[] = []): Completion {
  if ('cumulative_completion_percent' in body || 'block_completion_percent' in body) {
    const blockReport = 'block_completion_percent' in body;
    if ('cumulative_completion_percent' in body && (blockReport || body.block_id != null)) {
      throw new RequestError('整項任務與單一時段的完成度須分開回報');
    }
    const key = blockReport ? 'block_completion_percent' : 'cumulative_completion_percent';
    const percent = body[key];
    if (!Number.isInteger(percent) || (percent as number) < 0 || (percent as number) > 100) {
      throw new RequestError(`${key} 必須是 0–100 的整數`);
    }
    const requestId = blockReport ? body.request_id : body.request_id ?? randomUUID();
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(requestId)) {
      throw new RequestError('request_id 必須是 1–80 字元的請求識別');
    }
    const actual = body.actual_minutes ?? null;
    if (actual !== null && !(Number.isInteger(actual) && (actual as number) >= 1 && (actual as number) <= 1440)) {
      throw new RequestError('actual_minutes 必須是 1–1440 的整數或空值');
    }
    const difficulty = body.difficulty ?? null;
    if (difficulty !== null && !level(difficulty)) throw new RequestError('difficulty 必須是 1–5 的整數或空值');
    const understanding = typeof body.understanding === 'number' ? { _all: body.understanding }
      : body.understanding ?? null;
    if (understanding !== null) {
      if (typeof understanding !== 'object' || Array.isArray(understanding) || !Object.keys(understanding).length) {
        throw new RequestError('understanding 必須是 1–5、章節評分或空值');
      }
      for (const [chapter, score] of Object.entries(understanding)) {
        if (chapter !== '_all' && !task.chapters.includes(chapter)) throw new RequestError(`這個任務不包含章節 ${chapter}`);
        if (!level(score)) throw new RequestError('understanding 必須是 1–5 的整數');
      }
    }
    const metadata = { completed_at: now.toISOString(), request_id: requestId,
      actual_minutes: actual as number | null, difficulty: difficulty as number | null,
      understanding: understanding as Record<string, number> | null };
    if (blockReport) {
      const block = blocks.find(b => b.task_id === task.task_id && b.block_id === body.block_id);
      const previous = task.completions.find((c): c is BlockProgressCompletion => c.block_completion_percent !== undefined
        && c.request_id === requestId && c.block_id === body.block_id);
      if (!block && !previous) throw new RequestError('此時段不屬於這個任務');
      return { ...metadata, block_id: body.block_id as string, block_completion_percent: percent as number,
        estimated_minutes: block ? blockMinutes(block) : previous!.estimated_minutes, speed_factor: task.estimate.speed_factor,
        on_time: localDate(metadata.completed_at) <= task.deadline, need_review: body.need_review === true };
    }
    return { ...metadata, cumulative_completion_percent: percent as number };
  }
  const actual = body.actual_minutes;
  if (!(Number.isInteger(actual) && (actual as number) > 0 && (actual as number) <= 24 * 60)) {
    throw new RequestError('actual_minutes 必須是 1–1440 的整數');
  }
  if (!level(body.difficulty)) throw new RequestError('difficulty 必須是 1–5 的整數');
  let understanding = body.understanding as Record<string, number> | number | undefined;
  if (typeof understanding === 'number') understanding = { _all: understanding };
  if (!understanding || typeof understanding !== 'object' || !Object.keys(understanding).length) {
    throw new RequestError('understanding 必須是 1–5，或 { 章節: 1–5 }');
  }
  for (const [chapter, value] of Object.entries(understanding)) {
    if (chapter !== '_all' && !task.chapters.includes(chapter)) throw new RequestError(`這個任務不包含章節 ${chapter}`);
    if (!level(value)) throw new RequestError(`${chapter} 的理解程度必須是 1–5 的整數`);
  }
  const completedAt = typeof body.completed_at === 'string' ? body.completed_at : now.toISOString();
  if (!Number.isFinite(Date.parse(completedAt))) throw new RequestError('completed_at 格式錯誤');
  const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim().slice(0, 1000) : null;
  const blockId = typeof body.block_id === 'string' ? body.block_id : null;
  const block = blocks.find(b => b.block_id === blockId && b.task_id === task.task_id);
  if (blockId !== null && !block) throw new RequestError('此時段不屬於這個任務');
  return {
    block_id: blockId,
    completed_at: completedAt,
    // 以台灣日期判斷是否在期限內完成
    on_time: localDate(completedAt) <= task.deadline,
    // 回報當下的預估時間快照：之後重排改掉 estimate，速度仍用這個值計算
    estimated_minutes: block ? timeMinutes(block.end_time) - timeMinutes(block.start_time) : task.estimate.minutes,
    speed_factor: task.estimate.speed_factor,
    actual_minutes: actual as number,
    difficulty: body.difficulty as number,
    understanding,
    need_review: body.need_review === true,
    comment,
  };
}

/** 使用儲存順序，不以使用者提供的時間排序。舊紀錄仍由時段推算。 */
export function completionPercent(task: FeedbackTask): number | undefined {
  for (let i = task.completions.length - 1; i >= 0; i--) {
    const c = task.completions[i];
    if (c.block_completion_percent !== undefined) return undefined;
    if (c.cumulative_completion_percent !== undefined) return c.cumulative_completion_percent;
  }
}

/** Credits survive replanning even when the original partly completed slot was moved. */
export function workedSegmentMinutes(task: FeedbackTask, blocks: Block[]): number | undefined {
  const credit = new Map<string, number>();
  for (const report of task.completions) {
    if (report.block_completion_percent !== undefined) {
      credit.set(report.block_id, report.estimated_minutes * report.block_completion_percent / 100);
    }
  }
  if (!credit.size) return undefined;
  for (const block of blocks) {
    if (block.task_id === task.task_id && block.status === 'done') credit.set(block.block_id, blockMinutes(block));
  }
  return [...credit.values()].reduce((sum, minutes) => sum + minutes, 0);
}

function finishedAllSegments(task: FeedbackTask, mine: Block[]) {
  if (task.unplaced_minutes || !mine.length || !mine.every(b => b.status === 'done' || b.completion_percent === 100)) return false;
  // Adjusted plans have already placed the remaining demand at their new speed, rounded to the schedule's interval.
  if (typeof task.remaining_minutes === 'number' && !task.pending_reason) return true;
  const worked = workedSegmentMinutes(task, mine) ?? mine.reduce((sum, b) => sum + blockMinutes(b), 0);
  return worked >= task.estimate.minutes;
}

export function localDate(iso: string, timeZone = 'Asia/Taipei') {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(iso));
}

export function checkCompletionStatus(task: FeedbackTask, blocks: Block[], blockId: unknown) {
  if (blocks.some(block => block.task_id === task.task_id && block.block_id === blockId && block.status === 'done')) {
    throw new ConflictError('這段已回報過');
  }
  if (task.status === 'done') throw new ConflictError('這個任務目前是 done，不能再回報完成');
  if (['skipped', 'superseded'].includes(task.status)) {
    throw new RequestError(`這個任務目前是 ${task.status}，不能再回報完成`);
  }
}

/** Recheck today's planning inputs only when a previously released slot will become occupied again. */
export function releasedSlotAvailability(input: PlanningInput | undefined, task: FeedbackTask, scope: Scope) {
  const course = input?.courses.find(c => c.course_key === task.course_key);
  const active = input?.user_courses.some(s => s.course_key === task.course_key && s.active);
  const assessment = course?.assessments.find(a => a.id === task.assessment_id);
  const days = new Map<string, Day | undefined>();
  return (block: Block, occupied: Block[]) => {
    if (!input || !active || !course || (task.assessment_id && !assessment)
      || block.date < scope.from || block.date > scope.to || block.date > course.end_date) return false;
    if (assessment && block.date > (task.source === 'auto_review' ? assessment.date.value : assessmentDeadline(assessment))) return false;
    if (!days.has(block.date)) days.set(block.date, availableDays(input, { ...scope, from: block.date, to: block.date })[0]);
    const day = days.get(block.date);
    if (!day || dateRestriction({ ...task, phase: String(task.phase ?? 'learn') }, course, day)) return false;
    const duration = blockMinutes(block);
    if (duration < minimumBlock(day) || duration > day.session_minutes) return false;
    const [free] = reserveStudyTime([day], occupied, block.date, 0);
    return Boolean(free && duration + (free.reserved_minutes ?? 0) <= free.daily_max_minutes
      && free.slots.some(slot => slot.start_time <= block.start_time && block.end_time <= slot.end_time));
  };
}

/** 把回報寫進任務與時段；逐段回報時，所有時段都完成才算任務完成 */
export function applyCompletion(task: FeedbackTask, blocks: Block[], completion: Completion, now: Date,
  slotAvailable: (block: Block, occupied: Block[]) => boolean = () => true) {
  if ('request_id' in completion) {
    const previous = task.completions.find(c => 'request_id' in c && c.request_id === completion.request_id);
    if (previous) {
      if (previous.cumulative_completion_percent !== completion.cumulative_completion_percent
        || previous.block_completion_percent !== completion.block_completion_percent || previous.block_id !== completion.block_id
        || (previous.actual_minutes ?? null) !== (completion.actual_minutes ?? null)
        || (previous.difficulty ?? null) !== (completion.difficulty ?? null)
        || !isDeepStrictEqual(previous.understanding ?? null, completion.understanding ?? null)
        || (completion.block_completion_percent !== undefined && previous.block_completion_percent !== undefined
          && previous.need_review !== completion.need_review)) {
        throw new ConflictError('此請求識別已用於不同的進度回報');
      }
      return { task, blocks };
    }
    if (['skipped', 'superseded'].includes(task.status)) throw new RequestError('這項任務目前無法回報進度');
    const localNow = localDate(now.toISOString()) + ' ' + new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    // A released slot can have been booked by another task or removed from the user's availability.
    const occupied = blocks.filter(b => b.status !== 'cancelled');
    function reopen(b: Block): Block {
      if (b.status === 'cancelled' && !b.released_by_completion) throw new RequestError('此時段已取消');
      if (b.status === 'cancelled' && (occupied.some(other => other.date === b.date && other.start_time < b.end_time
        && b.start_time < other.end_time) || !slotAvailable(b, occupied))) return b;
      const { released_by_completion, ...rest } = b;
      if (b.status === 'cancelled') occupied.push(b);
      return { ...rest, status: `${b.date} ${b.end_time}` <= localNow ? 'missed' : 'planned' };
    }
    function unfinishedStatus(mine: Block[]) {
      const wasReleased = task.status === 'pending' && !task.pending_reason
        && blocks.some(b => b.task_id === task.task_id && b.released_by_completion);
      if (task.status !== 'done' && !wasReleased) return task.status;
      const scheduled = mine.some(b => (b.status ?? 'planned') === 'planned' && `${b.date} ${b.end_time}` > localNow);
      return scheduled && !task.unplaced_minutes && !mine.some(b => b.released_by_completion) ? 'scheduled' : 'pending';
    }
    const updatedTask = { ...task, completions: [...task.completions, completion], updated_at: now.toISOString() };
    if (completion.block_completion_percent !== undefined) {
      const target = blocks.find(b => b.block_id === completion.block_id && b.task_id === task.task_id);
      if (!target) throw new RequestError('此時段不屬於這個任務');
      const percent = completion.block_completion_percent;
      const reopened = reopen(target);
      const slot = percent === 100 && reopened.status !== 'cancelled' ? { ...reopened, status: 'done' } : reopened;
      const updatedBlocks = blocks.map(b => b === target ? { ...slot, completion_percent: percent } : b);
      const mine = updatedBlocks.filter(b => b.task_id === task.task_id && (b.status !== 'cancelled' || b.released_by_completion));
      const done = finishedAllSegments(updatedTask, mine);
      return { task: { ...updatedTask, status: done ? 'done' : unfinishedStatus(mine) }, blocks: updatedBlocks };
    }
    const done = completion.cumulative_completion_percent === 100;
    const updatedBlocks = blocks.map(b => {
      if (b.task_id !== task.task_id) return b;
      if (done && (b.status ?? 'planned') === 'planned' && `${b.date} ${b.start_time}` > localNow) {
        return { ...b, status: 'cancelled', released_by_completion: true };
      }
      return !done && b.status === 'cancelled' && b.released_by_completion ? reopen(b) : b;
    });
    const status = done ? 'done' : unfinishedStatus(updatedBlocks.filter(b => b.task_id === task.task_id));
    return { task: { ...updatedTask, status }, blocks: updatedBlocks };
  }
  checkCompletionStatus(task, blocks, completion.block_id);
  const mine = blocks.filter(block => block.task_id === task.task_id);
  if (completion.block_id && !mine.some(block => block.block_id === completion.block_id)) {
    throw new RequestError(`時段 ${completion.block_id} 不屬於這個任務`);
  }
  const updatedBlocks = blocks.map(block => {
    if (block.task_id !== task.task_id) return block;
    if (completion.block_id === null || block.block_id === completion.block_id) return { ...block, status: 'done',
      ...(block.completion_percent !== undefined && { completion_percent: 100 }) };
    return block;
  });
  const updatedTask: FeedbackTask = {
    ...task,
    completions: [...task.completions, completion],
    updated_at: now.toISOString(),
  };
  if (completionPercent(task) === undefined && (completion.block_id === null
    || finishedAllSegments(updatedTask, updatedBlocks.filter(b => b.task_id === task.task_id && (b.status !== 'cancelled' || b.released_by_completion))))) {
    updatedTask.status = 'done';
  }
  return { task: updatedTask, blocks: updatedBlocks };
}

// ---------------------------------------------------------------------------
// 2. 用回報更新學習狀況（3_user_state 的 user_courses）
// ---------------------------------------------------------------------------

type Speed = { factor: number; samples: number };

/**
 * 實際 ÷ 預估 > 1 代表讀得比預估慢。預估已經乘過舊的速度係數，
 * 所以這次觀察到的係數是「舊係數 × 比值」，再用移動平均併入。
 */
export function nextSpeed(speed: Speed, estimated: number, actual: number, usedFactor = speed.factor): Speed {
  const ratio = Math.min(2.5, Math.max(0.4, actual / estimated));
  const observed = usedFactor * ratio;
  const factor = speed.factor * (1 - SPEED_ALPHA) + observed * SPEED_ALPHA;
  return { factor: Math.round(Math.min(3, Math.max(0.3, factor)) * 100) / 100, samples: speed.samples + 1 };
}

/** A corrected or retried percentage does not count as a second learning sample. */
export function learningCompletion(task: FeedbackTask, report: Completion): LegacyCompletion | undefined {
  if (report.cumulative_completion_percent !== undefined) return;
  if (report.block_id && task.completions.some(c => c.cumulative_completion_percent === undefined
    && (c.block_id === report.block_id || c.block_id === null)
    && (c.block_completion_percent === undefined || c.block_completion_percent === 100 && c.actual_minutes != null
      && c.difficulty != null && c.understanding != null))) return;
  if (report.block_completion_percent === undefined) return report;
  if (report.block_completion_percent !== 100 || report.actual_minutes == null || report.difficulty == null
    || report.understanding == null) return;
  return { block_id: report.block_id, completed_at: report.completed_at, estimated_minutes: report.estimated_minutes,
    actual_minutes: report.actual_minutes, difficulty: report.difficulty, understanding: report.understanding,
    speed_factor: report.speed_factor, on_time: report.on_time, need_review: report.need_review, comment: null };
}

/** 熟悉度用新舊平均，避免一次回報就大起大落；理解度低或自己勾選就標記需要複習 */
export function updateUserCourse(state: UserCourse & Record<string, unknown>, task: FeedbackTask, report: Completion,
  now: Date) {
  const completion = learningCompletion(task, report);
  if (!completion) return { state, review_chapters: [] as string[] };
  const next = structuredClone(state) as UserCourse & Record<string, unknown>;
  const stamp = now.toISOString();
  const observe = (speed: Speed) => nextSpeed(speed, completion.estimated_minutes, completion.actual_minutes,
    completion.speed_factor ?? state.speed.default.factor);
  const byType = state.speed.by_task_type[task.type];
  next.speed.default = observe(state.speed.default);
  next.speed.by_task_type[task.type] = observe(byType?.samples ? byType : { factor: state.speed.default.factor, samples: 0 });

  const scores: Record<string, number> = '_all' in completion.understanding
    ? Object.fromEntries(task.chapters.map(chapter => [chapter, completion.understanding._all]))
    : completion.understanding;
  const flagged: string[] = [];
  for (const [chapter, score] of Object.entries(scores)) {
    const old = next.chapter_mastery[chapter] as { level: number; need_review: boolean; updated_at?: string } | undefined;
    const levelNow = Math.round(((old?.level ?? state.familiarity) + score) / 2);
    const needReview = completion.need_review || score <= REVIEW_LEVEL;
    if (needReview) flagged.push(chapter);
    next.chapter_mastery[chapter] = { level: levelNow, need_review: needReview, updated_at: stamp } as never;
  }
  next.updated_at = stamp;
  return { state: next, review_chapters: flagged };
}

/** 依目前的熟悉度與速度估複習時間（公式與 5_tasks 相同，四捨五入到 5 分） */
export function reviewEstimate(state: UserCourse, chapters: string[]) {
  const basis = estimateBasis(state, chapters);
  const estimate = { base_minutes: REVIEW_BASE_MINUTES * chapters.length, basis,
    difficulty_mult: DIFFICULTY_MULT[basis.difficulty - 1], familiarity_mult: MASTERY_MULT[basis.familiarity_level - 1],
    speed_factor: speedFor(state, 'review') };
  return { ...estimate, minutes: estimatedMinutes(estimate) };
}

/** 需要複習的章節 → 自動加一個 auto_review 任務，狀態 pending，等下次排程排進時段 */
export function reviewTask(parent: FeedbackTask, state: UserCourse, chapters: string[], deadline: string,
  taskId: string, now: Date) {
  const scores = chapters.map(chapter => `${chapter} ${state.chapter_mastery[chapter]?.level ?? '?'}/5`).join('、');
  const stamp = now.toISOString();
  return {
    schema_version: '1.5',
    task_id: taskId,
    user_id: parent.user_id,
    plan_id: (parent.plan_id as string | undefined) ?? null,
    course_key: parent.course_key,
    assessment_id: parent.assessment_id,
    type: 'review',
    phase: 'practice',
    title: `${chapters.join('、')} 複習`,
    chapters,
    estimate: reviewEstimate(state, chapters),
    deadline,
    priority: Math.min(1, Number(parent.priority ?? 0.5) + 0.1),
    reason: `「${parent.title}」回報理解程度 ${scores}，加排複習`,
    source: 'auto_review',
    parent_task_id: parent.task_id,
    status: 'pending',
    completions: [],
    created_at: stamp,
    updated_at: stamp,
  };
}

export function reviewDeadline(parent: FeedbackTask, today: string, scopeEnd: string, courseEnd?: string, assessmentDate?: string) {
  const earliest = shiftDate(today, 3);
  const preferred = parent.deadline > earliest ? parent.deadline : earliest;
  const capped = [preferred, scopeEnd, courseEnd ?? scopeEnd, assessmentDate ?? scopeEnd].sort()[0];
  return capped < today ? today : capped;
}

// ---------------------------------------------------------------------------
// 3. 錯過的時段
// ---------------------------------------------------------------------------

/** 時段結束時間已過、還是 planned → 標成 missed；任務本身沒完成也沒其他未來時段 → 任務標 missed */
export function markMissed<T extends FeedbackTask, B extends Block>(tasks: T[], blocks: B[], now: Date, timeZone = 'Asia/Taipei') {
  const nowLocal = localDate(now.toISOString(), timeZone) + ' ' + new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  const missedBlocks: string[] = [];
  const updatedBlocks = blocks.map(block => {
    if ((block.status ?? 'planned') === 'planned' && `${block.date} ${block.end_time}` <= nowLocal) {
      missedBlocks.push(block.block_id);
      return { ...block, status: 'missed' };
    }
    return block;
  });
  const missedTasks: string[] = [];
  const updatedTasks = tasks.map(task => {
    if (task.status !== 'scheduled') return task;
    const own = updatedBlocks.filter(block => block.task_id === task.task_id);
    if (own.some(block => block.status === 'missed') && !own.some(block => (block.status ?? 'planned') === 'planned')) {
      missedTasks.push(task.task_id);
      return { ...task, status: 'missed' };
    }
    return task;
  });
  return { tasks: updatedTasks, blocks: updatedBlocks, missed_blocks: missedBlocks, missed_tasks: missedTasks };
}

// ---------------------------------------------------------------------------
// 4. 是否需要重新排程
// ---------------------------------------------------------------------------

export function afterCompletion(task: FeedbackTask, report: Completion, reviewChapters: string[]): RescheduleDecision {
  const completion = learningCompletion(task, report);
  if (!completion) {
    const percent = report.block_completion_percent ?? report.cumulative_completion_percent ?? 100;
    const subject = report.block_completion_percent !== undefined ? '此時段' : '任務累計';
    return { needed: percent < 100, trigger: 'completion_feedback', trigger_ref: task.task_id,
      reasons: percent < 100 ? [`${subject}完成 ${percent}%，可重排剩餘工作`] : [] };
  }
  const reasons: string[] = [];
  const ratio = completion.actual_minutes / completion.estimated_minutes;
  if (ratio > ESTIMATE_TOLERANCE.high) {
    reasons.push(`實際 ${completion.actual_minutes} 分，比預估 ${completion.estimated_minutes} 分多 ${Math.round((ratio - 1) * 100)}%，之後的估時要加長`);
  } else if (ratio < ESTIMATE_TOLERANCE.low) {
    reasons.push(`實際 ${completion.actual_minutes} 分，比預估 ${completion.estimated_minutes} 分少 ${Math.round((1 - ratio) * 100)}%，可以釋出時間`);
  }
  if (reviewChapters.length) reasons.push(`${reviewChapters.join('、')} 需要複習，加排複習任務`);
  if (!completion.on_time) reasons.push('超過期限才完成，後面的進度可能受影響');
  return { needed: reasons.length > 0, trigger: 'completion_feedback', trigger_ref: task.task_id, reasons };
}

export function afterMissed(missedTasks: string[], missedBlocks: string[]): RescheduleDecision {
  const reasons = missedBlocks.length ? [`有 ${missedBlocks.length} 個時段過了沒有回報，${missedTasks.length} 個任務需要重新安排`] : [];
  return { needed: missedBlocks.length > 0, trigger: 'missed_tasks', trigger_ref: missedTasks[0] ?? null, reasons };
}

/** 使用者主觀調整：只有影響估時或可用時間的欄位才需要重排 */
export function afterUserAdjust(before: Record<string, unknown>, after: Record<string, unknown>, ref: string | null): RescheduleDecision {
  const watched: Record<string, string> = {
    familiarity: '熟悉度', difficulty: '難度', target_grade: '目標成績', active: '是否修這門課',
    availability: '可讀書時間', date_overrides: '單日時間調整', calendar_sources: '匯入的行事曆',
  };
  const reasons = Object.entries(watched)
    .filter(([key]) => key in after && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(([, label]) => `${label}改變`);
  return { needed: reasons.length > 0, trigger: 'user_adjust', trigger_ref: ref, reasons };
}

/** 課程評量日期或範圍改變（2_course 被修改）也要重排 */
export function afterCourseUpdate(courseKey: string, before: { id: string; date: { value: string }; scope: { value: string[] } }[],
  after: typeof before): RescheduleDecision {
  const old = new Map(before.map(a => [a.id, a]));
  const reasons: string[] = [];
  for (const a of after) {
    const prev = old.get(a.id);
    if (!prev) reasons.push(`新增評量 ${a.id}`);
    else if (prev.date.value !== a.date.value) reasons.push(`${a.id} 日期 ${prev.date.value} → ${a.date.value}`);
    else if (JSON.stringify(prev.scope.value) !== JSON.stringify(a.scope.value)) reasons.push(`${a.id} 範圍改變`);
    old.delete(a.id);
  }
  for (const id of old.keys()) reasons.push(`刪除評量 ${id}`);
  return { needed: reasons.length > 0, trigger: 'course_update', trigger_ref: courseKey, reasons };
}

/**
 * 重排時要交給排程的範圍（4_schedule 的重排規則）：
 *   從今天開始；done / skipped / superseded 的任務不動；locked 的時段原樣保留
 */
export function rescheduleScope(tasks: FeedbackTask[], blocks: Block[], today: string, to: string, course_keys: string[] = []) {
  if (!isDate(today) || !isDate(to)) throw new RequestError('重排日期格式錯誤');
  const keepLocked = blocks.filter(block => block.locked && (block.status ?? 'planned') === 'planned' && block.date >= today);
  const carry = tasks.filter(task => ['pending', 'scheduled', 'missed'].includes(task.status));
  return {
    scope: { from: today, to, course_keys },
    carry_task_ids: carry.map(task => task.task_id),
    locked_block_ids: keepLocked.map(block => block.block_id),
  };
}
