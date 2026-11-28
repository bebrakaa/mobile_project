import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient, type Role, type Status } from '@prisma/client';
import type { z } from 'zod';
import type { reportInput, transitionInput } from './validation.ts';
import { deadlineState, distanceMeters, priorityScore, transitionProblem } from './workflow.ts';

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
  description: true, severity: true, area: true, inspectionNote: true,
  inspector: { select: { id: true, name: true } },
  district: { select: { name: true } },
  rating: { select: { score: true, comment: true, createdAt: true } },
  task: { select: { deadline: true, completedAt: true, instruction: true } },
  photos: { select: { id: true, kind: true }, orderBy: { createdAt: 'desc' } },
  history: { select: { status: true, note: true, createdAt: true }, orderBy: { id: 'desc' } },
} satisfies Prisma.DefectSelect;

export type Viewer = { id: string; role: Role };

export function visibleTo(viewer: Viewer) {
  return viewer.role === 'RESIDENT' ? { authorId: viewer.id } : {};
}

export async function reportDetails(db: PrismaClient, id: number, viewer: Viewer) {
  const row = await db.defect.findFirst({ where: { id, ...visibleTo(viewer) }, select: detail });
  if (!row) throw new HttpError(404, 'Заявка не найдена.');
  const { instruction, ...taskDates } = row.task ?? { instruction: null };
  return {
    ...row,
    task: row.task && (viewer.role === 'INSPECTOR' ? { ...taskDates, instruction } : taskDates),
    deadlineState: deadlineState(row.task),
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
    const recipient = await tx.user.findFirst({ where: { id: inspectorId, role: 'INSPECTOR' }, select: { name: true } });
    if (!recipient) throw new HttpError(400, 'Инспектор не найден.');
    const updated = await tx.defect.updateMany({
      where: { id, version, inspectorId: ownerId }, data: { inspectorId, version: { increment: 1 } },
    });
    if (!updated.count) throw new HttpError(409, 'Откройте актуальную карточку.');
    await tx.statusHistory.create({
      data: { defectId: id, actorId: ownerId, status: report.status, note: `Назначен инспектор: ${recipient.name}` },
    });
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
    const row = await db.defect.create({
      data: {
        ...fields, authorId, requestKey, requestHash,
        history: { create: { actorId: authorId, status: 'PENDING' } },
        photos: { create: { ...photo, kind: 'BEFORE' } },
      },
      select: { id: true },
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

export async function changeStatus(db: PrismaClient, id: number, inspectorId: string, input: z.output<typeof transitionInput>) {
  await db.$transaction(async tx => {
    const row = await tx.defect.findUnique({ where: { id }, include: { type: true } });
    if (!row) throw new HttpError(404, 'Заявка не найдена.');
    const stale = () => new HttpError(409, 'Заявка уже изменена. Откройте актуальную карточку.');
    if (row.version !== input.version) throw stale();
    const problem = transitionProblem(row, input, inspectorId);
    if (problem) throw new HttpError(422, problem);

    const data: Prisma.DefectUncheckedUpdateManyInput = {
      status: input.status, inspectorId, version: { increment: 1 },
    };
    const startWork = row.status === 'ACCEPTED' && input.status === 'IN_PROGRESS';
    if (startWork && input.severity) {
      const type = input.typeId ? await tx.defectType.findUnique({ where: { id: input.typeId } }) : row.type;
      if (!type) throw new HttpError(400, 'Выберите тип дефекта из справочника.');
      Object.assign(data, {
        severity: input.severity, area: input.area, inspectionNote: input.note, typeId: type.id,
        priority: priorityScore(type.weight, input.severity),
      });
    }
    const updated = await tx.defect.updateMany({ where: { id, version: input.version }, data });
    if (!updated.count) throw stale();

    if (startWork && input.instruction && input.deadline) {
      await tx.task.create({ data: { defectId: id, instruction: input.instruction, deadline: input.deadline } });
    }
    if (input.status === 'COMPLETED') {
      await tx.task.update({ where: { defectId: id }, data: { completedAt: new Date() } });
    }
    if (input.status === 'REVIEW' && input.photo) {
      await tx.defectPhoto.create({ data: { ...input.photo, defectId: id, kind: 'AFTER' } });
    }
    await tx.statusHistory.create({
      data: { defectId: id, actorId: inspectorId, status: input.status, note: input.note },
    });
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
    select: summary,
  });
  return candidates.map(candidate => ({
    ...candidate,
    distance: Math.round(distanceMeters(row.latitude, row.longitude, candidate.latitude, candidate.longitude)),
  })).filter(candidate => candidate.distance <= 75).sort((a, b) => a.distance - b.distance).slice(0, 5);
}
