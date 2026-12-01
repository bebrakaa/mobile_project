import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, message } from './api';
import { publicMapSchema, publicVoteSchema, type PublicMapData } from './contracts';
import { InspectionMap } from './inspection-map';
import { Badge, Button, Loading, ui } from './ui';

export function PublicMap({ token }: { token: string }) {
  const [data, setData] = useState<PublicMapData>();
  const [selectedId, setSelectedId] = useState<number>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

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

  const selected = data?.points.find(point => point.id === selectedId);
  return <>
    <Text style={ui.heading}>Публичные дефекты</Text>
    <Text style={ui.muted}>Выберите отметку, чтобы увидеть статус и поддержать приоритет работ.</Text>
    {data && <InspectionMap points={data.points} token={token} inspector={false} onOpen={setSelectedId} />}
    {!busy && data?.points.length === 0 && <Text style={ui.muted}>Публичных отметок пока нет.</Text>}
    {data?.limited && <Text style={ui.muted}>На карте показаны последние 200 опубликованных дефектов.</Text>}
    {selected && <View style={ui.card}>
      <Text style={ui.heading}>{selected.type.label}</Text>
      <Badge status={selected.status} />
      <Text style={ui.body} accessibilityLiveRegion="polite">Голосов: {selected.votes}</Text>
      {selected.voted ? <Text style={ui.muted}>Ваш голос учтён.</Text> : selected.status !== 'COMPLETED' &&
        <Button label="Поддержать приоритет" disabled={busy} onPress={() => void vote(selected.id)} />}
    </View>}
    {busy && <Loading />}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <Button label="Обновить публичную карту" secondary disabled={busy} onPress={() => setRevision(value => value + 1)} />
  </>;
}
