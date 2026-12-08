import { emptySchema, sessionSchema, userSchema } from './src/contracts';
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { clearLastNotificationResponse, useLastNotificationResponse } from 'expo-notifications';
import { useEffect, useRef, useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import HelpScreen from './screens/HelpScreen';
import { api, ApiError, message, onExpiredSession, type Session } from './src/api';
import { Dashboard } from './src/dashboard';
import { ReportDetailScreen } from './src/reports';
import { NewReport, removeResidentDraft } from './src/new-report';
import { DeleteAccount } from './src/delete-account';
import { MapComplaintQueue } from './src/map-complaints';
import { GeoEditor } from './src/geo-editor';
import { Administrator } from './src/administrator';
import { disablePush, forgetPushDevice, pushAvailable } from './src/push';
import { Button, Choice, color, Field, Loading, PageView, PrivacyLink, ui } from './src/ui';

type Routes = { Home: undefined; New: undefined; Report: { id: number }; Help: undefined; Admin: undefined; DeleteAccount: undefined; MapComplaints: undefined };
const Stack = createNativeStackNavigator<Routes>();
const tokenKey = 'road-monitor-session';
const lastEmailKey = 'road-monitor-last-email';

function SignIn({ onSession }: { onSession: (session: Session) => Promise<void> }) {
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState<'resident' | 'road-user'>('resident');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const emailEdited = useRef(false);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(lastEmailKey).then(saved => {
      if (active && !emailEdited.current && saved) setEmail(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  async function submit() {
    if (register && !consent) return;
    setBusy(true);
    setError('');
    try {
      const credentials = { email: email.trim(), password };
      const session = await api(sessionSchema, register ? '/auth/register' : '/auth/login', undefined, 'POST',
        register ? { ...credentials, name: name.trim(), profile, consentVersion: '2026-12-08' } : credentials);
      await SecureStore.setItemAsync(lastEmailKey, session.user.email).catch(() => {});
      await onSession(session);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return <PageView full>
    <View style={[ui.hero, { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap' }]}>
      <Image source={require('./assets/icon.png')} style={{ width: 52, height: 52, borderRadius: 14 }} accessible={false} />
      <View style={{ flexGrow: 1, flexBasis: 180, gap: 4 }}>
        <Text accessibilityRole="header" style={[ui.title, ui.onHero, { fontSize: 27 }]}>Дорожный монитор</Text>
        <Text style={[ui.muted, ui.onHero]}>Сообщайте о дефектах и следите за ремонтом.</Text>
      </View>
    </View>
    <View style={[ui.card, { gap: 14 }]}>
      <Text accessibilityRole="header" style={ui.heading}>{register ? 'Регистрация' : 'Вход'}</Text>
      {register && <>
        <Field label="Имя" value={name} onChangeText={setName} autoComplete="name" />
        <View style={ui.row}>
          <Choice label="Подаю заявки" selected={profile === 'resident'} disabled={busy} onPress={() => setProfile('resident')} />
          <Choice label="Пользуюсь публичной картой" selected={profile === 'road-user'} disabled={busy} onPress={() => setProfile('road-user')} />
        </View>
      </>}
      <Field label="Email" value={email} onChangeText={value => { emailEdited.current = true; setEmail(value); }}
        keyboardType="email-address" autoCapitalize="none" autoCorrect={false} editable={!busy}
        autoComplete={register && Platform.OS === 'android' ? 'username-new' : 'username'} importantForAutofill="yes" />
      <Field label="Пароль" value={password} onChangeText={setPassword} secureTextEntry={!showPassword}
        autoCapitalize="none" autoCorrect={false} editable={!busy} importantForAutofill="yes"
        autoComplete={Platform.OS === 'android' ? (register ? 'password-new' : 'password') : (register ? 'new-password' : 'current-password')} />
      <View style={[ui.row, { justifyContent: 'space-between' }]}>
        {register && <Text style={ui.muted}>От 12 символов.</Text>}
        <Pressable accessibilityRole="button" onPress={() => setShowPassword(value => !value)}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4, marginLeft: 'auto', marginVertical: -6 }}>
          <Text style={ui.eyebrow}>{showPassword ? 'Скрыть пароль' : 'Показать пароль'}</Text>
        </Pressable>
      </View>
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      {register && <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={ui.heading}>Согласие на обработку данных</Text>
        <Text style={ui.muted}>Я разрешаю Мошталеву Григорию Сергеевичу обрабатывать имя, email, хеш пароля и данные сеанса для регистрации, входа и защиты аккаунта в учебном приложении «Дорожный монитор». Учебный сервер и база размещены во Франкфурте. Для демонстрации используйте тестовые данные. Срок хранения аккаунта — до 30 дней после защиты. Согласие можно отозвать, удалив аккаунт в профиле или написав на gmoshtalyov@yandex.ru.</Text>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent, disabled: busy }}
          accessibilityLabel="Согласен на обработку данных" disabled={busy}
          style={{ minHeight: 48, justifyContent: 'center' }} onPress={() => setConsent(value => !value)}>
          <Text style={ui.eyebrow}>{consent ? '☑' : '☐'} Согласен на обработку данных</Text>
        </Pressable>
      </View>}
      <Button label={busy ? 'Подождите…' : register ? 'Зарегистрироваться' : 'Войти'} onPress={() => void submit()}
        disabled={busy || !email.trim() || !password || (register && (!consent || name.trim().length < 2 || password.length < 12))} />
      <Button secondary label={register ? 'У меня есть аккаунт' : 'Создать аккаунт'} disabled={busy}
        onPress={() => { setRegister(!register); setConsent(false); setPassword(''); setShowPassword(false); setError(''); }} />
    </View>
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
  const canDeleteAccount = resident || session.user.role === 'ROAD_USER';
  return <NavigationContainer ref={navigation} onReady={() => setReady(true)}>
    <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: color.paper }, headerTintColor: color.ink,
      headerTitleStyle: { fontWeight: '700' }, headerShadowVisible: false, contentStyle: { backgroundColor: color.paper } }}>
      <Stack.Screen name="Home" options={{ title: 'Дорожный монитор' }}>
        {({ navigation }) => session.user.role === 'GIS' ? <GeoEditor session={session} onLogout={logout} onHelp={() => navigation.navigate('Help')} /> :
          <Dashboard session={session} onLogout={logout} onHelp={() => navigation.navigate('Help')}
          onNew={() => navigation.navigate('New')} onReport={id => navigation.navigate('Report', { id })}
          onAdmin={() => navigation.navigate('Admin')} onDeleteAccount={() => navigation.navigate('DeleteAccount')}
          onMapComplaints={() => navigation.navigate('MapComplaints')} />}
      </Stack.Screen>
      {(session.user.role === 'MODERATOR' || session.user.role === 'ADMIN') &&
        <Stack.Screen name="MapComplaints" options={{ title: 'Жалобы на карте' }}>
          {() => <MapComplaintQueue token={session.token} />}
        </Stack.Screen>}
      {canDeleteAccount && <Stack.Screen name="DeleteAccount" options={{ title: 'Удаление аккаунта' }}>
        {({ navigation }) => <DeleteAccount session={session} onCancel={() => navigation.goBack()} onDeleted={async () => {
          await Promise.allSettled([
            SecureStore.deleteItemAsync(lastEmailKey), forgetPushDevice(session),
            ...(resident ? [removeResidentDraft(session.user.id)] : []),
          ]);
          try { await logout(false); }
          finally { setReady(false); setSession(null); }
        }} />}
      </Stack.Screen>}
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
