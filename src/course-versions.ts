import { createHash } from 'node:crypto';
import { shiftDate, type Scope } from './availability.ts';
import type { PlanningInput } from './data.ts';
import type { Task } from './planner.ts';

type TaskBasis = { active: boolean; target_grade: number; assessments_hash: string };
type CourseVersion = TaskBasis & {
  updated_at: string | null; dates_hash: string; end_date: string;
  assessment_dates: Record<string, string>;
  // When placement alone cannot apply a change, retain what the tasks were based on.
  task_basis?: TaskBasis;
};
export type CourseVersions = Record<string, CourseVersion>;
type ChangeKind = 'dates_only' | 'content_changed' | 'reactivated' | 'deactivated' | 'source_updated';
export type CourseChange = { code: 'course_updated'; course_key: string; kind: ChangeKind };

function hash(value: unknown) {
  const json = JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  return createHash('sha256').update(json).digest('hex');
}

export function courseVersions(input: PlanningInput, scope: Scope, previous?: CourseVersions): CourseVersions {
  const states = new Map(input.user_courses.map(state => [state.course_key, state]));
  const versions: CourseVersions = Object.create(null);
  for (const course of input.courses) {
    const key = course.course_key, state = states.get(key);
    if (!state || (scope.course_keys.length ? !scope.course_keys.includes(key)
      : !Object.hasOwn(previous ?? {}, key) && (course.end_date < scope.from || course.start_date > scope.to))) continue;
    const assessments = [...course.assessments].sort((a, b) => a.id.localeCompare(b.id));
    const assessment_dates = Object.fromEntries(assessments.map(a => [a.id, a.date.value]));
    versions[key] = {
      active: state.active, target_grade: state.target_grade, updated_at: course.updated_at ?? null,
      assessments_hash: hash(assessments.map(({ date, ...content }) => content)),
      dates_hash: hash([course.start_date, course.end_date, course.course.sessions,
        course.weekly_schedule.map(w => w.date_range), assessment_dates]),
      end_date: course.end_date, assessment_dates,
    };
  }
  return { ...versions };
}

export function courseChanges(before: CourseVersions | undefined, current: CourseVersions): CourseChange[] {
  if (!before) return []; // Pre-fingerprint plans acquire a baseline on their next adjustment.
  const reasons: CourseChange[] = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(current)])) {
    const old = Object.hasOwn(before, key) ? before[key] : undefined;
    const basis = old?.task_basis ?? old;
    const next = Object.hasOwn(current, key) ? current[key] : undefined;
    let kind: ChangeKind;
    if (!next?.active) {
      if (!old?.active) continue;
      kind = 'deactivated';
    } else if (basis?.active === false) kind = 'reactivated';
    else if (!basis || basis.assessments_hash !== next.assessments_hash || basis.target_grade !== next.target_grade) kind = 'content_changed';
    else if (old?.dates_hash !== next.dates_hash) kind = 'dates_only';
    else if (old.updated_at !== next.updated_at) kind = 'source_updated';
    else continue;
    reasons.push({ code: 'course_updated', course_key: key, kind });
  }
  return reasons;
}

export function needsRegeneration(change: CourseChange) {
  return change.kind === 'content_changed' || change.kind === 'reactivated';
}

export function placementVersions(current: CourseVersions, before: CourseVersions | undefined, changes: CourseChange[]) {
  for (const change of changes.filter(needsRegeneration)) {
    const old = before?.[change.course_key];
    const { active, target_grade, assessments_hash } = old?.task_basis ?? old ??
      { active: true, target_grade: current[change.course_key].target_grade, assessments_hash: '' };
    current[change.course_key].task_basis = { active, target_grade, assessments_hash };
  }
  return current;
}

export function adjustedDeadline(task: Task, old: CourseVersion, next: CourseVersion, exam: boolean) {
  const limit = (version: CourseVersion) => {
    const date = task.assessment_id && version.assessment_dates[task.assessment_id];
    if (!date) return version.end_date;
    const due = exam && task.source !== 'auto_review' ? shiftDate(date, -1) : date;
    return due < version.end_date ? due : version.end_date;
  };
  const newLimit = limit(next);
  if (task.deadline > newLimit || (task.source !== 'auto_review' && task.deadline === limit(old))) return newLimit;
  return task.deadline;
}
