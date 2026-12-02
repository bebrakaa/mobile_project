import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, message, type Point, type Session } from './api';
import { geoFeatureSchema, geoPageSchema, inspectorsSchema, type GeoFeature, type WearFactors } from './contracts';
import { layerLabels } from './inspection-map';
import { ReportMap } from './map';
import { Button, Choice, Disclosure, Field, Loading, PageView, RecordLink, ui } from './ui';

const geometryNames = { ROAD: 'Участок дороги', ASSET: 'Дорожный объект', ZONE: 'Зона обслуживания' };
const kinds = Object.keys(geometryNames) as GeoFeature['kind'][];
const coordinatePair = /^(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)$/;
export const materials = { STEEL: 'Сталь', ALUMINUM: 'Алюминий', COMPOSITE: 'Композит' };

function coordinatesText(feature?: GeoFeature) {
  const geometry = feature?.geometry;
  if (!geometry) return '';
  const vertices = geometry.type === 'Point' ? [geometry.coordinates] : geometry.type === 'Polygon' ? geometry.coordinates[0].slice(0, -1) : geometry.coordinates;
  return vertices.map(([longitude, latitude]) => `${longitude} ${latitude}`).join('\n');
}

function geometryFrom(kind: GeoFeature['kind'], text: string) {
  const vertices = text.trim().split(/\r?\n/).filter(line => line.trim()).map(line => {
    const match = coordinatePair.exec(line.trim());
    if (!match) throw new Error('Введите долготу и широту через пробел. Каждая вершина начинается с новой строки.');
    const [longitude, latitude] = [Number(match[1]), Number(match[2])];
    if (Math.abs(longitude) > 180 || Math.abs(latitude) > 85) throw new Error('Координаты выходят за пределы поддерживаемой карты.');
    return [longitude, latitude] as [number, number];
  });
  const minimum = { ROAD: 2, ZONE: 3, ASSET: 1 }[kind];
  if (vertices.length < minimum || (kind === 'ASSET' && vertices.length !== 1)) throw new Error(`Введите ${kind === 'ASSET' ? 'ровно одну точку' : `не менее ${minimum} вершин`}.`);
  if (kind === 'ASSET') return { type: 'Point', coordinates: vertices[0] } as const;
  if (kind === 'ROAD') return { type: 'LineString', coordinates: vertices } as const;
  return { type: 'Polygon', coordinates: [[...vertices, vertices[0]]] } as const;
}

function FeatureForm({ feature, session, close, saved }: { feature?: GeoFeature; session: Session; close: () => void; saved: (feature: GeoFeature) => void }) {
  const [kind, setKind] = useState<GeoFeature['kind']>(feature?.kind ?? 'ROAD');
  const [name, setName] = useState(feature?.name ?? '');
  const [category, setCategory] = useState(feature?.category ?? '');
  const [coordinates, setCoordinates] = useState(() => coordinatesText(feature));
  const [startMeter, setStartMeter] = useState(String(feature?.startMeter ?? 0));
  const [roadWeight, setRoadWeight] = useState(String(feature?.roadWeight ?? 1));
  const [traffic, setTraffic] = useState(feature?.traffic != null ? String(feature.traffic) : '');
  const [wearEnabled, setWearEnabled] = useState(!!feature?.wearFactors);
  const [installedYear, setInstalledYear] = useState(feature?.wearFactors ? String(feature.wearFactors.installedYear) : '');
  const [material, setMaterial] = useState<WearFactors['material']>(feature?.wearFactors?.material ?? 'STEEL');
  const [freezeDays, setFreezeDays] = useState(feature?.wearFactors ? String(feature.wearFactors.freezeDays) : '');
  const [wearTraffic, setWearTraffic] = useState(feature?.wearFactors ? String(feature.wearFactors.dailyTraffic) : '');
  const [contractorId, setContractorId] = useState(feature?.contractorId ?? null);
  const [contractors, setContractors] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [map, setMap] = useState(false);
  const [mapCenter] = useState(() => {
    const [longitude, latitude] = coordinatesText(feature).split('\n')[0].split(' ').map(Number);
    return Number.isFinite(latitude) ? { longitude, latitude } : undefined;
  });

  useEffect(() => {
    if (kind !== 'ZONE') return;
    let active = true;
    void api(inspectorsSchema, '/contractors', session.token).then(rows => { if (active) setContractors(rows); })
      .catch(failure => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [kind, session.token]);

  function pick(point: Point) {
    const vertex = `${point.longitude.toFixed(6)} ${point.latitude.toFixed(6)}`;
    setCoordinates(old => kind === 'ASSET' || !old.trim() ? vertex : `${old.trimEnd()}\n${vertex}`);
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const geometry = geometryFrom(kind, coordinates);
      const path = feature ? `/geo/features/${feature.id}` : '/geo/features';
      saved(await api(geoFeatureSchema, path, session.token, feature ? 'PUT' : 'POST', {
        kind, name, category, geometry, version: feature?.version,
        ...(kind === 'ROAD' ? { startMeter: Number(startMeter), roadWeight: Number(roadWeight), traffic: traffic.trim() ? Number(traffic) : null } : {}),
        ...(kind === 'ASSET' ? { wearFactors: wearEnabled ? { installedYear: Number(installedYear), material, freezeDays: Number(freezeDays), dailyTraffic: Number(wearTraffic) } : null } : {}),
        ...(kind === 'ZONE' ? { contractorId } : {}),
      }));
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  return <View style={ui.card}>
    <Text accessibilityRole="header" style={ui.heading}>{feature ? 'Редактирование объекта' : 'Новый геообъект'}</Text>
    {feature && <Text style={ui.muted}>{geometryNames[kind]} · Версия {feature.version}</Text>}
    {!feature && <View style={ui.row}>{kinds.map(key => <Choice key={key} label={geometryNames[key]}
      selected={key === kind} disabled={busy} onPress={() => { setKind(key); setCoordinates(''); }} />)}</View>}
    <Field label="Название" value={name} onChangeText={setName} editable={!busy} maxLength={120} />
    <Field label="Категория объекта" value={category} onChangeText={setCategory} editable={!busy} maxLength={80} />
    {kind === 'ROAD' && <>
      <Field label="Начальный метраж участка" value={startMeter} onChangeText={setStartMeter} keyboardType="number-pad" editable={!busy} maxLength={8} />
      <Field label="Вес категории дороги, 1–5" value={roadWeight} onChangeText={setRoadWeight} keyboardType="number-pad" editable={!busy} maxLength={1} />
      <Field label="Транспорт в сутки, если известен" value={traffic} onChangeText={setTraffic} keyboardType="number-pad" editable={!busy} maxLength={7} />
    </>}
    {kind === 'ZONE' && <>
      <Text style={ui.body}>Ответственная служба</Text>
      <View style={ui.row}>
        <Choice label="Без подрядчика" selected={contractorId === null} disabled={busy} onPress={() => setContractorId(null)} />
        {contractors.map(person => <Choice key={person.id} label={person.name} selected={contractorId === person.id} disabled={busy} onPress={() => setContractorId(person.id)} />)}
      </View>
    </>}
    {kind === 'ASSET' && <>
      <Choice label="Знак · учитывать износ" selected={wearEnabled} disabled={busy} onPress={() => setWearEnabled(!wearEnabled)} />
      {wearEnabled && <>
        <Field label="Год установки" value={installedYear} onChangeText={setInstalledYear} keyboardType="number-pad" maxLength={4} editable={!busy} />
        <View style={ui.row}>{(Object.keys(materials) as WearFactors['material'][]).map(key => <Choice key={key} label={materials[key]}
          selected={key === material} disabled={busy} onPress={() => setMaterial(key)} />)}</View>
        <Field label="Дни с заморозками в год" value={freezeDays} onChangeText={setFreezeDays} keyboardType="number-pad" maxLength={3} editable={!busy} />
        <Field label="Транспорт в сутки" value={wearTraffic} onChangeText={setWearTraffic} keyboardType="number-pad" maxLength={7} editable={!busy} />
      </>}
    </>}
    <Text accessibilityRole="header" style={ui.heading}>Геометрия на карте</Text>
    <Text style={ui.muted}>{kind === 'ASSET' ? 'Выберите одну точку на карте или введите координаты вручную.' : 'Добавьте вершины по порядку. При ручном вводе укажите одну вершину на строку.'}</Text>
    <Button label={map ? 'Скрыть карту' : 'Добавить точки с карты'} secondary disabled={busy} onPress={() => setMap(!map)} />
    {map && <ReportMap initial={mapCenter} onPick={pick} />}
    <Field label="Координаты · долгота широта" value={coordinates} onChangeText={setCoordinates} editable={!busy} multiline maxLength={15_000} />
    {busy && <Loading />}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <Button label="Сохранить объект" disabled={busy || name.trim().length < 2 || category.trim().length < 2 || !coordinates.trim()
      || (kind === 'ASSET' && wearEnabled && (!installedYear || !freezeDays || !wearTraffic))} onPress={() => void submit()} />
    <Button label="Закрыть форму" secondary disabled={busy} onPress={close} />
  </View>;
}

export function GeoEditor({ session, onLogout, onHelp }: { session: Session; onLogout: () => Promise<void>; onHelp: () => void }) {
  const [features, setFeatures] = useState<GeoFeature[]>([]);
  const [filter, setFilter] = useState<GeoFeature['kind']>('ROAD');
  const [editing, setEditing] = useState<GeoFeature | 'new'>();
  const [busy, setBusy] = useState(true);
  const [limited, setLimited] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [searchError, setSearchError] = useState('');
  const [viewport, setViewport] = useState('');
  const [viewCenter, setViewCenter] = useState<Point>();

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    void api(geoPageSchema, `/geo/features${viewport}`, session.token).then(result => {
      if (active) { setFeatures(result.features); setLimited(result.limited); }
    }).catch(failure => { if (active) setError(message(failure)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [viewport, session.token]);

  function loadNear() {
    const match = coordinatePair.exec(search.trim());
    if (!match || Math.abs(Number(match[1])) > 180 || Math.abs(Number(match[2])) > 85) {
      setSearchError('Укажите долготу и широту центра области.'); return;
    }
    setSearchError('');
    const [lon, lat] = [Number(match[1]), Number(match[2])];
    setViewCenter({ longitude: lon, latitude: lat });
    setViewport(`?west=${Math.max(-180, lon - .12)}&east=${Math.min(180, lon + .12)}&south=${Math.max(-85, lat - .1)}&north=${Math.min(85, lat + .1)}`);
  }

  const visible = features.filter(feature => feature.kind === filter);
  return <PageView key={editing ? 'editor' : 'registry'}>
    {!editing && <View style={ui.hero}>
      <Text accessibilityRole="header" style={[ui.title, ui.onHero, { fontSize: 26 }]}>Пространственный справочник</Text>
      <Text style={[ui.muted, ui.onHero]}>{session.user.name} · ГИС-специалист</Text>
      <Button label="Добавить объект" light onPress={() => { setNotice(''); setEditing('new'); }} />
    </View>}
    {editing ? <FeatureForm feature={editing === 'new' ? undefined : editing} session={session} close={() => setEditing(undefined)} saved={feature => {
      setFeatures(items => [...items.filter(item => item.id !== feature.id), feature].sort((a, b) => a.name.localeCompare(b.name, 'ru')));
      setFilter(feature.kind);
      setNotice(`Объект «${feature.name}» сохранён.`);
      setEditing(undefined);
    }} /> : <>
      {!!notice && <Text accessibilityLiveRegion="polite" style={ui.body}>{notice}</Text>}
      <View style={ui.card}>
        <Text accessibilityRole="header" style={ui.heading}>Слои карты</Text>
        <View style={ui.row}>{kinds.map(key => <Choice key={key} label={layerLabels[key]} selected={key === filter} onPress={() => setFilter(key)} />)}</View>
      </View>
      <ReportMap layers={visible} initial={viewCenter} />
      <Disclosure label="Область поиска" summary={viewCenter ? `${viewCenter.longitude}, ${viewCenter.latitude}` : undefined}>
        <Field label="Центр области · долгота широта" value={search} maxLength={60} error={searchError}
          onChangeText={value => { setSearch(value); setSearchError(''); }} />
        <Button label="Найти объекты рядом" secondary onPress={loadNear} />
      </Disclosure>
      {busy && <Loading />}
      {limited && <Text style={ui.muted}>Показано 250 объектов. Укажите другую область для поиска.</Text>}
      <Text accessibilityRole="header" style={ui.heading}>{layerLabels[filter]} в области</Text>
      {!busy && !visible.length && <Text style={ui.muted}>В этой области нет объектов выбранного типа.</Text>}
      {visible.map(feature => <RecordLink key={feature.id} title={feature.name} subtitle={feature.category}
        onPress={() => { setNotice(''); setEditing(feature); }} />)}
    </>}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <Button label="Справка" secondary onPress={onHelp} />
    <Button label="Выйти" secondary onPress={() => void onLogout().catch(failure => setError(message(failure)))} />
  </PageView>;
}
