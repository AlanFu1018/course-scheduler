import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createPlanningServer } from '../../src/server.ts';
import { syllabusDbPlanningSource } from '../../src/syllabus-source.ts';

export const user_id = 'qa_115-A';
export const A = '115-1_CE3007-A', B = '115-1_CE3007-B', C = '115-1_CE3007-C';
export const scope = { from: '2026-09-07', to: '2026-09-20', course_keys: [] };
export const prefs = { familiarity: 4, difficulty: 3, target_grade: 85 };
export const slot = (weekday, start_time, end_time) => ({ weekday, start_time, end_time });

export async function release(t) {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-release-'));
  const sourcePath = join(dir, 'syllabus.sqlite3');
  const clock = { instant: '2026-09-07T07:00:00+08:00' };
  const env = { SYLLABUS_DB_PATH: sourcePath, TZ: 'Asia/Taipei' };
  for (const name of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'WINDIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const py = spawn('python', ['-B', '-X', 'utf8', fileURLToPath(new URL('release_service.py', import.meta.url))],
    { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(py, 'close');
  let stderr = '', server, sourceDb, db;
  py.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8000); });
  t.after(async () => {
    if (server?.listening) {
      const done = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await done;
    }
    sourceDb?.close();
    db?.close();
    py.kill();
    await closed;
    await rm(dir, { recursive: true, force: true });
  });
  const lines = createInterface({ input: py.stdout });
  const [port] = await Promise.race([once(lines, 'line', { signal: AbortSignal.timeout(15000) }),
    closed.then(() => { throw Error(stderr || 'Python exited before listening'); })]);
  const calls = [];
  const model = { model: 'offline-release', async generate(prompt) {
    const payload = JSON.parse(prompt.split('\n')[1]);
    calls.push(payload);
    await model.beforeReply?.(payload);
    if (payload.weeks) return { weeks: payload.weeks.map(({ from }, i) => ({ from,
      focus: i === 0 ? payload.courses.map(c => ({ course_key: c.course_key, topic: '封包交換' })) : [] })) };
    assert.ok(payload.batch_focus?.length);
    return { tasks: payload.batch_focus.flatMap(f => {
      const fresh = Boolean(payload.completed_tasks);
      const minutes = f.course_key !== A ? [30] : fresh ? [30, 30, 30] : [60, 30];
      return minutes.map((base_minutes, i) => ({
        focus_id: f.id, course_key: f.course_key, assessment_id: null, type: 'reading', phase: 'learn',
        title: (fresh ? '新版' : '閱讀') + f.course_key + '/' + i, chapters: ['Ch1'],
        priority: 1 - i / 10, deadline: f.course_key === A ? (fresh ? '2026-09-08' : i === 0 ? scope.from : scope.to) : scope.to,
        reason: '依據封包章節與目標成績', estimate: { base_minutes, difficulty_mult: 1, familiarity_mult: 1, speed_factor: 1 },
      }));
    }) };
  } };
  sourceDb = new DatabaseSync(sourcePath, { readOnly: true });
  db = new DatabaseSync(join(dir, 'plans.sqlite3'));
  const source = syllabusDbPlanningSource(sourceDb);
  const planner = { create: notify => ({ ...model, notify }) };
  server = createPlanningServer(source, db, { planner, now: () => new Date(clock.instant),
    syllabusService: new URL('http://127.0.0.1:' + port) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(path, method = 'GET', body, status = 200) {
    const response = await fetch(base + '/api/' + path, { method, signal: AbortSignal.timeout(15000),
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result).slice(0, 500));
    return result;
  }
  const get = path => request(path + (path.includes('?') ? '&' : '?') + new URLSearchParams({ user_id }));
  const post = (path, body = {}, status) => request(path, 'POST', { user_id, ...body }, status);
  const put = (path, body, status) => request('v1/' + path, 'PUT', { user_id, ...body }, status);
  async function edit(change, status) {
    const { state } = await get('v1/user-state');
    change(state);
    return put('user-state', { state }, status);
  }
  async function init() {
    return put('planner-user-state', { settings: {} });
  }
  async function settings() {
    return edit(({ user }) => {
      user.semesters = { '115-1': { start_date: scope.from, end_date: null } };
      Object.assign(user.availability[0], { session_minutes: 30, break_minutes: 0,
        weekly_slots: Array.from({ length: 7 }, (_, i) => slot(i + 1, '19:00', '21:00')) });
    });
  }
  async function review(serial_no, change = () => {}) {
    const course = await get('v1/user-courses?semester=1151&serial_no=' + serial_no);
    change(course);
    return (await put('user-courses', { course, semester: '1151', serial_no, study_preferences: prefs })).course;
  }
  async function onboard() {
    await init();
    await settings();
    for (const serial of ['52015', '52016', '52017']) await review(serial);
  }
  return { base, sourcePath, sourceDb, source, db, env, clock, calls, model, get, post, put, request, edit, init, settings, review, onboard };
}

