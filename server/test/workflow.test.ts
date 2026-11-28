import assert from 'node:assert/strict';
import test from 'node:test';
import { deadlineState, distanceMeters, priorityScore, transitionProblem, transitions } from '../src/workflow.ts';

test('статус нельзя пропустить, отклонение требует подтверждения и причины', () => {
  const report = { status: 'PENDING', inspectorId: null } as const;
  assert(transitionProblem(report, { status: 'COMPLETED', confirmed: true }, 'inspector'));
  assert(transitionProblem(report, { status: 'REJECTED', note: 'Нет дефекта' }, 'inspector'));
  assert(transitionProblem(report, { status: 'REJECTED', confirmed: true }, 'inspector'));
  assert.equal(transitionProblem(report, { status: 'REJECTED', confirmed: true, note: 'Нет дефекта' }, 'inspector'), null);
  assert.deepEqual(transitions.COMPLETED, []);
});

test('наряд требует результата осмотра и будущего срока', () => {
  const now = new Date('2026-11-28T10:00:00Z');
  const report = { status: 'ACCEPTED', inspectorId: 'owner' } as const;
  const input = {
    status: 'IN_PROGRESS', severity: 3, area: 0.4, note: 'Глубокая выбоина',
    deadline: new Date('2026-11-29T10:00:00Z'), instruction: 'Восстановить покрытие',
  } as const;
  assert.equal(transitionProblem(report, input, 'owner', now), null);
  assert(transitionProblem(report, { ...input, deadline: now }, 'owner', now));
  assert(transitionProblem(report, { ...input, area: 0 }, 'owner', now));
  assert(transitionProblem(report, input, 'other', now));
  assert.equal(priorityScore(2, 3), 8);
});

test('приёмка требует фото результата и учитывает просрочку', () => {
  const now = new Date('2026-11-28T10:00:00Z');
  const report = { status: 'IN_PROGRESS', inspectorId: 'owner' } as const;
  assert(transitionProblem(report, { status: 'REVIEW', note: 'Работы проведены' }, 'owner', now));
  assert.equal(transitionProblem(report, { status: 'REVIEW', note: 'Работы проведены', photo: {} }, 'owner', now), null);
  assert.equal(deadlineState({ deadline: now, completedAt: null }, now), 'DUE_SOON');
  const deadline = new Date(now.getTime() - 1);
  assert.equal(deadlineState({ deadline, completedAt: null }, now), 'OVERDUE');
  assert.equal(deadlineState({ deadline, completedAt: now }, now), 'LATE');
  assert.equal(deadlineState({ deadline, completedAt: deadline }, now), 'DONE');
});

test('ближайшая заявка определяется по расстоянию, включая переход через 180°', () => {
  assert.equal(distanceMeters(56.1, 40.4, 56.1, 40.4), 0);
  assert(Math.abs(distanceMeters(0, 179.9998, 0, -179.9998) - 44.5) < 1);
});
