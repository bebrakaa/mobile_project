import * as Location from 'expo-location';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { api, message, type MapReport, type Point } from './api';
import { geoPageSchema, inspectionRouteSchema, type GeoFeature, type InspectionRoute } from './contracts';
import { ReportMap } from './map';
import { Button, Choice, Loading, ui } from './ui';

export const layerLabels = { ROAD: 'Дороги', ASSET: 'Объекты', ZONE: 'Зоны обслуживания' };

export function InspectionMap({ points, token, inspector, onOpen }: { points: MapReport[]; token: string; inspector: boolean; onOpen: (id: number) => void }) {
  const [features, setFeatures] = useState<GeoFeature[]>([]);
  const [visible, setVisible] = useState<GeoFeature['kind'][]>([]);
  const [limited, setLimited] = useState(false);
  const [route, setRoute] = useState<InspectionRoute>();
  const [location, setLocation] = useState<Point>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const center = points[0];

  useEffect(() => {
    let active = true;
    const query = center ? `?west=${Math.max(-180, center.longitude - .18)}&east=${Math.min(180, center.longitude + .18)}&south=${Math.max(-85, center.latitude - .15)}&north=${Math.min(85, center.latitude + .15)}` : '';
    void api(geoPageSchema, `/geo/features${query}`, token).then(result => {
      if (active) { setFeatures(result.features); setLimited(result.limited); }
    }).catch(failure => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [center?.latitude, center?.longitude, token]);

  async function build(fromDevice: boolean) {
    setBusy(true);
    setError('');
    try {
      const start = fromDevice ? await locate() : undefined;
      const query = start ? `?latitude=${start.latitude}&longitude=${start.longitude}` : '';
      setRoute(await api(inspectionRouteSchema, `/inspection-route${query}`, token));
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function locate() {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) throw new Error('Разрешите геолокацию в настройках Android.');
    const point = (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })).coords;
    setLocation({ latitude: point.latitude, longitude: point.longitude });
    return point;
  }

  async function showLocation() {
    setBusy(true);
    setError('');
    try { await locate(); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  const layers = useMemo(() => features.filter(item => visible.includes(item.kind)), [features, visible]);
  return <>
    <ReportMap reports={points} layers={layers} route={route} location={location} onOpen={onOpen} />
    <Button label="Моё местоположение" secondary disabled={busy} onPress={() => void showLocation()} />
    {features.length > 0 && <View style={ui.row}>{(Object.keys(layerLabels) as GeoFeature['kind'][]).map(kind =>
      <Choice key={kind} label={layerLabels[kind]} selected={visible.includes(kind)} onPress={() => setVisible(old => old.includes(kind) ? old.filter(item => kind !== item) : [...old, kind])} />)}</View>}
    {limited && <Text style={ui.muted}>Показано до 250 объектов в области выбранного города.</Text>}
    {inspector && <View style={ui.card}>
      <Text style={ui.heading}>Маршрут осмотра</Text>
      <Text style={ui.muted}>Порядок посещения по расстоянию между точками. Для навигации используйте дорожный навигатор.</Text>
      <Button label="Проложить от центра города" secondary disabled={busy} onPress={() => void build(false)} />
      <Button label="Начать от моего местоположения" secondary disabled={busy} onPress={() => void build(true)} />
      {busy && <Loading />}
      {route && <>
        {route.limited && <Text style={ui.muted}>Маршрут включает первые 100 назначенных точек.</Text>}
        {!route.points.length && <Text style={ui.muted}>Заявок, ожидающих вашего осмотра, пока нет.</Text>}
        {route.points.map((point, index) => <Button key={point.id} label={`${index + 1}. ${point.address} · ${point.legMeters} м`} secondary onPress={() => onOpen(point.id)} />)}
        {!!route.points.length && <Button label="Скрыть маршрут" secondary onPress={() => setRoute(undefined)} />}
      </>}
    </View>}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
  </>;
}
