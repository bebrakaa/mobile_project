import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createApi } from '../src/api.ts';

async function setup(t: TestContext) {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Укажите TEST_DATABASE_URL отдельной тестовой базы с применёнными миграциями.');
  if (url === process.env.DATABASE_URL) throw new Error('Тестовая база должна отличаться от рабочей.');
  const db = new PrismaClient({ datasourceUrl: url });
  t.after(() => db.$disconnect());
  const testId = randomUUID();
  const type = await db.defectType.create({ data: { id: testId, label: 'Тестовое покрытие', weight: 2 } });
  const district = await db.district.create({ data: { id: testId, name: 'Тестовый район' } });
  const emails = ['resident', 'other', 'inspector', 'recipient'].map(name => `${name}-${testId}@example.test`);
  t.after(async () => {
    await db.defect.deleteMany({ where: { typeId: type.id } });
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.defectType.delete({ where: { id: type.id } });
    await db.district.delete({ where: { id: district.id } });
  });
  const password = 'road-Action-2026';
  await db.user.create({
    data: { email: emails[2], name: 'Инспектор', role: 'INSPECTOR', passwordHash: await bcrypt.hash(password, 12) },
  });
  const nextInspector = await db.user.create({
    data: { email: emails[3], name: 'Второй инспектор', role: 'INSPECTOR', passwordHash: await bcrypt.hash(password, 12) },
  });
  const server = createApi(db, randomUUID()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api`;
  function request(path: string, method = 'GET', token?: string, body?: unknown) {
    return fetch(base + path, {
      method, headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  async function register(email: string) {
    const response = await request('/auth/register', 'POST', undefined, { email, password, name: 'Житель', role: 'INSPECTOR' });
    assert.equal(response.status, 201);
    const account = await response.json();
    assert.equal(account.user.role, 'RESIDENT');
    return account.token as string;
  }
  const resident = await register(emails[0]);
  const other = await register(emails[1]);
  assert.equal((await request('/auth/login', 'POST', undefined, { email: emails[2], password: 'wrong' })).status, 401);
  const login = await request('/auth/login', 'POST', undefined, { email: emails[2], password });
  assert.equal(login.status, 200);
  const inspector = (await login.json()).token as string;
  const photo = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA2sAAAAASUVORK5CYII=';
  const input = {
    requestKey: randomUUID(), typeId: type.id, districtId: district.id, address: 'ул. Горького, 59',
    latitude: 56.12, longitude: 40.4, description: 'Выбоина возле остановки', photo,
  };
  return { db, request, resident, other, inspector, input, photo, password, emails, nextInspector, district };
}

async function submit({ request, resident, input }: Awaited<ReturnType<typeof setup>>) {
  const response = await request('/reports', 'POST', resident, input);
  assert.equal(response.status, 201);
  return response.json();
}

test('REST: повторная отправка и изоляция данных заявки', async t => {
  const { request, input, resident, other } = await setup(t);
  const attempts = await Promise.all(Array.from({ length: 2 }, () => request('/reports', 'POST', resident, input)));
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 201]);
  const [report, repeated] = await Promise.all(attempts.map(response => response.json()));
  assert.equal(report.id, repeated.id);
  const path = `/reports/${report.id}`;
  assert.equal((await request(`${path}/rating`, 'POST', resident, { score: 5 })).status, 422);
  assert.equal((await request(path, 'GET', other)).status, 404);
  assert.equal((await request(`${path}/photos/${report.photos[0].id}`, 'GET', other)).status, 404);
  assert.equal((await request(`${path}/photos/${report.photos[0].id}`, 'GET', resident)).status, 200);
  assert.equal((await request('/reports', 'POST', resident, { ...input, description: 'Иное описание дефекта' })).status, 409);
  const keyPath = `/reports/request/${input.requestKey}`;
  assert.deepEqual(await (await request(keyPath, 'GET', resident)).json(), { id: report.id });
  assert.equal((await request(keyPath, 'GET', other)).status, 404);

});

test('REST: полный цикл, конкурентное принятие и обратная связь', async t => {
  const fixture = await setup(t);
  const { request, resident, other, inspector, photo } = fixture;
  const report = await submit(fixture);
  const path = `/reports/${report.id}`;
  const update = (token: string, payload: object) => request(`${path}/status`, 'PATCH', token, payload);
  assert.equal((await update(resident, { status: 'ACCEPTED', version: 1 })).status, 403);
  const approvals = await Promise.all(Array.from({ length: 2 }, () => update(inspector, { status: 'ACCEPTED', version: 1 })));
  assert.deepEqual(approvals.map(response => response.status).sort(), [200, 409]);
  assert.equal((await update(inspector, { status: 'IN_PROGRESS', version: 2 })).status, 422);
  assert.equal((await update(inspector, {
    status: 'IN_PROGRESS', version: 2, severity: 3, area: 0.4, note: 'Зафиксирован дефект',
    deadline: new Date(Date.now() + 86_400_000).toISOString(), instruction: 'Заделать выбоину',
  })).status, 200);
  assert.equal((await update(inspector, { status: 'REVIEW', version: 3, note: 'Дефект устранён', photo })).status, 200);
  assert.equal((await update(inspector, { status: 'COMPLETED', version: 4 })).status, 422);
  assert.equal((await update(inspector, { status: 'COMPLETED', version: 4, confirmed: true })).status, 200);
  const result = await (await request(path, 'GET', resident)).json();
  assert.deepEqual(result.history.map((entry: { status: string }) => entry.status), ['COMPLETED', 'REVIEW', 'IN_PROGRESS', 'ACCEPTED', 'PENDING']);
  assert.equal(result.photos.length, 2);
  assert.equal(result.task.instruction, undefined);
  assert.equal(result.deadlineState, 'DONE');
  const feedback = { score: 4, comment: 'Покрытие восстановили' };
  assert.equal((await request(`${path}/rating`, 'POST', other, feedback)).status, 404);
  assert.equal((await request(`${path}/rating`, 'POST', inspector, feedback)).status, 403);
  assert.equal((await request(`${path}/rating`, 'POST', resident, { score: 6 })).status, 400);
  const ratings = await Promise.all(Array.from({ length: 2 }, () => request(`${path}/rating`, 'POST', resident, feedback)));
  assert.deepEqual(ratings.map(response => response.status), [200, 200]);
  assert.equal((await request(`${path}/rating`, 'POST', resident, { score: 1 })).status, 409);
  assert.equal((await (await request(path, 'GET', inspector)).json()).rating.score, 4);
  const updates = await (await request('/updates', 'GET', resident)).json();
  assert.equal(updates.unread, 4);
  assert.deepEqual(updates.items.map((entry: { status: string }) => entry.status), ['COMPLETED', 'REVIEW', 'IN_PROGRESS', 'ACCEPTED']);
  const read = `/updates/${updates.items[0].id}/read`;
  assert.equal((await request(read, 'PATCH', other)).status, 404);
  assert.equal((await request(read, 'PATCH', resident)).status, 204);
  assert.equal((await request(read, 'PATCH', resident)).status, 204);
  assert.equal((await (await request('/updates', 'GET', resident)).json()).unread, 3);
});

test('REST: передача ответственному и аналитика по району и периоду', async t => {
  const fixture = await setup(t);
  const { db, request, resident, inspector, nextInspector, district, emails, password, input } = fixture;
  const report = await submit(fixture);
  await db.defect.update({ where: { id: report.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
  const newReport = await (await request('/reports', 'POST', resident, { ...input, requestKey: randomUUID() })).json();
  const handoff = `/reports/${newReport.id}`;
  assert.equal((await request(`${handoff}/status`, 'PATCH', inspector, { status: 'ACCEPTED', version: 1 })).status, 200);
  const assignment = { inspectorId: nextInspector.id, version: 2 };
  assert.equal((await request(`${handoff}/inspector`, 'PATCH', resident, assignment)).status, 403);
  assert.equal((await request(`${handoff}/inspector`, 'PATCH', inspector, { ...assignment, version: 1 })).status, 409);
  const transferred = await request(`${handoff}/inspector`, 'PATCH', inspector, assignment);
  assert.equal(transferred.status, 200);
  assert.equal((await transferred.json()).inspector.id, nextInspector.id);
  assert.equal((await request(`${handoff}/inspector`, 'PATCH', inspector, { ...assignment, version: 3 })).status, 403);
  const nextSession = await (await request('/auth/login', 'POST', undefined, { email: emails[3], password })).json();
  const assigned = await (await request('/reports?scope=mine', 'GET', nextSession.token)).json();
  assert.deepEqual(assigned.items.map((item: { id: number }) => item.id), [newReport.id]);
  assert.equal((await request('/reports?scope=mine', 'GET', resident)).status, 403);
  const stats = `/stats?district=${district.id}`;
  assert.equal((await request(stats, 'GET', resident)).status, 403);
  const dashboard = await (await request(stats, 'GET', inspector)).json();
  assert.deepEqual(dashboard.counts, { ACCEPTED: 1, PENDING: 1 });
  assert.equal(dashboard.overdue, 0);
  const recent = await (await request(stats + '&days=7', 'GET', inspector)).json();
  assert.deepEqual(recent.counts, { ACCEPTED: 1 });
  assert.equal((await request(stats + '&days=90', 'GET', inspector)).status, 400);
});
