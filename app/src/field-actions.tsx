import { useEffect, useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import { api, ApiError, message, type Catalog, type ReportDetail } from './api';
import { catalogSchema, inspectorsSchema, reportDetailSchema } from './contracts';
import { selectPhoto } from './photo';
import { useWorkingDraft } from './working-draft';
import { Button, Choice, Field, Loading, ui } from './ui';

type Props = { draftKey: string; report: ReportDetail; token: string; onUpdated: (value: ReportDetail) => void; onRefresh: () => Promise<void> };

function useAction({ report, token, onUpdated }: Props, draft: ReturnType<typeof useWorkingDraft>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  async function submit(path: string, method: string, body: object) {
    setBusy(true);
    setError('');
    try {
      await draft.flush();
      const updated = await api(reportDetailSchema, `/reports/${report.id}/${path}`, token, method, { version: report.version, ...body });
      await draft.clear();
      onUpdated(updated);
    }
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
  const saved = useWorkingDraft(props.draftKey + ':moderation', { typeId: props.report.type.id ?? '' });
  const { inspectorId, typeId, publish, note } = saved.draft;
  const [attempt, setAttempt] = useState(0);
  const action = useAction(props, saved);
  const { setError } = action;
  const disabled = action.busy || action.conflict || !saved.ready;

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
    {catalog && <Category catalog={catalog} value={typeId} update={value => saved.update('typeId', value)} disabled={disabled} />}
    <Text style={ui.body}>Назначить инспектора</Text>
    {people && <View style={ui.row}>{people.map(person => <Choice key={person.id} label={person.name} selected={person.id === inspectorId}
      disabled={disabled} onPress={() => saved.update('inspectorId', person.id)} />)}</View>}
    {people?.length === 0 && <Text style={ui.muted}>Нет активных инспекторов.</Text>}
    <Choice label="Показать на публичной карте" selected={publish} disabled={disabled} onPress={() => saved.update('publish', !publish)} />
    <Field label="Комментарий / причина отклонения" value={note} onChangeText={value => saved.update('note', value)} multiline maxLength={1500} editable={!disabled} />
    <Button label="Принять заявку" disabled={disabled || !inspectorId || !typeId}
      onPress={() => void action.submit('status', 'PATCH', { status: 'ACCEPTED', inspectorId, typeId, publish, note: note.trim() || undefined })} />
    <Button label="Отклонить заявку" disabled={disabled || note.trim().length < 3} secondary onPress={() => Alert.alert('Отклонить заявку?',
      'Житель увидит указанную причину.', [{ text: 'Отмена', style: 'cancel' }, { text: 'Подтвердить',
        onPress: () => void action.submit('status', 'PATCH', { status: 'REJECTED', confirmed: true, note }) }])} />
    {!!saved.error && <Text style={ui.error} accessibilityRole="alert">{saved.error}</Text>}
    {action.busy && <Loading />}
    {!!action.error && <Text style={ui.error} accessibilityRole="alert">{action.error}</Text>}
    {!people && action.error && <Button label="Повторить загрузку" secondary onPress={() => setAttempt(attempt + 1)} />}
    {action.conflict && <Button label="Загрузить актуальную карточку" secondary onPress={() => void props.onRefresh()} />}
  </View>;
}

export function InspectionForm(props: Props) {
  const [catalog, setCatalog] = useState<Catalog>();
  const saved = useWorkingDraft(props.draftKey + ':inspection', { typeId: props.report.type.id ?? '' });
  const { photo, typeId, severity, area, note } = saved.draft;
  const [selecting, setSelecting] = useState(false);
  const action = useAction(props, saved);
  const disabled = action.busy || action.conflict || selecting || !saved.ready;
  const size = Number(area.replace(',', '.'));

  async function attach(camera: boolean) {
    setSelecting(true);
    action.setError('');
    try { const selected = await selectPhoto(camera); if (selected) await saved.attach(selected); }
    catch (failure) { action.setError(message(failure)); }
    finally { setSelecting(false); }
  }
  return <View style={ui.card}>
    <Text style={ui.heading}>Осмотр дефекта</Text>
    <Field label="Результат осмотра" value={note} onChangeText={value => saved.update('note', value)} multiline maxLength={1500} editable={!disabled} />
    {catalog ? <Category catalog={catalog} value={typeId} update={value => saved.update('typeId', value)} disabled={disabled} /> : <Button label="Уточнить категорию" secondary
      disabled={disabled} onPress={() => void api(catalogSchema, '/catalog', props.token).then(setCatalog).catch(failure => action.setError(message(failure)))} />}
    <Field label="Площадь, м²" value={area} onChangeText={value => saved.update('area', value)} keyboardType="decimal-pad" editable={!disabled} />
    <Text style={ui.body}>Степень повреждения</Text>
    <View style={ui.row}>{['Слабая', 'Средняя', 'Сильная'].map((label, index) => <Choice key={label} label={label}
      selected={severity === index + 1} disabled={disabled} onPress={() => saved.update('severity', index + 1)} />)}</View>
    {photo && <Image source={{ uri: photo.uri }} style={{ height: 150, width: '100%' }} accessibilityLabel="Фото осмотра" />}
    <View style={ui.row}><Button label="Снять фото" secondary disabled={disabled} onPress={() => void attach(true)} />
      <Button label="Из галереи" secondary disabled={disabled} onPress={() => void attach(false)} /></View>
    <Button label="Сохранить осмотр" disabled={disabled || !photo || !(size > 0 && size <= 100_000) || note.trim().length < 3}
      onPress={() => void action.submit('inspection', 'PUT', { typeId, area: size, severity, note, photo: photo?.base64 })} />
    {!!saved.error && <Text style={ui.error} accessibilityRole="alert">{saved.error}</Text>}
    {action.busy && <Loading />}
    {!!action.error && <Text style={ui.error} accessibilityRole="alert">{action.error}</Text>}
    {action.conflict && <Button label="Загрузить актуальную карточку" secondary onPress={() => void props.onRefresh()} />}
  </View>;
}
