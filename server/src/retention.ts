import type { Prisma, PrismaClient } from '@prisma/client';

const dayMs = 86_400_000;

export function readRetention(env: NodeJS.ProcessEnv) {
  const enabled = env.ROAD_MONITOR_DEMO_RETENTION === '1';
  const defenseDate = env.ROAD_MONITOR_DEFENSE_DATE;
  if (!defenseDate) return { enabled, closesAt: undefined };
  if (!enabled) throw new Error('Дата защиты разрешена только для отдельного учебного стенда.');
  const utc = Date.parse(`${defenseDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(defenseDate) || !Number.isFinite(utc)
    || new Date(utc).toISOString().slice(0, 10) !== defenseDate) {
    throw new Error('ROAD_MONITOR_DEFENSE_DATE должна содержать действительную дату ГГГГ-ММ-ДД.');
  }
  // Keep the data through the 30th calendar day after the defense, Moscow time.
  return { enabled, closesAt: utc + 31 * dayMs - 3 * 3_600_000 };
}

export async function cleanDemoData(db: Prisma.TransactionClient, closesAt?: number, now = Date.now()) {
  if (closesAt !== undefined && now >= closesAt) {
    // List all dependent tables explicitly. A new foreign key fails safely.
    await db.$executeRaw`TRUNCATE TABLE "AuditEntry", "MapComplaint", "PublicVote", "PushDelivery",
      "PushEvent", "PushDevice", "AuthSession", "StatusHistory", "ReportRating", "WorkSubmission",
      "WorkOrderRevision", "Task", "DefectPhoto", "Defect", "GeoFeature", "User"`;
    return;
  }
  // A daily wake-up normally runs before the agreed maximum of 30 days.
  await db.pushDevice.deleteMany({ where: { revokedAt: { lte: new Date(now - 29 * dayMs) } } });
}

export function createDemoRetention(db: PrismaClient, env: NodeJS.ProcessEnv) {
  const { enabled, closesAt } = readRetention(env);
  let nextRun = 0;
  let running: Promise<void> | undefined;
  // A warm instance also reacts to the deadline between scheduled wake-ups.
  function runIfDue() {
    if (!enabled) return;
    if (running) return running;
    const now = Date.now();
    if (now < nextRun) return;
    running = cleanDemoData(db, closesAt, now).then(() => {
      nextRun = now + 3_600_000;
      if (closesAt !== undefined && now < closesAt) nextRun = Math.min(nextRun, closesAt);
    }).finally(() => { running = undefined; });
    return running;
  }
  return { enabled, runIfDue, isClosed: () => closesAt !== undefined && Date.now() >= closesAt };
}
