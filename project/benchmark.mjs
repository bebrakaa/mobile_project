import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { createApi } from '../server/src/api.ts';
import { inspectionPriority } from '../server/src/workflow.ts';

const requireServer = createRequire(new URL('../server/package.json', import.meta.url));
const { PrismaClient } = requireServer('@prisma/client');
const bcrypt = requireServer('bcryptjs');
const database = process.env.BENCH_DATABASE_URL;
if (!database || database === process.env.DATABASE_URL || new URL(database).pathname !== '/road_monitor_scale') {
  throw new Error('Для замера нужна отдельная база road_monitor_scale с миграциями. Укажите BENCH_DATABASE_URL.');
}

const db = new PrismaClient({ datasourceUrl: database });
const key = randomUUID();
const email = `scale-${key}@example.test`;
const password = randomUUID();
const statuses = ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'REVIEW', 'COMPLETED', 'REJECTED'];
const reportCount = Number(process.env.BENCH_REPORT_COUNT ?? 5_000);
if (!Number.isInteger(reportCount) || reportCount < 500 || reportCount > 50_000) throw new Error('BENCH_REPORT_COUNT должен быть от 500 до 50 000.');
const requestCount = 120;
const concurrency = 8;
let server;

try {
  const passwordHash = await bcrypt.hash(password, 12);
  const inspector = await db.user.create({
    data: { email, name: 'Инспектор тестового стенда', role: 'INSPECTOR', passwordHash },
  });
  const analyst = await db.user.create({ data: { email: `analyst-${email}`, name: 'Аналитик тестового стенда', role: 'ANALYST', passwordHash } });
  const districtIds = Array.from({ length: 5 }, (_, i) => `${key}-${i}`);
  await db.district.createMany({ data: districtIds.map((id, i) => ({ id, name: `Тестовый район ${i + 1}` })) });
  await db.defectType.create({ data: { id: key, label: 'Тестовое покрытие', weight: 2 } });
  for (let offset = 0; offset < reportCount; offset += 500) {
    await db.defect.createMany({ data: Array.from({ length: Math.min(500, reportCount - offset) }, (_, index) => {
      const row = offset + index;
      return {
        typeId: key, districtId: districtIds[row % districtIds.length], authorId: inspector.id,
        requestKey: String(row), requestHash: key, status: statuses[row % statuses.length],
        description: 'Синтетическая заявка для замера чтения', address: `Тестовая улица, ${row + 1}`,
        latitude: 56.1 + row % 100 / 1000, longitude: 40.4 + row % 80 / 1000,
        createdAt: new Date(Date.now() - row % 60 * 86_400_000),
      };
    }) });
  }
  await db.$executeRaw`INSERT INTO "StatusHistory" (status, "defectId", "actorId", "createdAt")
    SELECT 'ACCEPTED', id, ${inspector.id}, "createdAt" + interval '15 minutes'
    FROM "Defect" WHERE "typeId" = ${key} AND status NOT IN ('PENDING', 'REJECTED')`;
  await db.$executeRaw`INSERT INTO "Task" ("defectId", instruction, deadline, "completedAt")
    SELECT id, 'Синтетический наряд', "createdAt" + interval '7 days',
      CASE WHEN status = 'COMPLETED' THEN "createdAt" + interval '5 days' END
    FROM "Defect" WHERE "typeId" = ${key} AND status IN ('IN_PROGRESS', 'REVIEW', 'COMPLETED')`;

  server = createApi(db, randomUUID()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function login(email) {
    const response = await fetch(base + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw new Error(`Не удалось войти на стенд. HTTP ${response.status}`);
    return (await response.json()).token;
  }
  const [token, reportsToken] = await Promise.all([login(email), login(analyst.email)]);
  const sample = await db.defect.findFirstOrThrow({ where: { typeId: key }, select: { id: true } });
  const routes = [
    ['Реестр заявок', '/reports', token],
    ['Карточка', `/reports/${sample.id}`, token],
    ['Сводка района за 30 дней', `/stats?district=${districtIds[0]}&days=30`, token],
    ['Аналитика по всему набору', '/analytics/summary', reportsToken],
  ];
  async function read(path, session) {
    const start = performance.now();
    const response = await fetch(base + path, { headers: { Authorization: `Bearer ${session}` } });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    await response.json();
    return performance.now() - start;
  }
  const results = [];
  for (const [name, path, session] of routes) {
    for (let i = 0; i < 5; i++) await read(path, session);
    const timings = [];
    for (let i = 0; i < requestCount; i += concurrency) {
      timings.push(...await Promise.all(Array.from({ length: concurrency }, () => read(path, session))));
    }
    timings.sort((a, b) => a - b);
    results.push({
      operation: name, requests: timings.length,
      p50Ms: Number(timings[Math.ceil(timings.length * .5) - 1].toFixed(1)),
      p95Ms: Number(timings[Math.ceil(timings.length * .95) - 1].toFixed(1)),
      maxMs: Number(timings.at(-1).toFixed(1)),
    });
  }
  const ruleStart = performance.now();
  const factors = inspectionPriority(4, 3, 2, 12_000);
  const ruleMs = performance.now() - ruleStart;
  if (factors.total !== 14) throw new Error('Контрольные факторы дали неожиданный приоритет.');
  console.log(JSON.stringify({ reportCount, concurrency, results, priorityExampleMs: Number(ruleMs.toFixed(3)) }, null, 2));
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  try {
    await db.defect.deleteMany({ where: { typeId: key } });
    await db.defectType.deleteMany({ where: { id: key } });
    await db.district.deleteMany({ where: { id: { startsWith: `${key}-` } } });
    await db.user.deleteMany({ where: { email: { in: [email, `analyst-${email}`] } } });
  } finally {
    await db.$disconnect();
  }
}
