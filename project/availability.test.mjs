import assert from 'node:assert/strict';
import test from 'node:test';
import { probe, summarize } from './availability.mjs';

const target = 'https://monitor.example.test/health';

test('проверка отличает ответ API от HTML, ошибки БД и сетевого сбоя', async () => {
  assert.equal((await probe(target, async () => Response.json({ status: 'ok' }))).ok, true);
  assert.equal((await probe(target, async () => new Response('<html/>'))).failure, 'health-response');
  assert.equal((await probe(target, async () => Response.json({ status: 'ok' }, { status: 503 }))).ok, false);
  assert.equal((await probe(target, async () => { throw new Error('timeout'); })).failure, 'connection');
  await assert.rejects(probe('http://monitor.example.test/health'), /HTTPS/);
});

test('неполный месяц и дубли не выдают ложного подтверждения 99%', () => {
  const records = [{ time: '2026-02-01T00:00:00Z', target, ok: true }, { time: '2026-02-01T00:04:00Z', target, ok: false },
    { time: '2026-02-01T00:05:00Z', target, ok: true }];
  const result = summarize(records, '2026-02', new Date('2026-03-01'));
  assert.equal(result.expected, 8064);
  assert.equal(result.missing, 8062);
  assert.equal(result.observedAvailabilityPercent, 50);
  assert.equal(result.meets99Percent, null);
  assert.throws(() => summarize([...records, { ...records[0], target: 'https://other.example.test/health' }], '2026-02'), /один стенд/);
});

test('для полного месяца проверяется порог без округления', () => {
  const start = Date.parse('2026-02-01T00:00:00Z');
  const records = Array.from({ length: 8064 }, (_, i) => ({ time: new Date(start + i * 300_000).toISOString(), target, ok: i >= 80 }));
  const end = new Date('2026-03-01');
  assert.equal(summarize(records, '2026-02', end).meets99Percent, true);
  records[80].ok = false;
  assert.equal(summarize(records, '2026-02', end).meets99Percent, false);
});
