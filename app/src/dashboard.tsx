import { emptySchema, mapSchema, pageSchema, statsSchema, updatesSchema } from './contracts';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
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
  return <Pressable accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [ui.card, styles.report, pressed && ui.pressed]}>
    <View style={styles.reportContent}>
      <Text style={ui.muted}>№ {report.id} · {localDate(report.createdAt)}</Text>
      <Text style={ui.heading}>{report.type.label}</Text>
      <Text style={ui.body}>{report.address}</Text>
      <View style={ui.row}>
        <Badge status={report.status} />
        {report.deadlineState === 'OVERDUE' && <Text style={ui.error}>Просрочена</Text>}
      </View>
    </View>
    <Text importantForAccessibility="no" style={styles.chevron}>›</Text>
  </Pressable>;
}

type Section = 'list' | 'map' | 'updates' | 'profile' | 'analytics';
const tabSymbols: Record<Section, string> = { list: '≡', map: '⌖', updates: '◷', profile: '●', analytics: '▥' };
export function Dashboard({ session, onNew, onReport, onHelp, onLogout, onAdmin, onDeleteAccount, onMapComplaints }: {
  session: Session; onNew: () => void; onReport: (id: number) => void; onHelp: () => void; onLogout: () => Promise<void>; onAdmin: () => void;
  onDeleteAccount: () => void;
  onMapComplaints: () => void;
}) {
  const role = session.user.role;
  const { width, fontScale } = useWindowDimensions();
  const [section, setSection] = useState<Section>(role === 'ANALYST' ? 'analytics' : role === 'ROAD_USER' ? 'map' : 'list');
  const [publicMode, setPublicMode] = useState(role === 'ROAD_USER');
  const [filter, setFilter] = useState<Status | ''>(role === 'MODERATOR' ? 'PENDING' : role === 'ENGINEER' ? 'INSPECTED' : '');
  const [scope, setScope] = useState<'' | 'mine' | 'overdue'>('');
  const [showFilters, setShowFilters] = useState(false);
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
  const wrapTabs = tabs.length === 4 && width < 292 * fontScale;
  return <View style={ui.page}>
    <PageView key={section} aboveTabs>
      {section === 'list' && <>
        <View style={resident ? ui.hero : undefined}>
          <Text accessibilityRole="header" style={[ui.title, resident && ui.onHero]}>{contractor ? 'Мои наряды' : resident ? 'Мои заявки' : role === 'MODERATOR' ? 'Очередь модерации' : 'Очередь заявок'}</Text>
          {resident && <>
            <Text style={[ui.muted, ui.onHero]}>Здесь можно сообщить о дефекте и проверить, что по нему сделано.</Text>
            <Button label="＋ Новая заявка" light onPress={onNew} />
          </>}
        </View>
        {inspector && <View style={ui.row}>
          {([['', 'Вся очередь'], ['mine', 'Назначены мне'], ['overdue', 'Просрочены']] as const).map(([value, label]) =>
            <Choice key={value} label={label} selected={scope === value} disabled={busy}
              onPress={() => { if (scope !== value) { setPage(undefined); setScope(value); } }} />)}
        </View>}
        <View style={ui.card}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFilters }}
            onPress={() => setShowFilters(value => !value)} style={styles.filterToggle}>
            <Text style={[ui.body, styles.reportContent]}>Статус · {filter ? statuses[filter] : 'Все'}</Text>
            <Text importantForAccessibility="no" style={ui.eyebrow}>{showFilters ? 'Свернуть' : 'Выбрать'}</Text>
          </Pressable>
          {showFilters && <View style={ui.row}>
            <Choice label="Все" selected={!filter} disabled={busy} onPress={() => { if (filter) { setPage(undefined); setFilter(''); } }} />
            {Object.entries(statuses).filter(([key]) => !contractor || ['ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'COMPLETED'].includes(key)).map(([key, label]) => <Choice key={key} label={label} selected={filter === key}
              disabled={busy} onPress={() => { if (filter !== key) { setPage(undefined); setFilter(key as Status); } }} />)}
          </View>}
        </View>
        {page?.items.map(report => <ReportCard key={report.id} report={report} onOpen={() => onReport(report.id)} />)}
        {!busy && page?.items.length === 0 && <View style={ui.card}>
          <Text style={ui.heading}>{contractor ? 'Назначений пока нет' : 'Заявок пока нет'}</Text>
          {resident && !filter && <Text style={ui.muted}>Создайте заявку, если заметили проблему на дороге.</Text>}
        </View>}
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
        <View style={ui.hero}>
          <Text style={[ui.eyebrow, ui.onHero]}>{roleLabels[role]}</Text>
          <Text style={[ui.heading, ui.onHero]}>{session.user.name}</Text>
          <Text style={[ui.body, ui.onHero]}>{session.user.email}</Text>
        </View>
        <Button label="Выйти" secondary onPress={() => void onLogout().catch(failure => setError(message(failure)))} />
        {pushAvailable && (resident || inspector || contractor) && <PushSettings session={session} />}
        {role === 'ADMIN' && <Button label="Аккаунты и журнал" onPress={onAdmin} />}
        {(role === 'MODERATOR' || role === 'ADMIN') && <Button label="Жалобы на карте" secondary onPress={onMapComplaints} />}
        <Button label="Справка" secondary onPress={onHelp} />
        <PrivacyLink />
        {(resident || role === 'ROAD_USER') && <Button label="Удалить аккаунт" secondary onPress={onDeleteAccount} />}
        {stats && <Statistics stats={stats.data} district={district} days={days} busy={busy}
          current={stats.query === statsPath} onDistrict={setDistrict} onDays={setDays} onError={failure => setError(message(failure))} />}
      </>}
      {busy && <Loading />}
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      {section !== 'analytics' && (section !== 'profile' || hasStats) && (section !== 'map' || !publicMode) &&
        <Button label={error ? 'Повторить загрузку' : 'Обновить'} secondary disabled={busy} onPress={() => void load({ active: true })} />}
    </PageView>
    <SafeAreaView edges={['bottom']} style={styles.navigation}>
      <View style={[styles.tabs, wrapTabs && { flexWrap: 'wrap' }]}>
        {tabs.map(([key, label]) => {
          const selected = section === key;
          return <Pressable key={key} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }}
            onPress={() => setSection(key)} style={({ pressed }) => [styles.tab, wrapTabs && styles.wideTab, pressed && ui.pressed]}>
            <View importantForAccessibility="no-hide-descendants" style={[styles.tabSymbol, selected && styles.tabSymbolActive]}>
              <Text allowFontScaling={false} style={[styles.symbol, selected && ui.secondaryText]}>{tabSymbols[key]}</Text>
            </View>
            <Text style={[styles.tabLabel, selected && styles.tabLabelActive]}>{label}</Text>
          </Pressable>;
        })}
      </View>
    </SafeAreaView>
  </View>;
}

const styles = StyleSheet.create({
  report: { flexDirection: 'row', alignItems: 'center' },
  reportContent: { flex: 1, gap: 6 },
  chevron: { fontSize: 24, color: color.accent },
  filterToggle: { ...ui.row, minHeight: 44, justifyContent: 'space-between' },
  navigation: { borderTopWidth: 1, borderColor: color.line, backgroundColor: color.white },
  tabs: { flexDirection: 'row', paddingHorizontal: 6, paddingVertical: 5 },
  tab: { flex: 1, paddingVertical: 3, paddingHorizontal: 2, minHeight: 54, justifyContent: 'center', alignItems: 'center', gap: 2 },
  wideTab: { flexBasis: '50%', flexGrow: 0, flexShrink: 0 },
  tabSymbol: { minWidth: 42, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13 },
  tabSymbolActive: { backgroundColor: color.tint },
  symbol: { color: color.muted, fontSize: 21, lineHeight: 24 },
  tabLabel: { color: color.muted, fontSize: 12, textAlign: 'center' },
  tabLabelActive: { color: color.darkAccent, fontWeight: '700' },
});
