import { randomUUID } from 'node:crypto';
import { availableDays, localParts } from './availability.ts';
import { check, timeMinutes } from './data.ts';
import type { PlanningInput } from './data.ts';
import { DIFFICULTY_MULT, MASTERY_MULT, estimateBasis, estimatedMinutes, inferBasis, roundMinutes, speedFor } from './estimate.ts';
import { completionPercent, markMissed, workedSegmentMinutes, type Trigger } from './feedback.ts';
import { planFromDraft, unavailableTask } from './planner.ts';
import type { DraftAction, FinalPlan, PlanDraft, Task } from './planner.ts';
import { adjustedDeadline, courseVersions } from './course-versions.ts';
import { ConflictError } from './errors.ts';
import { blockMinutes, reserveStudyTime, shortDate, unfinishedBlockMinutes } from './scheduler.ts';

type Options = {
  now: Date; trigger: Trigger; trigger_ref: string | null;
  plan_id?: string; created_at?: string;
  regeneration?: PlanDraft;
};

export function generateAdjustedPlan(input: PlanningInput, previous: FinalPlan, options: Options, decision: DraftAction = 'reschedule') {
  const { now, trigger, trigger_ref } = options;
  const [today, time] = localParts(input.user.timezone).format(now).split('T');
  const earliest = timeMinutes(time) + Number(now.getUTCSeconds() !== 0 || now.getUTCMilliseconds() !== 0);
  const scope = { ...previous.schedule.scope, from: today };
  const user_id = input.user.user_id;
  check(previous.schedule.user_id === user_id, '計畫不屬於此使用者');
  const plan_id = options.plan_id ?? `p_${randomUUID()}`;
  const created_at = options.created_at ?? now.toISOString();
  const marked = markMissed(previous.tasks, previous.schedule_blocks, now, input.user.timezone);
  const courses = new Map(input.courses.map(course => [course.course_key, course]));
  const states = new Map(input.user_courses.map(state => [state.course_key, state]));
  const regenerated = options.regeneration;
  const key = regenerated?.scope.course_keys[0];
  const baseline = previous.schedule.course_versions;
  const current = courseVersions(input, scope, baseline);
  if (regenerated && key) {
    const generated = regenerated.course_versions?.[key], latest = current[key];
    if (!latest?.active || !generated || generated.assessments_hash !== latest.assessments_hash ||
      generated.target_grade !== latest.target_grade || generated.dates_hash !== latest.dates_hash) {
      throw new ConflictError('這門課的資料已變更，請重新產生此課');
    }
  }
  const unavailable = new Set(marked.tasks.filter(t => t.course_key === key || !states.get(t.course_key)?.active || !courses.has(t.course_key)
    || unavailableTask(input.data_warnings, t)).map(t => t.task_id));
  // Move a deadline tied to a changed course/assessment date before reserving its locked blocks.
  const dateBounds = new Map<string, { start: string; deadline: string }>();
  for (const task of marked.tasks) {
    const old = baseline?.[task.course_key], next = current[task.course_key];
    if (!old || !next || old.dates_hash === next.dates_hash || unavailable.has(task.task_id)
      || ['done', 'skipped', 'superseded'].includes(task.status)) continue;
    const course = courses.get(task.course_key)!;
    const exam = course.assessments.some(a => a.id === task.assessment_id && a.type === 'exam');
    dateBounds.set(task.task_id, { start: course.start_date, deadline: adjustedDeadline(task, old, next, exam) });
  }
  // A course-only regeneration must reserve the other courses' existing placements.
  const retained = new Set(marked.tasks.filter(t => key && t.course_key !== key && t.status === 'scheduled'
    && !unavailable.has(t.task_id) && !dateBounds.has(t.task_id)
    && marked.blocks.some(b => b.task_id === t.task_id && b.status === 'planned')
    && !marked.blocks.some(b => b.task_id === t.task_id && b.status === 'missed')).map(t => t.task_id));
  const fixed = marked.blocks.filter(b => {
    if (b.status === 'done') return true;
    if (retained.has(b.task_id) && b.status === 'planned') return true;
    if (!b.locked || (b.status ?? 'planned') !== 'planned' || b.date < today || unavailable.has(b.task_id)) return false;
    const bounds = dateBounds.get(b.task_id);
    return !bounds || (bounds.start <= b.date && b.date <= bounds.deadline);
  });
  const retired = new Map<string, number>();
  const demand: Task[] = [];
  const focuses: PlanDraft['focuses'] = {};
  const targetGrades: Record<string, number> = {};
  let oldDemand = 0, newDemand = 0, longer = 0, speedChanged = false;
  const missed = new Set<string>(), reviews = new Set<string>();
  const tasks = marked.tasks.map(original => {
    const task = { ...original, deadline: dateBounds.get(original.task_id)?.deadline ?? original.deadline, plan_id };
    if (retained.has(task.task_id)) {
      targetGrades[task.course_key] = states.get(task.course_key)!.target_grade;
      task.remaining_minutes = Math.round(fixed.filter(b => b.task_id === task.task_id)
        .reduce((sum, block) => sum + unfinishedBlockMinutes(block), 0));
      return task;
    }
    if (task.status === 'done' || task.status === 'superseded' || (task.status === 'skipped' && task.course_key !== key)) return task;
    if (unavailable.has(task.task_id)) {
      task.status = 'superseded';
      task.updated_at = created_at;
      delete task.pending_reason;
      delete task.unplaced_minutes;
      delete task.remaining_minutes;
      retired.set(task.course_key, (retired.get(task.course_key) ?? 0) + 1);
      return task;
    }
    const state = states.get(task.course_key);
    check(state, `找不到課程 ${task.course_key} 的學習狀況`);
    targetGrades[task.course_key] = state.target_grade;
    const old = task.estimate;
    const basis = estimateBasis(state, task.chapters);
    const estimate = { ...old, basis, speed_factor: speedFor(state, task.type) };
    const previousBasis = old.basis ?? inferBasis(old);
    if (previousBasis.difficulty !== undefined) {
      estimate.difficulty_mult *= DIFFICULTY_MULT[basis.difficulty - 1] / DIFFICULTY_MULT[previousBasis.difficulty - 1];
    }
    if (previousBasis.familiarity_level !== undefined) {
      estimate.familiarity_mult *= MASTERY_MULT[basis.familiarity_level - 1] / MASTERY_MULT[previousBasis.familiarity_level - 1];
    }
    estimate.minutes = estimatedMinutes(estimate);
    task.estimate = estimate;
    task.updated_at = now.toISOString();
    const blocks = marked.blocks.filter(b => b.task_id === task.task_id && b.status !== 'cancelled');
    const total = blocks.reduce((n, b) => n + blockMinutes(b), 0);
    const undone = blocks.reduce((n, b) => n + (b.status === 'done' ? 0 : blockMinutes(b)), 0);
    // A previous adjustment may have kept only the done/locked blocks of a
    // pending task. Its unplaced work has no block to count in that snapshot.
    const percent = completionPercent(original);
    const credited = workedSegmentMinutes(original, blocks);
    const fraction = percent !== undefined ? 1 - percent / 100 : original.unplaced_minutes !== undefined
      ? Math.min(1, (original.unplaced_minutes + undone) / old.minutes)
      : total ? undone / total : 1;
    const remaining = (minutes: number) => {
      const work = percent === undefined && credited !== undefined ? minutes - credited : minutes * fraction;
      return work > 0 ? roundMinutes(work) : 0;
    };
    task.remaining_minutes = remaining(estimate.minutes);
    delete task.pending_reason;
    delete task.unplaced_minutes;
    const locked = Math.round(fixed.filter(b => b.task_id === task.task_id).reduce((n, b) => n + unfinishedBlockMinutes(b), 0));
    const minutes = Math.max(0, task.remaining_minutes - locked);
    if (task.status === 'missed' && task.deadline < today) {
      task.pending_reason = '已過截止日，請決定補做（延後期限）或跳過';
      task.unplaced_minutes = minutes;
      return task;
    }
    if (task.status === 'missed') missed.add(task.task_id);
    if (task.source === 'auto_review' && task.status === 'pending') reviews.add(task.task_id);
    if (estimate.minutes > old.minutes) longer++;
    oldDemand += Math.max(0, remaining(old.minutes) - locked);
    newDemand += minutes;
    speedChanged ||= old.speed_factor !== estimate.speed_factor;
    // Prefer the former study week when it is still ahead.
    const first = blocks.filter(b => b.date >= today && (b.status ?? 'planned') === 'planned').map(b => b.date).sort()[0];
    focuses[task.task_id] = { id: task.task_id, from: first ?? today, topic: task.title };
    task.status = 'pending';
    if (minutes) demand.push({ ...task, estimate: { ...estimate, minutes } });
    return task;
  });
  if (regenerated && key) {
    targetGrades[key] = states.get(key)!.target_grade;
    Object.assign(focuses, regenerated.focuses);
    const fresh = regenerated.tasks.map(task => ({ ...task, plan_id }));
    tasks.push(...fresh);
    demand.push(...fresh);
    const generatedMinutes = fresh.reduce((sum, t) => sum + t.estimate.minutes, 0);
    oldDemand += generatedMinutes;
    newDemand += generatedMinutes;
  }
  const versions = key ? { ...(baseline ?? current), [key]: current[key] } : baseline;
  const draft = { plan_id, user_id, created_at, scope, model: regenerated?.model ?? previous.schedule.model, tasks, targetGrades,
    course_versions: versions,
    focuses, batches: [[{ from: scope.from, to: scope.to }]] };
  const result = planFromDraft(input, draft, decision, undefined, {
    previous_plan_id: previous.schedule.plan_id, trigger, trigger_ref, fixed, demand, versions: current,
    getDays: (input, scope) => reserveStudyTime(availableDays(input, scope), fixed, today, earliest),
    forecast(available) {
      if (!speedChanged) return '';
      const delta = oldDemand ? Math.round(100 * (newDemand - oldDemand) / oldDemand) : 0;
      const comparison = delta ? `（比原估${delta > 0 ? '慢' : '快'} ${Math.abs(delta)}%）` : '';
      const hours = (minutes: number) => Number((minutes / 60).toFixed(1));
      return `\n照目前速度${comparison}，剩下的內容需要 ${hours(newDemand)} 小時，到 ${shortDate(scope.to)} 可用 ${hours(available)} 小時。`;
    },
    changes(tasks) {
      const scheduled = tasks.filter(t => t.status === 'scheduled');
      const lines = [`依目前狀況重排：${longer} 項任務延長、${scheduled.filter(t => reviews.has(t.task_id)).length} 項複習加入、` +
        `${scheduled.filter(t => missed.has(t.task_id)).length} 項錯過的任務重新安排。`];
      for (const [key, count] of retired) {
        const skipped = input.data_warnings?.skipped_courses.find(c => c.course_key === key);
        const name = courses.get(key)?.course.name || skipped?.name || key;
        const state = states.get(key);
        let reason = '有評量已排除';
        if (key === regenerated?.scope.course_keys[0]) reason = '已重新產生';
        else if (state?.active === false) reason = '已停修';
        else if (skipped || !courses.has(key) || !state) reason = '的課程資料或學習設定無法使用';
        lines.push(`${name}${reason}，未完成的 ${count} 項任務不再安排。`);
      }
      return lines.join('\n');
    },
  });
  // Released sessions are calendar history, never capacity reservations.
  if ('schedule_blocks' in result) {
    const archived = marked.blocks.filter(b => b.status === 'cancelled' && b.released_by_completion);
    result.schedule_blocks.push(...archived);
    result.schedule_blocks.sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
  }
  return result;
}
