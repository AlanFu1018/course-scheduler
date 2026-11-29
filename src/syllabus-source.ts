import type { DatabaseSync } from 'node:sqlite';
import { shiftDate } from './availability.ts';
import { check, isDate, supportedVersion, validate } from './data.ts';
import type { Course, DataWarnings, PlanningSource, User, UserCourse } from './data.ts';
import { weekStart } from './scheduler.ts';

type Weight = { value: number | null };
type Assessment = Omit<Course['assessments'][number], 'date'> & {
  title: string; weight: Weight; date?: { value?: string | null; week?: number | null } | null;
};
type PersonalCourse = Omit<Course, 'start_date' | 'end_date' | 'grading' | 'assessments' | 'weekly_schedule'> & {
  start_date: string | null; end_date: string | null;
  source: NonNullable<Course['source']>;
  grading: { category: string; weight: Weight }[];
  assessments: Assessment[];
  weekly_schedule: { week: number; date_range?: string[]; chapters: string[]; topics: string[] }[];
};

function inferWeights({ grading, assessments }: PersonalCourse): string[] {
  const reasons: string[] = [];
  for (const item of [...grading, ...assessments]) {
    const value = item.weight?.value;
    check(value === null || (Number.isFinite(value) && value >= 0 && value <= 100), '課程配分格式錯誤');
  }
  const missing = grading.filter(g => g.weight.value === null);
  if (!grading.length) reasons.push('缺少評分類別與配分');
  else if (missing.length) reasons.push('缺少評分類別配分：' + missing.map(g => g.category).join('、'));
  else if (Math.abs(grading.reduce((sum, g) => sum + g.weight.value!, 0) - 100) >= 1e-8) {
    reasons.push('評分類別配分總和須為 100%');
  }
  // Include undated assessments in the denominator: excluding one from the
  // schedule must not transfer its grade to its siblings.
  for (const type of new Set(assessments.filter(a => a.weight.value === null).map(a => a.type))) {
    const siblings = assessments.filter(a => a.type === type);
    const unspecified = siblings.filter(a => a.weight.value === null);
    const categories = grading.filter(g => g.category === type);
    const total = categories.length === 1 ? categories[0].weight.value : null;
    const assigned = siblings.reduce((sum, a) => sum + (a.weight.value ?? 0), 0);
    if (total === null || assigned > total + 1e-8) {
      if (unspecified.some(a => a.date?.value)) reasons.push(`無法分配「${type}」評量配分，請確認類別與各項占比`);
    } else {
      for (const a of unspecified) a.weight.value = Math.max(0, total - assigned) / unspecified.length;
    }
  }
  return reasons;
}

function readyCourse(course: PersonalCourse, state: UserCourse | null, warnings: DataWarnings): Course | null {
  const { course_key, start_date, end_date, grading, assessments, weekly_schedule } = course;
  const name = course.course.name || course_key;
  check(Array.isArray(grading) && Array.isArray(assessments) && Array.isArray(weekly_schedule), '課程清單格式不符');
  const reasons = inferWeights(course);
  if (!state) reasons.push('缺少個人課程學習設定');
  if (!start_date && !end_date) reasons.push('缺少課程開始與結束日期');
  else if (!start_date) reasons.push('缺少課程開始日期');
  else if (!end_date) reasons.push('缺少課程結束日期');
  const dated = assessments.filter(a => {
    check(a.date == null || (typeof a.date === 'object' && !Array.isArray(a.date)), '評量日期格式錯誤');
    if (a.date?.value != null && a.date.value !== '') return true;
    warnings.excluded_assessments.push({ course_key, assessment_id: a.id,
      reason: `${name}：${a.title || a.id}沒有日期，暫不安排這項評量` });
    return false;
  });
  if (!dated.length && !course.course.textbook.chapters.length &&
      !weekly_schedule.some(w => w.chapters.length || w.topics.some(topic => topic.trim()))) {
    reasons.push('缺少可規劃的教材章節、每週主題或有日期的評量');
  }
  if (reasons.length) {
    warnings.skipped_courses.push({ course_key, name, reasons: reasons.map(reason => name + '：' + reason) });
    return null;
  }
  check(isDate(start_date) && isDate(end_date), '課程日期範圍錯誤');
  const monday = weekStart(start_date);
  for (const week of weekly_schedule) {
    if (week.date_range == null || (Array.isArray(week.date_range) && !week.date_range.length)) {
      check(Number.isSafeInteger(week.week) && week.week >= 1, '每週進度的週次無效');
      const from = shiftDate(monday, (week.week - 1) * 7);
      week.date_range = [from, shiftDate(from, 6)];
    }
  }
  for (const a of dated) {
    if (a.date && a.date.week == null && isDate(a.date.value)) {
      a.date.week = 1 + Math.floor((Date.parse(a.date.value) - Date.parse(monday)) / (7 * 86400000));
    }
  }
  const syllabus = course.source.sources?.find(s => s.role === 'syllabus');
  const source = syllabus ? { ...course.source, syllabus_url: syllabus.url, type: syllabus.type,
    raw_text_hash: syllabus.raw_text_hash } : course.source;
  // validate() below checks the concrete dates, weeks, weights and references.
  return { ...course, source, assessments: dated } as Course;
}

// Ryan's personal 2.0 documents map directly: keep schema_version, stored course_key,
// source.analysis_id, timestamps, evidence/status, and all source.sources[] entries.
// The syllabus-role entry supplies the legacy syllabus_url/type/hash. sessions_raw
// is provenance; course.sessions contains the converted times. Keep topics even
// when chapters are empty. Only infer weights and dates in the in-memory copy.
// users.data_json is the user itself; user_course_states.data_json is one unchanged
// user_courses entry (preferences, speed and mastery). Null rule bounds are open.
// calendar_sources are settings; Ryan's DB has no calendar_events to load.
export function syllabusDbPlanningSource(db: DatabaseSync): PlanningSource {
  return {
    label: '課綱資料庫',
    async load(userId) {
      // One SQLite snapshot, including users with no courses yet.
      const rows = db.prepare(`SELECT u.data_json AS user, c.course_key, c.data_json AS course, s.data_json AS state
        FROM users u LEFT JOIN courses c ON c.user_id = u.user_id
        LEFT JOIN user_course_states s ON s.user_id = c.user_id AND s.course_key = c.course_key
        WHERE u.user_id = ? ORDER BY c.course_key`).all(userId);
      check(rows.length, `找不到使用者：${userId}`);
      const user: User = JSON.parse(String(rows[0].user));
      const courses: Course[] = [], user_courses: UserCourse[] = [];
      const data_warnings: DataWarnings = { skipped_courses: [], excluded_assessments: [] };
      for (const row of rows) {
        if (row.course_key === null) continue;
        const course: PersonalCourse = JSON.parse(String(row.course));
        const state: UserCourse | null = row.state === null ? null : JSON.parse(String(row.state));
        for (const doc of state ? [course, state] : [course]) {
          check(doc.course_key === row.course_key && doc.user_id === userId && supportedVersion(doc.schema_version),
            '課程識別、使用者或版本不符');
        }
        const ready = readyCourse(course, state, data_warnings);
        if (ready && state) {
          courses.push(ready);
          user_courses.push(state);
        }
      }
      return validate({ user, courses, user_courses, calendar_events: [], data_warnings }, userId);
    },
  };
}
