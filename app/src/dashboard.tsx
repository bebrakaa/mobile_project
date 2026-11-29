import { emptySchema, mapSchema, pageSchema, statsSchema, updatesSchema } from './contracts';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, localDate, message, roleLabels, statuses, type MapReport, type Page, type Report, type ReportUpdate, type Session, type Stats, type Status, type UpdatesPage } from './api';
import { UpdateCard } from './feedback';
import { InspectionMap } from './inspection-map';
import { Statistics, type StatsPeriod } from './statistics';
import { pushAvailable, PushSettings } from './push';
import { PublicMap } from './public-map';
import { Analytics } from './analytics';
import { Badge, Button, Choice, color, Loading, PageView, PrivacyLink, ui } from './ui';

function ReportCard({ report, onOpen }: { report: Report; onOpen: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [ui.card, pressed && { opacity: .7 }]}>
    <Text style={ui.eyebrow}>№ {report.id} · {localDate(report.createdAt)}</Text>
    <Text style={ui.heading}>{report.type.label}</Text>
    <Text style={ui.muted}>{report.address}</Text>
    <View style={ui.row}>
      <Badge status={report.status} />
      {report.deadlineState === 'OVERDUE' && <Text style={ui.error}>Просрочена</Text>}
    </View>
  </Pressable>;
}

type Section = 'list' | 'map' | 'updates' | 'profile' | 'analytics';
export function Dashboard({ session, onNew, onReport, onHelp, onLogout, onAdmin }: {
  session: Session; onNew: () => void; onReport: (id: number) => void; onHelp: () => void; onLogout: () => Promise<void>; onAdmin: () => void;
}) {
  const role = session.user.role;
  const [section, setSection] = useState<Section>(role === 'ANALYST' ? 'analytics' : role === 'ROAD_USER' ? 'map' : 'list');
  const [publicMode, setPublicMode] = useState(role === 'ROAD_USER');
  const [filter, setFilter] = useState<Status | ''>(role === 'MODERATOR' ? 'PENDING' : role === 'ENGINEER' ? 'INSPECTED' : '');
  const [scope, setScope] = useState<'' | 'mine' | 'overdue'>('');
  const [page, setPage] = useState<Page>();
  const [points, setPoints] = useState<MapReport[]>();
  const [updates, setUpdates] = useState<UpdatesPage>();
  const [stats, setStats] = useState<{ query: string; data: Stats }>();
  const [district, setDistrict] = useState('');
  const [days, setDays] = useState<StatsPeriod>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inspector = role === 'INSPECTOR';
  const contractor = role === 'CONTRACTOR';
  const resident = role === 'RESIDENT';
  const hasStats = inspector;
  const revision = useRef(0);
  const parameters = [filter && `status=${filter}`, scope && `scope=${scope}`].filter(Boolean).join('&');
  const query = parameters ? `/reports?${parameters}` : '/reports';
  const statsParams = [district && `district=${encodeURIComponent(district)}`, days && `days=${days}`].filter(Boolean).join('&');
  const statsPath = statsParams ? `/stats?${statsParams}` : '/stats';

  const load = useCallback(async (signal: { active: boolean }) => {
    const request = ++revision.current;
    const current = () => signal.active && revision.current === request;
    setBusy(true);
    setError('');
    try {
      if (section === 'list') {
        const data = await api(pageSchema, query, session.token);
        if (current()) setPage(data);
      } else if (section === 'map' && !publicMode) {
        const data = await api(mapSchema, '/map', session.token);
        if (current()) setPoints(data);
      } else if (section === 'updates') {
        const data = await api(updatesSchema, '/updates', session.token);
        if (current()) setUpdates(data);
      } else if (section === 'profile' && hasStats) {
        const data = await api(statsSchema, statsPath, session.token);
        if (current()) setStats({ query: statsPath, data });
      }
    } catch (failure) { if (current()) setError(message(failure)); }
    finally { if (current()) setBusy(false); }
  }, [section, query, session.token, hasStats, statsPath, publicMode]);

  useFocusEffect(useCallback(() => {
    const signal = { active: true };
    void load(signal);
    return () => { signal.active = false; revision.current += 1; };
  }, [load]));

  async function more() {
    if (!page?.before) return;
    const request = ++revision.current;
    setBusy(true);
    try {
      const next = await api(pageSchema, `${query}${query.includes('?') ? '&' : '?'}before=${page.before}`, session.token);
      if (request === revision.current) setPage({ items: [...page.items, ...next.items], before: next.before });
    } catch (failure) { if (request === revision.current) setError(message(failure)); }
    finally { if (request === revision.current) setBusy(false); }
  }

  async function openUpdate(entry: ReportUpdate) {
    try {
      if (!entry.readAt) await api(emptySchema, `/updates/${entry.id}/read`, session.token, 'PATCH');
      onReport(entry.defect.id);
    } catch (failure) { setError(message(failure)); }
  }

  async function moreUpdates() {
    if (!updates?.before) return;
    const request = ++revision.current;
    setBusy(true);
    try {
      const next = await api(updatesSchema, `/updates?before=${updates.before}`, session.token);
      if (request === revision.current) setUpdates({ ...next, items: [...updates.items, ...next.items] });
    } catch (failure) { if (request === revision.current) setError(message(failure)); }
    finally { if (request === revision.current) setBusy(false); }
  }

  const tabs: [Section, string][] = [];
  if (role !== 'ANALYST' && role !== 'ROAD_USER') tabs.push(['list', contractor ? 'Наряды' : resident ? 'Заявки' : 'Очередь']);
  if (role !== 'ANALYST') tabs.push(['map', 'Карта']);
  if (resident) tabs.push(['updates', 'Обновления']);
  if (role === 'ANALYST' || role === 'ADMIN') tabs.push(['analytics', 'Аналитика']);
  tabs.push(['profile', 'Профиль']);
  return <View style={ui.page}>
    <PageView>
      {section === 'list' && <>
        <Text style={ui.title}>{contractor ? 'Мои наряды' : resident ? 'Мои заявки' : role === 'MODERATOR' ? 'Очередь модерации' : 'Очередь заявок'}</Text>
        {resident && <Button label="＋ Новая заявка" onPress={onNew} />}
        {inspector && <View style={ui.row}>
          {([['', 'Вся очередь'], ['mine', 'Назначены мне'], ['overdue', 'Просрочены']] as const).map(([value, label]) =>
            <Choice key={value} label={label} selected={scope === value} disabled={busy}
              onPress={() => { if (scope !== value) { setPage(undefined); setScope(value); } }} />)}
        </View>}
        <View style={ui.card}>
          <Text style={ui.eyebrow}>Статус</Text>
          <View style={ui.row}>
            <Choice label="Все" selected={!filter} disabled={busy} onPress={() => { if (filter) { setPage(undefined); setFilter(''); } }} />
            {Object.entries(statuses).filter(([key]) => !contractor || ['ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'COMPLETED'].includes(key)).map(([key, label]) => <Choice key={key} label={label} selected={filter === key}
              disabled={busy} onPress={() => { if (filter !== key) { setPage(undefined); setFilter(key as Status); } }} />)}
          </View>
        </View>
        {page?.items.map(report => <ReportCard key={report.id} report={report} onOpen={() => onReport(report.id)} />)}
        {!busy && page?.items.length === 0 && <Text style={ui.muted}>{contractor ? 'Назначенных нарядов пока нет.' : filter || inspector ? 'Заявок пока нет.' : 'Здесь будут ваши заявки.'}</Text>}
        {page?.before ? <Button label="Загрузить ещё" secondary disabled={busy} onPress={() => void more()} /> : null}
      </>}
      {section === 'map' && <>
        <Text style={ui.title}>Карта заявок</Text>
        {resident && <View style={ui.row}>
          <Choice label="Мои заявки" selected={!publicMode} onPress={() => setPublicMode(false)} />
          <Choice label="Публичная карта" selected={publicMode} onPress={() => setPublicMode(true)} />
        </View>}
        {publicMode ? <PublicMap token={session.token} /> : <>
          <Text style={ui.muted}>{resident ? 'Ваши заявки.' : contractor ? 'Ваши наряды.' : 'До 200 доступных заявок.'} Нажмите на отметку для просмотра карточки.</Text>
          {points && <InspectionMap points={points} inspector={inspector} token={session.token} onOpen={onReport} />}
          {points?.length === 0 && <Text style={ui.muted}>На карте пока нет заявок.</Text>}
        </>}
      </>}
      {section === 'updates' && <>
        <Text style={ui.title}>Обновления</Text>
        <Text style={ui.muted}>{updates?.unread ? `Непрочитанных: ${updates.unread}` : 'Изменения статусов ваших заявок'}</Text>
        {updates?.items.map(entry => <UpdateCard key={entry.id} entry={entry} onOpen={() => void openUpdate(entry)} />)}
        {updates?.items.length === 0 && <Text style={ui.muted}>Обновлений пока нет.</Text>}
        {updates?.before ? <Button label="Загрузить ещё" secondary disabled={busy} onPress={() => void moreUpdates()} /> : null}
      </>}
      {section === 'analytics' && <Analytics token={session.token} />}
      {section === 'profile' && <>
        <Text style={ui.title}>Профиль</Text>
        <View style={ui.card}><Text style={ui.heading}>{session.user.name}</Text><Text style={ui.body}>{session.user.email}</Text>
          <Text style={ui.muted}>{roleLabels[role]}</Text></View>
        {stats && <Statistics stats={stats.data} district={district} days={days} busy={busy}
          current={stats.query === statsPath} onDistrict={setDistrict} onDays={setDays} onError={failure => setError(message(failure))} />}
        {pushAvailable && (resident || inspector || contractor) && <PushSettings session={session} />}
        {role === 'ADMIN' && <Button label="Аккаунты и журнал" onPress={onAdmin} />}
        <Button label="Справка" onPress={onHelp} />
        <PrivacyLink />
        <Button label="Выйти" secondary onPress={() => void onLogout().catch(failure => setError(message(failure)))} />
      </>}
      {busy && <Loading />}
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      {section !== 'analytics' && (section !== 'profile' || hasStats) && (section !== 'map' || !publicMode) &&
        <Button label={error ? 'Повторить загрузку' : 'Обновить'} secondary disabled={busy} onPress={() => void load({ active: true })} />}
    </PageView>
    <SafeAreaView edges={['bottom']} style={{ borderTopWidth: 1, borderColor: color.line, backgroundColor: color.paper }}>
      <View style={{ flexDirection: 'row', paddingHorizontal: 12 }}>
        {tabs.map(([key, label]) => <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: section === key }}
          onPress={() => setSection(key)} style={{ flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={section === key ? ui.eyebrow : ui.muted}>{label}</Text>
        </Pressable>)}
      </View>
    </SafeAreaView>
  </View>;
}
