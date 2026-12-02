import type { DatabaseSync } from 'node:sqlite';
import { check, classSchedule, supportedVersion, validateCourses, validateUser } from './data.ts';
import type { ClassSchedule, Course, DataWarnings, PlanningSource, SourceUserCourse, User, UserCourse } from './data.ts';

const recheck = '請在課綱覆核頁重新儲存課程，或執行 python syllabus_extracting/personal_course.py --recheck';

export function syllabusDbPlanningSource(database: DatabaseSync | (() => DatabaseSync)): PlanningSource {
  const connection = typeof database === 'function' ? database : () => database;
  return {
    label: '課綱資料庫',
    courseState(userId, courseKey) {
      const row = connection().prepare('SELECT data_json FROM user_course_states WHERE user_id=? AND course_key=?').get(userId, courseKey);
      return row && JSON.parse(String(row.data_json)) as SourceUserCourse;
    },
    async load(userId, merge) {
      // One SQLite snapshot, including users with no courses yet.
      const rows = connection().prepare(`SELECT u.data_json AS user, c.course_key, c.data_json AS course, s.data_json AS state
        FROM users u LEFT JOIN courses c ON c.user_id = u.user_id
        LEFT JOIN user_course_states s ON s.user_id = c.user_id AND s.course_key = c.course_key
        WHERE u.user_id = ? ORDER BY c.course_key`).all(userId);
      check(rows.length, `找不到使用者：${userId}`);
      const user: User = JSON.parse(String(rows[0].user));
      validateUser(user, userId);
      const courses: Course[] = [], user_courses: UserCourse[] = [];
      const skipped_class_schedules: ClassSchedule[] = [];
      const data_warnings: DataWarnings = { skipped_courses: [], excluded_assessments: [] };
      for (const row of rows) {
        if (row.course_key === null) continue;
        const course_key = String(row.course_key);
        let name = course_key;
        let course: Course | undefined;
        let state: SourceUserCourse | null = null;
        let reasons: string[];
        try {
          const stored = JSON.parse(String(row.course)) as Course;
          check(stored.course_key === course_key && stored.user_id === userId && supportedVersion(stored.schema_version),
            '課程識別、使用者或版本不符');
          course = stored;
          name = course.course?.name || course_key;
          if (row.state !== null) {
            try { state = JSON.parse(String(row.state)); }
            catch { /* An unreadable preference row supplies no usable settings. */ }
          }
          const readiness = course.readiness;
          check(typeof readiness?.plannable === 'boolean', recheck);
          if (readiness.plannable) {
            check(state && state.course_key === course_key, '缺少相符的個人課程學習設定');
            const [merged] = validateCourses([course], [state], userId, merge, data_warnings);
            const syllabus = course.source?.sources?.find(s => s.role === 'syllabus');
            courses.push(syllabus ? { ...course, source: { ...course.source, syllabus_url: syllabus.url,
              type: syllabus.type, raw_text_hash: syllabus.raw_text_hash } } : course);
            user_courses.push(merged);
            continue;
          }
          check(Array.isArray(readiness.missing) &&
            readiness.missing.every(item => typeof item?.message === 'string' && item.message.trim()), recheck);
          reasons = readiness.missing.map(item => item.message);
        } catch (error) {
          reasons = [(error as Error).message];
        }
        data_warnings.skipped_courses.push({ course_key, name, reasons: reasons.map(reason => name + '：' + reason) });
        if (course && state?.active !== false) {
          try { skipped_class_schedules.push(classSchedule(course)); }
          catch { /* Without a valid period and sessions this class cannot reserve time. */ }
        }
      }
      return { user, courses, user_courses, calendar_events: [], skipped_class_schedules, data_warnings };
    },
  };
}
