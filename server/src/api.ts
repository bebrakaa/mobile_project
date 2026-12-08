import bcrypt from 'bcryptjs';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { changeStatus, createReport, HttpError, nearbyReports, rateReport, reassignReport, reportDetails, saveInspection, summary, visibleTo, type Viewer } from './reports.ts';
import { inspectionInput, loginInput, registerInput, reportInput, status, transitionInput, workOrderInput, workResultInput } from './validation.ts';
import { deadlineState } from './workflow.ts';
import { issueOrder, performOrder } from './work-orders.ts';
import { bounds, geoInput, geoSelect, inspectionRoute } from './geo.ts';
import { createAdministration } from './administration.ts';
import { appendAudit } from './audit.ts';
import { createPublicMap } from './public-map.ts';
import { createAnalytics } from './analytics.ts';
import { createMapComplaintModeration } from './map-complaints.ts';

const publicUser = { id: true, email: true, name: true, role: true } as const;
const idInput = z.coerce.number().int().positive().max(2_147_483_647);
const listInput = z.object({ before: idInput.optional(), status: status.optional(), scope: z.enum(['mine', 'overdue']).optional() });
const missingUserHash = bcrypt.hashSync('background-password-check', 12);

export function createApi(db: PrismaClient, secret: string, retention?: {
  enabled: boolean; isClosed(): boolean; runIfDue(): Promise<void> | undefined;
}) {
  if (Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET должен содержать не менее 32 байт.');
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_SINGLE_PROXY === '1') app.set('trust proxy', 1);
  app.use(helmet());
  app.get('/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await retention?.runIfDue();
      await db.$queryRaw`SELECT 1`;
      if (retention?.enabled) res.set('X-Road-Monitor-Retention', retention.isClosed() ? 'closed' : 'enabled');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/api', (_req, res, next) => {
    if (retention?.isClosed()) {
      res.status(410).json({ message: 'Работа учебного стенда завершена.' });
      return;
    }
    next();
  });

  const api = express.Router();
  const auth = express.Router();
  const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 30, message: { message: 'Слишком много попыток. Попробуйте позже.' } });
  async function session(user: Viewer & { name: string; email: string }) {
    const expiresAt = new Date(Date.now() + 12 * 3_600_000);
    const active = await db.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ blockedAt: Date | null }[]>`SELECT "blockedAt" FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      if (!row || row.blockedAt) throw new HttpError(403, 'Учётная запись заблокирована.');
      await tx.authSession.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } });
      return tx.authSession.create({ data: { userId: user.id, expiresAt }, select: { id: true } });
    });
    return { user, token: jwt.sign({}, secret, { subject: user.id, jwtid: active.id, expiresIn: '12h', algorithm: 'HS256', issuer: 'road-monitor' }) };
  }

  auth.use(authLimit, express.json({ limit: '8kb' }));
  auth.post('/register', async (req, res) => {
    const { password, profile, consentVersion, ...fields } = registerInput.extend({
      profile: z.enum(['resident', 'road-user']).default('resident'),
      consentVersion: z.literal('2026-12-08'),
    }).parse(req.body);
    try {
      const user = await db.user.create({
        data: { ...fields, consentVersion, consentAcceptedAt: new Date(),
          role: profile === 'road-user' ? 'ROAD_USER' : 'RESIDENT', passwordHash: await bcrypt.hash(password, 12) }, select: publicUser,
      });
      res.status(201).json(await session(user));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HttpError(409, 'Этот адрес уже зарегистрирован.');
      }
      throw error;
    }
  });

  auth.post('/login', async (req, res) => {
    const { email, password } = loginInput.parse(req.body);
    const row = await db.user.findUnique({ where: { email }, select: { ...publicUser, passwordHash: true } });
    const matches = await bcrypt.compare(password, row?.passwordHash ?? missingUserHash);
    if (!row || !matches || Buffer.byteLength(password) > 72) throw new HttpError(401, 'Неверный email или пароль.');
    const { passwordHash: _hash, ...user } = row;
    res.json(await session(user));
  });

  app.use('/api/auth', auth);
  app.use('/api', api);
  api.use(async (req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw new HttpError(401, 'Войдите в аккаунт.');
    let id: string | undefined;
    let sessionId: string | undefined;
    try {
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'road-monitor' });
      if (typeof payload !== 'string') { id = payload.sub; sessionId = payload.jti; }
    } catch {
      throw new HttpError(401, 'Сеанс завершён. Войдите снова.');
    }
    const active = id && sessionId && await db.authSession.findFirst({
      where: { id: sessionId, userId: id, expiresAt: { gt: new Date() }, user: { blockedAt: null } },
      select: { id: true, user: { select: publicUser } },
    });
    if (!active) throw new HttpError(401, 'Сеанс завершён. Войдите снова.');
    res.locals.user = active.user;
    res.locals.sessionId = active.id;
    next();
  });
  api.use('/admin', createAdministration(db));
  api.use('/public', createPublicMap(db));
  api.use('/analytics', createAnalytics(db));
  api.use('/map-complaints', express.json({ limit: '4kb' }), createMapComplaintModeration(db));
  api.post('/logout', async (_req, res) => {
    await db.authSession.deleteMany({ where: { id: res.locals.sessionId, userId: res.locals.user.id } });
    res.sendStatus(204);
  });

  function inspector(user: Viewer) {
    if (user.role !== 'INSPECTOR') throw new HttpError(403, 'Действие доступно инспектору.');
    return user;
  }

  function contractor(user: Viewer) {
    if (user.role !== 'CONTRACTOR') throw new HttpError(403, 'Действие доступно подрядчику.');
    return user;
  }

  function geoEditor(user: Viewer) {
    if (user.role !== 'GIS') throw new HttpError(403, 'Изменение геоданных доступно ГИС-специалисту.');
    return user;
  }

  function issuer(user: Viewer) {
    if (user.role !== 'ENGINEER' && user.role !== 'ADMIN') throw new HttpError(403, 'Выдача наряда доступна инженеру и администрации.');
    return user;
  }

  api.get('/me', (_req, res) => res.json(res.locals.user));
  api.delete('/me', authLimit, express.json({ limit: '1kb' }), async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT' && user.role !== 'ROAD_USER') {
      throw new HttpError(403, 'Доступ к служебной учётной записи управляется организацией.');
    }
    const { password } = loginInput.pick({ password: true }).parse(req.body);
    const current = await db.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!current || Buffer.byteLength(password) > 72 || !await bcrypt.compare(password, current.passwordHash)) {
      throw new HttpError(400, 'Неверный пароль.');
    }
    await db.$transaction(async tx => {
      // Lock the account before collecting reports to serialize deletion with new sessions and report inserts.
      const [locked] = await tx.$queryRaw<{ role: string; passwordHash: string }[]>`
        SELECT role, "passwordHash" FROM "User" WHERE id = ${user.id} FOR UPDATE
      `;
      if (!locked) return;
      if (locked.role !== user.role || locked.passwordHash !== current.passwordHash) {
        throw new HttpError(409, 'Учётная запись изменилась. Повторите действие.');
      }
      const reports = await tx.$queryRaw<{ id: number }[]>`
        DELETE FROM "Defect" WHERE "authorId" = ${user.id} RETURNING id
      `;
      await tx.auditEntry.deleteMany({
        where: { OR: [{ actorId: user.id }, { subject: { in: [`account:${user.id}`, ...reports.map(({ id }) => `report:${id}`)] } }] },
      });
      await tx.user.delete({ where: { id: user.id } });
    });
    res.sendStatus(204);
  });
  const pushDeviceInput = z.object({ token: z.string().max(220).regex(/^(?:Expo|Exponent)PushToken\[[a-zA-Z0-9_-]+\]$/) });
  api.put('/push/device', express.json({ limit: '1kb' }), async (req, res) => {
    const user: Viewer = res.locals.user;
    const { token } = pushDeviceInput.parse(req.body);
    await db.pushDevice.upsert({ where: { token }, create: { token, userId: user.id }, update: { userId: user.id, revokedAt: null } });
    res.sendStatus(204);
  });
  api.delete('/push/device', express.json({ limit: '1kb' }), async (req, res) => {
    const user: Viewer = res.locals.user;
    const { token } = pushDeviceInput.parse(req.body);
    await db.pushDevice.updateMany({ where: { token, userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    res.sendStatus(204);
  });
  api.get('/catalog', async (_req, res) => {
    const [types, districts] = await Promise.all([
      db.defectType.findMany({ orderBy: { label: 'asc' } }), db.district.findMany({ orderBy: { name: 'asc' } }),
    ]);
    res.json({ types, districts });
  });
  api.get('/reports', async (req, res) => {
    const query = listInput.parse(req.query);
    const user: Viewer = res.locals.user;
    if (query.scope === 'mine') inspector(user);
    const rows = await db.defect.findMany({
      where: {
        status: query.status, id: query.before && { lt: query.before },
        inspectorId: query.scope === 'mine' ? user.id : undefined,
        AND: [visibleTo(user), ...(query.scope === 'overdue' ? [{ task: { is: { completedAt: null, deadline: { lt: new Date() } } } }] : [])],
      },
      take: 31, orderBy: { id: 'desc' }, select: summary,
    });
    const items = rows.slice(0, 30).map(row => ({ ...row, deadlineState: deadlineState(row.task) }));
    res.json({ items, before: rows.length > 30 ? items.at(-1)?.id : null });
  });
  api.get('/map', async (_req, res) => {
    const rows = await db.defect.findMany({
      where: visibleTo(res.locals.user),
      orderBy: { id: 'desc' }, take: 200,
      select: { id: true, latitude: true, longitude: true, status: true, type: { select: { label: true } } },
    });
    res.json(rows);
  });
  const latitude = z.coerce.number().min(-85).max(85);
  const longitude = z.coerce.number().min(-180).max(180);
  const viewport = z.object({ west: longitude.default(40.23), south: latitude.default(55.98),
    east: longitude.default(40.59), north: latitude.default(56.28) })
    .refine(box => box.east > box.west && box.north > box.south && box.east - box.west <= 1 && box.north - box.south <= 1);
  api.get('/geo/features', async (req, res) => {
    const { west, south, east, north } = viewport.parse(req.query);
    const rows = await db.geoFeature.findMany({ where: { west: { lte: east }, east: { gte: west }, south: { lte: north }, north: { gte: south } },
      select: geoSelect, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 251 });
    const managed = res.locals.user.role === 'GIS';
    const features = rows.slice(0, 250).map(({ contractorId, wearFactors, ...row }) => ({ ...row,
      contractorId: managed ? contractorId : null, wearFactors: managed ? wearFactors : null,
    }));
    res.json({ features, limited: rows.length > 250 });
  });
  const geoJson = express.json({ limit: '64kb' });
  api.post('/geo/features', geoJson, async (req, res) => {
    const user = geoEditor(res.locals.user);
      const row = await saveFeature(geoInput.parse(req.body), user.id);
    res.status(201).json(row);
  });
  api.put('/geo/features/:id', geoJson, async (req, res) => {
    const user = geoEditor(res.locals.user);
    const row = await saveFeature(geoInput.parse(req.body), user.id, z.uuid().parse(req.params.id));
    res.json(row);
  });
  async function saveFeature(input: z.output<typeof geoInput>, editorId: string, id?: string) {
    const contractorId = input.kind === 'ZONE' ? input.contractorId : null;
    const data = { kind: input.kind, name: input.name, category: input.category, geometry: input.geometry,
      ...bounds(input.geometry), contractorId, startMeter: input.kind === 'ROAD' ? input.startMeter : null,
      roadWeight: input.kind === 'ROAD' ? input.roadWeight : null, traffic: input.kind === 'ROAD' ? input.traffic : null,
      wearFactors: input.kind === 'ASSET' && input.wearFactors ? input.wearFactors : Prisma.DbNull, editorId };
    return db.$transaction(async tx => {
      if (contractorId && !await tx.user.findFirst({ where: { id: contractorId, role: 'CONTRACTOR' }, select: { id: true } })) {
        throw new HttpError(422, 'Выберите подрядчика из справочника.');
      }
      let row;
      if (id) {
        if (!input.version) throw new HttpError(400, 'Укажите версию геообъекта.');
        const { count } = await tx.geoFeature.updateMany({ where: { id, kind: input.kind, version: input.version }, data: { ...data, version: { increment: 1 } } });
        if (!count) throw new HttpError(409, 'Обновите пространственный справочник перед редактированием.');
        row = await tx.geoFeature.findUniqueOrThrow({ where: { id }, select: geoSelect });
      } else row = await tx.geoFeature.create({ data, select: geoSelect });
      await tx.geoDataset.upsert({ where: { id: 1 }, create: { id: 1 }, update: { revision: { increment: 1 } } });
      await appendAudit(tx, editorId, id ? 'GEOMETRY_UPDATED' : 'GEOMETRY_CREATED', `geo:${row.id}`, { kind: row.kind, name: row.name, version: row.version });
      return row;
    });
  }
  api.get('/inspection-route', async (req, res) => {
    const user = inspector(res.locals.user);
    const start = z.object({ latitude: latitude.default(56.129), longitude: longitude.default(40.407) }).parse(req.query);
    const points = await db.defect.findMany({
      where: { inspectorId: user.id, status: 'ACCEPTED' }, take: 101, orderBy: { id: 'asc' },
      select: { id: true, latitude: true, longitude: true, address: true },
    });
    res.json({ start, points: inspectionRoute(points.slice(0, 100), start), limited: points.length > 100 });
  });
  api.get('/stats', async (req, res) => {
    const user: Viewer = res.locals.user;
    if (!['INSPECTOR', 'ANALYST', 'ADMIN'].includes(user.role)) throw new HttpError(403, 'Сводка доступна инспектору, аналитику и администрации.');
    const { district, days } = z.object({
      district: z.string().min(1).max(60).optional(),
      days: z.enum(['7', '30']).optional(),
    }).parse(req.query);
    const now = new Date();
    const area: Prisma.DefectWhereInput = {
      districtId: district === 'unassigned' ? null : district,
      createdAt: days ? { gte: new Date(now.getTime() - Number(days) * 86_400_000) } : undefined,
    };
    const [rows, overdue, districts] = await Promise.all([
      db.defect.groupBy({ by: ['status'], where: area, _count: { _all: true } }),
      db.task.count({ where: { defect: area, completedAt: null, deadline: { lt: now } } }),
      db.district.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    res.json({ counts: Object.fromEntries(rows.map(row => [row.status, row._count._all])), overdue, districts });
  });
  api.get('/inspectors', async (_req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'MODERATOR') inspector(user);
    res.json(await db.user.findMany({
      where: { role: 'INSPECTOR', blockedAt: null, id: { not: user.id } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true },
    }));
  });
  api.get('/contractors', async (_req, res) => {
    if (res.locals.user.role !== 'GIS') issuer(res.locals.user);
    res.json(await db.user.findMany({ where: { role: 'CONTRACTOR', blockedAt: null }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true } }));
  });
  api.patch('/reports/:id/inspector', express.json({ limit: '8kb' }), async (req, res) => {
    const user = inspector(res.locals.user);
    const id = idInput.parse(req.params.id);
    const { inspectorId, version } = z.object({ inspectorId: z.uuid(), version: idInput }).parse(req.body);
    await reassignReport(db, id, user.id, inspectorId, version);
    res.json(await reportDetails(db, id, user));
  });
  api.get('/updates', async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT') throw new HttpError(403, 'Раздел доступен заявителю.');
    const { before } = z.object({ before: idInput.optional() }).parse(req.query);
    const owner = { defect: { authorId: user.id }, actorId: { not: user.id } };
    const [rows, unread] = await Promise.all([
      db.statusHistory.findMany({
        where: { ...owner, id: before && { lt: before } }, take: 31, orderBy: { id: 'desc' },
        select: {
          id: true, status: true, createdAt: true, readAt: true, note: true,
          defect: { select: { id: true, address: true } },
        },
      }),
      db.statusHistory.count({ where: { ...owner, readAt: null } }),
    ]);
    const items = rows.slice(0, 30);
    res.json({ items, unread, before: rows.length > 30 ? items.at(-1)?.id : null });
  });
  api.patch('/updates/:id/read', async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT') throw new HttpError(403, 'Раздел доступен заявителю.');
    const where = { id: idInput.parse(req.params.id), defect: { authorId: user.id }, actorId: { not: user.id } };
    const { count } = await db.statusHistory.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } });
    if (!count && !await db.statusHistory.findFirst({ where, select: { id: true } })) {
      throw new HttpError(404, 'Обновление не найдено.');
    }
    res.sendStatus(204);
  });
  api.post('/reports/:id/rating', express.json({ limit: '8kb' }), async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT') throw new HttpError(403, 'Оценить работу может автор заявки.');
    const rating = z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().min(1).max(500).optional() }).parse(req.body);
    res.json(await rateReport(db, idInput.parse(req.params.id), user.id, rating));
  });
  api.get('/reports/:id', async (req, res) => {
    res.json(await reportDetails(db, idInput.parse(req.params.id), res.locals.user));
  });
  api.get('/reports/request/:key', async (req, res) => {
    const user: Viewer = res.locals.user;
    const requestKey = z.uuid().parse(req.params.key);
    const row = await db.defect.findUnique({
      where: { authorId_requestKey: { authorId: user.id, requestKey } }, select: { id: true },
    });
    if (!row) throw new HttpError(404, 'Заявка ещё не сохранена.');
    res.json({ id: row.id });
  });
  api.get('/reports/:id/nearby', async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'MODERATOR') throw new HttpError(403, 'Модератор проверяет дубликаты.');
    res.json(await nearbyReports(db, idInput.parse(req.params.id)));
  });
  api.get('/reports/:id/photos/:photoId', async (req, res) => {
    const photo = await db.defectPhoto.findFirst({
      where: { id: z.uuid().parse(req.params.photoId), defect: { id: idInput.parse(req.params.id), ...visibleTo(res.locals.user) } },
      select: { mime: true, data: true },
    });
    if (!photo) throw new HttpError(404, 'Фотография не найдена.');
    res.set('Cache-Control', 'private, no-store').type(photo.mime).send(Buffer.from(photo.data));
  });

  const json = express.json({ limit: '6mb' });
  api.put('/reports/:id/work', express.json({ limit: '8kb' }), async (req, res) => {
    const user = issuer(res.locals.user);
    const id = idInput.parse(req.params.id);
    await issueOrder(db, id, user, workOrderInput.parse(req.body));
    res.json(await reportDetails(db, id, user));
  });
  api.put('/reports/:id/inspection', json, async (req, res) => {
    const user = inspector(res.locals.user);
    const id = idInput.parse(req.params.id);
    await saveInspection(db, id, user.id, inspectionInput.parse(req.body));
    res.json(await reportDetails(db, id, user));
  });
  api.post('/reports/:id/work/accept', express.json({ limit: '1kb' }), async (req, res) => {
    const user = contractor(res.locals.user);
    const id = idInput.parse(req.params.id);
    const { version } = z.object({ version: z.number().int().positive() }).parse(req.body);
    await performOrder(db, id, user, version);
    res.json(await reportDetails(db, id, user));
  });
  api.post('/reports/:id/work/result', json, async (req, res) => {
    const user = contractor(res.locals.user);
    const id = idInput.parse(req.params.id);
    const result = workResultInput.parse(req.body);
    await performOrder(db, id, user, result.version, result);
    res.json(await reportDetails(db, id, user));
  });
  api.post('/reports', json, async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT') throw new HttpError(403, 'Подать заявку может житель.');
    const result = await createReport(db, user.id, reportInput.parse(req.body));
    res.status(result.created ? 201 : 200).json(await reportDetails(db, result.id, user));
  });
  api.patch('/reports/:id/status', json, async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'MODERATOR' && user.role !== 'INSPECTOR') throw new HttpError(403, 'Изменение статуса недоступно для этой роли.');
    const id = idInput.parse(req.params.id);
    await changeStatus(db, id, user, transitionInput.parse(req.body));
    res.json(await reportDetails(db, id, user));
  });

  app.use((_req, res) => { res.status(404).json({ message: 'Страница API не найдена.' }); });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof z.ZodError) {
      const fields = error.issues.map(issue => ({ field: issue.path.join('.'), message: issue.message }));
      res.status(400).json({ message: 'Проверьте поля запроса.', fields });
    } else if (error instanceof HttpError) {
      res.status(error.status).json({ message: error.message });
    } else if (error.status === 413 || error.type === 'entity.parse.failed') {
      res.status(error.status).json({ message: 'Запрос слишком большой или содержит некорректные данные.' });
    } else {
      console.error('API error', error.code ?? error.name);
      res.status(500).json({ message: 'Сервер временно не может выполнить запрос.' });
    }
  };
  app.use(errors);
  return app;
}
