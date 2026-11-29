import bcrypt from 'bcryptjs';
import { Router, json } from 'express';
import { Prisma, Role, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { HttpError, type Viewer } from './reports.ts';
import { registerInput } from './validation.ts';
import { appendAudit } from './audit.ts';

const accountFields = { id: true, name: true, email: true, role: true, blockedAt: true } as const;

export function createAdministration(db: PrismaClient) {
  const router = Router();
  router.use(json({ limit: '8kb' }), (_req, res, next) => {
    if ((res.locals.user as Viewer).role !== 'ADMIN') throw new HttpError(403, 'Раздел доступен администрации.');
    next();
  });
  router.get('/accounts', async (req, res) => {
    const { after, search } = z.object({ after: z.uuid().optional(), search: z.string().trim().max(100).optional() }).parse(req.query);
    const records = await db.user.findMany({ where: { id: after ? { gt: after } : undefined,
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }] } : {}) },
      select: accountFields, orderBy: { id: 'asc' }, take: 31 });
    res.json({ accounts: records.slice(0, 30), after: records.length > 30 ? records[29].id : null });
  });
  router.post('/accounts', async (req, res) => {
    const actor: Viewer = res.locals.user;
    const { password, ...fields } = registerInput.extend({ role: z.enum(Role).refine(role => role !== 'ADMIN') }).parse(req.body);
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const account = await db.$transaction(async tx => {
        const created = await tx.user.create({ data: { ...fields, passwordHash }, select: accountFields });
        await appendAudit(tx, actor.id, 'ACCOUNT_CREATED', `account:${created.id}`, { role: created.role, name: created.name });
        return created;
      });
      res.status(201).json(account);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new HttpError(409, 'Этот адрес уже зарегистрирован.');
      throw error;
    }
  });
  router.patch('/accounts/:id', async (req, res) => {
    const actor: Viewer = res.locals.user;
    const id = z.uuid().parse(req.params.id);
    const input = z.object({ blocked: z.boolean(), note: z.string().trim().min(3).max(300) }).parse(req.body);
    const account = await db.$transaction(async tx => {
      const [current] = await tx.$queryRaw<{ id: string; role: Role; blockedAt: Date | null }[]>`
        SELECT id, role, "blockedAt" FROM "User" WHERE id = ${id} FOR UPDATE
      `;
      if (!current) throw new HttpError(404, 'Аккаунт не найден.');
      if (current.role === 'ADMIN') throw new HttpError(403, 'Статус администратора управляется владельцем развёртывания.');
      if (!!current.blockedAt !== input.blocked) {
        await tx.user.update({ where: { id }, data: { blockedAt: input.blocked ? new Date() : null } });
        if (input.blocked) {
          await tx.authSession.deleteMany({ where: { userId: id } });
          await tx.pushDevice.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        }
        await appendAudit(tx, actor.id, input.blocked ? 'ACCOUNT_BLOCKED' : 'ACCOUNT_UNBLOCKED', `account:${id}`, { note: input.note });
      }
      return tx.user.findUniqueOrThrow({ where: { id }, select: accountFields });
    });
    res.json(account);
  });
  router.get('/audit', async (req, res) => {
    const { before } = z.object({ before: z.coerce.number().int().positive().max(2_147_483_647).optional() }).parse(req.query);
    const rows = await db.auditEntry.findMany({ where: { id: before ? { lt: before } : undefined },
      select: { id: true, action: true, subject: true, details: true, createdAt: true, actor: { select: { name: true } } },
      orderBy: { id: 'desc' }, take: 31 });
    res.json({ rows: rows.slice(0, 30), before: rows.length > 30 ? rows[29].id : null });
  });
  router.put('/catalog/:id', async (req, res) => {
    const actor: Viewer = res.locals.user;
    const id = z.string().max(60).regex(/^[a-z][a-z0-9-]*$/).parse(req.params.id);
    const input = z.object({ label: z.string().trim().min(2).max(80), weight: z.int().min(1).max(20),
      rateKopecks: z.int().min(1).max(100_000_000) }).parse(req.body);
    const entry = await db.$transaction(async tx => {
      const type = await tx.defectType.upsert({ where: { id }, create: { id, ...input }, update: input });
      await appendAudit(tx, actor.id, 'CATALOG_SAVED', `catalog:${id}`, input);
      return type;
    });
    res.json(entry);
  });
  return router;
}
