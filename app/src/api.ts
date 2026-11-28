import { Platform } from 'react-native';

export const baseUrl = (process.env.EXPO_PUBLIC_API_URL
  || (__DEV__ ? (Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000') : '')).replace(/\/+$/, '');

export type Status = 'PENDING' | 'ACCEPTED' | 'IN_PROGRESS' | 'REVIEW' | 'COMPLETED' | 'REJECTED';
export const statuses: Record<Status, string> = {
  PENDING: 'На модерации', ACCEPTED: 'Принята', IN_PROGRESS: 'В работе',
  REVIEW: 'На приёмке', COMPLETED: 'Выполнена', REJECTED: 'Отклонена',
};
export type User = { id: string; name: string; email: string; role: 'RESIDENT' | 'INSPECTOR' };
export type Session = { user: User; token: string };
export type Point = { latitude: number; longitude: number };
export type Catalog = { types: { id: string; label: string; weight: number }[]; districts: { id: string; name: string }[] };
export type MapReport = Point & { id: number; status: Status; type: { label: string } };
export type Report = MapReport & {
  version: number; address: string; createdAt: string; priority: number | null;
  deadlineState: 'ON_TIME' | 'DUE_SOON' | 'OVERDUE' | 'DONE' | 'LATE' | null;
  task: { deadline: string; completedAt: string | null; instruction?: string } | null;
};
export type ReportDetail = Report & {
  description: string; severity: number | null; area: number | null; inspectionNote: string | null;
  inspector: { id: string; name: string } | null;
  photos: { id: string; kind: 'BEFORE' | 'AFTER' }[];
  history: { status: Status; note: string | null; createdAt: string }[];
  rating: Rating | null;
};
export type Page = { items: Report[]; before: number | null };
export type Rating = { score: number; comment: string | null; createdAt: string };
export type ReportUpdate = { id: number; status: Status; createdAt: string; readAt: string | null; note: string | null; defect: { id: number; address: string } };
export type UpdatesPage = { items: ReportUpdate[]; unread: number; before: number | null };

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

export async function api<T>(path: string, token?: string, method = 'GET', body?: unknown): Promise<T> {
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
    if (response.status === 204) return undefined as T;
    const payload = await response.json();
    if (!response.ok) {
      if (response.status === 401 && token) for (const handler of expiredSessions) handler(token);
      throw new ApiError(payload.message, response.status, payload.fields?.map((entry: { field: string }) => entry.field));
    }
    return payload as T;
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
