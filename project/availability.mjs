import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const intervalMs = 5 * 60_000;

export async function probe(target, request = fetch, now = new Date()) {
  const url = new URL(target);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/health')) {
    throw new Error('Укажите HTTPS-адрес /health без параметров и учётных данных.');
  }
  let status = null;
  let ok = false;
  let failure = null;
  const start = performance.now();
  try {
    const response = await request(url, { signal: AbortSignal.timeout(8_000), redirect: 'error', cache: 'no-store' });
    status = response.status;
    ok = status === 200 && (await response.json())?.status === 'ok';
    if (!ok) failure = 'health-response';
  } catch {
    failure = status === null ? 'connection' : 'health-response';
  }
  return { time: now.toISOString(), target: url.href, ok, status, failure, durationMs: Math.round(performance.now() - start) };
}

export function summarize(records, month, now = new Date()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Месяц задаётся как YYYY-MM в UTC.');
  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const expected = (end - start) / intervalMs;
  const samples = new Map();
  let target;
  for (const record of records) {
    const time = Date.parse(record.time);
    if (!Number.isFinite(time) || typeof record.ok !== 'boolean' || typeof record.target !== 'string') throw new Error('Некорректная строка журнала.');
    if (time < +start || time >= +end || time > +now) continue;
    if (target && record.target !== target) throw new Error('В одном отчёте должен быть только один стенд.');
    target = record.target;
    const slot = Math.floor((time - start) / intervalMs);
    samples.set(slot, (samples.get(slot) ?? true) && record.ok);
  }
  const uptime = [...samples.values()].filter(Boolean).length;
  const downtime = samples.size - uptime;
  const missing = expected - samples.size;
  const complete = now >= end && missing === 0;
  return { month, target: target ?? null, expected, uptime, downtime, missing,
    observedAvailabilityPercent: samples.size ? 100 * uptime / samples.size : null,
    complete, meets99Percent: complete ? 100 * uptime >= 99 * expected : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, value, month] = process.argv.slice(2);
  if (command === 'probe' && value && !month) {
    const result = await probe(value);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } else if (command === 'month' && value && month) {
    const records = (await readFile(value, 'utf8')).split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
    console.log(JSON.stringify(summarize(records, month), null, 2));
  } else {
    throw new Error('Использование: availability.mjs probe URL или availability.mjs month LOG YYYY-MM.');
  }
}
