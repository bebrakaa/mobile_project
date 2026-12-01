import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { probe } from './availability.mjs';

const [target, output] = process.argv.slice(2);
if (!target || !output) throw new Error('Укажите HTTPS-адрес /health и путь к журналу JSONL.');
const file = resolve(output);
await mkdir(dirname(file), { recursive: true });
let stopping = false;
let wake;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { stopping = true; wake?.(); });
}
while (!stopping) {
  const result = await probe(target);
  await appendFile(file, JSON.stringify(result) + '\n');
  console.log(result.time, result.ok ? 'OK' : 'FAIL', result.durationMs + ' ms');
  if (stopping) break;
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 300_000 - Date.now() % 300_000);
    wake = () => { clearTimeout(timer); resolve(); };
  });
}
