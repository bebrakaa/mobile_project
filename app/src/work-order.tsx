import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { api, ApiError, localDate, message, type Catalog, type ReportDetail } from './api';
import { catalogSchema, inspectorsSchema, reportDetailSchema } from './contracts';
import { selectPhoto } from './photo';
import { useWorkingDraft } from './working-draft';
import { Button, Choice, Field, Loading, ui } from './ui';

type WorkProps = { draftKey: string; report: ReportDetail; token: string; onUpdated: (report: ReportDetail) => void; onRefresh: () => Promise<void> };
const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
const readArea = (value: string) => Number(value.replace(',', '.'));
const validArea = (value: number) => value > 0 && value <= 100_000;

function calendarDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function useWorkRequest({ report, token, onUpdated }: WorkProps, draft: ReturnType<typeof useWorkingDraft>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  async function submit(suffix: string, method: string, fields: object) {
    setBusy(true);
    setError('');
    try {
      await draft.flush();
      const updated = await api(reportDetailSchema, `/reports/${report.id}/work${suffix}`, token, method, { version: report.version, ...fields });
      await draft.clear();
      onUpdated(updated);
    }
    catch (failure) {
      setError(message(failure));
      if (failure instanceof ApiError && [404, 409].includes(failure.status)) setStale(true);
    } finally { setBusy(false); }
  }
  return { busy, error, setError, stale, submit };
}

function WorkFeedback({ busy, error, stale, onRefresh }: { busy: boolean; error: string; stale: boolean; onRefresh: () => Promise<void> }) {
  return <>
    {busy && <Loading />}
    {!!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
    {stale && <Button label="Загрузить актуальную карточку" secondary onPress={() => void onRefresh()} />}
  </>;
}

export function WorkOrderEditor(props: WorkProps) {
  const { report, token } = props;
  const current = report.task?.revisions?.[0];
  const [expanded, setExpanded] = useState(!current);
  const [catalog, setCatalog] = useState<Catalog>();
  const [contractors, setContractors] = useState<{ id: string; name: string }[]>();
  const saved = useWorkingDraft(props.draftKey + ':order', {
    contractorId: current?.contractor.id ?? report.zone?.contractorId ?? '',
    area: (current?.area ?? report.area)?.toString() ?? '', instruction: current?.instruction ?? '',
    deadline: calendarDate(current ? new Date(current.deadline) : new Date(Date.now() + 604_800_000)),
  });
  const { contractorId, area, instruction, deadline } = saved.draft;
  const [loadKey, setLoadKey] = useState(0);
  const work = useWorkRequest(props, saved);
  const { setError } = work;

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    setError('');
    void Promise.all([api(catalogSchema, '/catalog', token), api(inspectorsSchema, '/contractors', token)])
      .then(([types, people]) => { if (active) { setCatalog(types); setContractors(people); } })
      .catch(failure => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [expanded, loadKey, setError, token]);

  const type = catalog?.types.find(item => item.id === report.type.id);
  const rate = type?.rateKopecks ?? 0;
  const size = readArea(area);
  const finish = new Date(`${deadline}T23:59:59`);
  const validDeadline = Number.isFinite(finish.getTime()) && calendarDate(finish) === deadline && finish.getTime() > Date.now();
  const disabled = work.busy || work.stale || !saved.ready;
  if (!expanded) return <Button label="Изменить наряд" secondary onPress={() => setExpanded(true)} />;

  return <View style={ui.card}>
    <Text style={ui.heading}>{current ? 'Новая версия наряда' : 'Выдача наряда'}</Text>
    {catalog && contractors ? <>
      <Text style={ui.body}>Вид работ · {report.type.label}</Text>
      <Field label="Площадь, м²" keyboardType="decimal-pad" value={area} onChangeText={value => saved.update('area', value)} editable={!disabled} />
      <Text style={ui.muted}>{rate ? `${currency.format(rate / 100)} за м². ${validArea(size) ? `Смета: ${currency.format(Math.round(size * rate) / 100)}` : ''}` : 'В справочнике отсутствует расценка для этого вида работ.'}</Text>
      <Field label="Задание" value={instruction} onChangeText={value => saved.update('instruction', value)} multiline maxLength={1000} editable={!disabled} />
      <Field label="Срок, ГГГГ-ММ-ДД" value={deadline} onChangeText={value => saved.update('deadline', value)} maxLength={10} editable={!disabled} />
      <Text style={ui.body}>Подрядчик</Text>
      <View style={ui.row}>{contractors.map(person => <Choice key={person.id} label={person.name} selected={contractorId === person.id}
        disabled={disabled} onPress={() => saved.update('contractorId', person.id)} />)}</View>
      {!contractors.length && <Text style={ui.muted}>Добавьте учётную запись подрядчика, чтобы выдать наряд.</Text>}
      <Button label={current ? 'Выдать новую версию' : 'Назначить работы'}
        disabled={disabled || !contractorId || !rate || !validArea(size) || !validDeadline || instruction.trim().length < 3}
        onPress={() => void work.submit('', 'PUT', { contractorId, instruction, area: size, deadline: finish.toISOString() })} />
    </> : work.error ? <Button label="Повторить загрузку справочников" secondary onPress={() => setLoadKey(loadKey + 1)} /> : <Loading />}
    {!!saved.error && <Text style={ui.error} accessibilityRole="alert">{saved.error}</Text>}
    <WorkFeedback {...work} onRefresh={props.onRefresh} />
  </View>;
}

export function ContractorActions(props: WorkProps) {
  const { report } = props;
  const saved = useWorkingDraft(props.draftKey + ':contractor', {});
  const { area, note, photo } = saved.draft;
  const [selecting, setSelecting] = useState(false);
  const work = useWorkRequest(props, saved);
  const disabled = work.busy || work.stale || selecting || !saved.ready;
  const size = readArea(area);
  async function attach(camera: boolean) {
    setSelecting(true);
    work.setError('');
    try { const selected = await selectPhoto(camera); if (selected) await saved.attach(selected); }
    catch (failure) { work.setError(message(failure)); }
    finally { setSelecting(false); }
  }
  if (report.status !== 'ASSIGNED' && report.status !== 'IN_PROGRESS') return null;
  return <View style={ui.card}>
    <Text style={ui.heading}>{report.status === 'ASSIGNED' ? 'Подтверждение наряда' : 'Протокол устранения'}</Text>
    {report.status === 'ASSIGNED' ? <Button label="Принять наряд" disabled={disabled} onPress={() => void work.submit('/accept', 'POST', {})} /> : <>
      <Field label="Фактический объём, м²" value={area} onChangeText={value => saved.update('area', value)} keyboardType="decimal-pad" editable={!disabled} />
      <Field label="Комментарий к результату" value={note} onChangeText={value => saved.update('note', value)} multiline maxLength={1500} editable={!disabled} />
      {photo && <Image source={{ uri: photo.uri }} style={{ height: 150, width: '100%' }} accessibilityLabel="Фото результата" />}
      <View style={ui.row}><Button label="Снять фото" secondary disabled={disabled} onPress={() => void attach(true)} />
        <Button label="Из галереи" secondary disabled={disabled} onPress={() => void attach(false)} /></View>
      <Button label="Передать на приёмку" disabled={disabled || !photo || !validArea(size) || note.trim().length < 3}
        onPress={() => void work.submit('/result', 'POST', { area: size, note, photo: photo?.base64 })} />
    </>}
    {!!saved.error && <Text style={ui.error} accessibilityRole="alert">{saved.error}</Text>}
    <WorkFeedback {...work} onRefresh={props.onRefresh} />
  </View>;
}

export function WorkOrderHistory({ revisions }: { revisions: NonNullable<NonNullable<ReportDetail['task']>['revisions']> }) {
  return <View style={ui.card}>
    <Text style={ui.heading}>Версии наряда</Text>
    {revisions.map((revision, index) => <View key={revision.number} style={{ gap: 5 }}>
      <Text style={ui.eyebrow}>Версия {revision.number}{index === 0 ? ' · Актуальная' : ''}</Text>
      <Text style={ui.body}>{revision.contractor.name} · {revision.area} м² · {currency.format(revision.costKopecks / 100)}</Text>
      <Text style={ui.muted}>Расценка {currency.format(revision.rateKopecks / 100)} за м²</Text>
      <Text style={ui.body}>{revision.instruction}</Text>
      <Text style={ui.muted}>Выдал {revision.issuer.name} · {localDate(revision.issuedAt)}</Text>
      <Text style={ui.muted}>Срок до {localDate(revision.deadline)}{revision.acceptedAt ? ` · Принят ${localDate(revision.acceptedAt)}` : ''}</Text>
      {revision.submissions.map(submission => <View key={submission.photoId} style={{ gap: 4 }}>
        <Text style={ui.eyebrow}>Протокол · {localDate(submission.submittedAt)} · {submission.area} м²</Text>
        <Text style={ui.body}>{submission.note}</Text>
      </View>)}
    </View>)}
  </View>;
}
