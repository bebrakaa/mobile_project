import type { Prisma, PrismaClient, PushKind, Status } from '@prisma/client';

async function enqueue(tx: Prisma.TransactionClient, event: {
  key: string; kind: PushKind; userId: string; defectId: number; status?: Status;
}) {
  const devices = await tx.pushDevice.findMany({ where: { userId: event.userId, revokedAt: null, user: { blockedAt: null } }, select: { id: true } });
  await tx.pushEvent.create({ data: { ...event, deliveries: { create: devices.map(device => ({ deviceId: device.id })) } } });
}

export async function recordReportChange(tx: Prisma.TransactionClient, entry: {
  defectId: number; actorId: string; status: Status; note?: string;
}, statusChanged: boolean) {
  const history = await tx.statusHistory.create({ data: entry, select: { id: true } });
  if (!statusChanged) return;
  const report = await tx.defect.findUniqueOrThrow({ where: { id: entry.defectId }, select: { authorId: true } });
  if (report.authorId !== entry.actorId) await enqueue(tx, {
    key: `history:${history.id}`, kind: 'REPORT_STATUS', userId: report.authorId, defectId: entry.defectId, status: entry.status,
  });
}

export async function enqueueOverdue(db: PrismaClient, now = new Date()) {
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ id: number; deadline: Date; inspectorId: string | null; contractorId: string | null }[]>`
      SELECT d.id, t.deadline, d."inspectorId", t."contractorId"
      FROM "Task" t JOIN "Defect" d ON d.id = t."defectId"
      WHERE t."completedAt" IS NULL AND t.deadline < ${now}
        AND t."escalatedDeadline" IS DISTINCT FROM t.deadline
      ORDER BY t.deadline, t.id LIMIT 25 FOR UPDATE OF d, t SKIP LOCKED
    `;
    for (const row of rows) {
      const recipients = new Set([row.inspectorId, row.contractorId]);
      for (const userId of recipients) {
        if (userId) await enqueue(tx, { key: `sla:${row.id}:${row.deadline.toISOString()}`, kind: 'SLA_OVERDUE', userId, defectId: row.id });
      }
      await tx.task.update({ where: { defectId: row.id }, data: { escalatedDeadline: row.deadline } });
    }
    return rows.length;
  });
}
