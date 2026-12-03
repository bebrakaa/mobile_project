import { PrismaClient } from '@prisma/client';
import { createApi } from './api.ts';
import { startPushWorker } from './push-worker.ts';
import { createDemoRetention } from './retention.ts';

const db = new PrismaClient();
const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '0.0.0.0';
const retention = createDemoRetention(db, process.env);
const app = createApi(db, process.env.JWT_SECRET ?? '', retention);
await db.$connect();
await retention.runIfDue();
const retentionTimer = retention.enabled ? setInterval(() => {
  void retention.runIfDue()?.catch(() => console.error('Demo data retention cleanup failed'));
}, 60_000) : undefined;
const stopPush = startPushWorker(db, process.env.PUSH_ENABLED === '1');
const server = app.listen(port, host, () => console.log(`Road Monitor API is listening on ${host}:${port}`));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    clearInterval(retentionTimer);
    server.close(() => { void stopPush().finally(() => db.$disconnect()); });
  });
}
