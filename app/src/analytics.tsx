import { useEffect, useState } from 'react';
import { Share, Text, useWindowDimensions, View } from 'react-native';
import { api, localDate, message, statuses, type Status } from './api';
import { analyticsSchema, registryPageSchema, wearReportSchema, type AnalyticsData, type RegistryPage, type WearData } from './contracts';
import { materials } from './geo-editor';
import { ReportMap } from './map';
import { Badge, Button, Choice, color, Disclosure, Loading, ui } from './ui';

const periods = [['', 'Всё время'], ['7', '7 дней'], ['30', '30 дней'], ['90', '90 дней']] as const;
const formatNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
function rubles(kopecks: string) {
  const parts = kopecks.padStart(3, '0');
  const whole = parts.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return `${whole},${parts.slice(-2)} ₽`;
}
const percent = (part: number, total: number) => total ? `${formatNumber.format(100 * part / total)}%` : '—';

function Metrics({ data }: { data: AnalyticsData }) {
  const { width, fontScale } = useWindowDimensions();
  const columns = width / fontScale >= 340;
  const counts = [
    { label: 'Заявки', value: String(data.reports), highlighted: true },
    { label: 'Принято работ', value: String(data.closed) },
    { label: 'Сдано в срок', value: percent(data.onTime, data.closed) },
    { label: 'Активные просрочки', value: String(data.overdue), warning: data.overdue > 0 },
  ];
  return <>
    <Text accessibilityRole="header" style={ui.heading}>Обращения и сроки</Text>
    <View style={{ gap: 8, flexDirection: columns ? 'row' : 'column', flexWrap: columns ? 'wrap' : 'nowrap' }}>
      {counts.map(({ label, value, highlighted, warning }) => <View key={label} accessible accessibilityLabel={`${label} · ${value}`}
        style={[ui.card, columns && { flexBasis: '47%', flexGrow: 1 }, highlighted && { backgroundColor: color.cream, borderColor: '#E8CBB8' }]}>
        <Text style={[ui.title, { fontSize: 28 }, highlighted && ui.secondaryText, warning && { color: '#A12D24' }]}>{value}</Text>
        <Text style={ui.muted}>{label}</Text>
      </View>)}
    </View>
    <View style={[ui.card, { backgroundColor: color.cream, borderColor: '#E8CBB8' }]}>
      <Text accessibilityRole="header" style={ui.heading}>Подробности по срокам</Text>
      <Text style={ui.body}>Выдано нарядов · {data.scheduled}</Text>
      <Text style={ui.body}>Среднее время до решения · {data.meanDecisionMinutes == null ? '—' : `${formatNumber.format(data.meanDecisionMinutes)} мин`}</Text>
      <Text style={ui.body}>Сдано в срок · {data.onTime} из {data.closed}</Text>
    </View>
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.heading}>Смета по нарядам</Text>
      <Text style={ui.muted}>По выданным работам</Text>
      <Text style={ui.heading}>{rubles(data.plannedKopecks)}</Text>
      <Text style={ui.muted}>По принятым работам</Text>
      <Text style={ui.heading}>{rubles(data.acceptedKopecks)}</Text>
      <Text style={ui.muted}>Суммы по актуальным версиям нарядов.</Text>
    </View>
    <Text style={ui.heading}>Подрядчики</Text>
    {!data.ranking.length && <Text style={ui.muted}>В выбранном периоде пока нет нарядов.</Text>}
    {data.ranking.map((row, index) => <View key={`${row.name}-${index}`} style={ui.card}>
      <Text style={ui.heading}>{row.name}</Text>
      <Text style={ui.body}>Рейтинг · {row.score === null ? 'мало данных' : `${row.score} из 100`}</Text>
      <Text style={ui.muted}>В срок · {percent(row.onTime, row.closed)}. Принято работ · {row.closed}.</Text>
      <Text style={ui.muted}>Оценка жителей · {row.quality === null ? '—' : formatNumber.format(row.quality)} из 5. Оценок · {row.rated}.</Text>
      <Text style={ui.muted}>Смета · {rubles(row.plannedKopecks)}</Text>
    </View>)}
    {data.ranking.length > 0 && <Text style={ui.muted}>На итоговый балл влияют доля работ в срок (60%) и оценки жителей (40%).</Text>}
  </>;
}

function Registry({ token, filter, revision }: { token: string; filter: string; revision: number }) {
  const [status, setStatus] = useState<Status | ''>('');
  const [page, setPage] = useState<{ path: string; data: RegistryPage }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/analytics/registry?${[filter, status && `status=${status}`].filter(Boolean).join('&')}`;
  const displayed = page?.path === path ? page.data : undefined;
  useEffect(() => {
    let active = true;
    setBusy(true); setError('');
    void api(registryPageSchema, path, token).then(data => { if (active) setPage({ path, data }); })
      .catch(failure => { if (active) setError(message(failure)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [path, token, revision]);

  async function more() {
    if (!displayed?.before) return;
    setBusy(true); setError('');
    try {
      const next = await api(registryPageSchema, `${path}&before=${displayed.before}`, token);
      setPage(old => old?.path === path ? { path, data: { rows: [...old.data.rows, ...next.rows], before: next.before } } : old);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  return <>
    <Text style={ui.heading}>Реестр дефектов</Text>
    <Disclosure label="Статус" summary={status ? statuses[status] : 'Все статусы'}>
      <View style={ui.row}>
        <Choice label="Все статусы" selected={!status} disabled={busy} onPress={() => setStatus('')} />
        {Object.entries(statuses).map(([key, label]) => <Choice key={key} label={label} selected={status === key} disabled={busy} onPress={() => setStatus(key as Status)} />)}
      </View>
    </Disclosure>
    {displayed?.rows.map(row => <View key={row.id} style={ui.card}>
      <Text style={ui.eyebrow}>№ {row.id} · {localDate(row.createdAt)}</Text>
      <Text style={ui.heading}>{row.type.label}</Text>
      <Text style={ui.muted}>{row.district?.name ?? 'Без района'}. Приоритет · {row.priority ?? '—'}.</Text>
      <Badge status={row.status} />
      {row.deadlineState === 'OVERDUE' && <Text style={ui.error}>Просрочена</Text>}
    </View>)}
    {!busy && displayed?.rows.length === 0 && <Text style={ui.muted}>По этим условиям дефекты не найдены.</Text>}
    {displayed?.before && <Button label="Показать ещё" secondary disabled={busy} onPress={() => void more()} />}
    {busy && <Loading />}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
  </>;
}

export function Analytics({ token }: { token: string }) {
  const [section, setSection] = useState<'summary' | 'registry' | 'heat' | 'wear'>('summary');
  const [district, setDistrict] = useState('');
  const [period, setPeriod] = useState<(typeof periods)[number][0]>('30');
  const [result, setResult] = useState<{ path: string; data: AnalyticsData }>();
  const [wear, setWear] = useState<WearData>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const filter = [district && `district=${encodeURIComponent(district)}`, period && `days=${period}`].filter(Boolean).join('&');
  const path = `/analytics/summary?${filter}`;
  const wearTab = section === 'wear';

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    const load = wearTab ? api(wearReportSchema, '/analytics/wear', token).then(data => { if (active) setWear(data); })
      : api(analyticsSchema, path, token).then(data => { if (active) setResult({ path, data }); });
    void load.catch(failure => { if (active) setError(message(failure)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [path, revision, token, wearTab]);

  const options = [{ id: '', name: 'Весь город' }, ...(result?.data.districts ?? []), { id: 'unassigned', name: 'Без района' }];
  const data = result?.path === path ? result.data : undefined;
  function share(summary: AnalyticsData) {
    const body = ['Дорожный монитор · Аналитика', options.find(item => item.id === district)?.name,
      periods.find(item => item[0] === period)?.[1], `Заявок: ${summary.reports}`, `Принято работ: ${summary.closed}`,
      `В срок: ${summary.onTime}`, `Просрочено: ${summary.overdue}`, `По выданным работам: ${rubles(summary.plannedKopecks)}`,
      `По принятым работам: ${rubles(summary.acceptedKopecks)}`];
    void Share.share({ message: body.filter(Boolean).join('\n') }).catch(failure => setError(message(failure)));
  }

  return <>
    <Text style={ui.title}>Аналитика</Text>
    <View style={ui.row}>
      <Choice label="Сводка" selected={section === 'summary'} onPress={() => setSection('summary')} />
      <Choice label="Реестр" selected={section === 'registry'} onPress={() => setSection('registry')} />
      <Choice label="Карта плотности" selected={section === 'heat'} onPress={() => setSection('heat')} />
      <Choice label="Износ знаков" selected={wearTab} onPress={() => setSection('wear')} />
    </View>
    {!wearTab && <Disclosure label="Фильтры отчёта"
      summary={`${options.find(item => item.id === district)?.name ?? 'Территория'} · ${periods.find(item => item[0] === period)?.[1]}`}>
      <Text style={ui.eyebrow}>Территория</Text>
      <View style={ui.row}>{options.map(item => <Choice key={item.id} label={item.name} selected={district === item.id} onPress={() => setDistrict(item.id)} />)}</View>
      <Text style={ui.eyebrow}>Период подачи</Text>
      <View style={ui.row}>{periods.map(([value, label]) => <Choice key={value} label={label} selected={value === period} onPress={() => setPeriod(value)} />)}</View>
    </Disclosure>}
    {data && section === 'summary' && <>
      <Metrics data={data} />
      <Button label="Поделиться отчётом" secondary disabled={busy} onPress={() => share(data)} />
    </>}
    {data && section === 'heat' && <>
      <Text style={ui.heading}>Концентрация подтверждённых дефектов</Text>
      <Text style={ui.muted}>Охра: 1–3 · Оранжевый: 4–9 · Красный: 10 и более дефектов.</Text>
      <ReportMap heat={data.heat} />
      {!data.heat.length && <Text style={ui.muted}>По выбранным условиям точек пока нет.</Text>}
      {data.heatLimited && <Text style={ui.muted}>Показаны 300 самых плотных ячеек.</Text>}
    </>}
    {section === 'registry' && <Registry token={token} filter={filter} revision={revision} />}
    {wearTab && wear && <>
      <Text style={ui.heading}>Оценка риска износа</Text>
      <Text style={ui.muted}>Баллы показывают порядок проверки по возрасту, материалу, заморозкам и трафику.</Text>
      {!wear.items.length && <Text style={ui.muted}>В ГИС пока нет дорожных знаков с полным набором данных.</Text>}
      {wear.items.map(item => <View key={item.id} style={ui.card}>
        <Text style={ui.heading}>{item.name}</Text>
        <Text style={item.score >= 70 ? ui.error : ui.body}>Риск · {item.score} из 100</Text>
        <Text style={ui.muted}>Установлен в {item.factors.installedYear} г. · {item.age} лет · {materials[item.factors.material]}</Text>
        <Text style={ui.muted}>Заморозки · {item.factors.freezeDays} дней в год. Трафик · {item.factors.dailyTraffic} в сутки.</Text>
      </View>)}
      {wear.limited && <Text style={ui.muted}>Показано 300 недавно обновлённых знаков.</Text>}
    </>}
    {busy && <Loading />}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <Button label={error ? 'Повторить загрузку' : 'Обновить отчёт'} secondary disabled={busy} onPress={() => setRevision(value => value + 1)} />
  </>;
}
