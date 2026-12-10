import * as Location from 'expo-location';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { api, message, type MapReport, type Point } from './api';
import { geoPageSchema, inspectionRouteSchema, type GeoFeature, type InspectionRoute } from './contracts';
import { locateDevice } from './current-location';
import { ReportMap } from './map';
import { Button, Choice, Loading, ui } from './ui';

export const layerLabels = { ROAD: 'Участки дорог', ASSET: 'Объекты', ZONE: 'Зоны обслуживания' };

export function InspectionMap({ points, token, inspector, onOpen }: { points: MapReport[]; token: string; inspector: boolean; onOpen: (id: number) => void }) {
  const [features, setFeatures] = useState<GeoFeature[]>([]);
  const [visible, setVisible] = useState<GeoFeature['kind'][]>([]);
  const [limited, setLimited] = useState(false);
  const [route, setRoute] = useState<InspectionRoute>();
  const [location, setLocation] = useState<Point>();
  const [heading, setHeading] = useState<number>();
  const [locationFocus, setLocationFocus] = useState(0);
  const [locating, setLocating] = useState(false);
  const [cachedLocation, setCachedLocation] = useState(false);
  const [locationError, setLocationError] = useState('');
  const locationRequest = useRef<{ controller: AbortController; result: Promise<Point> }>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const center = points[0];

  useEffect(() => () => locationRequest.current?.controller.abort(), []);

  const hasLocation = Boolean(location);
  useEffect(() => {
    if (!hasLocation) return;
    let active = true;
    let subscription: Location.LocationSubscription | undefined;
    void Location.watchHeadingAsync(value => {
      const degrees = value.trueHeading >= 0 ? value.trueHeading : value.magHeading;
      if (active && Number.isFinite(degrees) && degrees >= 0 && value.accuracy > 0) setHeading(Math.round(degrees));
    }).then(watcher => {
      if (active) subscription = watcher;
      else watcher.remove();
    }).catch(() => {});
    return () => { active = false; subscription?.remove(); };
  }, [hasLocation]);

  useEffect(() => {
    let active = true;
    const query = center ? `?west=${Math.max(-180, center.longitude - .18)}&east=${Math.min(180, center.longitude + .18)}&south=${Math.max(-85, center.latitude - .15)}&north=${Math.min(85, center.latitude + .15)}` : '';
    void api(geoPageSchema, `/geo/features${query}`, token).then(result => {
      if (active) {
        // Acceptance fixtures stay in the GIS editor and must not look like real infrastructure on the map.
        setFeatures(result.features.filter(feature => feature.category !== 'QA fixture'));
        setLimited(result.limited);
      }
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

  function locate() {
    if (locationRequest.current) return locationRequest.current.result;
    const controller = new AbortController();
    setLocating(true);
    setLocationError('');
    const show = ({ coords }: Location.LocationObject) => {
      const point = { latitude: coords.latitude, longitude: coords.longitude };
      setLocation(point);
      setLocationFocus(value => value + 1);
      return point;
    };
    const result = locateDevice(controller.signal, cached => {
      setCachedLocation(true);
      show(cached);
    }).then(({ fix, cached }) => {
      if (controller.signal.aborted) throw new Error('Определение местоположения отменено.');
      setCachedLocation(cached);
      return show(fix);
    }).catch(failure => {
      if (!controller.signal.aborted) setLocationError(message(failure));
      throw failure;
    }).finally(() => {
      if (!controller.signal.aborted) {
        locationRequest.current = undefined;
        setLocating(false);
      }
    });
    locationRequest.current = { controller, result };
    return result;
  }

  function showLocation() {
    if (location) setLocationFocus(value => value + 1);
    if (locationRequest.current) {
      return;
    }
    void locate().catch(() => {
      // locate already reports the error beside the button.
    });
  }

  const layers = useMemo(() => features.filter(item => visible.includes(item.kind)), [features, visible]);
  return <>
    {(locating || cachedLocation) && <Text style={ui.muted} accessibilityLiveRegion="polite">
      {locating ? 'Уточняем местоположение…' : 'Показано последнее известное местоположение.'}
    </Text>}
    {!!locationError && <Text style={ui.error} accessibilityRole="alert">{locationError}</Text>}
    <ReportMap reports={points} layers={layers} route={route} location={location} locationFocus={locationFocus}
      heading={heading} onLocate={showLocation} locating={locating} onOpen={onOpen} />
    {features.length > 0 && <View style={{ gap: 6 }}>
      <Text style={ui.eyebrow}>Слои ГИС-реестра</Text>
      <View style={ui.row}>
        {(Object.keys(layerLabels) as GeoFeature['kind'][]).filter(kind => features.some(item => item.kind === kind)).map(kind =>
          <Choice key={kind} label={layerLabels[kind]} selected={visible.includes(kind)}
            onPress={() => setVisible(old => old.includes(kind) ? old.filter(item => item !== kind) : [...old, kind])} />)}
      </View>
      {visible.includes('ROAD') && <Text style={ui.muted}>Пунктиром показаны участки, внесённые в реестр.</Text>}
    </View>}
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
