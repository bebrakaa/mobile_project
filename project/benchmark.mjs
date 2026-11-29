import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { createApi } from '../server/src/api.ts';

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
const reportCount = 5_000;
const requestCount = 120;
const concurrency = 8;
let server;

try {
  const inspector = await db.user.create({
    data: { email, name: 'Инспектор тестового стенда', role: 'INSPECTOR', passwordHash: await bcrypt.hash(password, 12) },
  });
  const districtIds = Array.from({ length: 5 }, (_, i) => `${key}-${i}`);
  await db.district.createMany({ data: districtIds.map((id, i) => ({ id, name: `Тестовый район ${i + 1}` })) });
  await db.defectType.create({ data: { id: key, label: 'Тестовое покрытие', weight: 2 } });
  for (let offset = 0; offset < reportCount; offset += 500) {
    await db.defect.createMany({ data: Array.from({ length: 500 }, (_, index) => {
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

  server = createApi(db, randomUUID()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const login = await fetch(base + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw new Error(`Не удалось войти на стенд. HTTP ${login.status}`);
  const { token } = await login.json();
  const sample = await db.defect.findFirstOrThrow({ where: { typeId: key }, select: { id: true } });
  const routes = [
    ['Реестр заявок', '/reports'],
    ['Карточка', `/reports/${sample.id}`],
    ['Сводка района за 30 дней', `/stats?district=${districtIds[0]}&days=30`],
  ];
  async function read(path) {
    const start = performance.now();
    const response = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    await response.json();
    return performance.now() - start;
  }
  const results = [];
  for (const [name, path] of routes) {
    for (let i = 0; i < 5; i++) await read(path);
    const timings = [];
    for (let i = 0; i < requestCount; i += concurrency) {
      timings.push(...await Promise.all(Array.from({ length: concurrency }, () => read(path))));
    }
    timings.sort((a, b) => a - b);
    results.push({
      operation: name, requests: timings.length,
      p50Ms: Number(timings[Math.ceil(timings.length * .5) - 1].toFixed(1)),
      p95Ms: Number(timings[Math.ceil(timings.length * .95) - 1].toFixed(1)),
      maxMs: Number(timings.at(-1).toFixed(1)),
    });
  }
  console.log(JSON.stringify({ reportCount, concurrency, results }, null, 2));
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  try {
    await db.defect.deleteMany({ where: { typeId: key } });
    await db.defectType.deleteMany({ where: { id: key } });
    await db.district.deleteMany({ where: { id: { startsWith: `${key}-` } } });
    await db.user.deleteMany({ where: { email } });
  } finally {
    await db.$disconnect();
  }
}
