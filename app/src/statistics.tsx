import { Share, Text, View } from 'react-native';
import { statuses, type Stats, type Status } from './api';
import { Button, Choice, color, ui } from './ui';

export type StatsPeriod = '' | '7' | '30';
const periods: [StatsPeriod, string][] = [['', 'Всё время'], ['7', '7 дней'], ['30', '30 дней']];

export function Statistics({ stats, district, days, busy, current, onDistrict, onDays, onError }: {
  stats: Stats; district: string; days: StatsPeriod; busy: boolean; current: boolean;
  onDistrict: (id: string) => void; onDays: (days: StatsPeriod) => void; onError: (error: unknown) => void;
}) {
  const areas = [{ id: '', name: 'Весь город' }, ...stats.districts, { id: 'unassigned', name: 'Без района' }];
  const total = Object.values(stats.counts).reduce((sum, count) => sum + count, 0);
  const rows = Object.entries(statuses).map(([key, label]) => ({ label, count: stats.counts[key as Status] ?? 0 }));

  function share() {
    const area = areas.find(item => item.id === district)?.name;
    const period = periods.find(item => item[0] === days)?.[1];
    const lines = [
      'Дорожный монитор · Сводка', area, period, `Всего: ${total}`,
      ...rows.map(row => `${row.label} — ${row.count}`), `Просрочено: ${stats.overdue}`,
    ];
    void Share.share({ message: lines.filter(Boolean).join('\n') }).catch(onError);
  }

  return <View style={ui.card}>
    <Text style={ui.heading}>Сводка по заявкам</Text>
    <Text style={ui.eyebrow}>Территория</Text>
    <View style={ui.row}>{areas.map(area =>
      <Choice key={area.id} label={area.name} selected={district === area.id} disabled={busy} onPress={() => onDistrict(area.id)} />)}</View>
    <Text style={ui.eyebrow}>Период подачи</Text>
    <View style={ui.row}>{periods.map(([value, label]) =>
      <Choice key={value} label={label} selected={days === value} disabled={busy} onPress={() => onDays(value)} />)}</View>
    {current && !busy && <>
      <Text style={ui.body}>Всего: {total}</Text>
      {total === 0 ? <Text style={ui.muted}>По этим условиям заявок нет.</Text> : rows.map(row =>
        <View key={row.label} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={[ui.muted, { flex: 1 }]}>{row.label}</Text>
            <Text style={ui.body}>{row.count}</Text>
          </View>
          <View style={{ height: 5, borderRadius: 3, backgroundColor: color.line }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={{ width: `${100 * row.count / total}%`, height: 5, borderRadius: 3, backgroundColor: color.accent }} />
          </View>
        </View>)}
      <Text style={stats.overdue ? ui.error : ui.muted}>Просрочено: {stats.overdue}</Text>
      <Button label="Поделиться сводкой" secondary onPress={share} />
    </>}
  </View>;
}
