import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { z } from 'zod';
import { Button, ui } from './ui';

export const mapPlaceSchema = z.object({
  placeId: z.string().regex(/^\d{1,24}(?:_[0-9a-f]{1,64})?$/i),
  coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).optional(),
});
export type MapPlace = z.infer<typeof mapPlaceSchema>;

const workingDay = z.object({
  working_hours: z.array(z.object({ from: z.string().nullish(), to: z.string().nullish() })).nullish(),
});
const placeSchema = z.object({
  id: z.string(), type: z.string(), name: z.string(), address_name: z.string().nullish(),
  full_address_name: z.string().nullish().catch(undefined),
  description: z.string().nullish().catch(undefined),
  rubrics: z.array(z.object({ name: z.string() })).nullish().catch(undefined),
  schedule: z.object({ is_24x7: z.boolean().optional(), comment: z.string().nullish() })
    .catchall(workingDay.nullish().catch(undefined)).nullish().catch(undefined),
});
const placesSchema = z.object({ result: z.object({ items: z.array(placeSchema) }) });
type Place = z.infer<typeof placeSchema>;
const typeLabels: Record<string, string> = {
  branch: 'Организация', building: 'Здание', street: 'Улица', station: 'Транспортная остановка',
  platform: 'Площадка остановки', attraction: 'Место на карте',
};
const detailFields = 'items.full_address_name,items.description,items.rubrics,items.schedule';
const weekdays = [
  ['Mon', 'Пн'], ['Tue', 'Вт'], ['Wed', 'Ср'], ['Thu', 'Чт'],
  ['Fri', 'Пт'], ['Sat', 'Сб'], ['Sun', 'Вс'],
];

async function readPlaces(path: string, query: Record<string, string>, key: string, signal: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({ ...query, locale: 'ru_RU', key });
  const response = await fetch(`https://catalog.api.2gis.com/3.0/${path}?${params}`, { signal, redirect: 'error' });
  if (query.fields && [400, 401, 403].includes(response.status)) {
    return readPlaces(path, { id: query.id }, key, signal);
  }
  if (response.status === 404) return [];
  if (response.status === 401 || response.status === 403) throw new Error('Карточки мест недоступны для текущего ключа 2ГИС.');
  if (response.status === 429) throw new Error('Справочник 2ГИС достиг лимита запросов.');
  if (!response.ok) throw new Error('Справочник 2ГИС временно недоступен.');
  const parsed = placesSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error('2ГИС не вернул карточку объекта.');
  return parsed.data.result.items;
}

export function MapGlPlaceCard({ selected, apiKey, maxHeight, onClose }: {
  selected: MapPlace; apiKey: string; maxHeight: number; onClose: () => void;
}) {
  const [target, setTarget] = useState(selected);
  const [place, setPlace] = useState<Place>();
  const [related, setRelated] = useState<Place[]>([]);
  const [status, setStatus] = useState('Загружаем сведения об объекте…');
  const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let active = true;
    const timer = setTimeout(() => controller.abort(), 10_000);
    setPlace(undefined);
    setRelated([]);
    setStatus('Загружаем сведения об объекте…');
    void (async () => {
      try {
        const [item] = await readPlaces('items/byid', { id: target.placeId, fields: detailFields }, apiKey, signal);
        if (!active || signal.aborted) return;
        if (!item) { setStatus('У этого объекта нет карточки в справочнике.'); return; }
        setPlace(item);
        setStatus('');
        if (item.type === 'building') {
          const branches = await readPlaces('items', {
            building_id: item.id, search_type: 'indoor', type: 'branch', page_size: '5',
          }, apiKey, signal).catch(() => []);
          if (active && !signal.aborted) setRelated(branches);
        } else if (target.coordinates && (item.type === 'street' || !Object.hasOwn(typeLabels, item.type))) {
          const stops = await readPlaces('items', {
            q: item.name, type: 'station', point: target.coordinates.join(','), radius: '250', page_size: '4',
          }, apiKey, signal).catch(() => []);
          if (active && !signal.aborted) setRelated(stops.filter(stop => stop.type === 'station'));
        }
      } catch (failure) {
        if (active) setStatus(failure instanceof Error && /^[А-ЯЁ]/u.test(failure.message)
          ? failure.message : 'Не удалось загрузить карточку. Повторите попытку.');
      } finally { clearTimeout(timer); }
    })();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [target, apiKey, revision]);

  const address = place?.full_address_name || place?.address_name;
  const categories = [...new Set(place?.rubrics?.map(rubric => rubric.name) ?? [])].join(' · ');
  const schedule = place?.schedule;
  const hours = weekdays.flatMap(([day, label]) => {
    const intervals = schedule?.[day]?.working_hours?.flatMap(({ from, to }) => from && to ? [`${from}–${to}`] : []);
    return intervals?.length ? [`${label}  ${intervals.join(', ')}`] : [];
  });
  const hasDetails = !!(address || categories || place?.description || schedule?.is_24x7 || schedule?.comment || hours.length || related.length);

  return <View style={[ui.card, { maxHeight, padding: 0, flexDirection: 'row', overflow: 'hidden' }]}>
    <ScrollView key={target.placeId} style={{ flex: 1 }} contentContainerStyle={{ padding: 10, gap: 4 }}
      nestedScrollEnabled>
      {!!status && <Text accessibilityLiveRegion="polite" style={ui.muted}>{status}</Text>}
      {place && <>
        <Text numberOfLines={expanded ? undefined : 2} style={[ui.heading, { fontSize: 17 }]}>{place.name}</Text>
        <Text numberOfLines={1} style={ui.muted}>{address || typeLabels[place.type] || 'Объект 2ГИС'}</Text>
        {hasDetails && <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => setExpanded(value => !value)} style={{ minHeight: 40, justifyContent: 'center' }}>
          <Text style={{ color: '#145f9f', fontWeight: '600' }}>{expanded ? 'Свернуть' : 'Подробнее'}</Text>
        </Pressable>}
        {expanded && <>
          {!!address && <Text style={ui.body}>{address}</Text>}
          {!!categories && <Text style={ui.muted}>{categories}</Text>}
          {!!place.description && <Text style={ui.body}>{place.description}</Text>}
          {(schedule?.is_24x7 || hours.length > 0 || !!schedule?.comment) && <Text style={ui.eyebrow}>Часы работы</Text>}
          {schedule?.is_24x7 ? <Text style={ui.body}>Круглосуточно</Text> : hours.map(line => <Text key={line} style={ui.body}>{line}</Text>)}
          {!!schedule?.comment && <Text style={ui.muted}>{schedule.comment}</Text>}
          {!!related.length && <Text style={ui.eyebrow}>{place.type === 'building' ? 'Организации в здании' : 'Остановки рядом'}</Text>}
          {related.map(item => <Button key={item.id} label={item.name} secondary onPress={() => {
            setExpanded(false);
            setTarget({ placeId: item.id });
          }} />)}
        </>}
      </>}
      {!!status && !place && status !== 'Загружаем сведения об объекте…' &&
        <Button label="Повторить" secondary onPress={() => setRevision(value => value + 1)} />}
    </ScrollView>
    <Pressable accessibilityRole="button" accessibilityLabel="Закрыть карточку места" onPress={onClose}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={[ui.heading, { fontSize: 22 }]}>×</Text>
    </Pressable>
  </View>;
}
