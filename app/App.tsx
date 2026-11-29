import { emptySchema, sessionSchema, userSchema } from './src/contracts';
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { clearLastNotificationResponse, useLastNotificationResponse } from 'expo-notifications';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import HelpScreen from './screens/HelpScreen';
import { api, ApiError, message, onExpiredSession, type Session } from './src/api';
import { Dashboard } from './src/dashboard';
import { ReportDetailScreen } from './src/reports';
import { NewReport } from './src/new-report';
import { GeoEditor } from './src/geo-editor';
import { Administrator } from './src/administrator';
import { disablePush, pushAvailable } from './src/push';
import { Button, Choice, color, Field, Loading, PageView, PrivacyLink, ui } from './src/ui';

type Routes = { Home: undefined; New: undefined; Report: { id: number }; Help: undefined; Admin: undefined };
const Stack = createNativeStackNavigator<Routes>();
const tokenKey = 'road-monitor-session';

function SignIn({ onSession }: { onSession: (session: Session) => Promise<void> }) {
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState<'resident' | 'road-user'>('resident');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const credentials = { email: email.trim(), password };
      await onSession(await api(sessionSchema, register ? '/auth/register' : '/auth/login', undefined, 'POST',
        register ? { ...credentials, name: name.trim(), profile } : credentials));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return <PageView full>
    <View style={{ marginTop: 28, marginBottom: 10, gap: 6 }}>
      <Text style={ui.eyebrow}>Дорожная инфраструктура</Text>
      <Text style={ui.title}>Дорожный монитор</Text>
      <Text style={ui.muted}>Сообщайте о дефектах и следите за ходом работ.</Text>
    </View>
    <Text style={ui.heading}>{register ? 'Регистрация' : 'Вход'}</Text>
    {register && <>
      <Field label="Имя" value={name} onChangeText={setName} autoComplete="name" />
      <View style={ui.row}>
        <Choice label="Подаю заявки" selected={profile === 'resident'} disabled={busy} onPress={() => setProfile('resident')} />
        <Choice label="Пользуюсь публичной картой" selected={profile === 'road-user'} disabled={busy} onPress={() => setProfile('road-user')} />
      </View>
    </>}
    <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
    <Field label="Пароль" value={password} onChangeText={setPassword} secureTextEntry autoComplete={register ? 'new-password' : 'current-password'} />
    {register && <Text style={ui.muted}>От 12 символов.</Text>}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    <Button label={busy ? 'Подождите…' : register ? 'Зарегистрироваться' : 'Войти'} onPress={() => void submit()}
      disabled={busy || !email.trim() || !password || (register && (name.trim().length < 2 || password.length < 12))} />
    <Button secondary label={register ? 'У меня есть аккаунт' : 'Создать аккаунт'} disabled={busy}
      onPress={() => { setRegister(!register); setError(''); }} />
    <PrivacyLink />
  </PageView>;
}

function RoadMonitor() {
  const [session, setSession] = useState<Session | null>(null);
  const [boot, setBoot] = useState(true);
  const [error, setError] = useState('');
  const navigation = useNavigationContainerRef<Routes>();
  const [ready, setReady] = useState(false);
  const response = useLastNotificationResponse();

  useEffect(() => {
    if (!pushAvailable || !session || !ready || !response || !navigation.isReady()) return;
    const { reportId, userId } = response.notification.request.content.data ?? {};
    clearLastNotificationResponse();
    if (userId === session.user.id && typeof reportId === 'number' && Number.isInteger(reportId) && reportId > 0) {
      navigation.navigate('Report', { id: reportId });
    }
  }, [session, ready, response, navigation]);

  async function restore() {
    setBoot(true);
    setError('');
    try {
      const token = await SecureStore.getItemAsync(tokenKey);
      if (token) setSession({ token, user: await api(userSchema, '/me', token) });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        await SecureStore.deleteItemAsync(tokenKey).catch(() => {});
      } else {
        setError(message(failure));
      }
    } finally {
      setBoot(false);
    }
  }

  useEffect(() => { void restore(); }, []);

  async function logout(unregister = true) {
    await SecureStore.deleteItemAsync(tokenKey);
    if (pushAvailable) clearLastNotificationResponse();
    setReady(false);
    setSession(null);
    setError('');
    if (unregister && session) {
      if (pushAvailable) await disablePush(session).catch(() => {});
      await api(emptySchema, '/logout', session.token, 'POST').catch(() => {});
    }
  }

  useEffect(() => onExpiredSession(token => {
    if (session?.token === token) void logout(false).catch(failure => setError(message(failure)));
  }), [session?.token]);

  if (boot) return <PageView full><Loading /></PageView>;
  if (error) return <PageView full>
    <Text style={ui.title}>Дорожный монитор</Text><Text style={ui.error}>{error}</Text>
    <Button label="Повторить" onPress={() => void restore()} />
    <Button label="Выйти из аккаунта" secondary onPress={() => void logout().catch(failure => setError(message(failure)))} />
  </PageView>;
  if (!session) return <SignIn onSession={async active => {
    await SecureStore.setItemAsync(tokenKey, active.token);
    setSession(active);
  }} />;

  const resident = session.user.role === 'RESIDENT';
  return <NavigationContainer ref={navigation} onReady={() => setReady(true)}>
    <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: color.paper }, headerTintColor: color.ink, headerShadowVisible: false }}>
      <Stack.Screen name="Home" options={{ title: 'Дорожный монитор' }}>
        {({ navigation }) => session.user.role === 'GIS' ? <GeoEditor session={session} onLogout={logout} onHelp={() => navigation.navigate('Help')} /> :
          <Dashboard session={session} onLogout={logout} onHelp={() => navigation.navigate('Help')}
          onNew={() => navigation.navigate('New')} onReport={id => navigation.navigate('Report', { id })}
          onAdmin={() => navigation.navigate('Admin')} />}
      </Stack.Screen>
      {resident && <Stack.Screen name="New" options={{ title: 'Новая заявка' }}>
        {({ navigation }) => <NewReport session={session} onCreated={id => navigation.replace('Report', { id })} />}
      </Stack.Screen>}
      <Stack.Screen name="Report" options={({ route }) => ({ title: `Заявка № ${route.params.id}` })}>
        {({ route, navigation }) => <ReportDetailScreen key={route.params.id} session={session} id={route.params.id} onReport={id => navigation.push('Report', { id })} />}
      </Stack.Screen>
      <Stack.Screen name="Help" options={{ headerShown: false }}>
        {({ navigation }) => <SafeAreaView style={ui.page}><HelpScreen onClose={() => navigation.goBack()} /></SafeAreaView>}
      </Stack.Screen>
      {session.user.role === 'ADMIN' && <Stack.Screen name="Admin" options={{ title: 'Управление доступом' }}>
        {() => <Administrator session={session} />}
      </Stack.Screen>}
    </Stack.Navigator>
  </NavigationContainer>;
}

export default function App() {
  return <SafeAreaProvider><StatusBar style="dark" /><RoadMonitor /></SafeAreaProvider>;
}
