import { reportDetailSchema } from './contracts';
import { useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import { api, ApiError, message, type ReportDetail, type Status } from './api';
import { selectPhoto } from './photo';
import { useWorkingDraft } from './working-draft';
import { Button, Field, Loading, ui } from './ui';

export function InspectorActions({ report, token, onUpdated, onRefresh, draftKey }: {
  draftKey: string; report: ReportDetail; token: string; onUpdated: (report: ReportDetail) => void; onRefresh: () => Promise<void>;
}) {
  const saved = useWorkingDraft(draftKey + ':acceptance', {});
  const { note, photo } = saved.draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  async function update(status: Status, confirmed = false) {
    setBusy(true);
    setError('');
    try {
      const fields: Record<string, unknown> = { status, version: report.version, note: note.trim() || undefined, confirmed };
      if (status === 'REVIEW') fields.photo = photo?.base64;
      await saved.flush();
      const updated = await api(reportDetailSchema, `/reports/${report.id}/status`, token, 'PATCH', fields);
      await saved.clear();
      onUpdated(updated);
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
    try { const chosen = await selectPhoto(camera); if (chosen) await saved.attach(chosen); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  if (!['IN_PROGRESS', 'REVIEW'].includes(report.status) || (report.status === 'IN_PROGRESS' && report.task?.contractor)) return null;
  const disabled = busy || stale || !saved.ready;
  const sectionTitle: Partial<Record<Status, string>> = {
    IN_PROGRESS: 'Результат работ', REVIEW: 'Приёмка работ',
  };
  return <View style={ui.card}>
    <Text style={ui.heading}>{sectionTitle[report.status]}</Text>
    <Field label="Комментарий к результату" value={note} onChangeText={value => saved.update('note', value)} multiline maxLength={1500} editable={!disabled} />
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
    {!!saved.error && <Text style={ui.error} accessibilityRole="alert">{saved.error}</Text>}
    {busy && <Loading />}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    {stale && <Button secondary label="Загрузить актуальную карточку" onPress={() => void onRefresh()} />}
  </View>;
}
