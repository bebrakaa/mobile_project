import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { crc32, deflateSync } from 'node:zlib';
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

function fixtureImage() {
  function chunk(name, contents) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(contents.length);
    header.write(name, 4);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), contents])));
    return Buffer.concat([header, contents, checksum]);
  }
  const width = 640;
  const height = 360;
  const stride = width * 3 + 1;
  const pixels = randomBytes(stride * height);
  for (let row = 0; row < height; row++) pixels[row * stride] = 0;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function measure(name, operation, count = requestCount) {
  const timings = [];
  for (let i = 0; i < count; i += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, count - i) }, async (_, offset) => {
      const start = performance.now();
      await operation(i + offset);
      return performance.now() - start;
    });
    timings.push(...await Promise.all(batch));
  }
  timings.sort((a, b) => a - b);
  return { operation: name, requests: count,
    p50Ms: Number(timings[Math.ceil(count * .5) - 1].toFixed(1)),
    p95Ms: Number(timings[Math.ceil(count * .95) - 1].toFixed(1)), maxMs: Number(timings.at(-1).toFixed(1)) };
}

try {
  const passwordHash = await bcrypt.hash(password, 12);
  const inspector = await db.user.create({
    data: { email, name: 'Инспектор тестового стенда', role: 'INSPECTOR', passwordHash },
  });
  const analyst = await db.user.create({ data: { email: `analyst-${email}`, name: 'Аналитик тестового стенда', role: 'ANALYST', passwordHash } });
  const resident = await db.user.create({ data: { email: `resident-${email}`, name: 'Житель тестового стенда', passwordHash } });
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
  const [token, reportsToken, residentToken] = await Promise.all([login(email), login(analyst.email), login(resident.email)]);
  const sample = await db.defect.findFirstOrThrow({ where: { typeId: key }, select: { id: true } });
  const routes = [
    ['Реестр заявок', '/reports', token],
    ['Карточка', `/reports/${sample.id}`, token],
    ['Сводка района за 30 дней', `/stats?district=${districtIds[0]}&days=30`, token],
    ['Аналитика по всему набору', '/analytics/summary', reportsToken],
  ];
  async function read(path, session) {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${session}` } });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    await response.json();
  }
  const results = [];
  for (const [name, path, session] of routes) {
    for (let i = 0; i < 5; i++) await read(path, session);
    results.push(await measure(name, () => read(path, session)));
  }
  const image = fixtureImage();
  const imageBase64 = image.toString('base64');
  const inputs = Array.from({ length: 40 }, (_, index) => ({ requestKey: randomUUID(), typeId: key, districtId: districtIds[0],
    description: 'Синтетическая заявка для замера записи', address: `Испытательная улица, ${index + 1}`,
    latitude: 56.129, longitude: 40.407, photo: imageBase64 }));
  const published = [];
  async function submit(index, expectedStatus) {
    const response = await fetch(`${base}/reports`, { method: 'POST', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${residentToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(inputs[index]) });
    if (response.status !== expectedStatus) throw new Error(`Подача: ожидается HTTP ${expectedStatus}, получен ${response.status}.`);
    return response.json();
  }
  results.push(await measure('Подача заявки с PNG', async index => { published[index] = await submit(index, 201); }, inputs.length));
  results.push(await measure('Повтор подачи с исходным ключом', async index => {
    const report = await submit(index, 200);
    if (report.id !== published[index].id) throw new Error('Сервер вернул новый идентификатор при повторе.');
  }, inputs.length));
  const residentCount = await db.defect.count({ where: { authorId: resident.id } });
  if (residentCount !== inputs.length) throw new Error(`Ожидалось ${inputs.length} заявок, сохранено ${residentCount}.`);
  results.push(await measure('Чтение защищённого фото', async index => {
    const item = published[index % published.length];
    const response = await fetch(`${base}/reports/${item.id}/photos/${item.photos[0].id}`, {
      headers: { Authorization: `Bearer ${residentToken}` }, signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok || response.headers.get('content-type') !== 'image/png' || !image.equals(Buffer.from(await response.arrayBuffer()))) {
      throw new Error('Сохранённая фотография отличается от исходного PNG.');
    }
  }));
  const ruleStart = performance.now();
  const factors = inspectionPriority(4, 3, 2, 12_000);
  const ruleMs = performance.now() - ruleStart;
  if (factors.total !== 14) throw new Error('Контрольные факторы дали неожиданный приоритет.');
  console.log(JSON.stringify({ reportCount, concurrency, imageBytes: image.length, residentCount, results, priorityExampleMs: Number(ruleMs.toFixed(3)) }, null, 2));
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  try {
    await db.defect.deleteMany({ where: { typeId: key } });
    await db.defectType.deleteMany({ where: { id: key } });
    await db.district.deleteMany({ where: { id: { startsWith: `${key}-` } } });
    await db.user.deleteMany({ where: { email: { in: [email, `analyst-${email}`, `resident-${email}`] } } });
  } finally {
    await db.$disconnect();
  }
}
