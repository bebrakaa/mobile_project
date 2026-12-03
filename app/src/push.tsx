import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { api, message, type Session } from './api';
import { emptySchema } from './contracts';
import { Button, ui } from './ui';

const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
const channelId = 'road-updates';
const keyFor = (session: Session) => `road-push.${session.user.id}`;
export const forgetPushDevice = (session: Session) => SecureStore.deleteItemAsync(keyFor(session));
export const pushAvailable = Platform.OS === 'android' && !!projectId;

if (pushAvailable) Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export async function disablePush(session: Session) {
  const key = keyFor(session);
  const token = await SecureStore.getItemAsync(key);
  if (!token) return;
  await api(emptySchema, '/push/device', session.token, 'DELETE', { token });
  await forgetPushDevice(session);
}

async function enablePush(session: Session) {
  await Notifications.setNotificationChannelAsync(channelId, {
    name: 'Статусы и сроки работ', importance: Notifications.AndroidImportance.DEFAULT,
  });
  const existing = await Notifications.getPermissionsAsync();
  const permission = existing.granted ? existing : await Notifications.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Разрешите уведомления в настройках Android.');
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  const key = keyFor(session);
  const previous = await SecureStore.getItemAsync(key);
  if (previous && previous !== token) await api(emptySchema, '/push/device', session.token, 'DELETE', { token: previous });
  await SecureStore.setItemAsync(key, token);
  try { await api(emptySchema, '/push/device', session.token, 'PUT', { token }); }
  catch (failure) { await SecureStore.deleteItemAsync(key); throw failure; }
}

export function PushSettings({ session }: { session: Session }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([SecureStore.getItemAsync(keyFor(session)), Notifications.getPermissionsAsync()])
      .then(([token, permission]) => { if (active) setEnabled(!!token && permission.granted); })
      .catch(failure => { if (active) setError(message(failure)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [session]);

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      if (enabled) await disablePush(session);
      else await enablePush(session);
      setEnabled(!enabled);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  return <View style={ui.card}>
    <Text style={ui.heading}>Уведомления Android</Text>
    <Text style={ui.muted}>{session.user.role === 'RESIDENT' ? 'Изменения статуса ваших заявок.' : 'Просрочки по назначенным работам.'}</Text>
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <Button label={enabled ? 'Отключить уведомления' : 'Включить уведомления'} disabled={busy} secondary onPress={() => void toggle()} />
  </View>;
}
