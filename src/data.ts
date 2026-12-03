import { readFile } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { RequestError } from './errors.ts';

export function parsePlanningJson(text: string, jsonc = false): unknown {
  text = text.replace(/^\uFEFF/, '');
  if (jsonc) {
    // Match strings first so comment markers and commas inside them are preserved.
    text = text.replace(/"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      token => token.startsWith('/') ? token.replace(/[^\r\n]/g, ' ') : token);
    text = text.replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[}\]])/g,
      token => token === ',' ? '' : token);
  }
  return JSON.parse(text);
}

export async function readPlanningFile(filePath: string | URL): Promise<unknown> {
  try {
    const path = filePath instanceof URL ? filePath.pathname : filePath;
    return parsePlanningJson(await readFile(filePath, 'utf8'), /\.jsonc$/i.test(path));
  } catch (error) {
    throw new Error(`無法讀取 ${filePath}：${(error as Error).message}`, { cause: error });
  }
}

export type Slot = { start_time: string; end_time: string };
type WeeklySlot = Slot & { weekday: number };
type Availability = {
  valid_from: string | null; valid_to: string | null; weekly_slots: WeeklySlot[];
  daily_max_minutes: number; session_minutes: number; break_minutes: number; exam_buffer_days: number;
};
export type User = {
  schema_version: string; user_id: string; timezone: string; availability: Availability[];
  semesters?: Record<string, { start_date: string; end_date: string | null }>;
  date_overrides: { date: string; slots: Slot[] }[];
  calendar_sources: { source_id: string; treat_as: string }[];
};
type Assessment = {
  id: string; type: string; title?: string; weight?: { value: number | null };
  date: { value: string; week: number }; scope: { value: string[] };
};
export type Course = {
  updated_at?: string;
  schema_version: string; user_id: string; course_key: string; start_date: string; end_date: string;
  readiness?: { plannable: boolean; missing: { field: string; message: string }[]; checked_at: string };
  source?: { analysis_id?: string | null; syllabus_url?: string | null; type?: string; raw_text_hash?: string | null;
    sources?: { type: string; role: string; url: string; fetched_at: string; raw_text_hash: string }[] };
  course: { name?: string; instructor?: string | null; sessions: (WeeklySlot & { room?: string | null })[];
    textbook: { chapters: { id: string; title?: string }[] } };
  assessments: Assessment[];
  grading: { category?: string; weight: { value: number } }[];
  weekly_schedule: { week?: number; date_range: [string, string]; topics?: string[]; chapters: string[] }[];
};
type Speed = { factor: number; samples: number };
export type UserCourse = {
  schema_version: string; user_id: string; course_key: string; active: boolean;
  familiarity: number; difficulty: number; target_grade: number;
  speed: { default: Speed; by_task_type: Record<string, Speed> };
  chapter_mastery: Record<string, { level: number; need_review: boolean }>;
};
export type LearningState = Pick<UserCourse, 'speed' | 'chapter_mastery'>;
export type SourceUserCourse = Omit<UserCourse, keyof LearningState> & Partial<LearningState>;
type MergeCourse = (state: SourceUserCourse) => UserCourse;
export function mergeUserCourse(state: SourceUserCourse, learning: Partial<LearningState> = state): UserCourse {
  return { ...state, speed: learning.speed ?? { default: { factor: 1, samples: 0 }, by_task_type: {} },
    chapter_mastery: learning.chapter_mastery ?? {} };
}
export type CalendarEvent = {
  user_id: string; source_id: string; start_at: string; end_at: string; all_day: boolean | number;
};
export type DataWarnings = {
  skipped_courses: { course_key: string; name: string; reasons: string[] }[];
  excluded_assessments: { course_key: string; assessment_id: string; reason: string }[];
  // Older saved plans may contain assessment week corrections.
  adjusted_fields?: { course_key: string; assessment_id: string; field: 'date.week'; reason: string }[];
  ignored_mastery?: { course_key: string; chapter_id: string; reason: string }[];
};
export type ClassSchedule = { start_date: string; end_date: string; sessions: WeeklySlot[] };
export type PlanningInput = {
  user: User; courses: Course[]; user_courses: UserCourse[]; calendar_events: CalendarEvent[];
  skipped_class_schedules?: ClassSchedule[];
  data_warnings?: DataWarnings;
};
export interface PlanningSource {
  readonly label?: string;
  load(userId: string, merge?: MergeCourse): Promise<PlanningInput>;
  courseState(userId: string, courseKey: string): SourceUserCourse | undefined | Promise<SourceUserCourse | undefined>;
}
type FilePath = string | URL;

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RequestError(message);
}

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

export function timeMinutes(value: unknown): number {
  if (value === '24:00') return 1440;
  check(typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value), `無效時間：${value}`);
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function validateSlots(slots: Slot[], weekly = false) {
  check(Array.isArray(slots), '缺少時段清單');
  for (const slot of slots) {
    check(timeMinutes(slot.start_time) < timeMinutes(slot.end_time), '時段結束須晚於開始');
    if (weekly) check([1, 2, 3, 4, 5, 6, 7].includes((slot as WeeklySlot).weekday), '無效 weekday');
  }
}

export const supportedVersion = (version: string) => version === '1.5' || version === '2.0';

export function classSchedule(course: Course): ClassSchedule {
  const { start_date, end_date } = course;
  check(isDate(start_date) && isDate(end_date) && start_date <= end_date, '課程日期範圍錯誤');
  const sessions = course.course?.sessions;
  validateSlots(sessions, true);
  return { start_date, end_date, sessions };
}

export function courseWeek(startDate: string, date: string) {
  const start = new Date(startDate + 'T00:00:00Z');
  const offset = (start.getUTCDay() + 6) % 7;
  const elapsedDays = (Date.parse(date) - start.getTime()) / 86400000;
  return Math.floor((elapsedDays + offset) / 7) + 1;
}

export function validateUser(user: User, userId: string) {
  check(user?.user_id === userId && supportedVersion(user.schema_version), `找不到使用者或格式不符：${userId}`);
  check(typeof user.timezone === 'string' && user.timezone.length > 0, '缺少使用者時區');
  new Intl.DateTimeFormat('en', { timeZone: user.timezone });
  check(Array.isArray(user.availability) && Array.isArray(user.date_overrides)
    && Array.isArray(user.calendar_sources), '使用者設定格式不符');
  for (const rule of user.availability) {
    check((rule.valid_from === null || isDate(rule.valid_from)) && (rule.valid_to === null || isDate(rule.valid_to))
      && (!rule.valid_from || !rule.valid_to || rule.valid_from <= rule.valid_to), '可用日期範圍錯誤');
    check([rule.daily_max_minutes, rule.session_minutes].every(n => Number.isInteger(n) && n > 0)
      && [rule.break_minutes, rule.exam_buffer_days].every(n => Number.isInteger(n) && n >= 0), '可用時間限制錯誤');
    validateSlots(rule.weekly_slots, true);
  }
  for (const override of user.date_overrides) {
    check(isDate(override.date), '單日覆寫日期錯誤');
    validateSlots(override.slots);
  }
}

export function validateCourses(courses: Course[], user_courses: SourceUserCourse[], userId: string,
  merge: MergeCourse = mergeUserCourse, warnings: DataWarnings = { skipped_courses: [], excluded_assessments: [] }): UserCourse[] {
  check(Array.isArray(courses) && Array.isArray(user_courses), '規劃輸入清單格式不符');
  const courseKeys = new Set(courses.map(course => course.course_key));
  check(courseKeys.size === courses.length, '課程識別碼重複');
  for (const course of courses) {
    check(course.user_id === userId && supportedVersion(course.schema_version), '課程使用者或版本不符');
    classSchedule(course);
    check(Array.isArray(course.grading) && course.grading.every(item => Number.isFinite(item.weight?.value)
      && item.weight.value >= 0 && item.weight.value <= 100), '課程配分格式錯誤');
    const total = course.grading.reduce((sum, item) => sum + item.weight.value, 0);
    // Allow for floating-point addition at the inclusive 0.01 boundary.
    const roundoff = Number.EPSILON * 100 * course.grading.length;
    check(Math.abs(total - 100) <= 0.01 + roundoff, '課程配分總和必須為 100');
    check(Array.isArray(course.course.textbook?.chapters) && Array.isArray(course.assessments)
      && Array.isArray(course.weekly_schedule), '課程清單格式不符');
    const chapters = new Set(course.course.textbook.chapters.map(chapter => chapter.id));
    const assessmentIds = new Set<string>();
    for (const assessment of course.assessments) {
      check(typeof assessment.id === 'string' && !assessmentIds.has(assessment.id), '評量識別碼無效或重複');
      assessmentIds.add(assessment.id);
      if (course.schema_version === '2.0') {
        const weight = assessment.weight?.value;
        check(typeof weight === 'number' && Number.isFinite(weight) && weight >= 0 && weight <= 100, '評量配分無效');
      }
      check(isDate(assessment.date?.value) && assessment.date.value >= course.start_date
        && assessment.date.value <= course.end_date && Array.isArray(assessment.scope?.value)
        && assessment.scope.value.every(chapter => chapters.has(chapter)),
      '評量日期或章節無效');
      check(assessment.date.week === courseWeek(course.start_date, assessment.date.value), '評量週次與日期不一致');
    }
    for (const week of course.weekly_schedule) {
      check(Array.isArray(week.date_range) && week.date_range.length === 2 && week.date_range.every(isDate)
        && week.date_range[0] <= week.date_range[1] && Array.isArray(week.chapters)
        && week.chapters.every(chapter => chapters.has(chapter)), '每週進度的日期或章節無效');
    }
  }
  const stateKeys = new Set<string>();
  return user_courses.map(state => {
    check(state.user_id === userId && supportedVersion(state.schema_version) && courseKeys.has(state.course_key)
      && !stateKeys.has(state.course_key) && typeof state.active === 'boolean', '個人課程狀態的課程、使用者或版本不符');
    stateKeys.add(state.course_key);
    const course = courses.find(course => course.course_key === state.course_key)!;
    const chapters = new Set(course.course.textbook.chapters.map(chapter => chapter.id));
    const merged = merge(state);
    const chapter_mastery = { ...merged.chapter_mastery };
    for (const id of Object.keys(chapter_mastery)) {
      if (chapters.has(id)) continue;
      delete chapter_mastery[id];
      (warnings.ignored_mastery ??= []).push({ course_key: course.course_key, chapter_id: id,
        reason: `${course.course.name || course.course_key}：章節 ${id} 已不在課程中，已略過該章節的掌握度紀錄` });
    }
    return { ...merged, chapter_mastery };
  });
}

export function validate(input: Omit<PlanningInput, 'user_courses'> & { user_courses: SourceUserCourse[] },
  userId: string, merge?: MergeCourse): PlanningInput {
  const { user, courses, user_courses, calendar_events } = input;
  validateUser(user, userId);
  const warnings: DataWarnings = input.data_warnings ?? { skipped_courses: [], excluded_assessments: [] };
  const states = validateCourses(courses, user_courses, userId, merge, warnings);
  check(Array.isArray(calendar_events), '規劃輸入清單格式不符');
  for (const event of calendar_events) {
    check(event.user_id === userId && Date.parse(event.start_at) < Date.parse(event.end_at), '行事曆事件的使用者或時間不符');
  }
  return { ...input, user_courses: states, ...(warnings.ignored_mastery && { data_warnings: warnings }) };
}

export function filePlanningSource(paths: {
  courses: FilePath[]; userState: FilePath; calendarEvents?: FilePath;
}): PlanningSource {
  const readState = () => readPlanningFile(paths.userState) as Promise<{ user: User; user_courses: SourceUserCourse[] }>;
  return {
    label: '測試檔案',
    async courseState(userId, courseKey) {
      return (await readState()).user_courses.find(state => state.user_id === userId && state.course_key === courseKey);
    },
    async load(userId, merge) {
      const [state, courses, calendar_events] = await Promise.all([
        readState(),
        Promise.all(paths.courses.map(readPlanningFile)) as Promise<Course[]>,
        paths.calendarEvents ? readPlanningFile(paths.calendarEvents) as Promise<CalendarEvent[]> : [],
      ]);
      return validate({ user: state.user, user_courses: state.user_courses, courses, calendar_events }, userId, merge);
    },
  };
}

export function sqlitePlanningSource(db: DatabaseSync): PlanningSource {
  return {
    label: '規劃資料庫',
    courseState(userId, courseKey) {
      const row = db.prepare('SELECT data FROM user_courses WHERE user_id = ? AND course_key = ?').get(userId, courseKey);
      return row && parsePlanningJson(String(row.data)) as SourceUserCourse;
    },
    async load(userId, merge) {
      const userRow = db.prepare('SELECT data FROM users WHERE user_id = ?').get(userId);
      check(userRow, `找不到使用者：${userId}`);
      const courseRows = db.prepare('SELECT data FROM courses WHERE user_id = ? ORDER BY course_key').all(userId);
      const states = db.prepare('SELECT data FROM user_courses WHERE user_id = ? ORDER BY course_key').all(userId);
      const events = db.prepare('SELECT * FROM calendar_events WHERE user_id = ? ORDER BY event_id').all(userId);
      return validate({
        user: parsePlanningJson(String(userRow.data)) as User,
        courses: courseRows.map(row => parsePlanningJson(String(row.data)) as Course),
        user_courses: states.map(row => parsePlanningJson(String(row.data)) as SourceUserCourse),
        calendar_events: events.map(event => ({ ...event, all_day: Boolean(event.all_day) })) as CalendarEvent[],
      }, userId, merge);
    },
  };
}
