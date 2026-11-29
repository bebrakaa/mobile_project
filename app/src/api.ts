import type { ZodType } from 'zod';
import { apiErrorSchema, type Status } from './contracts';
export type { Catalog, MapReport, NearbyReport, Page, Rating, Report, ReportDetail, ReportUpdate, Session, Stats, Status, UpdatesPage, User } from './contracts';
import { Platform } from 'react-native';

export const baseUrl = (process.env.EXPO_PUBLIC_API_URL
  || (__DEV__ ? (Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000') : '')).replace(/\/+$/, '');

export const statuses: Record<Status, string> = {
  PENDING: 'На модерации', ACCEPTED: 'Принята', INSPECTED: 'Осмотрена', ASSIGNED: 'Назначена подрядчику', IN_PROGRESS: 'В работе',
  REVIEW: 'На приёмке', COMPLETED: 'Выполнена', REJECTED: 'Отклонена',
};
export const roleLabels = {
  RESIDENT: 'Житель', MODERATOR: 'Модератор', INSPECTOR: 'Инспектор', ENGINEER: 'Инженер', CONTRACTOR: 'Подрядчик',
  ANALYST: 'Аналитик', ADMIN: 'Администрация', GIS: 'ГИС-специалист', ROAD_USER: 'Участник дорожного движения',
};
export type Point = { latitude: number; longitude: number };

const expiredSessions = new Set<(token: string) => void>();
export function onExpiredSession(handler: (token: string) => void) {
  expiredSessions.add(handler);
  return () => { expiredSessions.delete(handler); };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields: string[] = []) {
    super(message);
  }
}

export async function api<T>(schema: ZodType<T>, path: string, token?: string, method = 'GET', body?: unknown): Promise<T> {
  if (!baseUrl) throw new Error('Адрес сервера не настроен.');
  let response: Response;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 20_000);
  try {
    response = await fetch(`${baseUrl}/api${path}`, {
      method, signal: abort.signal,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401 && token) for (const handler of expiredSessions) handler(token);
    const raw = await response.text();
    let payload: unknown;
    if (raw) {
      try { payload = JSON.parse(raw); }
      catch { throw new ApiError('Сервер вернул ответ в неизвестном формате.', response.status); }
    }
    if (!response.ok) {
      const result = apiErrorSchema.safeParse(payload);
      throw new ApiError(result.data?.message ?? 'Сервер не смог выполнить запрос.', response.status,
        result.data?.fields?.map(entry => entry.field));
    }
    const result = schema.safeParse(payload);
    if (!result.success) throw new ApiError('Ответ сервера несовместим с этой версией приложения.', response.status);
    return result.data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new Error('Не удалось связаться с сервером. Проверьте подключение и повторите.');
  } finally {
    clearTimeout(timeout);
  }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Не удалось выполнить действие.';
}

export function localDate(value: string) {
  return new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
}
