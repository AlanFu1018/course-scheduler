import type { Course, UserCourse } from './data.ts';
import { shiftDate } from './availability.ts';

export function assessmentDeadline(item: Course['assessments'][number]) {
  return item.type === 'exam' ? shiftDate(item.date.value, -1) : item.date.value;
}

// Prune only after projecting the allowed fields. Preserve meaningful zero and false values.
function compact(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(compact).filter(item => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).map(([key, item]) => [key, compact(item)] as const)
      .filter(([, item]) => item !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value == null || (typeof value === 'string' && !value.trim()) ? undefined : value;
}

export function promptCourse(course: Course, from: string, to: string, taskBatch: boolean) {
  return compact({
    course_key: course.course_key, start_date: course.start_date, end_date: course.end_date,
    course: { name: course.course.name, textbook: {
      chapters: course.course.textbook.chapters.map(({ id, title }) => ({ id, title })),
    } },
    grading: course.grading.map(({ category, weight }) => ({ category, weight: weight.value })),
    assessments: course.assessments.map(item => ({
      id: item.id, type: item.type, title: item.title, date: item.date.value, weight: item.weight?.value,
      scope: item.scope.value, latest_task_deadline: taskBatch ? assessmentDeadline(item) : undefined,
    })),
    weekly_schedule: course.weekly_schedule.filter(w => w.date_range[0] <= to && w.date_range[1] >= from)
      .map(({ week, date_range, topics, chapters }) => ({ week, date_range, topics, chapters })),
  });
}

export function promptState(state: UserCourse) {
  const speed = ({ factor, samples }: UserCourse['speed']['default']) => ({ factor, samples });
  return compact({
    course_key: state.course_key, target_grade: state.target_grade, familiarity: state.familiarity, difficulty: state.difficulty,
    speed: { default: speed(state.speed.default),
      by_task_type: Object.fromEntries(Object.entries(state.speed.by_task_type).map(([type, value]) => [type, speed(value)])) },
    chapter_mastery: Object.fromEntries(Object.entries(state.chapter_mastery).map(([id, { level, need_review }]) =>
      [id, { level, need_review }])),
  });
}
