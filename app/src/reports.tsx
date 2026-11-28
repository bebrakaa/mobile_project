import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Image, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, baseUrl, localDate, message, statuses, type Catalog, type MapReport, type Page, type Report, type ReportDetail, type ReportUpdate, type Session, type Status, type UpdatesPage } from './api';
import { ReportRating, UpdateCard } from './feedback';
import { Assignment, shareInspection } from './assignment';
import { ReportMap } from './map';
import { selectPhoto } from './photo';
import { Badge, Button, Choice, color, Field, Loading, PageView, PrivacyLink, ui } from './ui';

const deadlineLabels = { ON_TIME: 'По графику', DUE_SOON: 'До срока меньше суток', OVERDUE: 'Просрочена', DONE: 'В срок', LATE: 'Выполнена с опозданием' };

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

type Section = 'list' | 'map' | 'updates' | 'profile';
type Stats = { counts: Partial<Record<Status, number>>; overdue: number; districts: Catalog['districts'] };
export function Dashboard({ session, onNew, onReport, onHelp, onLogout }: {
  session: Session; onNew: () => void; onReport: (id: number) => void; onHelp: () => void; onLogout: () => Promise<void>;
}) {
  const [section, setSection] = useState<Section>('list');
  const [filter, setFilter] = useState<Status | ''>('');
  const [scope, setScope] = useState<'' | 'mine' | 'overdue'>('');
  const [page, setPage] = useState<Page>();
  const [points, setPoints] = useState<MapReport[]>();
  const [updates, setUpdates] = useState<UpdatesPage>();
  const [stats, setStats] = useState<Stats>();
  const [district, setDistrict] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inspector = session.user.role === 'INSPECTOR';
  const parameters = [filter && `status=${filter}`, scope && `scope=${scope}`].filter(Boolean).join('&');
  const query = parameters ? `/reports?${parameters}` : '/reports';

  const load = useCallback(async (signal: { active: boolean }) => {
    setBusy(true);
    setError('');
    try {
      if (section === 'list') {
        const data = await api<Page>(query, session.token);
        if (signal.active) setPage(data);
      } else if (section === 'map') {
        const data = await api<MapReport[]>('/map', session.token);
        if (signal.active) setPoints(data);
      } else if (section === 'updates') {
        const data = await api<UpdatesPage>('/updates', session.token);
        if (signal.active) setUpdates(data);
      } else if (inspector) {
        const data = await api<Stats>(district ? `/stats?district=${encodeURIComponent(district)}` : '/stats', session.token);
        if (signal.active) setStats(data);
      }
    } catch (failure) { if (signal.active) setError(message(failure)); }
    finally { if (signal.active) setBusy(false); }
  }, [section, query, session.token, inspector, district]);

  useFocusEffect(useCallback(() => {
    const signal = { active: true };
    void load(signal);
    return () => { signal.active = false; };
  }, [load]));

  async function more() {
    if (!page?.before) return;
    setBusy(true);
    try {
      const next = await api<Page>(`${query}${query.includes('?') ? '&' : '?'}before=${page.before}`, session.token);
      setPage({ items: [...page.items, ...next.items], before: next.before });
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function openUpdate(entry: ReportUpdate) {
    try {
      if (!entry.readAt) await api<void>(`/updates/${entry.id}/read`, session.token, 'PATCH');
      onReport(entry.defect.id);
    } catch (failure) { setError(message(failure)); }
  }

  async function moreUpdates() {
    if (!updates?.before) return;
    setBusy(true);
    try {
      const next = await api<UpdatesPage>(`/updates?before=${updates.before}`, session.token);
      setUpdates({ ...next, items: [...updates.items, ...next.items] });
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  const tabs: [Section, string][] = [['list', inspector ? 'Очередь' : 'Заявки'], ['map', 'Карта']];
  if (!inspector) tabs.push(['updates', 'Обновления']);
  tabs.push(['profile', 'Профиль']);
  return <View style={ui.page}>
    <PageView>
      {section === 'list' && <>
        <Text style={ui.title}>{inspector ? 'Очередь заявок' : 'Мои заявки'}</Text>
        {!inspector && <Button label="＋ Новая заявка" onPress={onNew} />}
        {inspector && <View style={ui.row}>
          {([['', 'Вся очередь'], ['mine', 'Назначены мне'], ['overdue', 'Просрочены']] as const).map(([value, label]) =>
            <Choice key={value} label={label} selected={scope === value} disabled={busy}
              onPress={() => { if (scope !== value) { setPage(undefined); setScope(value); } }} />)}
        </View>}
        <View style={ui.card}>
          <Text style={ui.eyebrow}>Статус</Text>
          <View style={ui.row}>
            <Choice label="Все" selected={!filter} disabled={busy} onPress={() => { if (filter) { setPage(undefined); setFilter(''); } }} />
            {Object.entries(statuses).map(([key, label]) => <Choice key={key} label={label} selected={filter === key}
              disabled={busy} onPress={() => { if (filter !== key) { setPage(undefined); setFilter(key as Status); } }} />)}
          </View>
        </View>
        {page?.items.map(report => <ReportCard key={report.id} report={report} onOpen={() => onReport(report.id)} />)}
        {!busy && page?.items.length === 0 && <Text style={ui.muted}>{filter || inspector ? 'Заявок пока нет.' : 'Здесь будут ваши заявки.'}</Text>}
        {page?.before ? <Button label="Загрузить ещё" secondary disabled={busy} onPress={() => void more()} /> : null}
      </>}
      {section === 'map' && <>
        <Text style={ui.title}>Карта заявок</Text>
        <Text style={ui.muted}>{inspector ? 'Последние 200 заявок. Нажмите на отметку для просмотра карточки.' : 'Ваши заявки. Нажмите на отметку для просмотра карточки.'}</Text>
        {points && <ReportMap reports={points} onOpen={onReport} />}
        {points?.length === 0 && <Text style={ui.muted}>На карте пока нет заявок.</Text>}
      </>}
      {section === 'updates' && <>
        <Text style={ui.title}>Обновления</Text>
        <Text style={ui.muted}>{updates?.unread ? `Непрочитанных: ${updates.unread}` : 'Изменения статусов ваших заявок'}</Text>
        {updates?.items.map(entry => <UpdateCard key={entry.id} entry={entry} onOpen={() => void openUpdate(entry)} />)}
        {updates?.items.length === 0 && <Text style={ui.muted}>Обновлений пока нет.</Text>}
        {updates?.before ? <Button label="Загрузить ещё" secondary disabled={busy} onPress={() => void moreUpdates()} /> : null}
      </>}
      {section === 'profile' && <>
        <Text style={ui.title}>Профиль</Text>
        <View style={ui.card}><Text style={ui.heading}>{session.user.name}</Text><Text style={ui.body}>{session.user.email}</Text>
          <Text style={ui.muted}>{inspector ? 'Инспектор' : 'Житель'}</Text></View>
        {stats && <View style={ui.card}>
          <Text style={ui.heading}>Сводка по заявкам</Text>
          <View style={ui.row}>
            {[{ id: '', name: 'Весь город' }, ...stats.districts, { id: 'unassigned', name: 'Без района' }].map(area =>
              <Choice key={area.id} label={area.name} selected={district === area.id} disabled={busy} onPress={() => setDistrict(area.id)} />)}
          </View>
          <Text style={ui.body}>Всего: {Object.values(stats.counts).reduce((total, count) => total + count, 0)}</Text>
          {Object.entries(statuses).map(([key, label]) => <View key={key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={[ui.muted, { flex: 1 }]}>{label}</Text>
            <Text style={ui.body}>{stats.counts[key as Status] ?? 0}</Text>
          </View>)}
          <Text style={stats.overdue ? ui.error : ui.muted}>Просрочено: {stats.overdue}</Text>
        </View>}
        <Button label="Справка" onPress={onHelp} />
        <PrivacyLink />
        <Button label="Выйти" secondary onPress={() => void onLogout().catch(failure => setError(message(failure)))} />
      </>}
      {busy && <Loading />}
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      {(section !== 'profile' || inspector) && <Button label={error ? 'Повторить загрузку' : 'Обновить'} secondary disabled={busy} onPress={() => void load({ active: true })} />}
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

export function ReportDetailScreen({ session, id, onReport }: { session: Session; id: number; onReport: (id: number) => void }) {
  const [report, setReport] = useState<ReportDetail>();
  const [error, setError] = useState('');
  const [nearby, setNearby] = useState<(Report & { distance: number })[]>();
  const [activePhoto, setActivePhoto] = useState<string>();
  const [loading, setLoading] = useState(true);
  const inspector = session.user.role === 'INSPECTOR';

  async function load() {
    setLoading(true);
    setError('');
    try { setReport(await api<ReportDetail>(`/reports/${id}`, session.token)); }
    catch (failure) { setError(message(failure)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [id, session.token]);
  const mayEdit = report && inspector && (!report.inspector || report.inspector.id === session.user.id);

  return <PageView>
    {report && <>
      <Text style={ui.title}>{report.type.label}</Text>
      <Badge status={report.status} />
      <View style={ui.card}>
        <Text style={ui.heading}>{report.address}</Text>
        <Text style={ui.muted}>{report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}</Text>
        <Text style={ui.body}>{report.description}</Text>
        {report.inspector && <Text style={ui.muted}>Инспектор · {report.inspector.name}</Text>}
      </View>
      {report.priority !== null && <View style={ui.card}>
        <Text style={ui.heading}>Результат осмотра</Text>
        <Text style={ui.body}>{report.inspectionNote}</Text>
        <Text style={ui.muted}>Площадь · {report.area} м². Степень повреждения · {report.severity} из 3.</Text>
        <Text style={ui.body}>Приоритет · {report.priority} баллов</Text>
        <Text style={ui.muted}>Вес категории + удвоенная степень повреждения.</Text>
        {inspector && <Button label="Поделиться ведомостью" secondary
          onPress={() => void shareInspection(report).catch(failure => setError(message(failure)))} />}
      </View>}
      {report.task && <View style={ui.card}>
        <Text style={ui.heading}>Срок работ</Text>
        <Text style={ui.body}>{localDate(report.task.deadline)}</Text>
        {report.task.instruction && <Text style={ui.body}>{report.task.instruction}</Text>}
        {report.deadlineState && <Text style={ui.muted}>{deadlineLabels[report.deadlineState]}</Text>}
      </View>}
      {report.photos.length > 0 && <View style={ui.card}>
        <Text style={ui.heading}>Фотографии</Text>
        <View style={ui.row}>{report.photos.map((item, index) => <Button key={item.id} secondary
          label={item.kind === 'BEFORE' ? 'До работ' : `После работ · ${index + 1}`}
          onPress={() => setActivePhoto(activePhoto === item.id ? undefined : item.id)} />)}</View>
        {activePhoto && <ReportPhoto key={activePhoto} reportId={id} photoId={activePhoto} token={session.token} />}
      </View>}
      {mayEdit && <InspectorActions key={report.version} report={report} token={session.token} onUpdated={setReport} onRefresh={load} />}
      {mayEdit && report.inspector && !['COMPLETED', 'REJECTED'].includes(report.status) &&
        <Assignment key={report.version} report={report} token={session.token} onUpdated={setReport} onRefresh={load} />}
      {inspector && report.status === 'PENDING' && <View style={ui.card}>
        <Text style={ui.heading}>Заявки рядом</Text>
        <Button label="Проверить дубликаты" secondary onPress={() => void api<(Report & { distance: number })[]>(`/reports/${id}/nearby`, session.token)
          .then(setNearby).catch(failure => setError(message(failure)))} />
        {nearby?.map(item => <Button key={item.id} secondary label={`№ ${item.id} · ${item.address} · ${item.distance} м`} onPress={() => onReport(item.id)} />)}
        {nearby?.length === 0 && <Text style={ui.muted}>Похожих активных заявок в радиусе 75 м нет.</Text>}
      </View>}
      {report.status === 'COMPLETED' && <ReportRating reportId={id} token={session.token} rating={report.rating}
        canRate={!inspector} onSaved={rating => setReport(old => old && { ...old, rating })} />}
      <Text style={ui.heading}>История заявки</Text>
      {report.history.map((entry, index) => <View key={`${entry.createdAt}-${index}`} style={ui.card}>
        <Text style={ui.eyebrow}>{localDate(entry.createdAt)}</Text>
        <Text style={ui.body}>{statuses[entry.status]}</Text>
        {entry.note && <Text style={ui.muted}>{entry.note}</Text>}
      </View>)}
    </>}
    {loading && <Loading />}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    <Button secondary label="Обновить карточку" disabled={loading} onPress={() => void load()} />
  </PageView>;
}

function ReportPhoto({ reportId, photoId, token }: { reportId: number; photoId: string; token: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  if (status === 'error') return <>
    <Text accessibilityRole="alert" style={ui.error}>Не удалось загрузить фотографию.</Text>
    <Button label="Загрузить фото повторно" secondary onPress={() => {
      setStatus('loading');
      setAttempt(attempt + 1);
    }} />
  </>;

  return <>
    {status === 'loading' && <Loading />}
    <Image
      key={attempt}
      // The Android Image component forwards request headers from the source array.
      source={[{ uri: `${baseUrl}/api/reports/${reportId}/photos/${photoId}`,
        headers: { Authorization: `Bearer ${token}` }, cache: 'reload' }]}
      accessible={status === 'ready'}
      accessibilityLabel={status === 'ready' ? 'Фотография заявки' : undefined}
      onLoad={() => setStatus('ready')}
      onError={() => setStatus('error')}
      resizeMode="contain"
      style={{ height: 230, width: '100%' }}
    />
  </>;
}

function InspectorActions({ report, token, onUpdated, onRefresh }: {
  report: ReportDetail; token: string; onUpdated: (report: ReportDetail) => void; onRefresh: () => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [severity, setSeverity] = useState(2);
  const [area, setArea] = useState('');
  const [instruction, setInstruction] = useState('');
  const [days, setDays] = useState('7');
  const [photo, setPhoto] = useState<{ uri: string; base64: string }>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [typeId, setTypeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  async function update(status: Status, confirmed = false) {
    setBusy(true);
    setError('');
    try {
      const fields: Record<string, unknown> = { status, version: report.version, note: note.trim() || undefined, confirmed };
      if (report.status === 'ACCEPTED') {
        const duration = Number(days);
        const size = Number(area.replace(',', '.'));
        if (!Number.isInteger(duration) || duration < 1 || duration > 365 || !(size > 0 && size <= 100_000)
          || note.trim().length < 3 || instruction.trim().length < 3) {
          throw new Error('Укажите площадь, срок от 1 до 365 дней, результат осмотра и задание.');
        }
        Object.assign(fields, { typeId: typeId || undefined, severity, area: size, instruction, deadline: new Date(Date.now() + duration * 86_400_000).toISOString() });
      }
      if (status === 'REVIEW') fields.photo = photo?.base64;
      onUpdated(await api<ReportDetail>(`/reports/${report.id}/status`, token, 'PATCH', fields));
    } catch (failure) {
      setError(message(failure));
      if (failure instanceof ApiError && failure.status === 409) setStale(true);
    } finally { setBusy(false); }
  }
  function confirm(status: Status, title: string, detail: string) {
    Alert.alert(title, detail, [{ text: 'Отмена', style: 'cancel' }, { text: 'Подтвердить', onPress: () => void update(status, true) }]);
  }
  async function attach(camera: boolean) {
    setBusy(true);
    setError('');
    try { const chosen = await selectPhoto(camera); if (chosen) setPhoto(chosen); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  if (['COMPLETED', 'REJECTED'].includes(report.status)) return null;
  const disabled = busy || stale;
  const sectionTitle: Partial<Record<Status, string>> = {
    PENDING: 'Проверка заявки', ACCEPTED: 'Осмотр и назначение работ', IN_PROGRESS: 'Результат работ', REVIEW: 'Приёмка работ',
  };
  return <View style={ui.card}>
    <Text style={ui.heading}>{sectionTitle[report.status]}</Text>
    <Field label={report.status === 'ACCEPTED' ? 'Результат осмотра' : report.status === 'PENDING' ? 'Комментарий / причина отклонения' : 'Комментарий к результату'} value={note} onChangeText={setNote} multiline maxLength={1500} editable={!disabled} />
    {report.status === 'PENDING' && <>
      <Button label="Принять заявку" disabled={disabled} onPress={() => void update('ACCEPTED')} />
      <Button label="Отклонить заявку" secondary disabled={disabled || note.trim().length < 3}
        onPress={() => confirm('REJECTED', 'Отклонить заявку?', 'Житель увидит указанную причину.')} />
    </>}
    {report.status === 'ACCEPTED' && <>
      <Button label="Уточнить категорию" disabled={disabled} secondary onPress={() => void api<Catalog>('/catalog', token).then(setCatalog).catch(failure => setError(message(failure)))} />
      {catalog && <View style={ui.row}>{catalog.types.map(type => <Button key={type.id} label={type.label} secondary={typeId !== type.id} disabled={disabled} onPress={() => setTypeId(type.id)} />)}</View>}
      <Field label="Площадь, м²" keyboardType="decimal-pad" value={area} onChangeText={setArea} editable={!disabled} />
      <Text style={ui.body}>Степень повреждения</Text>
      <View style={ui.row}>{[1, 2, 3].map((level, index) => <Button key={level} label={['Слабая', 'Средняя', 'Сильная'][index]}
        secondary={level !== severity} disabled={disabled} onPress={() => setSeverity(level)} />)}</View>
      <Field label="Задание" value={instruction} onChangeText={setInstruction} multiline maxLength={1000} editable={!disabled} />
      <Field label="Срок, дней" keyboardType="number-pad" value={days} onChangeText={setDays} editable={!disabled} />
      <Button label="Назначить работы" disabled={disabled} onPress={() => void update('IN_PROGRESS')} />
    </>}
    {report.status === 'IN_PROGRESS' && <>
      {photo && <Image source={{ uri: photo.uri }} style={{ height: 150, width: '100%' }} accessibilityLabel="Фото результата" />}
      <View style={ui.row}><Button label="Снять фото" secondary disabled={disabled} onPress={() => void attach(true)} />
        <Button label="Из галереи" secondary disabled={disabled} onPress={() => void attach(false)} /></View>
      <Button label="Передать на приёмку" disabled={disabled || !photo || note.trim().length < 3} onPress={() => void update('REVIEW')} />
    </>}
    {report.status === 'REVIEW' && <>
      <Button label="Принять работы" disabled={disabled} onPress={() => confirm('COMPLETED', 'Принять работы?', 'Заявка перейдёт в статус «Выполнена».')} />
      <Button label="Вернуть в работу" secondary disabled={disabled || note.trim().length < 3} onPress={() => void update('IN_PROGRESS')} />
    </>}
    {busy && <Loading />}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    {stale && <Button secondary label="Загрузить актуальную карточку" onPress={() => void onRefresh()} />}
  </View>;
}
