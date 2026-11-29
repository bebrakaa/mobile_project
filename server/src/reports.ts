import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient, type Role, type Status } from '@prisma/client';
import type { z } from 'zod';
import type { inspectionInput, reportInput, transitionInput } from './validation.ts';
import { deadlineState, distanceMeters, inspectionPriority, transitionProblem } from './workflow.ts';
import { recordReportChange } from './push-events.ts';
import { matchGeo, refreshGeo } from './geo.ts';
import { appendAudit } from './audit.ts';

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const summary = {
  id: true, address: true, status: true, latitude: true, longitude: true, priority: true,
  createdAt: true, version: true, type: { select: { id: true, label: true, weight: true } },
  task: { select: { deadline: true, completedAt: true } },
} satisfies Prisma.DefectSelect;

const detail = {
  ...summary,
  description: true, severity: true, area: true, inspectionNote: true, inspectedAt: true, priorityFactors: true, isPublic: true,
  inspector: { select: { id: true, name: true } },
  district: { select: { name: true } },
  geoRevision: true, roadMeter: true,
  road: { select: { id: true, name: true } }, asset: { select: { id: true, name: true } },
  zone: { select: { id: true, name: true, contractorId: true } },
  rating: { select: { score: true, comment: true, createdAt: true } },
  task: { select: { deadline: true, completedAt: true, instruction: true, contractor: { select: { id: true, name: true } }, revisions: {
    orderBy: { number: 'desc' }, select: {
      number: true, instruction: true, area: true, rateKopecks: true, costKopecks: true, deadline: true, issuedAt: true, acceptedAt: true,
      contractor: { select: { id: true, name: true } }, issuer: { select: { name: true } },
      submissions: { orderBy: { id: 'desc' }, select: { area: true, note: true, photoId: true, submittedAt: true } },
    },
  } } },
  photos: { select: { id: true, kind: true }, orderBy: { createdAt: 'desc' } },
  history: { select: { status: true, note: true, createdAt: true, actor: { select: { name: true } } }, orderBy: { id: 'desc' } },
} satisfies Prisma.DefectSelect;

export type Viewer = { id: string; role: Role };

export function visibleTo(viewer: Viewer): Prisma.DefectWhereInput {
  if (viewer.role === 'RESIDENT') return { authorId: viewer.id };
  if (viewer.role === 'CONTRACTOR') return { task: { is: { contractorId: viewer.id } } };
  if (viewer.role === 'MODERATOR') return { OR: [{ status: 'PENDING' }, { history: { some: { actorId: viewer.id } } }] };
  if (viewer.role === 'ENGINEER') return { status: { notIn: ['PENDING', 'REJECTED'] } };
  return ['INSPECTOR', 'ADMIN'].includes(viewer.role) ? {} : { id: -1 };
}

export async function reportDetails(db: PrismaClient, id: number, viewer: Viewer) {
  const where = { AND: [{ id }, visibleTo(viewer)] };
  let row = await db.defect.findFirst({ where, select: detail });
  if (!row) throw new HttpError(404, 'Заявка не найдена.');
  if (await refreshGeo(db, row)) {
    row = await db.defect.findFirst({ where, select: detail });
    if (!row) throw new HttpError(404, 'Заявка не найдена.');
  }
  const task = row.task;
  return {
    ...row,
    zone: row.zone && { id: row.zone.id, name: row.zone.name, ...(['ENGINEER', 'ADMIN', 'INSPECTOR'].includes(viewer.role) ? { contractorId: row.zone.contractorId } : {}) },
    history: row.history.map(({ actor, ...entry }) => ({ ...entry, ...(['ADMIN', 'ENGINEER', 'INSPECTOR', 'MODERATOR'].includes(viewer.role) ? { actor } : {}) })),
    task: task && (viewer.role === 'RESIDENT' ? { deadline: task.deadline, completedAt: task.completedAt } : {
      ...task,
      revisions: task.revisions.filter(revision => viewer.role !== 'CONTRACTOR' || revision.contractor.id === viewer.id)
        .map(revision => ({ ...revision, costKopecks: Number(revision.costKopecks) })),
    }),
    deadlineState: deadlineState(task),
  };
}

export async function rateReport(db: PrismaClient, id: number, residentId: string, rating: { score: number; comment?: string }) {
  const row = await db.defect.findFirst({
    where: { id, authorId: residentId }, select: { status: true },
  });
  if (!row) throw new HttpError(404, 'Заявка не найдена.');
  if (row.status !== 'COMPLETED') throw new HttpError(422, 'Оценить можно только выполненную заявку.');
  try {
    return await db.reportRating.create({ data: { defectId: id, ...rating } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const saved = await db.reportRating.findUniqueOrThrow({ where: { defectId: id } });
      if (saved.score === rating.score && saved.comment === (rating.comment ?? null)) return saved;
      throw new HttpError(409, 'Оценка уже сохранена.');
    }
    throw error;
  }
}

export async function reassignReport(db: PrismaClient, id: number, ownerId: string, inspectorId: string, version: number) {
  if (ownerId === inspectorId) throw new HttpError(400, 'Выберите другого инспектора.');
  await db.$transaction(async tx => {
    const report = await tx.defect.findUnique({ where: { id }, select: { status: true, inspectorId: true, version: true } });
    if (!report) throw new HttpError(404, 'Заявка не найдена.');
    if (report.version !== version) throw new HttpError(409, 'Откройте актуальную карточку.');
    if (report.inspectorId !== ownerId) throw new HttpError(403, 'Передать заявку может её текущий инспектор.');
    if (report.status === 'COMPLETED' || report.status === 'REJECTED') {
      throw new HttpError(422, 'Передать можно только открытую заявку.');
    }
    const recipient = await tx.user.findFirst({ where: { id: inspectorId, role: 'INSPECTOR', blockedAt: null }, select: { name: true } });
    if (!recipient) throw new HttpError(400, 'Инспектор не найден.');
    const updated = await tx.defect.updateMany({
      where: { id, version, inspectorId: ownerId }, data: { inspectorId, version: { increment: 1 } },
    });
    if (!updated.count) throw new HttpError(409, 'Откройте актуальную карточку.');
    await tx.statusHistory.create({
      data: { defectId: id, actorId: ownerId, status: report.status, note: `Назначен инспектор: ${recipient.name}` },
    });
    await appendAudit(tx, ownerId, 'INSPECTOR_CHANGED', `report:${id}`, { from: ownerId, to: inspectorId });
  });
}

export async function createReport(db: PrismaClient, authorId: string, input: z.output<typeof reportInput>) {
  const { requestKey, photo, ...fields } = input;
  const requestHash = createHash('sha256').update(JSON.stringify(fields)).update(photo.data).digest('hex');
  const where = { authorId_requestKey: { authorId, requestKey } };
  const existing = await db.defect.findUnique({ where, select: { id: true, requestHash: true } });
  if (existing) {
    if (existing.requestHash !== requestHash) throw new HttpError(409, 'Эта форма уже была отправлена с другими данными.');
    return { id: existing.id, created: false };
  }
  try {
    const row = await db.$transaction(async tx => {
      const geo = await matchGeo(tx, fields.latitude, fields.longitude);
      return tx.defect.create({
        data: { ...fields, ...geo, authorId, requestKey, requestHash,
          history: { create: { actorId: authorId, status: 'PENDING' } },
          photos: { create: { ...photo, kind: 'BEFORE' } },
        },
        select: { id: true },
      });
    });
    return { ...row, created: true };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
    if (error.code === 'P2003') throw new HttpError(400, 'Выберите тип дефекта и район из справочника.');
    if (error.code !== 'P2002') throw error;
    const winner = await db.defect.findUniqueOrThrow({ where, select: { id: true, requestHash: true } });
    if (winner.requestHash !== requestHash) throw new HttpError(409, 'Эта форма уже была отправлена с другими данными.');
    return { id: winner.id, created: false };
  }
}

export async function changeStatus(db: PrismaClient, id: number, actor: Viewer, input: z.output<typeof transitionInput>) {
  await db.$transaction(async tx => {
    const row = await tx.defect.findUnique({ where: { id }, include: { task: true } });
    if (!row) throw new HttpError(404, 'Заявка не найдена.');
    const stale = () => new HttpError(409, 'Заявка уже изменена. Откройте актуальную карточку.');
    if (row.version !== input.version) throw stale();
    const moderation = actor.role === 'MODERATOR';
    if (moderation ? row.status !== 'PENDING' : row.status === 'PENDING') throw new HttpError(403, 'Действие недоступно на этом этапе.');
    if (input.status === 'REVIEW' && row.task?.contractorId) throw new HttpError(422, 'Протокол отправляет назначенный подрядчик.');
    const problem = transitionProblem(row, input, actor.id);
    if (problem) throw new HttpError(422, problem);
    if (input.status === 'COMPLETED') {
      const evidence = row.task?.contractorId ? await tx.workSubmission.findFirst({
        where: { revision: { taskId: row.task.id, contractorId: row.task.contractorId } }, select: { id: true },
      }) : await tx.defectPhoto.findFirst({ where: { defectId: id, kind: 'AFTER' }, select: { id: true } });
      if (!row.task || !evidence) throw new HttpError(422, 'Для приёмки нужен подтверждённый результат работ.');
    }

    const data: Prisma.DefectUncheckedUpdateManyInput = {
      status: input.status, version: { increment: 1 },
    };
    if (moderation && input.status === 'ACCEPTED') {
      const inspector = input.inspectorId && await tx.user.findFirst({ where: { id: input.inspectorId, role: 'INSPECTOR', blockedAt: null }, select: { id: true } });
      if (!inspector) throw new HttpError(422, 'Назначьте инспектора из списка.');
      const type = input.typeId && await tx.defectType.findUnique({ where: { id: input.typeId }, select: { id: true } });
      if (input.typeId && !type) throw new HttpError(422, 'Выберите категорию из справочника.');
      Object.assign(data, { inspectorId: inspector.id, typeId: type ? type.id : undefined, isPublic: input.publish ?? false });
    }
    const updated = await tx.defect.updateMany({ where: { id, version: input.version }, data });
    if (!updated.count) throw stale();

    if (input.status === 'COMPLETED') {
      await tx.task.update({ where: { defectId: id }, data: { completedAt: new Date() } });
    }
    if (input.status === 'REVIEW' && input.photo) {
      await tx.defectPhoto.create({ data: { ...input.photo, defectId: id, kind: 'AFTER' } });
    }
    await recordReportChange(tx, { defectId: id, actorId: actor.id, status: input.status, note: input.note }, true);
    await appendAudit(tx, actor.id, 'STATUS_CHANGED', `report:${id}`, { from: row.status, to: input.status,
      note: input.note ?? null, inspectorId: input.inspectorId ?? row.inspectorId, public: input.publish ?? row.isPublic });
  });
}

export async function saveInspection(db: PrismaClient, id: number, inspectorId: string, input: z.output<typeof inspectionInput>) {
  await db.$transaction(async tx => {
    const row = await tx.defect.findUnique({ where: { id }, include: { type: true } });
    if (!row) throw new HttpError(404, 'Заявка не найдена.');
    if (row.inspectorId !== inspectorId) throw new HttpError(403, 'Осмотр проводит назначенный инспектор.');
    if (row.version !== input.version) throw new HttpError(409, 'Обновите карточку перед сохранением.');
    if (row.status !== 'ACCEPTED') throw new HttpError(422, 'Осмотр уже завершён или не назначен.');
    const type = input.typeId ? await tx.defectType.findUnique({ where: { id: input.typeId } }) : row.type;
    if (!type) throw new HttpError(422, 'Выберите категорию из справочника.');
    const geo = await matchGeo(tx, row.latitude, row.longitude, row.geoRevision);
    const roadId = geo ? geo.roadId : row.roadId;
    const road = roadId ? await tx.geoFeature.findUnique({ where: { id: roadId }, select: { traffic: true, roadWeight: true } }) : null;
    const factors = inspectionPriority(type.weight, input.severity, road?.roadWeight ?? 0, road?.traffic ?? null);
    const { count } = await tx.defect.updateMany({ where: { id, version: input.version }, data: { ...geo,
      status: 'INSPECTED', typeId: type.id, inspectionNote: input.note, inspectedAt: new Date(),
      severity: input.severity, area: input.area, priority: factors.total, priorityFactors: factors, version: { increment: 1 },
    } });
    if (!count) throw new HttpError(409, 'Обновите карточку перед сохранением.');
    await tx.defectPhoto.create({ data: { ...input.photo, kind: 'INSPECTION', defectId: id } });
    await recordReportChange(tx, { defectId: id, actorId: inspectorId, status: 'INSPECTED', note: 'Осмотр завершён.' }, true);
    await appendAudit(tx, inspectorId, 'INSPECTION_SAVED', `report:${id}`, { area: input.area, priority: factors });
  });
}

export async function nearbyReports(db: PrismaClient, id: number) {
  const row = await db.defect.findUnique({ where: { id }, select: summary });
  if (!row) throw new HttpError(404, 'Заявка не найдена.');
  const excluded: Status[] = ['REJECTED', 'COMPLETED'];
  const candidates = await db.defect.findMany({
    where: {
      id: { not: id }, status: { notIn: excluded }, typeId: row.type.id,
      latitude: { gte: row.latitude - .001, lte: row.latitude + .001 },
    },
    select: { id: true, address: true, latitude: true, longitude: true },
  });
  return candidates.map(candidate => ({
    id: candidate.id, address: candidate.address,
    distance: distanceMeters(row.latitude, row.longitude, candidate.latitude, candidate.longitude),
  })).filter(candidate => candidate.distance <= 75).sort((a, b) => a.distance - b.distance || a.id - b.id)
    .slice(0, 5).map(candidate => ({ ...candidate, distance: Math.round(candidate.distance) }));
}
