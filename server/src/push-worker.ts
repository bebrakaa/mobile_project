import type { PrismaClient, Status } from '@prisma/client';
import { enqueueOverdue } from './push-events.ts';

const expoApi = 'https://exp.host/--/api/v2/push';
const labels: Record<Status, string> = {
  PENDING: 'На модерации', ACCEPTED: 'Принята', INSPECTED: 'Осмотрена', ASSIGNED: 'Назначена подрядчику', IN_PROGRESS: 'В работе',
  REVIEW: 'На приёмке', COMPLETED: 'Выполнена', REJECTED: 'Отклонена',
};
type ExpoResult = { status: 'ok'; id?: string } | { status: 'error'; details?: { error?: string } };

export function expoTransport(request: typeof fetch = fetch, accessToken = process.env.EXPO_PUSH_ACCESS_TOKEN) {
  async function put(path: string, body: unknown) {
    const response = await request(`${expoApi}/${path}`, {
      method: 'POST', headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`HTTP_${response.status}`);
    return (await response.json()).data;
  }
  return {
    async send(token: string, body: string, reportId: number, userId: string): Promise<ExpoResult> {
      const data = await put('send', [{ to: token, title: 'Дорожный монитор', body, channelId: 'road-updates', ttl: 86_400, data: { reportId, userId } }]);
      if (!Array.isArray(data) || !['ok', 'error'].includes(data[0]?.status)) throw new Error('INVALID_TICKET');
      return data[0];
    },
    async receipt(ticket: string): Promise<ExpoResult | undefined> {
      const data = await put('getReceipts', { ids: [ticket] });
      if (!data || typeof data !== 'object') throw new Error('INVALID_RECEIPT');
      return data[ticket];
    },
  };
}

export async function deliverPush(db: PrismaClient, transport = expoTransport(), now = new Date()) {
  const ready = { finishedAt: null, nextAt: { lte: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] };
  const queued = await db.pushDelivery.findMany({ where: ready, take: 12, orderBy: [{ nextAt: 'asc' }, { id: 'asc' }],
    include: { event: true, device: true } });

  await Promise.all(queued.map(async delivery => {
    const leaseUntil = new Date(now.getTime() + 60_000);
    const { count } = await db.pushDelivery.updateMany({ where: { id: delivery.id, ...ready }, data: { leaseUntil } });
    if (!count) return;
    const { device, event, ticket, attempts } = delivery;
    const update = (data: Parameters<typeof db.pushDelivery.updateMany>[0]['data']) => db.pushDelivery.updateMany({
      where: { id: delivery.id, leaseUntil }, data: { ...data, leaseUntil: null },
    });
    if (device.revokedAt || device.userId !== event.userId) {
      await update({ finishedAt: now, failure: 'DEVICE_INACTIVE' });
      return;
    }
    const age = now.getTime() - event.createdAt.getTime();
    if (age > 86_400_000) {
      await update({ finishedAt: now, failure: ticket ? 'RECEIPT_TIMEOUT' : 'EXPIRED' });
      return;
    }
    const retry = async (failure: string) => {
      const delay = ticket ? 900_000 : Math.min(60_000 * 2 ** attempts, 1_800_000);
      await update({ attempts: attempts + 1, nextAt: new Date(now.getTime() + delay), failure });
    };
    try {
      const body = event.kind === 'SLA_OVERDUE' ? 'Превышен срок работ. Откройте карточку наряда.'
        : `Статус вашей заявки изменился: ${event.status ? labels[event.status] : 'откройте карточку'}.`;
      const result = ticket ? await transport.receipt(ticket) : await transport.send(device.token, body, event.defectId, event.userId);
      if (!result) return await retry('RECEIPT_PENDING');
      if (result.status === 'ok') {
        if (ticket) await update({ finishedAt: now, failure: null });
        else if (result.id) await update({ ticket: result.id, handedAt: now, nextAt: new Date(now.getTime() + 900_000), failure: null });
        else await retry('INVALID_TICKET');
        return;
      }
      const code = result.details?.error;
      if (code === 'DeviceNotRegistered') {
        await db.pushDevice.updateMany({ where: { id: device.id, userId: device.userId, updatedAt: device.updatedAt }, data: { revokedAt: now } });
        await update({ finishedAt: now, failure: code });
      } else if (code === 'MessageRateExceeded' || code === 'ExpoServerError') {
        if (ticket) await update({ ticket: null, nextAt: new Date(now.getTime() + 60_000), attempts: attempts + 1, failure: code });
        else await retry(code);
      } else await update({ finishedAt: now, failure: 'PROVIDER_REJECTED' });
    } catch (error) {
      await retry(error instanceof Error && /^HTTP_\d{3}$/.test(error.message) ? error.message : 'PROVIDER_UNAVAILABLE');
    }
  }));
  return queued.length;
}

export function startPushWorker(db: PrismaClient, enabled: boolean) {
  let timer: ReturnType<typeof setTimeout>;
  let running: Promise<void> | undefined;
  let stopped = false;
  async function tick() {
    await enqueueOverdue(db);
    if (enabled) await deliverPush(db);
  }
  function next() {
    running = tick().catch(() => { console.error('Push queue processing failed'); }).finally(() => {
      if (!stopped) timer = setTimeout(next, 15_000);
    });
  }
  next();
  return async () => { stopped = true; clearTimeout(timer); await running; };
}
