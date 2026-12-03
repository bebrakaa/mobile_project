import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, localDate, message } from './api';
import { emptySchema, mapComplaintQueueSchema, mapComplaintReason, type MapComplaintReason } from './contracts';
import { Button, Choice, Field, Loading, PageView, ui } from './ui';
import { z } from 'zod';

export const complaintReasons: Record<MapComplaintReason, string> = {
  WRONG_LOCATION: 'Ошибка на карте',
  PERSONAL_DATA: 'Персональные данные',
  ABUSE: 'Нарушение правил пользователем',
  OTHER: 'Другое',
};

export function MapComplaintForm({ busy, onSubmit, onCancel }: {
  busy: boolean; onSubmit: (reason: MapComplaintReason, note: string) => void; onCancel: () => void;
}) {
  const [reason, setReason] = useState<MapComplaintReason>();
  const [note, setNote] = useState('');
  return <>
    <Text style={ui.heading}>Причина жалобы</Text>
    <View style={ui.row}>{mapComplaintReason.options.map(value => <Choice key={value} label={complaintReasons[value]}
      selected={reason === value} disabled={busy} onPress={() => setReason(value)} />)}</View>
    <Field label="Пояснение для модератора" placeholder="Без имён, телефонов и других личных данных"
      value={note} editable={!busy} onChangeText={setNote} maxLength={500} multiline />
    <Button label="Отправить жалобу" disabled={busy || !reason} onPress={() => { if (reason) onSubmit(reason, note); }} />
    <Button label="Отмена" secondary disabled={busy} onPress={onCancel} />
  </>;
}

export function MapComplaintQueue({ token }: { token: string }) {
  const [items, setItems] = useState<z.infer<typeof mapComplaintQueueSchema>>();
  const [activeId, setActiveId] = useState<number>();
  const [decision, setDecision] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try { setItems(await api(mapComplaintQueueSchema, '/map-complaints', token)); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  async function resolve(id: number, action: 'KEEP' | 'HIDE') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(emptySchema, `/map-complaints/${id}`, token, 'PATCH', { action, decision });
      setActiveId(undefined);
      setItems(old => old?.filter(item => item.id !== id));
      setNotice(action === 'HIDE' ? 'Отметка скрыта с публичной карты.' : 'Жалоба рассмотрена. Публикация сохранена.');
      await load();
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  return <PageView>
    <Text style={ui.muted}>Сначала показаны самые ранние из поступивших жалоб.</Text>
    {!!notice && <Text style={ui.body} accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    {!busy && items?.length === 0 && <View style={ui.card}><Text style={ui.heading}>Новых жалоб нет</Text></View>}
    {items?.map(item => <View key={item.id} style={ui.card}>
      <Text style={ui.eyebrow}>Отметка № {item.defectId} · {localDate(item.createdAt)}</Text>
      <Text style={ui.heading}>{complaintReasons[item.reason]}</Text>
      <Text style={ui.body}>{item.defect.type.label} · {item.defect.latitude.toFixed(4)}, {item.defect.longitude.toFixed(4)}</Text>
      {!item.defect.isPublic && <Text style={ui.muted}>Отметка уже скрыта.</Text>}
      {item.note && <Text style={ui.body}>{item.note}</Text>}
      {activeId === item.id ? <>
        <Field label="Основание решения" value={decision} onChangeText={setDecision} editable={!busy} maxLength={500} multiline />
        <Button label="Скрыть с публичной карты" disabled={busy || decision.trim().length < 3}
          onPress={() => void resolve(item.id, 'HIDE')} />
        <Button label={item.defect.isPublic ? 'Оставить на карте' : 'Закрыть жалобу'} secondary
          disabled={busy || decision.trim().length < 3} onPress={() => void resolve(item.id, 'KEEP')} />
        <Button label="Отмена" secondary disabled={busy} onPress={() => setActiveId(undefined)} />
      </> : <Button label="Рассмотреть" secondary disabled={busy} onPress={() => { setActiveId(item.id); setDecision(''); }} />}
    </View>)}
    {busy && <Loading />}
    <Button label="Обновить очередь" secondary disabled={busy} onPress={() => void load()} />
  </PageView>;
}
