import { Router, json } from 'express';
import { Prisma, type PrismaClient, type Status } from '@prisma/client';
import { z } from 'zod';
import { HttpError, type Viewer } from './reports.ts';
import { fileMapComplaint } from './map-complaints.ts';

const available = { isPublic: true, status: { notIn: ['PENDING', 'REJECTED'] } } satisfies Prisma.DefectWhereInput;

export function createPublicMap(db: PrismaClient) {
  const router = Router();
  router.use((_req, res, next) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT' && user.role !== 'ROAD_USER') throw new HttpError(403, 'Голосование и публичная карта доступны гражданским аккаунтам.');
    next();
  });
  router.get('/map', async (_req, res) => {
    const user: Viewer = res.locals.user;
    const rows = await db.defect.findMany({ where: available, take: 201, orderBy: { id: 'desc' },
      select: { id: true, latitude: true, longitude: true, status: true, type: { select: { label: true } },
        votes: { where: { userId: user.id }, select: { userId: true } }, _count: { select: { votes: true } },
        mapComplaints: { where: { reporterId: user.id }, select: { status: true } } },
    });
    res.json({ points: rows.slice(0, 200).map(({ votes, mapComplaints, _count, latitude, longitude, ...row }) => ({ ...row,
      latitude: Number(latitude.toFixed(4)), longitude: Number(longitude.toFixed(4)), votes: _count.votes, voted: votes.length === 1,
      complaintStatus: mapComplaints[0]?.status,
    })), limited: rows.length > 200 });
  });
  router.post('/reports/:id/complaints', json({ limit: '4kb' }), async (req, res) => {
    const user: Viewer = res.locals.user;
    res.json(await fileMapComplaint(db, user.id, req.params.id, req.body));
  });
  router.post('/reports/:id/vote', async (req, res) => {
    const user: Viewer = res.locals.user;
    const id = z.coerce.number().int().positive().max(2_147_483_647).parse(req.params.id);
    const votes = await db.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ status: Status }[]>`SELECT status FROM "Defect"
        WHERE id = ${id} AND "isPublic" AND status NOT IN ('PENDING', 'REJECTED') FOR SHARE`;
      if (!row) throw new HttpError(404, 'Публичная точка не найдена.');
      if (row.status === 'COMPLETED') throw new HttpError(422, 'Работы уже завершены.');
      await tx.publicVote.createMany({ data: [{ defectId: id, userId: user.id }], skipDuplicates: true });
      return tx.publicVote.count({ where: { defectId: id } });
    });
    res.json({ votes, voted: true });
  });
  return router;
}
