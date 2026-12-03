// 動態調整的 HTTP API，掛在 src/server.ts 上
//   POST /api/tasks/{task_id}/completions             回報完成 → 更新速度與掌握度 → 需要時加排複習 → 判斷是否重排
//   POST /api/plans/latest/missed                     檢查過了時間沒回報的時段 → 判斷是否重排
//   PUT  /api/users/{user_id}/courses/{course_key}    使用者主觀調整熟悉度、難度、目標成績 → 判斷是否重排
// reschedule.needed = true 時，前端將 user_id、trigger、trigger_ref 送到 POST /api/plans/latest/adjust。
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { check } from './data.ts';
import type { PlanningInput, PlanningSource, SourceUserCourse } from './data.ts';
import type { CourseVersions } from './course-versions.ts';
import { type planHistory, transaction } from './plan-history.ts';
import { errorStatus, RequestError } from './errors.ts';
import { afterCompletion, afterMissed, afterUserAdjust, applyCompletion, checkCompletionStatus, learningCompletion,
  localDate, markMissed, parseCompletion, releasedSlotAvailability, REVIEW_LEVEL, rescheduleScope, reviewDeadline,
  reviewTask, updateUserCourse } from './feedback.ts';
import type { Block, FeedbackTask, RescheduleDecision } from './feedback.ts';

export type RouteHandler = (request: IncomingMessage, response: ServerResponse, path: string) => Promise<boolean>;
type StoredPlan = { schedule: { plan_id: string; user_id: string; course_versions?: CourseVersions; scope: { from: string; to: string; course_keys: string[] } };
  tasks: FeedbackTask[]; schedule_blocks: Block[]; [key: string]: unknown };

function send(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  check(request.headers['content-type']?.split(';')[0] === 'application/json', '請使用 application/json');
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    body += chunk;
    check(body.length <= 16_384, '請求過大');
  }
  try {
    const value = JSON.parse(body);
    check(value && typeof value === 'object' && !Array.isArray(value), '請求內容必須是 JSON 物件');
    return value;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('請求不是有效的 JSON', { cause: error });
  }
}

const id = (value: unknown, label: string) => {
  const legacyId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
  const syllabusUser = label === 'user_id' && typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
  check(typeof value === 'string' && (legacyId.test(value) || syllabusUser), `${label} 格式錯誤`);
  return value;
};

export function feedbackRoutes(plans: DatabaseSync, history: ReturnType<typeof planHistory>, source: PlanningSource,
  legacyDb: DatabaseSync | undefined, now: () => Date): RouteHandler {
  function latestPlan(userId: string): StoredPlan | null {
    const row = plans.prepare('SELECT data FROM saved_plans WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(userId);
    return row ? JSON.parse(String(row.data)) : null;
  }
  function savePlan(plan: StoredPlan) {
    plans.prepare('UPDATE saved_plans SET data = ? WHERE plan_id = ? AND user_id = ?')
      .run(JSON.stringify(plan), plan.schedule.plan_id, plan.schedule.user_id);
  }
  const withScope = (decision: RescheduleDecision, plan: StoredPlan) => ({
    ...decision,
    ...(decision.needed && { endpoint: '/api/plans/latest/adjust',
      ...rescheduleScope(plan.tasks, plan.schedule_blocks, localDate(now().toISOString()), plan.schedule.scope.to,
        plan.schedule.scope.course_keys) }),
  });

  function complete(userId: string, taskId: string, body: Record<string, unknown>, preferences: SourceUserCourse | undefined,
    input: PlanningInput | undefined) {
    const plan = latestPlan(userId);
    const task = plan?.tasks.find(t => t.task_id === taskId);
    if (!plan || !task) return { status: 404, data: { error: '在最新的計畫裡找不到這個任務' } };
    const at = now();
    const completion = parseCompletion(task, body, at, plan.schedule_blocks);
    const applied = applyCompletion(task, plan.schedule_blocks, completion, at, releasedSlotAvailability(input, task, plan.schedule.scope));
    plan.tasks = plan.tasks.map(t => t.task_id === taskId ? applied.task : t);
    plan.schedule_blocks = applied.blocks;
    if (applied.task === task || !learningCompletion(task, completion)) {
      if (applied.task !== task) savePlan(plan);
      return { status: 200, data: { task: applied.task, review_task: null,
        reschedule: withScope(afterCompletion(task, completion, []), plan) } };
    }
    if (!preferences || preferences.user_id !== userId || preferences.course_key !== task.course_key) {
      return { status: 404, data: { error: '找不到這門課的學習狀況' } };
    }

    const state = history.mergeCourse(preferences);
    const updated = updateUserCourse(state, task, completion, at);
    let review = null;
    // 同一個原任務只加排一次複習，重複回報不會一直加
    if (updated.review_chapters.length && !plan.tasks.some(t => t.parent_task_id === taskId && t.source === 'auto_review')) {
      const course = input?.courses.find(c => c.course_key === task.course_key);
      const version = plan.schedule.course_versions?.[task.course_key];
      const assessmentDate = course ? course.assessments.find(a => a.id === task.assessment_id)?.date.value
        : task.assessment_id ? version?.assessment_dates[task.assessment_id] : undefined;
      const deadline = reviewDeadline(task, localDate(at.toISOString(), input?.user.timezone), plan.schedule.scope.to,
        course?.end_date ?? version?.end_date, assessmentDate);
      review = reviewTask(task, updated.state, updated.review_chapters, deadline, `t_${randomUUID()}`, at);
      plan.tasks.push(review as unknown as FeedbackTask);
    }
    savePlan(plan);
    history.saveLearning(updated.state, at.toISOString());
    const decision = afterCompletion(task, completion, updated.review_chapters);
    return { status: 200, data: { task: applied.task, review_task: review, user_course: updated.state, reschedule: withScope(decision, plan) } };
  }

  function missed(body: Record<string, unknown>) {
    const userId = id(body.user_id, 'user_id');
    const plan = latestPlan(userId);
    if (!plan) return { status: 404, data: { error: '這個使用者還沒有計畫' } };
    const result = markMissed(plan.tasks, plan.schedule_blocks, now());
    if (result.missed_blocks.length) {
      plan.tasks = result.tasks;
      plan.schedule_blocks = result.blocks;
      savePlan(plan);
    }
    const decision = afterMissed(result.missed_tasks, result.missed_blocks);
    return { status: 200, data: { missed_blocks: result.missed_blocks, missed_tasks: result.missed_tasks, reschedule: withScope(decision, plan) } };
  }

  function adjust(db: DatabaseSync, userId: string, courseKey: string, body: Record<string, unknown>) {
    const row = db.prepare('SELECT data FROM user_courses WHERE user_id=? AND course_key=?').get(userId, courseKey);
    if (!row) return { status: 404, data: { error: '找不到這門課的學習狀況' } };
    const before: SourceUserCourse = JSON.parse(String(row.data));
    const after = { ...before, updated_at: now().toISOString() };
    const level = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5;
    if ('familiarity' in body) { check(level(body.familiarity), '熟悉度必須是 1–5 的整數'); after.familiarity = body.familiarity as number; }
    if ('difficulty' in body) { check(level(body.difficulty), '難度必須是 1–5 的整數'); after.difficulty = body.difficulty as number; }
    if ('target_grade' in body) {
      const grade = body.target_grade;
      check(typeof grade === 'number' && grade >= 0 && grade <= 100, '目標成績必須是 0–100');
      if (before.schema_version === '2.0') check(Number.isInteger(grade), '目標成績須為整數');
      after.target_grade = grade;
    }
    if ('active' in body) { check(typeof body.active === 'boolean', 'active 必須是 true 或 false'); after.active = body.active; }
    const result = db.prepare('UPDATE user_courses SET data=? WHERE user_id=? AND course_key=?').run(JSON.stringify(after), userId, courseKey);
    check(result.changes === 1, '找不到這門課的學習狀況');
    const decision = afterUserAdjust(before, after, courseKey);
    const plan = latestPlan(userId);
    return { status: 200, data: { user_course: history.mergeCourse(after), reschedule: plan ? withScope(decision, plan)
      : { ...decision, ...(decision.needed && { endpoint: '/api/plans/latest/adjust' }) } } };
  }

  return async (request, response, path) => {
    const method = request.method ?? 'GET';
    let result: { status: number; data: unknown } | null = null;
    try {
      const completion = /^\/api\/tasks\/([^/]+)\/completions$/.exec(path);
      const adjustment = /^\/api\/users\/([^/]+)\/courses\/([^/]+)$/.exec(path);
      if (method === 'POST' && completion) {
        const body = await readJson(request);
        const taskId = id(decodeURIComponent(completion[1]), 'task_id');
        const userId = id(body.user_id, 'user_id');
        const plan = latestPlan(userId);
        const task = plan?.tasks.find(t => t.task_id === taskId);
        const progress = 'cumulative_completion_percent' in body || 'block_completion_percent' in body;
        if (task && !progress) checkCompletionStatus(task, plan!.schedule_blocks, body.block_id);
        const needsLearning = task && (!progress || body.block_completion_percent === 100)
          && learningCompletion(task, parseCompletion(task, body, now(), plan!.schedule_blocks));
        const scores = typeof body.understanding === 'number' ? [body.understanding] : Object.values(body.understanding ?? {});
        const needsDates = needsLearning && task?.chapters.length && (body.need_review === true
          || scores.some(score => typeof score === 'number' && score <= REVIEW_LEVEL));
        const restores = progress && body.cumulative_completion_percent !== 100 && plan?.schedule_blocks.some(b =>
          b.task_id === taskId && b.released_by_completion && (!('block_completion_percent' in body) || b.block_id === body.block_id));
        const [preferences, input] = await Promise.all([
          needsLearning ? source.courseState(userId, task.course_key) : undefined,
          needsDates || restores ? source.load(userId) : undefined,
        ]);
        // File reads can yield. Re-read the plan and the learning samples under the same write lock.
        result = transaction(plans, () => complete(userId, taskId, body, preferences, input));
      } else if (method === 'POST' && path === '/api/plans/latest/missed') {
        result = missed(await readJson(request));
      } else if (method === 'PUT' && adjustment) {
        if (legacyDb) {
          const body = await readJson(request);
          result = transaction(legacyDb, () => adjust(legacyDb, id(decodeURIComponent(adjustment[1]), 'user_id'),
            id(decodeURIComponent(adjustment[2]), 'course_key'), body));
        } else {
          result = { status: 409, data: { error: '請至課綱覆核頁修改課程偏好（PUT /api/v1/user-state）。' } };
        }
      }
    } catch (error) {
      result = { status: errorStatus(error), data: { error: error instanceof Error ? error.message : '伺服器錯誤' } };
    }
    if (!result) return false;
    send(response, result.status, result.data);
    return true;
  };
}
