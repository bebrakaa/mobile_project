import bcrypt from 'bcryptjs';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { changeStatus, createReport, HttpError, nearbyReports, reportDetails, summary, visibleTo, type Viewer } from './reports.ts';
import { loginInput, registerInput, reportInput, status, transitionInput } from './validation.ts';
import { deadlineState } from './workflow.ts';

const publicUser = { id: true, email: true, name: true, role: true } as const;
const idInput = z.coerce.number().int().positive().max(2_147_483_647);
const listInput = z.object({ before: idInput.optional(), status: status.optional() });
const missingUserHash = bcrypt.hashSync('background-password-check', 12);

export function createApi(db: PrismaClient, secret: string) {
  if (Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET должен содержать не менее 32 байт.');
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.get('/health', async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  const auth = express.Router();
  const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 30, message: { message: 'Слишком много попыток. Попробуйте позже.' } });
  const session = (user: Viewer & { name: string; email: string }) => ({
    user,
    token: jwt.sign({}, secret, { subject: user.id, expiresIn: '12h', algorithm: 'HS256', issuer: 'road-monitor' }),
  });

  auth.use(authLimit, express.json({ limit: '8kb' }));
  auth.post('/register', async (req, res) => {
    const { password, ...fields } = registerInput.parse(req.body);
    try {
      const user = await db.user.create({
        data: { ...fields, passwordHash: await bcrypt.hash(password, 12) }, select: publicUser,
      });
      res.status(201).json(session(user));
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
    res.json(session(user));
  });

  app.use('/api/auth', auth);
  app.use('/api', api);
  api.use(async (req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw new HttpError(401, 'Войдите в аккаунт.');
    let id: string | undefined;
    try {
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'road-monitor' });
      if (typeof payload !== 'string') id = payload.sub;
    } catch {
      throw new HttpError(401, 'Сеанс завершён. Войдите снова.');
    }
    const user = id && await db.user.findUnique({ where: { id }, select: publicUser });
    if (!user) throw new HttpError(401, 'Войдите в аккаунт.');
    res.locals.user = user;
    next();
  });

  function inspector(user: Viewer) {
    if (user.role !== 'INSPECTOR') throw new HttpError(403, 'Действие доступно инспектору.');
    return user;
  }

  api.get('/me', (_req, res) => res.json(res.locals.user));
  api.get('/catalog', async (_req, res) => {
    const [types, districts] = await Promise.all([
      db.defectType.findMany({ orderBy: { label: 'asc' } }), db.district.findMany({ orderBy: { name: 'asc' } }),
    ]);
    res.json({ types, districts });
  });
  api.get('/reports', async (req, res) => {
    const query = listInput.parse(req.query);
    const rows = await db.defect.findMany({
      where: { ...visibleTo(res.locals.user), status: query.status, id: query.before && { lt: query.before } },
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
  api.get('/stats', async (_req, res) => {
    inspector(res.locals.user);
    const [rows, overdue] = await Promise.all([
      db.defect.groupBy({ by: ['status'], _count: { _all: true } }),
      db.task.count({ where: { completedAt: null, deadline: { lt: new Date() } } }),
    ]);
    res.json({ counts: Object.fromEntries(rows.map(row => [row.status, row._count._all])), overdue });
  });
  api.get('/reports/:id', async (req, res) => {
    res.json(await reportDetails(db, idInput.parse(req.params.id), res.locals.user));
  });
  api.get('/reports/:id/nearby', async (req, res) => {
    inspector(res.locals.user);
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
  api.post('/reports', json, async (req, res) => {
    const user: Viewer = res.locals.user;
    if (user.role !== 'RESIDENT') throw new HttpError(403, 'Подать заявку может житель.');
    const result = await createReport(db, user.id, reportInput.parse(req.body));
    res.status(result.created ? 201 : 200).json(await reportDetails(db, result.id, user));
  });
  api.patch('/reports/:id/status', json, async (req, res) => {
    const user = inspector(res.locals.user);
    const id = idInput.parse(req.params.id);
    await changeStatus(db, id, user.id, transitionInput.parse(req.body));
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
