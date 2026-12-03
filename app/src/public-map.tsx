import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, message } from './api';
import { mapComplaintSchema, publicMapSchema, publicVoteSchema, type MapComplaintReason, type PublicMapData } from './contracts';
import { InspectionMap } from './inspection-map';
import { MapComplaintForm } from './map-complaints';
import { Badge, Button, Disclosure, Loading, ui } from './ui';

export function PublicMap({ token }: { token: string }) {
  const [data, setData] = useState<PublicMapData>();
  const [selectedId, setSelectedId] = useState<number>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [complainingAbout, setComplainingAbout] = useState<number>();

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    void api(publicMapSchema, '/public/map', token).then(result => { if (active) setData(result); })
      .catch(failure => { if (active) setError(message(failure)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [revision, token]);

  async function vote(id: number) {
    setBusy(true);
    setError('');
    try {
      const result = await api(publicVoteSchema, `/public/reports/${id}/vote`, token, 'POST');
      setData(old => old && ({ ...old, points: old.points.map(point => point.id === id ? { ...point, ...result } : point) }));
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function complain(id: number, reason: MapComplaintReason, note: string) {
    setBusy(true);
    setError('');
    try {
      const { status } = await api(mapComplaintSchema, `/public/reports/${id}/complaints`, token, 'POST', { reason, note });
      setData(old => old && ({ ...old, points: old.points.map(point =>
        point.id === id ? { ...point, complaintStatus: status } : point) }));
      setComplainingAbout(undefined);
      if (status === 'HIDDEN') setRevision(value => value + 1);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  const selected = data?.points.find(point => point.id === selectedId);
  return <>
    <Text style={ui.heading}>Публичные дефекты</Text>
    <Text style={ui.muted}>Выберите отметку, чтобы увидеть статус и поддержать приоритет работ.</Text>
    <Disclosure label="Правила публичной карты">
      <Text style={ui.body}>Указывайте реальные дефекты. В описании и на фото избегайте лиц, номеров машин и других личных данных. Запрещены угрозы, оскорбления, спам и ложные сведения.</Text>
      <Text style={ui.body}>На карте видны категория дефекта, статус, приблизительное место и число голосов. Голос помогает обозначить приоритет работ.</Text>
      <Text style={ui.body}>Если отметка или действия её автора нарушают правила, откройте отметку и выберите «Пожаловаться». Модератор может оставить отметку или скрыть её с общей карты. По одной отметке от аккаунта принимается одна жалоба.</Text>
      <Text style={ui.muted}>Поддержка: gmoshtalyov@yandex.ru</Text>
    </Disclosure>
    {data && <InspectionMap points={data.points} token={token} inspector={false} onOpen={setSelectedId} />}
    {!busy && data?.points.length === 0 && <Text style={ui.muted}>Публичных отметок пока нет.</Text>}
    {data?.limited && <Text style={ui.muted}>На карте показаны последние 200 опубликованных дефектов.</Text>}
    {selected && <View style={ui.card}>
      <Text style={ui.heading}>{selected.type.label}</Text>
      <Badge status={selected.status} />
      <Text style={ui.body} accessibilityLiveRegion="polite">Голосов: {selected.votes}</Text>
      {selected.voted ? <Text style={ui.muted}>Ваш голос учтён.</Text> : selected.status !== 'COMPLETED' &&
        <Button label="Поддержать приоритет" disabled={busy} onPress={() => void vote(selected.id)} />}
      {selected.complaintStatus ? <Text style={ui.muted} accessibilityLiveRegion="polite">
        {selected.complaintStatus === 'PENDING' ? 'Жалоба принята и ожидает рассмотрения.' :
          selected.complaintStatus === 'KEPT' ? 'Жалоба рассмотрена. Отметка оставлена на карте.' : 'После рассмотрения отметка скрыта.'}
      </Text> : complainingAbout === selected.id ?
        <MapComplaintForm key={selected.id} busy={busy} onCancel={() => setComplainingAbout(undefined)}
          onSubmit={(reason, note) => void complain(selected.id, reason, note)} /> :
        <Button label="Пожаловаться" secondary disabled={busy} onPress={() => setComplainingAbout(selected.id)} />}
    </View>}
    {busy && <Loading />}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <Button label="Обновить публичную карту" secondary disabled={busy} onPress={() => setRevision(value => value + 1)} />
  </>;
}
