import { Router } from 'express';
import { MapComplaintReason, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { appendAudit } from './audit.ts';
import { HttpError, type Viewer } from './reports.ts';

const idInput = z.coerce.number().int().positive().max(2_147_483_647);
const submission = z.object({ reason: z.enum(MapComplaintReason), note: z.string().trim().max(500).optional() });
const resolution = z.object({ action: z.enum(['KEEP', 'HIDE']), decision: z.string().trim().min(3).max(500) });

export async function fileMapComplaint(db: PrismaClient, userId: string, reportId: unknown, body: unknown) {
  const id = idInput.parse(reportId);
  const { reason, note } = submission.parse(body);
  return db.$transaction(async tx => {
    const existing = await tx.mapComplaint.findUnique({ where: { defectId_reporterId: { defectId: id, reporterId: userId } },
      select: { status: true } });
    if (existing) return existing;
    const [point] = await tx.$queryRaw<{ id: number }[]>`
      SELECT id FROM "Defect" WHERE id = ${id} AND "isPublic" AND status NOT IN ('PENDING', 'REJECTED') FOR SHARE
    `;
    if (!point) throw new HttpError(404, 'Публичная отметка не найдена.');
    await tx.mapComplaint.createMany({ data: [{ defectId: id, reporterId: userId, reason, note: note || null }], skipDuplicates: true });
    return tx.mapComplaint.findUniqueOrThrow({ where: { defectId_reporterId: { defectId: id, reporterId: userId } }, select: { status: true } });
  });
}

export function createMapComplaintModeration(db: PrismaClient) {
  const router = Router();
  router.use((_req, res, next) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'MODERATOR' && user.role !== 'ADMIN') throw new HttpError(403, 'Обработка жалоб доступна модератору и администратору.');
    next();
  });

  router.get('/', async (_req, res) => {
    const items = await db.mapComplaint.findMany({
      where: { status: 'PENDING' }, orderBy: { id: 'asc' }, take: 30,
      select: { id: true, defectId: true, reason: true, note: true, createdAt: true,
        defect: { select: { isPublic: true, type: { select: { label: true } }, latitude: true, longitude: true } } },
    });
    res.json(items);
  });

  router.patch('/:id', async (req, res) => {
    const actor: Viewer = res.locals.user;
    const id = idInput.parse(req.params.id);
    const { action, decision } = resolution.parse(req.body);
    await db.$transaction(async tx => {
      const complaint = await tx.mapComplaint.findUnique({ where: { id }, select: { defectId: true } });
      if (!complaint) throw new HttpError(404, 'Жалоба не найдена.');
      const defectId = complaint.defectId;
      await tx.$queryRaw`SELECT id FROM "Defect" WHERE id = ${defectId} FOR UPDATE`;
      const data = { status: action === 'HIDE' ? 'HIDDEN' : 'KEPT', decision, resolvedAt: new Date() } as const;
      const changed = await tx.mapComplaint.updateMany({ where: { id, status: 'PENDING' }, data });
      if (!changed.count) throw new HttpError(409, 'Жалоба уже рассмотрена. Обновите очередь.');
      if (action === 'HIDE') {
        await tx.defect.update({ where: { id: defectId }, data: { isPublic: false, version: { increment: 1 } } });
        await tx.mapComplaint.updateMany({ where: { defectId, status: 'PENDING' }, data });
      }
      await appendAudit(tx, actor.id, 'MAP_COMPLAINT_RESOLVED', `report:${defectId}`, { complaintId: id, action });
    });
    res.sendStatus(204);
  });
  return router;
}
