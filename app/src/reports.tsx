import { nearbySchema, reportDetailSchema } from './contracts';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, baseUrl, localDate, message, statuses, type NearbyReport, type ReportDetail, type Session } from './api';
import { ReportRating } from './feedback';
import { Assignment, shareInspection } from './assignment';
import { InspectorActions } from './inspector-actions';
import { InspectionForm, ModerationActions } from './field-actions';
import { ContractorActions, WorkOrderEditor, WorkOrderHistory } from './work-order';
import { Badge, Button, Choice, color, Loading, PageView, ui } from './ui';

const deadlineLabels = { ON_TIME: 'По графику', DUE_SOON: 'До срока меньше суток', OVERDUE: 'Просрочена', DONE: 'В срок', LATE: 'Выполнена с опозданием' };

export function ReportDetailScreen({ session, id, onReport }: { session: Session; id: number; onReport: (id: number) => void }) {
  const [report, setReport] = useState<ReportDetail>();
  const [error, setError] = useState('');
  const [nearby, setNearby] = useState<NearbyReport[]>();
  const [activePhoto, setActivePhoto] = useState<string>();
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const inspector = session.user.role === 'INSPECTOR';
  const contractor = session.user.role === 'CONTRACTOR';
  const moderator = session.user.role === 'MODERATOR';
  const issuer = session.user.role === 'ENGINEER' || session.user.role === 'ADMIN';

  async function load() {
    const current = ++request.current;
    setLoading(true);
    setError('');
    try {
      const result = await api(reportDetailSchema, `/reports/${id}`, session.token);
      if (current === request.current) setReport(result);
    } catch (failure) {
      if (current !== request.current) return;
      if (failure instanceof ApiError && [401, 403, 404].includes(failure.status)) {
        setReport(undefined);
        setActivePhoto(undefined);
        setNearby(undefined);
      }
      setError(message(failure));
    } finally { if (current === request.current) setLoading(false); }
  }
  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [id, session.token]);
  function applyUpdate(next: ReportDetail) {
    request.current += 1;
    setLoading(false);
    setError('');
    setReport(current => current && current.version > next.version ? current : next);
  }
  const mayEdit = report && inspector && (!report.inspector || report.inspector.id === session.user.id);
  const revisions = report?.task?.revisions ?? [];
  const formKey = report ? `working:${session.user.id}:${report.id}:${report.version}` : '';
  const editOrder = report && issuer && (report.status === 'INSPECTED' || (revisions.length > 0 && ['ASSIGNED', 'IN_PROGRESS'].includes(report.status)));

  return <PageView>
    {report && report.id === id && <>
      <View style={[ui.card, styles.overview]}>
        <Badge status={report.status} />
        <Text accessibilityRole="header" style={ui.title}>{report.address}</Text>
        <Text style={ui.eyebrow}>{report.type.label}</Text>
        <Text style={ui.body}>{report.description}</Text>
        <View style={styles.overviewMeta}>
          <Text style={ui.muted}>{report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}</Text>
          {report.inspector && <Text style={ui.muted}>Инспектор · {report.inspector.name}</Text>}
        </View>
      </View>
      {(report.road || report.asset || report.zone) && <View style={ui.card}>
        <Text style={ui.heading}>Привязка к дороге</Text>
        {report.road && <Text style={ui.body}>{report.road.name}{report.roadMeter != null && ` · ПК ${Math.floor(report.roadMeter / 100)}+${String(report.roadMeter % 100).padStart(2, '0')}`}</Text>}
        {report.asset && <Text style={ui.muted}>Дорожный объект · {report.asset.name}</Text>}
        {report.zone && <Text style={ui.muted}>Зона обслуживания · {report.zone.name}</Text>}
      </View>}
      {report.priority !== null && <View style={ui.card}>
        <Text style={ui.heading}>Результат осмотра</Text>
        <Text style={ui.body}>{report.inspectionNote}</Text>
        <Text style={ui.muted}>Площадь · {report.area} м². Степень повреждения · {report.severity} из 3.</Text>
        <Text style={ui.body}>Приоритет · {report.priority} баллов</Text>
        {report.priorityFactors ? <>
          <Text style={ui.muted}>Вес дефекта {report.priorityFactors.typeWeight} + риск {report.priorityFactors.severity * 2} + дорога {report.priorityFactors.roadWeight} + трафик {report.priorityFactors.trafficPoints}.</Text>
          <Text style={ui.muted}>{report.priorityFactors.dailyTraffic == null ? 'Данных о трафике нет.' : `${report.priorityFactors.dailyTraffic} транспортных средств в сутки.`}</Text>
        </> : <Text style={ui.muted}>Вес категории + удвоенная степень повреждения.</Text>}
        {(inspector || issuer) && <Button label="Поделиться ведомостью" secondary
          onPress={() => void shareInspection(report).catch(failure => setError(message(failure)))} />}
      </View>}
      {report.task && <View style={ui.card}>
        <Text style={ui.heading}>Срок работ</Text>
        <Text style={ui.body}>{localDate(report.task.deadline)}</Text>
        {report.task.instruction && <Text style={ui.body}>{report.task.instruction}</Text>}
        {report.task.contractor && <Text style={ui.muted}>Подрядчик · {report.task.contractor.name}</Text>}
        {report.deadlineState && <Text style={ui.muted}>{deadlineLabels[report.deadlineState]}</Text>}
      </View>}
      {report.photos.length > 0 && <View style={ui.card}>
        <Text style={ui.heading}>Фотографии</Text>
        <View style={ui.row}>{report.photos.map((item, index) => <Choice key={item.id} selected={activePhoto === item.id}
          label={item.kind === 'BEFORE' ? 'До работ' : item.kind === 'INSPECTION' ? 'Осмотр' : `После работ · ${index + 1}`}
          onPress={() => setActivePhoto(activePhoto === item.id ? undefined : item.id)} />)}</View>
        {activePhoto && <ReportPhoto key={activePhoto} reportId={id} photoId={activePhoto} token={session.token} />}
      </View>}
      {moderator && report.status === 'PENDING' && <ModerationActions key={formKey + ':moderation'} draftKey={formKey} report={report} token={session.token} onUpdated={applyUpdate} onRefresh={load} />}
      {mayEdit && report.status === 'ACCEPTED' && report.inspector && <InspectionForm key={formKey + ':inspection'} draftKey={formKey} report={report} token={session.token} onUpdated={applyUpdate} onRefresh={load} />}
      {revisions.length > 0 && !contractor && <WorkOrderHistory revisions={revisions} />}
      {editOrder && <WorkOrderEditor key={formKey + ':order'} draftKey={formKey} report={report} token={session.token} onUpdated={applyUpdate} onRefresh={load} />}
      {mayEdit && <InspectorActions key={formKey + ':acceptance'} draftKey={formKey} report={report} token={session.token} onUpdated={applyUpdate} onRefresh={load} />}
      {contractor && <ContractorActions key={formKey + ':contractor'} draftKey={formKey} report={report} token={session.token} onUpdated={applyUpdate} onRefresh={load} />}
      {revisions.length > 0 && contractor && <WorkOrderHistory revisions={revisions} />}
      {mayEdit && report.inspector && !['COMPLETED', 'REJECTED'].includes(report.status) &&
        <Assignment key={formKey + ':assignment'} report={report} token={session.token} onUpdated={applyUpdate} onRefresh={load} />}
      {moderator && report.status === 'PENDING' && <View style={ui.card}>
        <Text style={ui.heading}>Заявки рядом</Text>
        <Button label="Проверить дубликаты" secondary onPress={() => void api(nearbySchema, `/reports/${id}/nearby`, session.token)
          .then(setNearby).catch(failure => setError(message(failure)))} />
        {nearby?.map(item => <Button key={item.id} secondary label={`№ ${item.id} · ${item.address} · ${item.distance} м`} onPress={() => onReport(item.id)} />)}
        {nearby?.length === 0 && <Text style={ui.muted}>Похожих активных заявок в радиусе 75 м нет.</Text>}
      </View>}
      {report.status === 'COMPLETED' && <ReportRating reportId={id} token={session.token} rating={report.rating}
        canRate={session.user.role === 'RESIDENT'} onSaved={rating => setReport(old => old && { ...old, rating })} />}
      <View style={ui.card}>
        <Text accessibilityRole="header" style={ui.heading}>История заявки</Text>
        {report.history.map((entry, index) => <View key={`${entry.createdAt}-${index}`} style={styles.timelineRow}>
          <View importantForAccessibility="no-hide-descendants" style={styles.timelineTrack}>
            {index < report.history.length - 1 && <View style={styles.timelineLine} />}
            <View style={[styles.timelineDot, index === 0 && styles.timelineDotLatest]} />
          </View>
          <View style={styles.timelineContent}>
            <Text style={[ui.body, { fontWeight: '600' }]}>{statuses[entry.status]}</Text>
            <Text style={ui.muted}>{localDate(entry.createdAt)}</Text>
            {entry.actor && <Text style={ui.muted}>{entry.actor.name}</Text>}
            {entry.note && <Text style={ui.muted}>{entry.note}</Text>}
          </View>
        </View>)}
      </View>
    </>}
    {loading && <Loading />}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    <Button secondary label="Обновить карточку" disabled={loading} onPress={() => void load()} />
  </PageView>;
}

const styles = StyleSheet.create({
  overview: { backgroundColor: color.cream, borderColor: '#E8CBB8', padding: 18 },
  overviewMeta: { borderTopWidth: 1, borderColor: '#E8CBB8', marginTop: 3, paddingTop: 10, gap: 2 },
  timelineRow: { flexDirection: 'row', gap: 10 },
  timelineTrack: { width: 14, alignItems: 'center' },
  timelineDot: { width: 9, height: 9, marginTop: 7, borderRadius: 5, borderWidth: 1.5,
    borderColor: color.accent, backgroundColor: color.white },
  timelineDotLatest: { backgroundColor: color.accent },
  timelineLine: { position: 'absolute', top: 12, bottom: -17, width: 1, backgroundColor: color.line },
  timelineContent: { flex: 1, gap: 3, paddingBottom: 6 },
});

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
