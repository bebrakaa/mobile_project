import { inspectorsSchema, reportDetailSchema } from './contracts';
import { useState } from 'react';
import { Alert, Share, Text, View } from 'react-native';
import { api, ApiError, localDate, message, type ReportDetail } from './api';
import { Button, Choice, ui } from './ui';

export function Assignment({ report, token, onUpdated, onRefresh }: {
  report: ReportDetail; token: string; onUpdated: (report: ReportDetail) => void; onRefresh: () => Promise<void>;
}) {
  const [inspectors, setInspectors] = useState<{ id: string; name: string }[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  async function load() {
    setBusy(true);
    setError('');
    try { setInspectors(await api(inspectorsSchema, '/inspectors', token)); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function transfer(inspectorId: string) {
    setBusy(true);
    setError('');
    try {
      onUpdated(await api(reportDetailSchema, `/reports/${report.id}/inspector`, token, 'PATCH', { inspectorId, version: report.version }));
    } catch (failure) {
      setError(message(failure));
      setStale(failure instanceof ApiError && failure.status === 409);
    } finally { setBusy(false); }
  }

  return <View style={ui.card}>
    <Text style={ui.heading}>Ответственный</Text>
    <Text style={ui.body}>{report.inspector?.name}</Text>
    {!inspectors && <Button label={busy ? 'Загрузка…' : 'Передать заявку'} secondary disabled={busy} onPress={() => void load()} />}
    {inspectors?.length === 0 && <Text style={ui.muted}>Других инспекторов пока нет.</Text>}
    <View style={ui.row}>{inspectors?.map(person => <Choice key={person.id} label={person.name} selected={false}
      disabled={busy || stale} onPress={() => Alert.alert('Передать заявку?', `Ответственный: ${person.name}`, [
        { text: 'Отмена', style: 'cancel' }, { text: 'Передать', onPress: () => void transfer(person.id) },
      ])} />)}</View>
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    {stale && <Button label="Обновить карточку" secondary onPress={() => void onRefresh()} />}
  </View>;
}

export function shareInspection(report: ReportDetail) {
  const title = `Дефектная ведомость по заявке № ${report.id}`;
  const lines = [
    title, '', report.type.label, report.address, `${report.latitude}, ${report.longitude}`,
    report.inspector ? `Инспектор: ${report.inspector.name}` : '',
    `Площадь: ${report.area} м²`, `Степень повреждения: ${report.severity} из 3`,
    `Приоритет: ${report.priority}`, report.inspectionNote,
    report.task ? `Плановый срок: ${localDate(report.task.deadline)}` : '',
    report.task?.instruction,
  ];
  return Share.share({ title, message: lines.filter(line => line != null).join('\n') });
}
