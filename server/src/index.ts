import { PrismaClient } from '@prisma/client';
import { createApi } from './api.ts';
import { startPushWorker } from './push-worker.ts';

const db = new PrismaClient();
const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '0.0.0.0';
const app = createApi(db, process.env.JWT_SECRET ?? '');
await db.$connect();
const stopPush = startPushWorker(db, process.env.PUSH_ENABLED === '1');
const server = app.listen(port, host, () => console.log(`Road Monitor API is listening on ${host}:${port}`));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => { void stopPush().finally(() => db.$disconnect()); });
  });
}
