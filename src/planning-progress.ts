const stages = [
  { key: 'input', label: '讀取課程資料' },
  { key: 'outline', label: '分析每週學習目標' },
  { key: 'tasks', label: '安排讀書任務' },
  { key: 'schedule', label: '排入可讀時段' },
  { key: 'done', label: '完成' },
] as const;

type Stage = typeof stages[number]['key'];
type Batch = { current: number; total: number };
export type StageUpdate = { stage: Stage; batch?: Batch } | { detail: string };

export function planningProgress(generateTasks: boolean, started_at: string) {
  const steps = stages.filter(({ key }) => generateTasks || (key !== 'outline' && key !== 'tasks'));
  let stage: Stage = 'input', batch: Batch | null = null, detail: string | null = null;
  return {
    update(event: StageUpdate) {
      if ('stage' in event) {
        stage = event.stage;
        batch = event.batch ?? null;
        detail = null;
      } else detail = event.detail;
    },
    snapshot() {
      const index = steps.findIndex(step => step.key === stage);
      return { stage, stages: steps, index, batch, detail, started_at, message: stage === 'done' ? null : steps[index].label };
    },
  };
}
