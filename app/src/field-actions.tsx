import { useEffect, useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import { api, ApiError, message, type Catalog, type ReportDetail } from './api';
import { catalogSchema, inspectorsSchema, reportDetailSchema } from './contracts';
import { selectPhoto } from './photo';
import { Button, Choice, Field, Loading, ui } from './ui';

type Props = { report: ReportDetail; token: string; onUpdated: (value: ReportDetail) => void; onRefresh: () => Promise<void> };

function useAction({ report, token, onUpdated }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  async function submit(path: string, method: string, body: object) {
    setBusy(true);
    setError('');
    try { onUpdated(await api(reportDetailSchema, `/reports/${report.id}/${path}`, token, method, { version: report.version, ...body })); }
    catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setConflict(true);
      setError(message(failure));
    } finally { setBusy(false); }
  }
  return { busy, error, setError, conflict, submit };
}

function Category({ catalog, value, update, disabled }: { catalog: Catalog; value: string; update: (id: string) => void; disabled: boolean }) {
  return <View style={ui.row}>{catalog.types.map(type => <Choice key={type.id} label={type.label} selected={type.id === value}
    disabled={disabled} onPress={() => update(type.id)} />)}</View>;
}

export function ModerationActions(props: Props) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [people, setPeople] = useState<{ id: string; name: string }[]>();
  const [inspectorId, setInspectorId] = useState('');
  const [typeId, setTypeId] = useState(props.report.type.id ?? '');
  const [publish, setPublish] = useState(false);
  const [note, setNote] = useState('');
  const [attempt, setAttempt] = useState(0);
  const action = useAction(props);
  const { setError } = action;
  const disabled = action.busy || action.conflict;

  useEffect(() => {
    let active = true;
    setError('');
    void Promise.all([api(catalogSchema, '/catalog', props.token), api(inspectorsSchema, '/inspectors', props.token)])
      .then(([types, inspectors]) => { if (active) { setCatalog(types); setPeople(inspectors); } })
      .catch(failure => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [attempt, props.token, setError]);

  return <View style={ui.card}>
    <Text style={ui.heading}>Модерация заявки</Text>
    <Text style={ui.body}>Категория дефекта</Text>
    {catalog && <Category catalog={catalog} value={typeId} update={setTypeId} disabled={disabled} />}
    <Text style={ui.body}>Назначить инспектора</Text>
    {people && <View style={ui.row}>{people.map(person => <Choice key={person.id} label={person.name} selected={person.id === inspectorId}
      disabled={disabled} onPress={() => setInspectorId(person.id)} />)}</View>}
    {people?.length === 0 && <Text style={ui.muted}>Нет активных инспекторов.</Text>}
    <Choice label="Показать на публичной карте" selected={publish} disabled={disabled} onPress={() => setPublish(!publish)} />
    <Field label="Комментарий / причина отклонения" value={note} onChangeText={setNote} multiline maxLength={1500} editable={!disabled} />
    <Button label="Принять заявку" disabled={disabled || !inspectorId || !typeId}
      onPress={() => void action.submit('status', 'PATCH', { status: 'ACCEPTED', inspectorId, typeId, publish, note: note.trim() || undefined })} />
    <Button label="Отклонить заявку" disabled={disabled || note.trim().length < 3} secondary onPress={() => Alert.alert('Отклонить заявку?',
      'Житель увидит указанную причину.', [{ text: 'Отмена', style: 'cancel' }, { text: 'Подтвердить',
        onPress: () => void action.submit('status', 'PATCH', { status: 'REJECTED', confirmed: true, note }) }])} />
    {action.busy && <Loading />}
    {!!action.error && <Text style={ui.error} accessibilityRole="alert">{action.error}</Text>}
    {!people && action.error && <Button label="Повторить загрузку" secondary onPress={() => setAttempt(attempt + 1)} />}
    {action.conflict && <Button label="Загрузить актуальную карточку" secondary onPress={() => void props.onRefresh()} />}
  </View>;
}

export function InspectionForm(props: Props) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [photo, setPhoto] = useState<{ uri: string; base64: string }>();
  const [selecting, setSelecting] = useState(false);
  const [typeId, setTypeId] = useState(props.report.type.id ?? '');
  const [severity, setSeverity] = useState(2);
  const [area, setArea] = useState('');
  const [note, setNote] = useState('');
  const action = useAction(props);
  const disabled = action.busy || action.conflict || selecting;
  const size = Number(area.replace(',', '.'));

  async function attach(camera: boolean) {
    setSelecting(true);
    action.setError('');
    try { const selected = await selectPhoto(camera); if (selected) setPhoto(selected); }
    catch (failure) { action.setError(message(failure)); }
    finally { setSelecting(false); }
  }
  return <View style={ui.card}>
    <Text style={ui.heading}>Осмотр дефекта</Text>
    <Field label="Результат осмотра" value={note} onChangeText={setNote} multiline maxLength={1500} editable={!disabled} />
    {catalog ? <Category catalog={catalog} value={typeId} update={setTypeId} disabled={disabled} /> : <Button label="Уточнить категорию" secondary
      disabled={disabled} onPress={() => void api(catalogSchema, '/catalog', props.token).then(setCatalog).catch(failure => action.setError(message(failure)))} />}
    <Field label="Площадь, м²" value={area} onChangeText={setArea} keyboardType="decimal-pad" editable={!disabled} />
    <Text style={ui.body}>Степень повреждения</Text>
    <View style={ui.row}>{['Слабая', 'Средняя', 'Сильная'].map((label, index) => <Choice key={label} label={label}
      selected={severity === index + 1} disabled={disabled} onPress={() => setSeverity(index + 1)} />)}</View>
    {photo && <Image source={{ uri: photo.uri }} style={{ height: 150, width: '100%' }} accessibilityLabel="Фото осмотра" />}
    <View style={ui.row}><Button label="Снять фото" secondary disabled={disabled} onPress={() => void attach(true)} />
      <Button label="Из галереи" secondary disabled={disabled} onPress={() => void attach(false)} /></View>
    <Button label="Сохранить осмотр" disabled={disabled || !photo || !(size > 0 && size <= 100_000) || note.trim().length < 3}
      onPress={() => void action.submit('inspection', 'PUT', { typeId, area: size, severity, note, photo: photo?.base64 })} />
    {action.busy && <Loading />}
    {!!action.error && <Text style={ui.error} accessibilityRole="alert">{action.error}</Text>}
    {action.conflict && <Button label="Загрузить актуальную карточку" secondary onPress={() => void props.onRefresh()} />}
  </View>;
}
