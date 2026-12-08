import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { PrismaClient, type Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createApi } from '../src/api.ts';
import { enqueueOverdue } from '../src/push-events.ts';
import { deliverPush, expoTransport } from '../src/push-worker.ts';
import { cleanDemoData, readRetention } from '../src/retention.ts';

async function setup(t: TestContext) {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Укажите TEST_DATABASE_URL отдельной тестовой базы с применёнными миграциями.');
  if (url === process.env.DATABASE_URL) throw new Error('Тестовая база должна отличаться от рабочей.');
  const db = new PrismaClient({ datasourceUrl: url });
  t.after(() => db.$disconnect());
  const testId = randomUUID();
  const type = await db.defectType.create({ data: { id: `test-${testId}`, label: 'Тестовое покрытие', weight: 2, rateKopecks: 145_000 } });
  const district = await db.district.create({ data: { id: testId, name: 'Тестовый район' } });
  const emails = ['resident', 'other', 'inspector', 'recipient', 'contractor', 'other-contractor', 'gis', 'moderator', 'engineer', 'admin', 'analyst', 'road-user'].map(name => `${name}-${testId}@example.test`);
  t.after(async () => {
    await db.defect.deleteMany({ where: { typeId: type.id } });
    await db.geoFeature.deleteMany({ where: { editor: { email: emails[6] } } });
    await db.auditEntry.deleteMany({ where: { actor: { email: { in: emails } } } });
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.defectType.delete({ where: { id: type.id } });
    await db.district.delete({ where: { id: district.id } });
  });
  const password = 'road-Action-2026';
  const passwordHash = await bcrypt.hash(password, 12);
  const mainInspector = await db.user.create({
    data: { email: emails[2], name: 'Инспектор', role: 'INSPECTOR', passwordHash },
  });
  const nextInspector = await db.user.create({
    data: { email: emails[3], name: 'Второй инспектор', role: 'INSPECTOR', passwordHash },
  });
  const contractorAccounts = await Promise.all(emails.slice(4, 6).map((email, index) => db.user.create({
    data: { email, name: `Подрядчик ${index + 1}`, role: 'CONTRACTOR', passwordHash },
  })));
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
    const fields = { email, password, name: 'Житель', role: 'INSPECTOR' };
    assert.equal((await request('/auth/register', 'POST', undefined, fields)).status, 400);
    assert.equal((await request('/auth/register', 'POST', undefined, { ...fields, consentVersion: 'obsolete' })).status, 400);
    const response = await request('/auth/register', 'POST', undefined, { ...fields, consentVersion: '2026-12-08' });
    assert.equal(response.status, 201);
    const account = await response.json();
    assert.equal(account.user.role, 'RESIDENT');
    const saved = await db.user.findUniqueOrThrow({ where: { email } });
    assert.equal(saved.consentVersion, '2026-12-08');
    assert.ok(saved.consentAcceptedAt instanceof Date);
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
  async function contractorSession(index: number) {
    const { email, id } = contractorAccounts[index];
    const response = await request('/auth/login', 'POST', undefined, { email, password });
    assert.equal(response.status, 200);
    const session = await response.json();
    assert.equal(session.user.role, 'CONTRACTOR');
    return { id, token: session.token as string };
  }
  const staff: Partial<Record<Role, string>> = { GIS: emails[6], MODERATOR: emails[7], ENGINEER: emails[8], ADMIN: emails[9], ANALYST: emails[10], ROAD_USER: emails[11] };
  const active: Partial<Record<Role, string>> = {};
  async function staffSession(role: Role) {
    if (active[role]) return active[role];
    const email = staff[role];
    assert(email);
    await db.user.create({ data: { email, name: role, passwordHash, role } });
    const response = await request('/auth/login', 'POST', undefined, { email, password });
    assert.equal(response.status, 200);
    const session = await response.json();
    assert.equal(session.user.role, role);
    return active[role] = session.token as string;
  }
  async function moderate(id: number, version: number, token: string, extra: object = {}) {
    return request(`/reports/${id}/status`, 'PATCH', token, { status: 'ACCEPTED', version, inspectorId: mainInspector.id, ...extra });
  }
  function inspect(id: number, version: number, extra: object = {}, token = inspector) {
    return request(`/reports/${id}/inspection`, 'PUT', token, { version, area: .4, severity: 3, note: 'Зафиксирован дефект', photo, ...extra });
  }
  return { db, request, resident, other, inspector, input, photo, password, emails, nextInspector, district, contractorSession, staffSession, moderate, inspect };
}

async function submit({ request, resident, input }: Awaited<ReturnType<typeof setup>>) {
  const response = await request('/reports', 'POST', resident, input);
  assert.equal(response.status, 201);
  return response.json();
}

test('Хранение: просроченные токены и очистка изолированного стенда после защиты', async t => {
  const ctx = await setup(t);
  const { db, emails } = ctx;
  const report = await submit(ctx);
  const account = await db.user.findUniqueOrThrow({ where: { email: emails[0] } });
  const options = { ROAD_MONITOR_DEMO_RETENTION: '1', ROAD_MONITOR_DEFENSE_DATE: '2026-12-03' };
  const { closesAt } = readRetention(options);
  assert.equal(closesAt, Date.parse('2027-01-02T21:00:00Z'));
  assert.equal(readRetention({}).enabled, false);
  assert.equal(readRetention({ ROAD_MONITOR_DEMO_RETENTION: '1' }).closesAt, undefined);
  assert.throws(() => readRetention({ ROAD_MONITOR_DEFENSE_DATE: '2026-12-03' }));
  assert.throws(() => readRetention({ ...options, ROAD_MONITOR_DEFENSE_DATE: '2026-02-30' }));

  const rollback = new Error('Restore test fixtures after retention assertions.');
  await assert.rejects(db.$transaction(async tx => {
    const now = closesAt - 1;
    const cut = now - 29 * 86_400_000;
    await tx.pushDevice.createMany({ data: [
      { token: 'retention-expired', userId: account.id, revokedAt: new Date(cut) },
      { token: 'retention-recent', userId: account.id, revokedAt: new Date(cut + 1) },
      { token: 'retention-active', userId: account.id },
    ] });
    await cleanDemoData(tx, closesAt, now);
    assert.deepEqual((await tx.pushDevice.findMany({ where: { userId: account.id }, orderBy: { token: 'asc' } }))
      .map(device => device.token), ['retention-active', 'retention-recent']);
    assert.equal(await tx.defect.count({ where: { id: report.id } }), 1);
    await cleanDemoData(tx, closesAt, closesAt);
    await cleanDemoData(tx, closesAt, closesAt);
    assert.equal(await tx.user.count(), 0);
    assert.equal(await tx.defect.count(), 0);
    assert.equal(await tx.defectPhoto.count(), 0);
    assert.equal(await tx.authSession.count(), 0);
    assert.equal(await tx.mapComplaint.count(), 0);
    assert.equal(await tx.pushDevice.count(), 0);
    assert.equal(await tx.defectType.count({ where: { id: ctx.input.typeId } }), 1);
    throw rollback;
  }), error => error === rollback);
});

test('Жалобы на карте: подача, повтор, права и решение модератора', async t => {
  const ctx = await setup(t);
  const { db, request, resident, other, inspector, moderate, staffSession } = ctx;
  const moderator = await staffSession('MODERATOR');
  const administrator = await staffSession('ADMIN');
  const driver = await staffSession('ROAD_USER');
  const report = await submit(ctx);
  const complaintUrl = `/public/reports/${report.id}/complaints`;
  const claim = { reason: 'WRONG_LOCATION', note: 'Проверьте положение точки.' };
  assert.equal((await request(complaintUrl, 'POST', resident, claim)).status, 404);
  assert.equal((await moderate(report.id, report.version, moderator, { publish: true })).status, 200);
  assert.equal((await request(complaintUrl, 'POST', inspector, claim)).status, 403);
  assert.equal((await request(complaintUrl, 'POST', driver, { reason: 'invalid' })).status, 400);
  const repeated = await Promise.all([request(complaintUrl, 'POST', driver, claim), request(complaintUrl, 'POST', driver, claim)]);
  for (const response of repeated) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'PENDING' });
  }
  assert.equal(await db.mapComplaint.count({ where: { defectId: report.id } }), 1);
  assert.equal((await request('/map-complaints', 'GET', driver)).status, 403);
  const [entry] = await (await request('/map-complaints', 'GET', moderator)).json();
  assert.equal(entry.defectId, report.id);
  assert.equal(entry.note, claim.note);
  assert.equal(entry.reporterId, undefined);
  const decisionUrl = `/map-complaints/${entry.id}`;
  assert.equal((await request(decisionUrl, 'PATCH', inspector, { action: 'HIDE', decision: 'Ошибка' })).status, 403);
  assert.equal((await request(decisionUrl, 'PATCH', moderator, { action: 'KEEP', decision: ' ' })).status, 400);
  assert.equal((await request(decisionUrl, 'PATCH', moderator, { action: 'KEEP', decision: 'Координаты подтверждены' })).status, 204);
  const kept = await (await request('/public/map', 'GET', driver)).json();
  assert.equal(kept.points.find((point: { id: number }) => point.id === report.id).complaintStatus, 'KEPT');
  assert.equal((await request(decisionUrl, 'PATCH', moderator, { action: 'HIDE', decision: 'Повтор' })).status, 409);

  for (const token of [resident, other]) {
    assert.equal((await request(complaintUrl, 'POST', token, { reason: 'PERSONAL_DATA' })).status, 200);
  }
  const queue = await (await request('/map-complaints', 'GET', administrator)).json();
  assert.equal(queue.length, 2);
  assert.equal((await request(`/map-complaints/${queue[0].id}`, 'PATCH', administrator,
    { action: 'HIDE', decision: 'Подтверждено нарушение правил публикации' })).status, 204);
  assert.equal(await db.mapComplaint.count({ where: { defectId: report.id, status: 'HIDDEN' } }), 2);
  const hidden = await (await request('/public/map', 'GET', driver)).json();
  assert.equal(hidden.points.some((point: { id: number }) => point.id === report.id), false);
  assert.equal((await request(`/reports/${report.id}`, 'GET', resident)).status, 200);
  assert.equal(await db.auditEntry.count({ where: { subject: `report:${report.id}`, action: 'MAP_COMPLAINT_RESOLVED' } }), 2);
});

test('Удаление аккаунта: подтверждение паролем, отзыв сеансов и удаление связанных данных', async t => {
  const ctx = await setup(t);
  const { db, request, resident, other, inspector, password, emails, staffSession, moderate } = ctx;
  const own = await submit(ctx);
  const unrelated = await submit({ ...ctx, resident: other });
  const account = await db.user.findUniqueOrThrow({ where: { email: emails[0] } });
  const second = await request('/auth/login', 'POST', undefined, { email: account.email, password });
  const secondToken = (await second.json()).token as string;
  assert.equal((await moderate(own.id, own.version, await staffSession('MODERATOR'))).status, 200);
  assert.equal((await request('/push/device', 'PUT', resident, { token: 'ExpoPushToken[account-delete-test]' })).status, 204);
  await db.publicVote.create({ data: { userId: account.id, defectId: unrelated.id } });

  assert.equal((await request('/me', 'DELETE', resident, { password: 'wrong' })).status, 400);
  assert.equal((await request('/me', 'GET', secondToken)).status, 200);
  assert.equal((await request('/me', 'DELETE', inspector, { password })).status, 403);
  assert.equal((await request('/me', 'DELETE', resident, { password })).status, 204);
  assert.equal((await request('/me', 'GET', resident)).status, 401);
  assert.equal((await request('/me', 'GET', secondToken)).status, 401);
  assert.equal((await request('/auth/login', 'POST', undefined, { email: account.email, password })).status, 401);
  assert.equal(await db.defect.count({ where: { id: own.id } }), 0);
  assert.equal(await db.defectPhoto.count({ where: { defectId: own.id } }), 0);
  assert.equal(await db.statusHistory.count({ where: { defectId: own.id } }), 0);
  assert.equal(await db.auditEntry.count({ where: { subject: `report:${own.id}` } }), 0);
  assert.equal(await db.pushDevice.count({ where: { userId: account.id } }), 0);
  assert.equal(await db.publicVote.count({ where: { userId: account.id } }), 0);
  assert.equal(await db.user.count({ where: { id: account.id } }), 0);
  assert.equal((await request(`/reports/${unrelated.id}`, 'GET', other)).status, 200);

  const visitorToken = await staffSession('ROAD_USER');
  assert.equal((await request('/me', 'DELETE', visitorToken, { password })).status, 204);
  assert.equal((await request('/me', 'GET', visitorToken)).status, 401);
});

test('Модерация: радиус дубликатов и отказ с обязательным подтверждением', async t => {
  const fixture = await setup(t);
  const { request, resident, inspector, staffSession, input } = fixture;
  const moderator = await staffSession('MODERATOR');
  const report = await submit(fixture);
  async function atDistance(meters: number) {
    const response = await request('/reports', 'POST', resident, { ...input, requestKey: randomUUID(),
      latitude: input.latitude + meters * 180 / (6_371_000 * Math.PI) });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  }
  const within = await atDistance(74.7);
  await atDistance(75.3);
  const path = `/reports/${report.id}`;
  assert.equal((await request(`${path}/nearby`, 'GET', resident)).status, 403);
  const candidates = await request(`${path}/nearby`, 'GET', moderator);
  assert.equal(candidates.status, 200);
  assert.deepEqual(await candidates.json(), [{ id: within, address: input.address, distance: 75 }]);
  const reject = { status: 'REJECTED', version: 1, note: 'Повтор ранее поданной заявки' };
  assert.equal((await request(`${path}/status`, 'PATCH', moderator, reject)).status, 422);
  assert.equal((await request(`${path}/status`, 'PATCH', inspector, { ...reject, confirmed: true })).status, 403);
  const rejected = await request(`${path}/status`, 'PATCH', moderator, { ...reject, confirmed: true });
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).status, 'REJECTED');
  const residentView = await (await request(path, 'GET', resident)).json();
  assert.equal(residentView.history[0].note, reject.note);
});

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

test('ГИС: роли, валидация геометрии, пикет, обновление связи и порядок маршрута', async t => {
  const fixture = await setup(t);
  const { db, request, resident, inspector, contractorSession, staffSession, moderate, input } = fixture;
  const contractor = await contractorSession(0);
  const gis = await staffSession('GIS');
  const moderator = await staffSession('MODERATOR');
  const features = '/geo/features';
  const road = { name: 'Контрольная дорога', category: 'Местная', kind: 'ROAD', startMeter: 100,
    geometry: { type: 'LineString', coordinates: [[40.399, 56.12], [40.402, 56.12]] } };
  const malformed = { name: 'Плохой контур', category: 'Контрольная', kind: 'ZONE', contractorId: contractor.id,
    geometry: { type: 'Polygon', coordinates: [[[40.39, 56.11], [40.41, 56.13], [40.41, 56.11], [40.39, 56.13], [40.39, 56.11]]] } };
  assert.equal((await request(features, 'POST', resident, road)).status, 403);
  assert.equal((await request(features, 'POST', gis, malformed)).status, 400);
  const roadResult = await request(features, 'POST', gis, road);
  assert.equal(roadResult.status, 201);
  const roadId = (await roadResult.json()).id;
  const zone = { ...malformed, name: 'Тестовая зона', geometry: { type: 'Polygon',
    coordinates: [[[40.39, 56.11], [40.41, 56.11], [40.41, 56.13], [40.39, 56.13], [40.39, 56.11]]] } };
  assert.equal((await request(features, 'POST', gis, zone)).status, 201);
  assert.equal((await request(features, 'POST', gis, { name: 'Тестовый знак', category: 'Знак', kind: 'ASSET',
    geometry: { type: 'Point', coordinates: [40.4, 56.12] } })).status, 201);
  const report = await submit(fixture);
  assert.equal(report.road.id, roadId);
  assert.ok(report.roadMeter > 150 && report.roadMeter < 170);
  assert.equal(report.asset.name, 'Тестовый знак');
  assert.equal(report.zone.name, 'Тестовая зона');
  assert.equal(report.zone.contractorId, undefined);
  assert.equal((await request(`/reports/${report.id}`, 'GET', gis)).status, 404);
  assert.deepEqual((await (await request('/reports', 'GET', gis)).json()).items, []);
  const internal = await (await request(`/reports/${report.id}`, 'GET', inspector)).json();
  assert.equal(internal.zone.contractorId, contractor.id);
  assert.equal((await request(`${features}?west=40.1&east=39.0`, 'GET', gis)).status, 400);
  assert.equal((await (await request(`${features}?west=41&east=41.1`, 'GET', gis)).json()).features.length, 0);
  const update = await request(`${features}/${roadId}`, 'PUT', gis, { ...road, startMeter: 500, version: 1 });
  assert.equal(update.status, 200);
  assert.equal((await request(`${features}/${roadId}`, 'PUT', gis, { ...road, version: 1 })).status, 409);
  const refreshed = await (await request(`/reports/${report.id}`, 'GET', resident)).json();
  assert.equal(refreshed.roadMeter, report.roadMeter + 400);
  assert.equal((await db.defect.findUniqueOrThrow({ where: { id: report.id } })).roadId, roadId);
  const nearResponse = await request('/reports', 'POST', resident, { ...input, requestKey: randomUUID(), longitude: 40.401 });
  assert.equal(nearResponse.status, 201);
  const near = await nearResponse.json();
  for (const id of [report.id, near.id]) assert.equal((await moderate(id, 1, moderator)).status, 200);
  const route = '/inspection-route?latitude=56.12&longitude=40.4012';
  assert.equal((await request(route, 'GET', resident)).status, 403);
  const planned = await (await request(route, 'GET', inspector)).json();
  assert.deepEqual(planned.points.map((item: { id: number }) => item.id), [near.id, report.id]);
  assert.ok(planned.points[0].legMeters < planned.points[1].legMeters);
});

test('REST: полный цикл, конкурентное принятие и обратная связь', async t => {
  const fixture = await setup(t);
  const { request, resident, other, inspector, photo, contractorSession, staffSession, moderate, inspect } = fixture;
  const moderator = await staffSession('MODERATOR');
  const engineer = await staffSession('ENGINEER');
  const performer = await contractorSession(0);
  const unassigned = await contractorSession(1);
  const report = await submit(fixture);
  const path = `/reports/${report.id}`;
  const update = (token: string, payload: object) => request(`${path}/status`, 'PATCH', token, payload);
  assert.equal((await moderate(report.id, 1, resident)).status, 403);
  assert.equal((await moderate(report.id, 1, inspector)).status, 403);
  assert.equal((await moderate(report.id, 1, moderator, { inspectorId: undefined })).status, 422);
  const approvals = await Promise.all(Array.from({ length: 2 }, () => moderate(report.id, 1, moderator)));
  assert.deepEqual(approvals.map(response => response.status).sort(), [200, 409]);
  assert.equal((await update(inspector, { status: 'IN_PROGRESS', version: 2 })).status, 422);
  assert.equal((await inspect(report.id, 2, {}, moderator)).status, 403);
  assert.equal((await inspect(report.id, 2, { photo: undefined })).status, 400);
  const inspection = await inspect(report.id, 2);
  assert.equal(inspection.status, 200);
  assert.equal((await inspection.json()).priorityFactors.total, 8);
  const work = {
    contractorId: performer.id, version: 3, area: 0.4,
    deadline: new Date(Date.now() + 86_400_000).toISOString(), instruction: 'Заделать выбоину',
  };
  assert.equal((await request(`${path}/work`, 'PUT', engineer, { ...work, contractorId: undefined })).status, 400);
  assert.equal((await request(`${path}/work`, 'PUT', engineer, { ...work, deadline: new Date(0).toISOString() })).status, 422);
  assert.equal((await request(`${path}/work`, 'PUT', inspector, work)).status, 403);
  assert.equal((await request(`${path}/work`, 'PUT', performer.token, work)).status, 403);
  assert.equal((await request(`${path}/work`, 'PUT', engineer, work)).status, 200);
  assert.equal((await request(path, 'GET', unassigned.token)).status, 404);
  assert.equal((await request(`${path}/photos/${report.photos[0].id}`, 'GET', unassigned.token)).status, 404);
  assert.deepEqual(await (await request('/map', 'GET', unassigned.token)).json(), []);
  assert.deepEqual((await (await request('/reports?scope=overdue', 'GET', unassigned.token)).json()).items, []);
  assert.deepEqual((await (await request('/reports', 'GET', performer.token)).json()).items.map((item: { id: number }) => item.id), [report.id]);
  const accept = (token: string, version: number) => request(`${path}/work/accept`, 'POST', token, { version });
  const publish = (token: string, version: number, evidence?: string) => request(`${path}/work/result`, 'POST', token, {
    version, area: 0.35, note: 'Дефект устранён', photo: evidence,
  });
  assert.equal((await accept(unassigned.token, 4)).status, 404);
  assert.equal((await publish(performer.token, 4, photo)).status, 422);
  assert.equal((await accept(performer.token, 4)).status, 200);
  assert.equal((await update(inspector, { status: 'REVIEW', version: 5, note: 'Дефект устранён', photo })).status, 422);
  assert.equal((await publish(performer.token, 5)).status, 400);
  assert.equal((await publish(performer.token, 5, photo)).status, 200);
  assert.equal((await update(inspector, { status: 'IN_PROGRESS', version: 6 })).status, 422);
  assert.equal((await update(inspector, { status: 'IN_PROGRESS', version: 6, note: 'Доработать края' })).status, 200);
  const submissions = await Promise.all(Array.from({ length: 2 }, () => publish(performer.token, 7, photo)));
  assert.deepEqual(submissions.map(response => response.status).sort(), [200, 409]);
  assert.equal((await update(inspector, { status: 'COMPLETED', version: 8 })).status, 422);
  assert.equal((await update(inspector, { status: 'COMPLETED', version: 8, confirmed: true })).status, 200);
  const internal = await (await request(path, 'GET', inspector)).json();
  assert.equal(internal.task.revisions[0].costKopecks, 58_000);
  assert.deepEqual(internal.task.revisions[0].submissions.map((entry: { area: number }) => entry.area), [0.35, 0.35]);
  const result = await (await request(path, 'GET', resident)).json();
  const history = ['COMPLETED', 'REVIEW', 'IN_PROGRESS', 'REVIEW', 'IN_PROGRESS', 'ASSIGNED', 'INSPECTED', 'ACCEPTED'];
  assert.deepEqual(result.history.map((entry: { status: string }) => entry.status), [...history, 'PENDING']);
  assert.equal(result.photos.length, 4);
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
  assert.equal(updates.unread, 8);
  assert.deepEqual(updates.items.map((entry: { status: string }) => entry.status), history);
  const read = `/updates/${updates.items[0].id}/read`;
  assert.equal((await request(read, 'PATCH', other)).status, 404);
  assert.equal((await request(read, 'PATCH', resident)).status, 204);
  assert.equal((await request(read, 'PATCH', resident)).status, 204);
  assert.equal((await (await request('/updates', 'GET', resident)).json()).unread, 7);
});

test('REST: перевыдача наряда сохраняет старую смету и отзывает доступ прежнего подрядчика', async t => {
  const fixture = await setup(t);
  const { request, contractorSession, staffSession, moderate, inspect } = fixture;
  const moderator = await staffSession('MODERATOR');
  const engineer = await staffSession('ENGINEER');
  const [first, second] = await Promise.all([contractorSession(0), contractorSession(1)]);
  const report = await submit(fixture);
  const path = `/reports/${report.id}`;
  assert.equal((await moderate(report.id, 1, moderator)).status, 200);
  assert.equal((await inspect(report.id, 2)).status, 200);
  const work = { contractorId: first.id, version: 3, instruction: 'Восстановить покрытие', area: 2,
    deadline: new Date(Date.now() + 2 * 86_400_000).toISOString() };
  assert.equal((await request(`${path}/work`, 'PUT', engineer, work)).status, 200);
  assert.equal((await request(`${path}/work`, 'PUT', engineer, { ...work, version: 4 })).status, 422);
  assert.equal((await request(`${path}/work/accept`, 'POST', first.token, { version: 4 })).status, 200);
  const reissued = await request(`${path}/work`, 'PUT', engineer, { ...work, contractorId: second.id, area: 3, version: 5 });
  assert.equal(reissued.status, 200);
  const row = await reissued.json();
  assert.deepEqual(row.task.revisions.map((revision: { number: number; costKopecks: number }) => [revision.number, revision.costKopecks]), [[2, 435_000], [1, 290_000]]);
  assert.equal(row.task.revisions[0].acceptedAt, null);
  assert.ok(row.task.revisions[1].acceptedAt);
  assert.equal((await request(path, 'GET', first.token)).status, 404);
  const visible = await (await request(path, 'GET', second.token)).json();
  assert.equal(visible.task.revisions.length, 1);
  assert.equal((await request(`${path}/work/accept`, 'POST', second.token, { version: 5 })).status, 409);
  assert.equal((await request(`${path}/work/accept`, 'POST', second.token, { version: 6 })).status, 200);
});

test('Push: транзакционная очередь, повтор, квитанция и однократная эскалация срока', async t => {
  const fixture = await setup(t);
  const { db, request, resident, other, inspector, contractorSession, staffSession, moderate, inspect } = fixture;
  const moderator = await staffSession('MODERATOR');
  const engineer = await staffSession('ENGINEER');
  const performer = await contractorSession(0);
  const token = `ExpoPushToken[${randomUUID()}]`;
  assert.equal((await request('/push/device', 'PUT', undefined, { token })).status, 401);
  assert.equal((await request('/push/device', 'PUT', resident, { token: 'bad' })).status, 400);
  assert.equal((await request('/push/device', 'PUT', resident, { token })).status, 204);
  assert.equal((await request('/push/device', 'DELETE', other, { token })).status, 204);
  const report = await submit(fixture);
  const path = `/reports/${report.id}`;
  assert.equal((await moderate(report.id, 1, moderator)).status, 200);
  assert.equal((await moderate(report.id, 1, moderator)).status, 409);
  const entry = await db.pushEvent.findFirstOrThrow({ where: { defectId: report.id }, include: { deliveries: true } });
  assert.equal(entry.status, 'ACCEPTED');
  assert.equal(entry.deliveries.length, 1);
  let providerCalls = 0;
  const provider = expoTransport(async (url, options) => {
    providerCalls++;
    if (providerCalls === 1) return new Response(null, { status: 503 });
    if (String(url).endsWith('/send')) {
      const packet = JSON.parse(String(options?.body))[0];
      assert.equal(packet.to, token);
      assert.equal(packet.data.reportId, report.id);
      assert.equal(packet.data.userId, entry.userId);
      assert.equal(packet.channelId, 'road-updates');
      return Response.json({ data: [{ status: 'ok', id: 'fake-ticket-1' }] });
    }
    assert.ok(String(url).endsWith('/getReceipts'));
    return Response.json({ data: { 'fake-ticket-1': { status: 'ok' } } });
  });
  const now = new Date(Date.now() + 5_000);
  const delivery = () => db.pushDelivery.findUniqueOrThrow({ where: { id: entry.deliveries[0].id } });
  await Promise.all([deliverPush(db, provider, now), deliverPush(db, provider, now)]);
  assert.equal(providerCalls, 1);
  assert.equal((await delivery()).failure, 'HTTP_503');
  const retryAt = (await delivery()).nextAt;
  await deliverPush(db, provider, retryAt);
  assert.equal((await delivery()).ticket, 'fake-ticket-1');
  assert.ok((await delivery()).handedAt);
  await deliverPush(db, provider, (await delivery()).nextAt);
  assert.ok((await delivery()).finishedAt);
  assert.equal(providerCalls, 3);

  assert.equal((await request('/push/device', 'DELETE', resident, { token })).status, 204);
  assert.equal((await request('/push/device', 'PUT', inspector, { token: `ExpoPushToken[${randomUUID()}]` })).status, 204);
  const contractorToken = `ExpoPushToken[${randomUUID()}]`;
  assert.equal((await request('/push/device', 'PUT', performer.token, { token: contractorToken })).status, 204);
  assert.equal((await inspect(report.id, 2)).status, 200);
  assert.equal((await request(`${path}/work`, 'PUT', engineer, {
    contractorId: performer.id, version: 3, instruction: 'Восстановить покрытие', area: 2,
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
  })).status, 200);
  await db.task.update({ where: { defectId: report.id }, data: { deadline: new Date(Date.now() - 1000) } });
  await Promise.all([enqueueOverdue(db), enqueueOverdue(db)]);
  const events = await db.pushEvent.findMany({ where: { defectId: report.id, kind: 'SLA_OVERDUE' }, include: { deliveries: true } });
  assert.equal(events.length, 2);
  assert.deepEqual(events.map(event => event.deliveries.length), [1, 1]);
  const assigned = events.find(event => event.userId === performer.id);
  assert.ok(assigned);
  const escalationProvider = expoTransport(async (url, options) => {
    assert.ok(String(url).endsWith('/send'));
    const [packet] = JSON.parse(String(options?.body));
    if (packet.to === contractorToken) {
      assert.deepEqual(packet.data, { reportId: report.id, userId: performer.id });
      assert.match(packet.body, /Превышен срок работ/);
      return Response.json({ data: [{ status: 'ok', id: 'contractor-ticket' }] });
    }
    return Response.json({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] });
  });
  await deliverPush(db, escalationProvider);
  const contractorDelivery = await db.pushDelivery.findUniqueOrThrow({ where: { id: assigned.deliveries[0].id } });
  assert.equal(contractorDelivery.ticket, 'contractor-ticket');
  const failed = await db.pushDelivery.findFirstOrThrow({
    where: { event: { defectId: report.id, kind: 'SLA_OVERDUE', userId: { not: performer.id } } }, include: { device: true },
  });
  assert.equal(failed.failure, 'DeviceNotRegistered');
  assert.ok(failed.device.revokedAt);
});

test('REST: передача ответственному и аналитика по району и периоду', async t => {
  const fixture = await setup(t);
  const { db, request, resident, inspector, nextInspector, district, emails, password, input, staffSession, moderate } = fixture;
  const moderator = await staffSession('MODERATOR');
  const report = await submit(fixture);
  await db.defect.update({ where: { id: report.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
  const newReport = await (await request('/reports', 'POST', resident, { ...input, requestKey: randomUUID() })).json();
  const handoff = `/reports/${newReport.id}`;
  assert.equal((await moderate(newReport.id, 1, moderator)).status, 200);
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

test('Доступ: блокировка отзывает все сеансы, выход отзывает один, администрирование ограничено ролями', async t => {
  const { db, request, resident, inspector, staffSession, password, emails, other } = await setup(t);
  const admin = await staffSession('ADMIN');
  const analyst = await staffSession('ANALYST');
  const roadUser = await staffSession('ROAD_USER');
  assert.equal((await request('/admin/accounts', 'GET', analyst)).status, 403);
  assert.equal((await request('/stats', 'GET', analyst)).status, 200);
  assert.equal((await request('/stats', 'GET', roadUser)).status, 403);
  const newEmail = `operator-${randomUUID()}@example.test`;
  emails.push(newEmail);
  const accountResponse = await request('/admin/accounts', 'POST', admin, { email: newEmail, name: 'Новый инженер', role: 'ENGINEER', password });
  assert.equal(accountResponse.status, 201);
  const account = await accountResponse.json();
  assert.equal(account.role, 'ENGINEER');
  assert.equal(account.passwordHash, undefined);
  assert.equal((await request('/admin/accounts', 'POST', admin, { email: newEmail, name: 'Чужая роль', role: 'ADMIN', password })).status, 400);
  assert.equal((await request(`/admin/accounts/${account.id}`, 'PATCH', inspector, { blocked: true, note: 'Проверка прав' })).status, 403);
  const logIn = (email: string) => request('/auth/login', 'POST', undefined, { email, password });
  const sessions = await Promise.all(Array.from({ length: 2 }, async () => (await (await logIn(newEmail)).json()).token as string));
  assert.equal((await request('/logout', 'POST', sessions[0])).status, 204);
  assert.equal((await request('/me', 'GET', sessions[0])).status, 401);
  assert.equal((await request('/me', 'GET', sessions[1])).status, 200);
  const block = (blocked: boolean) => request(`/admin/accounts/${account.id}`, 'PATCH', admin, { blocked, note: 'Тест статуса доступа' });
  assert.equal((await block(true)).status, 200);
  assert.equal((await logIn(newEmail)).status, 403);
  assert.equal((await request('/me', 'GET', sessions[1])).status, 401);
  assert.equal((await block(false)).status, 200);
  assert.equal((await logIn(newEmail)).status, 200);
  assert.equal((await request('/me', 'GET', sessions[1])).status, 401);
  const journal = await (await request('/admin/audit', 'GET', admin)).json();
  assert.deepEqual(journal.rows.filter((entry: { subject: string }) => entry.subject === `account:${account.id}`).map((entry: { action: string }) => entry.action),
    ['ACCOUNT_UNBLOCKED', 'ACCOUNT_BLOCKED', 'ACCOUNT_CREATED']);
  assert.equal((await request('/admin/audit', 'GET', resident)).status, 403);
  assert.equal((await request('/me', 'GET', other)).status, 200);
  assert.equal(await db.authSession.count({ where: { userId: account.id } }), 1);
});

test('Карта и аналитика: публичная проекция, единственный голос и показатели по территории', async t => {
  const fixture = await setup(t);
  const { request, resident, inspector, contractorSession, staffSession, moderate, inspect, input, photo, district, password, emails } = fixture;
  const moderator = await staffSession('MODERATOR');
  const engineer = await staffSession('ENGINEER');
  const analyst = await staffSession('ANALYST');
  const gis = await staffSession('GIS');
  const admin = await staffSession('ADMIN');
  const performer = await contractorSession(0);
  const driverMail = `driver-${randomUUID()}@example.test`;
  emails.push(driverMail);
  const registration = await request('/auth/register', 'POST', undefined, { name: 'Водитель', email: driverMail, password, profile: 'road-user', consentVersion: '2026-12-08' });
  assert.equal(registration.status, 201);
  const publicUser = await registration.json();
  assert.equal(publicUser.user.role, 'ROAD_USER');
  const driver = publicUser.token as string;
  assert.equal((await request('/reports', 'POST', driver, input)).status, 403);
  const report = await submit(fixture);
  const privateReport = await (await request('/reports', 'POST', resident, { ...input, requestKey: randomUUID() })).json();
  assert.equal((await moderate(report.id, 1, moderator, { publish: true })).status, 200);
  const publicMap = await (await request('/public/map', 'GET', driver)).json();
  assert.deepEqual(publicMap.points.map((item: { id: number }) => item.id), [report.id]);
  const item = publicMap.points[0];
  assert.deepEqual(Object.keys(item).sort(), ['id', 'latitude', 'longitude', 'status', 'type', 'voted', 'votes']);
  const vote = (id: number, token = driver) => request(`/public/reports/${id}/vote`, 'POST', token);
  assert.equal((await vote(privateReport.id)).status, 404);
  assert.equal((await vote(report.id, inspector)).status, 403);
  const duplicateVotes = await Promise.all([vote(report.id), vote(report.id)]);
  for (const response of duplicateVotes) assert.deepEqual(await response.json(), { votes: 1, voted: true });
  assert.deepEqual(await (await vote(report.id, resident)).json(), { votes: 2, voted: true });
  assert.equal((await request(`/reports/${report.id}`, 'GET', driver)).status, 404);

  const path = `/reports/${report.id}`;
  assert.equal((await inspect(report.id, 2)).status, 200);
  assert.equal((await request(`${path}/work`, 'PUT', engineer, { version: 3, contractorId: performer.id, area: 2,
    instruction: 'Устранить выбоину', deadline: new Date(Date.now() + 86_400_000).toISOString() })).status, 200);
  assert.equal((await request(`${path}/work/accept`, 'POST', performer.token, { version: 4 })).status, 200);
  assert.equal((await request(`${path}/work/result`, 'POST', performer.token, { version: 5, area: 1.9, note: 'Покрытие восстановлено', photo })).status, 200);
  assert.equal((await request(`${path}/status`, 'PATCH', inspector, { status: 'COMPLETED', version: 6, confirmed: true })).status, 200);
  assert.equal((await request(`${path}/rating`, 'POST', resident, { score: 4 })).status, 200);
  assert.equal((await vote(report.id)).status, 422);
  const catalogUpdate = { label: 'Тестовое покрытие', weight: 5, rateKopecks: 180_000 };
  assert.equal((await request(`/admin/catalog/${input.typeId}`, 'PUT', analyst, catalogUpdate)).status, 403);
  assert.equal((await request(`/admin/catalog/${input.typeId}`, 'PUT', admin, catalogUpdate)).status, 200);
  const catalog = await (await request('/catalog', 'GET', engineer)).json();
  assert.equal(catalog.types.find((type: { id: string }) => type.id === input.typeId).rateKopecks, 180_000);
  const endpoint = `/analytics/summary?district=${district.id}&days=30`;
  assert.equal((await request(endpoint, 'GET', resident)).status, 403);
  assert.equal((await request(endpoint, 'GET', inspector)).status, 403);
  const result = await request(endpoint, 'GET', analyst);
  assert.equal(result.status, 200);
  const summary = await result.json();
  assert.equal(summary.reports, 2);
  assert.equal(summary.scheduled, 1);
  assert.equal(summary.closed, 1);
  assert.equal(summary.onTime, 1);
  assert.equal(summary.acceptedKopecks, '290000');
  assert.equal(summary.plannedKopecks, '290000');
  assert.equal(summary.ranking[0].score, 92);
  assert.deepEqual(summary.heat.map((cell: { count: number }) => cell.count), [1]);
  const registry = await (await request(`/analytics/registry?district=${district.id}&status=COMPLETED`, 'GET', analyst)).json();
  assert.equal(registry.rows.length, 1);
  assert.equal(registry.rows[0].id, report.id);
  assert.equal(registry.rows[0].priority, 8);
  assert.equal(registry.rows[0].address, undefined);
  assert.equal(registry.rows[0].deadlineState, 'DONE');
  assert.equal((await (await request('/analytics/summary?district=unassigned', 'GET', analyst)).json()).reports, 0);
  const wearFactors = { installedYear: new Date().getUTCFullYear() - 10, material: 'STEEL', freezeDays: 100, dailyTraffic: 18_000 };
  assert.equal((await request('/geo/features', 'POST', gis, { name: 'Тестовый знак', category: 'Знаки', kind: 'ASSET', wearFactors,
    geometry: { type: 'Point', coordinates: [40.4, 56.12] } })).status, 201);
  const forecast = await (await request('/analytics/wear', 'GET', analyst)).json();
  assert.deepEqual(forecast.items.map((row: { score: number; age: number }) => [row.score, row.age]), [[98, 10]]);
  assert.deepEqual(forecast.items[0].factors, wearFactors);
});
