import { Prisma, type PrismaClient, type Status } from '@prisma/client';
import type { z } from 'zod';
import { HttpError, visibleTo, type Viewer } from './reports.ts';
import type { workOrderInput, workResultInput } from './validation.ts';
import { priorityScore } from './workflow.ts';
import { recordReportChange } from './push-events.ts';

const stale = () => new HttpError(409, 'Заявка уже изменена. Откройте актуальную карточку.');

async function advance(tx: Prisma.TransactionClient, id: number, version: number, actorId: string,
  status: Status, note: string, fields: Prisma.DefectUncheckedUpdateManyInput = {}, statusChanged = true) {
  const { count } = await tx.defect.updateMany({ where: { id, version }, data: { ...fields, status, version: { increment: 1 } } });
  if (!count) throw stale();
  await recordReportChange(tx, { defectId: id, actorId, status, note }, statusChanged);
}

export async function issueOrder(db: PrismaClient, id: number, inspector: Viewer, input: z.output<typeof workOrderInput>) {
  await db.$transaction(async tx => {
    const row = await tx.defect.findUnique({ where: { id }, include: { type: true, task: {
      include: { revisions: { orderBy: { number: 'desc' }, take: 1 } },
    } } });
    if (!row) throw new HttpError(404, 'Заявка не найдена.');
    if (row.version !== input.version) throw stale();
    if (row.inspectorId !== inspector.id) throw new HttpError(403, 'Наряд выдаёт ответственный за заявку.');
    if (row.status !== 'ACCEPTED' && !(row.task?.contractorId && ['ASSIGNED', 'IN_PROGRESS'].includes(row.status))) {
      throw new HttpError(422, 'Сейчас редактирование наряда недоступно.');
    }
    if (input.deadline <= new Date()) throw new HttpError(422, 'Укажите будущий срок работ.');
    const contractor = await tx.user.findFirst({ where: { id: input.contractorId, role: 'CONTRACTOR' }, select: { name: true } });
    if (!contractor) throw new HttpError(422, 'Выберите подрядчика из списка.');
    const type = input.typeId ? await tx.defectType.findUnique({ where: { id: input.typeId } }) : row.type;
    if (!type || type.rateKopecks <= 0) throw new HttpError(422, 'Для выбранного вида работ нужна нормативная расценка.');
    const severity = input.severity ?? row.severity;
    if (!severity) throw new HttpError(422, 'Укажите степень повреждения.');
    const previous = row.task?.revisions[0];
    if (previous && previous.contractorId === input.contractorId && previous.instruction === input.instruction
      && previous.area === input.area && previous.deadline.getTime() === input.deadline.getTime()
      && previous.rateKopecks === type.rateKopecks && row.inspectionNote === input.note && row.severity === severity && row.typeId === type.id) {
      throw new HttpError(422, 'Измените условия наряда перед сохранением новой версии.');
    }
    const number = (previous?.number ?? 0) + 1;
    await advance(tx, id, input.version, inspector.id, 'ASSIGNED', `Наряд, версия ${number} · ${contractor.name}`, {
      severity, area: input.area, inspectionNote: input.note, typeId: type.id, priority: priorityScore(type.weight, severity),
    }, row.status !== 'ASSIGNED');
    const taskFields = { contractorId: input.contractorId, instruction: input.instruction, deadline: input.deadline };
    const task = await tx.task.upsert({ where: { defectId: id }, create: { defectId: id, ...taskFields }, update: taskFields });
    await tx.workOrderRevision.create({ data: {
      ...taskFields, taskId: task.id, number, issuerId: inspector.id, area: input.area, rateKopecks: type.rateKopecks,
      costKopecks: BigInt(new Prisma.Decimal(input.area).mul(type.rateKopecks).toFixed(0)),
    } });
  });
}

export async function performOrder(db: PrismaClient, id: number, contractor: Viewer, version: number,
  result?: z.output<typeof workResultInput>) {
  await db.$transaction(async tx => {
    const row = await tx.defect.findFirst({ where: { id, ...visibleTo(contractor) }, include: { task: {
      include: { revisions: { orderBy: { number: 'desc' }, take: 1 } },
    } } });
    const revision = row?.task?.revisions[0];
    if (!row || !revision) throw new HttpError(404, 'Наряд не найден.');
    if (row.version !== version) throw stale();
    if (!result) {
      if (row.status !== 'ASSIGNED') throw new HttpError(422, 'Этот наряд уже принят или закрыт.');
      await advance(tx, id, version, contractor.id, 'IN_PROGRESS', 'Подрядчик принял наряд.');
      await tx.workOrderRevision.update({ where: { id: revision.id }, data: { acceptedAt: new Date() } });
      return;
    }
    if (row.status !== 'IN_PROGRESS' || !revision.acceptedAt) throw new HttpError(422, 'Сначала примите актуальный наряд.');
    if (!await tx.defectPhoto.count({ where: { defectId: id, kind: 'BEFORE' } })) throw new HttpError(422, 'В заявке отсутствует фото до работ.');
    await advance(tx, id, version, contractor.id, 'REVIEW', `Протокол работ · ${result.area} м²`);
    const photo = await tx.defectPhoto.create({ data: { ...result.photo, defectId: id, kind: 'AFTER' } });
    await tx.workSubmission.create({ data: { revisionId: revision.id, area: result.area, note: result.note, photoId: photo.id } });
  });
}
