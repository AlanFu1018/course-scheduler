import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, filePlanningSource, isDate, sqlitePlanningSource } from './data.ts';
import type { PlanningSource } from './data.ts';
import { configurePlannerLlm, type LlmService } from './llm.ts';
import { errorStatus, LlmUnavailable, RequestError, SyllabusUnavailable } from './errors.ts';
import { generateInitialPlan, generateTaskDraft, planFromDraft } from './planner.ts';
import type { DraftAction, FinalPlan } from './planner.ts';
import { courseChanges, courseVersions } from './course-versions.ts';
import { generateAdjustedPlan } from './adjust.ts';
import { localParts } from './availability.ts';
import type { Trigger } from './feedback.ts';
import { checkpointRun, loadDraft } from './checkpoints.ts';
import { planningProgress } from './planning-progress.ts';
import { planHistory, transaction } from './plan-history.ts';
import { planningInputView } from './planning-input-view.ts';
import type { Scope } from './availability.ts';
import { feedbackRoutes } from './feedback-routes.ts';
import { syllabusDbPlanningSource } from './syllabus-source.ts';
import { proxySyllabus } from './syllabus-proxy.ts';

const viewer = (name: string) => new URL(`../viewer/${name}`, import.meta.url);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/planning-input.js', ['planning-input.js', 'text/javascript; charset=utf-8']],
  ['/weekly-calendar.js', ['weekly-calendar.js', 'text/javascript; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
]);

// The PWA must be able to render its retry screen while the syllabus service is offline.
const plannerAssets = new Map<string, string>([
  ['index.html', 'text/html; charset=utf-8'], ['manifest.webmanifest', 'application/manifest+json'],
  ...['styles', 'setup', 'dashboard'].map((name): [string, string] => [name + '.css', 'text/css; charset=utf-8']),
  ...['plus-jakarta-sans', 'noto-sans-tc'].map((name): [string, string] => [name + '.woff', 'font/woff']),
  ...['app', 'planner-api', 'planner-settings', 'planner-views', 'planner-workflow', 'setup/timetable', 'syllabus-integration', 'sw']
    .map((name): [string, string] => [name + '.js', 'text/javascript; charset=utf-8']),
  ['icons/favicon.ico', 'image/x-icon'],
  ...['sqedule-ink', 'sqedule-white', 'red-bellied-squirrel', 'squirrel-pinecone', 'taiwan-blue-magpie', 'taiwan-blue-magpie-flight',
    'icons/icon-192', 'icons/icon-512', 'icons/icon-maskable-192', 'icons/icon-maskable-512',
    'icons/apple-touch-icon', 'icons/favicon-16', 'icons/favicon-32']
    .map((name): [string, string] => [name + '.png', 'image/png']),
]);

function json(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function requestBody(request: IncomingMessage) {
  check(request.headers['content-type']?.split(';')[0] === 'application/json', '請使用 application/json');
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    body += chunk;
    check(body.length <= 16_384, '請求過大');
  }
  try {
    return JSON.parse(body) as { user_id?: string; scope?: Scope; action?: DraftAction; trigger?: Trigger;
      trigger_ref?: string | null; deadline?: string; course_key?: string };
  } catch (error) {
    throw new RequestError('請求不是有效的 JSON', { cause: error });
  }
}

export function createPlanningServer(source: PlanningSource, checkpoints: DatabaseSync,
  options: { legacyDb?: DatabaseSync; now?: () => Date; llm?: LlmService; syllabusService?: URL;
    planner?: ReturnType<typeof configurePlannerLlm> } = {}) {
  const injected = options.llm;
  const model = injected ? () => injected : (options.planner ?? configurePlannerLlm(process.env)).create;
  const progress = new Map<string, ReturnType<typeof planningProgress>>();
  const syllabusService = options.syllabusService ?? new URL(process.env.SYLLABUS_SERVICE_URL ||
    `http://127.0.0.1:${process.env.NCU_PLANNER_PORT || 8765}`);
  const history = planHistory(checkpoints);
  const httpsHost = process.env.PLANNER_HTTPS_HOST?.toLowerCase();

  const now = options.now ?? (() => new Date());
  const feedback = feedbackRoutes(checkpoints, history, source, options.legacyDb, now);
  const loadInput = (userId: string) => source.load(userId, history.mergeCourse);

  function startProgress(id: string, generateTasks: boolean) {
    const current = planningProgress(generateTasks, new Date().toISOString());
    progress.set(id, current);
    return current;
  }

  function completeProgress(id: string, current: ReturnType<typeof planningProgress>) {
    current.update({ stage: 'done' });
    // Leave a short polling window without holding the per-user generation lock.
    setTimeout(() => { if (progress.get(id) === current) progress.delete(id); }, 3000).unref();
  }

  function saveFinal(plan: FinalPlan, run: ReturnType<typeof checkpointRun>) {
    history.save(plan, run.completedSteps());
    run.finish();
  }

  return createServer(async (request, response) => {
    const host = request.headers.host?.toLowerCase() ?? '';
    const origin = host && host === httpsHost ? `https://${host}`
      : /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? `http://${host}` : null;
    if (!origin || (request.headers.origin !== undefined && request.headers.origin !== origin)) {
      json(response, 403, { error: '只接受允許的同源請求。' });
      return;
    }
    const path = request.url?.split('?')[0] ?? '';
    let failedProgress;
    try {
      if (request.method === 'GET' && path === '/planner') {
        response.writeHead(302, { Location: '/planner/' }).end();
        return;
      }
      if (request.method === 'GET' && path.startsWith('/planner/')) {
        const name = path.slice('/planner/'.length) || 'index.html';
        const mime = plannerAssets.get(name);
        if (!mime) return json(response, 404, { error: '找不到檔案' });
        const body = await readFile(new URL('../frontend/dist/' + name, import.meta.url));
        response.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        response.end(body);
        return;
      }
      if (path.startsWith('/api/v1/') || path === '/review') {
        proxySyllabus(request, response, syllabusService, path === '/review' ? '/' : request.url!);
        return;
      }
      const asset = assets.get(path);
      if (request.method === 'GET' && asset) {
        const [name, contentType] = asset;
        const body = await readFile(viewer(name));
        response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        response.end(body);
        return;
      }
      if (request.method === 'POST' && path === '/api/plans') {
        const body = await requestBody(request);
        check(typeof body?.user_id === 'string' && body.user_id.trim() && body.scope, '需要使用者 ID 和規劃範圍');
        const id = body.user_id;
        if (progress.has(id) && progress.get(id)!.snapshot().stage !== 'done') {
          json(response, 409, { error: '此帳號已有規劃進行中。' });
          return;
        }
        let stage = '讀取輸入';
        const log = (message: string, level?: 'debug') => console[level ?? 'info'](JSON.stringify({ time: new Date().toISOString(), user: id, stage, level, message }));
        log(`開始規劃 ${body.scope.from} 至 ${body.scope.to}`);
        const current = startProgress(id, true);
        try {
          const llm = model((message, detail) => {
            current.update({ detail });
            log(message);
          });
          const input = await loadInput(id);
          const run = checkpointRun(checkpoints, [6, llm.checkpointKey ?? llm.model, body.scope, input], message => {
            stage = message;
            log('開始');
          }, log);
          const result = await generateInitialPlan(input, body.scope, llm, now(), { ...run, stage(event) {
            // The terminal API state also requires a successful database commit.
            if (!('stage' in event && event.stage === 'done')) current.update(event);
          } });
          if ('schedule' in result) {
            transaction(checkpoints, () => saveFinal(result, run));
            log(`規劃完成：${result.tasks.length} 項任務、${result.schedule_blocks.length} 個時段`);
          } else {
            log(result.message);
          }
          completeProgress(id, current);
          json(response, 200, result);
        } catch (error) {
          failedProgress = current.snapshot();
          progress.delete(id);
          log(`規劃中斷：${(error as Error).message}`);
          throw error;
        }
        return;
      }
      const decision = /^\/api\/plans\/drafts\/([^/]+)\/decision$/.exec(path);
      const regenerate = path === '/api/plans/latest/regenerate-course';
      if (request.method === 'POST' && (decision || regenerate || path === '/api/plans/latest/adjust')) {
        const body = await requestBody(request);
        const id = body?.user_id;
        check(typeof id === 'string' && id.trim(), '需要使用者 ID');
        if (decision) check(body.action === 'reschedule' || body.action === 'accept_pending', '無效的草稿決定');
        const saved = decision ? loadDraft(checkpoints, id, decision[1]) : null;
        if (decision && !saved) {
          json(response, 404, { error: '找不到此使用者的草稿' });
          return;
        }
        if (!decision && !history.read(id)) {
          json(response, 404, { error: '這個使用者還沒有計畫' });
          return;
        }
        if (progress.has(id) && progress.get(id)!.snapshot().stage !== 'done') {
          json(response, 409, { error: '此帳號已有規劃進行中。' });
          return;
        }
        const current = startProgress(id, regenerate);
        try {
          let input = await loadInput(id);
          let draft = saved?.draft;
          let generationRun: ReturnType<typeof checkpointRun> | undefined;
          if (regenerate) {
            const key = body.course_key;
            const previous = history.read(id)!;
            const { scope } = previous.schedule;
            const at = now(), from = localParts(input.user.timezone).format(at).slice(0, 10);
            check(typeof key === 'string' && key.trim() && (!scope.course_keys.length || scope.course_keys.includes(key)),
              '需要計畫範圍內的課程鍵');
            const course = input.courses.find(c => c.course_key === key);
            const state = input.user_courses.find(s => s.course_key === key);
            check(course && state?.active && course.start_date <= scope.to && course.end_date >= from && from <= scope.to,
              '這門課在剩餘規劃期間無法排程');
            const completed = previous.tasks.filter(t => t.course_key === key && t.status === 'done')
              .map(({ title, chapters, assessment_id }) => ({ title, chapters, assessment_id }));
            const log = (message: string, level?: 'debug') => console[level ?? 'info'](JSON.stringify({ user: id, stage: '單科重產', level, message }));
            const llm = model((message, detail) => { current.update({ detail }); log(message); });
            const remaining = { from, to: scope.to, course_keys: [key] };
            generationRun = checkpointRun(checkpoints, ['regenerate', 6, previous.schedule.plan_id, llm.checkpointKey ?? llm.model, course, state, remaining, completed],
              log, log);
            const regeneration = await generateTaskDraft({ ...input, courses: [course], user_courses: [state] },
              remaining, llm, at, { ...generationRun, stage: current.update }, completed);
            draft = { plan_id: regeneration.plan_id, user_id: id, created_at: regeneration.created_at,
              previous_plan_id: previous.schedule.plan_id, trigger: 'course_update', trigger_ref: key, regeneration };
            current.update({ stage: 'schedule' });
            input = await loadInput(id);
          }
          current.update({ stage: 'schedule' });
          const reply = transaction(checkpoints, () => {
            if (draft && !('previous_plan_id' in draft)) {
              const result = planFromDraft(input, draft, body.action!);
              if ('schedule' in result) saveFinal(result, saved!.run);
              return { status: 200, data: result };
            }
            const previous = history.read(id)!;
            if (draft && draft.previous_plan_id !== previous.schedule.plan_id) {
              return { status: 409, data: { error: '此草稿的原計畫已被取代，請依最新計畫重排' } };
            }
            const trigger = draft?.trigger ?? body.trigger ?? 'user_adjust';
            check(['completion_feedback', 'user_adjust', 'course_update', 'calendar_update', 'missed_tasks'].includes(trigger), '無效的重排原因');
            const trigger_ref = draft ? draft.trigger_ref : body.trigger_ref ?? null;
            check(trigger_ref === null || typeof trigger_ref === 'string', '無效的觸發來源');
            const at = now();
            const result = generateAdjustedPlan(input, previous, { ...draft, now: at, trigger, trigger_ref },
              decision ? body.action : 'reschedule');
            const plan_id = 'schedule' in result ? result.schedule.plan_id : result.draft_id;
            const run = saved?.run ?? generationRun ?? checkpointRun(checkpoints, ['adjust', id, plan_id], () => {});
            if ('schedule' in result) saveFinal(result, run);
            else run.saveDraft({ plan_id, user_id: id, created_at: draft?.created_at ?? at.toISOString(),
              previous_plan_id: previous.schedule.plan_id, trigger, trigger_ref,
              ...(draft?.regeneration && { regeneration: draft.regeneration }) });
            return { status: 200, data: result };
          });
          if (reply.status === 200) completeProgress(id, current);
          else progress.delete(id);
          json(response, reply.status, reply.data);
        } catch (error) {
          failedProgress = current.snapshot();
          progress.delete(id);
          throw error;
        }
        return;
      }
      const editTask = /^\/api\/tasks\/([^/]+)\/(skip|extend)$/.exec(path);
      if (request.method === 'POST' && editTask) {
        const body = await requestBody(request);
        const id = body?.user_id;
        check(typeof id === 'string' && id.trim(), '需要使用者 ID');
        const taskId = decodeURIComponent(editTask[1]);
        if (!history.read(id)?.tasks.some(t => t.task_id === taskId)) {
          json(response, 404, { error: '在最新的計畫裡找不到這個任務' });
          return;
        }
        const input = await loadInput(id);
        const updated = transaction(checkpoints, () => {
          const plan = history.read(id)!;
          const task = plan.tasks.find(t => t.task_id === taskId);
          if (!task) return null;
          const at = now();
          const local = localParts(input.user.timezone).format(at);
          const today = local.slice(0, 10);
          if (editTask[2] === 'extend') {
            check(task.status === 'missed' && task.deadline < today, '只能延後已過期限的錯過任務');
            const course = input.courses.find(c => c.course_key === task.course_key);
            check(course && isDate(body.deadline) && today <= body.deadline && body.deadline <= course.end_date,
              '新期限須介於今天與課程結束日之間');
            task.deadline = body.deadline;
            task.status = 'pending';
          } else {
            check(task.status !== 'done', '已完成的任務不能跳過');
            task.status = 'skipped';
            for (const b of plan.schedule_blocks) {
              if (b.task_id === taskId && (b.status ?? 'planned') === 'planned' && b.date + 'T' + b.start_time >= local) b.status = 'cancelled';
            }
          }
          task.updated_at = at.toISOString();
          delete task.pending_reason;
          for (const note of plan.notes ?? []) {
            const index = note.issue_task_ids?.indexOf(taskId) ?? -1;
            if (index >= 0) {
              note.issue_task_ids!.splice(index, 1);
              note.issues.splice(index, 1);
            }
          }
          history.update(plan);
          return task;
        });
        json(response, updated ? 200 : 404, updated ?? { error: '在最新的計畫裡找不到這個任務' });
        return;
      }
      if (request.method === 'GET' && path === '/api/source-info') {
        json(response, 200, { label: source.label ?? '自訂來源' });
        return;
      }
      if (request.method === 'GET' && path === '/api/planning-progress') {
        const id = new URLSearchParams(request.url?.split('?')[1]).get('user_id') ?? '';
        const snapshot = progress.get(id)?.snapshot();
        json(response, 200, snapshot ?? { message: null });
        return;
      }
      if (request.method === 'GET' && (path === '/api/plans' || path.startsWith('/api/plans/'))) {
        const id = new URLSearchParams(request.url?.split('?')[1]).get('user_id')?.trim();
        check(id, '請輸入使用者 ID');
        if (path === '/api/plans') json(response, 200, history.list(id));
        else if (path === '/api/plans/latest') {
          const plan = history.read(id);
          if (plan?.schedule.course_versions) {
            const { scope, course_versions } = plan.schedule;
            const reasons = courseChanges(course_versions, courseVersions(await loadInput(id), scope, course_versions));
            plan.reschedule = { needed: reasons.length > 0, reasons };
          }
          json(response, 200, plan);
        }
        else {
          const route = path.slice('/api/plans/'.length);
          const result = route.endsWith('/stages')
            ? history.stages(id, route.slice(0, -'/stages'.length)) : history.read(id, route);
          json(response, result ? 200 : 404, result ?? { error: '找不到此使用者的計畫' });
        }
        return;
      }
      if (request.method === 'GET' && path === '/api/planning-input') {
        const userId = new URLSearchParams(request.url?.split('?')[1]).get('user_id')?.trim();
        check(userId, '請輸入使用者 ID');
        json(response, 200, planningInputView(await loadInput(userId)));
        return;
      }
      if (await feedback(request, response, path)) return;
      json(response, 404, { error: '找不到頁面' });
    } catch (error) {
      if (error instanceof LlmUnavailable && error.retryAfter > 0) response.setHeader('Retry-After', error.retryAfter);
      json(response, errorStatus(error), { error: error instanceof Error ? error.message : '伺服器錯誤',
        ...(failedProgress && { progress: failedProgress }) });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let planner: ReturnType<typeof configurePlannerLlm>;
  try {
    planner = configurePlannerLlm(process.env);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const legacyPath = process.env.PLANNING_DB_PATH;
  const syllabusPath = process.env.SYLLABUS_DB_PATH || (!legacyPath && process.env.NODE_ENV !== 'test'
    ? fileURLToPath(new URL('../syllabus_extracting/data/course_scheduler.sqlite3', import.meta.url)) : undefined);
  let db = !syllabusPath && legacyPath ? new DatabaseSync(legacyPath) : null;
  db?.exec('PRAGMA busy_timeout = 5000');
  const fixtureDir = new URL('../test/data/', import.meta.url);
  const source = syllabusPath ? syllabusDbPlanningSource(() => {
    if (!db) {
      if (!existsSync(syllabusPath)) throw new SyllabusUnavailable('課綱資料庫尚未建立，請先開啟讀書規劃器或課綱覆核頁建立使用者，再重新載入。');
      db = new DatabaseSync(syllabusPath, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 5000');
    }
    return db;
  }) : db ? sqlitePlanningSource(db) : filePlanningSource({
    courses: (await readdir(fixtureDir)).filter(name => /^2_course\..+\.json$/.test(name))
      .sort().map(name => new URL(name, fixtureDir)),
    userState: new URL('3_user_state.json', fixtureDir),
  });
  const checkpoints = new DatabaseSync('.planning-checkpoints.sqlite');
  checkpoints.exec('PRAGMA busy_timeout = 5000');
  const server = createPlanningServer(source, checkpoints, { planner, legacyDb: !syllabusPath && db ? db : undefined });
  const port = Number(process.env.PORT ?? 3000);
  const bindAddress = process.env.PLANNER_BIND_ADDRESS || '127.0.0.1';
  server.listen(port, bindAddress, () => {
    console.log(`http://${bindAddress}:${(server.address() as { port: number }).port}/`);
    console.info('排程模型順序：' + planner.description);
  });
  server.on('close', () => { db?.close(); checkpoints.close(); });
}
