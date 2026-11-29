import { catalogSchema, reportDetailSchema } from './contracts';
import { useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import { api, ApiError, message, type Catalog, type ReportDetail, type Status } from './api';
import { selectPhoto } from './photo';
import { Button, Field, Loading, ui } from './ui';

export function InspectorActions({ report, token, onUpdated, onRefresh }: {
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
      onUpdated(await api(reportDetailSchema, `/reports/${report.id}/status`, token, 'PATCH', fields));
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
      <Button label="Уточнить категорию" disabled={disabled} secondary onPress={() => void api(catalogSchema, '/catalog', token).then(setCatalog).catch(failure => setError(message(failure)))} />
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
