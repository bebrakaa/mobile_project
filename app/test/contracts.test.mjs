import assert from 'node:assert/strict';
import test from 'node:test';
import { emptySchema, mapSchema, reportDetailSchema, sessionSchema, statsSchema } from '../src/contracts.ts';

test('авторизация требует поддерживаемую роль и непустой токен', () => {
  const user = { id: 'one', name: 'Житель', email: 'resident@example.test', role: 'RESIDENT' };
  assert.equal(sessionSchema.safeParse({ token: 'signed-token', user }).success, true);
  assert.equal(sessionSchema.safeParse({ token: '', user }).success, false);
  assert.equal(sessionSchema.safeParse({ token: 'signed-token', user: { ...user, role: 'ADMIN' } }).success, true);
  assert.equal(sessionSchema.safeParse({ token: 'signed-token', user: { ...user, role: 'SUPERUSER' } }).success, false);
});

test('карточка принимает nullable-поля, отклоняет неизвестный статус и плохие координаты', () => {
  const row = {
    id: 19, status: 'PENDING', type: { label: 'Яма' }, latitude: 56.15, longitude: 40.4,
    version: 1, address: 'Тестовый адрес', createdAt: '2026-11-28T10:00:00.000Z', priority: null,
    deadlineState: null, task: null, description: 'Дефект у дороги', severity: null, area: null,
    inspectionNote: null, inspector: null, photos: [], history: [], rating: null,
  };
  assert.deepEqual(reportDetailSchema.parse(row), row);
  assert.equal(reportDetailSchema.safeParse({ ...row, status: 'REMOVED' }).success, false);
  assert.equal(mapSchema.safeParse([{ ...row, longitude: 400 }]).success, false);
});

test('пустой ответ и сводка имеют отдельные контракты', () => {
  assert.equal(emptySchema.safeParse(undefined).success, true);
  assert.equal(emptySchema.safeParse({}).success, false);
  assert.equal(statsSchema.safeParse({ counts: { COMPLETED: 3 }, overdue: 0, districts: [] }).success, true);
  assert.equal(statsSchema.safeParse({ counts: { COMPLETED: '3' }, overdue: 0, districts: [] }).success, false);
});
