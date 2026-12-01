import { performance } from 'node:perf_hooks';

const base = new URL(process.env.API_URL ?? '');
if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
  throw new Error('Укажите API_URL как HTTPS-адрес сервера без пути и учётных данных.');
}
if (!process.env.TEST_EMAIL || !process.env.TEST_PASSWORD) throw new Error('Укажите данные отдельного тестового жителя.');
async function request(path, token, body) {
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' on ' + path);
  return response.json();
}
const token = (await request('/api/auth/login', undefined, {
  email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD,
})).token;
const reports = await request('/api/reports', token);
if (!reports.items?.length) throw new Error('Нужна как минимум одна заявка тестового жителя.');
const paths = ['/api/reports', '/api/reports/' + reports.items[0].id, '/api/catalog'];
const results = [];
for (const path of paths) {
  await request(path, token);
  const values = [];
  for (let i = 0; i < 10; i++) {
    const started = performance.now();
    await request(path, token);
    values.push(performance.now() - started);
  }
  values.sort((a, b) => a - b);
  results.push({ path, count: values.length, p50Ms: Math.round(values[4]), p95Ms: Math.round(values[9]), maxMs: Math.round(values[9]) });
}
console.log(JSON.stringify({ time: new Date().toISOString(), base: base.origin, warm: true, concurrency: 1, results }, null, 2));
