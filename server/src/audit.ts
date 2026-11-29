import type { Prisma } from '@prisma/client';

export function appendAudit(tx: Prisma.TransactionClient, actorId: string, action: string, subject: string, details: Prisma.InputJsonObject) {
  return tx.auditEntry.create({ data: { actorId, action, subject, details } });
}
