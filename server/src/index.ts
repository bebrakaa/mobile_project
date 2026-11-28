import { PrismaClient } from '@prisma/client';
import { createApi } from './api.ts';

const db = new PrismaClient();
const port = Number(process.env.PORT ?? 4000);
const app = createApi(db, process.env.JWT_SECRET ?? '');
await db.$connect();
const server = app.listen(port, () => console.log(`Road Monitor API is listening on port ${port}`));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => { void db.$disconnect(); });
  });
}
