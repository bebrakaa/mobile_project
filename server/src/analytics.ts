import { Router } from 'express';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { wearInput } from './geo.ts';
import { HttpError, type Viewer } from './reports.ts';
import { status } from './validation.ts';
import { deadlineState } from './workflow.ts';

type Totals = { reports: number; meanDecisionMinutes: number | null; scheduled: number; closed: number; onTime: number;
  overdue: number; plannedKopecks: string; acceptedKopecks: string };
type Contractor = { name: string; closed: number; rated: number; onTime: number; quality: number | null; plannedKopecks: string };
type HeatCell = { latitude: number; longitude: number; count: number };
const reportScope = z.object({ district: z.string().min(1).max(60).optional(), days: z.enum(['7', '30', '90']).optional() });

function scope(query: { district?: string; days?: string }, now: Date) {
  const district = query.district === 'unassigned' ? Prisma.sql`AND d."districtId" IS NULL`
    : query.district ? Prisma.sql`AND d."districtId" = ${query.district}` : Prisma.empty;
  const since = query.days ? Prisma.sql`AND d."createdAt" >= ${new Date(now.getTime() - Number(query.days) * 86_400_000)}` : Prisma.empty;
  return Prisma.sql`${district} ${since}`;
}

const materialWear = { STEEL: 18, ALUMINUM: 8, COMPOSITE: 12 };
export function signWear(factors: z.output<typeof wearInput>, now: Date) {
  const age = Math.max(0, now.getUTCFullYear() - factors.installedYear);
  const points = Math.min(40, age * 4) + materialWear[factors.material]
    + Math.min(22, factors.freezeDays * .22) + Math.min(20, factors.dailyTraffic / 1000);
  return { age, score: Math.round(points) };
}

export function createAnalytics(db: PrismaClient) {
  const router = Router();
  router.use((_req, res, next) => {
    const { role } = res.locals.user as Viewer;
    if (role !== 'ANALYST' && role !== 'ADMIN') throw new HttpError(403, 'Раздел доступен аналитику и администрации.');
    next();
  });
  router.get('/summary', async (req, res) => {
    const query = reportScope.parse(req.query);
    const now = new Date();
    const where = scope(query, now);
    const selected = Prisma.sql`
      WITH selected AS MATERIALIZED (
        SELECT d.id, d.status, d.latitude, d.longitude, d."createdAt" FROM "Defect" d WHERE true ${where}
      )`;
    const latestOrder = Prisma.sql`LEFT JOIN LATERAL (
      SELECT "costKopecks" FROM "WorkOrderRevision" w WHERE w."taskId" = t.id ORDER BY w.number DESC LIMIT 1
    ) o ON true`;
    const [totals, contractors, cells, districts] = await db.$transaction([
      db.$queryRaw<Totals[]>(Prisma.sql`${selected}
        SELECT count(*)::int AS reports,
          avg(CASE WHEN decision.at IS NOT NULL THEN greatest(0, extract(epoch FROM (decision.at - d."createdAt")) / 60) END)::float AS "meanDecisionMinutes",
          count(t.id)::int AS scheduled, count(t."completedAt")::int AS closed,
          (count(*) FILTER (WHERE t."completedAt" <= t.deadline))::int AS "onTime",
          (count(*) FILTER (WHERE t."completedAt" IS NULL AND t.deadline < ${now}))::int AS overdue,
          coalesce(sum(o."costKopecks"), 0)::text AS "plannedKopecks",
          coalesce(sum(o."costKopecks") FILTER (WHERE t."completedAt" IS NOT NULL), 0)::text AS "acceptedKopecks"
        FROM selected d LEFT JOIN "Task" t ON t."defectId" = d.id ${latestOrder}
        LEFT JOIN LATERAL (
          SELECT "createdAt" AS at FROM "StatusHistory" h WHERE h."defectId" = d.id
            AND h.status IN ('ACCEPTED', 'REJECTED') ORDER BY h.id LIMIT 1
        ) decision ON true`),
      db.$queryRaw<Contractor[]>(Prisma.sql`${selected}
        SELECT u.name, count(t."completedAt")::int AS closed, count(r.score)::int AS rated,
          (count(*) FILTER (WHERE t."completedAt" <= t.deadline))::int AS "onTime", avg(r.score)::float AS quality,
          coalesce(sum(o."costKopecks"), 0)::text AS "plannedKopecks"
        FROM selected d JOIN "Task" t ON t."defectId" = d.id JOIN "User" u ON u.id = t."contractorId"
        LEFT JOIN "ReportRating" r ON r."defectId" = d.id ${latestOrder}
        GROUP BY u.id, u.name ORDER BY count(t."completedAt") DESC, u.name, u.id LIMIT 100`),
      db.$queryRaw<HeatCell[]>(Prisma.sql`${selected}
        SELECT least(89.9975, floor(latitude / .005) * .005 + .0025)::float AS latitude,
          least(179.9975, floor(longitude / .005) * .005 + .0025)::float AS longitude, count(*)::int AS count
        FROM selected WHERE status NOT IN ('PENDING', 'REJECTED') GROUP BY 1, 2 ORDER BY count DESC, 1, 2 LIMIT 301`),
      db.district.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ], { isolationLevel: 'RepeatableRead' });
    const ranking = contractors.map(row => ({ ...row,
      score: row.quality === null || !row.closed ? null : Math.round(60 * row.onTime / row.closed + 40 * row.quality / 5),
    })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.closed - a.closed || a.name.localeCompare(b.name, 'ru'));
    res.json({ ...totals[0], ranking, heat: cells.slice(0, 300), heatLimited: cells.length > 300, districts });
  });
  router.get('/registry', async (req, res) => {
    const query = reportScope.extend({ status: status.optional(), before: z.coerce.number().int().positive().max(2_147_483_647).optional() }).parse(req.query);
    const now = new Date();
    const rows = await db.defect.findMany({ where: {
      districtId: query.district === 'unassigned' ? null : query.district, status: query.status,
      createdAt: query.days ? { gte: new Date(now.getTime() - Number(query.days) * 86_400_000) } : undefined,
      id: query.before ? { lt: query.before } : undefined,
    }, take: 31, orderBy: { id: 'desc' }, select: {
      id: true, status: true, priority: true, createdAt: true, type: { select: { label: true } }, district: { select: { name: true } },
      task: { select: { deadline: true, completedAt: true } },
    } });
    res.json({ rows: rows.slice(0, 30).map(({ task, ...item }) => ({ ...item, deadlineState: deadlineState(task, now) })),
      before: rows.length > 30 ? rows[29].id : null });
  });
  router.get('/wear', async (_req, res) => {
    const rows = await db.geoFeature.findMany({ where: { kind: 'ASSET', wearFactors: { not: Prisma.DbNull } }, take: 301,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], select: { id: true, name: true, wearFactors: true } });
    const now = new Date();
    const items = rows.slice(0, 300).flatMap(row => {
      const parsed = wearInput.safeParse(row.wearFactors);
      return parsed.success ? [{ id: row.id, name: row.name, factors: parsed.data, ...signWear(parsed.data, now) }] : [];
    }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'));
    res.json({ items, limited: rows.length > 300 });
  });
  return router;
}
