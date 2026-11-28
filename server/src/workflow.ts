import type { Status } from '@prisma/client';

export const transitions: Record<Status, Status[]> = {
  PENDING: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: ['IN_PROGRESS'],
  IN_PROGRESS: ['REVIEW'],
  REVIEW: ['COMPLETED', 'IN_PROGRESS'],
  COMPLETED: [],
  REJECTED: [],
};

export function priorityScore(weight: number, severity: number) {
  return weight + severity * 2;
}

export function deadlineState(task: { deadline: Date; completedAt: Date | null } | null, now = new Date()) {
  if (!task) return null;
  const remaining = task.deadline.getTime() - (task.completedAt ?? now).getTime();
  if (task.completedAt) return remaining < 0 ? 'LATE' : 'DONE';
  if (remaining < 0) return 'OVERDUE';
  return remaining <= 86_400_000 ? 'DUE_SOON' : 'ON_TIME';
}

export function distanceMeters(lat: number, lon: number, otherLat: number, otherLon: number) {
  const rad = Math.PI / 180;
  const latitude = (otherLat - lat) * rad;
  const longitude = (otherLon - lon) * rad;
  const h = Math.sin(latitude / 2) ** 2
    + Math.cos(lat * rad) * Math.cos(otherLat * rad) * Math.sin(longitude / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

export function transitionProblem(
  defect: { status: Status; inspectorId: string | null },
  input: {
    status: Status;
    confirmed?: boolean;
    note?: string;
    severity?: number;
    area?: number;
    instruction?: string;
    deadline?: Date;
    photo?: unknown;
  },
  inspectorId: string,
  now = new Date(),
) {
  if (!transitions[defect.status].includes(input.status)) return 'Этот переход недоступен.';
  if (defect.inspectorId && defect.inspectorId !== inspectorId) return 'Заявка закреплена за другим инспектором.';
  if (['REJECTED', 'COMPLETED'].includes(input.status) && !input.confirmed) {
    return 'Подтвердите действие.';
  }
  if (['REJECTED', 'REVIEW'].includes(input.status) && !input.note) return 'Укажите причину или результат.';
  if (defect.status === 'REVIEW' && input.status === 'IN_PROGRESS' && !input.note) {
    return 'Укажите, что нужно исправить.';
  }
  if (defect.status === 'ACCEPTED' && input.status === 'IN_PROGRESS') {
    if (!input.severity || !input.area || !input.note) return 'Укажите размеры, степень повреждения и результат осмотра.';
    if (!input.instruction || !input.deadline || input.deadline <= now) return 'Укажите задание и будущий срок работ.';
  }
  if (input.status === 'REVIEW' && !input.photo) return 'Приложите фото результата.';
  return null;
}
